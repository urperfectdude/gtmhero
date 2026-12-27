import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { FieldGroup, Input } from '@/components/ui/field'
import { Notice } from '@/components/ui/notice'
import { strategyErrorText, useStrategyAction } from './queries'
import { SHARE_CONSENT } from './types'

/** The follow-up opt-in. Nothing leaves the browser before the box is ticked and the button pressed. */
export function ShareWithExperts({ token, sharing }: { token: string; sharing: boolean }) {
  const [email, setEmail] = useState('')
  const [agreed, setAgreed] = useState(false)
  const share = useStrategyAction(token)
  const stop = useStrategyAction(token)

  if (sharing) {
    return (
      <div className="space-y-3">
        <Notice
          tone="success"
          action={
            <Button type="button" size="sm" variant="secondary" loading={stop.isPending} onClick={() => stop.mutate({ action: 'stop_sharing' })}>
              Stop sharing
            </Button>
          }
        >
          Shared with gtmhero.
        </Notice>
        {stop.isError && <Notice tone="danger">{strategyErrorText(stop.error)}</Notice>}
      </div>
    )
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (agreed) {
          share.mutate(
            { action: 'share', email, consent: SHARE_CONSENT.version },
            {
              onSuccess: () => {
                setEmail('')
                setAgreed(false)
              },
            },
          )
        }
      }}
      className="space-y-4"
    >
      <FieldGroup label="Email" optional error={share.isError ? strategyErrorText(share.error) : null}>
        <Input type="email" autoComplete="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
      </FieldGroup>
      <label className="flex gap-3 text-sm text-body">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-ink" />
        {SHARE_CONSENT.text}
      </label>
      <Button type="submit" variant="secondary" disabled={!agreed || !email.trim()} loading={share.isPending}>
        Share my strategy
      </Button>
    </form>
  )
}
