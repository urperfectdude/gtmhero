// Saves a new version of the user's business context. Every save is
// append-only: the previous version stays, and the AI writes a short summary
// of why/what changed. With { distill: true } it instead folds the user's
// recent manual edits into the context as an 'ai_learning' version.
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { chatJSON } from '../_shared/openai.ts'
import {
  type ContextContent,
  contextToPrompt,
  getCurrentContext,
  getEditsDigest,
} from '../_shared/context.ts'
import { NoOpenAIKeyError, resolveOpenAIKey } from '../_shared/keys.ts'
import { aiErrorResponse } from '../_shared/errors.ts'
import {
  DEFAULT_VISUAL_STYLE_ID,
  getVisualStyle,
  sanitizeStyleIds,
  VISUAL_STYLES,
} from '../_shared/visualStyles.ts'

interface UpdateBody {
  content?: ContextContent
  note?: string
  distill?: boolean
}

/** Stable, key-order-independent JSON serialization: object keys are sorted
 * recursively before stringifying. Postgres jsonb does not preserve the
 * frontend's key insertion order, so a plain JSON.stringify(a) === b
 * comparison would almost never match even for semantically identical
 * content — this is what "unchanged content" equality must use instead. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>).sort()
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

function changedFields(before: ContextContent, after: ContextContent): string {
  const a = before as unknown as Record<string, unknown>
  const b = after as unknown as Record<string, unknown>
  const changed = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => stableStringify(a[k] ?? '') !== stableStringify(b[k] ?? ''))
    .map((k) => k.replaceAll('_', ' '))
  return changed.length ? `Changed ${changed.join(', ')}.` : 'Updated the business context.'
}

/** Sets content.visual_styles to the sanitized list, or removes the key when it would be empty,
 * so an old-shape context never gains a spurious empty key. Mutates and returns content. */
function normalizeStyles(content: ContextContent): ContextContent {
  const styles = sanitizeStyleIds(content.visual_styles)
  if (styles.length) content.visual_styles = styles
  else delete content.visual_styles
  return content
}

/** Server guard for the distill path: AI learning may only ADD known catalog styles; it can never
 * remove, reorder or otherwise rewrite the brand's selection. */
function mergeDistilledStyles(current: ContextContent | null, proposed: ContextContent): ContextContent {
  const currentIds = sanitizeStyleIds(current?.visual_styles)
  const currentKnown = currentIds.filter((id) => getVisualStyle(id))
  const added = sanitizeStyleIds(proposed.visual_styles).filter(
    (id) => getVisualStyle(id) && !currentKnown.includes(id),
  )
  if (added.length === 0) {
    if (current?.visual_styles !== undefined) proposed.visual_styles = current.visual_styles
    else delete proposed.visual_styles
    return proposed
  }
  const knownSet = new Set([...(currentKnown.length ? currentKnown : [DEFAULT_VISUAL_STYLE_ID]), ...added])
  const unknownKept = currentIds.filter((id) => !getVisualStyle(id))
  proposed.visual_styles = sanitizeStyleIds([
    ...VISUAL_STYLES.filter((s) => knownSet.has(s.id)).map((s) => s.id),
    ...unknownKept,
  ])
  return proposed
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const admin = adminClient()

  try {
    const user = await requireUser(req, admin)
    const body = (await req.json()) as UpdateBody
    const current = await getCurrentContext(admin, user.id)

    let newContent: ContextContent
    let changeSummary: string
    let source: 'user_edit' | 'ai_learning'

    if (body.distill) {
      source = 'ai_learning'
      const digest = await getEditsDigest(admin, user.id)
      if (!digest) return errorResponse('No user edits to learn from yet.', 422)
      const apiKey = await resolveOpenAIKey(admin, user.id)
      const result = await chatJSON<{ content: ContextContent; change_summary: string }>(
        apiKey,
        `You maintain the business context used to generate a brand's social media content. Fold the user's observed editing preferences into the context, mainly by refining "tone" and "dos_and_donts". Keep every other field intact unless an edit clearly contradicts it. Return JSON: {"content": {business_description, audience, tone, brand_colors, offerings, dos_and_donts, company_name, website_url, industry, competitors, social_links, usp, key_messaging, content_pillars, posting_frequency, historical_style_notes, historical_topics, historical_ctas, seasonality_notes, brand_colors_hex, logo_asset_id, visual_styles}, "change_summary": "<one short sentence on what you learned and changed>"}. Echo fields you are not changing verbatim; use "" for fields absent from the current context. Always echo brand_colors_hex and logo_asset_id verbatim from the current context; never invent or drop them.
visual_styles is a list of style ids. Echo it verbatim, except: if the edits show the user repeatedly (2 or more times) switching posts to a style id that is not in the list, you may ADD that id, and must then say so in change_summary (e.g. "Added Duotone photography to brand visual styles after repeated overrides"). Never remove a style. Valid ids: ${VISUAL_STYLES.map((s) => `${s.id} (${s.name})`).join(', ')}.`,
        `Current context:\n${contextToPrompt(current.content)}\n\n${digest}`,
      )
      newContent = mergeDistilledStyles(current.content, result.content)
      changeSummary = result.change_summary
    } else {
      if (!body.content) return errorResponse('content is required')
      source = 'user_edit'
      newContent = normalizeStyles(body.content)
      if (!current.content) {
        changeSummary = body.note || 'Initial business context.'
      } else if (stableStringify(current.content) === stableStringify(newContent)) {
        return jsonResponse({ unchanged: true, version_id: current.versionId })
      } else {
        // Saving a profile never requires a key. Without one the summary just names the fields.
        const apiKey = await resolveOpenAIKey(admin, user.id).catch((err) => {
          if (err instanceof NoOpenAIKeyError) return null
          throw err
        })
        const result = apiKey === null ? { change_summary: changedFields(current.content, newContent) } : await chatJSON<{ change_summary: string }>(
          apiKey,
          'Compare two versions of a business context and summarize what changed and (if inferable) why, in one short sentence. Return JSON: {"change_summary": "..."}.',
          `PREVIOUS:\n${contextToPrompt(current.content)}\n\nNEW:\n${contextToPrompt(newContent)}\n\nUser note (may be empty): ${body.note ?? ''}`,
        )
        changeSummary = body.note ? `${body.note}: ${result.change_summary}` : result.change_summary
      }
    }

    const { data: last } = await admin
      .from('context_versions')
      .select('version_no')
      .eq('context_id', current.contextId)
      .order('version_no', { ascending: false })
      .limit(1)
      .maybeSingle()

    const { data: version, error: insertError } = await admin
      .from('context_versions')
      .insert({
        context_id: current.contextId,
        version_no: (last?.version_no ?? 0) + 1,
        content: newContent,
        change_summary: changeSummary,
        source,
      })
      .select('id, version_no, change_summary, content, source, created_at')
      .single()
    if (insertError) throw insertError

    const { error: pointerError } = await admin
      .from('business_contexts')
      .update({ current_version_id: version.id })
      .eq('id', current.contextId)
    if (pointerError) throw pointerError

    return jsonResponse({ version })
  } catch (err) {
    return aiErrorResponse(err)
  }
})
