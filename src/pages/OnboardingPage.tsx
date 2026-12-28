import { useEffect, useMemo, useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { useCurrentContextVersionId } from '@/features/onboarding/queries'
import { OnboardingReview } from '@/features/onboarding/OnboardingReview'
import { OnboardingShell } from '@/features/onboarding/OnboardingShell'
import { StartForm } from '@/features/strategy/StartForm'
import { isUnfinished, strategyErrorCode, useMyStrategies, useStrategy } from '@/features/strategy/queries'
import { clearPending, pendingFor } from '@/features/strategy/pending'
import { carriedStrategy, lastStrategy, monthGoal } from '@/features/strategy/storage'
import { STRATEGY_OPEN } from '@/lib/links'
import { toContext } from '@/features/strategy/toContext'

/**
 * Route guard shell around onboarding. Lives outside AppLayout so
 * the mandatory-onboarding gate there doesn't apply to it.
 */
export function OnboardingPage() {
  const { session, loading } = useAuth()
  const contextVersion = useCurrentContextVersionId()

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
      // The saved profile sends them on (see above). Navigating again later would pull them back from
      // a page they have opened since.
      goal={pending?.goal ?? monthGoal.get()}
      onDone={(goal) => {
        monthGoal.set(goal)
        if (pending) void clearPending(session)
      }}
    />
  )
}

const EXPIRED = 'Your strategy has expired or was deleted. Enter your website to start again.'

/** One review page, filled in from the free GTM strategy or from the website. The website is the only
 * thing asked for. */
function Onboarding({ email, website: entered, goal, onDone }: { email: string; website?: string; goal: string; onDone: (goal: string) => void }) {
  const location = useLocation()
  // "Continue without it" on the start page brings the website along.
  const website = entered ?? (location.state as { website?: string } | null)?.website
  const [carriedToken] = useState(() => carriedStrategy.get())
  // A strategy made in this browser fills in the review even when they came here another way.
  const [localToken, setToken] = useState(() => carriedToken ?? (website ? null : lastStrategy.get()))
  // Nothing in this browser: they may have stopped at the review on another device. Only a help, so
  // when the list cannot be loaded they are asked for their website as usual.
  const lookUp = STRATEGY_OPEN && !localToken && !website
  const mine = useMyStrategies(lookUp)
  const own = lookUp ? (mine.data?.find(isUnfinished) ?? mine.data?.[0]) : undefined
  const token = localToken ?? own?.id ?? null
  const strategy = useStrategy(token)
  const view = strategy.data
  const carried = useMemo(() => (view?.result ? toContext({ ...view, result: view.result }) : undefined), [view])
  const wanted = !!token && token === carriedToken
  const gone = !!token && (strategyErrorCode(strategy.error) === 'not_available' || (!!view && !view.result && view.state !== 'review' && view.state !== 'writing'))

  useEffect(() => {
    if (gone) carriedStrategy.set(null)
  }, [gone])

  if (lookUp && mine.isLoading) return <LoadingState fullScreen />
  // Still being written, or waiting for this very review.
  if (token && (view?.state === 'writing' || view?.state === 'review' || (own && isUnfinished(own)))) return <Navigate to={`/strategy/${token}`} replace />
  if (token && !gone && !carried) {
    if (!strategy.isError && strategy.fetchStatus !== 'paused') return <LoadingState fullScreen label="Loading your strategy…" />
    // One they did not ask for is only a help, so it never stands in the way.
    if (wanted) {
      return (
        <div className="flex min-h-dvh flex-col items-center justify-center p-6">
          <ErrorState title="We couldn't load your strategy." onRetry={() => strategy.refetch()} retrying={strategy.isFetching} />
          <Button
            type="button"
            variant="link"
            onClick={() => {
              carriedStrategy.set(null)
              setToken(null)
            }}
          >
            Continue without it
          </Button>
        </div>
      )
    }
  }

  const prefilled = token ? carried : undefined
  if (!prefilled && !website) {
    return (
      <OnboardingShell email={email}>
        {gone && wanted && (
          <Notice tone="info" className="mb-6">
            {EXPIRED}
          </Notice>
        )}
        <h1 className="type-h1 text-balance">What is your website?</h1>
        <p className="mt-2 mb-6 text-body">We read it and fill in your business details. You only check them.</p>
        <StartForm />
      </OnboardingShell>
    )
  }
  return (
    <OnboardingShell email={email}>
      <OnboardingReview
        key={prefilled ? 'strategy' : 'website'}
        website={website}
        strategy={prefilled}
        goal={(prefilled && view?.answers?.goal) || goal}
        onDone={(goal) => {
          carriedStrategy.set(null)
          onDone(goal)
        }}
      />
    </OnboardingShell>
  )
}
