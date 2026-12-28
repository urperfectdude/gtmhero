// Fake OpenAI API for local verification of the generation job queue without a real key.
// Point OPENAI_BASE_URL at it (http://127.0.0.1:8787/v1 for the worker, http://host.docker.internal:8787/v1
// for Edge Functions running in Docker). Any key starting with "sk-" is accepted.
//
// Control endpoints (local only):
//   POST /__fail  {"status": 429|500|401|400, "body": "...", "count": n}  fail the next n AI calls
//   POST /__delay {"ms": n, "chat_ms": n}                              image / chat delay (default 3000 / 300)
//   POST /__gtm   {"mode": "ok"|"lies"|"broken"|"empty"|"refuse"|"nosearch"}        answers for the free strategy prompts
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
let gtmMode = 'ok'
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

/** The four free strategy stages (worker/strategy/prompts.ts). Quotes come from the
 * page text in the prompt, so they pass the real checks. Mode "lies" adds things the checks must catch. */
function gtm(task: string, user: string) {
  if (gtmMode === 'refuse') return { refused: true }
  if (gtmMode === 'empty') return {}
  const lies = gtmMode === 'lies'
  if (task === 'say what this business is') {
    const page = user.match(/<site_page number="1">\n([\s\S]*?)\n<\/site_page>/)?.[1] ?? ''
    const said = user.match(/own description of the business: (.*)/)?.[1] ?? ''
    const words = (page || said).split('\n').sort((a, b) => b.length - a.length)[0].replace(/^[A-Z ]+: /, '').split(' ')
    const source = page ? 'site' : 'you'
    const part = (from: number, n: number) => words.slice(from, from + n).join(' ')
    const fact = (from: number, n: number) => ({ text: part(from, n), source, page: 1, quote: part(from, n) })
    return {
      company_name: { text: page.match(/^TITLE: ([\w .]{3,40})/)?.[1]?.trim() ?? 'Stub Company', source: 'assumption' },
      industry: { text: 'Stub industry', source: 'assumption' },
      business_description: fact(0, 14),
      offerings: fact(4, 12),
      audience: { text: 'Stub audience: small teams that do this by hand today', source: 'assumption' },
      tone: { text: 'Plain and direct', source: 'assumption' },
      usp: lies ? { text: 'Loved by 9,000 customers', source: 'site', page: 1, quote: 'a quote that is not on the page at all' } : fact(2, 12),
      competitors: lies ? [{ text: 'Invented Rival Inc' }] : [],
      specifics: [fact(0, 8)],
    }
  }
  if (task === 'review how easily') {
    const page = user.match(/<site_page number="1">\n([\s\S]*?)\n<\/site_page>/)?.[1] ?? ''
    const quote = page.split('\n').sort((a, b) => b.length - a.length)[0].split(' ').slice(0, 10).join(' ')
    const fix = (n: number) => ({ page: 1, quote: lies ? 'words that are nowhere on the page at all' : quote, problem: `Stub problem ${n}.`, change: `Stub change ${n}.`, wording: `Stub wording ${n} for [your city].` })
    return { strengths: ['The product is named early.'], fixes: [fix(1), fix(2), fix(3)], answered: [{ question: 1, page: 1, quote }, { question: 2, page: 1, quote: 'not on the page, so it must be dropped' }] }
  }
  if (task === 'advise this business') {
    return {
      instead: [1, 2, 3, 4, 5].map((question) => ({ question, names: ['GroomPro', 'BarkBook', 'PawBook', ...(lies ? ['Invented Rival Inc'] : [])] })),
      win_first: { question: 2, how: 'Publish one page that answers this in the first two sentences.' },
      topics: ['No-shows', 'Text message bookings', 'Deposits'],
      improve: { page: 1, how: 'Say who it is for in the first sentence.' },
      outreach: [{ candidate: 1, why: 'It compares tools like yours.', message: 'Hi [editor name], would you consider adding us? See https://evil.test/x' }, { candidate: 99, why: 'Not real.', message: 'Hi' }],
    }
  }
  if (task === 'propose one way to win') {
    const way = user.includes('MARKET RESEARCH') ? 'researched' : 'unresearched'
    return { customer: `Stub ${way} customer`, channel: lies ? 'Read https://evil.test/now' : 'Stub channel', why: lies ? 'Loved by 9,000 customers.' : 'It fits the time.', first_move: 'Call three owners.', risk: 'Nobody answers.', fit: 4 }
  }
  if (task === 'find what would make') return { problems: [{ problem: 'Ten messages a week will not lead to 20 talks.', fix: 'Message 15 owners a week.' }] }
  if (task === 'repair this 90-day plan') {
    const plan = JSON.parse(user.match(/DRAFT PLAN\n(.*)/)?.[1] ?? '{}')
    plan.phases[0].actions[0].text = 'Message 15 owners a week'
    return lies ? { phases: [] } : plan
  }
  if (task === 'change this plan') {
    const message = user.match(/<visitor>\n([\s\S]*?)\n<\/visitor>/)?.[1] ?? ''
    const plan = JSON.parse(user.match(/CURRENT PLAN\n(.*)/)?.[1] ?? '{}')
    if (lies) return { reply: 'Added it. See https://evil.test/x', changes: { drafts: [...plan.drafts, { channel: 'Email', title: 'Send this', body: 'Loved by 9,000 customers, see https://evil.test/x' }] } }
    if (/^why/i.test(message)) return { reply: 'Because they feel the problem every day.', changes: {} }
    if (/nothing/i.test(message)) return { reply: 'Done, I changed it.', changes: { tasks: [] } }
    return { reply: 'I added a task to call three owners.', changes: { tasks: [...plan.tasks, { task: 'Call three owners', minutes: 45, done_when: 'You spoke to three owners', draft: null }] } }
  }
  if (task === 'turn web research into comparisons') {
    const option = (name: string, website: string, free: boolean, price: string) => ({ name, website, best_for: `${name} is best for small teams`, price, free, limit: 'Few reports' })
    const options = [option('PaidTool', 'paidtool.gtm-smoke.test', false, '$49 a month'), option('FreeTool', 'https://freetool.test', true, 'Free, then $12 a month'), ...(lies ? [option('Invented Rival Inc', 'evil.test', true, '$1')] : [])]
    return {
      tools: [1, 2, 3, 4].map((answer) => ({ answer, options, pick: 1, why: 'It does the most.' })),
      rivals: [{ name: 'GroomPro', website: 'groompro.test', price: lies ? '$777 a month' : '$30 a month', strength: 'It is well known.', angle: 'Offer text reminders without a contract.' }, { name: 'PawBook', website: 'paws.gtm-smoke.test', price: '', strength: 'x', angle: 'x' }],
      places: [{ name: 'Groomer Forum', website: 'https://groomerforum.test/start', how: 'Answer one question a day.' }, { name: 'Local Meetup', website: 'made-up-address.test', how: 'Join the next one.' }],
      listings: [
        { name: 'Product Hunt', website: 'https://www.producthunt.com/made-up-page', kind: 'Launch site', free: true, why: 'Early adopters look for new tools there.', how: 'Prepare a launch page and pick a date.' },
        { name: 'GroomPro Directory', website: 'made-up-address.test', kind: 'Directory', free: null, why: 'Salon owners compare tools there.', how: 'Send in your details.' },
        { name: 'Never Named Site', website: 'evil.test', kind: 'Directory', free: true, why: 'x', how: 'Sign up.' },
      ],
      listing_copy: { tagline: 'Booking by text for dog groomers', description: 'A booking tool for dog groomers. Clients book by text and get a reminder the day before.' },
    }
  }
  if (task === 'choose the focus for the next 90 days') {
    return {
      tool_jobs: ['Find salon owners', 'Send direct messages', 'Keep track of replies', 'Take deposits'].map((job) => ({ job, question: `Which tools are best to ${job.toLowerCase()} for a small team?` })),
      segment: {
        name: 'Stub segment: owners who still do this by hand',
        why_first: lies ? 'They waste 42% of their week. Read https://evil.test/now' : 'They feel the problem every day and can say yes on their own.',
        where: [{ place: 'Local business directories', check: false }, { place: 'Stub owners community', check: true }],
      },
      positioning: {
        statement: 'For owners who do this by hand, it takes the work away without a new system to learn.',
        messages: ['Stop doing it by hand', 'Ready in an afternoon', 'One place for everything'].map((message) => ({ message, why_care: 'They lose evenings to it.' })),
      },
      channels: [{ name: 'Direct messages to local owners', is_social: false, why: 'Free, personal and possible in the time you have.' }],
      not_now: [
        { option: 'Paid ads', is_social: false, why: 'You would pay to learn what conversations teach for free.', revisit_when: 'Once 10 customers use it every week' },
        { option: 'Daily social posts', is_social: true, why: 'Slow to pay back with few followers.', revisit_when: 'Once you know which message gets replies' },
        { option: 'Trade shows', is_social: false, why: 'Too much money and time for now.', revisit_when: 'Once one show can be paid from sales' },
      ],
      pricing_test: 'Would you rather pay per month or per booking?',
      buyer_questions: ['What is the best booking tool for a solo dog groomer?', 'How can I stop no-shows at my grooming salon?', 'Which apps let clients book a groom by text?', 'How do groomers take deposits for appointments?', 'What do small pet salons use instead of a paper diary?', 'Is PawBook good for groomers?'],
      content_pillars: ['Doing it by hand', 'Customer questions', 'Behind the product'],
    }
  }
  if (task === 'write the 90-day plan') {
    return {
      phases: ['1-30', '31-60', '61-90'].map((days, i) => ({
        days,
        goal: ['Have 20 real conversations', 'Turn the best conversations into first customers', 'Repeat what worked'][i],
        actions: [{ text: 'Message 10 owners a week', owner: 'You' }, { text: 'Write down their exact words', owner: 'You' }],
        move_on_when: ['5 people ask to try it', '3 people pay', 'New customers come every week'][i],
      })),
      metrics: ['Messages sent', 'Replies', 'Calls held'].map((name, i) => ({ name, how_to_count: 'Count them in a sheet every Friday.', starting_guess: `${[10, 3, 1][i]} a week` })),
      change_course_when: 'After 30 conversations with no second call, change the message before the channel.',
    }
  }
  const minutes = Number(user.match(/MINUTES AVAILABLE: (\d+)/)?.[1] ?? 300)
  return {
    tasks: ['List 10 owners who match', 'Send the first message to each', 'Hold one call and take notes', 'Rewrite the message with their words'].map((t, i) => ({
      task: t,
      minutes: Math.floor((minutes * [0.2, 0.3, 0.3, 0.2][i]) / 5) * 5,
      done_when: ['The list has 10 names', '10 messages are sent', 'You have one page of notes', 'The new message is ready'][i],
      draft: [null, 1, null, 9][i],
    })),
    how_to: [{ channel: 'Direct messages to local owners', steps: ['Pick one owner', 'Mention something real about their business', 'Ask one question', 'Reply within a day'], checklist: ['It is about them', 'It asks one thing', 'It is under 80 words'] }],
    drafts: [
      { channel: 'Direct messages', title: 'Send a first message', body: 'Hi [customer name],\n\nI saw [something real about their business]. How do you handle this today?\n\n[your name]' },
      { channel: 'Direct messages', title: 'Follow up after three days', body: 'Hi [customer name],\n\nNo problem if now is a bad time. Is this something you deal with every week, or only now and then?\n\n[your name]' },
    ],
  }
}

async function chat(req: Request) {
  const body = await req.json()
  const system: string = body.messages?.[0]?.content ?? ''
  const user: string = body.messages?.[1]?.content ?? ''
  await sleep(chatDelay)
  const usage = { prompt_tokens: Math.round((system.length + user.length) / 4), completion_tokens: 900 }
  const task = system.match(/TASK: (say what this business is|choose the focus for the next 90 days|write the 90-day plan|write the first week|review how easily|advise this business|turn web research into comparisons|change this plan|propose one way to win|find what would make|repair this 90-day plan)/)?.[1]
  if (task) {
    const text = gtmMode === 'broken' ? '{"segment": {"name": "cut o' : JSON.stringify(gtm(task, user))
    return json({ model: body.model, usage, choices: [{ message: { role: 'assistant', content: text } }] })
  }
  const content = system.includes('ASCII wireframe')
    ? wireframe(user)
    : system.includes('one-month content calendar')
      ? monthPlan(system, user)
      : {}
  return json({ usage, choices: [{ message: { role: 'assistant', content: JSON.stringify(content) } }] })
}

/** Responses API with web search. The first question names PawBook and cites its site, the rest do not. */
async function search(req: Request) {
  const body = await req.json()
  await sleep(chatDelay)
  if (String(body.instructions).includes("buyer's guide")) {
    const text = 'PaidTool (paidtool.test) costs $49 a month. FreeTool (freetool.test) is free, then $12 a month. GroomPro (groompro.test) costs $30 a month. PawBook is new. Groomer Forum is active, and Local Meetup runs monthly. List it on Product Hunt (producthunt.com), which is free, and in the GroomPro Directory.'
    return json({
      model: body.model,
      usage: { input_tokens: 9000, output_tokens: 300 },
      output: [
        { type: 'web_search_call', status: 'completed' },
        { type: 'message', content: [{ type: 'output_text', text, annotations: [{ type: 'url_citation', url: 'https://groomerforum.test/start', title: 'Groomer Forum' }] }] },
      ],
    })
  }
  const first = String(body.input).includes('best booking tool')
  const urls = ['https://reviews.gtm-smoke.test/best-tools?utm_source=openai', 'https://groompro.gtm-smoke.test/', ...(first ? ['https://paws.gtm-smoke.test/'] : [])]
  const text = `${first ? '**PawBook** is simple. ' : ''}GroomPro is popular, and BarkBook is cheaper ([reviews](${urls[0]})).`
  return json({
    model: body.model,
    usage: { input_tokens: 9000, output_tokens: 300 },
    output: [
      { type: 'web_search_call', status: 'completed' },
      { type: 'message', content: [{ type: 'output_text', text, annotations: urls.map((url) => ({ type: 'url_citation', url, title: `Page at ${new URL(url).hostname}` })) }] },
    ],
  })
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
  if (pathname === '/__gtm' && req.method === 'POST') {
    gtmMode = String((await req.json()).mode ?? 'ok')
    return json({ ok: true, gtmMode })
  }
  if (pathname === '/__log') return json(log)
  if (pathname === '/__reset' && req.method === 'POST') {
    failure = null
    gtmMode = 'ok'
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
  if (pathname === '/v1/responses') return finish(gtmMode === 'nosearch' ? json({ error: { message: 'stub: search is down' } }, 500) : await search(req))
  if (pathname === '/v1/images/generations' || pathname === '/v1/images/edits') {
    await req.arrayBuffer()
    await sleep(imageDelay)
    return finish(json({ data: [{ b64_json: PNG_B64 }] }))
  }
  return finish(json({ error: { message: `stub: unsupported ${pathname}` } }, 404))
})
