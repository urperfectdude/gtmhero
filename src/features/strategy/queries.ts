import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import { forgetStrategy, lastStrategy, type PendingStart } from './storage'
import { STRATEGY_OPEN } from '@/lib/links'
import type { StrategyAnswers, StrategySummary, StrategyView } from './types'

/** The strategy service on the droplet (worker/strategy), not a Supabase Edge Function. */
const STRATEGY_URL = import.meta.env.VITE_STRATEGY_URL || 'http://127.0.0.1:8790/strategy'

/** Their own strategy, opened from the list by its id instead of by the private link. */
export const isOwnId = (token: string) => token.length === 36

export async function callStrategy<T = StrategyView>(token: string, action: string, input: Record<string, unknown> = {}): Promise<T> {
  // The private link is a key by itself. Starting, the list and opening one by its id need the account.
  const session = action === 'start' || action === 'mine' || isOwnId(token) ? (await supabase.auth.getSession()).data.session : null
  const res = await fetch(STRATEGY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}) },
    body: JSON.stringify({ ...input, action, token }),
  })
  // A proxy in front of a stopped service answers with HTML, not with our JSON.
  const payload = await res.json().catch(() => null)
  if (!res.ok || !payload) throw new ApiError(payload?.error ?? 'The strategy service did not answer.', payload?.code, payload ?? undefined)
  return payload as T
}

export function strategyErrorCode(err: unknown): string | undefined {
  return err instanceof ApiError ? err.code : undefined
}

/** The service answers with fixed, plain sentences. Anything without a code never reached it. */
export function strategyErrorText(err: unknown): string {
  return strategyErrorCode(err) ? (err as ApiError).message : 'The strategy tool is not answering right now. Wait a minute and try again.'
}

/** Loads a strategy by its private link. While there is work to do it polls, and each poll starts the
 * next stage if one is due, so opening the page is what resumes a run. */
export function useStrategy(token: string | null) {
  return useQuery({
    queryKey: ['strategy', token],
    enabled: !!token,
    queryFn: () => callStrategy(token!, 'get'),
    retry: (count, err) => !strategyErrorCode(err) && count < 1,
    refetchInterval: (query) => (query.state.data?.stage ? 3000 : false),
    refetchIntervalInBackground: true, // people switch tabs while they wait
  })
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function act(token: string, action: string, input: Record<string, unknown>, retries = 2): Promise<StrategyView> {
  try {
    return await callStrategy(token, action, input)
  } catch (err) {
    // The server ignores answers in the first 4 seconds (bots). A quick person just waits a moment. Twice,
    // because the server's clocks can differ a little.
    if (strategyErrorCode(err) !== 'too_fast' || !retries) throw err
    await sleep(4000)
    return await act(token, action, input, retries - 1)
  }
}

/** Starts reading a website, with the goal. Writing waits for the review. Safe to repeat: each step is skipped once it is done. */
export async function startStrategy({ token, website, goal }: PendingStart) {
  await callStrategy(token!, 'start', { website })
  const view = await callStrategy(token!, 'get')
  if (view.state !== 'questions') return view
  try {
    return await act(token!, 'answer', { answers: { goal, customers: null, hours: null, budget: null, tried: '' } satisfies StrategyAnswers })
  } catch (err) {
    // An unreadable site. The goal is saved by now, and the strategy page asks for a description.
    if (strategyErrorCode(err) === 'describe') return view
    throw err
  }
}

export function useStrategyAction(token: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ action, ...input }: { action: string } & Record<string, unknown>) => act(token, action, input),
    onSuccess: (view) => queryClient.setQueryData(['strategy', token], view),
    // A refused action may still have saved something, such as an edit. Show what the server has.
    onError: () => void queryClient.invalidateQueries({ queryKey: ['strategy', token] }),
  })
}

export function useDeleteStrategy(token: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => callStrategy<{ ok: true }>(token, 'delete'),
    onSuccess: () => {
      forgetStrategy(token)
      return queryClient.resetQueries({ queryKey: ['strategy', token] })
    },
  })
}

/** Waiting for its owner: nothing is written until they check the details. */
export const isUnfinished = (s: StrategySummary) => s.state === 'review' || s.state === 'questions'

/** The member's strategies, newest first, on any device. */
export function useMyStrategies(wanted = true) {
  const { session } = useAuth()
  return useQuery({
    queryKey: ['my-strategies', session?.user.id],
    enabled: STRATEGY_OPEN && wanted && !!session,
    // One started in this browser before strategies belonged to accounts joins the list.
    queryFn: () => callStrategy<StrategySummary[]>(lastStrategy.get() ?? '', 'mine'),
    staleTime: 0,
  })
}

/** One message to the plan chat. The answer comes with the plan as it is now. */
export function usePlanChat(token: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { message: string; turns: { you: string; ai: string }[] }) => callStrategy<{ reply: string; view: StrategyView }>(token, 'chat', input),
    onSuccess: ({ view }) => queryClient.setQueryData(['strategy', token], view),
    onError: () => void queryClient.invalidateQueries({ queryKey: ['strategy', token] }),
  })
}
