import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { marked } from 'marked'
import type { Plugin } from 'vite'

/** The blog: content/blog/*.md becomes real pages at /blog/ and /blog/<slug>/, outside the HashRouter
 * app, because search engines and AI tools do not index `#/` routes. The pages are written to blog/
 * (gitignored) and are ordinary Vite entry pages from there. */

const ROOT = path.resolve(import.meta.dirname, '..')
const SOURCE = path.join(ROOT, 'content/blog')
const OUT = path.join(ROOT, 'blog')
/** The public address, for canonical links and the sitemap. Change it here if the site moves. */
const SITE = 'https://urperfectdude.github.io/gtmhero/'

interface Post {
  slug: string
  title: string
  description: string
  date: string
  html: string
  minutes: number
  sources: number
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

function readPost(file: string): Post {
  const raw = readFileSync(path.join(SOURCE, file), 'utf8')
  const fail = (why: string): never => {
    throw new Error(`content/blog/${file}: ${why}`)
  }
  const [, head, rest] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw) ?? fail('needs a --- header with title, description and date')
  const field = (name: string) => new RegExp(`^${name}: (.+)$`, 'm').exec(head)?.[1].trim() ?? fail(`has no ${name}`)
  if (/[\u2013\u2014]/.test(raw)) fail('contains an em or en dash (product rule: none anywhere)')

  // [^1]: lines are the references, [^1] in the text cites one. Both directions must match.
  const refs = new Map<string, string>()
  const body = rest.replace(/^\[\^(\d+)\]: (.+)$/gm, (_, n: string, text: string) => {
    if (refs.has(n)) fail(`defines reference ${n} twice`)
    refs.set(n, text)
    return ''
  })
  const cited = new Set<string>()
  const text = body.replace(/\[\^(\d+)\]/g, (_, n: string) => {
    if (!refs.has(n)) fail(`cites reference ${n}, which is not listed`)
    const id = cited.has(n) ? '' : ` id="cite-${n}"`
    cited.add(n)
    return `<sup><a${id} href="#ref-${n}" aria-label="Reference ${n}">${n}</a></sup>`
  })
  if (!refs.size) fail('has no references')
  ;[...refs.keys()].forEach((n, i) => {
    if (n !== String(i + 1)) fail('must number its references 1, 2, 3 in order')
    if (!cited.has(n)) fail(`lists reference ${n} but never cites it`)
  })

  const list = [...refs]
    .map(([n, ref]) => `<li id="ref-${n}">${marked.parseInline(ref)} <a href="#cite-${n}" aria-label="Back to the text">↩</a></li>`)
    .join('\n')
  return {
    slug: file.replace(/\.md$/, ''),
    title: field('title'),
    description: field('description'),
    date: field('date'),
    html: `${String(marked.parse(text)).replace(/<table>[\s\S]*?<\/table>/g, '<div class="post-table" tabindex="0">$&</div>')}
<section class="references" aria-labelledby="references"><h2 id="references">References</h2><ol>${list}</ol></section>`,
    minutes: Math.max(1, Math.round(body.split(/\s+/).length / 220)),
    sources: refs.size,
  }
}

const meta = (p: Post) =>
  `<time datetime="${p.date}">${longDate(p.date)}</time> · ${p.minutes} min read · ${p.sources} sources`

function page({ title, description, url, main, extra = '' }: { title: string; description: string; url: string; main: string; extra?: string }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escape(title)} | gtmhero</title>
    <meta name="description" content="${escape(description)}" />
    <link rel="canonical" href="${url}" />
    <meta property="og:title" content="${escape(title)}" />
    <meta property="og:description" content="${escape(description)}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:site_name" content="gtmhero" />
    ${extra}
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..600&family=Inter+Tight:wght@500..600&display=swap" rel="stylesheet" media="print" onload="this.media='all'" />
    <link rel="stylesheet" href="/src/blog.css" />
  </head>
  <body class="flex min-h-dvh flex-col">
    <header class="border-b border-line">
      <div class="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
        <a href="%BASE_URL%#/welcome" class="inline-flex items-center gap-2 font-heading text-lg font-medium tracking-tight">
          <img src="/favicon.svg" alt="" class="size-7" />gtmhero
        </a>
        <nav aria-label="Main" class="flex items-center gap-5 text-sm">
          <a href="%BASE_URL%blog/" class="draw py-2">Blog</a>
          <a href="%BASE_URL%#/welcome" class="inline-flex h-9 items-center rounded-lg bg-ink px-4 font-medium text-white hover:bg-ink-hover pointer-coarse:min-h-11">Start free</a>
        </nav>
      </div>
    </header>
    <main class="mx-auto w-full max-w-2xl flex-1 px-4 py-12 sm:py-20">
${main}
    </main>
    <footer class="border-t border-line">
      <div class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-sm text-body">
        <span>© ${new Date().getFullYear()} gtmhero</span>
        <a href="%BASE_URL%#/privacy" class="underline decoration-control underline-offset-4 hover:decoration-ink">Privacy</a>
      </div>
    </footer>
  </body>
</html>
`
}

const postPage = (p: Post) =>
  page({
    title: p.title,
    description: p.description,
    url: `${SITE}blog/${p.slug}/`,
    extra: `<meta property="og:type" content="article" />
    <script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: p.title,
      description: p.description,
      datePublished: p.date,
      author: { '@type': 'Organization', name: 'gtmhero' },
      mainEntityOfPage: `${SITE}blog/${p.slug}/`,
    }).replace(/</g, '\\u003c')}</script>`,
    main: `<article>
  <h1 class="type-h1 text-balance">${escape(p.title)}</h1>
  <p class="mt-4 text-lg text-pretty text-body">${escape(p.description)}</p>
  <p class="mt-4 text-sm text-muted">${meta(p)}</p>
  <div class="post mt-10">${p.html}</div>
</article>
<aside class="mt-14 rounded-xl bg-band p-6">
  <p class="type-h3">gtmhero plans your content for the month and makes the graphics.</p>
  <p class="mt-2 text-body">Enter your website to start, or <a class="text-ink underline decoration-control underline-offset-4 hover:decoration-ink" href="%BASE_URL%blog/">read another article</a>.</p>
  <a href="%BASE_URL%#/welcome" class="mt-5 inline-flex h-11 items-center rounded-lg bg-ink px-5 text-sm font-medium text-white hover:bg-ink-hover">Start free</a>
</aside>`,
  })

const indexPage = (posts: Post[]) =>
  page({
    title: 'Go-to-market blog',
    description: 'Go-to-market articles that cite their sources and say where the evidence is thin.',
    url: `${SITE}blog/`,
    extra: '<meta property="og:type" content="website" />',
    main: `<h1 class="type-h1">Blog</h1>
<p class="mt-4 text-lg text-pretty text-body">We read the research and the founder stories on finding customers, then write down what holds up. Every article lists its sources.</p>
<ul class="mt-10 divide-y divide-line border-y border-line">
${posts
  .map(
    (p) => `<li class="py-7">
  <h2 class="type-h2 text-balance"><a href="%BASE_URL%blog/${p.slug}/" class="underline-offset-4 hover:underline">${escape(p.title)}</a></h2>
  <p class="mt-2 text-pretty text-body">${escape(p.description)}</p>
  <p class="mt-3 text-sm text-muted">${meta(p)}</p>
</li>`,
  )
  .join('\n')}
</ul>`,
  })

function write() {
  const posts = readdirSync(SOURCE)
    .filter((f) => f.endsWith('.md'))
    .map(readPost)
    .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title))
  rmSync(OUT, { recursive: true, force: true })
  const save = (dir: string, html: string) => {
    mkdirSync(path.join(OUT, dir), { recursive: true })
    writeFileSync(path.join(OUT, dir, 'index.html'), html)
  }
  save('', indexPage(posts))
  for (const p of posts) save(p.slug, postPage(p))
  return posts
}

export function blog(): Plugin {
  let posts: Post[] = []
  return {
    name: 'gtmhero-blog',
    config() {
      posts = write()
      const input = [path.join(ROOT, 'index.html'), path.join(OUT, 'index.html'), ...posts.map((p) => path.join(OUT, p.slug, 'index.html'))]
      return { build: { rollupOptions: { input } } }
    },
    configureServer(server) {
      server.watcher.add(SOURCE)
      server.watcher.on('all', (_, file) => {
        if (!file.startsWith(SOURCE)) return
        try {
          write()
          server.ws.send({ type: 'full-reload' })
        } catch (e) {
          server.config.logger.error(String(e))
        }
      })
    },
    generateBundle() {
      const urls = [`${SITE}blog/`, ...posts.map((p) => `${SITE}blog/${p.slug}/`)]
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[SITE, ...urls].map((u) => `<url><loc>${u}</loc></url>`).join('\n')}
</urlset>
`,
      })
    },
  }
}
