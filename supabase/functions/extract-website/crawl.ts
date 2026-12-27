// Budgeted, SSRF-guarded static-HTML crawler for extract-website.
// Helpers are module-local on purpose — the *function* is the reuse unit.

const PER_PAGE_BYTES = 512 * 1024
const TOTAL_BYTES = 2 * 1024 * 1024
const PAGE_TIMEOUT_MS = 30_000 // some real sites (e.g. heavy SPAs behind Cloudflare) take 12-15s to first byte
const OVERALL_BUDGET_MS = 60_000
const MAX_REDIRECTS = 3
const MAX_SUBPAGES = 5
const MAX_TEXT_CHARS = 8_000
const MIN_TOTAL_TEXT_CHARS = 300
const USER_AGENT = "Mozilla/5.0 (compatible; gtmhero-bot/1.0; +onboarding profile extraction)"

/** 400 = bad/unsafe URL; 422 = reachable-but-unusable (wizard drops to manual path). */
export class CrawlError extends Error {
  status: 400 | 422
  constructor(message: string, status: 400 | 422) {
    super(message)
    this.status = status
  }
}

export interface CrawledPage {
  url: string
  title: string
  text: string
  html: string // raw fetched HTML, for brand.ts's logo/color heuristics only
}

export interface CrawlResult {
  pages: CrawledPage[]
  socialLinks: string[]
}

// ---------------------------------------------------------------------------
// SSRF guard — applied to the input URL, every redirect hop, and every
// discovered link before fetching.
// ---------------------------------------------------------------------------

function isIpv4(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n > 255)) return true
  const [a, b] = parts
  if (a === 0) return true // 0.0.0.0/8
  if (a === 10) return true // 10/8
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64/10 (CGNAT)
  if (a === 127) return true // 127/8
  if (a === 169 && b === 254) return true // 169.254/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16/12
  if (a === 192 && b === 168) return true // 192.168/16
  if (a >= 224) return true // multicast + reserved + broadcast
  return false
}

function isPrivateIpv6(ip: string): boolean {
  const addr = ip.toLowerCase().replace(/^\[|\]$/g, '')
  if (addr === '::' || addr === '::1') return true
  const mapped = addr.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/)
  if (mapped) return isPrivateIpv4(mapped[1])
  const first = addr.split(':')[0]
  if (first === '') return true // starts with '::' — reserved space, reject conservatively
  const n = parseInt(first, 16)
  if (Number.isNaN(n)) return true
  if (n >= 0xfc00 && n <= 0xfdff) return true // fc00::/7 unique-local
  if (n >= 0xfe80 && n <= 0xfebf) return true // fe80::/10 link-local
  return false
}

/** Parses and vets a URL; resolves DNS and rejects private/reserved targets. */
export async function validateTarget(raw: string): Promise<URL> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new CrawlError('That does not look like a valid URL.', 400)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new CrawlError('Only http(s) websites can be analyzed.', 400)
  }
  url.username = ''
  url.password = ''
  if (url.port && url.port !== '80' && url.port !== '443') {
    throw new CrawlError('Websites on non-standard ports cannot be analyzed.', 400)
  }

  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new CrawlError('That address cannot be analyzed.', 400)
  }

  if (isIpv4(host)) {
    if (isPrivateIpv4(host)) throw new CrawlError('That address cannot be analyzed.', 400)
    return url
  }
  if (host.includes(':')) {
    if (isPrivateIpv6(host)) throw new CrawlError('That address cannot be analyzed.', 400)
    return url
  }
  if (!host.includes('.')) {
    throw new CrawlError('Enter a full website address like example.com.', 400)
  }

  const addresses: string[] = []
  let failures = 0
  for (const type of ['A', 'AAAA'] as const) {
    try {
      addresses.push(...(await Deno.resolveDns(host, type)))
    } catch {
      failures++ // tolerate one missing family
    }
  }
  if (failures === 2 || addresses.length === 0) {
    throw new CrawlError('We could not find that website (DNS lookup failed).', 422)
  }
  for (const address of addresses) {
    const isPrivate = address.includes(':') ? isPrivateIpv6(address) : isPrivateIpv4(address)
    if (isPrivate) throw new CrawlError('That address cannot be analyzed.', 400)
  }
  return url
}

// ---------------------------------------------------------------------------
// Budgeted fetch
// ---------------------------------------------------------------------------

interface ByteBudget {
  remaining: number
}

/** Fetches one page as HTML, following up to 3 redirects (each hop re-vetted). */
async function fetchHtml(
  startUrl: URL,
  budget: ByteBudget,
  deadline: number,
): Promise<{ html: string; finalUrl: URL }> {
  let url = startUrl
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const timeLeft = deadline - Date.now()
    if (timeLeft <= 0) throw new Error('Crawl time budget exhausted')
    if (budget.remaining <= 0) throw new Error('Crawl byte budget exhausted')

    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(Math.min(PAGE_TIMEOUT_MS, timeLeft)),
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
    })

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      await res.body?.cancel()
      if (!location) throw new Error(`Redirect without a Location header from ${url.href}`)
      url = await validateTarget(new URL(location, url).href)
      continue
    }
    if (!res.ok) {
      await res.body?.cancel()
      throw new Error(`HTTP ${res.status} from ${url.href}`)
    }
    const contentType = res.headers.get('content-type') ?? ''
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      await res.body?.cancel()
      throw new Error(`Not an HTML page (${contentType || 'unknown content type'})`)
    }

    const cap = Math.min(PER_PAGE_BYTES, budget.remaining)
    const chunks: Uint8Array[] = []
    let received = 0
    const reader = res.body?.getReader()
    if (reader) {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value)
        received += value.byteLength
        if (received >= cap) {
          await reader.cancel() // past budget — keep what we have, stop reading
          break
        }
      }
    }
    budget.remaining -= received

    const bytes = new Uint8Array(received)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return { html: new TextDecoder('utf-8', { fatal: false }).decode(bytes), finalUrl: url }
  }
  throw new Error('Too many redirects')
}

// ---------------------------------------------------------------------------
// Link discovery
// ---------------------------------------------------------------------------

const LINK_KEYWORDS = [
  'about',
  'product',
  'service',
  'pricing',
  'solution',
  'feature',
  'company',
  'mission',
  'team',
  'story',
  'contact',
  'faq',
  'customers',
  'case',
]

const SKIP_EXTENSIONS =
  /\.(pdf|jpe?g|png|gif|svg|webp|avif|ico|css|js|mjs|json|xml|rss|zip|gz|tar|dmg|exe|mp3|mp4|mov|avi|webm|woff2?|ttf|eot|txt)$/i

/** Same-domain content links from the homepage, scored by path keywords, top 5. */
function pickImportantLinks(html: string, base: URL): URL[] {
  const baseHost = base.hostname.toLowerCase().replace(/^www\./, '')
  const baseKey = base.href.replace(/\/$/, '')
  const seen = new Set<string>()
  const scored: { url: URL; score: number; order: number }[] = []

  const hrefRe = /href\s*=\s*["']([^"']+)["']/gi
  let match: RegExpExecArray | null
  let order = 0
  while ((match = hrefRe.exec(html)) !== null) {
    let url: URL
    try {
      url = new URL(match[1], base)
    } catch {
      continue
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
    if (url.hostname.toLowerCase().replace(/^www\./, '') !== baseHost) continue
    url.hash = ''
    url.username = ''
    url.password = ''
    if (SKIP_EXTENSIONS.test(url.pathname)) continue
    const key = url.href.replace(/\/$/, '')
    if (key === baseKey || seen.has(key)) continue
    seen.add(key)
    const path = url.pathname.toLowerCase()
    let score = 0
    for (const keyword of LINK_KEYWORDS) if (path.includes(keyword)) score++
    scored.push({ url, score, order: order++ })
  }

  scored.sort((a, b) => b.score - a.score || a.order - b.order)
  return scored.slice(0, MAX_SUBPAGES).map((s) => s.url)
}

// ---------------------------------------------------------------------------
// HTML → text
// ---------------------------------------------------------------------------

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  copy: '©',
  reg: '®',
  trade: '™',
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => {
      const code = parseInt(hex, 16)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
    })
    .replace(/&#(\d+);/g, (m, dec) => {
      const code = parseInt(dec, 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
    })
    .replace(/&([a-z]+);/gi, (m, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? m)
}

function metaContent(html: string, attr: string, value: string): string {
  const tagRe = new RegExp(`<meta[^>]+${attr}\\s*=\\s*["']${value.replace(':', '\\:')}["'][^>]*>`, 'i')
  const tag = tagRe.exec(html)?.[0]
  if (!tag) return ''
  return /content\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? ''
}

/** Strips markup, keeps title/meta/og lines labeled, caps length. */
function htmlToText(html: string): { title: string; text: string } {
  const title = decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  const metaDescription = decodeEntities(metaContent(html, 'name', 'description')).trim()
  const ogTitle = decodeEntities(metaContent(html, 'property', 'og:title')).trim()
  const ogDescription = decodeEntities(metaContent(html, 'property', 'og:description')).trim()

  const body = decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/header|\/footer)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\r]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()

  const lines: string[] = []
  if (title) lines.push(`TITLE: ${title}`)
  if (metaDescription) lines.push(`META DESCRIPTION: ${metaDescription}`)
  if (ogTitle && ogTitle !== title) lines.push(`OG TITLE: ${ogTitle}`)
  if (ogDescription && ogDescription !== metaDescription) lines.push(`OG DESCRIPTION: ${ogDescription}`)
  if (body) lines.push(body)

  return { title, text: lines.join('\n').slice(0, MAX_TEXT_CHARS) }
}

// ---------------------------------------------------------------------------
// Social profile harvest (deterministic — better than asking the model to
// find footer links)
// ---------------------------------------------------------------------------

const SOCIAL_HOSTS =
  /^(?:www\.)?(instagram\.com|facebook\.com|linkedin\.com|x\.com|twitter\.com|youtube\.com|tiktok\.com)$/i
const SOCIAL_SKIP_PATHS = /^\/(sharer|share|shareArticle|intent|plugins|embed|hashtag|search|login|signup)\b/i

function extractSocialLinks(html: string): string[] {
  const links: string[] = []
  const seen = new Set<string>()
  const hrefRe = /href\s*=\s*["']([^"']+)["']/gi
  let match: RegExpExecArray | null
  while ((match = hrefRe.exec(html)) !== null) {
    let url: URL
    try {
      url = new URL(match[1]) // absolute URLs only — social links always are
    } catch {
      continue
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
    if (!SOCIAL_HOSTS.test(url.hostname)) continue
    const path = url.pathname.replace(/\/$/, '')
    if (!path || SOCIAL_SKIP_PATHS.test(url.pathname)) continue
    const host = url.hostname.toLowerCase().replace(/^www\./, '')
    const key = `${host}${path.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    links.push(`https://${host}${path}`)
  }
  return links
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

/**
 * Crawls the homepage plus up to 5 important same-domain pages within the
 * byte/time budget. Throws CrawlError(400) for unsafe/invalid URLs and
 * CrawlError(422) when no meaningful text could be extracted.
 */
export async function crawlSite(inputUrl: string): Promise<CrawlResult> {
  let raw = inputUrl.trim()
  if (!raw) throw new CrawlError('url is required', 400)
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`

  const home = await validateTarget(raw)
  const deadline = Date.now() + OVERALL_BUDGET_MS
  const budget: ByteBudget = { remaining: TOTAL_BYTES }

  let homepage: { html: string; finalUrl: URL }
  try {
    homepage = await fetchHtml(home, budget, deadline)
  } catch (err) {
    if (err instanceof CrawlError) throw err
    throw new CrawlError(
      'We could not read that website. Check the address, or fill in your profile manually.',
      422,
    )
  }

  const socialLinks = extractSocialLinks(homepage.html)
  const homeText = htmlToText(homepage.html)
  const pages: CrawledPage[] = [
    { url: homepage.finalUrl.href, title: homeText.title, text: homeText.text, html: homepage.html },
  ]

  const links = pickImportantLinks(homepage.html, homepage.finalUrl)
  const results = await Promise.allSettled(
    links.map(async (link) => {
      const target = await validateTarget(link.href) // re-vet every discovered link
      const page = await fetchHtml(target, budget, deadline)
      const { title, text } = htmlToText(page.html)
      return { url: page.finalUrl.href, title, text, html: page.html }
    }),
  )
  for (const result of results) {
    if (result.status === 'fulfilled' && result.value.text) pages.push(result.value) // failures skipped silently
  }

  const totalText = pages.reduce((sum, page) => sum + page.text.length, 0)
  if (totalText < MIN_TOTAL_TEXT_CHARS) {
    throw new CrawlError(
      'We could not extract meaningful text from that website (it may require JavaScript). Fill in your profile manually instead.',
      422,
    )
  }

  return { pages, socialLinks }
}
