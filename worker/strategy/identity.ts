// Who is asking and which site it is about, without keeping either in the clear.

const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('')
const bytes = (text: string) => new TextEncoder().encode(text)

export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', bytes(text)))
}

export async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, bytes(text)))
}

/** The caller's address, for the visitor limit only. IPv6 is cut to its /64, which is one connection.
 * The last entry of x-forwarded-for is the one our own reverse proxy added. Earlier entries come from the
 * caller and can be faked. This is right for exactly one proxy: with a CDN in front (Cloudflare's orange
 * cloud), the last entry would be the CDN. The service must only be reachable through the proxy.
 * Without an address, everyone shares one bucket. */
export function clientAddress(req: Request): string {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',').at(-1)!.trim().toLowerCase()
  if (!ip) return 'unknown'
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip)
  if (v4) return v4[1]
  if (!ip.includes(':')) return 'unknown'
  const [head, tail] = ip.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')
}

/** The address to read, and the key its public text is cached under: host without www, path and query. */
export function siteKey(raw: string): { url: string; key: string } | null {
  let value = raw.trim()
  if (!value) return null
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`
  try {
    const url = new URL(value)
    url.hash = ''
    url.username = ''
    url.password = ''
    if (!url.hostname.includes('.') || url.href.length > 300) return null
    const key = `${url.hostname.replace(/^www\./, '')}${url.port ? `:${url.port}` : ''}${url.pathname.replace(/\/$/, '')}${url.search}`
    return { url: url.href, key }
  } catch {
    return null
  }
}
