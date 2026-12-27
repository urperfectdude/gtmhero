import { useEffect, useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import { AuthShell } from '@/components/AuthShell'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { FieldGroup, Input } from '@/components/ui/field'
import { GoogleIcon } from '@/components/ui/social-icons'
import { Notice } from '@/components/ui/notice'
import { carriedStrategy, lastStrategy, pendingStart } from '@/features/strategy/storage'
import { STRATEGY_OPEN } from '@/lib/links'
import { hostOf } from '@/lib/utils'

export function LoginPage() {
  const { session, isPasswordRecovery } = useAuth()
  const location = useLocation()
  // The strategy page's "Create my social content" sends people here to sign up, not log in.
  const [mode, setMode] = useState<'login' | 'signup'>(
    (location.state as { mode?: string } | null)?.mode === 'signup' ? 'signup' : 'login',
  )
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [googleBusy, setGoogleBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'error' | 'info'; text: string } | null>(null)
  const [forgotOpen, setForgotOpen] = useState(false)
  const [pending] = useState(() => pendingStart.get())
  const [fromStrategy] = useState(() => !!carriedStrategy.get())

  // Coming back from Google with the browser's Back button can restore this page mid-redirect.
  useEffect(() => {
    const reset = () => setGoogleBusy(false)
    window.addEventListener('pageshow', reset)
    return () => window.removeEventListener('pageshow', reset)
  }, [])

  // Back to the strategy they started here. With "Create my posts" the content tool comes first.
  const home = STRATEGY_OPEN && !fromStrategy && lastStrategy.get() ? '/strategies' : '/'
  if (session) return <Navigate to={isPasswordRecovery ? '/reset-password' : pending ? '/start' : home} replace />

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMessage(null)
    try {
      if (mode === 'signup') {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          // Back to this address, where the carried strategy is stored. Must be an allowed redirect URL.
          // The website and goal also go with the account, in case the email is opened on another device.
          options: {
            emailRedirectTo: window.location.origin + import.meta.env.BASE_URL,
            data: pending ? { gtm_start: { website: pending.website, goal: pending.goal, at: pending.at } } : undefined,
          },
        })
        if (error) throw error
        setMessage({ kind: 'info', text: 'Check your inbox to confirm your email, then log in.' })
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
      }
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Something went wrong' })
    } finally {
      setBusy(false)
    }
  }

  async function googleLogin() {
    setGoogleBusy(true)
    setMessage(null)
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + import.meta.env.BASE_URL },
    })
    // On success the browser is already leaving for Google, so the button stays busy.
    if (error) {
      setGoogleBusy(false)
      setMessage({ kind: 'error', text: error.message })
    }
  }

  return (
    <>
      <AuthShell title={mode === 'login' ? 'Log in to gtmhero' : pending ? (STRATEGY_OPEN ? 'Create a free account to get your strategy' : 'Create a free account to continue') : 'Create your account'}>
        <form onSubmit={submit} className="space-y-4">
          {pending && (
            <dl className="rounded-md bg-sunk px-4 py-3 text-sm">
              <div className="flex gap-3">
                <dt className="w-16 shrink-0 text-muted">Website</dt>
                <dd className="min-w-0 break-all">{hostOf(pending.website)}</dd>
              </div>
              {pending.goal && (
                <div className="mt-1 flex gap-3">
                  <dt className="w-16 shrink-0 text-muted">Goal</dt>
                  <dd className="min-w-0 break-words">{pending.goal}</dd>
                </div>
              )}
            </dl>
          )}
          {!pending && fromStrategy && <Notice tone="info">Continuing from your GTM strategy.</Notice>}
          <Button
            type="button"
            size="lg"
            variant="secondary"
            className="w-full gap-3"
            loading={googleBusy}
            disabled={busy}
            onClick={googleLogin}
          >
            {!googleBusy && <GoogleIcon className="size-5" />}
            Continue with Google
          </Button>
          <div className="flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-line" />
            or use your email
            <span className="h-px flex-1 bg-line" />
          </div>
          <FieldGroup label="Email">
            <Input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
            />
          </FieldGroup>
          <FieldGroup label="Password">
            <Input
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </FieldGroup>

          {message && (
            <Notice tone={message.kind === 'error' ? 'danger' : 'success'}>{message.text}</Notice>
          )}

          <Button type="submit" size="lg" loading={busy} disabled={googleBusy} className="w-full">
            {mode === 'login' ? 'Log in' : 'Create account'}
          </Button>

          {mode === 'login' && (
            <p className="text-center text-sm">
              <Button type="button" variant="link" onClick={() => setForgotOpen(true)}>
                Forgot password?
              </Button>
            </p>
          )}

          <p className="text-center text-sm text-body">
            {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
            <Button type="button" variant="link" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
              {mode === 'login' ? 'Sign up' : 'Log in'}
            </Button>
          </p>
        </form>
      </AuthShell>
      <ForgotPasswordDialog open={forgotOpen} onClose={() => setForgotOpen(false)} />
    </>
  )
}

function ForgotPasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function handleClose() {
    onClose()
    // Reset once the dialog has closed, not while it's still visible mid-transition.
    setTimeout(() => {
      setEmail('')
      setSent(false)
      setError(null)
    }, 200)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + import.meta.env.BASE_URL + '#/reset-password',
      })
      if (error) throw error
    } catch (err) {
      // Still show the generic confirmation — don't reveal whether the email exists via error
      // details, but do surface genuine network/config failures.
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setSent(true)
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onClose={handleClose} title="Reset your password">
      {sent ? (
        <div className="space-y-4">
          <p className="text-sm text-body">
            If an account exists for that email, check your inbox for a reset link.
          </p>
          {error && <p className="text-xs text-muted">({error})</p>}
          <Button className="w-full" onClick={handleClose}>
            Done
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <FieldGroup label="Email">
            <Input
              type="email"
              data-autofocus
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
            />
          </FieldGroup>
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="ghost" onClick={handleClose}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Send reset link
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
