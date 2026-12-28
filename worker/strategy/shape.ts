// The strategy's shape. The browser never reads the gtm_* tables, so these types are not in
// src/lib/types.ts. Edit the shared block in both files.
// BEGIN GTM_SHARED (identical in worker/strategy/shape.ts and
// src/features/strategy/types.ts, checked by scripts/check-shared-sync.sh)
export const GOAL_IDEAS = ['Get first customers', 'Get more leads', 'Launch something new', 'Keep and grow current customers']
export const GOAL_MAX = 300
const OLD_GOALS = ['first_customers', 'more_leads', 'launch', 'keep_customers']
/** A goal in the visitor's own words, on one line, or ''. Goals saved when they were fixed options become their text. */
export function goalText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return GOAL_IDEAS[OLD_GOALS.indexOf(value)] ?? value.replace(/\s+/g, ' ').trim().slice(0, GOAL_MAX)
}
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
  /** Free text. '' when not sure. */
  goal: string
  customers: (typeof CUSTOMER_COUNTS)[number]['id'] | null
  hours: (typeof WEEKLY_HOURS)[number]['id'] | null
  budget: (typeof MONTHLY_BUDGETS)[number]['id'] | null
  tried: string
}

export const TRIED_MAX = 600
export const DESCRIPTION_MAX = 1200
export const CORRECTION_MAX = 600
export const CHAT_MAX = 500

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
  week: { minutes_available: number; hours_assumed: boolean; tasks: { task: string; minutes: number; done_when: string; /** Position in drafts of the text this task uses. */ draft?: number }[] }
  how_to: { channel: string; steps: string[]; checklist: string[] }[]
  drafts: { channel: string; title: string; body: string }[]
  metrics: { name: string; how_to_count: string; starting_guess: string }[]
  change_course_when: string
  short_version: { focus_on: string; main_channel: string; do_first: string }
}

/** What AI search says about the business now, and what to do next. Null parts could not be checked. */
export interface SearchReport {
  checked_on: string
  /** The name we looked for. */
  name: string
  recommend: {
    questions: { question: string; named: boolean; instead: string[]; on_site: string | null }[]
    win_first: { question: string; how: string } | null
    topics: string[]
  } | null
  site: {
    robots: 'found' | 'none' | 'unknown'
    bots: { name: string; used_by: string; allowed: boolean | null }[]
    robots_fix: string | null
    strengths: string[]
    fixes: { page_url: string; problem: string; change: string; wording: string }[]
  } | null
  trust: {
    sources: { url: string; title: string; host: string; own: boolean }[]
    improve: { page_url: string; how: string } | null
    /** checked: we opened the page and did not find the name. */
    outreach: { url: string; host: string; checked: boolean; why: string; message: string }[]
  } | null
}

/** What live research found. A null url could not be confirmed, so the page offers a search instead. */
export interface Research {
  checked_on: string
  tools: {
    job: string
    /** Position in options of the one to use. */
    pick: number
    why: string
    options: { name: string; url: string | null; best_for: string; price: string; free: boolean | null; limit: string }[]
  }[]
  rivals: { name: string; url: string | null; price: string; strength: string; angle: string }[]
  places: { name: string; url: string | null; how: string }[]
  /** Launch sites, directories and review sites to be on. Missing in research from before it was asked. */
  listings?: { name: string; url: string | null; kind: string; free: boolean | null; why: string; how: string }[]
  /** Ready to paste into a listing. */
  listing_copy?: { tagline: string; description: string } | null
}

/** How visible the business is to AI search, out of 100, worked out from the report's own counts. A part
 * we could not check is left out and the rest is scaled. Null when AI could not be asked. */
export function visibilityScore({ recommend, site, trust }: SearchReport): { score: number; parts: { label: string; points: number; of: number }[] } | null {
  if (!recommend?.questions.length) return null
  const total = recommend.questions.length
  const named = recommend.questions.filter((q) => q.named).length
  const parts = [{ label: `AI names you in ${named} of ${total} buyer questions`, share: named / total, of: 40 }]
  // Without fixes the pages could not be reviewed, so nothing is known about their answers.
  if (site?.fixes.length) {
    const answered = recommend.questions.filter((q) => q.on_site).length
    parts.push({ label: `Your site answers ${answered} of ${total} buyer questions`, share: answered / total, of: 25 })
  }
  const known = site?.bots.filter((b) => b.allowed !== null) ?? []
  if (known.length) {
    const open = known.filter((b) => b.allowed).length
    parts.push({ label: `${open} of ${known.length} AI search tools may read your site`, share: open / known.length, of: 20 })
  }
  if (trust) {
    const cited = trust.sources.some((s) => s.own)
    parts.push({ label: cited ? 'AI uses your site as a source' : 'AI does not use your site as a source', share: cited ? 1 : 0, of: 15 })
  }
  const possible = parts.reduce((sum, p) => sum + p.of, 0)
  const earned = parts.reduce((sum, p) => sum + p.share * p.of, 0)
  return { score: Math.round((earned / possible) * 100), parts: parts.map(({ label, share, of }) => ({ label, points: Math.round(share * of), of })) }
}

export type Stage = 'crawl' | 'understand' | 'scout' | 'propose' | 'focus' | 'search' | 'report' | 'research' | 'compare' | 'plan' | 'critique' | 'week'

/** What the page gets for a valid private link. */
export interface StrategyView {
  website: string
  site_state: 'pending' | 'ok' | 'unreadable'
  /** review: we have read the site, and wait for the visitor to approve the details and the goal. */
  state: 'questions' | 'review' | 'writing' | 'ready' | 'failed' | 'refused'
  /** false until then. */
  reviewed: boolean
  /** The stage running now or due next, while there is work to do. */
  stage: Stage | null
  answers: StrategyAnswers | null
  description: string | null
  corrections: Corrections
  /** What we understood, for the review. */
  draft: StrategyResult['understood'] | null
  result: StrategyResult | null
  search_report: SearchReport | null
  research: Research | null
  social_links: string[]
  error_code: string | null
  updates_left: number
  retries_left: number
  recrawls_left: number
  chats_left: number
  /** The last chat change can be taken back. */
  can_undo: boolean
  sharing: boolean
  checkins_available: boolean
  expires_at: string
}

/** One line in the list of the member's own strategies. */
export interface StrategySummary {
  id: string
  website: string
  company: string | null
  goal: string
  state: StrategyView['state']
  created_at: string
}
// END GTM_SHARED
