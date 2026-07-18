// Analyzes a client-built CsvAggregate (never raw CSV rows) for a
// user-owned csv_uploads row and drafts additions to their business context.
// Follows the _shared pattern: CORS preflight, requireUser, an explicit
// ownership check (this function both reads and writes one user-owned row,
// unlike the fully stateless extract-website), jsonResponse/errorResponse.
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { chatJSON } from '../_shared/openai.ts'
import { type ContextContent, contextToPrompt, getCurrentContext } from '../_shared/context.ts'
import { resolveOpenAIKey } from '../_shared/keys.ts'
import { aiErrorResponse } from '../_shared/errors.ts'

type NewFields = Pick<
  ContextContent,
  'posting_frequency' | 'historical_style_notes' | 'historical_topics' | 'historical_ctas' | 'seasonality_notes'
>
type SuggestedUpdates = Partial<Pick<ContextContent, 'tone' | 'content_pillars' | 'key_messaging'>>

interface CsvAggregate {
  total_rows: number
  row_count: number
  skipped_row_count: number
  [key: string]: unknown
}

interface AnalyzeBody {
  upload_id?: string
  aggregate?: CsvAggregate
}

const SYSTEM =
  `You analyze pre-aggregated statistics about a brand's past social media posts (never raw post ` +
  `text beyond a few short representative examples) and draft additions to their business context. ` +
  `Return JSON: {"posting_frequency": "...", "historical_style_notes": "...", "historical_topics": "...", ` +
  `"historical_ctas": "...", "seasonality_notes": "...", "suggested_tone": "...", "suggested_content_pillars": "...", ` +
  `"suggested_key_messaging": "..."}. ` +
  `posting_frequency: a short phrase covering cadence and, if the data supports it, preferred days/times. ` +
  `historical_style_notes: 2-4 sentences on voice/style observed in the sampled captions. ` +
  `historical_topics: comma-separated recurring topic clusters/campaigns. ` +
  `historical_ctas: comma-separated common calls to action observed. ` +
  `seasonality_notes: any timing/holiday/monthly patterns, or "" if the date range is too short/absent. ` +
  `The suggested_* fields are edits to the CURRENT context's tone/content_pillars/key_messaging — return "" for ` +
  `any of them where the current value is already accurate and needs no change; do not invent facts not ` +
  `supported by the aggregate; if a performance field is present in the aggregate, factor correlated ` +
  `topics/formats into historical_topics or seasonality_notes as relevant, otherwise ignore performance entirely.`

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const admin = adminClient()

  try {
    const user = await requireUser(req, admin)
    const body = (await req.json().catch(() => ({}))) as AnalyzeBody
    if (!body.upload_id || typeof body.upload_id !== 'string') {
      return errorResponse('upload_id is required')
    }
    if (!body.aggregate || typeof body.aggregate !== 'object') {
      return errorResponse('aggregate is required')
    }
    const aggregate = body.aggregate

    const { data: upload, error: uploadError } = await admin
      .from('csv_uploads')
      .select('id, user_id')
      .eq('id', body.upload_id)
      .maybeSingle()
    if (uploadError) throw uploadError
    if (!upload || upload.user_id !== user.id) {
      return errorResponse('Upload not found.', 404)
    }

    const current = await getCurrentContext(admin, user.id)
    const apiKey = await resolveOpenAIKey(admin, user.id)

    const userMessage =
      `Current context:\n${contextToPrompt(current.content)}\n\n` +
      `CSV AGGREGATE (from ${aggregate.row_count} usable rows of ${aggregate.total_rows} total, ` +
      `${aggregate.skipped_row_count} skipped):\n${JSON.stringify(aggregate, null, 0)}`

    const result = await chatJSON<Record<string, unknown>>(apiKey, SYSTEM, userMessage)
    const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

    const newFields: NewFields = {
      posting_frequency: str(result.posting_frequency),
      historical_style_notes: str(result.historical_style_notes),
      historical_topics: str(result.historical_topics),
      historical_ctas: str(result.historical_ctas),
      seasonality_notes: str(result.seasonality_notes),
    }

    const suggestedUpdates: SuggestedUpdates = {}
    const tone = str(result.suggested_tone)
    if (tone) suggestedUpdates.tone = tone
    const contentPillars = str(result.suggested_content_pillars)
    if (contentPillars) suggestedUpdates.content_pillars = contentPillars
    const keyMessaging = str(result.suggested_key_messaging)
    if (keyMessaging) suggestedUpdates.key_messaging = keyMessaging

    const draft = { new_fields: newFields, suggested_updates: suggestedUpdates }

    const { error: updateError } = await admin
      .from('csv_uploads')
      .update({
        analysis: draft,
        row_count: aggregate.row_count,
        skipped_row_count: aggregate.skipped_row_count,
      })
      .eq('id', body.upload_id)
    if (updateError) throw updateError

    return jsonResponse({ draft, row_count: aggregate.row_count, skipped_row_count: aggregate.skipped_row_count })
  } catch (err) {
    return aiErrorResponse(err)
  }
})
