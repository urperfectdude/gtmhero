import { useState } from 'react'
import {
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  isToday,
  startOfMonth,
  startOfWeek,
} from 'date-fns'
import { GalleryHorizontal, Image, Plus, Video } from 'lucide-react'
import type { CalendarItem, ContentType, ItemStatus, Priority } from '@/lib/types'
import { LifecycleBadge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { useUpdateItem } from './queries'
import type { GenerationJob } from '@/lib/types'
import type { ItemJobs } from './jobQueries'
import { JobChip } from './JobStatus'

/** The one job worth showing on a grid chip: running image > running wireframe > queued image >
 * queued wireframe > failed (either). */
function relevantJob(jobs: ItemJobs | undefined): GenerationJob | undefined {
  if (!jobs) return undefined
  const { image, wireframe } = jobs
  return (
    [image, wireframe].find((j) => j?.status === 'running') ??
    [image, wireframe].find((j) => j?.status === 'queued') ??
    [image, wireframe].find((j) => j?.status === 'failed')
  )
}

const TYPE_ICONS: Record<ContentType, typeof Image> = {
  single_graphic: Image,
  carousel: GalleryHorizontal,
  video: Video,
}

const CHIP_STYLES: Record<ItemStatus, string> = {
  suggested: 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200',
  approved: 'bg-blue-100 text-blue-800 hover:bg-blue-200',
  wireframe_ready: 'bg-amber-100 text-amber-800 hover:bg-amber-200',
  generating: 'bg-purple-100 text-purple-800 animate-pulse',
  generated: 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200',
  downloaded: 'bg-emerald-200 text-emerald-900 hover:bg-emerald-300',
  skipped: 'bg-zinc-50 text-zinc-400 line-through',
}

const PRIORITY_BORDER: Record<Priority, string> = {
  high: 'border-l-2 border-l-rose-500',
  medium: 'border-l-2 border-l-zinc-300',
  low: 'border-l-2 border-l-zinc-200',
}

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
  const days = eachDayOfInterval({
    start: startOfWeek(startOfMonth(monthDate), { weekStartsOn: 1 }),
    end: endOfWeek(endOfMonth(monthDate), { weekStartsOn: 1 }),
  })

  const itemsByDay = items.reduce<Record<string, CalendarItem[]>>((acc, item) => {
    const key = format(new Date(item.scheduled_at), 'yyyy-MM-dd')
    ;(acc[key] ??= []).push(item)
    return acc
  }, {})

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
    <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
      <div className="grid grid-cols-7 border-b border-zinc-100">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <div key={d} className="px-2 py-2 text-center text-xs font-semibold text-zinc-400">
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((day) => {
          const key = format(day, 'yyyy-MM-dd')
          const dayItems = itemsByDay[key] ?? []
          const inMonth = isSameMonth(day, monthDate)
          const isDragOver = dragOverDay === key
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
                'group/day min-h-24 border-t border-r border-zinc-100 p-1.5 last:border-r-0',
                !inMonth && 'bg-zinc-50/60',
                isDragOver && 'ring-2 ring-inset ring-brand-300',
              )}
            >
              <div className="mb-1 flex items-center justify-between">
                <span
                  className={cn(
                    'inline-flex size-6 items-center justify-center rounded-full text-xs',
                    isToday(day) ? 'bg-brand-600 font-bold text-white' : inMonth ? 'text-zinc-600' : 'text-zinc-300',
                  )}
                >
                  {format(day, 'd')}
                </span>
                <button
                  onClick={() => onAddItem(day)}
                  title="Add item"
                  aria-label={`Add item on ${key}`}
                  className="rounded p-0.5 text-zinc-300 opacity-0 hover:bg-zinc-100 hover:text-zinc-600 focus:opacity-100 group-hover/day:opacity-100"
                >
                  <Plus className="size-3.5" />
                </button>
              </div>
              <div className="space-y-1">
                {dayItems.map((item) => {
                  const Icon = TYPE_ICONS[item.content_type]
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
                      className={cn(
                        'flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left text-[11px] font-medium transition-colors',
                        CHIP_STYLES[item.status],
                        PRIORITY_BORDER[item.priority],
                        draggingId === item.id && 'opacity-50',
                      )}
                    >
                      <Icon className="size-3 shrink-0" />
                      <span className="truncate">{item.title}</span>
                      {job && <JobChip job={job} className="ml-auto" />}
                      <LifecycleBadge stage={item.lifecycle_stage} compact className={cn('shrink-0', !job && 'ml-auto')} />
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
