import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'

// Service-role client: bypasses RLS, so every function must verify ownership
// of the rows it touches against the authenticated user.
export function adminClient(): SupabaseClient {
  return createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )
}

export async function requireUser(req: Request, admin: SupabaseClient) {
  const authHeader = req.headers.get('Authorization') ?? ''
  const token = authHeader.replace('Bearer ', '')
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data.user) {
    throw new Error('Unauthorized')
  }
  return data.user
}
