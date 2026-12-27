// A lane processes one job kind with a fixed number of local slots. Claiming is done by the
// claim_generation_job SQL function, which enforces the per-user and global caps across all
// workers; slots only bound this process's own concurrency.
import { claimJob, type ClaimedJob, heartbeat, type JobKind } from './db.ts'
import { config } from './config.ts'
import { errText, log } from './log.ts'

export type JobHandler = (job: ClaimedJob) => Promise<void>

interface InFlight {
  job: ClaimedJob
  done: Promise<void>
}

export class Lane {
  readonly inFlight = new Map<string, InFlight>()
  stopping = false
  private pumping = false
  private again = false

  constructor(
    readonly kind: JobKind,
    readonly slots: number,
    readonly perUser: number,
    private readonly handler: JobHandler,
  ) {}

  /** Claims jobs until the lane is full or nothing is claimable. Safe to call concurrently. */
  async pump(): Promise<void> {
    if (this.pumping) {
      this.again = true
      return
    }
    this.pumping = true
    try {
      do {
        this.again = false
        while (!this.stopping && this.inFlight.size < this.slots) {
          const job = await claimJob(this.kind, this.perUser, this.slots)
          if (!job) break
          this.start(job)
        }
      } while (this.again && !this.stopping)
    } catch (err) {
      log.error('claim failed', { kind: this.kind, error: errText(err) })
    } finally {
      this.pumping = false
    }
  }

  private start(job: ClaimedJob) {
    const started = Date.now()
    log.info('job started', { job_id: job.id, kind: job.kind, user_id: job.user_id, attempt: job.attempts })
    const beat = setInterval(() => {
      heartbeat(job)
        .then((ok) => {
          if (!ok) log.warn('lease lost', { job_id: job.id, kind: job.kind })
        })
        .catch((err) => log.warn('heartbeat failed', { job_id: job.id, error: errText(err) }))
    }, config.heartbeatSeconds * 1000)

    const done = this.handler(job)
      .catch((err) => log.error('job handler crashed', { job_id: job.id, kind: job.kind, error: errText(err) }))
      .finally(() => {
        clearInterval(beat)
        this.inFlight.delete(job.id)
        log.info('job ended', { job_id: job.id, kind: job.kind, ms: Date.now() - started })
        if (!this.stopping) void this.pump()
      })
    this.inFlight.set(job.id, { job, done })
  }
}
