// Produces an ASCII wireframe (plus graphic_prompt/alt_text) for a
// single_graphic item's graphic, so the user can approve/adjust the layout
// cheaply before any image generation. Regeneration passes the previous
// wireframe + user feedback. Carousels are text-only and use
// generate-carousel instead (see the 422 guard in wireframeCore).
// The prompt and persistence live in _shared/wireframeCore.ts, shared with the worker's
// auto-wireframe jobs. Manual calls stay synchronous but respect the job queue: they cancel a
// queued auto job for the item (manual jumps the queue) and refuse while a wireframe job is running
// or a graphic job is queued/running (generation-job-queue).
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { aiErrorResponse } from '../_shared/errors.ts'
import { draftWireframe } from '../_shared/wireframeCore.ts'

const GRAPHIC_ACTIVE = 'Wait for the queued graphic to finish or cancel it to edit the layout.'
const WIREFRAME_RUNNING = 'A wireframe is already being drafted for this post.'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const admin = adminClient()

  try {
    const user = await requireUser(req, admin)
    const body = (await req.json()) as { item_id?: string; feedback?: string }
    if (!body.item_id) return errorResponse('item_id is required')

    // Queue guard (ownership-scoped: only the caller's own jobs are considered).
    const { data: activeJobs, error: jobsError } = await admin
      .from('generation_jobs')
      .select('id, kind, status')
      .eq('item_id', body.item_id)
      .eq('user_id', user.id)
      .in('status', ['queued', 'running'])
    if (jobsError) throw jobsError
    for (const job of activeJobs ?? []) {
      if (job.kind === 'image') return errorResponse(GRAPHIC_ACTIVE, 409, 'job_active')
      if (job.status === 'running') return errorResponse(WIREFRAME_RUNNING, 409, 'job_active')
      const { data: canceled, error: cancelError } = await admin
        .from('generation_jobs')
        .update({
          status: 'canceled',
          error_code: 'replaced_by_manual',
          error_message: 'Replaced by a manual wireframe.',
          finished_at: new Date().toISOString(),
        })
        .eq('id', job.id)
        .eq('status', 'queued')
        .select('id')
      if (cancelError) throw cancelError
      // The worker claimed it between our read and the cancel.
      if ((canceled ?? []).length === 0) return errorResponse(WIREFRAME_RUNNING, 409, 'job_active')
    }

    const result = await draftWireframe(admin, { userId: user.id, itemId: body.item_id, feedback: body.feedback })
    switch (result.outcome) {
      case 'ok':
        return jsonResponse({ generations: result.generations })
      case 'item_gone':
        return errorResponse('Item not found', 404)
      case 'skipped':
        return errorResponse(result.reason, 422)
      default:
        return errorResponse('Could not save the wireframe. Try again.', 500)
    }
  } catch (err) {
    return aiErrorResponse(err)
  }
})
