import type { CalendarItem } from '@/lib/types'
import { LIFECYCLE_STYLES, STATUS_STYLES } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

/** Progress ring + per-status counts for the month. The ring and its counts
 * are driven purely by the generation-pipeline `status` (unchanged by
 * calendar-upgrades); the optional second row below is purely additive,
 * driven by `lifecycle_stage` instead, for the PRD's "visual indicators"
 * requirement. */
export function TrackingHeader({ items }: { items: CalendarItem[] }) {
  const active = items.filter((i) => i.status !== 'skipped')
  const done = active.filter((i) => i.status === 'generated' || i.status === 'downloaded').length
  const pct = active.length ? Math.round((done / active.length) * 100) : 0

  const counts = active.reduce<Record<string, number>>((acc, item) => {
    acc[item.status] = (acc[item.status] ?? 0) + 1
    return acc
  }, {})

  const lifecycleCounts = items.reduce<Record<string, number>>((acc, item) => {
    acc[item.lifecycle_stage] = (acc[item.lifecycle_stage] ?? 0) + 1
    return acc
  }, {})

  const r = 26
  const circumference = 2 * Math.PI * r

  return (
    <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-6">
        <div className="flex items-center gap-3">
          <svg width="64" height="64" viewBox="0 0 64 64" role="img" aria-label={`${pct}% of posts ready`}>
            <circle cx="32" cy="32" r={r} fill="none" strokeWidth="6" className="stroke-zinc-100" />
            <circle
              cx="32"
              cy="32"
              r={r}
              fill="none"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - pct / 100)}
              transform="rotate(-90 32 32)"
              className="stroke-brand-600 transition-[stroke-dashoffset] duration-500"
            />
            <text x="32" y="36" textAnchor="middle" className="fill-zinc-900 text-[13px] font-bold">
              {pct}%
            </text>
          </svg>
          <div>
            <p className="text-sm font-semibold">
              {done} of {active.length} posts ready
            </p>
            <p className="text-xs text-zinc-400">generated or downloaded</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(Object.keys(STATUS_STYLES) as (keyof typeof STATUS_STYLES)[])
            .filter((status) => counts[status])
            .map((status) => (
              <span
                key={status}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
                  STATUS_STYLES[status].className,
                )}
              >
                {STATUS_STYLES[status].label}
                <span className="font-bold">{counts[status]}</span>
              </span>
            ))}
        </div>
      </div>

      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-3">
          <span className="text-xs font-medium text-zinc-400">Lifecycle</span>
          {(Object.keys(LIFECYCLE_STYLES) as (keyof typeof LIFECYCLE_STYLES)[])
            .filter((stage) => lifecycleCounts[stage])
            .map((stage) => (
              <span
                key={stage}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium',
                  LIFECYCLE_STYLES[stage].className,
                )}
              >
                {LIFECYCLE_STYLES[stage].label}
                <span className="font-bold">{lifecycleCounts[stage]}</span>
              </span>
            ))}
        </div>
      )}
    </div>
  )
}
