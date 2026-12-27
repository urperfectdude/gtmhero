// The strategy's shape. The browser never reads the gtm_* tables, so these types are not in
// src/lib/types.ts. Edit the shared block in both files.
// BEGIN GTM_SHARED (identical in worker/strategy/shape.ts and
// src/features/strategy/types.ts, checked by scripts/check-shared-sync.sh)
export const GOALS = [
  { id: 'first_customers', label: 'Get first customers' },
  { id: 'more_leads', label: 'Get more leads' },
  { id: 'launch', label: 'Launch something new' },
  { id: 'keep_customers', label: 'Keep and grow current customers' },
] as const
export const CUSTOMER_COUNTS = [
  { id: 'none', label: 'None yet' },
  { id: '1_10', label: '1 to 10' },
  { id: '11_100', label: '11 to 100' },
  { id: '100_plus', label: 'More than 100' },
] as const
export const WEEKLY_HOURS = [
  { id: '2', label: 'About 2 hours a week' },
  { id: '5', label: 'About 5 hours a week' },
  { id: '10', label: 'About 10 hours a week' },
  { id: '20', label: 'About 20 hours a week' },
] as const
export const MONTHLY_BUDGETS = [
  { id: 'none', label: 'No budget' },
  { id: 'under_500', label: 'Under $500 a month' },
  { id: '500_2000', label: '$500 to $2,000 a month' },
  { id: '2000_plus', label: 'More than $2,000 a month' },
] as const

/** Null means "Not sure" or skipped. */
export interface StrategyAnswers {
  goal: (typeof GOALS)[number]['id'] | null
  customers: (typeof CUSTOMER_COUNTS)[number]['id'] | null
  hours: (typeof WEEKLY_HOURS)[number]['id'] | null
  budget: (typeof MONTHLY_BUDGETS)[number]['id'] | null
  tried: string
}

export const TRIED_MAX = 600
export const DESCRIPTION_MAX = 1200
export const CORRECTION_MAX = 600

/** The follow-up opt-in. Bump the version whenever the wording changes. */
export const SHARE_CONSENT = {
  version: 1,
  text: 'Share my email and this strategy, including my answers, with gtmhero so someone can contact me about help with my go-to-market. I can stop this at any time.',
} as const

export type Fact = { text: string; source: 'site' | 'you' | 'assumption'; page_url?: string; quote?: string }

/** The editable part of "What we understood". Competitors are edited as one comma-separated text. */
export const UNDERSTOOD_FIELDS = [
  'company_name',
  'industry',
  'business_description',
  'offerings',
  'audience',
  'tone',
  'usp',
] as const
export type UnderstoodField = (typeof UNDERSTOOD_FIELDS)[number]
export type Corrections = Partial<Record<UnderstoodField | 'competitors', string>>

export interface StrategyResult {
  understood: Record<UnderstoodField, Fact> & { competitors: Fact[] }
  segment: { name: string; why_first: string; where: { place: string; check: boolean }[] }
  positioning: { statement: string; messages: { message: string; why_care: string }[] }
  channels: { name: string; is_social: boolean; why: string }[]
  not_now: { option: string; is_social: boolean; why: string; revisit_when: string }[]
  pricing_test: string | null
  content_pillars: string[]
  phases: { days: '1-30' | '31-60' | '61-90'; goal: string; actions: { text: string; owner: string }[]; move_on_when: string }[]
  week: { minutes_available: number; hours_assumed: boolean; tasks: { task: string; minutes: number; done_when: string }[] }
  how_to: { channel: string; steps: string[]; checklist: string[] }[]
  drafts: { channel: string; title: string; body: string }[]
  metrics: { name: string; how_to_count: string; starting_guess: string }[]
  change_course_when: string
  short_version: { focus_on: string; main_channel: string; do_first: string }
}

export type Stage = 'crawl' | 'understand' | 'focus' | 'plan' | 'week'

/** What the page gets for a valid private link. */
export interface StrategyView {
  website: string
  site_state: 'pending' | 'ok' | 'unreadable'
  state: 'questions' | 'writing' | 'ready' | 'failed' | 'refused'
  /** The stage running now or due next, while there is work to do. */
  stage: Stage | null
  answers: StrategyAnswers | null
  description: string | null
  corrections: Corrections
  result: StrategyResult | null
  social_links: string[]
  error_code: string | null
  updates_left: number
  retries_left: number
  recrawls_left: number
  sharing: boolean
  checkins_available: boolean
  expires_at: string
}
// END GTM_SHARED
