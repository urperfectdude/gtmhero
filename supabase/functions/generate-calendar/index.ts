// Generates a full month of calendar items for a calendar row, using the
// user's current business context plus a digest of their past manual edits.
// Replaces any existing items on the calendar (regeneration).
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { chatJSON } from '../_shared/openai.ts'
import { contextToPrompt, getCurrentContext, getEditsDigest } from '../_shared/context.ts'
import { resolveOpenAIKey } from '../_shared/keys.ts'
import { aiErrorResponse } from '../_shared/errors.ts'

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
        `TOPICS TO AVOID — do NOT generate content about any of the following, under any framing: ${pi.topics_to_avoid}`,
    ].filter((line): line is string => Boolean(line))
    const planningBlock = planningLines.length > 0 ? '\n' + planningLines.join('\n') : ''

    const plan = await chatJSON<{ items: PlannedItem[] }>(
      apiKey,
      `You are a social media strategist creating a one-month content calendar.
Return JSON: {"items": [{"date": "YYYY-MM-DD", "time": "HH:MM", "title": "...", "caption": "...", "hashtags": ["..."], "content_type": "single_graphic" | "carousel" | "video", "theme": "...", "priority": "low" | "medium" | "high", "headline": "...", "hook": "...", "cta": "..."}]}.
Rules:
- Exactly ${approxCount} items (frequency: ${calendar.frequency} posts/week), all dates inside ${monthName} (${daysInMonth} days).
- Spread items evenly; never two posts on the same day unless frequency > 7/week.
- Suggest engagement-friendly posting times (typically 08:00-10:00, 12:00-13:00, or 17:00-19:00 local time), varied across the month.
- Mostly "single_graphic", roughly 1 in 4 "carousel" (for list/how-to/story content), at most 1 "video".
- Captions: ready-to-post, hook first line, tone matching the brand, 3-6 relevant hashtags.
- Every item must clearly serve the monthly goal and draw on the given themes.
- Assign each item a priority ("high" for launches/time-sensitive or goal-critical posts, "low" for filler/evergreen, "medium" otherwise).
- headline is the punchy on-image lead line (distinct from title, the short internal label); hook is the attention-grabbing opening line the caption should build on; cta is the explicit call to action.`,
      `BUSINESS CONTEXT:\n${contextToPrompt(context.content)}\n
MONTH: ${monthName}
MONTHLY GOAL: ${calendar.goal}
THEMES / THINGS TO PUT IN PUBLIC: ${(calendar.themes ?? []).join(', ') || 'none given'}
EXTRA NOTES: ${calendar.notes ?? 'none'}${planningBlock}
${editsDigest ? '\n' + editsDigest : ''}`,
    )

    if (!Array.isArray(plan.items) || plan.items.length === 0) {
      throw new Error('Model returned no items')
    }

    const rows = plan.items.map((item, i) => ({
      calendar_id: calendar.id,
      scheduled_at: `${item.date}T${(item.time || '09:00').slice(0, 5)}:00`,
      title: item.title,
      caption: item.caption ?? '',
      hashtags: item.hashtags ?? [],
      content_type: ['single_graphic', 'carousel', 'video'].includes(item.content_type)
        ? item.content_type
        : 'single_graphic',
      theme: item.theme ?? null,
      status: 'suggested',
      priority: (['low', 'medium', 'high'] as const).includes(item.priority as 'low' | 'medium' | 'high')
        ? item.priority
        : 'medium',
      lifecycle_stage: 'draft',
      position: i,
      headline: item.headline ?? '',
      hook: item.hook ?? '',
      cta: item.cta ?? '',
      design_instructions: '',
    }))

    await admin.from('calendar_items').delete().eq('calendar_id', calendar.id)
    const { error: insertError } = await admin.from('calendar_items').insert(rows)
    if (insertError) throw insertError

    await admin
      .from('calendars')
      .update({ status: 'ready', context_version_id: context.versionId })
      .eq('id', calendar.id)

    return jsonResponse({ inserted: rows.length })
  } catch (err) {
    if (calendarId) {
      await admin.from('calendars').update({ status: 'failed' }).eq('id', calendarId)
    }
    return aiErrorResponse(err)
  }
})
