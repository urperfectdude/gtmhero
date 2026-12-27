// The private link's token, kept in this browser only. Storage can be unavailable (private mode), in
// which case the visitor still has the link itself.
const LAST = 'gtmhero.strategy'
const CARRY = 'gtmhero.carry_strategy'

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

/** Answers typed but not submitted, kept for this tab. */
export const answersKey = (token: string) => `gtmhero.answers.${token.slice(0, 8)}`

/** After a delete, nothing about the strategy stays in this browser. */
export function forgetStrategy(token: string) {
  for (const stored of [lastStrategy, carriedStrategy]) if (stored.get() === token) stored.set(null)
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
