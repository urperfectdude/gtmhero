import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/choice'
import { FieldGroup, Input } from '@/components/ui/field'
import { cn, normalizeUrl } from '@/lib/utils'
import { callStrategy, strategyErrorCode, strategyErrorText } from './queries'
import { lastStrategy, newToken } from './storage'
import { GOALS, type StrategyAnswers } from './types'

/** Handed to /strategy when today's limit is reached, so the input is not lost. */
export interface Blocked {
  code: 'daily_cap' | 'visitor_cap'
  website: string
  resetsAt?: string
  /** The server's sentence, which names the limit that is set now. */
  message: string
}
export interface StartState {
  goal?: StrategyAnswers['goal']
}

/** Website field and button, on the landing page and on /strategy. */
export function StartForm({
  id,
  website: initial = '',
  onBlocked,
  className,
}: {
  /** Id of the form, so other buttons can bring people here. */
  id?: string
  website?: string
  onBlocked: (blocked: Blocked) => void
  className?: string
}) {
  const navigate = useNavigate()
  const [website, setWebsite] = useState(initial)
  const [goal, setGoal] = useState<StrategyAnswers['goal']>(null)
  const [trap, setTrap] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Kept for a retry of the same site, so a lost reply can never lead to a second strategy.
  const attempt = useRef<{ url: string; token: string } | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    const url = normalizeUrl(website)
    if (!url) {
      setError('That does not look like a website. Try something like yourcompany.com.')
      return
    }
    setError(null)
    setBusy(true)
    if (attempt.current?.url !== url) attempt.current = { url, token: newToken() }
    const { token } = attempt.current!
    const previous = lastStrategy.get()
    lastStrategy.set(token)
    try {
      await callStrategy(token, 'start', { website: url, company_fax: trap })
      navigate(`/strategy/${token}`, { state: { goal } satisfies StartState })
    } catch (err) {
      lastStrategy.set(previous)
      setBusy(false)
      const code = strategyErrorCode(err)
      if (code === 'daily_cap' || code === 'visitor_cap') {
        const resetsAt = (err as { details?: { resets_at?: string } }).details?.resets_at
        onBlocked({ code, website: url, resetsAt, message: strategyErrorText(err) })
      } else {
        setError(strategyErrorText(err))
      }
    }
  }

  return (
    <form id={id} onSubmit={submit} noValidate className={cn('text-left', className)}>
      <div className="panel relative border border-control bg-white p-4 transition-[border-color,box-shadow] duration-300 focus-within:border-ink focus-within:shadow-[0_0_0_4px_var(--color-accent-100)] sm:p-5">
        <FieldGroup label="Your website" error={error}>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              type="text"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={300}
              value={website}
              onChange={(e) => {
                setWebsite(e.target.value)
                setError(null)
              }}
              placeholder="yourcompany.com"
              className="h-12 min-w-0 flex-1 sm:text-base"
            />
            <Button type="submit" size="lg" loading={busy} className="h-12 shrink-0">
              Get my free GTM strategy
            </Button>
          </div>
        </FieldGroup>
        {/* Bots fill in every field they find. People never see this one. */}
        <div aria-hidden="true" className="absolute -left-[9999px] size-px overflow-hidden">
          <label>
            Company fax
            <input type="text" name="company_fax" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
          </label>
        </div>
      </div>
      <div role="group" aria-label="What matters most right now?" className="mt-5 flex flex-wrap items-center justify-center gap-2">
        <span aria-hidden="true" className="mr-1 text-sm text-body max-sm:mb-1 max-sm:w-full max-sm:text-center">
          What matters most right now?
        </span>
        {GOALS.filter((g) => g.id !== 'keep_customers').map((g) => (
          <Choice key={g.id} selected={goal === g.id} onClick={() => setGoal(goal === g.id ? null : g.id)}>
            {g.label}
          </Choice>
        ))}
      </div>
    </form>
  )
}
