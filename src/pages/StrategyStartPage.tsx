import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { PublicShell } from '@/components/PublicShell'
import { CapReached } from '@/features/strategy/CapReached'
import { StartForm, type Blocked } from '@/features/strategy/StartForm'

/** Website form on its own page. Also where the landing page sends people when today's limit is reached. */
export function StrategyStartPage() {
  const location = useLocation()
  const [blocked, setBlocked] = useState<Blocked | null>((location.state as { blocked?: Blocked } | null)?.blocked ?? null)
  return (
    <PublicShell>
      <div className="mx-auto max-w-2xl space-y-10">
        {blocked && <CapReached code={blocked.code} resetsAt={blocked.resetsAt} message={blocked.message} />}
        <div>
          <h1 className="type-h1 text-balance">Get a GTM strategy written from your website.</h1>
          <StartForm website={blocked?.website} onBlocked={setBlocked} className="mt-6" />
        </div>
      </div>
    </PublicShell>
  )
}
