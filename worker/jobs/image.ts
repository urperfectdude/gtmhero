// Graphic render job. Mirrors the former generate-image Edge Function: renders the selected
// wireframe as it is when the job starts, uploads PNGs at the attempt number reserved once per job
// (so a rerun after a crash overwrites instead of duplicating) and persists rows, item status and
// job completion in one transaction (complete_image_job).
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { resolveOpenAIKey } from '../../supabase/functions/_shared/keys.ts'
import {
  imageStoragePath,
  loadImageInputs,
  removeUploadedImages,
  renderImageSlides,
} from '../../supabase/functions/_shared/imageCore.ts'
import { beginImageJob, type ClaimedJob, completeImageJob } from '../db.ts'
import { log } from '../log.ts'
import { cancelJob, failJob } from './outcome.ts'

export async function runImageJob(admin: SupabaseClient, job: ClaimedJob): Promise<void> {
  if (!job.item_id) return cancelJob(job, 'item_removed', 'Post was removed.')
  const itemId = job.item_id
  let plannedPaths: string[] = []
  try {
    const inputs = await loadImageInputs(admin, job.user_id, itemId, job.payload.slide_index)
    if (inputs.outcome === 'item_gone') return cancelJob(job, 'item_removed', 'Post was removed.')
    if (inputs.outcome === 'skipped') return cancelJob(job, 'skipped', inputs.reason)

    // BYOK: resolved per job, never cached across jobs or users.
    const apiKey = await resolveOpenAIKey(admin, job.user_id)

    const attemptNo = await beginImageJob(job)
    if (attemptNo == null) return cancelJob(job, 'item_removed', 'Post was removed.')
    plannedPaths = inputs.wireframes.map((wf) => imageStoragePath(job.user_id, itemId, attemptNo, wf.slide_index))

    const rendered = await renderImageSlides(admin, apiKey, {
      userId: job.user_id,
      item: inputs.item,
      wireframes: inputs.wireframes,
      feedback: job.payload.feedback,
      attemptNo,
    })

    const result = await completeImageJob(job, rendered)
    if (result === 'ok') {
      log.info('job succeeded', { job_id: job.id, kind: job.kind, slides: rendered.length })
    } else if (result === 'item_gone') {
      await removeUploadedImages(admin, plannedPaths)
      await cancelJob(job, 'item_removed', 'Post was removed.')
    } else {
      // Reaped and possibly reclaimed: the new holder renders to the same reserved paths.
      log.warn('job lost before persisting', { job_id: job.id, kind: job.kind })
    }
  } catch (err) {
    const status = await failJob(job, err)
    // Nothing references this attempt's files once the job is terminally failed.
    if (status === 'failed') await removeUploadedImages(admin, plannedPaths)
  }
}
