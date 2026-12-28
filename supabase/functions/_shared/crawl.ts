// Budgeted, SSRF-guarded static-HTML crawler, used by extract-website and worker/strategy.
// Every request goes through pinnedFetch to an address vetted by validateTarget.
import { EarlyCloseError, type Net, pinnedFetch, realNet, type VettedTarget } from './pinnedFetch.ts'

const PER_PAGE_BYTES = 512 * 1024
const TOTAL_BYTES = 2 * 1024 * 1024
const PAGE_TIMEOUT_MS = 30_000 // some real sites (e.g. heavy SPAs behind Cloudflare) take 12-15s to first byte
const OVERALL_BUDGET_MS = 60_000
const DNS_TIMEOUT_MS = 10_000
const MAX_REDIRECTS = 3
const MAX_SUBPAGES = 5
const MAX_TEXT_CHARS = 8_000
const MIN_TOTAL_TEXT_CHARS = 300
const USER_AGENT = "Mozilla/5.0 (compatible; gtmhero-bot/1.0; +onboarding profile extraction)"

/** 400 = bad/unsafe URL; 422 = reachable-but-unusable (wizard drops to manual path). */
export class CrawlError extends Error {
  status: 400 | 422
  /** What went wrong underneath, safe to log: never an address or a hostname. */
  reason: string
  constructor(message: string, status: 400 | 422, reason = 'refused') {
    super(message)
    this.status = status
    this.reason = reason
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
  if (a === 192 && b === 0 && parts[2] === 0) return true // 192.0.0/24 (protocol assignments)
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18/15 (benchmarking)
  if (a >= 224) return true // multicast + reserved + broadcast
  return false
}

function isPrivateIpv6(ip: string): boolean {
  const [first, second] = ip.toLowerCase().replace(/^\[|\]$/g, '').split(':')
  const n = parseInt(first, 16)
  // Only 2000::/3 is public. This rejects ::1, ::ffff:a.b.c.d, 64:ff9b::/96 (NAT64, which can carry a
  // private IPv4 address), fc00::/7, fe80::/10 and multicast.
  if (Number.isNaN(n) || n < 0x2000 || n > 0x3fff) return true
  if (n === 0x2002) return true // 2002::/16 (6to4, embeds an IPv4 address)
  if (n === 0x2001 && (!second || parseInt(second, 16) === 0)) return true // 2001::/32 (Teredo)
  return false
}

async function lookUp(host: string, type: 'A' | 'AAAA', net: Net): Promise<string[]> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      net.resolve(host, type),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('DNS lookup timed out')), DNS_TIMEOUT_MS)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** Parses and vets a URL; resolves DNS and rejects private/reserved targets. The returned addresses
 * are the only ones the request may go to: the name must not be looked up again. */
export async function validateTarget(raw: string, net: Net = realNet): Promise<VettedTarget> {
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

  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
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
    return { url, addresses: [host] }
  }
  if (host.includes(':')) {
    if (isPrivateIpv6(host)) throw new CrawlError('That address cannot be analyzed.', 400)
    return { url, addresses: [host] }
  }
  if (!host.includes('.')) {
    throw new CrawlError('Enter a full website address like example.com.', 400)
  }

  // IPv4 first: it is the one family every host we run on can reach. One missing family is fine.
  const [v4, v6] = await Promise.allSettled([lookUp(host, 'A', net), lookUp(host, 'AAAA', net)])
  const addresses = [v4, v6].flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
  if (addresses.length === 0) {
    throw new CrawlError('We could not find that website (DNS lookup failed).', 422, 'dns')
  }
  for (const address of addresses) {
    const isPrivate = address.includes(':') ? isPrivateIpv6(address) : isPrivateIpv4(address)
    if (isPrivate) throw new CrawlError('That address cannot be analyzed.', 400)
  }
  return { url, addresses }
}

// ---------------------------------------------------------------------------
// Budgeted fetch
// ---------------------------------------------------------------------------

interface ByteBudget {
  remaining: number
}

/** Fetches one page as HTML, following up to 3 redirects (each hop re-vetted). */
async function fetchHtml(
  start: VettedTarget,
  budget: ByteBudget,
  deadline: number,
  net: Net,
): Promise<{ html: string; finalUrl: URL }> {
  let target = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const timeLeft = deadline - Date.now()
    if (timeLeft <= 0) throw new Error('Crawl time budget exhausted')
    if (budget.remaining <= 0) throw new Error('Crawl byte budget exhausted')

    const isHtml = (headers: Headers) => /text\/html|application\/xhtml/.test(headers.get('content-type') ?? '')
    const res = await pinnedFetch(
      target,
      {
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
        timeoutMs: Math.min(PAGE_TIMEOUT_MS, timeLeft),
        maxBytes: Math.min(PER_PAGE_BYTES, budget.remaining), // past budget: keep what we have
        wantBody: (status, headers) => status >= 200 && status < 300 && isHtml(headers),
      },
      net,
    )

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      if (!location) throw new Error('Redirect without a Location header')
      target = await validateTarget(new URL(location, target.url).href, net)
      continue
    }
    if (res.status >= 400) throw new Error(`HTTP ${res.status}`)
    if (!isHtml(res.headers)) throw new Error('Not an HTML page')

    budget.remaining -= res.body.length
    return { html: new TextDecoder('utf-8', { fatal: false }).decode(res.body), finalUrl: target.url }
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
  // The closing quote must match the opening one, or "We're here" would end at the apostrophe.
  const [, double, single] = /\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag) ?? []
  return double ?? single ?? ''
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
      .replace(/<(?:br|p|h[1-6]|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/header|\/footer|\/nav|\/title)\b[^>]*>/gi, '\n')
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
export async function crawlSite(
  inputUrl: string,
  { budgetMs = OVERALL_BUDGET_MS, net = realNet }: { budgetMs?: number; net?: Net } = {},
): Promise<CrawlResult> {
  let raw = inputUrl.trim()
  if (!raw) throw new CrawlError('url is required', 400)
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`

  const deadline = Date.now() + budgetMs
  const home = await validateTarget(raw, net)
  const budget: ByteBudget = { remaining: TOTAL_BYTES }

  let homepage: { html: string; finalUrl: URL }
  try {
    homepage = await fetchHtml(home, budget, deadline, net).catch((err) => {
      // One more try when the connection itself broke. An HTTP answer we cannot use stays an answer.
      if (err instanceof CrawlError || !(err instanceof Deno.errors.ConnectionReset || err instanceof EarlyCloseError)) throw err
      return fetchHtml(home, budget, deadline, net)
    })
  } catch (err) {
    if (err instanceof CrawlError) throw err
    throw new CrawlError(
      'We could not read that website. Check the address, or fill in your profile manually.',
      422,
      err instanceof Error ? (/^(HTTP \d{3}|Timed out|Not an HTML page|Too many redirects)$/.test(err.message) ? err.message : err.name) : 'unknown',
    )
  }

  let homeText = htmlToText(homepage.html)
  // Some sites answer with an empty page at one of example.com and www.example.com, and with the real one at the other.
  if (homeText.text.length < MIN_TOTAL_TEXT_CHARS && home.url.pathname === '/') {
    try {
      const other = new URL(homepage.finalUrl.origin)
      other.hostname = other.hostname.startsWith('www.') ? other.hostname.slice(4) : `www.${other.hostname}`
      const page = await fetchHtml(await validateTarget(other.href, net), budget, deadline, net)
      const text = htmlToText(page.html)
      if (text.text.length > homeText.text.length) [homepage, homeText] = [page, text]
    } catch {
      // there is no other address, so the short page is what the site has
    }
  }
  const socialLinks = extractSocialLinks(homepage.html)
  const pages: CrawledPage[] = [
    { url: homepage.finalUrl.href, title: homeText.title, text: homeText.text, html: homepage.html },
  ]

  const links = pickImportantLinks(homepage.html, homepage.finalUrl)
  const results = await Promise.allSettled(
    links.map(async (link) => {
      const target = await validateTarget(link.href, net) // re-vet every discovered link
      const page = await fetchHtml(target, budget, deadline, net)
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
      'no text',
    )
  }

  return { pages, socialLinks }
}

/** The visible text of one page, or null when it cannot be read. For pages other people link to. */
export async function readPage(address: string, { budgetMs = 10_000, net = realNet }: { budgetMs?: number; net?: Net } = {}): Promise<string | null> {
  try {
    const page = await fetchHtml(await validateTarget(address, net), { remaining: PER_PAGE_BYTES }, Date.now() + budgetMs, net)
    // The whole page, not the shortened text: this looks for a name, which can be anywhere.
    const text = page.html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
    return text.trim() || null
  } catch {
    return null
  }
}

/** A site's robots.txt. 'none' means the site has none, so nothing is blocked there. */
export async function readRobots(
  site: string,
  { budgetMs = 10_000, net = realNet }: { budgetMs?: number; net?: Net } = {},
): Promise<{ state: 'found'; text: string } | { state: 'none' | 'unknown' }> {
  const deadline = Date.now() + budgetMs
  try {
    let target = await validateTarget(new URL('/robots.txt', site).href, net)
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const timeoutMs = Math.min(PAGE_TIMEOUT_MS, deadline - Date.now())
      if (timeoutMs <= 0) break
      const res = await pinnedFetch(
        target,
        { headers: { 'User-Agent': USER_AGENT, Accept: 'text/plain' }, timeoutMs, maxBytes: 500_000, wantBody: (status) => status >= 200 && status < 300 },
        net,
      )
      const location = res.headers.get('location')
      if (res.status >= 300 && res.status < 400 && location) {
        target = await validateTarget(new URL(location, target.url).href, net) // re-vet every hop
        continue
      }
      if (res.status === 404 || res.status === 410) return { state: 'none' }
      if (res.status < 200 || res.status >= 300) break
      const text = new TextDecoder('utf-8', { fatal: false }).decode(res.body)
      // Many sites answer every address with their homepage.
      return /^\s*</.test(text) ? { state: 'none' } : { state: 'found', text }
    }
  } catch {
    // could not be read
  }
  return { state: 'unknown' }
}

/** A description someone could use. "Support" or "Home" says nothing about a company. */
const describes = (text: string) => text.length >= 25 && text.split(' ').length >= 4

/** Name and description as the site states them in its own tags. For when there is no AI to read the text. */
export function statedProfile(html: string, address: string): { name: string; description: string } {
  const tag = (attr: 'name' | 'property', key: string) => decodeEntities(metaContent(html, attr, key)).replace(/\s+/g, ' ').trim()
  const title = decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim()
  const domain = new URL(address).hostname.replace(/^www\./, '').split('.')[0]
  const key = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  // "PawBook | Booking for groomers": the part that matches the address is the name.
  const parts = title.split(/\s+[|\-–—·•:]\s+|:\s+/).map((p) => p.trim()).filter(Boolean)
  const match = parts.find((p) => key(p) && (key(p) === key(domain) || key(domain).startsWith(key(p)) || key(p).startsWith(key(domain))))
  const name = tag('property', 'og:site_name') || match || domain.charAt(0).toUpperCase() + domain.slice(1)
  const description = [tag('name', 'description'), tag('property', 'og:description')].find(describes) ??
    // Else the first full sentences on the page. Empty when there are none, so the visitor writes it.
    htmlToText(html).text.split('\n').map((line) => line.trim())
      .filter((line) => /[.!?]$/.test(line) && line.split(' ').length >= 7 && !/^(TITLE|META|OG) |cookie|javascript|©/i.test(line))
      .slice(0, 2).join(' ')
  return { name: name.slice(0, 80), description: description.slice(0, 600) }
}
