// Turns the approved ASCII wireframe(s) of a single_graphic item into final graphics with gpt-image
// (real logo passed as a reference image, exact brand palette in the prompt) and uploads them to the
// private post-media bucket. Moved from the former generate-image Edge Function; only the worker's
// image jobs call it now (generation-job-queue). Persistence of the item_generations rows happens in
// the complete_image_job SQL function, in one transaction with the job completion.
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { generateImage } from './openai.ts'
import { type ContextContent, getCurrentContext } from './context.ts'
import { type BrandKit, brandKitPrompt, loadBrandKit } from './brandKit.ts'
import { type AssetRequest, loadItemReferences, referenceImagesPrompt } from './references.ts'
import { getVisualStyle, renderArtDirection, resolveItemStyle, type VisualStyle } from './visualStyles.ts'
import { DESIGN_RULES_IMAGE } from './designRules.ts'
import { PermanentJobError } from './jobErrors.ts'

/** The visual style block both prompt paths put before the brand kit. Duotone colors come from
 * kit.palette, which may include colors sampled from the logo. */
function styleImageBlock(style: VisualStyle, palette: string[]): string {
  return `VISUAL STYLE: ${style.name}\nART DIRECTION: ${renderArtDirection(style, palette)}`
}

function imagePrompt(
  wireframe: string,
  context: ContextContent | null,
  kit: BrandKit,
  style: VisualStyle,
  item: { title: string; theme: string | null },
  slideInfo: string,
  refsBlock: string,
  feedback?: string,
): string {
  return `Create a polished social media graphic (square, 1:1) following this ASCII wireframe exactly.
Plain text in the wireframe is literal on-image text: render it verbatim, correctly spelled, clearly legible.
Text in [BRACKETS] describes visual elements to design (do not render the brackets or their text literally). Follow the wireframe's placement; render no text that is not in the wireframe.

WIREFRAME:
${wireframe}

${slideInfo}
POST TOPIC: ${item.title}${item.theme ? ` (theme: ${item.theme})` : ''}
${refsBlock ? refsBlock + '\n' : ''}${styleImageBlock(style, kit.palette)}
${brandKitPrompt(kit, context, style.logoPlacement)}
${feedback ? `\nREVISION FEEDBACK (apply this): ${feedback}` : ''}
${DESIGN_RULES_IMAGE}`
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
  kit: BrandKit,
  style: VisualStyle,
  slideInfo: string,
  refsBlock: string,
  feedback?: string,
): string {
  return `${graphicPrompt}

${slideInfo}
${designInstructions.trim() ? `DESIGN INSTRUCTIONS (apply exactly): ${designInstructions}` : ''}
${refsBlock ? refsBlock + '\n' : ''}${styleImageBlock(style, kit.palette)}
${brandKitPrompt(kit, context, style.logoPlacement)}
${feedback ? `\nREVISION FEEDBACK (apply this): ${feedback}` : ''}
${DESIGN_RULES_IMAGE}`
}

export interface ImageItem {
  id: string
  title: string
  theme: string | null
  content_type: string
  design_instructions: string | null
}

export interface ImageWireframe {
  slide_index: number
  wireframe_text: string | null
  graphic_prompt: string | null
  alt_text: string | null
  asset_requests: unknown
  visual_style: string | null
}

export type ImageInputs =
  | { outcome: 'ok'; item: ImageItem; wireframes: ImageWireframe[] }
  | { outcome: 'item_gone' }
  | { outcome: 'skipped'; reason: string }

/** Ownership-checked read of the item and its selected wireframe(s), as they are right now (the job
 * renders what is approved when it starts running, not when it was enqueued). */
export async function loadImageInputs(
  admin: SupabaseClient,
  userId: string,
  itemId: string,
  slideIndex?: number,
): Promise<ImageInputs> {
  const { data: item, error: itemError } = await admin
    .from('calendar_items')
    .select('id, title, theme, content_type, design_instructions, calendars!inner(user_id)')
    .eq('id', itemId)
    .eq('calendars.user_id', userId)
    .maybeSingle()
  if (itemError) throw itemError
  if (!item) return { outcome: 'item_gone' }
  if (item.content_type !== 'single_graphic') {
    return { outcome: 'skipped', reason: 'Post is no longer a single graphic.' }
  }

  let wireframeQuery = admin
    .from('item_generations')
    .select('slide_index, wireframe_text, graphic_prompt, alt_text, asset_requests, visual_style')
    .eq('item_id', item.id)
    .eq('kind', 'wireframe')
    .eq('is_selected', true)
    .order('slide_index')
  if (typeof slideIndex === 'number') wireframeQuery = wireframeQuery.eq('slide_index', slideIndex)
  const { data: wireframes, error: wfError } = await wireframeQuery
  if (wfError) throw wfError
  if (!wireframes || wireframes.length === 0) {
    throw new PermanentJobError('no_wireframe', 'No approved wireframe found. Generate a wireframe first.')
  }
  return { outcome: 'ok', item: item as ImageItem, wireframes: wireframes as ImageWireframe[] }
}

/** Deterministic per attempt and slide, so a rerun after a crash overwrites instead of duplicating. */
export function imageStoragePath(userId: string, itemId: string, attemptNo: number, slideIndex: number): string {
  return `${userId}/${itemId}/attempt-${attemptNo}-slide-${slideIndex}.png`
}

export interface RenderedSlide {
  slide_index: number
  storage_path: string
  alt_text: string | null
  visual_style: string
}

/** Renders and uploads each slide, sequentially (no wall clock to fit, and one user's renders
 * should not fan out against their own rate limit). */
export async function renderImageSlides(
  admin: SupabaseClient,
  apiKey: string,
  opts: { userId: string; item: ImageItem; wireframes: ImageWireframe[]; feedback?: string; attemptNo: number },
): Promise<RenderedSlide[]> {
  const { userId, item, wireframes, feedback, attemptNo } = opts
  const context = await getCurrentContext(admin, userId)
  const kit = await loadBrandKit(admin, userId, context.content)
  // Render the style the user APPROVED (recorded on the selected wireframe), not the item's
  // current style. Pre-feature wireframes (null) fall back to the brand default.
  const style = getVisualStyle(wireframes[0].visual_style) ?? resolveItemStyle(null, context.content)
  // Item-scoped user uploads (post-asset-requests) go after the logo, single graphics only.
  const uploads = item.content_type === 'single_graphic' ? await loadItemReferences(admin, userId, item.id) : []
  const references = [...(kit.logo ? [kit.logo] : []), ...uploads.map((u) => u.image)]

  const results: RenderedSlide[] = []
  for (const wf of wireframes) {
    const slideInfo = 'SINGLE POST GRAPHIC.'
    const refsBlock = referenceImagesPrompt(!!kit.logo, uploads, (wf.asset_requests ?? []) as AssetRequest[])
    const prompt = wf.graphic_prompt?.trim()
      ? composedPrompt(wf.graphic_prompt, item.design_instructions ?? '', context.content, kit, style, slideInfo, refsBlock, feedback)
      : imagePrompt(wf.wireframe_text ?? '', context.content, kit, style, item, slideInfo, refsBlock, feedback) // pre-migration fallback
    const png = await generateImage(apiKey, prompt, '1024x1024', references)
    const path = imageStoragePath(userId, item.id, attemptNo, wf.slide_index)
    const { error: uploadError } = await admin.storage
      .from('post-media')
      .upload(path, png, { contentType: 'image/png', upsert: true })
    if (uploadError) throw uploadError
    results.push({ slide_index: wf.slide_index, storage_path: path, alt_text: wf.alt_text ?? null, visual_style: style.id })
  }
  return results
}

/** Best-effort cleanup of uploads that will never be referenced (item removed, job failed). */
export async function removeUploadedImages(admin: SupabaseClient, paths: string[]): Promise<void> {
  if (paths.length === 0) return
  try {
    const { error } = await admin.storage.from('post-media').remove(paths)
    if (error) console.warn('post-media cleanup failed', error.message)
  } catch (e) {
    console.warn('post-media cleanup failed', e instanceof Error ? e.message : e)
  }
}
