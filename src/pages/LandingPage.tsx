import { useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { Check, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { Logo } from '@/components/ui/logo'
import { HeroCells } from '@/features/landing/HeroCells'
import { BookCallLink } from '@/features/landing/BookCallLink'
import { ReviewNote } from '@/features/landing/Samples'
import { Showcase } from '@/features/landing/Showcase'
import { StartForm } from '@/features/strategy/StartForm'
import { START_LABEL, STRATEGY_OPEN } from '@/lib/links'
import { cn, delay, goToSection } from '@/lib/utils'

const NAV = [
  { id: 'product', label: 'Product' },
  { id: 'how-it-works', label: 'How it works' },
  { id: 'experts', label: 'Done for you' },
  { id: 'questions', label: 'Questions' },
]

const STEPS = STRATEGY_OPEN ? [
  { title: 'Enter your website.', body: 'gtmhero reads it and learns what you sell and who you serve.' },
  { title: 'Get your strategy.', body: 'Create a free account, check your details and get the tools to use, a 90-day plan and your first week laid out.' },
  { title: 'Create your content.', body: 'Plan the month and make the graphics in the same place.' },
] : [
  { title: 'Enter your website.', body: 'Say what you want to achieve, create a free account and tell us what you sell and who you serve.' },
  { title: 'Plan your month.', body: 'Choose how often you want to post, and get a month of ideas.' },
  { title: 'Make your posts.', body: 'Approve a wireframe, get the finished graphic and download it.' },
]

const EXPERTS_DO = ['Own your strategy.', 'Post the content.', 'Analyse what works.', 'Decide what to change.']

const QUESTIONS: { q: string; a: React.ReactNode }[] = [
  {
    q: 'What is gtmhero?',
    a: `An AI go-to-market platform. It ${STRATEGY_OPEN ? 'writes your strategy from your website' : 'learns your business from your website'}, plans your content for the month and creates the graphics. If you want it done for you, assigned experts can run it all.`,
  },
  {
    q: 'Is the free strategy really free?',
    a: 'Yes. You need a free account, but no card and no API key. We limit how many we write each day.',
  },
  {
    q: 'How do you choose the tools you suggest?',
    a: 'We search the web for each job in your plan and compare two or three tools by what they are best for, price, free plan and limits. If you have not told us a budget, a tool with a free plan comes first. Prices change, so check them before you pay.',
  },
  {
    q: 'What is the AI search report?',
    a: "Part of your free strategy. We ask OpenAI, with web search, five questions your buyers might ask. You see whether it names you, who it names instead, which pages it relies on and what to fix. It is one check on one day, and nobody can promise that AI will recommend you.",
  },
  {
    q: 'What do I need for the content tool?',
    a: 'An account and your own OpenAI key. We ask for the key when you create your first posts. OpenAI bills you directly.',
  },
  {
    q: 'Does gtmhero post for me?',
    a: 'The software creates graphics and captions for you to download and post. With a membership, your experts do the posting.',
  },
  {
    q: 'What do I get as a member?',
    a: 'Assigned experts who take ownership of your GTM strategy end to end, using the same platform.',
  },
  {
    q: 'What does outcome-based mean?',
    a: 'We organise the work around your goals, not a number of posts. Your experts look at what works, improve it and do more of it. We cannot guarantee specific results.',
  },
  { q: 'How much does membership cost?', a: 'We discuss pricing on the call.' },
  {
    q: 'What do you do with my website and answers?',
    a: (
      <>
        We send them to OpenAI to write your strategy and keep the result for up to 120 days. You can delete it at any time.{' '}
        <Link to="/privacy" className="text-ink underline decoration-control underline-offset-4 hover:decoration-ink">
          Privacy
        </Link>
      </>
    ),
  },
]

/** Questions about the free strategy, shown only while it is offered. */
const STRATEGY_QUESTIONS = ['Is the free strategy really free?', 'How do you choose the tools you suggest?', 'What is the AI search report?', 'What do you do with my website and answers?']
const SHOWN_QUESTIONS = STRATEGY_OPEN ? QUESTIONS : QUESTIONS.filter(({ q }) => !STRATEGY_QUESTIONS.includes(q))

const START_FORM = 'start-form'
const SECTION = 'mx-auto max-w-6xl px-4 py-20 lg:py-28'

/** Fades content up once it scrolls into view. Never hides it when motion is reduced. */
function Reveal({ children, wait = 0 }: { children: React.ReactNode; wait?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        setShown(true)
        observer.disconnect()
      },
      { threshold: 0.1 },
    )
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  return (
    <div
      ref={ref}
      style={{ transitionDelay: `${wait}ms` }}
      className={cn(
        'transition duration-700 ease-out motion-reduce:translate-y-0 motion-reduce:opacity-100 print:translate-y-0 print:opacity-100',
        !shown && 'translate-y-5 opacity-0',
      )}
    >
      {children}
    </div>
  )
}

export function LandingPage() {
  const { session } = useAuth()

  function goToStart() {
    const form = document.getElementById(START_FORM)
    form?.scrollIntoView({ block: 'center' })
    form?.querySelector('input')?.focus({ preventScroll: true })
  }

  if (session) return <Navigate to="/" replace />

  return (
    <div className="relative">
      <header className="sticky top-0 z-40 bg-paper/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4">
          <Logo />
          <nav aria-label="Main" className="hidden gap-7 md:flex">
            {NAV.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => goToSection(n.id)}
                className="draw rounded-sm px-1 py-2 text-sm text-ink"
              >
                {n.label}
              </button>
            ))}
          </nav>
          <div className="flex items-center gap-1 sm:gap-3">
            <Link to="/login" className="draw mx-1 rounded-sm py-2 text-sm whitespace-nowrap sm:mx-2 text-ink">
              Log in
            </Link>
            <Button type="button" className="whitespace-nowrap" onClick={goToStart}>
              Start free
            </Button>
          </div>
        </div>
      </header>

      <main>
        {/* pointer-events: the empty space beside the text belongs to the cells behind it. */}
        <section className="relative isolate">
          <HeroCells />
          <div className="pointer-events-none mx-auto max-w-4xl px-4 pt-14 pb-20 text-center *:pointer-events-auto sm:pt-24 lg:pb-28">
            <p className="animate-rise text-sm text-balance text-body sm:text-base">The AI go-to-market platform</p>
            <h1 className="type-display mt-5 animate-rise" style={delay(80)}>
              <span className="inline-block text-balance">Great products don't win.</span> <span className="inline-block text-balance">Distributed ones do.</span>
            </h1>
            <p className="mx-auto mt-6 max-w-xl animate-rise text-base text-balance text-body sm:text-lg" style={delay(160)}>
              {STRATEGY_OPEN
                ? 'Enter your website. Get your go-to-market strategy, a month of content and the graphics to go with it. Your strategy is free.'
                : 'Enter your website. gtmhero learns your business, plans a month of content around your goal and turns every idea into a finished graphic.'}
            </p>
            <div className="mx-auto mt-10 max-w-2xl animate-rise" style={delay(240)}>
              <StartForm id={START_FORM} centered />
            </div>
            <p className="mt-6 flex animate-rise flex-wrap items-center justify-center gap-x-2 text-sm text-body" style={delay(320)}>
              Rather have experts run it? <BookCallLink variant="link" size="md" />
            </p>
          </div>
        </section>

        <section className={SECTION}>
          <Reveal>
            <h2 id="product" tabIndex={-1} className="type-h1 mb-12 max-w-2xl scroll-mt-28 text-balance outline-none lg:mb-16">
              From your website to finished posts.
            </h2>
          </Reveal>
          <Reveal wait={100}>
            <Showcase />
          </Reveal>
        </section>

        <section className={SECTION}>
          <Reveal>
            <h2 id="how-it-works" tabIndex={-1} className="type-h1 scroll-mt-28 text-balance outline-none">
              Live in three steps.
            </h2>
          </Reveal>
          <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-12 lg:mt-16">
            {STEPS.map((step, i) => (
              <li key={step.title}>
                <Reveal wait={i * 140}>
                  <span className="type-h3 flex size-10 items-center justify-center rounded-full bg-accent tabular-nums">{i + 1}</span>
                  <h3 className="type-h2 mt-5">{step.title}</h3>
                  <p className="mt-2 max-w-sm text-body">{step.body}</p>
                </Reveal>
              </li>
            ))}
          </ol>
          <div className="mt-12 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Button type="button" size="lg" onClick={goToStart}>
              {START_LABEL}
            </Button>
          </div>
        </section>

        <section className={cn(SECTION, 'grid gap-12 lg:grid-cols-2 lg:items-center lg:gap-16')}>
          <Reveal>
            <p className="text-sm text-muted">Done for you</p>
            <h2 id="experts" tabIndex={-1} className="type-h1 mt-2 scroll-mt-28 text-balance outline-none">
              No time to run it? Our experts will.
            </h2>
            <p className="mt-5 max-w-lg text-pretty text-body sm:text-lg">
              Become a member and get assigned experts who own your go-to-market end to end. They work towards your goals, and double
              down on what works.
            </p>
            <ul className="mt-6 grid gap-x-8 gap-y-3 sm:grid-cols-2">
              {EXPERTS_DO.map((item) => (
                <li key={item} className="flex items-center gap-3">
                  <Check className="size-4 shrink-0 text-accent-ink" aria-hidden="true" />
                  {item}
                </li>
              ))}
            </ul>
            <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
              <BookCallLink />
              <p className="text-sm text-body">A paid membership. We discuss pricing on the call.</p>
            </div>
          </Reveal>
          <Reveal wait={120}>
            <figure className="panel overflow-clip border border-line bg-white">
              <figcaption className="flex items-center justify-between border-b border-line px-5 py-3 text-sm text-muted sm:px-8">
                <span className="font-medium text-ink">Expert review</span>
                Example, made-up business
              </figcaption>
              <ReviewNote />
            </figure>
          </Reveal>
        </section>

        <section className={cn(SECTION, 'grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-16')}>
          <h2 id="questions" tabIndex={-1} className="type-h1 scroll-mt-28 outline-none">
            Good questions.
          </h2>
          <div className="divide-y divide-line border-y border-line">
            {SHOWN_QUESTIONS.map(({ q, a }) => (
              <details key={q} name="questions" className="smooth group">
                <summary className="type-h3 flex cursor-pointer list-none items-center justify-between gap-4 py-5 [&::-webkit-details-marker]:hidden">
                  <span className="transition-[translate] duration-300 group-hover:translate-x-1">{q}</span>
                  <Plus className="size-4 shrink-0 text-muted transition-[rotate,color] duration-300 group-open:rotate-45 group-hover:text-ink" aria-hidden="true" />
                </summary>
                <p className="max-w-2xl pb-6 text-body">{a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-20 lg:pb-28">
          <Reveal>
            <div className="rounded-2xl bg-ink px-6 py-16 text-center text-white sm:py-24">
              <h2 className="type-h1 mx-auto max-w-2xl text-balance">
                Your next customers are out there. Go and get them.
              </h2>
              <div className="mt-8 flex flex-wrap justify-center gap-3 [&_:focus-visible]:outline-white">
                <Button type="button" size="lg" className="bg-accent text-ink hover:bg-[#f7c44d]" onClick={goToStart}>
                  {START_LABEL}
                </Button>
                <BookCallLink variant="ghost" className="text-white hover:bg-white/10 hover:text-white" />
              </div>
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-8 gap-y-4 px-4 py-8 text-sm text-body">
          <Logo />
          <div className="flex gap-6">
            <Link to="/login" className="underline-offset-4 hover:text-ink hover:underline">
              Log in
            </Link>
            <Link to="/privacy" className="underline-offset-4 hover:text-ink hover:underline">
              Privacy
            </Link>
          </div>
          <p className="max-sm:w-full">© {new Date().getFullYear()} gtmhero · Ship the product. We'll ship the story.</p>
        </div>
      </footer>
    </div>
  )
}
