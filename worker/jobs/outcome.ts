// Shared failure handling for job handlers: classify, then retry with backoff or fail for good.
import { backoffSeconds, classifyJobError } from '../../supabase/functions/_shared/jobErrors.ts'
import { type ClaimedJob, finishJob } from '../db.ts'
import { config } from '../config.ts'
import { errText, log } from '../log.ts'

/** Finalizes a failed run. Returns the job's new status ('queued' when a retry is scheduled). */
export async function failJob(job: ClaimedJob, err: unknown): Promise<string> {
  if (err instanceof Error && err.message === 'job_lost') {
    log.warn('job lost before finishing', { job_id: job.id, kind: job.kind })
    return 'lost'
  }
  const c = classifyJobError(err)
  const retrying = c.transient && job.attempts < job.max_attempts
  const status = await finishJob(
    job,
    c.transient ? 'retry' : 'failed',
    c.code,
    retrying ? c.message : c.finalMessage,
    backoffSeconds(job.attempts, config.retryBaseSeconds),
  )
  log[status === 'queued' ? 'warn' : 'error']('job attempt failed', {
    job_id: job.id,
    kind: job.kind,
    user_id: job.user_id,
    attempt: job.attempts,
    code: c.code,
    transient: c.transient,
    status,
    error: errText(err),
  })
  return status
}

export async function cancelJob(job: ClaimedJob, code: string, message: string): Promise<void> {
  const status = await finishJob(job, 'canceled', code, message)
  log.info('job canceled', { job_id: job.id, kind: job.kind, code, status })
}
