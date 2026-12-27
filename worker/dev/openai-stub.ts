// Fake OpenAI API for local verification of the generation job queue without a real key.
// Point OPENAI_BASE_URL at it (http://127.0.0.1:8787/v1 for the worker, http://host.docker.internal:8787/v1
// for Edge Functions running in Docker). Any key starting with "sk-" is accepted.
//
// Control endpoints (local only):
//   POST /__fail  {"status": 429|500|401|400, "body": "...", "count": n}  fail the next n AI calls
//   POST /__delay {"ms": n, "chat_ms": n}                              image / chat delay (default 3000 / 300)
//   GET  /__log                                                         calls with start/end + key last four
//   POST /__reset                                                       clear failures, delay and log
const PORT = Number(Deno.env.get('STUB_PORT') ?? 8787)
const HOSTNAME = Deno.env.get('STUB_HOSTNAME') ?? '127.0.0.1'
const DEFAULT_IMAGE_DELAY = Number(Deno.env.get('STUB_IMAGE_DELAY_MS') ?? 3000)
const DEFAULT_CHAT_DELAY = Number(Deno.env.get('STUB_CHAT_DELAY_MS') ?? 300)

interface LogEntry {
  id: number
  path: string
  key_last_four: string
  started_at: number
  ended_at?: number
  status?: number
}

let imageDelay = DEFAULT_IMAGE_DELAY
let chatDelay = DEFAULT_CHAT_DELAY
let failure: { status: number; body: string; count: number } | null = null
let log: LogEntry[] = []
let nextId = 1

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ── Minimal solid-color PNG encoder (no deps) ───────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}
async function solidPng(size: number, rgb: [number, number, number]): Promise<Uint8Array> {
  const raw = new Uint8Array(size * (1 + size * 3))
  for (let y = 0; y < size; y++) {
    const row = y * (1 + size * 3)
    for (let x = 0; x < size; x++) raw.set(rgb, row + 1 + x * 3)
  }
  const deflated = new Uint8Array(
    await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer(),
  )
  const ihdr = new Uint8Array(13)
  const v = new DataView(ihdr.buffer)
  v.setUint32(0, size)
  v.setUint32(4, size)
  ihdr.set([8, 2, 0, 0, 0], 8) // 8-bit RGB
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflated),
    chunk('IEND', new Uint8Array()),
  ]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}
const PNG_B64 = await (async () => {
  const png = await solidPng(1024, [79, 70, 229])
  let s = ''
  for (let i = 0; i < png.length; i += 0x8000) s += String.fromCharCode(...png.subarray(i, i + 0x8000))
  return btoa(s)
})()

// ── Canned chat responses ───────────────────────────────────────────────────
function monthPlan(system: string, user: string) {
  const count = Number(system.match(/Exactly (\d+) items/)?.[1] ?? 8)
  const monthName = user.match(/MONTH: ([A-Za-z]+ \d{4})/)?.[1] ?? 'January 2030'
  const first = new Date(`1 ${monthName} 00:00:00 UTC`)
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  const styleId = system.split('BRAND VISUAL STYLES')[1]?.match(/^- ([a-z0-9_-]+): /m)?.[1] ?? null
  const items = Array.from({ length: count }, (_, i) => {
    const day = Math.min(days, 1 + Math.floor((i * days) / count))
    const date = `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    const contentType = i === count - 1 ? 'video' : i % 4 === 3 ? 'carousel' : 'single_graphic'
    return {
      date,
      time: ['09:00', '12:30', '17:30'][i % 3],
      title: `Stub post ${i + 1}`,
      caption: `Stub caption ${i + 1}. #stub`,
      hashtags: ['#stub'],
      content_type: contentType,
      theme: 'Stub theme',
      priority: 'medium',
      headline: `Stub headline ${i + 1}`,
      hook: 'Stub hook',
      cta: 'Learn more',
      visual_style: contentType === 'single_graphic' ? styleId : null,
    }
  })
  return { items }
}

function wireframe(user: string) {
  const title = user.match(/POST TITLE: (.*)/)?.[1] ?? 'Post'
  const ascii = [
    '+------------------------------------------+',
    '| [LOGO]                                   |',
    '|                                          |',
    `| ${title.slice(0, 40).padEnd(40)} |`,
    '|                                          |',
    '| [VISUAL: abstract shape]                 |',
    '|                                          |',
    '| Learn more                               |',
    '+------------------------------------------+',
  ].join('\n')
  return {
    slides: [
      {
        ascii,
        copy: { headline: title, subline: '', cta: 'Learn more', highlight_words: [] },
        graphic_prompt: `Stub graphic prompt for ${title}.`,
        alt_text: `Stub graphic for ${title}`,
        asset_requests: [],
      },
    ],
  }
}

async function chat(req: Request) {
  const body = await req.json()
  const system: string = body.messages?.[0]?.content ?? ''
  const user: string = body.messages?.[1]?.content ?? ''
  await sleep(chatDelay)
  const content = system.includes('ASCII wireframe')
    ? wireframe(user)
    : system.includes('one-month content calendar')
      ? monthPlan(system, user)
      : {}
  return json({ choices: [{ message: { role: 'assistant', content: JSON.stringify(content) } }] })
}

Deno.serve({ port: PORT, hostname: HOSTNAME }, async (req) => {
  const { pathname } = new URL(req.url)

  if (pathname === '/__fail' && req.method === 'POST') {
    const b = await req.json()
    failure = { status: Number(b.status ?? 500), body: String(b.body ?? '{"error":{"message":"stub failure"}}'), count: Number(b.count ?? 1) }
    return json({ ok: true, failure })
  }
  if (pathname === '/__delay' && req.method === 'POST') {
    const b = await req.json()
    if (b.ms != null) imageDelay = Number(b.ms)
    if (b.chat_ms != null) chatDelay = Number(b.chat_ms)
    return json({ ok: true, imageDelay, chatDelay })
  }
  if (pathname === '/__log') return json(log)
  if (pathname === '/__reset' && req.method === 'POST') {
    failure = null
    imageDelay = DEFAULT_IMAGE_DELAY
    chatDelay = DEFAULT_CHAT_DELAY
    log = []
    return json({ ok: true })
  }

  if (!pathname.startsWith('/v1/')) return json({ error: { message: 'not found' } }, 404)
  const key = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '')
  if (!key.startsWith('sk-')) return json({ error: { message: 'Incorrect API key provided.' } }, 401)
  if (pathname === '/v1/models') {
    return json({ data: [{ id: 'gpt-image-1' }, { id: 'gpt-5' }] })
  }

  const entry: LogEntry = { id: nextId++, path: pathname, key_last_four: key.slice(-4), started_at: Date.now() }
  log.push(entry)
  const finish = (res: Response) => {
    entry.ended_at = Date.now()
    entry.status = res.status
    return res
  }

  if (failure && failure.count > 0) {
    failure.count--
    const { status, body } = failure
    if (failure.count === 0) failure = null
    await sleep(50)
    return finish(new Response(body, { status, headers: { 'Content-Type': 'application/json' } }))
  }

  if (pathname === '/v1/chat/completions') return finish(await chat(req))
  if (pathname === '/v1/images/generations' || pathname === '/v1/images/edits') {
    await req.arrayBuffer()
    await sleep(imageDelay)
    return finish(json({ data: [{ b64_json: PNG_B64 }] }))
  }
  return finish(json({ error: { message: `stub: unsupported ${pathname}` } }, 404))
})
