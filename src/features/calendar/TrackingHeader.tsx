import type { CalendarItem, ItemStatus, LifecycleStage } from '@/lib/types'
import { LifecycleBadge, StatusBadge } from '@/components/ui/badge'
import { LIFECYCLE_STYLES, STATUS_STYLES } from '@/components/ui/badge-styles'
import { Card } from '@/components/ui/card'

/** Progress ring, per-status counts and goal for the month. The ring and its counts
 * are driven purely by the generation-pipeline `status`; the second row is
 * driven by `lifecycle_stage` instead, for the PRD's "visual indicators"
 * requirement. */
export function TrackingHeader({ items, goal }: { items: CalendarItem[]; goal?: string }) {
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

  if (items.length === 0 && !goal) return null

  const r = 26
  const circumference = 2 * Math.PI * r

  return (
    <Card className="space-y-4">
      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
          <div className="flex items-center gap-3">
            <svg width="64" height="64" viewBox="0 0 64 64" role="img" aria-label={`${pct}% of posts ready`}>
              <circle cx="32" cy="32" r={r} fill="none" strokeWidth="5" className="stroke-line" />
              <circle
                cx="32"
                cy="32"
                r={r}
                fill="none"
                strokeWidth="5"
                strokeDasharray={circumference}
                strokeDashoffset={circumference * (1 - pct / 100)}
                transform="rotate(-90 32 32)"
                className="stroke-accent transition-[stroke-dashoffset] duration-500"
              />
              <text x="32" y="36" textAnchor="middle" className="fill-ink text-[13px] font-medium">
                {pct}%
              </text>
            </svg>
            <div>
              <p className="text-sm font-medium">
                {done} of {active.length} posts ready
              </p>
              <p className="text-xs text-muted">generated or downloaded</p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="type-label w-18 text-muted">Status</span>
              {(Object.keys(STATUS_STYLES) as ItemStatus[])
                .filter((status) => counts[status])
                .map((status) => (
                  <StatusBadge key={status} status={status} count={counts[status]} />
                ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="type-label w-18 text-muted">Lifecycle</span>
              {(Object.keys(LIFECYCLE_STYLES) as LifecycleStage[])
                .filter((stage) => lifecycleCounts[stage])
                .map((stage) => (
                  <LifecycleBadge key={stage} stage={stage} count={lifecycleCounts[stage]} />
                ))}
            </div>
          </div>
        </div>
      )}

      {goal && (
        <p className={items.length > 0 ? 'border-t border-line pt-4 text-sm text-body' : 'text-sm text-body'}>
          <span className="font-medium text-ink">This month:</span> <span className="whitespace-pre-line">{goal}</span>
        </p>
      )}
    </Card>
  )
}
