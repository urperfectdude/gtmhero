import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/auth/AuthProvider'
import { useCurrentContextVersionId } from '@/features/onboarding/queries'
import { carriedStrategy, monthGoal } from './storage'
import { goalText } from './types'

/** Takes the strategy to the content tool. `about` becomes part of the brief for the month. */
export function useCreateContent(token: string, goal: string | undefined) {
  const { session } = useAuth()
  const contextVersion = useCurrentContextVersionId()
  const navigate = useNavigate()
  return (about?: string) => {
    const brief = [goalText(goal), about && `Write about: ${about}`].filter(Boolean).join('. ')
    if (brief) monthGoal.set(brief)
    if (session && typeof contextVersion.data === 'string') return navigate('/')
    carriedStrategy.set(token)
    navigate(session ? '/onboarding' : '/login', { state: { mode: 'signup' } })
  }
}
