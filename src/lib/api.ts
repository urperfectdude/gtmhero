import { supabase } from './supabase'

/** Invokes a Supabase Edge Function and unwraps { error } payloads into throws. */
export async function invokeFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body })
  if (error) {
    // FunctionsHttpError carries the response; surface the server's message.
    const context = (error as { context?: Response }).context
    if (context) {
      try {
        const payload = await context.json()
        if (payload?.error) throw new Error(payload.error)
      } catch (e) {
        if (e instanceof Error && e.message !== 'Unexpected end of JSON input') throw e
      }
    }
    throw new Error(error.message ?? `Function ${name} failed`)
  }
  if (data && typeof data === 'object' && 'error' in data && data.error) {
    throw new Error(String(data.error))
  }
  return data as T
}

export async function signedUrl(path: string, expiresIn = 3600): Promise<string> {
  const { data, error } = await supabase.storage.from('post-media').createSignedUrl(path, expiresIn)
  if (error || !data) throw error ?? new Error('Could not create signed URL')
  return data.signedUrl
}
