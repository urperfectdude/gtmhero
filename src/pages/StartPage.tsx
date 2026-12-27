import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/auth/AuthProvider'
import { PublicShell } from '@/components/PublicShell'
import { Button } from '@/components/ui/button'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { CapReached } from '@/features/strategy/CapReached'
import { clearPending, pendingFor } from '@/features/strategy/pending'
import { startStrategy, strategyErrorCode, strategyErrorText } from '@/features/strategy/queries'
import { lastStrategy, monthGoal, type PendingStart } from '@/features/strategy/storage'
import { STRATEGY_OPEN } from '@/lib/links'
import { hostOf } from '@/lib/utils'

/** Between the website form and the strategy: signs people in, then carries on with what they entered. */
export function StartPage() {
  const { session, loading, isPasswordRecovery } = useAuth()
  // Read once: clearing it at the end must not send this page elsewhere first.
  const [pending, setPending] = useState<PendingStart | null>(null)
  if (loading) return <LoadingState fullScreen />
  if (isPasswordRecovery) return <Navigate to="/reset-password" replace />
  const current = pending ?? pendingFor(session)
  if (!current) return <Navigate to="/" replace />
  if (!session) return <Navigate to="/login" replace state={{ mode: 'signup' }} />
  // Without the strategy service, onboarding picks the website up instead.
  if (!STRATEGY_OPEN) return <Navigate to="/" replace />
  if (!pending) setPending(current)
  return (
    <PublicShell>
      <Starting pending={current} />
    </PublicShell>
  )
}

function Starting({ pending }: { pending: PendingStart }) {
  const { session } = useAuth()
  const navigate = useNavigate()
  const token = pending.token!
  // A query, so a double mount in development shares one run. Starting twice with one token is safe.
  const start = useQuery({
    queryKey: ['strategy-start', token],
    queryFn: () => startStrategy(pending),
    retry: false,
    staleTime: Infinity,
  })

  async function leave(to: string) {
    if (to === '/onboarding') monthGoal.set(pending.goal)
    await clearPending(session)
    navigate(to, { replace: true, state: { goal: pending.goal, website: pending.website } })
  }

  const done = start.isSuccess
  useEffect(() => {
    if (!done) return
    lastStrategy.set(token)
    monthGoal.set(pending.goal)
    void leave(`/strategy/${token}`)
  }, [done]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!start.isError || start.isFetching) return <LoadingState label={`Reading ${hostOf(pending.website)}…`} className="py-20" />

  const code = strategyErrorCode(start.error)
  return (
    <div className="mx-auto max-w-2xl">
      {code === 'daily_cap' || code === 'visitor_cap' ? (
        <CapReached
          code={code}
          resetsAt={(start.error as { details?: { resets_at?: string } }).details?.resets_at}
          message={strategyErrorText(start.error)}
          onRetry={() => start.refetch()}
        />
      ) : (
        <ErrorState title={strategyErrorText(start.error)} onRetry={() => start.refetch()} className="py-16" />
      )}
      <div className="mt-6 flex flex-wrap justify-center gap-6">
        <Button type="button" variant="link" onClick={() => navigate('/strategy')}>
          Change my website
        </Button>
        <Button type="button" variant="link" onClick={() => void leave('/onboarding')}>
          Continue without it
        </Button>
      </div>
    </div>
  )
}
