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
import { ownerKey } from './ownerKey.ts'
import { clientAddress, hmacHex, sha256Hex, siteKey } from './identity.ts'
import {
  assemble, checkFocus, checkPlan, checkUnderstand, checkWeek, type FocusPart, type PlanPart, RefusedError,
  type Sources, type UnderstandPart, weekMinutes,
} from './check.ts'
import {
  type Brief, FOCUS_SYSTEM, focusPrompt, type Page, PLAN_SYSTEM, planPrompt, strategyText, UNDERSTAND_SYSTEM,
  understandPrompt, WEEK_SYSTEM, weekPrompt,
} from './prompts.ts'
import {
  CORRECTION_MAX, type Corrections, CUSTOMER_COUNTS, DESCRIPTION_MAX, GOALS, MONTHLY_BUDGETS, SHARE_CONSENT, type Stage,
  type StrategyAnswers, type StrategyView, TRIED_MAX, UNDERSTOOD_FIELDS, WEEKLY_HOURS,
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
  'id, website, site_state, state, answers, description, corrections, pending, result, social_links, error_code, updates_used, retries_used, recrawls_used, lease_stage, lease_until, created_at, expires_at, gtm_leads(strategy_id)'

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
function toView(row: any): StrategyView {
  const next = (['understand', 'focus', 'plan', 'week'] as const).find((s) => !(s in row.pending)) ?? 'week'
  const leased = row.lease_until && new Date(row.lease_until) > new Date() ? (row.lease_stage as Stage) : null
  const waiting: Stage | null =
    row.state === 'writing' ? (row.site_state === 'pending' ? 'crawl' : next) : row.state === 'questions' && row.site_state === 'pending' ? 'crawl' : null
  return {
    website: row.website,
    site_state: row.site_state,
    state: row.state,
    stage: leased ?? waiting,
    answers: row.answers,
    description: row.description,
    corrections: row.corrections,
    result: row.result,
    social_links: row.social_links,
    error_code: row.error_code,
    updates_left: 2 - row.updates_used,
    retries_left: 3 - row.retries_used,
    recrawls_left: 2 - row.recrawls_used,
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
  pending: { understand?: UnderstandPart; focus?: FocusPart; plan?: PlanPart }
  pages: Page[] | null
  reasoning_effort: string | null
}
interface Usage {
  stage: Stage
  ms: number
  model?: string
  input_tokens?: number
  output_tokens?: number
}

const NO_ANSWERS: StrategyAnswers = { goal: null, customers: null, hours: null, budget: null, tried: '' }

/** Stages running now, so a restart can wait for them. */
const running = new Set<Promise<void>>()

/** Starts the next stage in the background, if one is due and nobody else holds it. */
async function advance(tokenHash: string) {
  const claim = await rpc<Claim | null>('gtm_claim', { p_token_hash: tokenHash })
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

/** One AI call, always with a hard deadline that ends before the stage's lease does. */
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
    visitorText: [brief.answers.tried, brief.description ?? '', ...Object.values(brief.corrections), answerLabels(brief.answers)].join('\n'),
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
  if (stage === 'understand') return checkUnderstand(await ask(UNDERSTAND_SYSTEM, understandPrompt(brief, sources.pages)), sources)
  if (!understand) throw new Error('missing stage')
  if (stage === 'focus') return checkFocus(await ask(FOCUS_SYSTEM, focusPrompt(brief, understand)), sources)
  if (!focus) throw new Error('missing stage')
  if (stage === 'plan') return checkPlan(await ask(PLAN_SYSTEM, planPrompt(brief, understand, focus)), sources)
  if (!plan) throw new Error('missing stage')
  const prompt = weekPrompt(brief, understand, focus, plan, weekMinutes(brief.answers).minutes)
  const week = checkWeek(await ask(WEEK_SYSTEM, prompt), sources, brief.answers)
  const result = assemble(understand, focus, plan, week)
  return { result, text: strategyText(result, brief) }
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
    goal: pick(GOALS, raw.goal),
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

async function handle(req: Request, body: Body): Promise<Response> {
  const token = body.token
  if (typeof token !== 'string' || !TOKEN.test(token)) throw new Refusal('not_available')
  const tokenHash = await sha256Hex(token)

  if (body.action === 'start') {
    const secret = Deno.env.get('GTM_HASH_SECRET')
    if (!ownerKey() || !secret) throw new Refusal('not_configured')
    if (body.company_fax) throw new Refusal('bad_request') // hidden trap field, only bots fill it in
    const { url, key } = website(body.website)
    // The owner pays for every strategy, so starting one needs an account.
    await requireUser(req, admin).catch(() => {
      throw new Refusal('signed_out')
    })
    const answer = await rpc<string>('gtm_start', {
      p_token_hash: tokenHash, p_website: url, p_site_key: key, p_visitor_hash: await hmacHex(secret, `visitor:${clientAddress(req)}`),
    })
    if (answer === 'visitor_cap') throw new Refusal(answer, await visitorCapText())
    if (answer !== 'ok' && answer !== 'exists') throw new Refusal(answer as Code)
    await advance(tokenHash)
    return jsonResponse({ ok: true })
  }

  if (body.action === 'get') {
    await advance(tokenHash)
    return jsonResponse(toView(await load(tokenHash)))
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
  return jsonResponse(toView(await load(tokenHash)))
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
