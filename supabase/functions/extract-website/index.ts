// Crawls a user-supplied website (SSRF-guarded, budgeted, static HTML only)
// and drafts a ContextContent for the onboarding wizard. Stateless: it reads
// and writes no user-owned rows — the JWT check is the whole ownership story,
// and the reviewed draft is saved later via update-context.
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { chatJSON, stripDashes } from '../_shared/openai.ts'
import type { ContextContent } from '../_shared/context.ts'
import { CrawlError, crawlSite, statedProfile } from '../_shared/crawl.ts'
import { NoOpenAIKeyError, resolveOpenAIKey } from '../_shared/keys.ts'
import { aiErrorResponse } from '../_shared/errors.ts'
import { dedupeColors, discoverLogo, extractCssColorCandidates, LOGO_BUDGET_MS, sampleDominantColors, svgColors } from './brand.ts'

const MAX_PROMPT_CHARS = 30_000

const SYSTEM =
  `You analyze a company's website text and draft the business profile used to generate their social media content. ` +
  `Return JSON: {"company_name": "...", "industry": "...", "business_description": "...", "audience": "...", "tone": "...", "brand_colors": "...", "offerings": "...", "usp": "...", "key_messaging": "...", "content_pillars": "..."}. ` +
  `business_description covers the mission and what the company does (2-4 sentences). ` +
  `offerings lists primary products AND services. ` +
  `audience describes who the company serves. ` +
  `tone describes the brand voice in a short phrase. ` +
  `brand_colors: if COLOR CANDIDATES are listed, write one short human-readable phrase describing them (e.g. "Deep violet (#4C1D95) and white, minimal") grounded in those exact hex values; do not invent colors outside that list; if none are listed, only mention colors clearly evident from the text, else "". ` +
  `usp is the unique selling proposition in one sentence. ` +
  `key_messaging: 2-4 recurring taglines or phrases, comma-separated. ` +
  `content_pillars: 3-5 comma-separated topic pillars this brand should post about. ` +
  `Use only facts supported by the text; use "" when unknown. Never invent competitors or contact details.`

interface ExtractBody {
  url?: string
  /** Logo, colours and what the site states about itself. Never uses AI. */
  brand_only?: boolean
}

interface LogoCandidateResponse {
  previewDataUrl: string
  sourceUrl: string
  mimeType: string
  source: string
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const admin = adminClient()

  try {
    const user = await requireUser(req, admin)
    const body = (await req.json().catch(() => ({}))) as ExtractBody
    if (!body.url || typeof body.url !== 'string') return errorResponse('url is required')
    // Without a key (onboarding never asks for one) the site is still read, only not by AI.
    const apiKey = body.brand_only ? null : await resolveOpenAIKey(admin, user.id).catch((err) => {
      if (err instanceof NoOpenAIKeyError) return null
      throw err
    })

    const { pages, socialLinks } = await crawlSite(body.url)

    // Best-effort brand-asset pass: a fresh, additive time budget that starts
    // only after the text crawl is fully done — never stolen from crawlSite's
    // own OVERALL_BUDGET_MS. Any failure here must never reach the catch
    // block below and turn a working text extraction into a hard failure.
    let logoCandidate: LogoCandidateResponse | null = null
    let colorCandidates: string[] = []
    try {
      const brandDeadline = Date.now() + LOGO_BUDGET_MS
      const cssColors = extractCssColorCandidates(pages.map((p) => p.html))
      const found = await discoverLogo(pages, brandDeadline)
      let imageColors: string[] = []
      if (found) {
        imageColors = found.mimeType === 'image/svg+xml' ? svgColors(found.bytes) : await sampleDominantColors(found.bytes, found.mimeType)
        logoCandidate = {
          previewDataUrl: `data:${found.mimeType};base64,${bytesToBase64(found.bytes)}`,
          sourceUrl: found.url,
          mimeType: found.mimeType,
          source: found.source,
        }
      }
      colorCandidates = dedupeColors([...cssColors, ...imageColors]).slice(0, 6)
    } catch (err) {
      console.error('brand asset extraction failed (non-fatal):', err)
    }

    let prompt = `WEBSITE: ${pages[0].url}\n`
    for (const page of pages) {
      const block = `\n--- PAGE: ${page.url} (${page.title || 'untitled'}) ---\n${page.text}\n`
      if (prompt.length + block.length > MAX_PROMPT_CHARS) break
      prompt += block
    }
    if (colorCandidates.length) {
      prompt += `\nCOLOR CANDIDATES DETECTED ON SITE: ${colorCandidates.join(', ')}\n`
    }

    const stated = statedProfile(pages[0].html, pages[0].url)
    const extracted: Record<string, unknown> = apiKey === null
      ? { company_name: stripDashes(stated.name), business_description: stripDashes(stated.description) }
      : await chatJSON<Record<string, unknown>>(apiKey, SYSTEM, prompt)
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
      brand_colors_hex: colorCandidates,
    }

    return jsonResponse({
      draft,
      pages: pages.map((p) => ({ url: p.url, title: p.title })),
      logoCandidate, // singular, nullable — see plan's naming clarification
      colorCandidates,
      by_ai: apiKey !== null,
    })
  } catch (err) {
    if (err instanceof CrawlError) return errorResponse(err.message, err.status)
    return aiErrorResponse(err)
  }
})
