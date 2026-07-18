// Turns the approved ASCII wireframe(s) into final graphics with gpt-image-1,
// uploads them to the private post-media bucket, and records each attempt.
// Pass slide_index (+ optional feedback) to regenerate a single slide.
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { generateImage } from '../_shared/openai.ts'
import { type ContextContent, getCurrentContext } from '../_shared/context.ts'
import { resolveOpenAIKey } from '../_shared/keys.ts'
import { aiErrorResponse } from '../_shared/errors.ts'

function imagePrompt(
  wireframe: string,
  context: ContextContent | null,
  item: { title: string; theme: string | null },
  slideInfo: string,
  feedback?: string,
): string {
  return `Create a polished social media graphic (square, 1:1) following this ASCII wireframe exactly.
Plain text in the wireframe is literal on-image text — render it verbatim, correctly spelled, clearly legible.
Text in [BRACKETS] describes visual elements to design (do not render the brackets or their text literally).

WIREFRAME:
${wireframe}

${slideInfo}
POST TOPIC: ${item.title}${item.theme ? ` (theme: ${item.theme})` : ''}
BRAND STYLE: ${context ? `${context.brand_colors}. Tone: ${context.tone}. Business: ${context.business_description}` : 'clean, modern, professional'}
${feedback ? `\nREVISION FEEDBACK (apply this): ${feedback}` : ''}
Flat modern design, strong typographic hierarchy, generous whitespace, no watermarks.`
}

/** Prompt built from the wireframe-authored graphic_prompt (functional input,
 * not decorative) merged with the item's design_instructions and brand
 * context. Used whenever the selected wireframe row has a non-null
 * graphic_prompt; imagePrompt() above remains the fallback for wireframe rows
 * created before this field existed. */
function composedPrompt(
  graphicPrompt: string,
  designInstructions: string,
  context: ContextContent | null,
  slideInfo: string,
  feedback?: string,
): string {
  return `${graphicPrompt}

${slideInfo}
${designInstructions.trim() ? `DESIGN INSTRUCTIONS (apply exactly): ${designInstructions}` : ''}
BRAND STYLE: ${context ? `${context.brand_colors}. Tone: ${context.tone}. Business: ${context.business_description}` : 'clean, modern, professional'}
${feedback ? `\nREVISION FEEDBACK (apply this): ${feedback}` : ''}
Flat modern design, strong typographic hierarchy, generous whitespace, no watermarks.`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const admin = adminClient()
  let itemId: string | undefined

  try {
    const user = await requireUser(req, admin)
    const body = (await req.json()) as {
      item_id?: string
      slide_index?: number
      feedback?: string
    }
    itemId = body.item_id
    if (!itemId) return errorResponse('item_id is required')

    const { data: item, error: itemError } = await admin
      .from('calendar_items')
      .select('*, calendars!inner(user_id)')
      .eq('id', itemId)
      .eq('calendars.user_id', user.id)
      .single()
    if (itemError || !item) return errorResponse('Item not found', 404)

    let wireframeQuery = admin
      .from('item_generations')
      .select('slide_index, wireframe_text, graphic_prompt, alt_text')
      .eq('item_id', item.id)
      .eq('kind', 'wireframe')
      .eq('is_selected', true)
      .order('slide_index')
    if (typeof body.slide_index === 'number') {
      wireframeQuery = wireframeQuery.eq('slide_index', body.slide_index)
    }
    const { data: wireframes } = await wireframeQuery
    if (!wireframes || wireframes.length === 0) {
      return errorResponse('No approved wireframe found — generate a wireframe first.', 422)
    }

    const apiKey = await resolveOpenAIKey(admin, user.id)

    await admin.from('calendar_items').update({ status: 'generating' }).eq('id', item.id)

    const context = await getCurrentContext(admin, user.id)

    const { data: lastAttempt } = await admin
      .from('item_generations')
      .select('attempt_no')
      .eq('item_id', item.id)
      .eq('kind', 'image')
      .order('attempt_no', { ascending: false })
      .limit(1)
      .maybeSingle()
    const attemptNo = (lastAttempt?.attempt_no ?? 0) + 1

    // Generate all requested slides in parallel to stay inside the function
    // wall-clock limit.
    const results = await Promise.all(
      wireframes.map(async (wf) => {
        const slideInfo = 'SINGLE POST GRAPHIC.'
        const prompt = wf.graphic_prompt?.trim()
          ? composedPrompt(wf.graphic_prompt, item.design_instructions ?? '', context.content, slideInfo, body.feedback)
          : imagePrompt(wf.wireframe_text ?? '', context.content, item, slideInfo, body.feedback) // pre-migration fallback, unchanged
        const png = await generateImage(apiKey, prompt)
        const path = `${user.id}/${item.id}/attempt-${attemptNo}-slide-${wf.slide_index}.png`
        const { error: uploadError } = await admin.storage
          .from('post-media')
          .upload(path, png, { contentType: 'image/png', upsert: true })
        if (uploadError) throw uploadError
        return { slide_index: wf.slide_index, storage_path: path, alt_text: wf.alt_text ?? null }
      }),
    )

    // Newly generated slides become the selected ones (per slide).
    for (const r of results) {
      await admin
        .from('item_generations')
        .update({ is_selected: false })
        .eq('item_id', item.id)
        .eq('kind', 'image')
        .eq('slide_index', r.slide_index)
    }
    const { data: inserted, error: insertError } = await admin
      .from('item_generations')
      .insert(
        results.map((r) => ({
          item_id: item.id,
          kind: 'image',
          attempt_no: attemptNo,
          slide_index: r.slide_index,
          storage_path: r.storage_path,
          user_feedback: body.feedback ?? null,
          is_selected: true,
          alt_text: r.alt_text,
        })),
      )
      .select('*')
    if (insertError) throw insertError

    await admin.from('calendar_items').update({ status: 'generated' }).eq('id', item.id)

    return jsonResponse({ generations: inserted })
  } catch (err) {
    if (itemId) {
      // Roll status back so the item isn't stuck on 'generating'.
      await admin
        .from('calendar_items')
        .update({ status: 'wireframe_ready' })
        .eq('id', itemId)
        .eq('status', 'generating')
    }
    return aiErrorResponse(err)
  }
})
