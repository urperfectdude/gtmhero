// Checks every AI answer before a visitor can see it. Plain code, no AI: site facts must be backed by a
// real quote, and invented figures, unknown competitors and links are taken out. Anything essential that
// is missing throws, so the page offers "Try again" instead of a half-finished strategy.
import {
  type Corrections,
  type Fact,
  type StrategyAnswers,
  type StrategyResult,
  UNDERSTOOD_FIELDS,
  WEEKLY_HOURS,
} from './shape.ts'
import type { Page } from './prompts.ts'
import { type FigureMode, knownFigures, removeFigures } from './figures.ts'

export class RefusedError extends Error {}

export interface UnderstandPart {
  understood: StrategyResult['understood']
  /** Checked details that keep the later stages specific. Never shown. */
  specifics: Fact[]
}
export type FocusPart = Pick<
  StrategyResult,
  'segment' | 'positioning' | 'channels' | 'not_now' | 'pricing_test' | 'content_pillars'
> & {
  /** Asked with web search for the AI search report. Missing in runs started before it existed. */
  buyer_questions?: string[]
  /** Jobs to compare tools for. */
  tool_jobs?: { job: string; question: string }[]
}
export type PlanPart = Pick<StrategyResult, 'phases' | 'metrics' | 'change_course_when'>
export type WeekPart = Pick<StrategyResult, 'week' | 'how_to' | 'drafts'>

export interface Sources {
  website: string
  pages: Page[]
  /** Everything the visitor typed. */
  visitorText: string
  corrections: Corrections
}

type Raw = Record<string, unknown>
export const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {})
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
export const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

/** Letters and digits only, because stripDashes and typography change punctuation. */
export const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '')

const numbers = (text: string): string[] =>
  (text.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, '').replace(/\.0+$/, ''))

// ── Cleaning one piece of text ────────────────────────────────────────────────────────────────────

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const URL_LIKE = /\b(?:https?:\/\/|www\.)[^\s)\]"'<>]+/gi
// Any address with a path, whatever its ending: t.me/x, evil.example/login. Not node.js/react.
const WITH_PATH = /\b(?:[a-z0-9-]+\.)+(?!(?:js|ts|py|md)\/)[a-z]{2,}\/(?:[^\s)\]"'<>]*[^\s)\]"'<>.,;:!?])?/gi
const HIDDEN_DOT = /\s?(?:\[\s?(?:\.|dot)\s?\]|\(\s?(?:\.|dot)\s?\))\s?/gi
const PHONE = /(?<![\p{L}\p{N}.,$€£₹])(?:\+\s?)?\(?\d(?:[\s().-]{0,2}\d){8,14}(?![\p{L}\p{N}%])/gu
const DOMAIN = /\b((?:[a-z0-9-]+\.)+)(?:com|net|org|io|co|ai|app|dev|xyz|info|biz|shop|site|online|store|link|gg|ly|tech|club|top|ru|cn|co\.uk|co\.in)\b(?:\/[^\s)\]"'<>]*)?/gi

export const hostOf = (website: string) => {
  try {
    return new URL(website).hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return ''
  }
}

function removeLinks(text: string, website: string, draft: boolean, digits: string): string {
  const own = hostOf(website)
  const isOwn = (value: string) => {
    const host = hostOf(/^https?:/i.test(value) ? value : `https://${value}`)
    return !!own && (host === own || host.endsWith(`.${own}`))
  }
  return text
    .replace(HIDDEN_DOT, '.')
    .replace(EMAIL, draft ? '[your email]' : '')
    .replace(URL_LIKE, (m) => (isOwn(m) ? own : draft ? '[your link]' : ''))
    .replace(WITH_PATH, (m) => (isOwn(m) ? own : draft ? '[your link]' : ''))
    .replace(PHONE, (m) => (digits.includes(m.replace(/\D/g, '')) ? m : draft ? '[your phone number]' : ''))
    // A bare domain is often a company's name, so keep the name and drop the address part.
    .replace(DOMAIN, (m, name: string) => (isOwn(m) ? own : name.replace(/\.$/, '')))
}

interface Clean {
  (value: unknown, options?: { figures?: FigureMode; draft?: boolean; max?: number }): string
}

export function cleaner(sources: Sources): Clean {
  const said = [...sources.pages.map((p) => p.text), sources.visitorText].join('\n')
  const known = knownFigures(said)
  const phones = (said.match(PHONE) ?? []).map((p) => p.replace(/\D/g, '')).join(' ')
  return (value, { figures = 'claim', draft = false, max = 700 } = {}) => {
    let text = removeLinks(str(value).replace(/\*\*|__/g, ''), sources.website, draft, phones)
    text = removeFigures(text, known, figures)
    text = draft ? text.replace(/[ \t]+/g, ' ') : text.replace(/\s+/g, ' ')
    return text.replace(/\(\s*\)/g, '').replace(/ +([.,;:!?])/g, '$1').trim().slice(0, max)
  }
}

function need<T>(value: T, ok: boolean, what: string): T {
  if (!ok) throw new Error(`Incomplete answer: ${what}`)
  return value
}
function refuse(raw: unknown): Raw {
  if (obj(raw).refused === true) throw new RefusedError('refused')
  return obj(raw)
}

// ── Stage 1: what the business is ─────────────────────────────────────────────────────────────────

const MIN_QUOTE = 12

function checkFact(raw: unknown, sources: Sources, clean: Clean): Fact {
  const r = typeof raw === 'string' ? { text: raw } : obj(raw)
  const text = clean(r.text, { figures: 'target' })
  const assumption: Fact = { text: clean(r.text), source: 'assumption' }
  if (!text) return { text: '', source: 'assumption' }

  const quote = str(r.quote).replace(/\s+/g, ' ').trim().slice(0, 300)
  const needle = normalize(quote)
  if (needle.length < MIN_QUOTE) return assumption
  const quoted = new Set(numbers(quote))
  if (numbers(text).some((n) => !quoted.has(n))) return assumption // says more than its quote

  if (r.source === 'you') return normalize(sources.visitorText).includes(needle) ? { text, source: 'you' } : assumption
  if (r.source !== 'site') return assumption
  const cited = sources.pages[Number(r.page) - 1]
  const page = [cited, ...sources.pages].find((p) => p && normalize(p.text).includes(needle))
  return page ? { text, source: 'site', page_url: page.url, quote } : assumption
}

const competitorList = (text: string): Fact[] =>
  text.split(/[,\n]/).map((c) => c.trim()).filter(Boolean).slice(0, 8).map((text) => ({ text, source: 'you' }))

/** What the visitor changed in the review. Needs no new AI call. */
export function applyCorrections(part: UnderstandPart, corrections: Corrections): UnderstandPart {
  const understood = { ...part.understood }
  for (const field of UNDERSTOOD_FIELDS) {
    const text = corrections[field]
    if (text) understood[field] = { text, source: 'you' }
  }
  if (corrections.competitors !== undefined) understood.competitors = competitorList(corrections.competitors)
  return { ...part, understood }
}

export function checkUnderstand(answer: unknown, sources: Sources): UnderstandPart {
  const raw = refuse(answer)
  const clean = cleaner(sources)
  const understood = {} as StrategyResult['understood']
  for (const field of UNDERSTOOD_FIELDS) {
    const correction = sources.corrections[field]
    understood[field] = correction ? { text: correction, source: 'you' } : checkFact(raw[field], sources, clean)
  }
  if (!understood.company_name.text) understood.company_name = { text: hostOf(sources.website), source: 'assumption' }

  if (sources.corrections.competitors !== undefined) {
    understood.competitors = competitorList(sources.corrections.competitors)
  } else {
    // Only names that really appear on the site or in the visitor's words.
    understood.competitors = arr(raw.competitors).flatMap((c): Fact[] => {
      const text = clean(typeof c === 'string' ? c : obj(c).text, { figures: 'target', max: 80 })
      const name = normalize(text)
      if (name.length < 3) return []
      if (normalize(sources.visitorText).includes(name)) return [{ text, source: 'you' }]
      const page = sources.pages.find((p) => normalize(p.text).includes(name))
      return page ? [{ text, source: 'site', page_url: page.url }] : []
    }).slice(0, 8)
  }

  for (const field of ['business_description', 'offerings', 'audience'] as const) {
    need(true, !!understood[field].text, field)
  }
  const specifics = arr(raw.specifics).map((s) => checkFact(s, sources, clean)).filter((s) => s.source !== 'assumption').slice(0, 8)
  return { understood, specifics }
}

// ── Stage 2: the choices ──────────────────────────────────────────────────────────────────────────

/** grow: from the chat, where the founder may add to what we would write ourselves. */
export function checkFocus(answer: unknown, sources: Sources, companyName = '', grow = false): FocusPart {
  const raw = refuse(answer)
  const clean = cleaner(sources)
  const segment = obj(raw.segment)
  const positioning = obj(raw.positioning)

  const where = arr(segment.where).map((w) => ({
    place: clean(typeof w === 'string' ? w : obj(w).place),
    check: obj(w).check !== false, // when in doubt, ask the visitor to check
  })).filter((w) => w.place).slice(0, 5)
  const messages = arr(positioning.messages).map((m) => ({
    message: clean(obj(m).message),
    why_care: clean(obj(m).why_care),
  })).filter((m) => m.message && m.why_care).slice(0, grow ? 8 : 3)
  const channels = arr(raw.channels).map((c) => ({
    name: clean(obj(c).name, { max: 120 }),
    is_social: obj(c).is_social === true,
    why: clean(obj(c).why),
  })).filter((c) => c.name && c.why).slice(0, grow ? 5 : 2)
  const not_now = arr(raw.not_now).map((n) => ({
    option: clean(obj(n).option, { max: 160 }),
    is_social: obj(n).is_social === true,
    why: clean(obj(n).why),
    revisit_when: clean(obj(n).revisit_when, { figures: 'target' }),
  })).filter((n) => n.option && n.why && n.revisit_when).slice(0, 8)

  const out: FocusPart = {
    segment: { name: clean(segment.name, { figures: 'plan', max: 200 }), why_first: clean(segment.why_first), where },
    positioning: { statement: clean(positioning.statement), messages },
    channels,
    not_now,
    pricing_test: clean(raw.pricing_test) || null,
    // Never with the company's own name: that would answer itself.
    buyer_questions: [...new Set(arr(raw.buyer_questions).map((q) => clean(q, { max: 200 })))].filter((q) =>
      q.length > 15 && !q.includes('[') &&
      ![companyName, hostOf(sources.website).split('.')[0]].some((n) => normalize(n).length > 3 && normalize(q).includes(normalize(n)))
    ).slice(0, 5),
    tool_jobs: arr(raw.tool_jobs).map((t) => ({ job: clean(obj(t).job, { max: 80 }), question: clean(obj(t).question, { max: 250 }) }))
      .filter((t) => t.job && t.question.length > 15).slice(0, 4),
    content_pillars: arr(raw.content_pillars).map((p) => clean(p, { max: 80 })).filter(Boolean).slice(0, 5),
  }
  need(out, !!out.segment.name && !!out.segment.why_first && where.length > 0, 'segment')
  need(out, !!out.positioning.statement && (grow ? messages.length > 0 : messages.length === 3), 'positioning')
  need(out, channels.length > 0, 'channels')
  need(out, grow || not_now.length >= 3, 'not now')
  return out
}

// ── Stage 3: 90 days ──────────────────────────────────────────────────────────────────────────────

export function checkPlan(answer: unknown, sources: Sources): PlanPart {
  const raw = refuse(answer)
  const clean = cleaner(sources)
  const phases = (['1-30', '31-60', '61-90'] as const).map((days, i) => {
    const p = obj(arr(raw.phases)[i])
    return {
      days,
      goal: clean(p.goal, { figures: 'target' }),
      actions: arr(p.actions).map((a) => ({
        // "Ask 5 customers" is a task, not a claim, so people counts are allowed here.
        text: clean(typeof a === 'string' ? a : obj(a).text, { figures: 'plan' }),
        owner: clean(obj(a).owner, { max: 60 }) || 'You',
      })).filter((a) => a.text).slice(0, 8),
      move_on_when: clean(p.move_on_when, { figures: 'target' }),
    }
  })
  const metrics = arr(raw.metrics).map((m) => ({
    name: clean(obj(m).name, { figures: 'target', max: 120 }),
    how_to_count: clean(obj(m).how_to_count, { figures: 'target' }),
    starting_guess: clean(obj(m).starting_guess, { figures: 'target', max: 200 }),
  })).filter((m) => m.name && m.how_to_count && m.starting_guess).slice(0, 5)
  const change_course_when = clean(raw.change_course_when, { figures: 'target' })
  need(phases, phases.every((p) => p.goal && p.actions.length && p.move_on_when), 'phases')
  need(metrics, metrics.length >= 3, 'metrics')
  need(change_course_when, !!change_course_when, 'change course')
  return { phases, metrics, change_course_when }
}

// ── Stage 4: the first week ───────────────────────────────────────────────────────────────────────

const ASSUMED_HOURS = '5'

export function weekMinutes(answers: StrategyAnswers): { minutes: number; assumed: boolean } {
  const known = WEEKLY_HOURS.some((h) => h.id === answers.hours)
  return { minutes: Number(known ? answers.hours : ASSUMED_HOURS) * 60, assumed: !known }
}

export function checkWeek(answer: unknown, sources: Sources, answers: StrategyAnswers, grow = false): WeekPart {
  const raw = refuse(answer)
  const clean = cleaner(sources)
  const { minutes, assumed } = weekMinutes(answers)

  let tasks = arr(raw.tasks).map((t) => ({
    task: clean(obj(t).task, { figures: 'plan' }),
    minutes: Math.max(5, Math.round(Number(obj(t).minutes)) || 0),
    done_when: clean(obj(t).done_when, { figures: 'target' }),
    draft: Number(obj(t).draft),
  })).filter((t) => t.task && t.done_when).slice(0, grow ? 12 : 7)
  need(tasks, tasks.length >= (grow ? 1 : 3), 'first week')
  const total = () => tasks.reduce((sum, t) => sum + t.minutes, 0)
  while (!grow && total() > minutes && tasks.length > 3) tasks.pop()
  if (!grow && total() > minutes) {
    // Three tasks that still do not fit: shrink them in proportion, so the week never exceeds the time given.
    const ratio = minutes / total()
    tasks = tasks.map((t) => ({ ...t, minutes: Math.max(5, Math.floor((t.minutes * ratio) / 5) * 5) }))
  }

  const how_to = arr(raw.how_to).map((h) => ({
    channel: clean(obj(h).channel, { max: 120 }),
    steps: arr(obj(h).steps).map((s) => clean(s, { figures: 'plan' })).filter(Boolean).slice(0, 8),
    checklist: arr(obj(h).checklist).map((s) => clean(s, { figures: 'plan' })).filter(Boolean).slice(0, 6),
  })).filter((h) => h.channel && h.steps.length).slice(0, grow ? 5 : 2)
  const drafts = arr(raw.drafts).map((d, i) => ({
    number: i + 1,
    channel: clean(obj(d).channel, { max: 120 }),
    title: clean(obj(d).title, { max: 160 }),
    body: clean(obj(d).body, { draft: true, max: 2500 }),
  })).filter((d) => d.title && d.body).slice(0, grow ? 10 : 3)
  need(how_to, how_to.length > 0, 'how to')
  need(drafts, grow || drafts.length >= 2, 'drafts')
  // The model counts from 1 in its own list. Some drafts may have been dropped since.
  const linked = tasks.map(({ draft, ...t }) => {
    const at = drafts.findIndex((d) => d.number === draft)
    return at < 0 ? t : { ...t, draft: at }
  })
  return {
    week: { minutes_available: minutes, hours_assumed: assumed, tasks: linked },
    how_to,
    drafts: drafts.map(({ number: _, ...d }) => d),
  }
}

export function assemble(facts: UnderstandPart, focus: FocusPart, plan: PlanPart, week: WeekPart): StrategyResult {
  const { buyer_questions: _, tool_jobs: __, ...choices } = focus
  return {
    understood: facts.understood,
    ...choices,
    ...plan,
    ...week,
    short_version: { focus_on: focus.segment.name, main_channel: focus.channels[0].name, do_first: week.week.tasks[0].task },
  }
}
