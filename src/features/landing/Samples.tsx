import { ArrowRight, Check, Pencil, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { delay } from '@/lib/utils'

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
