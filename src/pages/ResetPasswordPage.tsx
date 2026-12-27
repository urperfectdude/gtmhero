import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import { AuthShell } from '@/components/AuthShell'
import { Button } from '@/components/ui/button'
import { buttonClass } from '@/components/ui/button-styles'
import { FieldGroup, Input } from '@/components/ui/field'
import { Notice } from '@/components/ui/notice'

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
      <div className="space-y-4">
        <Notice tone="danger">This reset link is invalid or has expired.</Notice>
        <Link to="/login" className={buttonClass({ variant: 'link' })}>
          Back to login
        </Link>
      </div>
    )
  } else if (success) {
    body = (
      <Notice tone="success">Password updated. Taking you into gtmhero…</Notice>
    )
  } else if (session) {
    body = (
      <form onSubmit={submit} className="space-y-4">
        <FieldGroup label="New password">
          <Input
            type="password"
            autoComplete="new-password"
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
            autoComplete="new-password"
            required
            minLength={6}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="••••••••"
          />
        </FieldGroup>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" size="lg" loading={busy} className="w-full">
          Set new password
        </Button>
      </form>
    )
  } else {
    body = (
      <div className="space-y-4">
        <p className="text-sm text-body">
          This page is only reachable from a password reset email.
        </p>
        <Link to="/login" className={buttonClass({ variant: 'link' })}>
          Back to login
        </Link>
      </div>
    )
  }

  return <AuthShell title="Set a new password">{body}</AuthShell>
}
