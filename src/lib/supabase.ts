import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. Copy .env.example to .env.local and fill them in.',
  )
}

// flowType: 'pkce' is required for password reset to work under HashRouter. The default
// ('implicit') puts its tokens in a second #fragment appended after our own redirectTo's
// #/reset-password fragment, and on success clears window.location.hash entirely — destroying
// the HashRouter route it just landed on. PKCE's redirect data lives in the query string instead,
// so it round-trips cleanly with a hash-based route (traced against the installed
// @supabase/auth-js source, see plans/calendar-upgrades.md). Do not revert this to the default.
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { flowType: 'pkce' },
})
