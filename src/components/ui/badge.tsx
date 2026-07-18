import { cn } from '@/lib/utils'
import type { ItemStatus, LifecycleStage } from '@/lib/types'

export const STATUS_STYLES: Record<ItemStatus, { label: string; className: string }> = {
  suggested: { label: 'Suggested', className: 'bg-zinc-100 text-zinc-600 border-zinc-200' },
  approved: { label: 'Approved', className: 'bg-blue-50 text-blue-700 border-blue-200' },
  wireframe_ready: { label: 'Wireframe ready', className: 'bg-amber-50 text-amber-700 border-amber-200' },
  generating: { label: 'Generating…', className: 'bg-purple-50 text-purple-700 border-purple-200 animate-pulse' },
  generated: { label: 'Generated', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  downloaded: { label: 'Downloaded', className: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  skipped: { label: 'Skipped', className: 'bg-zinc-100 text-zinc-400 border-zinc-200 line-through' },
}

export function StatusBadge({ status, className }: { status: ItemStatus; className?: string }) {
  const style = STATUS_STYLES[status]
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap',
        style.className,
        className,
      )}
    >
      {style.label}
    </span>
  )
}

// A palette visually and shape-distinct from STATUS_STYLES/StatusBadge (rounded-md pill here vs.
// rounded-full there), so the pipeline status badge and this content-lifecycle badge are never
// confusable at a glance even shown side by side.
export const LIFECYCLE_STYLES: Record<LifecycleStage, { label: string; className: string; dot: string }> = {
  idea: { label: 'Idea', className: 'bg-violet-50 text-violet-700 border-violet-200', dot: 'bg-violet-500' },
  draft: { label: 'Draft', className: 'bg-slate-50 text-slate-600 border-slate-300', dot: 'bg-slate-400' },
  generated: { label: 'Generated', className: 'bg-cyan-50 text-cyan-700 border-cyan-200', dot: 'bg-cyan-500' },
  reviewed: { label: 'Reviewed', className: 'bg-amber-50 text-amber-800 border-amber-300', dot: 'bg-amber-500' },
  approved: { label: 'Approved', className: 'bg-blue-50 text-blue-800 border-blue-300', dot: 'bg-blue-500' },
  published: { label: 'Published', className: 'bg-green-50 text-green-800 border-green-300', dot: 'bg-green-600' },
  archived: { label: 'Archived', className: 'bg-zinc-50 text-zinc-400 border-zinc-200 opacity-70', dot: 'bg-zinc-400' },
}

export function LifecycleBadge({
  stage,
  compact,
  className,
}: {
  stage: LifecycleStage
  compact?: boolean
  className?: string
}) {
  const style = LIFECYCLE_STYLES[stage]
  if (compact) {
    return <span className={cn('size-1.5 rounded-full', style.dot, className)} title={style.label} />
  }
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap',
        style.className,
        className,
      )}
    >
      {style.label}
    </span>
  )
}

export function Badge({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-600',
        className,
      )}
    >
      {children}
    </span>
  )
}
