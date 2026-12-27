import { Link } from 'react-router-dom'
import { Card } from '@/components/ui/card'
import { Logo } from '@/components/ui/logo'

/** Frame for the signed-out forms: login, signup and password reset. */
export function AuthShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-dvh flex-col items-center px-4 py-10 sm:justify-center">
      <div className="relative w-full max-w-md">
        <Link to="/welcome" className="mb-8 flex justify-center" aria-label="gtmhero home">
          <Logo size="lg" />
        </Link>
        <Card framed className="sm:p-8">
          <h1 className="type-h1 mb-6 text-balance">{title}</h1>
          {children}
        </Card>
      </div>
    </div>
  )
}
