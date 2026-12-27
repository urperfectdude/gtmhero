import { useEffect } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { PublicShell } from '@/components/PublicShell'
import { Button } from '@/components/ui/button'
import { buttonClass } from '@/components/ui/button-styles'
import { Card } from '@/components/ui/card'
import { Notice } from '@/components/ui/notice'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { CapReached } from '@/features/strategy/CapReached'
import { DeleteStrategy } from '@/features/strategy/DeleteStrategy'
import { Progress } from '@/features/strategy/Progress'
import { strategyErrorCode, strategyErrorText, useStrategy, useStrategyAction } from '@/features/strategy/queries'
import { Questions } from '@/features/strategy/Questions'
import { StrategyDocument } from '@/features/strategy/StrategyDocument'
import { lastStrategy } from '@/features/strategy/storage'
import type { StrategyAnswers, StrategyView } from '@/features/strategy/types'
import { cn } from '@/lib/utils'

interface StartState {
  goal?: StrategyAnswers['goal']
}

/** A strategy behind its private link: questions, progress, then the strategy. */
export function StrategyPage() {
  const { token = '' } = useParams()
  // Keyed, so opening another link never shows state from the previous one.
  return (
    <PublicShell>
      <StrategyByToken key={token} token={token} />
    </PublicShell>
  )
}

function StartNew() {
  return (
    <Link to="/strategy" className={buttonClass({ size: 'lg', className: 'mt-6' })}>
      Start a new one
    </Link>
  )
}

function Message({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <Card framed className="mx-auto max-w-2xl sm:p-8">
      <h1 className="type-h1 text-balance">{title}</h1>
      {children}
    </Card>
  )
}

function StrategyByToken({ token }: { token: string }) {
  const location = useLocation()
  const strategy = useStrategy(token)
  const unavailable = strategyErrorCode(strategy.error) === 'not_available'

  useEffect(() => {
    if (unavailable && lastStrategy.get() === token) lastStrategy.set(null)
  }, [unavailable, token])

  if (unavailable) {
    return (
      <Message title="This strategy is not available.">
        <p className="mt-3 text-body">The link may be wrong, expired or deleted.</p>
        <StartNew />
      </Message>
    )
  }
  const view = strategy.data
  if (!view) {
    return strategy.isError || strategy.fetchStatus === 'paused' ? (
      <ErrorState title={strategyErrorText(strategy.error)} onRetry={() => strategy.refetch()} retrying={strategy.isFetching} className="py-20" />
    ) : (
      <LoadingState label="Opening your strategy…" className="py-20" />
    )
  }

  if (view.result) return <StrategyDocument token={token} view={view} result={view.result} />
  return (
    <>
      <Unfinished token={token} view={view} goal={(location.state as StartState | null)?.goal} offline={strategy.isError ? strategy.error : null} />
      <div className={cn('mx-auto mt-8 flex flex-wrap items-center justify-between gap-4', view.state === 'questions' ? 'max-w-4xl' : 'max-w-2xl')}>
        <p className="text-sm text-body">
          Your website and answers are kept until{' '}
          {new Date(view.expires_at).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })}, or until you delete them.
        </p>
        <DeleteStrategy token={token} />
      </div>
    </>
  )
}

/** Every state before there is a strategy to show. */
function Unfinished({ token, view, goal, offline }: { token: string; view: StrategyView; goal?: StartState['goal']; offline: unknown }) {
  if (view.state === 'refused') {
    return (
      <Message title="We cannot write a strategy for this business.">
        <StartNew />
      </Message>
    )
  }
  if (view.state === 'questions') return <Questions token={token} view={view} goal={goal} />
  if (view.state === 'failed') return <Failed token={token} view={view} />
  return (
    <Message title="Writing your strategy.">
      <div className="mt-6">{view.stage && <Progress stage={view.stage} fromDescription={view.site_state === 'unreadable'} />}</div>
      <p className="mt-6 border-t border-line pt-5 text-sm text-body">
        If you close this page, open the same link again and it carries on.
      </p>
      {offline !== null && (
        <Notice tone="warning" className="mt-4">
          {strategyErrorText(offline)}
        </Notice>
      )}
    </Message>
  )
}

function Failed({ token, view }: { token: string; view: StrategyView }) {
  const retry = useStrategyAction(token)
  const code = strategyErrorCode(retry.error)
  if (code === 'daily_cap' || code === 'visitor_cap') {
    const resetsAt = (retry.error as { details?: { resets_at?: string } }).details?.resets_at
    return (
      <div className="mx-auto max-w-2xl">
        <CapReached
          code={code}
          resetsAt={resetsAt}
          message={strategyErrorText(retry.error)}
          onRetry={() => retry.mutate({ action: 'retry' })}
        />
      </div>
    )
  }
  return (
    <Message title="We could not finish your strategy. Your answers are saved.">
      {view.retries_left > 0 ? (
        <Button type="button" size="lg" className="mt-6" loading={retry.isPending} onClick={() => retry.mutate({ action: 'retry' })}>
          Try again
        </Button>
      ) : (
        <>
          <p className="mt-3 text-body">This strategy has used all its retries.</p>
          <StartNew />
        </>
      )}
      {retry.isError && (
        <Notice tone="danger" className="mt-4">
          {strategyErrorText(retry.error)}
        </Notice>
      )}
    </Message>
  )
}
