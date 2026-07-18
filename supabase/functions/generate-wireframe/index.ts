// Produces an ASCII wireframe (plus graphic_prompt/alt_text) for a
// single_graphic item's graphic, so the user can approve/adjust the layout
// cheaply before any image generation. Regeneration passes the previous
// wireframe + user feedback. Carousels are text-only and use
// generate-carousel instead (see the 422 guard below).
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { chatJSON } from '../_shared/openai.ts'
import { contextToPrompt, getCurrentContext } from '../_shared/context.ts'
import { resolveOpenAIKey } from '../_shared/keys.ts'
import { aiErrorResponse } from '../_shared/errors.ts'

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
    if (item.content_type === 'carousel') {
      return errorResponse('Carousels use generate-carousel, not generate-wireframe.', 422)
    }

    const apiKey = await resolveOpenAIKey(admin, user.id)

    const context = await getCurrentContext(admin, user.id)
    const slideCount = 1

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

    const result = await chatJSON<{ slides: { ascii: string; graphic_prompt: string; alt_text: string }[] }>(
      apiKey,
      `You design social media graphics as ASCII wireframes for user approval before image generation.
Return JSON: {"slides": [{"ascii": "...", "graphic_prompt": "...", "alt_text": "..."}]} with exactly ${slideCount} slide(s).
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
Zones in [BRACKETS] describe visuals; plain text is literal on-image copy. Keep copy punchy and on-brand.
graphic_prompt: a complete, standalone gpt-image-1 prompt describing the final graphic (not the ASCII box itself — actual visual direction: composition, imagery, mood).
alt_text: a concise (<= 125 char) accessibility description of the finished image's content (not "a wireframe" — describe what the rendered graphic will show).`,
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
          graphic_prompt: slide.graphic_prompt ?? null,
          alt_text: slide.alt_text ?? null,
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
