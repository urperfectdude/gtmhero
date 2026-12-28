import { Link } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { buttonClass } from '@/components/ui/button-styles'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { ActionList, ActionRow } from '@/features/strategy/ActionList'
import { isUnfinished, strategyErrorText, useMyStrategies } from '@/features/strategy/queries'
import type { StrategySummary } from '@/features/strategy/types'
import { hostOf } from '@/lib/utils'

const OPEN: Partial<Record<StrategySummary['state'], string>> = { ready: 'Open', review: 'Finish setup', questions: 'Finish setup', writing: 'See progress' }

/** Every strategy of this account, so none is ever lost behind the calendar. */
export function StrategiesPage() {
  const list = useMyStrategies()
  const start = (
    <Link to="/strategy" className={buttonClass({ size: 'md' })}>
      <Plus className="size-4" aria-hidden="true" />
      New strategy
    </Link>
  )
  if (list.isError && !list.data) {
    return <ErrorState title={strategyErrorText(list.error)} onRetry={() => list.refetch()} retrying={list.isFetching} className="py-20" />
  }
  if (!list.data) return <LoadingState label="Loading your strategies…" className="py-20" />
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="type-h1">Your strategies</h1>
        {list.data.length > 0 && start}
      </div>
      {list.data.length === 0 ? (
        <div className="py-16 text-center">
          <p className="mb-6 text-body">You have none yet. All it needs is your website and a goal.</p>
          {start}
        </div>
      ) : (
        <ActionList show={10}>
          {list.data.map((s) => (
            <ActionRow
              key={s.id}
              text={
                <>
                  <span className="font-medium">{s.company ?? hostOf(s.website)}</span>
                  {s.goal && `: ${s.goal}`}
                </>
              }
              note={isUnfinished(s) ? 'Not written yet' : new Date(s.created_at).toLocaleDateString([], { day: 'numeric', month: 'short' })}
              actions={
                <Link to={`/strategy/${s.id}`} className={buttonClass({ variant: 'secondary', size: 'sm' })}>
                  {OPEN[s.state] ?? 'Open'}
                  <span className="sr-only"> {s.company ?? hostOf(s.website)}</span>
                </Link>
              }
            />
          ))}
        </ActionList>
      )}
    </div>
  )
}
