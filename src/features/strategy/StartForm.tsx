import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FieldGroup, Input } from '@/components/ui/field'
import { START_LABEL } from '@/lib/links'
import { cn, hostOf, normalizeUrl } from '@/lib/utils'
import { newToken, pendingStart } from './storage'
import { GOALS, type StrategyAnswers } from './types'

/** The website, then one question. Nothing is sent from here: /start signs people in first and
 * carries on with what they entered. */
export function StartForm({ id, className }: { id?: string; className?: string }) {
  const navigate = useNavigate()
  const [saved] = useState(() => pendingStart.get())
  const [website, setWebsite] = useState(saved?.website ?? '')
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const questionRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (url) questionRef.current?.focus({ preventScroll: true })
  }, [url])

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const normalized = normalizeUrl(website)
    if (normalized) setUrl(normalized)
    else setError('That does not look like a website. Try something like yourcompany.com.')
  }

  function choose(goal: StrategyAnswers['goal']) {
    // The same site keeps its token, so going back and forth never starts a second strategy.
    const token = saved?.website === url ? saved?.token : undefined
    pendingStart.set({ website: url!, goal, token: token ?? newToken(), at: Date.now() })
    navigate('/start')
  }

  return (
    <form id={id} onSubmit={submit} noValidate className={cn('text-left', className)}>
      <div className="panel border border-control bg-white p-4 transition-[border-color,box-shadow] duration-300 focus-within:border-ink focus-within:shadow-[0_0_0_4px_var(--color-accent-100)] sm:p-5">
        {url ? (
          <div key="goal" className="animate-rise">
            <p className="flex flex-wrap items-center gap-x-3 text-sm text-body">
              <span className="min-w-0 break-all">{hostOf(url)}</span>
              <Button type="button" variant="link" onClick={() => setUrl(null)}>
                Change
              </Button>
            </p>
            <h2 ref={questionRef} tabIndex={-1} className="type-h2 mt-2 outline-none">
              What do you want to achieve?
            </h2>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {GOALS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => choose(g.id)}
                  className="group flex min-h-12 items-center justify-between gap-3 rounded-md border border-control px-4 py-2.5 text-left font-medium transition-[border-color,background-color,scale] duration-150 hover:border-ink hover:bg-accent-50 active:scale-[0.98]"
                >
                  {g.label}
                  <ArrowRight className="nudge size-4 shrink-0 text-muted group-hover:text-ink" aria-hidden="true" />
                </button>
              ))}
            </div>
            <Button type="button" variant="link" className="mt-3" onClick={() => choose(null)}>
              I'm not sure yet
            </Button>
          </div>
        ) : (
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
              <Button type="submit" size="lg" className="h-12 shrink-0">
                {START_LABEL}
              </Button>
            </div>
          </FieldGroup>
        )}
      </div>
    </form>
  )
}
