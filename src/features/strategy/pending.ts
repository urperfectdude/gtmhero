import type { Session } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { newToken, parsePending, pendingStart, type PendingStart } from './storage'

/** What this person entered before signing in. The copy in their account covers an email confirmed on
 * another device. It holds no token, so a new one is made and kept here. */
export function pendingFor(session: Session | null): PendingStart | null {
  const here = pendingStart.get()
  if (here || !session) return here
  const carried = parsePending(session.user.user_metadata?.gtm_start)
  if (!carried) return null
  const pending = { ...carried, token: newToken() }
  pendingStart.set(pending)
  return pending
}

/** Call once it has been used. Waits for the account copy, or the next page would find it again. */
export async function clearPending(session: Session | null) {
  if (session?.user.user_metadata?.gtm_start) {
    await supabase.auth.updateUser({ data: { gtm_start: null } }).catch(() => undefined)
  }
  pendingStart.set(null)
}
