import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'

export class NoOpenAIKeyError extends Error {
  constructor() {
    super('No OpenAI API key on file for this user.')
    this.name = 'NoOpenAIKeyError'
  }
}

/** Resolves the authenticated caller's own OpenAI key via the Vault-backed
 * get_decrypted_openai_key RPC (service-role only). Throws NoOpenAIKeyError
 * when the user has never saved one, or removed it. */
export async function resolveOpenAIKey(admin: SupabaseClient, userId: string): Promise<string> {
  const { data, error } = await admin.rpc('get_decrypted_openai_key', { p_user_id: userId })
  if (error) throw error
  if (!data) throw new NoOpenAIKeyError()
  return data as string
}
