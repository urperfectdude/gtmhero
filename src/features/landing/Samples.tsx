import { ArrowRight, Check, Pencil, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn, delay } from '@/lib/utils'

// Work samples for the landing page. All of them are about one made-up business, a booking tool for
// dog groomers, and the frame around them says so. Each plays its entrance once, when it mounts.

export function StrategySheet() {
  const rows = [
    ['Focus on', 'Solo groomers who still take bookings by text message'],
    ['Main channel', 'Direct messages to local groomers'],
    ['Not now', 'Paid ads. Revisit once 10 groomers use it every week.'],
    ['First task', 'Message 10 groomers and ask how they handle no-shows. 60 minutes.'],
  ]
  return (
    <dl className="divide-y divide-line px-5 sm:px-8">
      {rows.map(([term, text], i) => (
        <div key={term} className="animate-rise py-5" style={delay(i * 110)}>
          <dt className="text-sm text-muted">{term}</dt>
          <dd className="type-h3 mt-1 text-balance">{text}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Adds up the way visibilityScore does. */
export function VisibilitySheet() {
  const parts = [
    { label: 'AI names you in 1 of 5 buyer questions', points: 8, of: 40 },
    { label: 'Your site answers 2 of 5 buyer questions', points: 10, of: 25 },
    { label: '3 of 4 AI search tools may read your site', points: 15, of: 20 },
    { label: 'AI does not use your site as a source', points: 0, of: 15 },
  ]
  return (
    <div className="p-5 sm:p-8">
      <p className="font-heading text-5xl font-medium tracking-tight">
        {parts.reduce((sum, p) => sum + p.points, 0)}
        <span className="ml-2 text-base font-normal tracking-normal text-muted">out of 100</span>
      </p>
      <ul className="mt-6 space-y-4 text-sm">
        {parts.map((p, i) => (
          <li key={p.label}>
            <div className="flex items-baseline justify-between gap-4">
              <span>{p.label}</span>
              <span className="shrink-0 text-muted tabular-nums">
                {p.points} / {p.of}
              </span>
            </div>
            <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-sunk">
              {/* Fills once the card has scrolled into view. */}
              <div
                className="h-full origin-left scale-x-0 rounded-full bg-accent transition-[scale] duration-1000 ease-out in-data-shown:scale-x-100 motion-reduce:scale-x-100"
                style={{ width: `${(p.points / p.of) * 100}%`, transitionDelay: `${300 + i * 120}ms` }}
              />
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-6 border-t border-line pt-5">
        <p className="text-sm text-muted">Win this question first</p>
        <p className="type-h3 mt-1 text-balance">“How can I stop no-shows at my grooming salon?”</p>
      </div>
    </div>
  )
}

export function ProductMock() {
  return (
    <div className="p-5 sm:p-8">
      <p className="animate-rise text-sm text-muted">Idea</p>
      <p className="type-h3 mt-1 animate-rise">Why no-shows cost you Saturdays</p>
      <div className="mt-6 grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="animate-rise" style={delay(150)}>
          <pre
            aria-label="Text sketch of the post layout"
            className="flex aspect-[4/5] items-center justify-center overflow-hidden rounded-md bg-sunk font-wire text-[11px] leading-relaxed text-ink"
          >
            {'┌──────────────────┐\n│ NO-SHOWS         │\n│ COST YOU         │\n│ SATURDAYS.       │\n│                  │\n│                  │\n│ [ calendar ]     │\n│                  │\n│             logo │\n└──────────────────┘'}
          </pre>
          <p className="mt-3 flex">
            <Badge tone="success" className="animate-pop" style={delay(700)}>
              <Check className="size-3" aria-hidden="true" />
              Wireframe approved
            </Badge>
          </p>
        </div>
        <ArrowRight className="size-5 animate-rise text-muted max-sm:mx-auto max-sm:rotate-90" style={delay(850)} aria-hidden="true" />
        <div>
          <div className="flex aspect-[4/5] animate-wipe flex-col justify-between rounded-md bg-accent p-5" style={delay(950)}>
            <p className="type-h2">No-shows cost you Saturdays.</p>
            <div className="grid grid-cols-7 gap-1" aria-hidden="true">
              {Array.from({ length: 21 }, (_, i) => (
                <span
                  key={i}
                  className={i % 7 === 5 ? 'aspect-square animate-pop rounded-[2px] bg-ink' : 'aspect-square rounded-[2px] bg-ink/12'}
                  style={i % 7 === 5 ? delay(1500 + i * 25) : undefined}
                />
              ))}
            </div>
          </div>
          <p className="mt-3 flex">
            <Badge className="animate-pop" style={delay(1700)}>
              Ready to download
            </Badge>
          </p>
        </div>
      </div>
    </div>
  )
}

export function ReviewNote() {
  const rows = [
    { icon: Check, term: 'Keep', text: 'Before and after photos. They start conversations.', tint: 'bg-ok-bg text-ok' },
    { icon: Pencil, term: 'Change', text: 'Feature posts. Lead with the no-show problem instead.', tint: 'bg-accent-100 text-accent-ink' },
    { icon: X, term: 'Stop', text: 'Daily posting on a channel your customers do not use.', tint: 'bg-danger-bg text-danger' },
  ]
  return (
    <dl className="divide-y divide-line px-5 sm:px-8">
      {rows.map(({ icon: Icon, term, text, tint }, i) => (
        <div key={term} className="flex animate-rise gap-4 py-6" style={delay(i * 160)}>
          <span className={`flex size-8 shrink-0 animate-pop items-center justify-center rounded-full ${tint}`} style={delay(200 + i * 160)}>
            <Icon className="size-4" aria-hidden="true" />
          </span>
          <div>
            <dt className="text-sm text-muted">{term}</dt>
            <dd className="type-h3 mt-1">{text}</dd>
          </div>
        </div>
      ))}
    </dl>
  )
}

export function LearningNote() {
  return (
    <div className="space-y-6 p-5 sm:p-8">
      <div className="animate-rise">
        <p className="text-sm text-muted">First draft</p>
        <p className="mt-2 rounded-md bg-sunk p-4 text-body line-through decoration-control">
          Streamline your grooming operations with automated reminders.
        </p>
      </div>
      <div className="animate-rise" style={delay(350)}>
        <p className="text-sm text-muted">Your edit</p>
        <p className="mt-2 rounded-md border border-ink p-4 text-ink">Stop chasing no-shows by text. Let the reminder do it.</p>
      </div>
      <div className="animate-rise border-t border-line pt-6" style={delay(800)}>
        <p className="text-sm text-muted">Used in the next posts</p>
        <ul className="mt-3 flex flex-wrap gap-2">
          {['Plain words', 'Start with the problem', 'Short sentences'].map((note, i) => (
            <li key={note} className="flex">
              <Badge tone="accent" className="animate-pop" style={delay(1000 + i * 140)}>
                {note}
              </Badge>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

// ── Small pictures for the three steps ────────────────────────────────────────────────────────────

const SHEET = 'w-full max-w-xs rounded-lg border border-line bg-white text-sm'

export function SiteSample() {
  return (
    <div className="w-full max-w-xs space-y-3">
      <div className="flex items-center justify-between rounded-lg border border-control bg-white py-1.5 pr-1.5 pl-3 text-sm">
        pawbook.example
        <span className="flex size-7 items-center justify-center rounded-md bg-ink text-white">
          <ArrowRight className="size-3.5" />
        </span>
      </div>
      <dl className={cn(SHEET, 'divide-y divide-line px-4')}>
        {[
          ['You sell', 'Booking by text message'],
          ['You serve', 'Solo dog groomers'],
        ].map(([term, text]) => (
          <div key={term} className="flex items-center justify-between gap-3 py-2.5">
            <div>
              <dt className="text-xs text-muted">{term}</dt>
              <dd className="font-medium">{text}</dd>
            </div>
            <Check className="size-4 shrink-0 text-ok" />
          </div>
        ))}
      </dl>
    </div>
  )
}

export function WeekSample() {
  const tasks = [
    { text: 'List 10 local groomers', minutes: 30, done: true },
    { text: 'Message each of them', minutes: 60 },
    { text: 'Hold one call, take notes', minutes: 45 },
  ]
  return (
    <div className={SHEET}>
      <p className="flex items-baseline justify-between border-b border-line px-4 py-2.5">
        <span className="font-medium">Do this week</span>
        <span className="text-xs text-muted">1 of 3 done</span>
      </p>
      <ul className="divide-y divide-line px-4">
        {tasks.map((t) => (
          <li key={t.text} className="flex items-center gap-2.5 py-2.5">
            <span className={cn('flex size-4 shrink-0 items-center justify-center rounded border', t.done ? 'border-ink bg-ink text-white' : 'border-control')}>
              {t.done && <Check className="size-3" />}
            </span>
            <span className={cn('flex-1', t.done && 'text-muted line-through')}>{t.text}</span>
            <span className="text-xs whitespace-nowrap text-muted">{t.minutes} min</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Four weeks, three posts a week. */
export function MonthSample() {
  return (
    <div className={cn(SHEET, 'p-4')}>
      <p className="flex items-baseline justify-between">
        <span className="font-medium">Your month</span>
        <span className="text-xs text-muted">12 posts</span>
      </p>
      <div className="mt-3 grid grid-cols-7 gap-1.5">
        {Array.from({ length: 28 }, (_, i) => (
          <span
            key={i}
            style={{ '--glow-delay': `${i * 25}ms` } as React.CSSProperties}
            className={cn('h-7 rounded', [0, 2, 4].includes(i % 7) ? (i < 5 ? 'bg-accent' : 'glow bg-accent-100') : 'bg-sunk')}
          />
        ))}
      </div>
    </div>
  )
}

export function PostSample() {
  return (
    <div className="flex aspect-[4/5] h-full flex-col justify-between rounded-md bg-accent p-4">
      <p className="type-h3">No-shows cost you Saturdays.</p>
      <Check className="size-5" />
    </div>
  )
}
