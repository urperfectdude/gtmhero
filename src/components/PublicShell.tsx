import { Link } from 'react-router-dom'
import { Logo } from '@/components/ui/logo'

/** Frame for the pages that open signed in or out, outside the app and its onboarding gate. */
export function PublicShell({ actions, children }: { actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line bg-paper print:hidden">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4">
          <Link to="/welcome" aria-label="gtmhero home">
            <Logo />
          </Link>
          {actions}
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 md:py-12 print:p-0">{children}</main>
      <footer className="border-t border-line print:hidden">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-6 text-sm text-body">
          <span>© {new Date().getFullYear()} gtmhero</span>
          <Link to="/privacy" className="underline decoration-control underline-offset-4 hover:decoration-ink">
            Privacy
          </Link>
        </div>
      </footer>
    </div>
  )
}
