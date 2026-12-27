// Wireframe drafting for single_graphic items, shared by the synchronous generate-wireframe Edge
// Function (manual generate / regenerate with feedback) and the worker's auto-wireframe jobs
// (generation-job-queue), so the two paths cannot drift. Produces an ASCII wireframe plus
// graphic_prompt/alt_text; persistence goes through the persist_wireframe SQL function (one
// transaction, job-fenced when called from the worker).
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { chatJSON } from './openai.ts'
import { contextToPrompt, getCurrentContext } from './context.ts'
import { resolveOpenAIKey } from './keys.ts'
import { MAX_AI_REQUESTS, MAX_ITEM_REFERENCES, normalizeAssetRequests } from './references.ts'
import { getVisualStyle, renderArtDirection, resolveItemStyle } from './visualStyles.ts'
import { checkCopyBudget, DESIGN_RULES_WIREFRAME } from './designRules.ts'
import { PermanentJobError } from './jobErrors.ts'

interface WireframeCopy {
  headline?: string
  subline?: string
  cta?: string
  highlight_words?: string[]
}

export type WireframeResult =
  | { outcome: 'ok'; generations: unknown[] }
  | { outcome: 'item_gone' | 'lost' }
  | { outcome: 'skipped'; reason: string }

export async function draftWireframe(
  admin: SupabaseClient,
  opts: { userId: string; itemId: string; feedback?: string; job?: { id: string; token: string } },
): Promise<WireframeResult> {
  const { userId, feedback, job } = opts

  const { data: item, error: itemError } = await admin
    .from('calendar_items')
    .select('*, calendars!inner(user_id, goal)')
    .eq('id', opts.itemId)
    .eq('calendars.user_id', userId)
    .maybeSingle()
  if (itemError) throw itemError
  if (!item) return { outcome: 'item_gone' }
  if (item.content_type === 'video') {
    return { outcome: 'skipped', reason: 'Video generation is coming soon.' }
  }
  if (item.content_type === 'carousel') {
    return { outcome: 'skipped', reason: 'Carousels use generate-carousel, not generate-wireframe.' }
  }

  if (job) {
    // Auto wireframes never overwrite a layout the user already has (e.g. a manual one made while
    // the job was queued). Checked before the key lookup so a skip costs nothing.
    const { data: existing, error } = await admin
      .from('item_generations')
      .select('id')
      .eq('item_id', item.id)
      .eq('kind', 'wireframe')
      .eq('is_selected', true)
      .limit(1)
    if (error) throw error
    if ((existing ?? []).length > 0) return { outcome: 'skipped', reason: 'This post already has a wireframe.' }
  }

  const apiKey = await resolveOpenAIKey(admin, userId)

  const context = await getCurrentContext(admin, userId)
  if (job && !context.versionId) {
    throw new PermanentJobError('no_context', 'Finish setting up your business context first.')
  }
  const slideCount = 1
  // Read fresh on every call, so a feedback regenerate (or a queued auto job) uses the style
  // currently set on the item.
  const style = resolveItemStyle(item.visual_style, context.content)
  const palette = (context.content?.brand_colors_hex ?? []).filter(Boolean)

  // Reference images the user already uploaded for this item (they outlive wireframe attempts):
  // the new wireframe designs around them and must not re-request them.
  const { data: uploadRows } = await admin
    .from('item_reference_images')
    .select('label, detail')
    .eq('item_id', item.id)
    .eq('user_id', userId)
    .order('created_at')
  const uploads = uploadRows ?? []
  const maxRequests = Math.max(0, Math.min(MAX_AI_REQUESTS, MAX_ITEM_REFERENCES - uploads.length))
  const assetRequestsRule =
    maxRequests === 0
      ? 'asset_requests: always return [] (the reference image limit for this post is reached).'
      : `asset_requests: 0 to ${maxRequests} real images the brand could supply that would make THIS graphic more authentic than an AI-invented visual. Each must correspond to a [BRACKETED] visual zone in your wireframe that depicts something real and specific to this business: e.g. an app or product screenshot, a photo of a real person, team or location, a client or partner logo, a real product shot.
- label: 2 to 5 words naming the image, e.g. "App screenshot", "Photo of the trainer", "Client logo".
- detail: optional, one short line saying which one, e.g. "daily MCQ screen". Use "" if not needed.
- zone: the bracket zone name it fills, e.g. "VISUAL".
Return [] when nothing real would help (pure typographic, quote or abstract posts); this is common and fine. Never request the brand's own logo: it is supplied automatically. Never request stock imagery, icons, illustrations or backgrounds.
Style guidance for requests: ${style.assetGuidance}`
  const uploadsBlock =
    uploads.length > 0
      ? `\nREFERENCE IMAGES ALREADY PROVIDED BY THE USER (real images that will be given to the image model):\n${uploads
          .map((u) => `- ${u.label}${u.detail ? `: ${u.detail}` : ''}`)
          .join('\n')}\nDesign the layout around these: give each one its own [BRACKETED] zone that names it, e.g. [PHOTO: ${uploads[0].label}], and mention each by name in graphic_prompt. Do not request any of these again in asset_requests.`
      : ''

  // Previous selected wireframe (if any) for regeneration context.
  const { data: previous } = await admin
    .from('item_generations')
    .select('attempt_no, slide_index, wireframe_text, visual_style')
    .eq('item_id', item.id)
    .eq('kind', 'wireframe')
    .eq('is_selected', true)
    .order('slide_index')

  const previousStyle = getVisualStyle(previous?.[0]?.visual_style)
  const previousStyleNote =
    previousStyle && previousStyle.id !== style.id
      ? `\nThe previous wireframe used the ${previousStyle.name} style. Redo it in the ${style.name} style, keeping only what the feedback asks to keep.`
      : ''
  const previousBlock =
    previous && previous.length > 0 && feedback
      ? `\nPREVIOUS WIREFRAME (revise it according to the feedback):\n${previous
          .map((p) => `--- slide ${p.slide_index + 1} ---\n${p.wireframe_text}`)
          .join('\n')}\nUSER FEEDBACK: ${feedback}${previousStyleNote}`
      : ''

  const userLines = [
    item.headline?.trim() && `SUGGESTED HEADLINE (use or tighten): ${item.headline}`,
    item.cta?.trim() && `SUGGESTED CTA (use or tighten): ${item.cta}`,
    palette.length > 0 && `BRAND PALETTE: ${palette.join(', ')}`,
  ].filter((l): l is string => Boolean(l))
  const userExtras = userLines.length ? '\n' + userLines.join('\n') : ''

  const result = await chatJSON<{
    slides: {
      ascii: string
      copy?: WireframeCopy
      graphic_prompt: string
      alt_text: string
      asset_requests?: unknown
    }[]
  }>(
    apiKey,
    `You are a senior brand designer. You design ONE social media graphic as an ASCII wireframe that the user approves before an image model renders it.
Return JSON: {"slides": [{"ascii": "...", "copy": {"headline": "...", "subline": "...", "cta": "...", "highlight_words": ["..."]}, "graphic_prompt": "...", "alt_text": "...", "asset_requests": [{"label": "...", "detail": "...", "zone": "..."}]}]} with exactly ${slideCount} slide(s).

VISUAL STYLE: ${style.name}
ART DIRECTION: ${renderArtDirection(style, palette)}
LAYOUT FOR THIS STYLE: ${style.layout}

WIREFRAME FORMAT:
- An ASCII box about 44 characters wide and at most 22 lines, drawn with +, - and | borders. Place zones where THIS style puts them. Do not use a generic header, body and footer template.
- Plain text inside the box is literal on-image copy, exactly as it will be rendered. Text in [BRACKETS] describes a visual element; open and close every bracket on the same line.
- Mark the logo as [LOGO] exactly once. Show whitespace with empty rows.
STRUCTURE EXAMPLE for this style (layout only; write your own copy and visuals for this post):
${style.exampleAscii}

${DESIGN_RULES_WIREFRAME(style)}

copy: repeat the exact on-image headline, subline ("" if none) and cta ("" if none) from your wireframe, plus highlight_words (the 1 or 2 highlighted headline words, or [] if none).
graphic_prompt: a complete, standalone prompt for the image model describing the finished graphic (not the ASCII box). It must state: the ${style.name} style and how its art direction applies to this post; the single focal visual in concrete detail (subject, materials, lighting, camera angle or rendering); where each element sits; the typography treatment (typeface character, weights, size relationships, which words are highlighted and in which brand color); how the brand colors are used; the exact on-image copy in quotes and nothing more; and that the logo appears once, small, ${style.logoPlacement}. If the user provided reference images, name each one and say where it goes.
alt_text: a concise (at most 125 characters) accessibility description of what the finished graphic shows (not "a wireframe").
${assetRequestsRule}`,
    `BUSINESS CONTEXT:\n${contextToPrompt(context.content)}\n
POST TITLE: ${item.title}
POST CAPTION: ${item.caption}
THEME: ${item.theme ?? ''}
FORMAT: ${item.content_type}${userExtras}${uploadsBlock}${previousBlock}`,
  )

  if (!Array.isArray(result.slides) || result.slides.length === 0) {
    throw new Error('Model returned no wireframe slides')
  }
  // Deterministic copy-budget check (no API call): violations are stored and shown, never silent.
  const copyWarnings = checkCopyBudget(result.slides[0].copy, result.slides[0].ascii ?? '', style)

  const rows = result.slides.map((slide, i) => ({
    slide_index: i,
    wireframe_text: slide.ascii,
    graphic_prompt: slide.graphic_prompt ?? null,
    alt_text: slide.alt_text ?? null,
    visual_style: style.id,
    copy_warnings: i === 0 ? copyWarnings : [],
    asset_requests:
      i === 0
        ? normalizeAssetRequests(
            slide.asset_requests,
            uploads.map((u) => u.label),
            maxRequests,
            context.content?.company_name,
          )
        : [],
  }))

  // One transaction: attempt_no bump, is_selected move, insert, item status + lifecycle bump and
  // (for jobs) the fenced job completion.
  const { data, error } = await admin.rpc('persist_wireframe', {
    p_user_id: userId,
    p_item_id: item.id,
    p_rows: rows,
    p_feedback: feedback ?? null,
    p_job_id: job?.id ?? null,
    p_token: job?.token ?? null,
  })
  if (error) throw error
  return data as WireframeResult
}
