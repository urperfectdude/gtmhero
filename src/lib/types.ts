// Domain types mirroring the Supabase schema (supabase/migrations).

export type ContentType = 'single_graphic' | 'carousel' | 'video'

export type ItemStatus =
  | 'suggested'
  | 'approved'
  | 'wireframe_ready'
  | 'generating'
  | 'generated'
  | 'downloaded'
  | 'skipped'

export type ContextSource = 'user_edit' | 'ai_learning'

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
}

export const EMPTY_CONTEXT: ContextContent = {
  business_description: '',
  audience: '',
  tone: '',
  brand_colors: '',
  offerings: '',
  dos_and_donts: '',
  company_name: '',
  website_url: '',
  industry: '',
  competitors: '',
  social_links: '',
  usp: '',
  key_messaging: '',
  content_pillars: '',
}

export interface BusinessContext {
  id: string
  user_id: string
  current_version_id: string | null
  created_at: string
}

export interface ContextVersion {
  id: string
  context_id: string
  version_no: number
  content: ContextContent
  change_summary: string
  source: ContextSource
  created_at: string
}

export interface Calendar {
  id: string
  user_id: string
  month: string // first day of month, YYYY-MM-DD
  goal: string
  frequency: number // posts per week
  themes: string[]
  notes: string | null
  status: 'draft' | 'generating' | 'ready' | 'failed'
  context_version_id: string | null
  created_at: string
}

export interface CalendarItem {
  id: string
  calendar_id: string
  scheduled_at: string
  title: string
  caption: string
  hashtags: string[]
  content_type: ContentType
  theme: string | null
  status: ItemStatus
  position: number
  created_at: string
}

export interface ItemGeneration {
  id: string
  item_id: string
  kind: 'wireframe' | 'image'
  attempt_no: number
  slide_index: number
  wireframe_text: string | null
  user_feedback: string | null
  storage_path: string | null
  is_selected: boolean
  created_at: string
}

export interface OpenAIKeyStatus {
  hasKey: boolean
  lastFour: string | null
  validatedAt: string | null
}

export interface ItemEdit {
  id: string
  item_id: string
  field: string
  old_value: string | null
  new_value: string | null
  created_at: string
}
