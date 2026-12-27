// One HTTP/1.1 GET to an address that has already been vetted (see validateTarget in crawl.ts).
// Plain `fetch` looks the hostname up again, so a hostile DNS server could answer with a public
// address for the check and a private one for the request. Here the socket goes straight to a vetted
// address, and TLS is still checked against the real hostname. Never fall back to `fetch`.

export type Resolve = (host: string, type: 'A' | 'AAAA') => Promise<string[]>
export type Connect = (options: { hostname: string; port: number }) => Promise<Deno.Conn>

/** The two network calls, replaceable in tests. */
export interface Net {
  resolve: Resolve
  connect: Connect
}

export const realNet: Net = {
  resolve: (host, type) => Deno.resolveDns(host, type),
  connect: (options) => Deno.connect(options),
}

/** A URL together with the only addresses it may be fetched from. */
export interface VettedTarget {
  url: URL
  addresses: string[]
}

export interface PinnedResponse {
  status: number
  headers: Headers
  /** Empty unless `wantBody` said yes. */
  body: Uint8Array
  /** The body was longer than `maxBytes` and was cut there. */
  truncated: boolean
}

const MAX_HEADER_BYTES = 64 * 1024
const MAX_ADDRESSES_TRIED = 3

/** The server hung up before the answer was complete. */
export class EarlyCloseError extends Error {
  override name = 'EarlyCloseError'
}

/** Buffered reads over a connection. */
class Reader {
  #conn: Deno.Conn
  #buffer = new Uint8Array(0)
  constructor(conn: Deno.Conn) {
    this.#conn = conn
  }

  /** Reads more into the buffer. False at the end of the stream. */
  async #fill(): Promise<boolean> {
    const chunk = new Uint8Array(32 * 1024)
    const n = await this.#conn.read(chunk)
    if (n === null) return false
    const next = new Uint8Array(this.#buffer.length + n)
    next.set(this.#buffer)
    next.set(chunk.subarray(0, n), this.#buffer.length)
    this.#buffer = next
    return true
  }

  async line(limit: number): Promise<string> {
    let from = 0
    while (true) {
      const end = this.#buffer.indexOf(10, from)
      if (end >= 0) {
        if (end > limit) throw new Error('Response header too long')
        const line = new TextDecoder('latin1').decode(this.#buffer.subarray(0, end)).replace(/\r$/, '')
        this.#buffer = this.#buffer.subarray(end + 1)
        return line
      }
      from = this.#buffer.length
      if (from > limit) throw new Error('Response header too long')
      if (!(await this.#fill())) throw new EarlyCloseError('Connection closed early')
    }
  }

  /** Up to `max` bytes, or null at the end of the stream. */
  async some(max: number): Promise<Uint8Array | null> {
    if (this.#buffer.length === 0 && !(await this.#fill())) return null
    const out = this.#buffer.subarray(0, max)
    this.#buffer = this.#buffer.subarray(out.length)
    return out
  }
}

function concat(chunks: Uint8Array[], length: number): Uint8Array {
  const out = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

async function readBody(reader: Reader, headers: Headers, maxBytes: number): Promise<{ body: Uint8Array; truncated: boolean }> {
  const chunks: Uint8Array[] = []
  let received = 0
  /** Copies `length` bytes (or everything until the end). True once the cap is reached. */
  const take = async (length: number | null): Promise<boolean> => {
    let left = length ?? Infinity
    while (left > 0) {
      if (received >= maxBytes) return true
      let part: Uint8Array | null
      try {
        part = await reader.some(Math.min(left, maxBytes - received))
      } catch (err) {
        // Many servers close TLS without the goodbye message. Without a stated length, that is the end.
        if (length === null && err instanceof Deno.errors.UnexpectedEof) return false
        throw err
      }
      if (!part) {
        if (length !== null) throw new EarlyCloseError('Connection closed early')
        return false
      }
      chunks.push(part.slice())
      received += part.length
      left -= part.length
    }
    return false
  }

  let truncated = false
  if (/\bchunked\b/i.test(headers.get('transfer-encoding') ?? '')) {
    while (true) {
      const sizeText = (await reader.line(1024)).split(';')[0].trim()
      if (!/^[0-9a-f]{1,8}$/i.test(sizeText)) throw new Error('Malformed chunked response')
      const size = parseInt(sizeText, 16)
      if (size === 0) break
      if (await take(size)) {
        truncated = true
        break
      }
      await reader.line(2) // the line break after each chunk
    }
  } else {
    const length = headers.get('content-length')
    truncated = await take(length && /^\d+$/.test(length) ? Number(length) : null)
  }
  return { body: concat(chunks, received), truncated }
}

/** Unpacks gzip or deflate from servers that ignore `Accept-Encoding: identity`, under the same cap. */
async function decode(body: Uint8Array, truncated: boolean, encoding: string, maxBytes: number) {
  const format = encoding === 'x-gzip' ? 'gzip' : encoding
  if (format !== 'gzip' && format !== 'deflate') throw new Error('Unsupported content encoding')
  const reader = new Blob([new Uint8Array(body)]).stream().pipeThrough(new DecompressionStream(format)).getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return { body: concat(chunks, received), truncated }
      const part = value.subarray(0, maxBytes - received)
      chunks.push(part)
      received += part.length
      if (received >= maxBytes) {
        reader.cancel().catch(() => {})
        return { body: concat(chunks, received), truncated: true }
      }
    }
  } catch (err) {
    if (truncated) return { body: concat(chunks, received), truncated } // the packed data was cut short
    throw err
  }
}

/** Fetches `target` once. Redirects are returned, not followed: each hop must be vetted again. */
export async function pinnedFetch(
  target: VettedTarget,
  options: {
    headers: Record<string, string>
    timeoutMs: number
    maxBytes: number
    /** Decides from the status and headers whether the body is worth downloading. */
    wantBody: (status: number, headers: Headers) => boolean
  },
  net: Net = realNet,
): Promise<PinnedResponse> {
  const { url } = target
  const secure = url.protocol === 'https:'
  const port = Number(url.port) || (secure ? 443 : 80)
  let conn: Deno.Conn | null = null
  let expired = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const close = () => {
    try {
      conn?.close()
    } catch {
      // already closed
    }
  }

  const run = async (): Promise<PinnedResponse> => {
    let lastError: unknown = new Error('No address to connect to')
    for (const address of target.addresses.slice(0, MAX_ADDRESSES_TRIED)) {
      try {
        const opened = await net.connect({ hostname: address, port })
        conn = opened
        if (expired) {
          close()
          throw new Error('Timed out')
        }
        break
      } catch (err) {
        if (expired) throw err
        lastError = err
      }
    }
    if (!conn) throw lastError
    if (secure) {
      conn = await Deno.startTls(conn as Deno.TcpConn, {
        hostname: url.hostname.replace(/^\[|\]$/g, ''),
        alpnProtocols: ['http/1.1'],
      })
      if (expired) {
        close()
        throw new Error('Timed out')
      }
    }

    const lines = [`GET ${url.pathname}${url.search} HTTP/1.1`, `Host: ${url.host}`]
    for (const [name, value] of Object.entries(options.headers)) lines.push(`${name}: ${value}`)
    lines.push('Accept-Encoding: identity', 'Connection: close', '', '')
    let request = new TextEncoder().encode(lines.join('\r\n'))
    while (request.length) request = request.subarray(await conn.write(request))

    const reader = new Reader(conn)
    let status = 0
    let headers = new Headers()
    do {
      let budget = MAX_HEADER_BYTES
      const statusLine = await reader.line(budget)
      status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(statusLine)?.[1])
      if (!status) throw new Error('Not an HTTP response')
      headers = new Headers()
      while (true) {
        const line = await reader.line(budget)
        if (!line) break
        budget -= line.length
        const colon = line.indexOf(':')
        if (colon < 1) continue
        try {
          headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim())
        } catch {
          // skip a malformed header
        }
      }
    } while (status < 200) // 1xx: an interim answer, the real one follows

    if (!options.wantBody(status, headers)) return { status, headers, body: new Uint8Array(0), truncated: false }
    const { body, truncated } = await readBody(reader, headers, options.maxBytes)
    const encoding = (headers.get('content-encoding') ?? '').trim().toLowerCase()
    if (encoding && encoding !== 'identity') return { status, headers, ...(await decode(body, truncated, encoding, options.maxBytes)) }
    return { status, headers, body, truncated }
  }

  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          expired = true
          close()
          reject(new Error('Timed out'))
        }, options.timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
    close()
  }
}
