import { useState } from 'react'
import { format, isSameMonth, isToday } from 'date-fns'
import { Plus } from 'lucide-react'
import type { CalendarItem, Priority } from '@/lib/types'
import { JobTag, LifecycleBadge } from '@/components/ui/badge'
import { STATUS_STYLES } from '@/components/ui/badge-styles'
import { cn } from '@/lib/utils'
import { useUpdateItem } from './queries'
import type { ItemJobs } from './jobQueries'
import { dayKey, describeItem, groupItemsByDay, monthGridDays, relevantJob, TYPE_LOOK } from './monthDays'

const PRIORITY_BAR: Record<Priority, string> = {
  high: 'border-l-3 border-l-ink',
  medium: 'border-l-2 border-l-control',
  low: '',
}

/** Seven-column month with drag to reschedule. Phones get MonthAgenda instead. */
export function MonthGrid({
  month,
  items,
  calendarId,
  editedTimeIds,
  jobsByItem,
  onSelect,
  onAddItem,
}: {
  month: string
  items: CalendarItem[]
  calendarId: string | undefined
  editedTimeIds: Set<string>
  jobsByItem: Map<string, ItemJobs>
  onSelect: (item: CalendarItem) => void
  onAddItem: (date: Date) => void
}) {
  const update = useUpdateItem(calendarId)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragOverDay, setDragOverDay] = useState<string | null>(null)

  const monthDate = new Date(month + 'T00:00:00')
  const days = monthGridDays(monthDate)
  const itemsByDay = groupItemsByDay(items)

  function handleDrop(day: Date, e: React.DragEvent) {
    e.preventDefault()
    setDragOverDay(null)
    const itemId = e.dataTransfer.getData('text/plain')
    const item = items.find((i) => i.id === itemId)
    if (!item) return
    const timeOfDay = format(new Date(item.scheduled_at), 'HH:mm:ss')
    const scheduled_at = `${format(day, 'yyyy-MM-dd')}T${timeOfDay}`
    update.mutate({ item, changes: { scheduled_at } })
  }

  return (
    <div className="panel overflow-clip border border-line bg-white">
      <div className="grid grid-cols-7 border-b border-line">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <div key={d} className="type-label px-2 py-2 text-center text-muted">
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-px bg-line">
        {days.map((day) => {
          const key = dayKey(day)
          const inMonth = isSameMonth(day, monthDate)
          const today = isToday(day)
          return (
            <div
              key={key}
              onDragOver={(e) => {
                e.preventDefault()
                setDragOverDay(key)
              }}
              onDragLeave={() => setDragOverDay((cur) => (cur === key ? null : cur))}
              onDrop={(e) => handleDrop(day, e)}
              className={cn(
                'min-h-28 min-w-0 p-1.5',
                inMonth ? 'bg-white' : 'bg-canvas',
                dragOverDay === key && 'bg-accent-50 outline-2 -outline-offset-2 outline-ink outline-dashed',
              )}
            >
              <div className="mb-1 flex items-center justify-between">
                <span
                  aria-current={today ? 'date' : undefined}
                  className={cn(
                    'inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums',
                    today ? 'bg-accent font-medium text-ink' : inMonth ? 'text-ink' : 'text-muted',
                  )}
                >
                  {format(day, 'd')}
                </span>
                <button
                  onClick={() => onAddItem(day)}
                  title="Add item"
                  aria-label={`Add item on ${format(day, 'd MMMM')}`}
                  className="flex size-6 items-center justify-center rounded-md text-muted hover:bg-sunk hover:text-ink pointer-coarse:size-9"
                >
                  <Plus className="size-3.5" />
                </button>
              </div>
              <div className="space-y-1">
                {(itemsByDay[key] ?? []).map((item) => {
                  const Icon = TYPE_LOOK[item.content_type].icon
                  const timeLabel = editedTimeIds.has(item.id) ? 'Time' : 'Suggested time'
                  const job = relevantJob(jobsByItem.get(item.id))
                  return (
                    <button
                      key={item.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', item.id)
                        e.dataTransfer.effectAllowed = 'move'
                        setDraggingId(item.id)
                      }}
                      onDragEnd={() => setDraggingId(null)}
                      onClick={() => onSelect(item)}
                      title={`${item.title} · ${timeLabel}: ${format(new Date(item.scheduled_at), 'HH:mm')}`}
                      aria-label={describeItem(item, timeLabel, job)}
                      className={cn(
                        'block w-full rounded-sm px-1.5 py-1 text-left text-xs font-medium transition-[translate,box-shadow] duration-150 hover:-translate-y-px hover:shadow-[0_4px_10px_-4px_rgb(27_26_23/0.35)]',
                        STATUS_STYLES[item.status].tint,
                        PRIORITY_BAR[item.priority],
                        draggingId === item.id && 'opacity-50',
                      )}
                    >
                      <span className="flex items-center gap-1">
                        <Icon className="size-3 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{item.title}</span>
                        <LifecycleBadge stage={item.lifecycle_stage} compact className="mx-0.5" />
                      </span>
                      {job && <JobTag job={job} className="mt-1" />}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
