// Error classification for queued generation jobs (generation-job-queue). Codes mirror
// aiErrorResponse (no_openai_key / openai_error) so the frontend can branch the same way for a
// failed job as for a failed Edge Function call. Stored messages are short, human readable, never
// contain the raw OpenAI body, keys or stack traces, and use no em dashes.
import { NoOpenAIKeyError } from './keys.ts'

/** A failure that retrying cannot fix (missing wireframe, missing context, ...). */
export class PermanentJobError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'PermanentJobError'
    this.code = code
  }
}

export interface ClassifiedJobError {
  code: string
  /** Message to store while retries remain. */
  message: string
  /** Message to store when this is the final attempt (no "Retrying." promise). */
  finalMessage: string
  transient: boolean
}

const NO_KEY_MESSAGE = 'Add your OpenAI API key in Settings to generate content.'
const MAX_LEN = 300

/** Defensive scrub: no OpenAI key fragments and no dashes the house style forbids. */
export function scrubJobMessage(message: string): string {
  return message
    .replace(/sk-[A-Za-z0-9_\-*]+/g, 'sk-***')
    .replace(/\s*[—–]\s*/g, ', ')
    .slice(0, MAX_LEN)
}

function transient(code: string, message: string, finalMessage: string): ClassifiedJobError {
  return { code, message, finalMessage, transient: true }
}
function permanent(code: string, message: string): ClassifiedJobError {
  const m = scrubJobMessage(message)
  return { code, message: m, finalMessage: m, transient: false }
}

const TEMPORARY = transient(
  'temporary',
  'A temporary error interrupted generation. Retrying.',
  'A temporary error interrupted generation. Try again.',
)

const TRANSIENT_PG_CODES = /^(57P0[1-3]|08\d{3}|40001|40P01|53\d{3}|CONNECTION_(CLOSED|ENDED|DESTROYED)|CONNECT_TIMEOUT)$/
const TRANSIENT_TEXT =
  /fetch failed|error sending request|connection (reset|refused|closed)|ECONNRESET|ECONNREFUSED|ETIMEDOUT|timed out|timeout|network|socket hang up|Gateway|Service Unavailable/i

export function classifyJobError(err: unknown): ClassifiedJobError {
  if (err instanceof NoOpenAIKeyError) return permanent('no_openai_key', NO_KEY_MESSAGE)
  if (err instanceof PermanentJobError) return permanent(err.code, err.message)

  const message = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err
    ? String((err as { message: unknown }).message)
    : String(err)

  const openai = message.match(/^OpenAI (chat|image generation|model list) failed \((\d{3}|undefined)\): ?([\s\S]*)$/)
  if (openai) {
    const status = Number(openai[2])
    const body = openai[3] ?? ''
    if (status === 401 || status === 403) {
      return permanent('openai_error', 'Your OpenAI account rejected the key. Update it in Settings.')
    }
    if (status === 429) {
      if (/insufficient_quota|billing|exceeded your current quota/i.test(body)) {
        return permanent('openai_error', 'Your OpenAI account is out of credits or over its quota.')
      }
      return transient('openai_error', 'OpenAI rate limit reached. Retrying.', 'OpenAI rate limit reached. Try again later.')
    }
    if (status >= 500) {
      return transient(
        'openai_error',
        'OpenAI had a temporary problem. Retrying.',
        'OpenAI had a temporary problem. Try again later.',
      )
    }
    if (status === 400 && /moderation|content_policy|safety/i.test(body)) {
      return permanent(
        'openai_error',
        'OpenAI declined to generate this content. Adjust the wireframe and try again.',
      )
    }
    return permanent('openai_error', `Your OpenAI account returned an error: ${Number.isNaN(status) ? 'unknown' : status}.`)
  }
  if (/no image generation model available/.test(message)) {
    return permanent('openai_error', 'Your OpenAI account has no image generation model available.')
  }

  if (err instanceof TypeError || (err instanceof Error && err.name === 'AbortError')) return TEMPORARY
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : ''
  const status =
    typeof err === 'object' && err && ('status' in err || 'statusCode' in err)
      ? Number((err as { status?: unknown; statusCode?: unknown }).status ?? (err as { statusCode?: unknown }).statusCode)
      : NaN
  if (TRANSIENT_PG_CODES.test(code) || status >= 500 || TRANSIENT_TEXT.test(message)) return TEMPORARY

  return permanent('internal', 'Something went wrong while generating. Try again.')
}

/** Backoff before the next attempt: base, 2x base, ... plus up to a third of base as jitter
 * (default base 30 s: 30 s, 60 s, plus 0 to 10 s). */
export function backoffSeconds(attempts: number, baseSeconds = 30): number {
  return baseSeconds * 2 ** Math.max(0, attempts - 1) + Math.floor(Math.random() * (Math.floor(baseSeconds / 3) + 1))
}
