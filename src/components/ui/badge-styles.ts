import { CircleAlert, Clock, LoaderCircle, type LucideIcon } from 'lucide-react'
import type { GenerationJob, GenerationJobKind, ItemStatus, LifecycleStage } from '@/lib/types'

// The single source for the status looks. The systems differ by shape as well as colour:
// pipeline status is a round tinted pill, lifecycle a square white tag with a dot, and a
// generation job a mono tag with an icon.

/** `tint` also fills the calendar chip. */
export const STATUS_STYLES: Record<ItemStatus, { label: string; tint: string }> = {
  suggested: { label: 'Suggested', tint: 'bg-sunk text-ink' },
  approved: { label: 'Approved', tint: 'bg-info-bg text-info' },
  wireframe_ready: { label: 'Wireframe ready', tint: 'bg-warn-bg text-warn' },
  generating: { label: 'Generating…', tint: 'bg-busy-bg text-busy' },
  generated: { label: 'Generated', tint: 'bg-ok-bg text-ok' },
  downloaded: { label: 'Downloaded', tint: 'bg-ok text-white' },
  skipped: { label: 'Skipped', tint: 'bg-canvas text-muted line-through' },
}

export const LIFECYCLE_STYLES: Record<LifecycleStage, { label: string; dot: string; text?: string }> = {
  idea: { label: 'Idea', dot: 'border-[1.5px] border-ink bg-white' },
  draft: { label: 'Draft', dot: 'bg-[#6b6b70]' },
  generated: { label: 'Generated', dot: 'bg-[#0e7490]' },
  reviewed: { label: 'Reviewed', dot: 'bg-[#c2410c]' },
  approved: { label: 'Approved', dot: 'bg-info' },
  published: { label: 'Published', dot: 'bg-ok' },
  archived: { label: 'Archived', dot: 'border-[1.5px] border-control bg-white', text: 'text-muted' },
}

type ShownJobStatus = 'queued' | 'running' | 'failed'

const JOB_STYLES: Record<ShownJobStatus, { icon: LucideIcon; tint: string; spin?: boolean }> = {
  queued: { icon: Clock, tint: 'bg-white text-body ring-1 ring-inset ring-line' },
  running: { icon: LoaderCircle, tint: 'bg-busy-bg text-busy ring-1 ring-inset ring-busy/30', spin: true },
  failed: { icon: CircleAlert, tint: 'bg-danger-bg text-danger ring-1 ring-inset ring-danger/30' },
}

const RUNNING_TEXT: Record<GenerationJobKind, { short: string; full: string }> = {
  wireframe: { short: 'Drafting', full: 'Drafting wireframe' },
  image: { short: 'Rendering', full: 'Rendering graphic' },
}

/** Look and words for a job tag, or null for finished jobs, which show nothing. */
export function jobLook(job: GenerationJob) {
  if (job.status !== 'queued' && job.status !== 'running' && job.status !== 'failed') return null
  const text =
    job.status === 'running'
      ? RUNNING_TEXT[job.kind]
      : job.status === 'queued'
        ? { short: 'Queued', full: 'Queued' }
        : { short: 'Failed', full: 'Failed' }
  return { ...JOB_STYLES[job.status], ...text }
}
