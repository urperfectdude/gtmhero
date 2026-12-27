import { format, isSameMonth, isToday } from 'date-fns'
import { Plus } from 'lucide-react'
import type { CalendarItem } from '@/lib/types'
import { JobTag, LifecycleBadge, StatusBadge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type { ItemJobs } from './jobQueries'
import { dayKey, groupItemsByDay, monthGridDays, relevantJob, TYPE_LOOK } from './monthDays'

/** The month as a list, for phones, where seven columns cannot show a readable title. Dragging does
 * not work on touch, so rescheduling is through the drawer's date field. */
export function MonthAgenda({
  month,
  items,
  editedTimeIds,
  jobsByItem,
  onSelect,
  onAddItem,
}: {
  month: string
  items: CalendarItem[]
  editedTimeIds: Set<string>
  jobsByItem: Map<string, ItemJobs>
  onSelect: (item: CalendarItem) => void
  onAddItem: (date: Date) => void
}) {
  const monthDate = new Date(month + 'T00:00:00')
  const itemsByDay = groupItemsByDay(items)
  // Days outside the month only when they hold a post, so the list never hides one the grid shows.
  const days = monthGridDays(monthDate).filter((day) => isSameMonth(day, monthDate) || itemsByDay[dayKey(day)])

  return (
    <ol className="panel overflow-clip divide-y divide-line border border-line bg-white">
      {days.map((day) => {
        const key = dayKey(day)
        const today = isToday(day)
        const inMonth = isSameMonth(day, monthDate)
        return (
          <li key={key} className={cn('px-3', !inMonth && 'bg-canvas')}>
            <div className="flex min-h-11 items-center justify-between">
              <h2 aria-current={today ? 'date' : undefined} className={cn('flex items-center gap-2 text-sm', itemsByDay[key] || today ? 'font-medium text-ink' : 'text-muted')}>
                {format(day, inMonth ? 'EEE d' : 'EEE d MMM')}
                {today && <span className="type-label rounded-full bg-accent px-2 py-0.5 text-ink">Today</span>}
              </h2>
              <button
                onClick={() => onAddItem(day)}
                aria-label={`Add item on ${format(day, 'd MMMM')}`}
                className="-mr-3 flex size-11 items-center justify-center text-muted hover:text-ink"
              >
                <Plus className="size-4" />
              </button>
            </div>
            {itemsByDay[key] && (
              <ul className="space-y-2 pb-3">
                {itemsByDay[key].map((item) => {
                  const { icon: Icon, label } = TYPE_LOOK[item.content_type]
                  const job = relevantJob(jobsByItem.get(item.id))
                  return (
                    <li key={item.id}>
                      <button
                        onClick={() => onSelect(item)}
                        className="block w-full rounded-md border border-line p-3 text-left hover:bg-canvas"
                      >
                        <span className="line-clamp-2 text-sm font-medium text-ink">{item.title}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-body">
                          <span>
                            <span className="sr-only">{editedTimeIds.has(item.id) ? 'Time: ' : 'Suggested time: '}</span>
                            {format(new Date(item.scheduled_at), 'HH:mm')}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Icon className="size-3" aria-hidden="true" />
                            {label}
                          </span>
                          <span className={cn(item.priority === 'high' && 'font-medium text-ink')}>
                            {item.priority[0].toUpperCase() + item.priority.slice(1)} priority
                          </span>
                        </span>
                        <span className="mt-2 flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={item.status} />
                          <LifecycleBadge stage={item.lifecycle_stage} />
                          {job && <JobTag job={job} />}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </li>
        )
      })}
    </ol>
  )
}
