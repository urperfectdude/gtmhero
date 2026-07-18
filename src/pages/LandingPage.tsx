import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { ArrowRight, CalendarRange, Check, Compass, Download, PenTool, Send } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { cn, normalizeUrl, stashLandingWebsite } from '@/lib/utils'

const steps = [
  {
    icon: Compass,
    title: 'Understand',
    body: 'AI reads your website and turns it into a living business context: positioning, messaging, pillars. You approve it, and it keeps learning from you.',
  },
  {
    icon: PenTool,
    title: 'Plan',
    body: 'Set a monthly goal and cadence. Your whole month of content gets drafted at once: ideas, captions, and visuals you approve before anything ships.',
  },
  {
    icon: Send,
    title: 'Execute',
    body: 'Ideating, creating, posting. One motion across every platform, so marketing keeps happening while you keep building.',
  },
]

const PLACEHOLDER_SITES = ['apple.com', 'yourcompany.com']

/** Types the words out one by one in a loop: type, hold, delete, next.
 * Falls back to the last word as a static placeholder for reduced motion. */
function useTypingPlaceholder(words: string[], enabled: boolean) {
  const [text, setText] = useState(words[words.length - 1])
  useEffect(() => {
    if (!enabled) return
    let wordIndex = 0
    let length = 0
    let deleting = false
    let timer: number
    const tick = () => {
      const word = words[wordIndex]
      length += deleting ? -1 : 1
      setText(word.slice(0, length))
      let delay = deleting ? 40 : 95
      if (!deleting && length === word.length) {
        deleting = true
        delay = 1600 // hold the full word before deleting
      } else if (deleting && length === 0) {
        deleting = false
        wordIndex = (wordIndex + 1) % words.length
        delay = 400
      }
      timer = window.setTimeout(tick, delay)
    }
    timer = window.setTimeout(tick, 500)
    return () => window.clearTimeout(timer)
  }, [words, enabled])
  return text
}

/** Fades content up once it scrolls into view; shows immediately for reduced motion. */
function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: React.ReactNode
  delay?: number
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(true)
      return
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true)
          observer.disconnect()
        }
      },
      { threshold: 0.15 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={ref}
      style={{ transitionDelay: `${delay}ms` }}
      className={cn(
        'transition-all duration-700 ease-out',
        shown ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0',
        className,
      )}
    >
      {children}
    </div>
  )
}

export function LandingPage() {
  const { session } = useAuth()
  const navigate = useNavigate()
  const [site, setSite] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [scrolled, setScrolled] = useState(false)
  const placeholder = useTypingPlaceholder(
    PLACEHOLDER_SITES,
    typeof window === 'undefined' ? false : !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )

  // Header is transparent over the hero and gains its fill only once the page scrolls.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  if (session) return <Navigate to="/" replace />

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const normalized = normalizeUrl(site)
    if (!normalized) {
      setError('That doesn’t look like a website. Try something like yourcompany.com')
      return
    }
    stashLandingWebsite(normalized)
    navigate('/login', { state: { mode: 'signup' } })
  }

  return (
    <div className="relative min-h-screen bg-white text-zinc-900">
      {/* Layered backdrop: faint grid fading out from the top + a soft brand glow.
          Lives at the page root so it also paints behind the transparent header. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[42rem] bg-[linear-gradient(to_right,--alpha(var(--color-zinc-900)/4%)_1px,transparent_1px),linear-gradient(to_bottom,--alpha(var(--color-zinc-900)/4%)_1px,transparent_1px)] bg-[size:56px_56px] [mask-image:radial-gradient(ellipse_75%_60%_at_50%_0%,black,transparent)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[36rem] bg-[radial-gradient(ellipse_55%_45%_at_50%_-8%,--alpha(var(--color-brand-400)/28%),transparent)]"
      />

      {/* Nav */}
      <header
        className={cn(
          'sticky top-0 z-40 border-b transition-all duration-300',
          scrolled ? 'border-zinc-100 bg-white/70 backdrop-blur-md' : 'border-transparent bg-transparent',
        )}
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2 font-bold tracking-tight">
            <span className="flex size-7 items-center justify-center rounded-lg bg-brand-600 text-white">
              <CalendarRange className="size-4" />
            </span>
            gtmhero
          </div>
          <nav className="flex items-center gap-2">
            <Link
              to="/login"
              className="rounded-full px-4 py-2 text-sm font-medium text-zinc-600 transition-colors hover:text-zinc-900"
            >
              Log in
            </Link>
            <Link
              to="/login"
              state={{ mode: 'signup' }}
              className="rounded-full bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-all hover:bg-zinc-700 active:scale-[0.97]"
            >
              Get started
            </Link>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="relative">
        <div className="relative mx-auto max-w-3xl px-6 pt-16 text-center sm:pt-24">
          <p className="mb-6 inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-white/80 px-3.5 py-1 text-xs font-medium tracking-wide text-zinc-500 shadow-sm motion-safe:animate-fade-up">
            <span className="relative flex size-1.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand-400 opacity-75" />
              <span className="relative inline-flex size-1.5 rounded-full bg-brand-500" />
            </span>
            For technical founders who’d rather be building
          </p>
          <h1 className="text-5xl leading-[1.05] font-bold tracking-tight text-balance motion-safe:animate-fade-up motion-safe:[animation-delay:80ms] sm:text-7xl">
            Great products don’t win.{' '}
            <span className="font-display font-normal italic text-brand-600">Distributed</span> ones do.
          </h1>
          <p className="mx-auto mt-6 max-w-xl text-lg text-pretty text-zinc-500 motion-safe:animate-fade-up motion-safe:[animation-delay:160ms]">
            It learns your business, drafts your go-to-market plan, and runs the whole
            marketing motion, while you get back to building.
          </p>

          {/* CTA */}
          <form
            onSubmit={submit}
            className="mx-auto mt-10 max-w-xl motion-safe:animate-fade-up motion-safe:[animation-delay:240ms]"
          >
            <div className="group flex items-center gap-2 rounded-full border border-zinc-200 bg-white p-2 pl-5 shadow-lg shadow-zinc-900/5 transition-all duration-300 focus-within:border-brand-400 focus-within:shadow-xl focus-within:shadow-brand-500/10 focus-within:ring-4 focus-within:ring-brand-500/10 hover:shadow-xl">
              <input
                type="text"
                value={site}
                onChange={(e) => {
                  setSite(e.target.value)
                  setError(null)
                }}
                placeholder={placeholder}
                aria-label="Your business website"
                className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-zinc-400"
              />
              <button
                type="submit"
                className="group/btn flex shrink-0 items-center gap-1.5 rounded-full bg-brand-600 px-5 py-3 text-sm font-semibold text-white transition-all hover:bg-brand-700 active:scale-[0.97]"
              >
                Draft my GTM plan
                <ArrowRight className="size-4 transition-transform duration-200 group-hover/btn:translate-x-0.5" />
              </button>
            </div>
            {error ? (
              <p className="mt-3 text-sm text-red-600">{error}</p>
            ) : (
              <p className="mt-3 text-sm text-zinc-400">
                Your website is all it needs. AI reads it and drafts your first month of marketing.
              </p>
            )}
          </form>
        </div>

        {/* Product mock: idea → wireframe → graphic */}
        <Reveal className="relative mx-auto max-w-4xl px-6 pt-16 pb-24" delay={100}>
          <div className="relative">
            {/* Floating badges */}
            <div className="absolute -top-3 right-6 z-10 flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 shadow-md motion-safe:animate-float sm:right-10">
              <span className="flex size-4 items-center justify-center rounded-full bg-emerald-500 text-white">
                <Check className="size-2.5" />
              </span>
              Wireframe approved
            </div>
            <div className="absolute -bottom-3 left-6 z-10 flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 shadow-md motion-safe:animate-float motion-safe:[animation-delay:1.4s] sm:left-10">
              <CalendarRange className="size-3.5 text-brand-500" />
              22 posts drafted
            </div>

            <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl shadow-zinc-900/10">
              {/* Window chrome */}
              <div className="flex items-center gap-2 border-b border-zinc-100 bg-zinc-50/50 px-4 py-3">
                <span className="size-2.5 rounded-full bg-zinc-200" />
                <span className="size-2.5 rounded-full bg-zinc-200" />
                <span className="size-2.5 rounded-full bg-zinc-200" />
                <span className="ml-3 text-xs font-medium text-zinc-400">
                  July · Launch waitlist campaign
                </span>
              </div>

              <div className="grid gap-px bg-zinc-100 sm:grid-cols-3">
                {/* Idea */}
                <div className="bg-white p-5 text-left">
                  <p className="text-[10px] font-semibold tracking-widest text-zinc-400 uppercase">
                    1 · Idea
                  </p>
                  <p className="mt-3 text-sm font-semibold">Day 08 · Why we killed our roadmap</p>
                  <div className="mt-3 space-y-2">
                    <div className="h-2 w-full rounded-full bg-zinc-100" />
                    <div className="h-2 w-4/5 rounded-full bg-zinc-100" />
                    <div className="h-2 w-3/5 rounded-full bg-zinc-100" />
                  </div>
                  <span className="mt-4 inline-block rounded-full bg-brand-50 px-2.5 py-1 text-[11px] font-medium text-brand-700">
                    From your context
                  </span>
                </div>

                {/* Wireframe */}
                <div className="bg-white p-5 text-left">
                  <p className="text-[10px] font-semibold tracking-widest text-zinc-400 uppercase">
                    2 · Wireframe
                  </p>
                  <pre className="mt-3 rounded-lg bg-zinc-50 p-3 font-mono text-[11px] leading-relaxed text-zinc-500">
                    {'┌──────────────┐\n│ BOLD CLAIM   │\n│ ▢ chart      │\n│ CTA →        │\n└──────────────┘'}
                    <span className="motion-safe:animate-blink">▌</span>
                  </pre>
                  <span className="mt-3 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700">
                    <Check className="size-3" /> Approved
                  </span>
                </div>

                {/* Graphic */}
                <div className="bg-white p-5 text-left">
                  <p className="text-[10px] font-semibold tracking-widest text-zinc-400 uppercase">
                    3 · Post
                  </p>
                  <div className="mt-3 flex aspect-[4/3] flex-col justify-between rounded-lg bg-gradient-to-br from-brand-500 via-brand-600 to-brand-800 p-3.5 text-white shadow-inner">
                    <p className="text-sm leading-snug font-bold">
                      We killed our roadmap. Revenue doubled.
                    </p>
                    <div className="flex items-end justify-between">
                      <div className="flex items-end gap-1">
                        <span className="block h-2 w-1.5 rounded-sm bg-white/40" />
                        <span className="block h-3.5 w-1.5 rounded-sm bg-white/60" />
                        <span className="block h-5 w-1.5 rounded-sm bg-white/90" />
                      </div>
                      <span className="text-[9px] font-medium tracking-wide text-white/70 uppercase">
                        gtmhero
                      </span>
                    </div>
                  </div>
                  <span className="mt-3 inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-1 text-[11px] font-medium text-zinc-600">
                    <Download className="size-3" /> Ready to publish
                  </span>
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* How it works */}
      <section className="border-t border-zinc-100 bg-zinc-50/50">
        <div className="mx-auto max-w-5xl px-6 py-24">
          <Reveal className="text-center">
            <p className="text-xs font-semibold tracking-widest text-brand-600 uppercase">
              How it works
            </p>
            <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
              Marketing, reduced to <span className="font-display font-normal italic">approve</span>.
            </h2>
          </Reveal>
          <div className="mt-14 grid gap-5 sm:grid-cols-3">
            {steps.map((step, i) => (
              <Reveal key={step.title} delay={i * 120}>
                <div className="group h-full rounded-2xl border border-zinc-200 bg-white p-6 transition-all duration-300 hover:-translate-y-1 hover:border-brand-200 hover:shadow-lg hover:shadow-brand-500/5">
                  <div className="flex items-center justify-between">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600 transition-colors duration-300 group-hover:bg-brand-600 group-hover:text-white">
                      <step.icon className="size-4.5" />
                    </span>
                    <span className="text-xs font-semibold tracking-widest text-zinc-300 transition-colors duration-300 group-hover:text-brand-300">
                      0{i + 1}
                    </span>
                  </div>
                  <h3 className="mt-5 text-lg font-semibold">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-500">{step.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="px-6 py-24">
        <Reveal className="mx-auto max-w-4xl">
          <div className="relative overflow-hidden rounded-3xl bg-zinc-900 px-6 py-16 text-center sm:py-20">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_70%_at_50%_110%,--alpha(var(--color-brand-500)/35%),transparent)]"
            />
            <div className="relative">
              <h2 className="text-3xl font-bold tracking-tight text-balance text-white sm:text-4xl">
                Build in public, without doing the{' '}
                <span className="font-display font-normal italic text-brand-300">publicity</span>.
              </h2>
              <Link
                to="/login"
                state={{ mode: 'signup' }}
                className="group mt-8 inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-semibold text-zinc-900 transition-all hover:bg-brand-50 active:scale-[0.97]"
              >
                Get started free
                <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" />
              </Link>
            </div>
          </div>
        </Reveal>
      </section>

      <footer className="border-t border-zinc-100 py-8 text-center text-xs text-zinc-400">
        © {new Date().getFullYear()} gtmhero · Ship the product. We’ll ship the story.
      </footer>
    </div>
  )
}
