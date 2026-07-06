import { ApiError } from './api'

export const NO_OPENAI_KEY_CODE = 'no_openai_key'

export function isNoOpenAIKeyError(err: unknown): boolean {
  return err instanceof ApiError && err.code === NO_OPENAI_KEY_CODE
}

/** Shared save-openai-key error copy — used by both the Settings page and the
 * onboarding wizard's key step so the wording never drifts between them. */
export function keyErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'invalid_key') {
      return "This key doesn't look valid — check for typos or an extra space."
    }
    if (err.code === 'validation_failed') {
      return "Couldn't verify this key right now — check your connection and try again."
    }
  }
  return err instanceof Error ? err.message : String(err)
}
