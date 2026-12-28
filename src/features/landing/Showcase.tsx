import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { STRATEGY_OPEN } from '@/lib/links'
import { cn } from '@/lib/utils'
import { LearningNote, ProductMock, StrategySheet } from './Samples'

const ALL_PARTS = [
  {
    label: 'Strategy',
    title: 'Who should you go after first?',
    text: 'gtmhero reads your website and makes the choices for you: one priority customer, one or two channels, the tools to use and what to leave alone for now.',
    Sample: StrategySheet,
  },
  {
    label: 'Content',
    title: 'What do you post this month?',
    text: 'Set a goal and get a month of post ideas. Approve a simple wireframe, and gtmhero turns it into a finished graphic.',
    Sample: ProductMock,
  },
  {
    label: 'Learning',
    title: 'Does it sound like you?',
    text: 'Edit anything you like. gtmhero learns from your changes and uses them the next time it writes.',
    Sample: LearningNote,
  },
]

// The strategy part shows the free strategy, so it appears only where that is offered.
const PARTS = STRATEGY_OPEN ? ALL_PARTS : ALL_PARTS.slice(1)

const SECONDS = 7

/** The three things the product does, one at a time, each with the work it produces. Moves on by itself
 * on wide screens while in view, until someone picks a part, pauses it or prefers less motion. */
export function Showcase() {
  const [active, setActive] = useState(0)
  const [playing, setPlaying] = useState(
    () => window.matchMedia('(min-width: 64rem) and (prefers-reduced-motion: no-preference)').matches,
  )
  const [inView, setInView] = useState(false)
  const [held, setHeld] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.4 })
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])

  const running = playing && inView && !held
  const { Sample } = PARTS[active]

  return (
    <div
      ref={ref}
      className="grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16"
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <div>
        <ul>
          {PARTS.map((part, i) => {
            const on = i === active
            return (
              <li key={part.label} className="relative border-t border-line last:border-b">
                {/* The line fills while this part is showing, then the next one opens. */}
                {on && (
                  <span
                    aria-hidden="true"
                    className={cn('absolute inset-x-0 -top-px h-0.5 origin-left bg-ink', playing && 'animate-fill')}
                    style={playing ? { animationDuration: `${SECONDS}s`, animationPlayState: running ? 'running' : 'paused' } : undefined}
                    onAnimationEnd={() => setActive((active + 1) % PARTS.length)}
                  />
                )}
                <h3>
                  <button
                    type="button"
                    aria-expanded={on}
                    aria-controls={`part-${i}`}
                    onClick={() => {
                      setActive(i)
                      setPlaying(false)
                    }}
                    className="group w-full py-5 text-left"
                  >
                    <span className="text-sm text-muted">{part.label}</span>
                    <span
                      className={cn(
                        'type-h2 mt-1 block text-balance transition-[color,translate] duration-300',
                        on ? 'text-ink' : 'text-muted group-hover:translate-x-1 group-hover:text-ink',
                      )}
                    >
                      {part.title}
                    </span>
                  </button>
                </h3>
                <div
                  id={`part-${i}`}
                  inert={!on}
                  className={cn('grid transition-[grid-template-rows,opacity] duration-500 ease-out', on ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0')}
                >
                  <p className="max-w-md overflow-hidden text-pretty text-body">
                    {part.text}
                    <span className="block h-6" />
                  </p>
                </div>
              </li>
            )
          })}
        </ul>
        <button
          type="button"
          onClick={() => setPlaying(!playing)}
          className="mt-4 hidden items-center gap-2 rounded-sm text-sm text-muted transition-colors hover:text-ink lg:motion-safe:inline-flex"
        >
          {playing ? <Pause className="size-3.5" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
          {playing ? 'Pause' : 'Play'}
        </button>
      </div>

      <figure className="panel flex flex-col self-start overflow-clip border border-line bg-white lg:min-h-[33rem]">
        <figcaption className="flex items-center justify-between border-b border-line px-5 py-3 text-sm text-muted sm:px-8">
          <span className="font-medium text-ink">{PARTS[active].label}</span>
          Example, made-up business
        </figcaption>
        <div key={active} className="flex-1">
          <Sample />
        </div>
      </figure>
    </div>
  )
}
