import { useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { CalendarRange } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { FieldGroup, Input } from '@/components/ui/field'

export function LoginPage() {
  const { session, isPasswordRecovery } = useAuth()
  const location = useLocation()
  // The landing page's CTA sends people here to sign up, not log in.
  const [mode, setMode] = useState<'login' | 'signup'>(
    (location.state as { mode?: string } | null)?.mode === 'signup' ? 'signup' : 'login',
  )
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'error' | 'info'; text: string } | null>(null)
  const [forgotOpen, setForgotOpen] = useState(false)

  if (session) return <Navigate to={isPasswordRecovery ? '/reset-password' : '/'} replace />

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMessage(null)
    try {
      if (mode === 'signup') {
        const { error } = await supabase.auth.signUp({ email, password })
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
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + import.meta.env.BASE_URL },
    })
    if (error) setMessage({ kind: 'error', text: error.message })
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-2">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-lg">
            <CalendarRange className="size-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">gtmhero</h1>
          <p className="text-sm text-zinc-500">AI content calendar for your brand</p>
        </div>

        <form onSubmit={submit} className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
          <FieldGroup label="Email">
            <Input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
            />
          </FieldGroup>
          <FieldGroup label="Password">
            <Input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </FieldGroup>

          {message && (
            <p className={message.kind === 'error' ? 'text-sm text-red-600' : 'text-sm text-emerald-700'}>
              {message.text}
            </p>
          )}

          <Button type="submit" loading={busy} className="w-full">
            {mode === 'login' ? 'Log in' : 'Create account'}
          </Button>
          <Button type="button" variant="secondary" className="w-full" onClick={googleLogin}>
            Continue with Google
          </Button>

          {mode === 'login' && (
            <p className="text-center text-sm">
              <button
                type="button"
                className="font-medium text-brand-600 hover:underline"
                onClick={() => setForgotOpen(true)}
              >
                Forgot password?
              </button>
            </p>
          )}

          <p className="text-center text-sm text-zinc-500">
            {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
            <button
              type="button"
              className="font-medium text-brand-600 hover:underline"
              onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}
            >
              {mode === 'login' ? 'Sign up' : 'Log in'}
            </button>
          </p>
        </form>
      </div>
      <ForgotPasswordDialog open={forgotOpen} onClose={() => setForgotOpen(false)} />
    </div>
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
          <p className="text-sm text-zinc-600">
            If an account exists for that email, check your inbox for a reset link.
          </p>
          {error && <p className="text-xs text-zinc-400">({error})</p>}
          <Button className="w-full" onClick={handleClose}>
            Done
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <FieldGroup label="Email">
            <Input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
            />
          </FieldGroup>
          <div className="flex justify-end gap-3">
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
