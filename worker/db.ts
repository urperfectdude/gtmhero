// Direct Postgres connection (postgres.js) for LISTEN and the job-lifecycle SQL functions from
// migration 20260711000001_generation_job_queue.sql. All state transitions are fenced by the
// lease_token returned from claim_generation_job.
import postgres from 'postgres'
import { config } from './config.ts'

export const sql = postgres(config.databaseUrl, {
  max: 6,
  idle_timeout: 30,
  connection: { application_name: 'gtmhero-worker' },
  onnotice: () => {},
})

export type JobKind = 'wireframe' | 'image'

export interface ClaimedJob {
  id: string
  user_id: string
  calendar_id: string | null
  item_id: string | null
  kind: JobKind
  source: string
  payload: { slide_index?: number; feedback?: string }
  attempts: number
  max_attempts: number
  lease_token: string
}

export type FinishOutcome = 'retry' | 'failed' | 'canceled' | 'release'

export async function claimJob(kind: JobKind, perUser: number, global: number): Promise<ClaimedJob | null> {
  const rows = await sql<ClaimedJob[]>`
    select id, user_id, calendar_id, item_id, kind, source, payload, attempts, max_attempts, lease_token
      from claim_generation_job(${kind}, ${config.workerId}, ${perUser}, ${global}, ${config.leaseSeconds})`
  return rows[0] ?? null
}

export async function heartbeat(job: ClaimedJob): Promise<boolean> {
  const [row] = await sql<{ ok: boolean }[]>`
    select heartbeat_generation_job(${job.id}, ${job.lease_token}, ${config.leaseSeconds}) as ok`
  return row.ok
}

/** Reserved attempt_no, or null when the item is gone / no longer owned. Throws "job_lost". */
export async function beginImageJob(job: ClaimedJob): Promise<number | null> {
  const [row] = await sql<{ n: number | null }[]>`select begin_image_job(${job.id}, ${job.lease_token}) as n`
  return row.n
}

export async function completeImageJob(
  job: ClaimedJob,
  rows: { slide_index: number; storage_path: string; alt_text: string | null; visual_style: string }[],
): Promise<'ok' | 'item_gone' | 'lost'> {
  const [row] = await sql<{ r: 'ok' | 'item_gone' | 'lost' }[]>`
    select complete_image_job(${job.id}, ${job.lease_token}, ${sql.json(rows)}) as r`
  return row.r
}

/** Returns the job's new status ('queued' | 'failed' | 'canceled') or 'lost' if the lease was lost. */
export async function finishJob(
  job: ClaimedJob,
  outcome: FinishOutcome,
  code: string | null,
  message: string | null,
  retrySeconds = 0,
): Promise<string> {
  const [row] = await sql<{ s: string }[]>`
    select finish_generation_job(${job.id}, ${job.lease_token}, ${outcome}, ${code}, ${message}, ${retrySeconds}) as s`
  return row.s
}

export async function reapStaleJobs(backoffSeconds = 30): Promise<number> {
  const [row] = await sql<{ n: number }[]>`select reap_stale_generation_jobs(${backoffSeconds}) as n`
  return row.n
}
