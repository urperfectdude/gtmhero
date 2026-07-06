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
}

export const EMPTY_CONTEXT: ContextContent = {
  business_description: '',
  audience: '',
  tone: '',
  brand_colors: '',
  offerings: '',
  dos_and_donts: '',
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

export interface ItemEdit {
  id: string
  item_id: string
  field: string
  old_value: string | null
  new_value: string | null
  created_at: string
}
