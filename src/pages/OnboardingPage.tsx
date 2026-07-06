import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '@/auth/AuthProvider'
import { useCurrentContextVersionId } from '@/features/onboarding/queries'
import { OnboardingWizard } from '@/features/onboarding/OnboardingWizard'

/**
 * Route guard shell around the onboarding wizard. Lives outside AppLayout so
 * the mandatory-onboarding gate there doesn't apply to it.
 */
export function OnboardingPage() {
  const { session, loading } = useAuth()
  const contextVersion = useCurrentContextVersionId()
  const navigate = useNavigate()

  if (loading || (session && contextVersion.isLoading)) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-zinc-400">
        Loading…
      </div>
    )
  }
  if (!session) return <Navigate to="/login" replace />
  if (contextVersion.isError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-sm text-zinc-400">
        Couldn't check your business profile status.
        <button
          onClick={() => contextVersion.refetch()}
          className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
        >
          Retry
        </button>
      </div>
    )
  }
  // Deep-linking here with a completed context bounces back to the calendar.
  if (contextVersion.isSuccess && contextVersion.data !== null) return <Navigate to="/" replace />

  return (
    <OnboardingWizard
      email={session.user.email ?? ''}
      onDone={() => navigate('/', { replace: true })}
    />
  )
}
