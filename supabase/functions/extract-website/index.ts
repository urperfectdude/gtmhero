// Crawls a user-supplied website (SSRF-guarded, budgeted, static HTML only)
// and drafts a ContextContent for the onboarding wizard. Stateless: it reads
// and writes no user-owned rows — the JWT check is the whole ownership story,
// and the reviewed draft is saved later via update-context.
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { chatJSON } from '../_shared/openai.ts'
import type { ContextContent } from '../_shared/context.ts'
import { CrawlError, crawlSite } from './crawl.ts'
import { resolveOpenAIKey } from '../_shared/keys.ts'
import { aiErrorResponse } from '../_shared/errors.ts'

const MAX_PROMPT_CHARS = 30_000

const SYSTEM =
  `You analyze a company's website text and draft the business profile used to generate their social media content. ` +
  `Return JSON: {"company_name": "...", "industry": "...", "business_description": "...", "audience": "...", "tone": "...", "brand_colors": "...", "offerings": "...", "usp": "...", "key_messaging": "...", "content_pillars": "..."}. ` +
  `business_description covers the mission and what the company does (2-4 sentences). ` +
  `offerings lists primary products AND services. ` +
  `audience describes who the company serves. ` +
  `tone describes the brand voice in a short phrase. ` +
  `brand_colors only if clearly evident from the text, else "". ` +
  `usp is the unique selling proposition in one sentence. ` +
  `key_messaging: 2-4 recurring taglines or phrases, comma-separated. ` +
  `content_pillars: 3-5 comma-separated topic pillars this brand should post about. ` +
  `Use only facts supported by the text; use "" when unknown. Never invent competitors or contact details.`

interface ExtractBody {
  url?: string
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const admin = adminClient()

  try {
    const user = await requireUser(req, admin)
    const apiKey = await resolveOpenAIKey(admin, user.id)
    const body = (await req.json().catch(() => ({}))) as ExtractBody
    if (!body.url || typeof body.url !== 'string') return errorResponse('url is required')

    const { pages, socialLinks } = await crawlSite(body.url)

    let prompt = `WEBSITE: ${pages[0].url}\n`
    for (const page of pages) {
      const block = `\n--- PAGE: ${page.url} (${page.title || 'untitled'}) ---\n${page.text}\n`
      if (prompt.length + block.length > MAX_PROMPT_CHARS) break
      prompt += block
    }

    const extracted = await chatJSON<Record<string, unknown>>(apiKey, SYSTEM, prompt)
    const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

    const draft: ContextContent = {
      business_description: str(extracted.business_description),
      audience: str(extracted.audience),
      tone: str(extracted.tone),
      brand_colors: str(extracted.brand_colors),
      offerings: str(extracted.offerings),
      dos_and_donts: '', // user-authored, never extracted
      company_name: str(extracted.company_name),
      website_url: pages[0].url, // normalized (post-redirect) input URL
      industry: str(extracted.industry),
      competitors: '', // user-authored, never invented
      social_links: socialLinks.join('\n'), // deterministic harvest, not model output
      usp: str(extracted.usp),
      key_messaging: str(extracted.key_messaging),
      content_pillars: str(extracted.content_pillars),
    }

    return jsonResponse({ draft, pages: pages.map((p) => ({ url: p.url, title: p.title })) })
  } catch (err) {
    if (err instanceof CrawlError) return errorResponse(err.message, err.status)
    return aiErrorResponse(err)
  }
})
