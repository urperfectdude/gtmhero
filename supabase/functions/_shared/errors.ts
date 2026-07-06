import { errorResponse } from './cors.ts'
import { NoOpenAIKeyError } from './keys.ts'

/** Standard catch-block mapping for every AI-calling function: "no key on
 * file" (→ Settings) vs. the caller's own OpenAI account erroring (rate
 * limit/quota/model access) vs. everything else. */
export function aiErrorResponse(err: unknown): Response {
  if (err instanceof NoOpenAIKeyError) {
    return errorResponse(
      'Add your OpenAI API key in Settings to generate content.',
      422,
      'no_openai_key',
    )
  }
  const message = err instanceof Error ? err.message : String(err)
  if (message === 'Unauthorized') return errorResponse(message, 401)
  if (/^OpenAI (chat|image generation) failed/.test(message)) {
    return errorResponse(`Your OpenAI account returned an error: ${message}`, 502, 'openai_error')
  }
  return errorResponse(message, 500)
}
