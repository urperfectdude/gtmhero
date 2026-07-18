import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CalendarRange } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { FieldGroup, Input } from '@/components/ui/field'

export function ResetPasswordPage() {
  const { session, recoveryError, clearPasswordRecovery } = useAuth()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.')
      return
    }
    setBusy(true)
    try {
      const { error } = await supabase.auth.updateUser({ password })
      if (error) throw error
      setSuccess(true)
      clearPasswordRecovery()
      setTimeout(() => navigate('/', { replace: true }), 1500)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  let body: React.ReactNode
  if (recoveryError) {
    body = (
      <div className="space-y-4 text-center">
        <p className="text-sm text-red-600">This reset link is invalid or has expired.</p>
        <Link to="/login" className="text-sm font-medium text-brand-600 hover:underline">
          Back to login
        </Link>
      </div>
    )
  } else if (success) {
    body = (
      <div className="space-y-4 text-center">
        <p className="text-sm text-emerald-700">Password updated. Taking you into gtmhero…</p>
      </div>
    )
  } else if (session) {
    body = (
      <form onSubmit={submit} className="space-y-4">
        <FieldGroup label="New password">
          <Input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />
        </FieldGroup>
        <FieldGroup label="Confirm new password">
          <Input
            type="password"
            required
            minLength={6}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="••••••••"
          />
        </FieldGroup>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button type="submit" loading={busy} className="w-full">
          Set new password
        </Button>
      </form>
    )
  } else {
    body = (
      <div className="space-y-4 text-center">
        <p className="text-sm text-zinc-500">
          This page is only reachable from a password reset email.
        </p>
        <Link to="/login" className="text-sm font-medium text-brand-600 hover:underline">
          Back to login
        </Link>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-2">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-lg">
            <CalendarRange className="size-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">gtmhero</h1>
          <p className="text-sm text-zinc-500">Set a new password</p>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">{body}</div>
      </div>
    </div>
  )
}
