import { NavLink, Navigate, Outlet } from 'react-router-dom'
import { Building2, CalendarRange, LogOut, Settings } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import { useCurrentContextVersionId } from '@/features/onboarding/queries'
import { cn } from '@/lib/utils'

const navItems = [
  { to: '/', label: 'Calendar', icon: CalendarRange },
  { to: '/context', label: 'Business Context', icon: Building2 },
  { to: '/settings', label: 'Settings', icon: Settings },
]

export function AppLayout() {
  const { session, loading, isPasswordRecovery } = useAuth()
  const contextVersion = useCurrentContextVersionId()

  if (loading || (session && contextVersion.isLoading)) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-zinc-400">
        Loading…
      </div>
    )
  }
  // Signed-out visitors land on the marketing page, not straight at the login form.
  if (!session) return <Navigate to="/welcome" replace />
  // A recovering user must set a new password before entering onboarding or the app shell.
  if (isPasswordRecovery) return <Navigate to="/reset-password" replace />
  if (contextVersion.isError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-sm text-zinc-400">
        Couldn't check your business profile status.
        <button
          onClick={() => contextVersion.refetch()}
          className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
        >
          Retry
        </button>
      </div>
    )
  }
  // Onboarding is mandatory: no current context version → wizard, on every route.
  if (contextVersion.isSuccess && contextVersion.data === null) {
    return <Navigate to="/onboarding" replace />
  }

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-zinc-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-2 font-bold tracking-tight">
              <span className="flex size-7 items-center justify-center rounded-lg bg-brand-600 text-white">
                <CalendarRange className="size-4" />
              </span>
              gtmhero
            </div>
            <nav className="flex items-center gap-1">
              {navItems.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === '/'}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                      isActive ? 'bg-brand-50 text-brand-700' : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900',
                    )
                  }
                >
                  <Icon className="size-4" />
                  {label}
                </NavLink>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-zinc-400 sm:block">{session.user.email}</span>
            <button
              onClick={() => supabase.auth.signOut()}
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
            >
              <LogOut className="size-4" />
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  )
}
