// Produces ASCII wireframes for a calendar item's graphic (one per carousel
// slide) so the user can approve/adjust the layout cheaply before any image
// generation. Regeneration passes the previous wireframe + user feedback.
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { chatJSON } from '../_shared/openai.ts'
import { contextToPrompt, getCurrentContext } from '../_shared/context.ts'
import { resolveOpenAIKey } from '../_shared/keys.ts'
import { aiErrorResponse } from '../_shared/errors.ts'

const CAROUSEL_SLIDES = 5

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const admin = adminClient()

  try {
    const user = await requireUser(req, admin)
    const body = (await req.json()) as { item_id?: string; feedback?: string }
    if (!body.item_id) return errorResponse('item_id is required')

    const { data: item, error: itemError } = await admin
      .from('calendar_items')
      .select('*, calendars!inner(user_id, goal)')
      .eq('id', body.item_id)
      .eq('calendars.user_id', user.id)
      .single()
    if (itemError || !item) return errorResponse('Item not found', 404)
    if (item.content_type === 'video') {
      return errorResponse('Video generation is coming soon.', 422)
    }

    const apiKey = await resolveOpenAIKey(admin, user.id)

    const context = await getCurrentContext(admin, user.id)
    const slideCount = item.content_type === 'carousel' ? CAROUSEL_SLIDES : 1

    // Previous selected wireframe (if any) for regeneration context.
    const { data: previous } = await admin
      .from('item_generations')
      .select('attempt_no, slide_index, wireframe_text')
      .eq('item_id', item.id)
      .eq('kind', 'wireframe')
      .eq('is_selected', true)
      .order('slide_index')

    const previousBlock =
      previous && previous.length > 0 && body.feedback
        ? `\nPREVIOUS WIREFRAME (revise it according to the feedback):\n${previous
            .map((p) => `--- slide ${p.slide_index + 1} ---\n${p.wireframe_text}`)
            .join('\n')}\nUSER FEEDBACK: ${body.feedback}`
        : ''

    const result = await chatJSON<{ slides: { ascii: string }[] }>(
      apiKey,
      `You design social media graphics as ASCII wireframes for user approval before image generation.
Return JSON: {"slides": [{"ascii": "..."}]} with exactly ${slideCount} slide(s).
Each wireframe is a square-ish ASCII box (max ~44 chars wide, ~22 lines) drawn with +,-,| borders showing the layout zones AND the final on-image copy, e.g.:
+------------------------------------------+
|  [LOGO]                       @handle    |
|                                          |
|      BIG HEADLINE TEXT HERE              |
|      subheadline supporting line         |
|                                          |
|   [ VISUAL: describe the image/icon ]    |
|                                          |
|   > CTA text here                        |
|  brand footer bar ______________________ |
+------------------------------------------+
Zones in [BRACKETS] describe visuals; plain text is literal on-image copy. Keep copy punchy and on-brand. For carousels: slide 1 = hook, middle slides = value, last slide = CTA.`,
      `BUSINESS CONTEXT:\n${contextToPrompt(context.content)}\n
POST TITLE: ${item.title}
POST CAPTION: ${item.caption}
THEME: ${item.theme ?? ''}
FORMAT: ${item.content_type}${previousBlock}`,
    )

    if (!Array.isArray(result.slides) || result.slides.length === 0) {
      throw new Error('Model returned no wireframe slides')
    }

    const { data: lastAttempt } = await admin
      .from('item_generations')
      .select('attempt_no')
      .eq('item_id', item.id)
      .eq('kind', 'wireframe')
      .order('attempt_no', { ascending: false })
      .limit(1)
      .maybeSingle()
    const attemptNo = (lastAttempt?.attempt_no ?? 0) + 1

    await admin
      .from('item_generations')
      .update({ is_selected: false })
      .eq('item_id', item.id)
      .eq('kind', 'wireframe')

    const { data: inserted, error: insertError } = await admin
      .from('item_generations')
      .insert(
        result.slides.map((slide, i) => ({
          item_id: item.id,
          kind: 'wireframe',
          attempt_no: attemptNo,
          slide_index: i,
          wireframe_text: slide.ascii,
          user_feedback: body.feedback ?? null,
          is_selected: true,
        })),
      )
      .select('*')
    if (insertError) throw insertError

    await admin.from('calendar_items').update({ status: 'wireframe_ready' }).eq('id', item.id)

    return jsonResponse({ generations: inserted })
  } catch (err) {
    return aiErrorResponse(err)
  }
})
