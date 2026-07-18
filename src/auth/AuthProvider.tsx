import { createContext, useContext, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'

interface AuthState {
  session: Session | null
  loading: boolean
  isPasswordRecovery: boolean
  recoveryError: string | null
}

interface AuthContextValue extends AuthState {
  clearPasswordRecovery: () => void
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  loading: true,
  isPasswordRecovery: false,
  recoveryError: null,
  clearPasswordRecovery: () => {},
})

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>({
    session: null,
    loading: true,
    isPasswordRecovery: false,
    recoveryError: null,
  })

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setState((s) => ({ ...s, session: data.session, loading: false }))
    })

    // Surfaces a stale/expired/already-used reset link's failure, which never reaches
    // onAuthStateChange at all (the PKCE code exchange throws before any event fires).
    supabase.auth.initialize().then(({ error }) => {
      if (!error) return
      setState((s) => ({ ...s, recoveryError: error.message }))
      // On a successful recovery redirect, GoTrue only strips the `code` query param and leaves
      // our #/reset-password hash untouched (see supabase.ts's comment). On a *failed* one (link
      // already used/expired), it instead replaces the whole hash with its own #error=... — our
      // route is gone and HashRouter has nothing to match, so without this the user would land on
      // a blank page instead of ResetPasswordPage's "invalid or expired" message. Detect that
      // error-redirect shape specifically (rather than forcing on any unrelated initialize()
      // failure) and force the route back.
      if (/[?#].*\berror(?:_description|_code)?=/.test(window.location.href) && window.location.hash !== '#/reset-password') {
        window.location.hash = '#/reset-password'
      }
    })

    // PASSWORD_RECOVERY must be special-cased before the generic session-set branch, or a
    // recovering user's session looks like an ordinary sign-in and gets redirected straight past
    // /reset-password into the app.
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        if (window.location.hash !== '#/reset-password') window.location.hash = '#/reset-password'
        setState((s) => ({ ...s, session, loading: false, isPasswordRecovery: true }))
        return
      }
      setState((s) => ({ ...s, session, loading: false }))
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  function clearPasswordRecovery() {
    setState((s) => ({ ...s, isPasswordRecovery: false }))
  }

  return (
    <AuthContext.Provider value={{ ...state, clearPasswordRecovery }}>{children}</AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
