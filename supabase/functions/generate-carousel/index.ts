// Produces text-only carousel slide copy (headline + body per slide, AI-chosen count 4-8,
// default 5) with no wireframe/image approval gate — carousels have no image-render step in this
// iteration, so there is nothing for a wireframe to gate (see requirements doc, story 1
// rationale). Pass slide_index to regenerate just that one slide, keeping the rest of the current
// set intact; omit it to regenerate the whole set (feedback optional either way).
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { chatJSON } from '../_shared/openai.ts'
import { contextToPrompt, getCurrentContext } from '../_shared/context.ts'
import { resolveOpenAIKey } from '../_shared/keys.ts'
import { aiErrorResponse } from '../_shared/errors.ts'

const MIN_SLIDES = 4
const MAX_SLIDES = 8
const DEFAULT_SLIDES = 5

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const admin = adminClient()

  try {
    const user = await requireUser(req, admin)
    const body = (await req.json()) as { item_id?: string; feedback?: string; slide_index?: number }
    if (!body.item_id) return errorResponse('item_id is required')

    const { data: item, error: itemError } = await admin
      .from('calendar_items')
      .select('*, calendars!inner(user_id)')
      .eq('id', body.item_id)
      .eq('calendars.user_id', user.id)
      .single()
    if (itemError || !item) return errorResponse('Item not found', 404)
    if (item.content_type !== 'carousel') {
      return errorResponse('This item is not a carousel.', 422)
    }

    const apiKey = await resolveOpenAIKey(admin, user.id)
    const context = await getCurrentContext(admin, user.id)

    const { data: previous } = await admin
      .from('item_generations')
      .select('slide_index, slide_headline, slide_body')
      .eq('item_id', item.id)
      .eq('kind', 'carousel_slide')
      .eq('is_selected', true)
      .order('slide_index')

    const { data: lastAttempt } = await admin
      .from('item_generations')
      .select('attempt_no')
      .eq('item_id', item.id)
      .eq('kind', 'carousel_slide')
      .order('attempt_no', { ascending: false })
      .limit(1)
      .maybeSingle()
    const attemptNo = (lastAttempt?.attempt_no ?? 0) + 1

    let newSlides: { headline: string; body: string }[]

    if (typeof body.slide_index === 'number') {
      if (!previous || previous.length === 0) {
        return errorResponse('No existing carousel to regenerate a slide from.', 422)
      }
      const target = previous.find((p) => p.slide_index === body.slide_index)
      const result = await chatJSON<{ slide: { headline: string; body: string } }>(
        apiKey,
        `You write short-form carousel post copy for social media.
Return JSON: {"slide": {"headline": "...", "body": "..."}} Exactly one replacement slide.
Headline: punchy, on-image lead line (<= 8 words). Body: 1-3 sentences of supporting copy.`,
        `BUSINESS CONTEXT:\n${contextToPrompt(context.content)}\n
POST TITLE: ${item.title}
POST CAPTION: ${item.caption}
THEME: ${item.theme ?? ''}
FULL CURRENT SLIDE SET (context only, do not repeat verbatim):
${previous.map((p, i) => `${i + 1}. ${p.slide_headline} -- ${p.slide_body}`).join('\n')}
SLIDE TO REPLACE: slide ${body.slide_index + 1} (currently "${target?.slide_headline ?? ''}")
${body.feedback ? `USER FEEDBACK (apply this): ${body.feedback}` : ''}`,
      )
      if (!result.slide) throw new Error('Model returned no replacement slide')
      newSlides = [result.slide]
    } else {
      const previousBlock =
        previous && previous.length > 0 && body.feedback
          ? `\nPREVIOUS SLIDE SET (revise it according to the feedback):\n${previous
              .map((p, i) => `${i + 1}. ${p.slide_headline} -- ${p.slide_body}`)
              .join('\n')}\nUSER FEEDBACK: ${body.feedback}`
          : ''
      const result = await chatJSON<{ slides: { headline: string; body: string }[] }>(
        apiKey,
        `You write short-form carousel post copy for social media.
Return JSON: {"slides": [{"headline": "...", "body": "..."}]} with between ${MIN_SLIDES} and ${MAX_SLIDES} slides -- pick whatever count best fits the content (default to ${DEFAULT_SLIDES} if you have no strong reason to pick more or fewer).
Slide 1 = hook, middle slides = value/story/steps, last slide = CTA.
Headline: punchy, on-image lead line (<= 8 words) per slide. Body: 1-3 sentences of supporting copy per slide.`,
        `BUSINESS CONTEXT:\n${contextToPrompt(context.content)}\n
POST TITLE: ${item.title}
POST CAPTION: ${item.caption}
THEME: ${item.theme ?? ''}${previousBlock}`,
      )
      if (!Array.isArray(result.slides) || result.slides.length === 0) {
        throw new Error('Model returned no carousel slides')
      }
      newSlides = result.slides
    }

    // Full regen unselects the *entire* current set (its length may differ from the new one);
    // single-slide regen only unselects that one index -- same asymmetry as
    // generate-wireframe (full) vs. the image job in _shared/imageCore.ts (per-slide) today.
    let unselect = admin
      .from('item_generations')
      .update({ is_selected: false })
      .eq('item_id', item.id)
      .eq('kind', 'carousel_slide')
    if (typeof body.slide_index === 'number') unselect = unselect.eq('slide_index', body.slide_index)
    await unselect

    const targetIndexes =
      typeof body.slide_index === 'number' ? [body.slide_index] : newSlides.map((_, i) => i)

    const { data: inserted, error: insertError } = await admin
      .from('item_generations')
      .insert(
        newSlides.map((slide, i) => ({
          item_id: item.id,
          kind: 'carousel_slide',
          attempt_no: attemptNo,
          slide_index: targetIndexes[i],
          slide_headline: slide.headline,
          slide_body: slide.body,
          user_feedback: body.feedback ?? null,
          is_selected: true,
        })),
      )
      .select('*')
    if (insertError) throw insertError

    await admin.from('calendar_items').update({ status: 'generated' }).eq('id', item.id)

    return jsonResponse({ generations: inserted })
  } catch (err) {
    return aiErrorResponse(err)
  }
})
