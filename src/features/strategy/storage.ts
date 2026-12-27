import { normalizeUrl } from '@/lib/utils'
import { goalText } from './types'

// The private link's token, kept in this browser only. Storage can be unavailable (private mode), in
// which case the visitor still has the link itself.
const LAST = 'gtmhero.strategy'
const CARRY = 'gtmhero.carry_strategy'
const PENDING = 'gtmhero.pending_start'
const GOAL = 'gtmhero.goal'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function write(key: string, value: string | null) {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    // see above
  }
}

/** The last strategy started here, for "Continue your strategy". */
export const lastStrategy = { get: () => read(LAST), set: (token: string | null) => write(LAST, token) }

/** The website and goal from the public form, kept while the visitor signs up or logs in. */
export interface PendingStart {
  website: string
  goal: string
  token?: string
  at: number
}
const PENDING_DAYS = 7
/** Checks a stored copy. Both places it comes from can be edited by the person using this browser. */
export function parsePending(value: unknown): PendingStart | null {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof PendingStart, unknown>>
  const website = typeof raw.website === 'string' ? normalizeUrl(raw.website) : null
  if (!website || typeof raw.at !== 'number' || Date.now() - raw.at > PENDING_DAYS * 86_400_000) return null
  const token = typeof raw.token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(raw.token) ? raw.token : undefined
  return { website, goal: goalText(raw.goal), token, at: raw.at }
}
// Also in memory, for browsers without storage.
let pendingInMemory: PendingStart | null = null
export const pendingStart = {
  get: (): PendingStart | null => {
    try {
      return parsePending(JSON.parse(read(PENDING) ?? 'null')) ?? pendingInMemory
    } catch {
      return pendingInMemory
    }
  },
  set: (pending: PendingStart | null) => {
    pendingInMemory = pending
    write(PENDING, pending && JSON.stringify(pending))
  },
}

/** The goal, offered as the first brief when planning a month. */
export const monthGoal = {
  get: () => goalText(read(GOAL)),
  set: (goal: string | null) => write(GOAL, goal),
}

/** Answers typed but not submitted, kept for this tab. */
export const answersKey = (token: string) => `gtmhero.answers.${token.slice(0, 8)}`

/** Finished tasks of the first week, by their text. Kept in this browser only. */
const doneKey = (token: string) => `gtmhero.done.${token.slice(0, 8)}`
export const doneTasks = {
  get: (token: string): string[] => {
    try {
      const saved: unknown = JSON.parse(read(doneKey(token)) ?? '[]')
      return Array.isArray(saved) ? saved.filter((t) => typeof t === 'string') : []
    } catch {
      return []
    }
  },
  set: (token: string, tasks: string[]) => write(doneKey(token), tasks.length ? JSON.stringify(tasks) : null),
}

/** After a delete, nothing about the strategy stays in this browser. */
export function forgetStrategy(token: string) {
  for (const stored of [lastStrategy, carriedStrategy]) if (stored.get() === token) stored.set(null)
  doneTasks.set(token, [])
  try {
    sessionStorage.removeItem(answersKey(token))
  } catch {
    // see above
  }
}

/** Set only by "Create my social content". Onboarding is prefilled from it. localStorage survives the
 * email confirmation and Google redirects in the same browser. */
export const carriedStrategy = { get: () => read(CARRY), set: (token: string | null) => write(CARRY, token) }

/** 32 random bytes, base64url. The server stores only its hash. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}
