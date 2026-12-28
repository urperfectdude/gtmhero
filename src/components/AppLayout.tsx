import { useEffect } from 'react'
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom'
import { LogOut } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { buttonClass } from '@/components/ui/button-styles'
import { Notice } from '@/components/ui/notice'
import { Logo } from '@/components/ui/logo'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { useCurrentContextVersionId } from '@/features/onboarding/queries'
import { clearPending, pendingFor } from '@/features/strategy/pending'
import { carriedStrategy } from '@/features/strategy/storage'
import { isUnfinished, useMyStrategies } from '@/features/strategy/queries'
import { STRATEGY_OPEN } from '@/lib/links'
import { cn, hostOf } from '@/lib/utils'

const navItems = [
  ...(STRATEGY_OPEN ? [{ to: '/strategies', label: 'Strategy' }] : []),
  { to: '/', label: 'Calendar' },
  { to: '/context', label: 'Business Context' },
  { to: '/settings', label: 'Settings' },
]

/** Someone who left before approving the details has no strategy, and would not know why. */
function FinishSetup() {
  const { pathname } = useLocation()
  const open = useMyStrategies().data?.find(isUnfinished)
  if (!open || pathname === '/strategies') return null // the list says it itself
  return (
    <Notice
      tone="warning"
      className="mb-6"
      title={`Your strategy for ${open.company ?? hostOf(open.website)} is not written yet. Check your details to get it.`}
      action={
        <Link to={`/strategy/${open.id}`} className={buttonClass({ size: 'sm' })}>
          Finish setup
        </Link>
      }
    />
  )
}

export function AppLayout() {
  const { session, loading, isPasswordRecovery } = useAuth()
  const contextVersion = useCurrentContextVersionId()

  // Someone with a business context is past onboarding. A strategy carried here must never prefill,
  // let alone change, what they already have.
  const onboarded = typeof contextVersion.data === 'string'
  useEffect(() => {
    if (!onboarded) return
    carriedStrategy.set(null)
    if (!STRATEGY_OPEN && pendingFor(session)) void clearPending(session)
  }, [onboarded, session])

  // isPending, not isLoading: offline, the query is paused, which is neither loading nor failed,
  // and the gate must not open on an unknown answer.
  if (loading || (session && contextVersion.isPending)) return <LoadingState fullScreen />
  // Signed-out visitors land on the marketing page, not straight at the login form.
  if (!session) return <Navigate to="/welcome" replace />
  // A recovering user must set a new password before entering onboarding or the app shell.
  if (isPasswordRecovery) return <Navigate to="/reset-password" replace />
  // They entered a website before signing in: their strategy comes first.
  if (STRATEGY_OPEN && pendingFor(session)) return <Navigate to="/start" replace />
  // A failed refresh keeps the last confirmed answer. Only an unknown answer blocks.
  if (contextVersion.data === undefined) {
    return (
      <ErrorState
        fullScreen
        title="Couldn't check your business profile status."
        onRetry={() => contextVersion.refetch()}
        retrying={contextVersion.isFetching}
      />
    )
  }
  // Onboarding is mandatory: no current context version → wizard, on every route.
  if (contextVersion.data === null) return <Navigate to="/onboarding" replace />

  return (
    <div className="min-h-dvh">
      <header className="z-40 border-b border-line bg-paper md:sticky md:top-0">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 px-4 md:h-14 md:flex-nowrap">
          <div className="flex h-14 items-center">
            <Logo />
          </div>
          <nav aria-label="Main" className="order-last flex w-full gap-5 md:order-none md:mr-auto md:w-auto md:gap-1">
            {navItems.map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  cn(
                    'relative flex h-11 items-center text-sm whitespace-nowrap transition-colors md:h-14 md:px-3',
                    isActive
                      ? 'font-medium text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:origin-left after:animate-draw after:bg-accent md:after:inset-x-3'
                      : 'text-body hover:text-ink',
                  )
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2 md:flex-initial">
            <span className="min-w-0 truncate text-xs text-muted" title={session.user.email}>
              {session.user.email}
            </span>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => supabase.auth.signOut()}
              aria-label="Sign out"
              className="md:w-auto md:px-3"
            >
              <LogOut className="size-4" />
              <span className="hidden md:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 md:py-8">
        {STRATEGY_OPEN && <FinishSetup />}
        <Outlet />
      </main>
    </div>
  )
}
