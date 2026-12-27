import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { bareField, fieldFrame, FieldGroup, Input } from '@/components/ui/field'
import { START_LABEL } from '@/lib/links'
import { cn, hostOf, normalizeUrl } from '@/lib/utils'
import { newToken, pendingStart } from './storage'
import { GoalField } from './GoalField'
import { goalText } from './types'

/** The website, then one question. Nothing is sent from here: /start signs people in first and
 * carries on with what they entered. */
export function StartForm({ id, centered, className }: { id?: string; centered?: boolean; className?: string }) {
  const navigate = useNavigate()
  const [saved] = useState(() => pendingStart.get())
  const [website, setWebsite] = useState(saved?.website ?? '')
  const [url, setUrl] = useState<string | null>(null)
  const [goal, setGoal] = useState(saved?.goal ?? '')
  const [error, setError] = useState<string | null>(null)
  const questionRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (url) questionRef.current?.focus({ preventScroll: true })
  }, [url])

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (url) {
      if (goalText(goal)) start(goalText(goal))
      else setError('Write your goal, or pick a suggestion.')
      return
    }
    const normalized = normalizeUrl(website)
    if (normalized) setUrl(normalized)
    else setError('That does not look like a website. Try something like yourcompany.com.')
  }

  function start(goal: string) {
    // The same site keeps its token, so going back and forth never starts a second strategy.
    const token = saved?.website === url ? saved?.token : undefined
    pendingStart.set({ website: url!, goal, token: token ?? newToken(), at: Date.now() })
    navigate('/start')
  }

  return (
    <form id={id} onSubmit={submit} noValidate className={cn(centered && 'text-center', className)}>
      {url ? (
        <div key="goal" className="animate-rise">
          <h2 ref={questionRef} tabIndex={-1} className="type-h2 outline-none">
            What do you want to achieve?
          </h2>
          <p className={cn('mt-1 mb-4 flex flex-wrap items-center gap-x-3 text-sm text-body', centered && 'justify-center')}>
            <span className="min-w-0 break-all">For {hostOf(url)}</span>
            <Button
              type="button"
              variant="link"
              onClick={() => {
                setUrl(null)
                setError(null)
              }}
            >
              Change
            </Button>
          </p>
          <GoalField
            centered={centered}
            value={goal}
            onChange={(next) => {
              setGoal(next)
              setError(null)
            }}
            error={error}
            action={
              <>
                <Button type="button" size="lg" variant="secondary" onClick={() => start('')}>
                  Skip
                </Button>
                <Button type="submit" size="lg">
                  Continue
                  <ArrowRight className="nudge size-4" aria-hidden="true" />
                </Button>
              </>
            }
          />
        </div>
      ) : (
        <FieldGroup label="Your website" labelHidden error={error}>
          {/* The button moves under the text when there is no room beside it. */}
          <div className={cn(fieldFrame, 'flex flex-wrap gap-1.5')}>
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
              className={cn(bareField, 'h-12 w-auto min-w-0 flex-1 basis-44')}
            />
            <Button type="submit" size="lg" className="h-12 grow sm:grow-0">
              {START_LABEL}
            </Button>
          </div>
        </FieldGroup>
      )}
    </form>
  )
}
