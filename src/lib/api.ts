import { supabase } from './supabase'

/** Thrown by invokeFunction for any { error } payload; carries the server's
 * optional machine-readable `code` (e.g. 'no_openai_key') alongside the
 * human message, so call sites can branch without string-matching. */
export class ApiError extends Error {
  code?: string
  /** The whole error payload, for the few errors that carry more, such as `resets_at`. */
  details?: Record<string, unknown>
  constructor(message: string, code?: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.details = details
  }
}

/** Invokes a Supabase Edge Function and unwraps { error } payloads into throws. */
export async function invokeFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body })
  if (error) {
    // FunctionsHttpError carries the response; surface the server's message.
    const context = (error as { context?: Response }).context
    if (context) {
      try {
        const payload = await context.json()
        if (payload?.error) throw new ApiError(payload.error, payload.code, payload)
      } catch (e) {
        if (e instanceof Error && e.message !== 'Unexpected end of JSON input') throw e
      }
    }
    throw new ApiError(error.message ?? `Function ${name} failed`)
  }
  if (data && typeof data === 'object' && 'error' in data && data.error) {
    throw new ApiError(String(data.error), (data as { code?: string }).code)
  }
  return data as T
}

/** Calls a Postgres RPC and converts a PostgrestError into ApiError. SQL functions put their
 * machine-readable code in the exception HINT (e.g. 'no_openai_key', 'already_started'), so
 * isNoOpenAIKeyError and friends work the same as for Edge Function errors. */
export async function callRpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new ApiError(error.message, error.hint || undefined)
  return data as T
}

export async function signedUrl(path: string, expiresIn = 3600, bucket = 'post-media'): Promise<string> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, expiresIn)
  if (error || !data) throw error ?? new Error('Could not create signed URL')
  return data.signedUrl
}
