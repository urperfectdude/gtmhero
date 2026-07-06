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
import { GalleryHorizontal, Image, Video } from 'lucide-react'
import type { CalendarItem, ContentType, ItemStatus } from '@/lib/types'
import { cn } from '@/lib/utils'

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

export function MonthGrid({
  month,
  items,
  onSelect,
}: {
  month: string
  items: CalendarItem[]
  onSelect: (item: CalendarItem) => void
}) {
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
          return (
            <div
              key={key}
              className={cn(
                'min-h-24 border-t border-r border-zinc-100 p-1.5 last:border-r-0',
                !inMonth && 'bg-zinc-50/60',
              )}
            >
              <span
                className={cn(
                  'mb-1 inline-flex size-6 items-center justify-center rounded-full text-xs',
                  isToday(day) ? 'bg-brand-600 font-bold text-white' : inMonth ? 'text-zinc-600' : 'text-zinc-300',
                )}
              >
                {format(day, 'd')}
              </span>
              <div className="space-y-1">
                {dayItems.map((item) => {
                  const Icon = TYPE_ICONS[item.content_type]
                  return (
                    <button
                      key={item.id}
                      onClick={() => onSelect(item)}
                      title={`${item.title} — ${format(new Date(item.scheduled_at), 'HH:mm')}`}
                      className={cn(
                        'flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left text-[11px] font-medium transition-colors',
                        CHIP_STYLES[item.status],
                      )}
                    >
                      <Icon className="size-3 shrink-0" />
                      <span className="truncate">{item.title}</span>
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
