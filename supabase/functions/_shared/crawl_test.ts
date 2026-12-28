// SSRF checks for the crawler, with a fake resolver and a local server. Run with:
//   deno task --config worker/deno.json test
import { CrawlError, crawlSite, statedProfile, validateTarget } from './crawl.ts'
import { type Net, pinnedFetch } from './pinnedFetch.ts'

function assert(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
async function refused(run: () => Promise<unknown>, message: string) {
  try {
    await run()
  } catch (err) {
    assert(err instanceof CrawlError && err.status === 400, `${message}: refused for the wrong reason (${err})`)
    return
  }
  throw new Error(`${message}: was allowed`)
}

const PUBLIC = '93.184.216.34'
const text = 'We build a booking tool for dog groomers. '.repeat(20)

/** Every connection goes to a local server, whatever address was asked for; the address is recorded. */
function fakeNet(port: number, answers: Record<string, string[][]>): Net & { lookups: string[]; dialled: string[] } {
  const lookups: string[] = []
  const dialled: string[] = []
  return {
    lookups,
    dialled,
    resolve: (host, type) => {
      if (type === 'AAAA') return Promise.reject(new Error('no AAAA'))
      const list = answers[host]
      if (!list) return Promise.reject(new Error('NXDOMAIN'))
      const nth = lookups.filter((h) => h === host).length
      lookups.push(host)
      return Promise.resolve(list[Math.min(nth, list.length - 1)])
    },
    connect: ({ hostname }) => {
      dialled.push(hostname)
      return Deno.connect({ hostname: '127.0.0.1', port })
    },
  }
}

async function withServer(handler: (req: Request) => Response | Promise<Response>, run: (port: number) => Promise<void>) {
  const server = Deno.serve({ port: 0, hostname: '127.0.0.1', onListen: () => {} }, handler)
  try {
    await run(server.addr.port)
  } finally {
    await server.shutdown()
  }
}
const html = (body: string) => new Response(`<title>Site</title><p>${body}</p>`, { headers: { 'content-type': 'text/html' } })

Deno.test('DNS rebinding: one lookup, and the vetted address is the one dialled', async () => {
  await withServer((req) => html(`${text} host=${req.headers.get('host')}`), async (port) => {
    const net = fakeNet(port, { 'rebind.test': [[PUBLIC], ['127.0.0.1']] })
    const { pages } = await crawlSite('http://rebind.test/', { net })
    assert(net.lookups.length === 1, `looked up ${net.lookups.length} times`)
    assert(net.dialled.every((a) => a === PUBLIC), `dialled ${net.dialled}`)
    assert(pages[0].text.includes('host=rebind.test'), 'real hostname not sent')
  })
})

Deno.test('refuses private targets, including addresses that wrap a private IPv4', async () => {
  const targets = [
    'http://127.0.0.1/', 'http://10.0.0.5/', 'http://169.254.169.254/latest/meta-data', 'http://100.64.0.1/', 'http://192.168.1.1/',
    'http://198.18.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[fd00::1]/',
    'http://[fe80::1]/', 'http://[64:ff9b::7f00:1]/', 'http://[2002:7f00:1::]/', 'http://[2001::1]/', 'http://[2001:0:1::1]/',
    'http://localhost/', 'http://localhost./', 'http://db.internal/', 'http://db.internal./', 'http://printer.local/', 'ftp://example.com/', 'http://example.com:8080/',
  ]
  for (const target of targets) await refused(() => validateTarget(target), target)
})

Deno.test('refuses a name when any of its addresses is private', async () => {
  const net: Net = {
    resolve: (_host, type) => Promise.resolve(type === 'A' ? [PUBLIC] : ['64:ff9b::a00:1']),
    connect: () => Promise.reject(new Error('must not connect')),
  }
  await refused(() => validateTarget('https://mixed.test/', net), 'NAT64 answer')
})

Deno.test('refuses a redirect and skips links that lead to a private address', async () => {
  await withServer((req) => {
    const { pathname } = new URL(req.url)
    if (pathname === '/go') return new Response(null, { status: 302, headers: { location: 'http://inside.test/secret' } })
    if (pathname === '/about') return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } })
    return html(`${text}<a href="/about">About</a><a href="/pricing">Pricing</a>`)
  }, async (port) => {
    const net = fakeNet(port, { 'site.test': [[PUBLIC]], 'inside.test': [['10.0.0.1']] })
    await refused(() => crawlSite('http://site.test/go', { net }), 'redirect')
    const { pages } = await crawlSite('http://site.test/', { net })
    assert(pages.length === 2, `expected the homepage and /pricing, got ${pages.map((p) => p.url)}`)
    assert(net.dialled.every((a) => a === PUBLIC), `dialled ${net.dialled}`)
  })
})

Deno.test('pinnedFetch: chunked, gzip, byte cap and timeout', async () => {
  await withServer(async (req) => {
    const { pathname } = new URL(req.url)
    if (pathname === '/slow') await new Promise((r) => setTimeout(r, 700))
    if (pathname === '/gzip') {
      const packed = new Blob(['z'.repeat(5000)]).stream().pipeThrough(new CompressionStream('gzip'))
      return new Response(packed, { headers: { 'content-encoding': 'gzip' } })
    }
    let n = 0
    return new Response(new ReadableStream({
      pull(c) {
        if (n++ === 50) c.close()
        else c.enqueue(new TextEncoder().encode('x'.repeat(1000)))
      },
    }))
  }, async (port) => {
    const net = fakeNet(port, {})
    const get = (path: string, maxBytes = 1e6, timeoutMs = 500) =>
      pinnedFetch({ url: new URL(`http://h.test${path}`), addresses: [PUBLIC] }, { headers: {}, timeoutMs, maxBytes, wantBody: () => true }, net)
    const whole = await get('/')
    assert(whole.body.length === 50_000 && !whole.truncated, `chunked: ${whole.body.length}`)
    const cut = await get('/', 1500)
    assert(cut.body.length === 1500 && cut.truncated, `cap: ${cut.body.length}`)
    const packed = await get('/gzip')
    assert(packed.body.length === 5000, `gzip: ${packed.body.length}`)
    const bomb = await get('/gzip', 1000)
    assert(bomb.body.length === 1000 && bomb.truncated, `gzip cap: ${bomb.body.length}`)
    const failed = await get('/slow').then(() => 'answered', (e) => e.message)
    assert(failed === 'Timed out', `timeout: ${failed}`)
  })
})

Deno.test('an empty page at one address: the real homepage at www is read instead', async () => {
  await withServer((req) => req.headers.get('host')?.startsWith('www.') ? html(text) : html('Support'), async (port) => {
    const net = fakeNet(port, { 'pawbook.test': [[PUBLIC]], 'www.pawbook.test': [[PUBLIC]], 'inside.test': [[PUBLIC]], 'www.inside.test': [['10.0.0.1']] })
    const { pages } = await crawlSite('http://pawbook.test/', { net })
    assert(pages[0].url === 'http://www.pawbook.test/' && pages[0].text.includes('dog groomers'), `read ${pages[0].url}`)
    await crawlSite('http://inside.test/', { net }).catch(() => {})
    assert(!net.dialled.includes('10.0.0.1'), 'the other address is checked like any other')
  })
})

Deno.test('statedProfile: name and description from the site itself', () => {
  const name = (html: string, url = 'https://www.pawbook.com/') => statedProfile(html, url).name
  assert(name('<title>Booking for groomers | PawBook</title>') === 'PawBook', 'the part that matches the address')
  assert(name('<title>Paw Book: easy booking</title>') === 'Paw Book', 'spaces do not matter')
  assert(name('<meta property="og:site_name" content="PawBook &amp; Co"><title>Home</title>') === 'PawBook & Co', 'site name first')
  assert(name('<title>Home</title>') === 'Pawbook', 'the address when nothing matches')
  const page = '<meta name="description" content="Booking for\n dog groomers.">'
  assert(statedProfile(page, 'https://pawbook.com').description === 'Booking for dog groomers.', 'description on one line')
  const about = (html: string) => statedProfile(html, 'https://pawbook.com').description
  assert(about(`<meta name="description" content="We're the booking tool for groomers.">`) === "We're the booking tool for groomers.", 'an apostrophe does not end it')
  assert(about('<title>Support</title><meta property="og:description" content="Support"><p>Support</p>') === '', 'one word is not a description')
  assert(about('<meta name="description" content="Home"><nav>Pricing About Blog Contact Login Start Now</nav><p>PawBook helps dog groomers take bookings by text.</p>') === 'PawBook helps dog groomers take bookings by text.', 'a sentence from the page instead')
})
