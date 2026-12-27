import { useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { StepChip } from '@/components/ui/step-chip'
import { BookCallLink } from '@/features/landing/BookCallLink'
import { useCurrentContextVersionId } from '@/features/onboarding/queries'
import { goToSection } from '@/lib/utils'
import { ShareWithExperts } from './ShareWithExperts'
import { carriedStrategy } from './storage'
import type { StrategyResult } from './types'

/** The end of the strategy. Weekly check-ins become the first of three options in part 2. */
export function NextSteps({ token, sharing, result }: { token: string; sharing: boolean; result: StrategyResult }) {
  const { session } = useAuth()
  const contextVersion = useCurrentContextVersionId()
  const navigate = useNavigate()
  const hasContext = !!session && typeof contextVersion.data === 'string'

  function createContent() {
    if (hasContext) return navigate('/')
    carriedStrategy.set(token)
    navigate(session ? '/onboarding' : '/login', { state: { mode: 'signup' } })
  }

  return (
    <div className="grid items-start gap-6 md:grid-cols-2">
      <Card framed>
        <StepChip>Have experts do it</StepChip>
        <p className="mt-4 text-ink">
          Members get assigned experts who own the work: posting, analysing what works, then iterating and doubling down on it, working
          towards your goals. We discuss price on the call.
        </p>
        <BookCallLink className="mt-5" />
        <p className="mt-3 text-sm text-body">Keep your strategy link ready for the call. We do not see it unless you share it.</p>
        <div className="mt-6 border-t border-line pt-6">
          <ShareWithExperts token={token} sharing={sharing} />
        </div>
      </Card>

      <Card framed>
        <StepChip>Do it yourself</StepChip>
        <ul className="mt-4 space-y-2">
          {result.how_to.map((h, i) => (
            <li key={h.channel}>
              <Button type="button" variant="link" size="lg" className="text-left" onClick={() => goToSection(`how-to-${i}`)}>
                How to do this: {h.channel}
              </Button>
            </li>
          ))}
        </ul>
        <div className="mt-6 border-t border-line pt-6">
          <h3 className="type-h3">Create my social content.</h3>
          <p className="mt-2 text-body">
            gtmhero plans your month and creates posts and graphics for you to download. It does not post them for you.
          </p>
          {!result.channels.some((c) => c.is_social) && (
            <p className="mt-2 text-body">Social is not your priority in this strategy. Use it as support.</p>
          )}
          <Button type="button" size="lg" variant="secondary" className="mt-5" onClick={createContent} disabled={!!session && contextVersion.isPending}>
            {hasContext ? 'Open my content calendar' : session ? 'Use this in gtmhero' : 'Create my social content'}
            <ArrowRight className="size-4" aria-hidden="true" />
          </Button>
          {!hasContext && (
            <p className="mt-3 text-sm text-body">
              Your strategy was free because we paid for the AI. The content tool uses your own OpenAI account, and OpenAI bills you
              directly. Next: {session ? '' : 'create an account, '}check your details, add your OpenAI key, approve.
            </p>
          )}
        </div>
      </Card>
    </div>
  )
}
