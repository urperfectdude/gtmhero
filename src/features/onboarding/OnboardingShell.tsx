import { LogOut } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { Logo } from '@/components/ui/logo'

export function OnboardingShell({ email, children }: { email: string; children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header>
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4">
          <Logo />
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-xs text-muted" title={email}>
              {email}
            </span>
            <Button variant="ghost" size="icon" onClick={() => supabase.auth.signOut()} aria-label="Sign out" className="md:w-auto md:px-3">
              <LogOut className="size-4" />
              <span className="hidden md:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-2xl px-4 pt-8 pb-16 md:pt-12">{children}</main>
    </div>
  )
}
