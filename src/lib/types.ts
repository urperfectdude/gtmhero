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
  // visual-style-presets: catalog style ids; optional, empty/absent = Modern SaaS hero
  visual_styles?: string[]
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
  /** single_graphic only: catalog style id; null = brand default (visual-style-presets). */
  visual_style: string | null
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
  /** kind='wireframe' rows only: AI-proposed real images (0-3). Immutable after insert. */
  asset_requests: AssetRequest[]
  dismissed_asset_request_ids: string[]
  /** Style id the attempt was generated with; null on pre-feature rows (brand default). */
  visual_style: string | null
  /** kind='wireframe': copy-budget violations found at insert time; [] = within budget. */
  copy_warnings: string[]
  created_at: string
}

/** A real image the wireframe suggests the brand could supply (post-asset-requests). */
export interface AssetRequest {
  id: string
  label: string
  detail: string | null
  zone: string | null // bracket-zone name in the wireframe, e.g. "VISUAL"
}

/** Item-scoped upload used as a gpt-image reference image (post-references bucket). */
export interface ItemReferenceImage {
  id: string
  item_id: string
  user_id: string
  source: 'requested' | 'user_added'
  request_id: string | null
  generation_id: string | null
  label: string
  detail: string | null
  zone: string | null
  storage_path: string
  filename: string
  mime_type: 'image/png' | 'image/jpeg' | 'image/webp'
  byte_size: number
  created_at: string
  updated_at: string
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

// generation-job-queue (migration 20260711000001). Select-only for owners; every write goes through
// the enqueue/cancel/retry RPCs or the worker.
export type GenerationJobKind = 'wireframe' | 'image'
export type GenerationJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled'

export interface GenerationJob {
  id: string
  user_id: string
  calendar_id: string | null
  item_id: string | null
  kind: GenerationJobKind
  source: 'auto' | 'user' | 'retry'
  payload: { slide_index?: number; feedback?: string }
  status: GenerationJobStatus
  attempts: number
  max_attempts: number
  run_after: string
  error_code: string | null
  error_message: string | null
  retry_of: string | null
  superseded_at: string | null
  created_at: string
  started_at: string | null
  finished_at: string | null
  updated_at: string
  // locked_by / lease_token / locked_until / prev_item_status / reserved_attempt_no are readable
  // but worker-internal, so they are left off this type.
}
