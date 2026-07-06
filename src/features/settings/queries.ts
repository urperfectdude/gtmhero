import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { invokeFunction } from '@/lib/api'
import { useAuth } from '@/auth/AuthProvider'
import type { OpenAIKeyStatus } from '@/lib/types'

export function useOpenAIKeyStatus() {
  const { session } = useAuth()
  const userId = session?.user.id
  return useQuery({
    queryKey: ['openai-key-status', userId],
    enabled: !!userId,
    queryFn: async (): Promise<OpenAIKeyStatus> => {
      const { data, error } = await supabase
        .from('openai_keys')
        .select('last_four, validated_at')
        .maybeSingle() // RLS scopes this to the signed-in user
      if (error) throw error
      return {
        hasKey: !!data,
        lastFour: data?.last_four ?? null,
        validatedAt: data?.validated_at ?? null,
      }
    },
  })
}

export function useSaveOpenAIKey() {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  return useMutation({
    mutationFn: (apiKey: string) =>
      invokeFunction<{ last_four: string; validated_at: string }>('save-openai-key', {
        action: 'save',
        api_key: apiKey,
      }),
    onSuccess: (data) => {
      if (session) {
        queryClient.setQueryData<OpenAIKeyStatus>(['openai-key-status', session.user.id], {
          hasKey: true,
          lastFour: data.last_four,
          validatedAt: data.validated_at,
        })
      }
      queryClient.invalidateQueries({ queryKey: ['openai-key-status'] })
    },
  })
}

export function useRemoveOpenAIKey() {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  return useMutation({
    mutationFn: () => invokeFunction('save-openai-key', { action: 'remove' }),
    onSuccess: () => {
      if (session) {
        queryClient.setQueryData<OpenAIKeyStatus>(['openai-key-status', session.user.id], {
          hasKey: false,
          lastFour: null,
          validatedAt: null,
        })
      }
      queryClient.invalidateQueries({ queryKey: ['openai-key-status'] })
    },
  })
}
