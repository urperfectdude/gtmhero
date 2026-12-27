import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export type NoticeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'busy'

const tones: Record<NoticeTone, { icon: LucideIcon; className: string; role?: 'alert' | 'status' }> = {
  neutral: { icon: Info, className: 'bg-canvas text-ink ring-line', role: 'status' },
  info: { icon: Info, className: 'bg-info-bg text-info ring-info/20' },
  success: { icon: CircleCheck, className: 'bg-ok-bg text-ok ring-ok/20', role: 'status' },
  warning: { icon: TriangleAlert, className: 'bg-warn-bg text-warn ring-warn/20' },
  danger: { icon: CircleAlert, className: 'bg-danger-bg text-danger ring-danger/20', role: 'alert' },
  busy: { icon: LoaderCircle, className: 'bg-busy-bg text-busy ring-busy/20', role: 'status' },
}

export function Notice({
  tone,
  title,
  icon,
  action,
  className,
  children,
}: {
  tone: NoticeTone
  title?: React.ReactNode
  icon?: LucideIcon
  action?: React.ReactNode
  className?: string
  children?: React.ReactNode
}) {
  const style = tones[tone]
  const Icon = icon ?? style.icon
  return (
    <div
      role={style.role}
      className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md p-3 text-sm ring-1 ring-inset', style.className, className)}
    >
      <div className="flex min-w-0 flex-1 basis-48 gap-2">
        <Icon className={cn('mt-0.5 size-4 shrink-0', tone === 'busy' && 'animate-spin')} aria-hidden="true" />
        <div className="min-w-0 flex-1 break-words">
          {title && <p className="font-medium">{title}</p>}
          {children}
        </div>
      </div>
      {action}
    </div>
  )
}
