// generation-job-queue: status card for the drawer. The compact grid indicator is JobTag in ui/badge.
import { Clock, RotateCcw, X } from 'lucide-react'
import type { GenerationJob } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { Tooltip } from '@/components/ui/tooltip'
import { OpenAIKeyGateBanner } from '@/components/ui/openai-key-gate-banner'
import { NO_OPENAI_KEY_CODE } from '@/lib/aiGate'
import { jobStatusLabel } from './jobQueries'

/** Drawer card for the item's active or failed job: live status, queue position, Cancel / Retry. */
export function JobStatusCard({
  job,
  jobs,
  onCancel,
  onRetry,
  cancelPending,
  retryPending,
  retryIsPrimary,
  error,
}: {
  job: GenerationJob
  jobs: GenerationJob[]
  onCancel: () => void
  onRetry: () => void
  cancelPending?: boolean
  retryPending?: boolean
  /** True when Retry is the drawer's next step. */
  retryIsPrimary?: boolean
  error?: string | null
}) {
  const label = jobStatusLabel(job, jobs)
  const what = job.kind === 'wireframe' ? 'Wireframe draft' : 'Graphic'

  if (job.status === 'failed') {
    return (
      <Notice
        tone="danger"
        title={`${what} failed`}
        action={
          <Button size="sm" variant={retryIsPrimary ? 'primary' : 'secondary'} loading={retryPending} onClick={onRetry}>
            <RotateCcw className="size-3.5" />
            Retry
          </Button>
        }
      >
        {job.error_code === NO_OPENAI_KEY_CODE ? <OpenAIKeyGateBanner className="mt-2" /> : <p>{label}</p>}
        {error && <p className="mt-1">{error}</p>}
      </Notice>
    )
  }

  const running = job.status === 'running'
  return (
    <Notice
      tone={running ? 'busy' : 'neutral'}
      icon={running ? undefined : Clock}
      action={
        running ? (
          <Tooltip label="Running jobs cannot be canceled." align="end">
            <Button size="sm" variant="ghost" disabled aria-label="Cancel (running jobs cannot be canceled)">
              <X className="size-3.5" />
              Cancel
            </Button>
          </Tooltip>
        ) : (
          <Button size="sm" variant="secondary" loading={cancelPending} onClick={onCancel}>
            <X className="size-3.5" />
            Cancel
          </Button>
        )
      }
    >
      <p>
        {what}: {label}
      </p>
      {error && <p className="mt-1 text-danger">{error}</p>}
    </Notice>
  )
}
