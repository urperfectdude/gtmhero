import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { useCurrentContextVersionId } from '@/features/onboarding/queries'
import { OnboardingWizard } from '@/features/onboarding/OnboardingWizard'
import { strategyErrorCode, useStrategy } from '@/features/strategy/queries'
import { clearPending, pendingFor } from '@/features/strategy/pending'
import { carriedStrategy, monthGoal } from '@/features/strategy/storage'
import { STRATEGY_OPEN } from '@/lib/links'
import { toContext } from '@/features/strategy/toContext'

/**
 * Route guard shell around the onboarding wizard. Lives outside AppLayout so
 * the mandatory-onboarding gate there doesn't apply to it.
 */
export function OnboardingPage() {
  const { session, loading } = useAuth()
  const contextVersion = useCurrentContextVersionId()
  const navigate = useNavigate()

  // isPending, not isLoading: offline, the query is paused, which is neither loading nor failed.
  if (loading || (session && contextVersion.isPending)) return <LoadingState fullScreen />
  if (!session) return <Navigate to="/login" replace />
  // A failed refresh keeps the last confirmed answer. Only an unknown answer blocks.
  if (contextVersion.data === undefined) {
    return (
      <ErrorState
        fullScreen
        title="Couldn't check your business profile status."
        onRetry={() => contextVersion.refetch()}
        retrying={contextVersion.isFetching}
      />
    )
  }
  // Deep-linking here with a completed context bounces back to the calendar.
  if (contextVersion.data !== null) return <Navigate to="/" replace />

  // Entered on the public page before signing in.
  const pending = pendingFor(session)
  if (pending && STRATEGY_OPEN) return <Navigate to="/start" replace />

  return (
    <Onboarding
      email={session.user.email ?? ''}
      website={pending?.website}
      onDone={async () => {
        if (pending) {
          monthGoal.set(pending.goal)
          await clearPending(session)
        }
        navigate('/', { replace: true })
      }}
    />
  )
}

const EXPIRED = "Your strategy has expired or was deleted. Let's set up from scratch."

/** The wizard, prefilled when the user came here from a free GTM strategy. */
function Onboarding({ email, website, onDone }: { email: string; website?: string; onDone: () => void }) {
  const [token, setToken] = useState(() => carriedStrategy.get())
  const strategy = useStrategy(token)
  const view = strategy.data
  const gone = !!token && (strategyErrorCode(strategy.error) === 'not_available' || (!!view && !view.result))
  const carried = useMemo(() => (view?.result ? toContext({ ...view, result: view.result }) : undefined), [view])

  useEffect(() => {
    if (gone) carriedStrategy.set(null)
  }, [gone])

  function forget() {
    carriedStrategy.set(null)
    setToken(null)
  }

  if (token && !gone && !carried) {
    if (!strategy.isError && strategy.fetchStatus !== 'paused') return <LoadingState fullScreen label="Loading your strategy…" />
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center p-6">
        <ErrorState title="We couldn't load your strategy." onRetry={() => strategy.refetch()} retrying={strategy.isFetching} />
        <Button type="button" variant="link" onClick={forget}>
          Continue without it
        </Button>
      </div>
    )
  }
  return (
    <OnboardingWizard
      key={token && carried ? 'strategy' : 'scratch'}
      email={email}
      website={website}
      strategy={token ? carried : undefined}
      notice={gone ? EXPIRED : undefined}
      onStartWithout={forget}
      onDone={() => {
        carriedStrategy.set(null)
        onDone()
      }}
    />
  )
}
