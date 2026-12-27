// generation-job-queue: compact job indicator for the month grid and the status card for the drawer.
import { CircleAlert, Clock, LoaderCircle, RotateCcw, X } from 'lucide-react'
import type { GenerationJob } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { OpenAIKeyGateBanner } from '@/components/ui/openai-key-gate-banner'
import { NO_OPENAI_KEY_CODE } from '@/lib/aiGate'
import { cn } from '@/lib/utils'
import { jobStatusLabel } from './jobQueries'

const CHIP_TEXT = {
  queued: { short: 'Queued', full: { wireframe: 'Queued', image: 'Queued' } },
  running: { short: { wireframe: 'Drafting', image: 'Rendering' }, full: { wireframe: 'Drafting wireframe', image: 'Rendering graphic' } },
  failed: { short: 'Failed', full: { wireframe: 'Failed', image: 'Failed' } },
} as const

/** Grid indicator. Shows nothing for succeeded/canceled jobs (they are not in the cache anyway). */
export function JobChip({ job, className }: { job: GenerationJob; className?: string }) {
  if (job.status !== 'queued' && job.status !== 'running' && job.status !== 'failed') return null
  const full = CHIP_TEXT[job.status].full[job.kind]
  const short =
    job.status === 'running' ? CHIP_TEXT.running.short[job.kind] : CHIP_TEXT[job.status].short
  const Icon = job.status === 'running' ? LoaderCircle : job.status === 'failed' ? CircleAlert : Clock
  return (
    <span
      title={full}
      aria-label={full}
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-px text-[9px] font-semibold',
        job.status === 'queued' && 'bg-zinc-200 text-zinc-700',
        job.status === 'running' && 'animate-pulse bg-purple-200 text-purple-800',
        job.status === 'failed' && 'bg-red-100 text-red-700',
        className,
      )}
    >
      <Icon className={cn('size-2.5', job.status === 'running' && 'animate-spin')} />
      {short}
    </span>
  )
}

/** Drawer card for the item's active or failed job: live status, queue position, Cancel / Retry. */
export function JobStatusCard({
  job,
  jobs,
  onCancel,
  onRetry,
  cancelPending,
  retryPending,
  error,
}: {
  job: GenerationJob
  jobs: GenerationJob[]
  onCancel: () => void
  onRetry: () => void
  cancelPending?: boolean
  retryPending?: boolean
  error?: string | null
}) {
  const label = jobStatusLabel(job, jobs)
  const what = job.kind === 'wireframe' ? 'Wireframe draft' : 'Graphic'

  if (job.status === 'failed') {
    return (
      <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3" role="status">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-red-800">
          <CircleAlert className="size-3.5" />
          {what} failed
        </p>
        {job.error_code === NO_OPENAI_KEY_CODE ? (
          <OpenAIKeyGateBanner />
        ) : (
          <p className="text-xs text-red-700">{label}</p>
        )}
        <Button size="sm" variant="secondary" loading={retryPending} onClick={onRetry}>
          <RotateCcw className="size-3.5" />
          Retry
        </Button>
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
    )
  }

  const running = job.status === 'running'
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3',
        running ? 'border-purple-200 bg-purple-50' : 'border-zinc-200 bg-zinc-50',
      )}
      role="status"
      aria-live="polite"
    >
      <p className={cn('flex items-center gap-1.5 text-xs font-medium', running ? 'text-purple-700' : 'text-zinc-700')}>
        {running ? <LoaderCircle className="size-3.5 animate-spin" /> : <Clock className="size-3.5" />}
        <span>
          {what}: {label}
        </span>
      </p>
      {running ? (
        <Tooltip label="Running jobs cannot be canceled.">
          <Button size="sm" variant="ghost" disabled aria-label="Cancel (running jobs cannot be canceled)">
            <X className="size-3.5" />
            Cancel
          </Button>
        </Tooltip>
      ) : (
        <Button size="sm" variant="ghost" loading={cancelPending} onClick={onCancel}>
          <X className="size-3.5" />
          Cancel
        </Button>
      )}
      {error && <p className="w-full text-xs text-red-600">{error}</p>}
    </div>
  )
}
