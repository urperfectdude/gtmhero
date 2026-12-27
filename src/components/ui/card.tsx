import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/** `framed` lifts it off the page: main containers only, not nested or sidebar cards. */
export function Card({
  title,
  icon: Icon,
  actions,
  framed,
  className,
  children,
}: {
  title?: React.ReactNode
  icon?: LucideIcon
  actions?: React.ReactNode
  framed?: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <section className={cn('rounded-lg border border-line bg-white p-5 sm:p-6', framed && 'panel', className)}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          {title && (
            <h2 className="type-h3 flex items-center gap-2">
              {Icon && <Icon className="size-4 shrink-0" aria-hidden="true" />}
              {title}
            </h2>
          )}
          {actions}
        </div>
      )}
      {children}
    </section>
  )
}
