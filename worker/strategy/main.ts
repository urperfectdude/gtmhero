// The public free strategy tool, served from the droplet next to the generation worker: one POST
// endpoint. Starting needs an account, the rest needs only the private link. It is its own process, so the owner's OpenAI key is never in the worker that
// runs members' jobs. A visitor's private link holds a random
// token; the database stores only its SHA-256, and every action needs it. The work is cut into short
// stages that are claimed in Postgres and run in the background, while the page polls `get`. A refresh
// or a closed tab therefore resumes the same run.
//
// Never log websites, answers, emails, tokens or raw AI errors. Error messages are fixed strings
// (aiErrorResponse is not used here: it returns OpenAI's own text).
import { corsHeaders, jsonResponse } from '../../supabase/functions/_shared/cors.ts'
import { adminClient, requireUser } from '../../supabase/functions/_shared/supabase.ts'
import { chatJSON } from '../../supabase/functions/_shared/openai.ts'
import { CrawlError, crawlSite } from '../../supabase/functions/_shared/crawl.ts'
import { findings, reportStage, type SearchPart, searchStage, type Usage as SearchUsage } from './report.ts'
import { compareStage, researchFindings, type ResearchPart, researchStage } from './research.ts'
import { type CritiquePart, critiqueStage, proposalsBlock, type ProposePart, proposeStage, type ScoutPart, scoutStage } from './agents.ts'
import { applyChat, CHAT_SYSTEM, chatPrompt, parseTurns } from './chat.ts'
import { ownerKey } from './ownerKey.ts'
import { clientAddress, hmacHex, sha256Hex, siteKey } from './identity.ts'
import {
  applyCorrections, assemble, checkFocus, checkPlan, checkUnderstand, checkWeek, type FocusPart, type PlanPart, RefusedError,
  type Sources, type UnderstandPart, weekMinutes,
} from './check.ts'
import {
  type Brief, factsBlock, FOCUS_SYSTEM, focusPrompt, type Page, PLAN_SYSTEM, planPrompt, strategyText, UNDERSTAND_SYSTEM,
  understandPrompt, WEEK_SYSTEM, weekPrompt,
} from './prompts.ts'
import {
  CHAT_MAX, CORRECTION_MAX, type Corrections, CUSTOMER_COUNTS, DESCRIPTION_MAX, goalText, MONTHLY_BUDGETS, type Research, type SearchReport, SHARE_CONSENT, type Stage,
  type StrategyAnswers, type StrategySummary, type StrategyView, TRIED_MAX, UNDERSTOOD_FIELDS, WEEKLY_HOURS,
} from './shape.ts'

// Checked at start, so a wrong setup fails the deploy and not a visitor.
for (const name of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'GTM_HASH_SECRET']) {
  if (!Deno.env.get(name)?.trim()) {
    console.error(`Missing required env var ${name}. See worker/.env.example.`)
    Deno.exit(1)
  }
}
if (!ownerKey()) console.warn('The owner\'s OpenAI key is not set: new strategies are refused until it is.')
const PORT = Number(Deno.env.get('STRATEGY_PORT')?.trim() || 8790)
const HOST = Deno.env.get('STRATEGY_HOST')?.trim() || '127.0.0.1'

// ── Time budget. gtm_claim's lease is 75 s, so every stage must end before that.
const CRAWL_BUDGET_MS = 45_000
const AI_TIMEOUT_MS = 60_000
const MAX_OUTPUT_TOKENS = 8_000 // reasoning included

const MAX_BODY_CHARS = 20_000
const MIN_ANSWER_DELAY_MS = 4_000
const MIN_DESCRIPTION = 40
const CHAT_TIMEOUT_MS = 45_000 // the visitor waits for the answer, and a proxy may give up after 60 s
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const TOKEN = /^[A-Za-z0-9_-]{43}$/ // 32 random bytes, base64url
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;.]{2,}$/

const MESSAGES = {
  not_available: [404, 'This strategy is not available. The link may be wrong, expired or deleted.'],
  signed_out: [401, 'Log in to get your strategy.'],
  not_configured: [503, 'The free strategy tool is not available right now.'],
  off: [503, 'The free strategy tool is not available right now.'],
  daily_cap: [429, "Today's free strategies are used up."],
  visitor_cap: [429, "You have used today's free strategies from this connection. Try again tomorrow."],
  busy: [409, 'Another strategy from this connection is being prepared. Wait a minute and try again.'],
  too_fast: [429, 'That was quick. Wait a few seconds and try again.'],
  invalid_website: [400, 'That does not look like a website. Try something like yourcompany.com.'],
  invalid_email: [400, 'That does not look like an email address.'],
  describe: [422, 'Describe your business in 2 to 4 sentences first.'],
  no_updates: [409, 'Both updates are used. Your edits are saved.'],
  chat_limit: [429, 'You have used all the messages for this plan. You can still edit the details and update it.'],
  chat_busy: [409, 'Your last message is still being answered.'],
  chat_failed: [502, 'That did not work. Try again.'],
  no_retries: [409, 'This strategy has used all its retries. Start a new one.'],
  no_recrawls: [409, 'We tried this site several times. Describe your business instead.'],
  bad_state: [409, 'That is not possible right now. Refresh the page and try again.'],
  bad_request: [400, 'That request is not valid.'],
  server: [500, 'Something went wrong. Try again.'],
} as const satisfies Record<string, readonly [number, string]>
type Code = keyof typeof MESSAGES

class Refusal extends Error {
  code: Code
  text?: string
  constructor(code: Code, text?: string) {
    super(code)
    this.code = code
    this.text = text
  }
}
function errorBody(code: Code, text?: string): Response {
  const [status, fallback] = MESSAGES[code]
  const error = text ?? fallback
  const now = new Date()
  const resets_at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString()
  return jsonResponse({ error, code, ...(code === 'daily_cap' ? { resets_at } : {}) }, status)
}

const admin = adminClient()

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await admin.rpc(name, args)
  if (error) throw new Error(`rpc ${name}: ${error.code}`)
  return data as T
}
/** For functions that answer 'ok' or a code from MESSAGES. */
async function rpcOk(name: string, args: Record<string, unknown>) {
  const answer = await rpc<string>(name, args)
  if (answer !== 'ok') throw new Refusal(answer in MESSAGES ? (answer as Code) : 'bad_state')
}

/** The limit is a setting, so the message says the number that is set now. */
async function visitorCapText(): Promise<string | undefined> {
  const { data } = await admin.from('gtm_settings').select('visitor_limit').maybeSingle()
  const limit = data?.visitor_limit
  if (!limit) return undefined
  return `You have used today's ${limit === 1 ? 'free strategy' : `${limit} free strategies`} from this connection. Try again tomorrow.`
}

const COLUMNS =
  'id, website, site_state, state, answers, description, corrections, pending, result, search_report, research, reviewed, social_links, error_code, updates_used, retries_used, recrawls_used, chats_used, undo_result, lease_stage, lease_until, created_at, expires_at, gtm_leads(strategy_id)'

// deno-lint-ignore no-explicit-any
async function load(tokenHash: string): Promise<any> {
  const { data, error } = await admin
    .from('gtm_strategies')
    .select(COLUMNS)
    .eq('token_hash', tokenHash)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle()
  if (error) throw new Error(`load: ${error.code}`)
  if (!data) throw new Refusal('not_available')
  return data
}

// deno-lint-ignore no-explicit-any
function toView(row: any, chatLimit: number): StrategyView {
  const next = (['understand', ...(row.pending.focus ? [] : row.result ? ['propose'] as const : ['scout', 'propose'] as const), 'focus', ...(row.search_report ? [] : ['search', 'report'] as const), ...(row.research ? [] : ['research', 'compare'] as const), 'plan', 'critique', 'week'] as const)
    .find((s) => !(s in row.pending)) ?? 'week'
  const leased = row.lease_until && new Date(row.lease_until) > new Date() ? (row.lease_stage as Stage) : null
  const waiting: Stage | null =
    row.state === 'writing' ? (row.site_state === 'pending' ? 'crawl' : next) : row.state === 'questions' && row.site_state === 'pending' ? 'crawl' : null
  return {
    website: row.website,
    site_state: row.site_state,
    state: row.state,
    reviewed: row.reviewed,
    stage: leased ?? waiting,
    answers: row.answers,
    description: row.description,
    corrections: row.corrections,
    draft: row.state === 'review' ? row.pending.understand?.understood ?? null : null,
    result: row.result,
    search_report: row.search_report,
    research: row.research,
    social_links: row.social_links,
    error_code: row.error_code,
    updates_left: 2 - row.updates_used,
    retries_left: 3 - row.retries_used,
    recrawls_left: 2 - row.recrawls_used,
    chats_left: Math.max(0, chatLimit - row.chats_used),
    can_undo: !!row.undo_result && row.state === 'ready',
    // One-to-one, so PostgREST gives an object; older versions give a list.
    sharing: Array.isArray(row.gtm_leads) ? row.gtm_leads.length > 0 : !!row.gtm_leads,
    checkins_available: false, // part 2
    expires_at: row.expires_at,
  }
}

// ── Stages ────────────────────────────────────────────────────────────────────────────────────────

interface Claim {
  id: string
  stage: Stage
  lease: string
  website: string
  answers: StrategyAnswers | null
  description: string | null
  corrections: Corrections
  pending: { understand?: UnderstandPart; focus?: FocusPart; search?: SearchPart; research?: ResearchPart; plan?: PlanPart; scout?: ScoutPart; propose?: ProposePart; critique?: CritiquePart }
  search_report: SearchReport | null
  research: Research | null
  pages: Page[] | null
  reasoning_effort: string | null
}
interface Usage extends Partial<SearchUsage> {
  stage: Stage
  ms: number
}

const NO_ANSWERS: StrategyAnswers = { goal: '', customers: null, hours: null, budget: null, tried: '' }

/** Stages running now, so a restart can wait for them. */
const running = new Set<Promise<void>>()

/** Starts the next stage in the background, if one is due and nobody else holds it. */
async function advance(tokenHash: string) {
  const claim = await rpc<Claim | null>('gtm_claim', { p_token_hash: tokenHash, p_agents: true })
  if (!claim) return
  const stage = runStage(claim).finally(() => running.delete(stage))
  running.add(stage)
}

async function runStage(claim: Claim) {
  const startedAt = Date.now()
  let outcome: 'ok' | 'failed' | 'refused' = 'ok'
  let code: string | null = null
  let payload: unknown = null
  let usage: Usage | null = null
  let reason: string | undefined
  try {
    if (claim.stage === 'crawl') {
      const { pages, socialLinks } = await crawlSite(claim.website, { budgetMs: CRAWL_BUDGET_MS })
      payload = { pages: pages.map(({ url, title, text }) => ({ url, title, text })), social_links: socialLinks }
    } else {
      usage = { stage: claim.stage, ms: 0 }
      payload = await think(claim, claim.stage, usage)
    }
  } catch (err) {
    outcome = err instanceof RefusedError ? 'refused' : 'failed'
    const name = err instanceof Error ? err.name : ''
    if (err instanceof CrawlError) reason = err.reason
    code = claim.stage === 'crawl' ? 'site_unreadable' : outcome === 'refused' ? 'refused' : name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'ai_failed'
  }
  const ms = Date.now() - startedAt
  if (usage) usage.ms = ms
  let saved = false
  try {
    saved = await rpc<boolean>('gtm_finish_stage', {
      p_id: claim.id, p_lease: claim.lease, p_stage: claim.stage, p_outcome: outcome, p_payload: payload, p_usage: usage, p_error: code,
    })
  } catch {
    code = 'save_failed' // the lease runs out and the page offers Try again
  }
  console.log(JSON.stringify({ strategy: claim.id, stage: claim.stage, code: code ?? 'ok', reason, ms, saved }))
}

/** One stage's AI work, one agent or a team, always with a hard deadline that ends before the stage's lease does. */
async function think(claim: Claim, stage: Exclude<Stage, 'crawl'>, usage: Usage): Promise<unknown> {
  const key = ownerKey()
  if (!key) throw new Error('not configured')
  const brief: Brief = {
    website: claim.website,
    answers: claim.answers ?? NO_ANSWERS,
    description: claim.description,
    corrections: claim.corrections,
  }
  const sources: Sources = {
    website: claim.website,
    pages: claim.pages ?? [],
    visitorText: [goalText(brief.answers.goal), brief.answers.tried, brief.description ?? '', ...Object.values(brief.corrections), answerLabels(brief.answers)].join('\n'),
    corrections: brief.corrections,
  }
  const signal = AbortSignal.timeout(AI_TIMEOUT_MS)
  const ask = (system: string, prompt: string) =>
    chatJSON<unknown>(key, system, prompt, {
      signal,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      reasoningEffort: claim.reasoning_effort,
      onUsage: (u) => Object.assign(usage, u),
    })

  const { understand, focus, plan } = claim.pending
  // Teams count every call they make. A stage with one call reports its usage as before.
  const team = (): SearchUsage => Object.assign(usage, { calls: 0, searches: 0, input_tokens: 0, output_tokens: 0 })
  if (stage === 'understand') return checkUnderstand(await ask(UNDERSTAND_SYSTEM, understandPrompt(brief, sources.pages)), sources)
  if (!understand) throw new Error('missing stage')
  const company = understand.understood.company_name.text
  if (stage === 'scout') return await scoutStage(key, understand, team())
  if (stage === 'propose') {
    return await proposeStage(key, { brief, understand, scout: claim.pending.scout, known: researchFindings(claim.research), sources }, team())
  }
  if (stage === 'focus') {
    return checkFocus(await ask(FOCUS_SYSTEM, focusPrompt(brief, understand) + proposalsBlock(claim.pending.propose)), sources, company)
  }
  if (!focus) throw new Error('missing stage')
  if (stage === 'search' || stage === 'report' || stage === 'research' || stage === 'compare') {
    const spent = team()
    if (stage === 'research') return await researchStage(key, understand, focus, spent)
    if (stage === 'compare') return await compareStage(key, { part: claim.pending.research, brief, understand, focus, sources, name: company }, spent)
    if (stage === 'search') return await searchStage(key, claim.website, focus.buyer_questions ?? [], sources, spent)
    if (!claim.pending.search) throw new Error('missing stage')
    return await reportStage(key, { search: claim.pending.search, sources, name: company, facts: factsBlock(understand) }, spent)
  }
  const found = [researchFindings(claim.research), findings(claim.search_report)].filter(Boolean).join('\n')
  if (stage === 'plan') return checkPlan(await ask(PLAN_SYSTEM, planPrompt(brief, understand, focus, found)), sources)
  if (!plan) throw new Error('missing stage')
  if (stage === 'critique') return await critiqueStage(key, { brief, understand, focus, plan, found, sources }, team())
  const final = claim.pending.critique?.plan ?? plan
  const prompt = weekPrompt(brief, understand, focus, final, weekMinutes(brief.answers).minutes, found)
  const week = checkWeek(await ask(WEEK_SYSTEM, prompt), sources, brief.answers)
  const result = assemble(understand, focus, final, week)
  return { result, text: strategyText(result, brief, found) }
}

/** Chosen answers count as something the visitor said, so their figures may be repeated. */
const answerLabels = (answers: StrategyAnswers) =>
  [
    CUSTOMER_COUNTS.find((c) => c.id === answers.customers)?.label,
    WEEKLY_HOURS.find((h) => h.id === answers.hours)?.label,
    MONTHLY_BUDGETS.find((b) => b.id === answers.budget)?.label,
  ].filter(Boolean).join('\n')

// ── Input ─────────────────────────────────────────────────────────────────────────────────────────

type Body = Record<string, unknown>

function website(value: unknown): { url: string; key: string } {
  const parsed = typeof value === 'string' ? siteKey(value) : null
  if (!parsed) throw new Refusal('invalid_website')
  return parsed
}

function parseAnswers(value: unknown): StrategyAnswers {
  const raw = (value && typeof value === 'object' ? value : {}) as Body
  const pick = (options: readonly { id: string }[], v: unknown) => (options.some((o) => o.id === v) ? v : null)
  return {
    goal: goalText(raw.goal),
    customers: pick(CUSTOMER_COUNTS, raw.customers),
    hours: pick(WEEKLY_HOURS, raw.hours),
    budget: pick(MONTHLY_BUDGETS, raw.budget),
    tried: typeof raw.tried === 'string' ? raw.tried.trim().slice(0, TRIED_MAX) : '',
  } as StrategyAnswers
}

function parseCorrections(value: unknown, previous: Corrections): Corrections {
  const raw = (value && typeof value === 'object' ? value : {}) as Body
  const next: Corrections = { ...previous }
  for (const field of [...UNDERSTOOD_FIELDS, 'competitors'] as const) {
    const text = raw[field]
    if (typeof text !== 'string') continue
    const trimmed = text.trim().slice(0, CORRECTION_MAX)
    // An emptied competitor list is a real correction. Any other emptied field goes back to ours.
    if (trimmed || field === 'competitors') next[field] = trimmed
    else delete next[field]
  }
  return next
}

async function save(id: string, values: Record<string, unknown>, state: string[]) {
  const { data, error } = await admin.from('gtm_strategies').update(values).eq('id', id).in('state', state).select('id')
  if (error) throw new Error(`save: ${error.code}`)
  if (!data.length) throw new Refusal('bad_state')
}

// ── Actions ───────────────────────────────────────────────────────────────────────────────────────

const signedIn = (req: Request) =>
  requireUser(req, admin).catch(() => {
    throw new Refusal('signed_out')
  })

/** The private link holds a token. Its owner can also open it by its id, while logged in. */
async function tokenHashOf(req: Request, token: unknown): Promise<string> {
  if (typeof token !== 'string') throw new Refusal('not_available')
  if (TOKEN.test(token)) return await sha256Hex(token)
  if (!ID.test(token)) throw new Refusal('not_available')
  const user = await signedIn(req)
  const { data, error } = await admin.from('gtm_strategies').select('token_hash').eq('id', token).eq('user_id', user.id).maybeSingle()
  if (error) throw new Error(`owner: ${error.code}`)
  if (!data) throw new Refusal('not_available')
  return data.token_hash
}

/** The member's own strategies, newest first. `token` is the one started in this browser: one from
 * before strategies belonged to accounts is added to theirs. */
async function mine(req: Request, token: unknown): Promise<StrategySummary[]> {
  const user = await signedIn(req)
  if (typeof token === 'string' && TOKEN.test(token)) {
    const { error } = await admin.from('gtm_strategies').update({ user_id: user.id }).eq('token_hash', await sha256Hex(token)).is('user_id', null)
    if (error) throw new Error(`adopt: ${error.code}`)
  }
  const { data, error } = await admin.from('gtm_strategies')
    .select('id, website, state, created_at, goal:answers->>goal, company:result->understood->company_name->>text, corrected:corrections->>company_name')
    .eq('user_id', user.id).gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(50)
  if (error) throw new Error(`mine: ${error.code}`)
  // deno-lint-ignore no-explicit-any
  return data.map(({ corrected, company, goal, ...row }: any) => ({ ...row, company: corrected || company || null, goal: goal ?? '' }))
}

async function view(tokenHash: string): Promise<StrategyView> {
  const [row, { data }] = await Promise.all([load(tokenHash), admin.from('gtm_settings').select('chat_limit').maybeSingle()])
  return toView(row, data?.chat_limit ?? 0)
}

// deno-lint-ignore no-explicit-any
async function chat(row: any, body: Body): Promise<string> {
  const key = ownerKey()
  if (!key) throw new Refusal('not_configured')
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, CHAT_MAX) : ''
  if (!message) throw new Refusal('bad_request')
  await rpcOk('gtm_chat_begin', { p_id: row.id })
  let usage: unknown = null
  const end = (failed: boolean, result: unknown = null, text: string | null = null) =>
    rpc<boolean>('gtm_chat_end', { p_id: row.id, p_failed: failed, p_result: result, p_text: text, p_usage: usage })
  const startedAt = Date.now()
  try {
    // Read again: another message may have changed it since.
    const { data: current, error } = await admin.from('gtm_strategies').select('result').eq('id', row.id).single()
    if (error) throw new Error(`chat: ${error.code}`)
    const brief: Brief = { website: row.website, answers: row.answers ?? NO_ANSWERS, description: row.description, corrections: row.corrections }
    const sources: Sources = { website: row.website, pages: [], visitorText: '', corrections: {} }
    const answer = await chatJSON<unknown>(key, CHAT_SYSTEM, chatPrompt(current.result, brief, parseTurns(body.turns), message), {
      signal: AbortSignal.timeout(CHAT_TIMEOUT_MS), maxOutputTokens: MAX_OUTPUT_TOKENS, reasoningEffort: 'low', onUsage: (u) => (usage = u),
    })
    const { reply, result } = applyChat(answer, current.result, brief, sources, message)
    const found = [researchFindings(row.research), findings(row.search_report)].filter(Boolean).join('\n')
    const saved = await end(false, result, result && strategyText(result, brief, found))
    console.log(JSON.stringify({ strategy: row.id, stage: 'chat', code: 'ok', changed: !!result, ms: Date.now() - startedAt, saved }))
    return saved ? reply : 'Your plan is being updated, so I could not change it. Try again when it is ready.'
  } catch {
    await end(true).catch(() => undefined) // the message is free again after a minute at the latest
    console.log(JSON.stringify({ strategy: row.id, stage: 'chat', code: 'failed', ms: Date.now() - startedAt }))
    throw new Refusal('chat_failed')
  }
}

async function handle(req: Request, body: Body): Promise<Response> {
  if (body.action === 'mine') return jsonResponse(await mine(req, body.token))
  const token = body.token
  const tokenHash = await tokenHashOf(req, token)

  if (body.action === 'start') {
    if (!TOKEN.test(token as string)) throw new Refusal('bad_request')
    const secret = Deno.env.get('GTM_HASH_SECRET')
    if (!ownerKey() || !secret) throw new Refusal('not_configured')
    if (body.company_fax) throw new Refusal('bad_request') // hidden trap field, only bots fill it in
    const { url, key } = website(body.website)
    // The owner pays for every strategy, so starting one needs an account.
    const user = await signedIn(req)
    const answer = await rpc<string>('gtm_start', {
      p_token_hash: tokenHash, p_website: url, p_site_key: key, p_visitor_hash: await hmacHex(secret, `visitor:${clientAddress(req)}`),
    })
    if (answer === 'visitor_cap') throw new Refusal(answer, await visitorCapText())
    if (answer !== 'ok' && answer !== 'exists') throw new Refusal(answer as Code)
    const { error } = await admin.from('gtm_strategies').update({ user_id: user.id }).eq('token_hash', tokenHash).is('user_id', null)
    if (error) throw new Error(`start: ${error.code}`)
    await advance(tokenHash)
    return jsonResponse({ ok: true })
  }

  if (body.action === 'get') {
    await advance(tokenHash)
    return jsonResponse(await view(tokenHash))
  }

  const row = await load(tokenHash)
  switch (body.action) {
    case 'answer': {
      if (!ownerKey()) throw new Refusal('not_configured')
      if (Date.now() - new Date(row.created_at).getTime() < MIN_ANSWER_DELAY_MS) throw new Refusal('too_fast')
      const description = typeof body.description === 'string' ? body.description.trim().slice(0, DESCRIPTION_MAX) : ''
      if (description && description.length < MIN_DESCRIPTION) throw new Refusal('describe')
      await save(row.id, { answers: parseAnswers(body.answers), description: description || null }, ['questions'])
      await rpcOk('gtm_begin_run', { p_id: row.id, p_kind: 'first' })
      break
    }
    case 'approve': {
      if (!ownerKey()) throw new Refusal('not_configured')
      const understand = row.pending.understand as UnderstandPart | undefined
      if (row.state !== 'review' || !understand) throw new Refusal('bad_state')
      const corrections = parseCorrections(body.corrections, row.corrections)
      await save(row.id, {
        corrections,
        answers: { ...NO_ANSWERS, ...row.answers, ...(typeof body.goal === 'string' ? { goal: goalText(body.goal) } : {}) },
        pending: { ...row.pending, understand: applyCorrections(understand, corrections) },
        reviewed: true,
        state: 'writing',
      }, ['review'])
      break
    }
    case 'recrawl': {
      const { url, key } = website(body.website ?? row.website)
      await rpcOk('gtm_recrawl', { p_id: row.id, p_website: url, p_site_key: key })
      break
    }
    case 'correct':
      if (!row.result) throw new Refusal('bad_state')
      await save(row.id, { corrections: parseCorrections(body.corrections, row.corrections) }, ['ready', 'failed'])
      if (body.update === true) {
        if (!ownerKey()) throw new Refusal('not_configured')
        await rpcOk('gtm_begin_run', { p_id: row.id, p_kind: 'update' })
      }
      break
    case 'chat': {
      const reply = await chat(row, body)
      return jsonResponse({ reply, view: await view(tokenHash) })
    }
    case 'undo': {
      if (!row.undo_result) throw new Refusal('bad_state')
      const brief: Brief = { website: row.website, answers: row.answers ?? NO_ANSWERS, description: row.description, corrections: row.corrections }
      const found = [researchFindings(row.research), findings(row.search_report)].filter(Boolean).join('\n')
      await save(row.id, { result: row.undo_result, result_text: strategyText(row.undo_result, brief, found), undo_result: null }, ['ready'])
      break
    }
    case 'retry':
      if (!ownerKey()) throw new Refusal('not_configured')
      await rpcOk('gtm_begin_run', { p_id: row.id, p_kind: 'retry' })
      break
    case 'share': {
      const email = typeof body.email === 'string' ? body.email.trim() : ''
      if (email.length > 254 || !EMAIL.test(email)) throw new Refusal('invalid_email')
      if (body.consent !== SHARE_CONSENT.version) throw new Refusal('bad_request')
      if (!(await rpc<boolean>('gtm_share', { p_id: row.id, p_email: email, p_consent: SHARE_CONSENT.text }))) throw new Refusal('bad_state')
      break
    }
    case 'stop_sharing': {
      const { error } = await admin.from('gtm_leads').delete().eq('strategy_id', row.id)
      if (error) throw new Error(`stop_sharing: ${error.code}`)
      break
    }
    case 'delete': {
      const { error } = await admin.from('gtm_strategies').delete().eq('id', row.id)
      if (error) throw new Error(`delete: ${error.code}`)
      return jsonResponse({ ok: true })
    }
    default:
      throw new Refusal('bad_request')
  }
  await advance(tokenHash)
  return jsonResponse(await view(tokenHash))
}

/** Reads the body without ever holding much more than the limit (a character is at most 4 bytes). */
async function readBody(req: Request): Promise<string> {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for await (const chunk of req.body ?? []) {
    size += chunk.length
    if (size > MAX_BODY_CHARS * 4) throw new Refusal('bad_request')
    chunks.push(chunk)
  }
  return await new Blob(chunks).text()
}

const server = Deno.serve({ port: PORT, hostname: HOST }, async (req) => {
  const { pathname } = new URL(req.url)
  if (req.method === 'GET' && pathname === '/health') return new Response('ok')
  if (pathname !== '/strategy') return new Response('Not found', { status: 404 })
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  try {
    if (req.method !== 'POST') throw new Refusal('bad_request')
    const text = await readBody(req)
    if (text.length > MAX_BODY_CHARS) throw new Refusal('bad_request')
    let body: Body
    try {
      body = JSON.parse(text)
    } catch {
      throw new Refusal('bad_request')
    }
    if (!body || typeof body !== 'object') throw new Refusal('bad_request')
    return await handle(req, body)
  } catch (err) {
    if (err instanceof Refusal) return errorBody(err.code, err.text)
    // Our own messages only: they hold a function name and a database error code.
    console.error(JSON.stringify({ code: 'server', error: err instanceof Error ? err.message.slice(0, 120) : 'unknown' }))
    return errorBody('server')
  }
})

// Stop taking requests, then let running stages finish: each one is a paid AI call. The page keeps
// polling meanwhile and picks up where it was. Anything cut off anyway shows "Try again" once its lease ends.
let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  await server.shutdown()
  await Promise.allSettled(running)
  Deno.exit(0)
}
Deno.addSignalListener('SIGTERM', () => void shutdown())
Deno.addSignalListener('SIGINT', () => void shutdown())
