import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/auth/AuthProvider'
import { buttonClass } from '@/components/ui/button-styles'
import { Card } from '@/components/ui/card'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { OnboardingReview } from '@/features/onboarding/OnboardingReview'
import { useCurrentContextVersionId } from '@/features/onboarding/queries'
import type { ContextContent } from '@/lib/types'
import { useStrategyAction } from './queries'
import { monthGoal } from './storage'
import { draftContext } from './toContext'
import { type Corrections, type StrategyResult, type StrategyView, UNDERSTOOD_FIELDS } from './types'

type Props = { token: string; view: StrategyView; understood: StrategyResult['understood'] }

/** Between reading the website and writing: the visitor checks the details and the goal. For a new
 * account the same page is their onboarding, so they see it once. */
export function StrategyReview(props: Props) {
  const { session, loading } = useAuth()
  const contextVersion = useCurrentContextVersionId()
  if (loading || (session && contextVersion.isPending)) return <LoadingState className="py-20" />
  if (!session) {
    return (
      <Card framed className="mx-auto max-w-2xl sm:p-8">
        <h1 className="type-h1 text-balance">Log in to check your details.</h1>
        <p className="mt-3 text-body">We have read your website. Your strategy is written once you approve them.</p>
        <Link to="/login" className={buttonClass({ size: 'lg', className: 'mt-6' })}>
          Log in
        </Link>
      </Card>
    )
  }
  if (contextVersion.data === undefined) {
    return <ErrorState title="Couldn't check your business profile status." onRetry={() => contextVersion.refetch()} retrying={contextVersion.isFetching} className="py-20" />
  }
  return <Review {...props} firstProfile={contextVersion.data === null} />
}

function Review({ token, view, understood, firstProfile }: Props & { firstProfile: boolean }) {
  const action = useStrategyAction(token)
  // Decided once: saving the profile makes it exist while this page is still open.
  const [saveProfile] = useState(firstProfile)
  const draft = useMemo(() => draftContext(view, understood), [view, understood])

  function approve(content: ContextContent, goal: string) {
    const corrections: Corrections = {}
    for (const field of [...UNDERSTOOD_FIELDS, 'competitors'] as const) {
      const text = (content[field] ?? '').trim()
      if (text !== (draft.content[field] ?? '').trim()) corrections[field] = text
    }
    return action.mutateAsync({ action: 'approve', goal, corrections })
  }

  return (
    <div className="mx-auto max-w-2xl">
      <OnboardingReview
        strategy={draft}
        goal={view.answers?.goal}
        start={{
          readsLeft: view.recrawls_left,
          read: (website) => action.mutateAsync({ action: 'recrawl', website }),
          approve,
          saveProfile,
        }}
        onDone={(goal) => monthGoal.set(goal)}
      />
    </div>
  )
}
