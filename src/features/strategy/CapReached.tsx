import { BookCallLink } from '@/features/landing/BookCallLink'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

const CHECKLIST = [
  'Write down one type of customer.',
  'List 10 real people who match.',
  'Ask 5 of them how they handle the problem today.',
  'Write one sentence on what you do for them.',
  'Pick the one place you can reach them this week.',
]

/** Today's limit is reached. Useful without the tool, and never asks for an API key. */
export function CapReached({
  code,
  resetsAt,
  message,
  onRetry,
}: {
  code: string
  resetsAt?: string
  message: string
  /** For a strategy that was already started: the answers are saved and wait for a free place. */
  onRetry?: () => void
}) {
  const time = resetsAt ? new Date(resetsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'midnight UTC'
  return (
    <Card framed>
      <h2 role="alert" className="type-h2">
        {code === 'visitor_cap'
          ? message
          : `Today's free strategies are used up. More open at ${time}.`}
      </h2>
      {onRetry && <p className="mt-3 text-body">Your answers are saved. Open this link again later, or try again now.</p>}
      <div className="mt-5 flex flex-wrap gap-3">
        {onRetry && (
          <Button type="button" size="lg" variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        )}
        <BookCallLink />
      </div>
      <div className="mt-8 border-t border-line pt-6">
        <h3 className="type-h3">Starter checklist (general, not written for your business)</h3>
        <ol className="mt-4 space-y-2 text-body">
          {CHECKLIST.map((item, i) => (
            <li key={item} className="flex gap-3">
              <span className="type-label pt-1 text-accent-ink">{i + 1}</span>
              {item}
            </li>
          ))}
        </ol>
      </div>
    </Card>
  )
}
