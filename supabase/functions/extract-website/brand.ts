// Best-effort brand-asset discovery for extract-website: a deterministic
// logo-candidate ranker + SSRF-guarded fetch, a CSS/inline-style color scan,
// and (PNG only — see decodePng below) a decoded-pixel dominant-color
// sampler. Every budget constant here is separate and additive to crawl.ts's
// text-crawl budget — never shared or subtracted from
// PER_PAGE_BYTES/TOTAL_BYTES/OVERALL_BUDGET_MS.
//
// Image decoding: NOT using the `imagescript` Deno module the plan
// originally specified — see "Deviations" in plans/logo-brand-extraction.md.
// Every published tag of imagescript (including pre-JPEG-support 1.0.11)
// loads its zlib inflate via a WASM module, and this project's Supabase
// edge-runtime (v1.70.0, Deno v2.1.4-compat) fails to boot any function that
// statically imports it: `worker boot error: Relative import path "env" not
// prefixed with / or ./ or ../` (the wasm module's own "env" imports can't
// be resolved as an ES module graph node in this runtime). Verified via
// `supabase functions serve` per the plan's step 4. Resolution: a minimal,
// dependency-free PNG decoder (decodePng below) using Deno's native
// `DecompressionStream('deflate')` for zlib inflate (a standard Web API,
// not a WASM import — no graph-resolution risk) plus hand-rolled PNG
// chunk/scanline-unfiltering. Supports the common case — non-interlaced,
// 8-bit-depth grayscale/RGB/RGBA/grayscale+alpha/indexed-palette PNGs, which covers the
// overwhelming majority of logo exports from design tools. Interlaced or
// 16-bit PNGs, and JPEG entirely, degrade to "not
// decodable" — the exact same best-effort code path already used for
// WebP/ICO — rather than pulling in a second dependency for JPEG alone.
import { validateTarget } from './crawl.ts'

const PER_LOGO_BYTES = 3 * 1024 * 1024 // one candidate image's fetch cap
const TOTAL_LOGO_BYTES = 6 * 1024 * 1024 // across every candidate tried this call
export const LOGO_BUDGET_MS = 20_000 // wall-clock budget for this whole pass
const MAX_LOGO_CANDIDATES_TRIED = 4
const LOGO_FETCH_TIMEOUT_MS = 15_000
const MAX_LOGO_REDIRECTS = 3
const USER_AGENT = "Mozilla/5.0 (compatible; gtmhero-bot/1.0; +onboarding brand asset extraction)"

const ALLOWED_LOGO_CONTENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]

export type LogoSource = 'link_icon' | 'og_image' | 'img_logo'

export interface LogoCandidate {
  url: string
  source: LogoSource
}

// ---------------------------------------------------------------------------
// rankLogoCandidates — pure, synchronous, no fetches.
// ---------------------------------------------------------------------------

function parseSizes(sizes: string): number {
  if (/\bany\b/i.test(sizes)) return 9999
  const m = /(\d+)\s*x\s*(\d+)/i.exec(sizes)
  if (!m) return 0
  return Math.max(parseInt(m[1], 10), parseInt(m[2], 10))
}

function resolveUrl(href: string, pageUrl: string): string | null {
  try {
    return new URL(href.replace(/&amp;/gi, '&'), pageUrl).href
  } catch {
    return null
  }
}

/** <link rel="icon"|"shortcut icon"|"apple-touch-icon">, apple-touch-icon
 * ranked above plain favicons, larger declared sizes above smaller. */
function findLinkIcons(html: string, pageUrl: string): { url: string; score: number }[] {
  const results: { url: string; score: number }[] = []
  const tagRe = /<link\b[^>]*>/gi
  let match: RegExpExecArray | null
  while ((match = tagRe.exec(html)) !== null) {
    const tag = match[0]
    const rel = (/rel\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? '').toLowerCase()
    if (!/(^|\s)(icon|shortcut icon|apple-touch-icon)(\s|$)/.test(rel)) continue
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
    if (!href) continue
    const abs = resolveUrl(href, pageUrl)
    if (!abs) continue
    const sizeScore = parseSizes(/sizes\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? '')
    const isAppleTouch = rel.includes('apple-touch-icon')
    results.push({ url: abs, score: (isAppleTouch ? 100_000 : 0) + sizeScore })
  }
  results.sort((a, b) => b.score - a.score)
  return results
}

/** <meta property="og:image"|"twitter:image"> content. */
function findMetaImages(html: string, pageUrl: string): string[] {
  const results: string[] = []
  const tagRe = /<meta\b[^>]*>/gi
  let match: RegExpExecArray | null
  while ((match = tagRe.exec(html)) !== null) {
    const tag = match[0]
    const prop = (/(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? '').toLowerCase()
    if (prop !== 'og:image' && prop !== 'twitter:image') continue
    const content = /content\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1]
    if (!content) continue
    const abs = resolveUrl(content, pageUrl)
    if (abs) results.push(abs)
  }
  return results
}

function findHeaderNavRanges(html: string): [number, number][] {
  const ranges: [number, number][] = []
  const re = /<(header|nav)\b[\s\S]*?<\/\1\s*>/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(html)) !== null) {
    ranges.push([match.index, match.index + match[0].length])
  }
  return ranges
}

function inAnyRange(index: number, ranges: [number, number][]): boolean {
  return ranges.some(([start, end]) => index >= start && index < end)
}

/** <img> tags whose src/data-src/alt/class/id mention "logo", weighted
 * higher when inside <header>/<nav>. */
function findImgLogos(html: string, pageUrl: string): { url: string; score: number }[] {
  const results: { url: string; score: number }[] = []
  const ranges = findHeaderNavRanges(html)
  const tagRe = /<img\b[^>]*>/gi
  let match: RegExpExecArray | null
  while ((match = tagRe.exec(html)) !== null) {
    const tag = match[0]
    const src = /(?:^|\s)(?:src|data-src)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
    if (!src) continue
    const attrBlob = ['src', 'data-src', 'alt', 'class', 'id']
      .map((attr) => new RegExp(`${attr}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1] ?? '')
      .join(' ')
      .toLowerCase()
    if (!attrBlob.includes('logo')) continue
    const abs = resolveUrl(src, pageUrl)
    if (!abs) continue
    let score = 1
    if (inAnyRange(match.index, ranges)) score += 1
    results.push({ url: abs, score })
  }
  results.sort((a, b) => b.score - a.score)
  return results
}

/** Full "in order of confidence" heuristic, flattened into one ordered,
 * deduped-by-absolute-URL array: link icons, then og/twitter image, then
 * logo-ish <img> tags. Not restricted to same-domain (logos are commonly
 * off-domain CDN-hosted). */
export function rankLogoCandidates(pages: { url: string; html: string }[]): LogoCandidate[] {
  const linkIcons = pages.flatMap((p) => findLinkIcons(p.html, p.url))
  linkIcons.sort((a, b) => b.score - a.score)

  const ogImages = pages.flatMap((p) => findMetaImages(p.html, p.url))

  const imgLogos = pages.flatMap((p) => findImgLogos(p.html, p.url))
  imgLogos.sort((a, b) => b.score - a.score)

  // A logo <img> rendered in the site's own header/nav is the brand's actual displayed logo
  // (usually the full wordmark); favicons/touch icons are often an old or cropped mark.
  const headerLogos = imgLogos.filter((c) => c.score >= 2)

  const seen = new Set<string>()
  const ordered: LogoCandidate[] = []
  const addAll = (urls: string[], source: LogoSource) => {
    for (const url of urls) {
      if (seen.has(url)) continue
      seen.add(url)
      ordered.push({ url, source })
    }
  }
  addAll(headerLogos.map((c) => c.url), 'img_logo')
  addAll(linkIcons.map((c) => c.url), 'link_icon')
  addAll(ogImages, 'og_image')
  addAll(imgLogos.map((c) => c.url), 'img_logo')
  return ordered
}

// ---------------------------------------------------------------------------
// discoverLogo — SSRF-guarded fetch of the first candidate that succeeds.
// ---------------------------------------------------------------------------

/** Mirrors crawl.ts's fetchHtml redirect-hop handling, but for one image
 * candidate: capped at 3 hops, content-type checked, byte-capped. Returns
 * null (never throws) on any failure — the caller skips to the next-best
 * candidate. */
async function fetchImage(
  startUrl: URL,
  remainingTotal: number,
  deadline: number,
): Promise<{ bytes: Uint8Array; mimeType: string; finalUrl: URL } | null> {
  let url = startUrl
  for (let hop = 0; hop <= MAX_LOGO_REDIRECTS; hop++) {
    const timeLeft = deadline - Date.now()
    if (timeLeft <= 0 || remainingTotal <= 0) return null

    let res: Response
    try {
      res = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.min(LOGO_FETCH_TIMEOUT_MS, timeLeft)),
        headers: { 'User-Agent': USER_AGENT, Accept: 'image/*' },
      })
    } catch {
      return null
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      await res.body?.cancel()
      if (!location) return null
      try {
        url = await validateTarget(new URL(location, url).href)
      } catch {
        return null
      }
      continue
    }
    if (!res.ok) {
      await res.body?.cancel()
      return null
    }
    const mimeType = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (!ALLOWED_LOGO_CONTENT_TYPES.includes(mimeType)) {
      await res.body?.cancel()
      return null
    }

    const cap = Math.min(PER_LOGO_BYTES, remainingTotal)
    const chunks: Uint8Array[] = []
    let received = 0
    let overCap = false
    const reader = res.body?.getReader()
    if (reader) {
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          chunks.push(value)
          received += value.byteLength
          if (received > cap) {
            overCap = true
            await reader.cancel()
            break
          }
        }
      } catch {
        return null // body read timed out/aborted: skip to the next candidate, never throw
      }
    }
    if (overCap) return null // oversized — skip rather than return a truncated image

    const bytes = new Uint8Array(received)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return { bytes, mimeType, finalUrl: url }
  }
  return null
}

/** Tries up to MAX_LOGO_CANDIDATES_TRIED candidates in confidence order,
 * returning the bytes of the first one that fetches successfully. A
 * failure/oversized/timeout/wrong-content-type candidate is simply skipped
 * in favor of the next-best one; returns null once candidates or the
 * time/byte budget are exhausted. */
export async function discoverLogo(
  pages: { url: string; html: string }[],
  deadline: number,
): Promise<{ url: string; source: LogoSource; bytes: Uint8Array; mimeType: string } | null> {
  const candidates = rankLogoCandidates(pages).slice(0, MAX_LOGO_CANDIDATES_TRIED)
  if (candidates.length === 0) return null
  // Fetched in parallel (slow sites can take 10s+ per image, which serially blows the budget);
  // the byte budget is split evenly so the total cap still holds. Highest-ranked success wins.
  const perCandidateBytes = Math.floor(TOTAL_LOGO_BYTES / candidates.length)
  const results = await Promise.all(
    candidates.map(async (candidate) => {
      try {
        const target = await validateTarget(candidate.url) // SSRF guard, re-vetted per candidate
        return await fetchImage(target, perCandidateBytes, deadline)
      } catch {
        return null
      }
    }),
  )
  for (let i = 0; i < candidates.length; i++) {
    const fetched = results[i]
    if (fetched) {
      return { url: fetched.finalUrl.href, source: candidates[i].source, bytes: fetched.bytes, mimeType: fetched.mimeType }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// extractCssColorCandidates — CSS custom properties + inline style literals.
// ---------------------------------------------------------------------------

const WHITE_BLACK = new Set(['#ffffff', '#000000'])

function normalizeColor(raw: string): string | null {
  const trimmed = raw.trim()
  const hexMatch = /^#([0-9a-f]{3,8})$/i.exec(trimmed)
  if (hexMatch) {
    let hex = hexMatch[1].toLowerCase()
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('')
    else if (hex.length === 4) hex = hex.slice(0, 3).split('').map((c) => c + c).join('') // drop alpha nibble
    else if (hex.length === 8) hex = hex.slice(0, 6) // drop alpha byte
    else if (hex.length !== 6) return null
    return `#${hex}`
  }
  const rgbMatch = /^rgba?\(([^)]+)\)$/i.exec(trimmed)
  if (rgbMatch) {
    const parts = rgbMatch[1].split(',').map((p) => parseFloat(p.trim()))
    if (parts.length < 3 || parts.slice(0, 3).some((n) => Number.isNaN(n))) return null
    const [r, g, b] = parts.slice(0, 3).map((n) => Math.max(0, Math.min(255, Math.round(n))))
    return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`
  }
  return null
}

const CSS_VAR_COLOR_RE = /--(?:brand|color)[\w-]*\s*:\s*(#[0-9a-f]{3,8}|rgba?\([^)]+\))/gi
const COLOR_LITERAL_RE = /#[0-9a-f]{3,8}\b|rgba?\([^)]+\)/gi

/** Scans every page's raw HTML for --brand-… / --color-… custom-property
 * declarations inside <style> blocks and hex/rgb() literals inside inline
 * style="..." attributes. Custom properties are returned before inline
 * styles (a declared design-system variable is a stronger brand signal),
 * white/black dropped, capped at 6. */
export function extractCssColorCandidates(htmls: string[]): string[] {
  const seen = new Set<string>()
  const customProps: string[] = []
  const inlineStyles: string[] = []

  for (const html of htmls) {
    const styleBlocks = html.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) ?? []
    for (const block of styleBlocks) {
      const re = new RegExp(CSS_VAR_COLOR_RE)
      let match: RegExpExecArray | null
      while ((match = re.exec(block)) !== null) {
        const color = normalizeColor(match[1])
        if (color && !WHITE_BLACK.has(color) && !seen.has(color)) {
          seen.add(color)
          customProps.push(color)
        }
      }
    }
  }

  for (const html of htmls) {
    const inlineAttrs = html.match(/style\s*=\s*["'][^"']*["']/gi) ?? []
    for (const attr of inlineAttrs) {
      const re = new RegExp(COLOR_LITERAL_RE)
      let match: RegExpExecArray | null
      while ((match = re.exec(attr)) !== null) {
        const color = normalizeColor(match[0])
        if (color && !WHITE_BLACK.has(color) && !seen.has(color)) {
          seen.add(color)
          inlineStyles.push(color)
        }
      }
    }
  }

  return [...customProps, ...inlineStyles].slice(0, 6)
}

// ---------------------------------------------------------------------------
// Minimal PNG decoder (no external dependency — see the module header
// comment for why `imagescript` isn't used). Supports non-interlaced,
// 8-bit-depth grayscale (0) / RGB (2) / palette (3) / grayscale+alpha (4) / RGBA (6).
// Interlaced or 16-bit PNGs return null (best-effort skip).
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

interface DecodedPng {
  width: number
  height: number
  getRGBA(x: number, y: number): [number, number, number, number]
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

/** Inflates zlib (RFC 1950) data via the standard Web Streams API —
 * `DecompressionStream('deflate')` expects the zlib-wrapped format PNG's
 * IDAT stream already is, so no manual header stripping is needed. */
async function inflateZlib(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

async function decodePng(bytes: Uint8Array): Promise<DecodedPng | null> {
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return null
  }

  const idatParts: Uint8Array[] = []
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = -1
  let interlace = 0
  let palette: Uint8Array | null = null // PLTE: RGB triplets (colorType 3)
  let paletteAlpha: Uint8Array | null = null // tRNS: per-palette-entry alpha
  let offset = 8
  while (offset + 8 <= bytes.length) {
    const length = readUint32BE(bytes, offset)
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7])
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = readUint32BE(data, 0)
      height = readUint32BE(data, 4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'PLTE') {
      palette = data
    } else if (type === 'tRNS') {
      paletteAlpha = data
    } else if (type === 'IDAT') {
      idatParts.push(data)
    } else if (type === 'IEND') {
      break
    }
    offset += 8 + length + 4 // length + type + data + crc
  }

  if (!width || !height) return null
  if (interlace !== 0) return null // Adam7 — not supported, best-effort skip
  if (bitDepth !== 8) return null // only 8-bit depth supported, best-effort skip
  let channels: number
  if (colorType === 0) channels = 1
  else if (colorType === 2) channels = 3
  else if (colorType === 4) channels = 2
  else if (colorType === 6) channels = 4
  else if (colorType === 3 && palette) channels = 1 // 8-bit indexed, e.g. Next.js-optimized logos
  else return null
  if (idatParts.length === 0) return null

  let totalLen = 0
  for (const part of idatParts) totalLen += part.length
  const idat = new Uint8Array(totalLen)
  let idatOffset = 0
  for (const part of idatParts) {
    idat.set(part, idatOffset)
    idatOffset += part.length
  }

  let raw: Uint8Array
  try {
    raw = await inflateZlib(idat)
  } catch {
    return null
  }

  const stride = width * channels
  const out = new Uint8Array(height * stride)
  let pos = 0
  for (let y = 0; y < height; y++) {
    if (pos >= raw.length) return null // truncated stream — bail out
    const filterType = raw[pos]
    pos += 1
    const rowStart = y * stride
    const prevRowStart = (y - 1) * stride
    for (let x = 0; x < stride; x++) {
      const raw8 = raw[pos + x] ?? 0
      const a = x >= channels ? out[rowStart + x - channels] : 0
      const b = y > 0 ? out[prevRowStart + x] : 0
      const c = y > 0 && x >= channels ? out[prevRowStart + x - channels] : 0
      let value: number
      switch (filterType) {
        case 0:
          value = raw8
          break
        case 1:
          value = (raw8 + a) & 0xff
          break
        case 2:
          value = (raw8 + b) & 0xff
          break
        case 3:
          value = (raw8 + Math.floor((a + b) / 2)) & 0xff
          break
        case 4:
          value = (raw8 + paeth(a, b, c)) & 0xff
          break
        default:
          return null // unknown filter type — best-effort bail out
      }
      out[rowStart + x] = value
    }
    pos += stride
  }

  return {
    width,
    height,
    getRGBA(x, y) {
      const idx = y * stride + x * channels
      if (colorType === 3) {
        const i = out[idx]
        const alpha = paletteAlpha && i < paletteAlpha.length ? paletteAlpha[i] : 255
        return [palette![i * 3] ?? 0, palette![i * 3 + 1] ?? 0, palette![i * 3 + 2] ?? 0, alpha]
      }
      if (channels === 4) return [out[idx], out[idx + 1], out[idx + 2], out[idx + 3]]
      if (channels === 3) return [out[idx], out[idx + 1], out[idx + 2], 255]
      if (channels === 2) return [out[idx], out[idx], out[idx], out[idx + 1]]
      return [out[idx], out[idx], out[idx], 255]
    },
  }
}

// ---------------------------------------------------------------------------
// sampleDominantColors — PNG-only pixel sampling (see decodePng above).
// ---------------------------------------------------------------------------

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
}

function colorDistance(a: [number, number, number], b: [number, number, number]): number {
  return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)
}

const MAX_SAMPLED_PIXELS = 4_000
const TOP_BUCKETS = 8
const SIMILARITY_THRESHOLD = 24

/** Returns [] immediately (no decode attempted) unless mimeType is PNG —
 * JPEG/WebP/ICO decode are unsupported (see module header) and are treated
 * the same as a genuine decode failure. Any decode error also degrades to
 * [], never thrown further. */
export async function sampleDominantColors(bytes: Uint8Array, mimeType: string): Promise<string[]> {
  if (!/^image\/png$/i.test(mimeType)) return []
  try {
    const image = await decodePng(bytes)
    if (!image) return []
    const { width, height } = image
    const totalPixels = width * height
    if (totalPixels === 0) return []

    // Stride chosen so at most ~MAX_SAMPLED_PIXELS pixels are read regardless
    // of image resolution — keeps this O(1)-ish for a 4K logo.
    const stride = Math.max(1, Math.floor(Math.sqrt(totalPixels / MAX_SAMPLED_PIXELS)))
    const buckets = new Map<number, number>()
    for (let y = 0; y < height; y += stride) {
      for (let x = 0; x < width; x += stride) {
        const [r, g, b, a] = image.getRGBA(x, y)
        if (a < 200) continue // near-transparent
        const luminance = 0.299 * r + 0.587 * g + 0.114 * b
        if (luminance > 245 || luminance < 12) continue // near-white/near-black background fill
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4) // 4-bit-per-channel bucket (4096 total)
        buckets.set(key, (buckets.get(key) ?? 0) + 1)
      }
    }

    const top = [...buckets.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP_BUCKETS)
    const result: string[] = []
    for (const [key] of top) {
      const r = ((key >> 8) & 0xf) * 17
      const g = ((key >> 4) & 0xf) * 17
      const b = (key & 0xf) * 17
      const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`
      const rgb: [number, number, number] = [r, g, b]
      const tooClose = result.some((existing) => colorDistance(rgb, hexToRgb(existing)) < SIMILARITY_THRESHOLD)
      if (!tooClose) result.push(hex)
      if (result.length >= 6) break
    }
    return result
  } catch {
    return []
  }
}

// ---------------------------------------------------------------------------
// Shared by index.ts when merging CSS + image-sampled candidates.
// ---------------------------------------------------------------------------

export function dedupeColors(colors: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const color of colors) {
    const norm = color.toLowerCase()
    if (seen.has(norm)) continue
    seen.add(norm)
    result.push(norm)
  }
  return result
}
