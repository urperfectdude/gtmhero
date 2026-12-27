import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { styleLabel, VISUAL_STYLES } from './visualStyles.ts'

export interface ContextContent {
  business_description: string
  audience: string
  tone: string
  brand_colors: string
  offerings: string
  dos_and_donts: string
  // onboarding-website-extraction — optional so pre-existing versions stay valid
  company_name?: string
  website_url?: string
  industry?: string
  competitors?: string // free text, optional field in the wizard
  social_links?: string // one profile URL per line — context only, no OAuth (v1 download-only)
  usp?: string
  key_messaging?: string // frequently used messaging / taglines
  content_pillars?: string // comma-separated pillar names
  // csv-import — optional so pre-existing versions stay valid
  posting_frequency?: string // e.g. "3x/week, mostly Tue/Thu/Sat mornings"
  historical_style_notes?: string // writing-style/voice observations from real captions
  historical_topics?: string // topic clusters / campaign patterns observed
  historical_ctas?: string // common CTAs observed
  seasonality_notes?: string // timing/seasonal patterns
  // logo-brand-extraction — optional so pre-existing versions stay valid
  brand_colors_hex?: string[] // structured swatches alongside (not replacing) brand_colors
  logo_asset_id?: string // snapshot pointer to brand_logos.id active when this version was
                          // saved; NOT a DB FK, and explicitly excluded from contextToPrompt
  // visual-style-presets: catalog style ids; optional, empty/absent = Modern SaaS hero
  visual_styles?: string[]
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

const INFER = 'not stated, infer it from the business'

export function contextToPrompt(content: ContextContent | null): string {
  if (!content) return 'No business context provided yet. Keep suggestions generic but professional.'
  const lines = [
    `Business: ${content.business_description}`,
    `Target audience: ${content.audience || INFER}`,
    `Tone of voice: ${content.tone || INFER}`,
    `Brand colors / visual identity: ${content.brand_colors}`,
    `Products / offerings: ${content.offerings || INFER}`,
    `Do's and don'ts: ${content.dos_and_donts}`,
  ]
  // New optional fields are appended only when non-empty so old-shape contexts
  // produce the exact same prompt text as before.
  const extras: [string, string | undefined][] = [
    ['Company name', content.company_name],
    ['Website', content.website_url],
    ['Industry', content.industry],
    ['Unique selling proposition', content.usp],
    ['Key messaging', content.key_messaging],
    ['Content pillars', content.content_pillars],
    ['Competitors', content.competitors],
    ['Social profiles', content.social_links],
    ['Posting frequency', content.posting_frequency],
    ['Historical style notes', content.historical_style_notes],
    ['Historical topics', content.historical_topics],
    ['Historical CTAs', content.historical_ctas],
    ['Seasonality notes', content.seasonality_notes],
    [
      'Brand colors (hex)',
      content.brand_colors_hex?.length ? content.brand_colors_hex.join(', ') : undefined,
    ],
    ['Brand visual styles for graphics', brandStylesLine(content.visual_styles)],
  ]
  for (const [label, value] of extras) {
    if (value && value.trim()) lines.push(`${label}: ${value}`)
  }
  return lines.join('\n')
}

/** Known style ids in catalog order as labels; undefined when none, so old prompts don't change. */
function brandStylesLine(ids: unknown): string | undefined {
  const selected = new Set(Array.isArray(ids) ? ids : [])
  const known = VISUAL_STYLES.filter((s) => selected.has(s.id))
  return known.length ? known.map((s) => styleLabel(s.id)).join(', ') : undefined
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
  const lines = edits.map((e) =>
    e.field === 'visual_style'
      ? `- changed post visual style: "${styleLabel(e.old_value)}" -> "${styleLabel(e.new_value)}"`
      : `- changed "${e.field}": "${truncate(e.old_value)}" -> "${truncate(e.new_value)}"`,
  )
  return `The user manually edited previous AI suggestions as follows (learn from these preferences):\n${lines.join('\n')}`
}

function truncate(value: string | null, max = 120): string {
  if (!value) return ''
  return value.length > max ? value.slice(0, max) + '…' : value
}
