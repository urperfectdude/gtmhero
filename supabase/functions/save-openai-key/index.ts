// Validates a user-submitted OpenAI API key against OpenAI itself before
// persisting it (Vault-backed, via the set_openai_key RPC), or removes the
// caller's key entirely. This is the only place set_openai_key/
// remove_openai_key are called from.
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { OPENAI_API_BASE } from '../_shared/openai.ts'

interface SaveBody {
  action?: 'save' | 'remove'
  api_key?: string
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const admin = adminClient()

  try {
    const user = await requireUser(req, admin)
    const body = (await req.json()) as SaveBody

    if (body.action === 'remove') {
      const { error } = await admin.rpc('remove_openai_key', { p_user_id: user.id })
      if (error) throw error
      return jsonResponse({ removed: true })
    }

    const apiKey = (body.api_key ?? '').trim()
    if (!apiKey) return errorResponse('api_key is required')

    let validateRes: Response
    try {
      validateRes = await fetch(`${OPENAI_API_BASE}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      })
    } catch {
      return errorResponse(
        "Couldn't verify this key right now. Check your connection and try again.",
        502,
        'validation_failed',
      )
    }

    if (validateRes.status === 401 || validateRes.status === 403) {
      return errorResponse(
        "This key doesn't look valid. Check for typos or an extra space.",
        422,
        'invalid_key',
      )
    }
    if (!validateRes.ok) {
      return errorResponse(
        "Couldn't verify this key right now. Check your connection and try again.",
        502,
        'validation_failed',
      )
    }

    const lastFour = apiKey.slice(-4)
    const { error: setError } = await admin.rpc('set_openai_key', {
      p_user_id: user.id,
      p_api_key: apiKey,
      p_last_four: lastFour,
    })
    if (setError) throw setError

    return jsonResponse({ last_four: lastFour, validated_at: new Date().toISOString() })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return errorResponse(message, message === 'Unauthorized' ? 401 : 500)
  }
})
