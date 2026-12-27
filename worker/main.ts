// gtmhero generation worker (generation-job-queue). Processes public.generation_jobs: automatic
// wireframe drafts and graphic renders, billed to each job owner's own OpenAI key (BYOK).
//
// Approved stack exception (see CLAUDE.md): this is the one long-running process outside Supabase.
// Supabase remains the only DB/Auth/Storage/Realtime, OpenAI the only AI provider.
//
// Pickup: LISTEN generation_jobs (near-instant) + polling (covers missed notifications and jobs
// queued while the worker was down). Stale leases are reaped on an interval. SIGTERM/SIGINT stop
// claiming, wait for in-flight jobs up to the grace period, then release the rest back to the queue.
import { config } from './config.ts'
import { finishJob, reapStaleJobs, sql } from './db.ts'
import { Lane } from './lane.ts'
import { errText, log } from './log.ts'
import { adminClient } from '../supabase/functions/_shared/supabase.ts'
import { runWireframeJob } from './jobs/wireframe.ts'
import { runImageJob } from './jobs/image.ts'

const admin = adminClient()

const lanes = {
  wireframe: new Lane('wireframe', config.wireframeConcurrency, config.wireframePerUser, (job) =>
    runWireframeJob(admin, job)),
  // Per-user image concurrency is fixed at 1: one user's graphics render strictly in order.
  image: new Lane('image', config.imageConcurrency, 1, (job) => runImageJob(admin, job)),
}
const allLanes = Object.values(lanes)
const pumpAll = () => allLanes.forEach((lane) => void lane.pump())

async function reap() {
  try {
    const n = await reapStaleJobs(config.retryBaseSeconds)
    if (n > 0) log.warn('reaped stale jobs', { count: n })
  } catch (err) {
    log.error('reap failed', { error: errText(err) })
  }
}

log.info('worker starting', {
  worker_id: config.workerId,
  image_concurrency: config.imageConcurrency,
  wireframe_concurrency: config.wireframeConcurrency,
  wireframe_per_user: config.wireframePerUser,
  lease_seconds: config.leaseSeconds,
})

const listener = await sql.listen(
  'generation_jobs',
  (kind) => {
    const lane = lanes[kind as keyof typeof lanes]
    if (lane) void lane.pump()
  },
  () => pumpAll(), // (re)connected: catch up on anything missed
)

await reap()
pumpAll()
const pollTimer = setInterval(pumpAll, config.pollSeconds * 1000)
const reapTimer = setInterval(() => void reap().then(pumpAll), config.reapSeconds * 1000)

let shuttingDown = false
async function shutdown(signal: string) {
  if (shuttingDown) return
  shuttingDown = true
  log.info('shutting down', { signal })
  for (const lane of allLanes) lane.stopping = true
  clearInterval(pollTimer)
  clearInterval(reapTimer)
  try {
    await listener.unlisten()
  } catch (err) {
    log.warn('unlisten failed', { error: errText(err) })
  }

  const inFlight = allLanes.flatMap((lane) => [...lane.inFlight.values()])
  if (inFlight.length > 0) {
    log.info('waiting for in-flight jobs', { count: inFlight.length, grace_seconds: config.shutdownGraceSeconds })
    await Promise.race([
      Promise.allSettled(inFlight.map((f) => f.done)),
      new Promise((r) => setTimeout(r, config.shutdownGraceSeconds * 1000)),
    ])
  }
  // Anything still running goes back to the queue (attempt not counted, item status restored).
  for (const lane of allLanes) {
    for (const { job } of lane.inFlight.values()) {
      try {
        const status = await finishJob(job, 'release', null, null)
        log.info('job released', { job_id: job.id, kind: job.kind, status })
      } catch (err) {
        log.error('release failed (the reaper will recover it)', { job_id: job.id, error: errText(err) })
      }
    }
  }
  await sql.end({ timeout: 5 })
  log.info('worker stopped')
  Deno.exit(0)
}

Deno.addSignalListener('SIGTERM', () => void shutdown('SIGTERM'))
Deno.addSignalListener('SIGINT', () => void shutdown('SIGINT'))
