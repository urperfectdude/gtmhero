import { PublicShell } from '@/components/PublicShell'
import { StartForm } from '@/features/strategy/StartForm'

/** The website form on its own page. */
export function StrategyStartPage() {
  return (
    <PublicShell>
      <div className="mx-auto max-w-2xl">
        <h1 className="type-h1 text-balance">Get a GTM strategy written from your website.</h1>
        <StartForm className="mt-6" />
      </div>
    </PublicShell>
  )
}
