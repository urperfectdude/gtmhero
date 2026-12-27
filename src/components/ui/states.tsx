import { CircleAlert, LoaderCircle, RotateCw, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from './button'

const full = 'flex min-h-dvh flex-col items-center justify-center p-6'

export function LoadingState({ label = 'Loading…', fullScreen, className }: { label?: string; fullScreen?: boolean; className?: string }) {
  return (
    <div role="status" className={cn('flex items-center justify-center gap-2 py-6 text-sm text-muted', fullScreen && full, className)}>
      <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      {label}
    </div>
  )
}

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon
  title: string
  children?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div className="panel border border-line bg-white px-5 py-14 text-center sm:py-20">
      <Icon className="mx-auto mb-4 size-8 text-ink" strokeWidth={1.5} aria-hidden="true" />
      <h2 className="type-h2">{title}</h2>
      {children && <div className="mx-auto mt-2 max-w-md text-sm text-body">{children}</div>}
      {action && <div className="mt-6 flex flex-col items-center gap-4">{action}</div>}
    </div>
  )
}

/** A load that failed with nothing to show. Never use an empty state for this. */
export function ErrorState({
  title,
  onRetry,
  retrying,
  fullScreen,
  className,
}: {
  title: string
  onRetry: () => void
  retrying?: boolean
  fullScreen?: boolean
  className?: string
}) {
  return (
    <div
      role="alert"
      className={cn('flex flex-col items-center gap-3 py-6 text-center text-sm text-ink', fullScreen && full, className)}
    >
      <CircleAlert className="size-5 text-danger" aria-hidden="true" />
      <p>{title}</p>
      <Button type="button" size="sm" variant="secondary" onClick={onRetry} loading={retrying}>
        {!retrying && <RotateCw className="size-3.5" aria-hidden="true" />}
        Retry
      </Button>
    </div>
  )
}
