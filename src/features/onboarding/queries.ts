import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { invokeFunction } from '@/lib/api'
import { useAuth } from '@/auth/AuthProvider'
import type { ContextContent, ContextVersion } from '@/lib/types'
import { svgToPng } from '@/features/brand-assets/svg'
import type { LogoCandidate } from '@/features/brand-assets/types'

export interface ExtractResponse {
  draft: ContextContent
  pages: { url: string; title: string }[]
  logoCandidate: LogoCandidate | null
  colorCandidates: string[]
  /** false: no key yet, so only what the site states about itself was read. */
  by_ai: boolean
}

/**
 * The onboarding gate key: resolves to the user's current context version id,
 * or null when they still have to complete onboarding. Keyed by user id so a
 * sign-out/sign-in switch never reuses a stale gate value.
 */
export function useCurrentContextVersionId() {
  const { session } = useAuth()
  const userId = session?.user.id
  return useQuery({
    queryKey: ['context-current', userId],
    enabled: !!userId,
    queryFn: async (): Promise<string | null> => {
      const { data, error } = await supabase
        .from('business_contexts')
        .select('current_version_id')
        .maybeSingle() // RLS scopes this to the signed-in user
      if (error) throw error
      return data?.current_version_id ?? null
    },
  })
}

/** brandOnly: logo and colours, never with AI. */
export async function extractWebsite({ url, brandOnly }: { url: string; brandOnly?: boolean }): Promise<ExtractResponse> {
  const data = await invokeFunction<ExtractResponse>('extract-website', { url, brand_only: brandOnly })
  if (data.logoCandidate?.mimeType !== 'image/svg+xml') return data
  return { ...data, logoCandidate: await svgToPng(data.logoCandidate) }
}

export function useExtractWebsite() {
  return useMutation({ mutationFn: extractWebsite })
}

export function useSaveOnboardingContext() {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  return useMutation({
    mutationFn: (input: { content: ContextContent; note: string }) =>
      invokeFunction<{ version: ContextVersion }>('update-context', input),
    onSuccess: (data) => {
      // Seed the gate immediately so AppLayout doesn't bounce back to
      // onboarding while the invalidation refetch is still in flight.
      if (session) queryClient.setQueryData(['context-current', session.user.id], data.version.id)
      queryClient.invalidateQueries({ queryKey: ['context-current'] })
      queryClient.invalidateQueries({ queryKey: ['context-versions'] })
    },
  })
}
