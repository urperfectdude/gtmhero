import { cn } from '@/lib/utils'
import type { ItemStatus } from '@/lib/types'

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
