// Auto-wireframe job: the same draftWireframe() the generate-wireframe Edge Function uses, fenced by
// the job's lease token. Reads item, style, context and uploads when it runs, not when enqueued.
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { draftWireframe } from '../../supabase/functions/_shared/wireframeCore.ts'
import type { ClaimedJob } from '../db.ts'
import { log } from '../log.ts'
import { cancelJob, failJob } from './outcome.ts'

export async function runWireframeJob(admin: SupabaseClient, job: ClaimedJob): Promise<void> {
  if (!job.item_id) return cancelJob(job, 'item_removed', 'Post was removed.')
  try {
    const result = await draftWireframe(admin, {
      userId: job.user_id,
      itemId: job.item_id,
      job: { id: job.id, token: job.lease_token },
    })
    switch (result.outcome) {
      case 'ok':
        log.info('job succeeded', { job_id: job.id, kind: job.kind })
        return
      case 'item_gone':
        return cancelJob(job, 'item_removed', 'Post was removed.')
      case 'skipped':
        return cancelJob(job, 'skipped', result.reason)
      case 'lost':
        log.warn('job lost before persisting', { job_id: job.id, kind: job.kind })
        return
    }
  } catch (err) {
    await failJob(job, err)
  }
}
