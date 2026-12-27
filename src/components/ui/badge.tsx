import { cn } from '@/lib/utils'
import type { GenerationJob, ItemStatus, LifecycleStage } from '@/lib/types'
import { jobLook, LIFECYCLE_STYLES, STATUS_STYLES } from './badge-styles'

const pill = 'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap'

export function StatusBadge({ status, count, className }: { status: ItemStatus; count?: number; className?: string }) {
  const style = STATUS_STYLES[status]
  return (
    <span className={cn(pill, style.tint, className)}>
      {style.label}
      {count !== undefined && <span className="tabular-nums">{count}</span>}
    </span>
  )
}

export function LifecycleBadge({
  stage,
  compact,
  count,
  className,
}: {
  stage: LifecycleStage
  compact?: boolean
  count?: number
  className?: string
}) {
  const style = LIFECYCLE_STYLES[stage]
  if (compact) {
    // The white ring keeps the dot readable on any status tint.
    return (
      <span
        className={cn('size-2 shrink-0 rounded-full ring-2 ring-white', style.dot, className)}
        title={style.label}
        aria-hidden="true"
      />
    )
  }
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-control bg-white px-2 py-0.5 text-xs font-medium whitespace-nowrap text-ink',
        style.text,
        className,
      )}
    >
      <span className={cn('size-2 rounded-full', style.dot)} aria-hidden="true" />
      {style.label}
      {count !== undefined && <span className="tabular-nums">{count}</span>}
    </span>
  )
}

/** Live generation job tag. Shows nothing for finished jobs (they are not in the cache anyway). */
export function JobTag({ job, className }: { job: GenerationJob; className?: string }) {
  const look = jobLook(job)
  if (!look) return null
  const Icon = look.icon
  return (
    <span
      title={look.full}
      className={cn('inline-flex shrink-0 items-center gap-1 rounded-sm px-1 py-px text-[11px] font-medium', look.tint, className)}
    >
      <Icon className={cn('size-3', look.spin && 'animate-spin')} aria-hidden="true" />
      {look.short}
    </span>
  )
}

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'info'

const tones: Record<BadgeTone, string> = {
  neutral: 'bg-sunk text-body',
  accent: 'bg-accent-100 text-accent-ink',
  success: 'bg-ok-bg text-ok',
  info: 'bg-info-bg text-info',
}

export function Badge({
  tone = 'neutral',
  className,
  style,
  children,
}: {
  tone?: BadgeTone
  className?: string
  style?: React.CSSProperties
  children: React.ReactNode
}) {
  return <span className={cn(pill, tones[tone], className)} style={style}>{children}</span>
}
