import { eachDayOfInterval, endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from 'date-fns'
import { GalleryHorizontal, Image, Video, type LucideIcon } from 'lucide-react'
import { LIFECYCLE_STYLES, jobLook, STATUS_STYLES } from '@/components/ui/badge-styles'
import type { CalendarItem, ContentType, GenerationJob } from '@/lib/types'
import type { ItemJobs } from './jobQueries'

// Shared by the month grid (from md) and the agenda list (phones), so both show the same posts.

export const TYPE_LOOK: Record<ContentType, { icon: LucideIcon; label: string }> = {
  single_graphic: { icon: Image, label: 'Single graphic' },
  carousel: { icon: GalleryHorizontal, label: 'Carousel' },
  video: { icon: Video, label: 'Video' },
}

/** Every day the grid shows: whole weeks from Monday, including days outside the month. */
export function monthGridDays(monthDate: Date): Date[] {
  return eachDayOfInterval({
    start: startOfWeek(startOfMonth(monthDate), { weekStartsOn: 1 }),
    end: endOfWeek(endOfMonth(monthDate), { weekStartsOn: 1 }),
  })
}

export const dayKey = (day: Date) => format(day, 'yyyy-MM-dd')

export function groupItemsByDay(items: CalendarItem[]): Record<string, CalendarItem[]> {
  return items.reduce<Record<string, CalendarItem[]>>((acc, item) => {
    ;(acc[dayKey(new Date(item.scheduled_at))] ??= []).push(item)
    return acc
  }, {})
}

/** The one job worth showing on a post: running image > running wireframe > queued image >
 * queued wireframe > failed (either). */
export function relevantJob(jobs: ItemJobs | undefined): GenerationJob | undefined {
  if (!jobs) return undefined
  const { image, wireframe } = jobs
  return (
    [image, wireframe].find((j) => j?.status === 'running') ??
    [image, wireframe].find((j) => j?.status === 'queued') ??
    [image, wireframe].find((j) => j?.status === 'failed')
  )
}

/** Everything a grid chip shows by colour, shape or position, in words. */
export function describeItem(item: CalendarItem, timeLabel: string, job: GenerationJob | undefined): string {
  const look = job && jobLook(job)
  return [
    item.title,
    TYPE_LOOK[item.content_type].label,
    `${timeLabel}: ${format(new Date(item.scheduled_at), 'HH:mm')}`,
    `Status: ${STATUS_STYLES[item.status].label}`,
    `Stage: ${LIFECYCLE_STYLES[item.lifecycle_stage].label}`,
    `Priority: ${item.priority}`,
    look && `Job: ${look.full}`,
  ]
    .filter(Boolean)
    .join(', ')
}
