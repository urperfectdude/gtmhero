import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import type { ContextContent } from '@/lib/types'
import { brandDefaultStyleId, effectiveBrandStyleIds, isKnownStyle, type VisualStyleId } from '@/lib/visualStyles'

export interface BrandVisualStyles {
  brandIds: VisualStyleId[]
  defaultId: VisualStyleId
  hasExplicitSelection: boolean
}

/** The brand's effective visual styles from the current context version (RLS-scoped). Keyed under
 * 'context-current' so ContextPage's save invalidation refreshes it. */
export function useBrandVisualStyles() {
  const { session } = useAuth()
  const userId = session?.user.id
  return useQuery({
    queryKey: ['context-current', userId, 'visual-styles'],
    enabled: !!userId,
    queryFn: async (): Promise<BrandVisualStyles> => {
      const { data: ctx, error } = await supabase.from('business_contexts').select('current_version_id').maybeSingle()
      if (error) throw error
      let content: ContextContent | null = null
      if (ctx?.current_version_id) {
        const { data: version, error: versionError } = await supabase
          .from('context_versions')
          .select('content')
          .eq('id', ctx.current_version_id)
          .single()
        if (versionError) throw versionError
        content = version.content as ContextContent
      }
      return {
        brandIds: effectiveBrandStyleIds(content),
        defaultId: brandDefaultStyleId(content),
        hasExplicitSelection: (content?.visual_styles ?? []).some(isKnownStyle),
      }
    },
  })
}
