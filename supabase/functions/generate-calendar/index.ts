// Generates a full month of calendar items for a calendar row, using the
// user's current business context plus a digest of their past manual edits.
// Replaces any existing items on the calendar (regeneration), then queues an auto wireframe job
// per single_graphic item for the worker (generation-job-queue).
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { chatJSON } from '../_shared/openai.ts'
import { contextToPrompt, getCurrentContext, getEditsDigest } from '../_shared/context.ts'
import { resolveOpenAIKey } from '../_shared/keys.ts'
import { aiErrorResponse } from '../_shared/errors.ts'
import { isOwnReferencePath } from '../_shared/references.ts'
import { effectiveBrandStyleIds, getVisualStyle, type VisualStyleId } from '../_shared/visualStyles.ts'
import { COPY_BUDGET, fitToBudget } from '../_shared/designRules.ts'

interface PlannedItem {
  date: string
  time: string
  title: string
  caption: string
  hashtags: string[]
  content_type: 'single_graphic' | 'carousel' | 'video'
  theme: string
  priority?: string
  headline?: string
  hook?: string
  cta?: string
  visual_style?: string | null
}

/** Never more than 3 consecutive single_graphic posts in the same style (rows in scheduled order):
 * a 4th in a row moves to the next brand style in catalog order, cyclically. */
function limitStyleRuns(
  rows: { scheduled_at: string; content_type: string; visual_style: string | null }[],
  brandIds: VisualStyleId[],
) {
  if (brandIds.length < 2) return
  const graphics = rows
    .filter((r) => r.content_type === 'single_graphic' && r.visual_style)
    .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))
  let run = 0
  let prev: string | null = null
  for (const r of graphics) {
    run = r.visual_style === prev ? run + 1 : 1
    if (run > 3) {
      const idx = brandIds.indexOf(r.visual_style as VisualStyleId)
      r.visual_style = brandIds[(idx + 1) % brandIds.length]
      run = 1
    }
    prev = r.visual_style
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const admin = adminClient()
  let calendarId: string | undefined

  try {
    const user = await requireUser(req, admin)
    const body = (await req.json()) as { calendar_id?: string }
    calendarId = body.calendar_id
    if (!calendarId) return errorResponse('calendar_id is required')

    const { data: calendar, error: calError } = await admin
      .from('calendars')
      .select('*')
      .eq('id', calendarId)
      .eq('user_id', user.id)
      .single()
    if (calError || !calendar) return errorResponse('Calendar not found', 404)

    const apiKey = await resolveOpenAIKey(admin, user.id)

    await admin.from('calendars').update({ status: 'generating' }).eq('id', calendar.id)

    const context = await getCurrentContext(admin, user.id)
    const editsDigest = await getEditsDigest(admin, user.id)
    const brandStyleIds = effectiveBrandStyleIds(context.content)
    const brandStyles = brandStyleIds.map((id) => getVisualStyle(id)!)

    const month = new Date(calendar.month + 'T00:00:00Z')
    const monthName = month.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    const daysInMonth = new Date(month.getUTCFullYear(), month.getUTCMonth() + 1, 0).getDate()
    const approxCount = Math.round((calendar.frequency * daysInMonth) / 7)

    const pi = (calendar.planning_inputs ?? {}) as Record<string, string | undefined>
    const planningLines = [
      pi.product_launches && `PRODUCT LAUNCHES THIS MONTH: ${pi.product_launches}`,
      pi.festivals && `FESTIVALS / OBSERVANCES: ${pi.festivals}`,
      pi.offers && `OFFERS / PROMOTIONS: ${pi.offers}`,
      pi.events && `EVENTS: ${pi.events}`,
      pi.announcements && `IMPORTANT ANNOUNCEMENTS: ${pi.announcements}`,
      pi.topics_to_avoid &&
        `TOPICS TO AVOID: do NOT generate content about any of the following, under any framing: ${pi.topics_to_avoid}`,
    ].filter((line): line is string => Boolean(line))
    const planningBlock = planningLines.length > 0 ? '\n' + planningLines.join('\n') : ''

    const plan = await chatJSON<{ items: PlannedItem[] }>(
      apiKey,
      `You are a social media strategist creating a one-month content calendar.
Return JSON: {"items": [{"date": "YYYY-MM-DD", "time": "HH:MM", "title": "...", "caption": "...", "hashtags": ["..."], "content_type": "single_graphic" | "carousel" | "video", "theme": "...", "priority": "low" | "medium" | "high", "headline": "...", "hook": "...", "cta": "...", "visual_style": "<style id or null>"}]}.
Rules:
- Exactly ${approxCount} items (frequency: ${calendar.frequency} posts/week), all dates inside ${monthName} (${daysInMonth} days).
- Spread items evenly; never two posts on the same day unless frequency > 7/week.
- Suggest engagement-friendly posting times (typically 08:00-10:00, 12:00-13:00, or 17:00-19:00 local time), varied across the month.
- Mostly "single_graphic", roughly 1 in 4 "carousel" (for list/how-to/story content), at most 1 "video".
- Captions: ready-to-post, hook first line, tone matching the brand, 3-6 relevant hashtags.
- If the user gave a brief, every item must clearly serve it (treat anything it says to avoid as a hard constraint). If not, infer the most sensible goal and themes for this month from the business context.
- Weave in observances, holidays and seasonal moments in ${monthName} that genuinely fit this business and its audience/region (skip ones that don't).
- Assign each item a priority ("high" for launches/time-sensitive or goal-critical posts, "low" for filler/evergreen, "medium" otherwise).
- headline is the punchy on-image lead line (distinct from title, the short internal label); hook is the attention-grabbing opening line the caption should build on; cta is the explicit call to action.
- headline: at most 8 words. cta: at most 5 words. Both are used verbatim as on-image copy, so make them short and punchy.
- visual_style: for every "single_graphic" item, pick exactly one id from BRAND VISUAL STYLES below that best fits the post's content. Use null for "carousel" and "video". Never use an id that is not listed.
- Vary styles sensibly across the month when more than one is listed: launches, product and offer posts lean toward Modern SaaS hero; thought leadership and data toward Swiss grid or Brutalist typography; culture, people and story posts toward Collage editorial or Duotone photography; big-idea posts toward Surrealist composition; concept and how-to posts toward 3D objects + illustration (only among the listed styles). Never use the same style more than 3 posts in a row. If the user's past edits show style overrides, lean toward the styles they switched to (only among the listed styles).
BRAND VISUAL STYLES (id: name, best for):
${brandStyles.map((s) => `- ${s.id}: ${s.name}, best for ${s.bestFor}`).join('\n')}`,
      `BUSINESS CONTEXT:\n${contextToPrompt(context.content)}\n
MONTH: ${monthName}
USER'S BRIEF FOR THE MONTH: ${calendar.goal?.trim() || 'none given, infer from the business context'}
THEMES / THINGS TO PUT IN PUBLIC: ${(calendar.themes ?? []).join(', ') || 'none given'}
EXTRA NOTES: ${calendar.notes ?? 'none'}${planningBlock}
${editsDigest ? '\n' + editsDigest : ''}`,
    )

    if (!Array.isArray(plan.items) || plan.items.length === 0) {
      throw new Error('Model returned no items')
    }

    const rows = plan.items.map((item, i) => {
      const contentType = ['single_graphic', 'carousel', 'video'].includes(item.content_type)
        ? item.content_type
        : 'single_graphic'
      // The model can never inject a style outside the brand set.
      const visualStyle =
        contentType === 'single_graphic'
          ? brandStyleIds.includes(item.visual_style as VisualStyleId)
            ? (item.visual_style as VisualStyleId)
            : brandStyleIds[0]
          : null
      const headline = fitToBudget(item.headline ?? '', COPY_BUDGET.headline)
      const cta = fitToBudget(item.cta ?? '', COPY_BUDGET.cta)
      if (headline !== (item.headline ?? '') || cta !== (item.cta ?? '')) {
        console.warn('generate-calendar: trimmed over-budget headline/cta', { headline: item.headline, cta: item.cta })
      }
      return {
        calendar_id: calendar.id,
        scheduled_at: `${item.date}T${(item.time || '09:00').slice(0, 5)}:00`,
        title: item.title,
        caption: item.caption ?? '',
        hashtags: item.hashtags ?? [],
        content_type: contentType,
        theme: item.theme ?? null,
        status: 'suggested',
        priority: (['low', 'medium', 'high'] as const).includes(item.priority as 'low' | 'medium' | 'high')
          ? item.priority
          : 'medium',
        lifecycle_stage: 'draft',
        position: i,
        headline,
        hook: item.hook ?? '',
        cta,
        design_instructions: '',
        visual_style: visualStyle as string | null,
      }
    })
    limitStyleRuns(rows, brandStyleIds)

    // Best-effort: remove reference-image uploads of the items about to be replaced (their
    // item_reference_images rows cascade with the items). Never blocks regeneration.
    try {
      const { data: oldItems } = await admin.from('calendar_items').select('id').eq('calendar_id', calendar.id)
      const ids = (oldItems ?? []).map((i) => i.id)
      if (ids.length > 0) {
        const { data: refs } = await admin
          .from('item_reference_images')
          .select('item_id, storage_path')
          .in('item_id', ids)
          .eq('user_id', user.id)
        // Service-role delete: only exact <user.id>/<item_id>/<uuid>.<ext> paths, never a stored
        // path that could point into another user's folder.
        const paths = (refs ?? [])
          .filter((r) => isOwnReferencePath(user.id, r.item_id, r.storage_path))
          .map((r) => r.storage_path)
        if (paths.length > 0) await admin.storage.from('post-references').remove(paths)
      }
    } catch (e) {
      console.warn('post-references cleanup failed', e)
    }

    // Queued wireframe/graphic jobs for the items about to be replaced never run (best-effort; the
    // calendar_items before-delete trigger is the backstop). Running ones end on their own when they
    // find their item gone (generation-job-queue).
    {
      const { error: cancelError } = await admin
        .from('generation_jobs')
        .update({
          status: 'canceled',
          error_code: 'month_regenerated',
          error_message: 'Month was regenerated.',
          finished_at: new Date().toISOString(),
        })
        .eq('calendar_id', calendar.id)
        .eq('user_id', user.id)
        .eq('status', 'queued')
      if (cancelError) console.warn('generate-calendar: queued job cancel failed', cancelError.message)
    }

    await admin.from('calendar_items').delete().eq('calendar_id', calendar.id)
    const { data: inserted, error: insertError } = await admin
      .from('calendar_items')
      .insert(rows)
      .select('id, content_type')
    if (insertError) throw insertError

    await admin
      .from('calendars')
      .update({ status: 'ready', context_version_id: context.versionId })
      .eq('id', calendar.id)

    // Auto-draft a wireframe for every new single graphic, in the background via the worker queue
    // (billed to the user's own key when the job runs). Never fails the month generation.
    let wireframesQueued = 0
    try {
      const jobs = (inserted ?? [])
        .filter((r) => r.content_type === 'single_graphic')
        .map((r) => ({
          user_id: user.id,
          calendar_id: calendar.id,
          item_id: r.id,
          kind: 'wireframe',
          source: 'auto',
          payload: {},
        }))
      if (jobs.length > 0) {
        const { error } = await admin.from('generation_jobs').insert(jobs)
        if (error) throw error
        wireframesQueued = jobs.length
      }
    } catch (error) {
      console.error('generate-calendar: wireframe enqueue failed', {
        calendar_id: calendar.id,
        error: error instanceof Error ? error.message : (error as { message?: string })?.message ?? String(error),
      })
    }

    return jsonResponse({ inserted: rows.length, wireframes_queued: wireframesQueued })
  } catch (err) {
    if (calendarId) {
      await admin.from('calendars').update({ status: 'failed' }).eq('id', calendarId)
    }
    return aiErrorResponse(err)
  }
})
