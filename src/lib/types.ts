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

export type Priority = 'low' | 'medium' | 'high'

export type LifecycleStage =
  | 'idea'
  | 'draft'
  | 'generated'
  | 'reviewed'
  | 'approved'
  | 'published'
  | 'archived'

export interface PlanningInputs {
  product_launches?: string
  festivals?: string
  offers?: string
  events?: string
  announcements?: string
  topics_to_avoid?: string
}

export const EMPTY_PLANNING_INPUTS: PlanningInputs = {
  product_launches: '',
  festivals: '',
  offers: '',
  events: '',
  announcements: '',
  topics_to_avoid: '',
}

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
  posting_frequency: '',
  historical_style_notes: '',
  historical_topics: '',
  historical_ctas: '',
  seasonality_notes: '',
  brand_colors_hex: [],
  logo_asset_id: '',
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
  planning_inputs: PlanningInputs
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
  priority: Priority
  lifecycle_stage: LifecycleStage
  position: number
  created_at: string
  headline: string
  hook: string
  cta: string
  design_instructions: string
}

export interface ItemGeneration {
  id: string
  item_id: string
  kind: 'wireframe' | 'image' | 'carousel_slide'
  attempt_no: number
  slide_index: number
  wireframe_text: string | null
  user_feedback: string | null
  storage_path: string | null
  is_selected: boolean
  graphic_prompt: string | null
  alt_text: string | null
  slide_headline: string | null
  slide_body: string | null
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
