import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Choice } from '@/components/ui/choice'
import { FieldGroup, Input, Textarea } from '@/components/ui/field'
import { Notice } from '@/components/ui/notice'
import { LoadingState } from '@/components/ui/states'
import { normalizeUrl } from '@/lib/utils'
import { strategyErrorCode, strategyErrorText, useStrategyAction } from './queries'
import { CapReached } from './CapReached'
import { answersKey } from './storage'
import {
  CUSTOMER_COUNTS,
  DESCRIPTION_MAX,
  GOALS,
  MONTHLY_BUDGETS,
  TRIED_MAX,
  WEEKLY_HOURS,
  type StrategyAnswers,
  type StrategyView,
} from './types'

const MIN_DESCRIPTION = 40

/** undefined: not touched yet. null: "Not sure". */
type Draft = { [K in keyof StrategyAnswers]?: StrategyAnswers[K] }

function Options<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly { id: T; label: string }[]
  value: T | null | undefined
  onChange: (value: T | null) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <Choice key={o.id} selected={value === o.id} onClick={() => onChange(o.id)} className="px-4 py-1.5 text-sm">
          {o.label}
        </Choice>
      ))}
      <Choice selected={value === null} onClick={() => onChange(null)} className="px-4 py-1.5 text-sm">
        Not sure
      </Choice>
    </div>
  )
}

function Question({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-3 border-t border-line pt-6 md:grid-cols-[14rem_minmax(0,1fr)]">
      <h2 className="type-h3 flex gap-3">
        <span className="type-label pt-1.5 text-accent-ink">{n}</span>
        {title}
      </h2>
      <div className="space-y-4">{children}</div>
    </div>
  )
}

/** Four questions while the site is read, and the way out when it cannot be read. */
export function Questions({ token, view, goal }: { token: string; view: StrategyView; goal?: StrategyAnswers['goal'] }) {
  const draftKey = answersKey(token)
  const [draft, setDraft] = useState<Draft>(() => {
    if (view.answers) return view.answers
    try {
      const stored = sessionStorage.getItem(draftKey)
      if (stored) return JSON.parse(stored) as Draft
    } catch {
      // no storage, or not ours
    }
    return goal ? { goal } : {}
  })
  // Came back here because the site could not be read. Decided once: when a start is refused, the saved
  // answers arrive in the view, and the form and its message must stay.
  const [answered] = useState(() => !!view.answers && view.site_state === 'unreadable')
  const [description, setDescription] = useState(view.description ?? '')
  const [describeError, setDescribeError] = useState<string | null>(null)
  const [website, setWebsite] = useState(view.website)
  const [siteError, setSiteError] = useState<string | null>(null)
  const descriptionRef = useRef<HTMLTextAreaElement>(null)
  const answer = useStrategyAction(token)
  const recrawl = useStrategyAction(token)

  // A refresh keeps the answers. They stay in this tab only until they are submitted.
  useEffect(() => {
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(draft))
    } catch {
      // see above
    }
  }, [draft, draftKey])

  const unreadable = view.site_state === 'unreadable'
  const set = (values: Draft) => setDraft((d) => ({ ...d, ...values }))

  function submit(e?: React.FormEvent) {
    e?.preventDefault()
    if (unreadable && description.trim().length < MIN_DESCRIPTION) {
      setDescribeError('Write 2 to 4 sentences: what you sell, who buys it and why.')
      descriptionRef.current?.focus()
      return
    }
    const answers: StrategyAnswers = {
      goal: draft.goal ?? null,
      customers: draft.customers ?? null,
      hours: draft.hours ?? null,
      budget: draft.budget ?? null,
      tried: draft.tried ?? '',
    }
    answer.mutate(
      { action: 'answer', answers, ...(unreadable ? { description } : {}) },
      { onSuccess: () => sessionStorage.removeItem(draftKey) },
    )
  }

  function tryAgain() {
    const url = normalizeUrl(website)
    if (!url) {
      setSiteError('That does not look like a website. Try something like yourcompany.com.')
      return
    }
    setSiteError(null)
    recrawl.mutate({ action: 'recrawl', website: url })
  }

  const code = strategyErrorCode(answer.error)
  if (code === 'daily_cap' || code === 'visitor_cap') {
    const resetsAt = (answer.error as { details?: { resets_at?: string } }).details?.resets_at
    return (
      <div className="mx-auto max-w-2xl">
        <CapReached
          code={code}
          resetsAt={resetsAt}
          message={strategyErrorText(answer.error)}
          onRetry={() => submit()}
        />
      </div>
    )
  }

  return (
    <Card framed className="mx-auto max-w-4xl sm:p-8">
      <form onSubmit={submit} className="space-y-8">
        <div>
          <h1 className="type-h1 text-balance">
            {answered ? 'Tell us about your business.' : 'Four quick questions while we read your site.'}
          </h1>
          <div className="mt-3 min-h-6 text-sm">
            {view.site_state === 'pending' && <LoadingState label={`Reading ${hostOf(view.website)}`} className="justify-start py-0" />}
            {view.site_state === 'ok' && (
              <p role="status" className="text-body">
                We have read {hostOf(view.website)}. Your answers cover what a website cannot tell us.
              </p>
            )}
          </div>
        </div>

        {unreadable && (
          <div className="space-y-4">
            <Notice tone="warning">
              We could not read that site. Some sites only show text after scripts run. Describe your business in 2 to 4 sentences and
              we will work from that.
            </Notice>
            <FieldGroup label="Your business" error={describeError}>
              <Textarea
                ref={descriptionRef}
                maxLength={DESCRIPTION_MAX}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value)
                  setDescribeError(null)
                }}
                placeholder="What you sell, who buys it, and why they pick you"
                className="min-h-28"
              />
            </FieldGroup>
            {view.recrawls_left > 0 && (
              <FieldGroup label="Or check the address" error={siteError ?? (recrawl.isError ? strategyErrorText(recrawl.error) : null)}>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input inputMode="url" maxLength={300} value={website} onChange={(e) => setWebsite(e.target.value)} />
                  <Button type="button" variant="secondary" onClick={tryAgain} loading={recrawl.isPending} className="shrink-0">
                    Try the site again
                  </Button>
                </div>
              </FieldGroup>
            )}
          </div>
        )}

        {!answered && (
          <>
            <Question n={1} title="What matters most in the next 90 days?">
              <Options label="What matters most" options={GOALS} value={draft.goal} onChange={(goal) => set({ goal })} />
            </Question>
            <Question n={2} title="How many paying customers do you have today?">
              <Options label="Paying customers" options={CUSTOMER_COUNTS} value={draft.customers} onChange={(customers) => set({ customers })} />
            </Question>
            <Question n={3} title="How much time and money can you put in?">
              <Options label="Time" options={WEEKLY_HOURS} value={draft.hours} onChange={(hours) => set({ hours })} />
              <Options label="Money" options={MONTHLY_BUDGETS} value={draft.budget} onChange={(budget) => set({ budget })} />
            </Question>
            <Question n={4} title="What have you tried, and what happened?">
              <Textarea
                aria-label="What have you tried, and what happened? Optional"
                maxLength={TRIED_MAX}
                value={draft.tried ?? ''}
                onChange={(e) => set({ tried: e.target.value })}
                placeholder="Optional"
              />
            </Question>
          </>
        )}

        <div className="border-t border-line pt-6">
          {answer.isError && (
            <Notice tone="danger" className="mb-4">
              {strategyErrorText(answer.error)}
            </Notice>
          )}
          <Button type="submit" size="lg" loading={answer.isPending} className="max-sm:w-full">
            {answered ? 'Continue' : 'Write my strategy'}
          </Button>
          <p className="mt-3 text-sm text-body">
            Your site's text and your answers are sent to OpenAI to write this. See our{' '}
            <Link to="/privacy" target="_blank" className="text-ink underline decoration-control underline-offset-4 hover:decoration-ink">
              privacy page
            </Link>
            .
          </p>
        </div>
      </form>
    </Card>
  )
}

function hostOf(website: string) {
  try {
    return new URL(website).hostname.replace(/^www\./, '')
  } catch {
    return website
  }
}
