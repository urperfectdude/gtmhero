// Finds figures stated as facts in AI text and blanks the ones that neither the site nor the visitor
// gave. It looks at how a number is used, not at a list of customer types, because every business calls
// its customers something else ("used by 10,000 groomers").
//
// claim: prose and drafts. Every unknown number goes, unless its context shows it is a plan number.
// plan:  tasks, steps and how a segment is described. Numbers stay, unless they are stated as facts.
// target: goals and starting guesses. Only "used by 10,000 ..." style claims go.
export type FigureMode = 'claim' | 'plan' | 'target'

const BLANK = '[your number]'
const NUM = String.raw`\d+(?:[.,]\d+)*`
const SCALED = String.raw`(?:\s?(?:k|m|bn|hundred|thousand|million|billion)\b)?`
const WORDS = 'one two three four five six seven eight nine ten eleven twelve'.split(' ')
const WORD = `(?:${WORDS.join('|')}|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty)`
const TIME = String.raw`(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|quarters?|years?|am|pm)\b`

const PERCENT = new RegExp(String.raw`${NUM}\s?(?:%|percent\b|per cent\b)`, 'gi')
const MONEY = new RegExp(
  String.raw`(?:[$€£₹]|\b(?:usd|eur|gbp|inr)\s?)\s?${NUM}${SCALED}|\b${NUM}${SCALED}\s?(?:dollars|euros|pounds|rupees)\b`, 'gi')
const MULTIPLE = /\b\d+(?:\.\d+)?\s?x\b|\b\d+(?:\.\d+)?\s?times (?:more|faster|better|higher|cheaper|as)\b/gi
// "9 out of 10", "one in three", "4.8/5", "two thirds of". Not "2 in 1", "24/7", "5 in 3 days".
const RATIO = new RegExp(
  String.raw`\b(?:${NUM}|${WORD}) (?:out of|in|of)(?: every)? (?!(?:1|one)\b)(?:\d{1,3}|${WORD})\b(?![.,]?\d)(?!\s${TIME})` +
    String.raw`|\b(?!24\/7\b|80\/20\b|50\/50\b)\d+(?:\.\d+)?\s?\/\s?\d+\b(?!\/)|\b(?:one|two|three)[ -](?:third|quarter)s?(?= of\b)`, 'gi')
const WORD_COUNT = new RegExp(String.raw`\b${WORD}(?:[ -]${WORD})? (?:hundred|thousand|million|billion)\b`, 'gi')
const ONE = String.raw`\d+(?:,\d{3})*(?:\.\d+)?(?:(?:k|m|bn)\b|\s(?:hundred|thousand|million|billion)\b)?\+?`
const COUNT = new RegExp(
  String.raw`(?<![\p{L}\p{N}.,:/#$€£₹'-])(${ONE})(?:\s?(?:to|-|and)\s?(${ONE}))?(?![\p{L}\p{N}%:/]|[.,]\d)`, 'giu')

// ── What a number means ───────────────────────────────────────────────────────────────────────────

const SCALES: Record<string, number> = { hundred: 100, k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9, billion: 1e9 }
function valueOf(text: string): number {
  const digits = Number(/\d+(?:[.,]\d+)*/.exec(text)?.[0].replace(/,/g, ''))
  const scale = /(?:\d|\s)(k|m|bn|hundred|thousand|million|billion)\b/i.exec(text)?.[1]?.toLowerCase()
  return digits * (scale ? SCALES[scale] : 1)
}
const spelled = (text: string) => text.toLowerCase().replace(new RegExp(`\\b(?:${WORDS.join('|')})\\b`, 'g'), (w) => String(WORDS.indexOf(w) + 1))

/** The unit is part of the key: "$1,200" on the site does not support "1,200 users". */
const KEYS: [RegExp, (match: string) => string][] = [
  [RATIO, (m) => `ratio ${spelled(m).match(/\d+(?:\.\d+)?|third|quarter/g)?.join('/')}`],
  [PERCENT, (m) => `% ${valueOf(m)}`],
  [MONEY, (m) => `$ ${valueOf(m)}`],
  [MULTIPLE, (m) => `x ${valueOf(m)}`],
  [WORD_COUNT, (m) => `word ${m.toLowerCase()}`],
]

export function knownFigures(text: string): Set<string> {
  const known = new Set<string>()
  for (const [pattern, key] of KEYS) for (const m of text.match(pattern) ?? []) known.add(key(m))
  for (const [, low, high] of text.matchAll(COUNT)) for (const n of [low, high]) if (n) known.add(`n ${valueOf(n)}`)
  return known
}

// ── How a number is used ──────────────────────────────────────────────────────────────────────────

const SMALL = 100 // plan numbers one founder can handle by hand
/** "used by over 10,000 ...", "helped 40 ...": stated as something that already happened. */
const CLAIMED = /\b(?:used|trusted|loved|chosen|rated|backed|followed|recommended|reviewed|helped|helps|served|serves|serving|sold|joined)\s+(?:(?:by|to|at)\s+)?(?:(?:over|more than|nearly|almost|about|around|some|already)\s+)*$/i
/** "10,000 groomers trust it". Not "5 groomers who use paper". */
const CLAIMS_AFTER = /^\s(?:(?!who\b|that\b|to\b|you\b|and\b)\p{L}+\s){1,3}(?:use|uses|trust|love|agree|say|said|quit|switched|chose|rely|joined|recommend)\b/iu
const CONDITION = /\b(?:if|once|when|until|after|before|aim for|aiming for|target|goal)\b/i
const LABEL = /\b(?:days?|weeks?|months?|quarters?|phases?|steps?|parts?|stages?|tips?|rules?|questions?|sections?|version|number|first|next|top|another|usd|eur|gbp|inr)\s+$/i
const LIMIT = /\b(?:under|below|up to|fewer than|less than|teams? of)\s+$/i
/** An instruction: "Message 10 groomers", "to ask your 5 best clients". Not "we get 50 bookings". */
const TASK = /(?:^|[.!?:;,(]\s*|\n|\b(?:to|and|then|or|you|please|should|can|could|will)\s+)(?:message|dm|ask|call|email|list|write|send|find|contact|talk to|speak to|speak with|interview|visit|pick|choose|post|publish|share|show|invite|offer|meet|book|get|win|reach|sign up|follow|follow up with|start with|try|test|watch|note|collect|run|have|join|help|comment on|reply to|prepare|make|add|record|review|read|select|identify)(?:\s+[\p{L}']+){0,3}\s+$/iu
/** Work going on now, as in a draft: "I am talking to 10 groomers this week". */
const ASKING = /\b(?:talking to|speaking (?:to|with)|asking|interviewing|looking for|inviting)\s+$/i
const DURATION = new RegExp(String.raw`^[\s-]?(?:(?:more|full|short|business|working)\s)?${TIME}`, 'i')
const EXPERIENCE = /^[\s-]?years?\b(?:'?\s(?:of|in|experience)\b)/i
const TEXT_SIZE = /^[\s-](?:words?|characters?|letters?)\b/i
const LIST_SIZE = /^\s(?:\p{L}+\s){0,2}?(?:messages?|dms?|posts?|emails?|calls?|chats?|conversations?|interviews?|questions?|steps?|ways?|parts?|points?|lines?|sentences?|paragraphs?|reasons?|topics?|ideas?|channels?|options?|examples?|drafts?|versions?|tasks?|tips?|slides?|items?|things?|times (?:a|per))\b/iu
const COMPOUND = /^-(?!strong|star|person|people|employee|customer|client|member|user)\p{L}/iu // "3-step"
const UNIT_KEPT = /^\s?(?:dollars|euros|pounds|rupees|percent|per cent|times)\b/i // judged above already

function isPlanNumber(value: number, range: boolean, raw: string, before: string, after: string): boolean {
  if (UNIT_KEPT.test(after) || TEXT_SIZE.test(after)) return true
  if (/^\s*$/.test(before) && /^[.)]\s/.test(after)) return true // "1. Write"
  if (/^\sin 1\b/.test(after) || (raw === '1' && /\sin\s$/.test(before))) return true // "2 in 1"
  if (/^(?:19|20)\d\d$/.test(raw)) return !/\b(?:since|founded|established|started)\b[^.]*$/i.test(before)
  if (EXPERIENCE.test(after) || /\b(?:business|experience)\s(?:for\s)?(?:over\s|more than\s)?$/i.test(before)) return false
  if (DURATION.test(after)) return value <= 365
  if (value > SMALL) return false
  return value <= 3 || range || ASKING.test(before) || LABEL.test(before) || LIMIT.test(before) || TASK.test(before) || CONDITION.test(before) ||
    LIST_SIZE.test(after) || COMPOUND.test(after)
}

function isStatedAsFact(mode: FigureMode, value: number, range: boolean, raw: string, before: string, after: string): boolean {
  if (CLAIMED.test(before)) return !(mode === 'target' && value <= SMALL) && !(DURATION.test(after) && value <= 365)
  if (mode === 'target') return false
  if (mode === 'claim') return !isPlanNumber(value, range, raw, before, after)
  if (TASK.test(before) || CONDITION.test(before)) return value > 1000 && !isPlanNumber(value, range, raw, before, after)
  return CLAIMS_AFTER.test(after) || (value > 1000 && !isPlanNumber(value, range, raw, before, after))
}

/** Unknown figures stated as facts become "[your number]". */
export function removeFigures(text: string, known: Set<string>, mode: FigureMode): string {
  // The sentence so far, so a condition or a verb only counts for its own sentence.
  const lead = (at: number, whole: string) => whole.slice(0, at).split(/[.!?;]\s+|\n/).pop()!
  if (mode !== 'target') {
    for (const [pattern, key] of KEYS) {
      if (pattern === WORD_COUNT && mode === 'plan') continue
      text = text.replace(pattern, (match, ...rest) => {
        const [at, whole] = rest.slice(-2) as [number, string]
        if (known.has(key(match))) return match
        // "If 3 out of 10 reply, carry on" is a plan.
        if (pattern === RATIO && CONDITION.test(lead(at, whole))) return match
        return pattern === PERCENT ? `${BLANK}%` : BLANK
      })
    }
  }
  return text.replace(COUNT, (match, low: string, high: string | undefined, at: number, whole: string) => {
    const values = [low, high].filter((n) => n !== undefined).map(valueOf)
    if (values.every((v) => known.has(`n ${v}`))) return match
    const fact = isStatedAsFact(mode, Math.max(...values), !!high, match, lead(at, whole), whole.slice(at + match.length))
    return fact ? BLANK : match
  })
}
