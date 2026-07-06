import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'

export interface ContextContent {
  business_description: string
  audience: string
  tone: string
  brand_colors: string
  offerings: string
  dos_and_donts: string
}

export interface CurrentContext {
  contextId: string
  versionId: string | null
  content: ContextContent | null
}

/** Fetches (creating the container row if needed) the user's current business context. */
export async function getCurrentContext(
  admin: SupabaseClient,
  userId: string,
): Promise<CurrentContext> {
  const { data: existing } = await admin
    .from('business_contexts')
    .select('id, current_version_id')
    .eq('user_id', userId)
    .maybeSingle()

  let contextId = existing?.id as string | undefined
  if (!contextId) {
    const { data: created, error } = await admin
      .from('business_contexts')
      .insert({ user_id: userId })
      .select('id')
      .single()
    if (error) throw error
    contextId = created.id
  }

  if (!existing?.current_version_id) {
    return { contextId: contextId!, versionId: null, content: null }
  }

  const { data: version, error } = await admin
    .from('context_versions')
    .select('id, content')
    .eq('id', existing.current_version_id)
    .single()
  if (error) throw error
  return { contextId: contextId!, versionId: version.id, content: version.content }
}

export function contextToPrompt(content: ContextContent | null): string {
  if (!content) return 'No business context provided yet. Keep suggestions generic but professional.'
  return [
    `Business: ${content.business_description}`,
    `Target audience: ${content.audience}`,
    `Tone of voice: ${content.tone}`,
    `Brand colors / visual identity: ${content.brand_colors}`,
    `Products / offerings: ${content.offerings}`,
    `Do's and don'ts: ${content.dos_and_donts}`,
  ].join('\n')
}

/**
 * Digest of the user's recent manual edits to AI-generated items, so the next
 * generation can adapt to their preferences.
 */
export async function getEditsDigest(admin: SupabaseClient, userId: string): Promise<string> {
  const { data: edits } = await admin
    .from('item_edits')
    .select('field, old_value, new_value, created_at, calendar_items!inner(calendar_id, calendars!inner(user_id))')
    .eq('calendar_items.calendars.user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50)

  if (!edits || edits.length === 0) return ''
  const lines = edits.map(
    (e) => `- changed "${e.field}": "${truncate(e.old_value)}" -> "${truncate(e.new_value)}"`,
  )
  return `The user manually edited previous AI suggestions as follows (learn from these preferences):\n${lines.join('\n')}`
}

function truncate(value: string | null, max = 120): string {
  if (!value) return ''
  return value.length > max ? value.slice(0, max) + '…' : value
}
