// Loads what the image model needs to stay on-brand: the user's real logo file (sent to
// gpt-image as a reference image so it is reproduced, not invented) and an exact hex palette.
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import type { ContextContent } from './context.ts'
import type { ReferenceImage } from './openai.ts'
import { sampleDominantColors } from '../extract-website/brand.ts'

export interface BrandKit {
  logo: ReferenceImage | null
  palette: string[] // hex, most important first
}

// /v1/images/edits accepts only these as input images.
const EDITABLE_TYPES = ['image/png', 'image/jpeg', 'image/webp']

export async function loadBrandKit(
  admin: SupabaseClient,
  userId: string,
  context: ContextContent | null,
): Promise<BrandKit> {
  // Prefer the logo pinned on the current context version, else the newest active one.
  const { data: logos } = await admin
    .from('brand_logos')
    .select('id, storage_path, mime_type, filename, is_active, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
  const row =
    logos?.find((l) => l.id === context?.logo_asset_id) ?? logos?.find((l) => l.is_active) ?? null

  let logo: ReferenceImage | null = null
  if (row && EDITABLE_TYPES.includes(row.mime_type)) {
    const { data: blob } = await admin.storage.from('brand-logos').download(row.storage_path)
    if (blob) {
      logo = { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: row.mime_type, filename: row.filename }
    }
  }

  let palette = (context?.brand_colors_hex ?? []).filter(Boolean)
  if (palette.length === 0 && logo) palette = await sampleDominantColors(logo.bytes, logo.mimeType)

  return { logo, palette: palette.slice(0, 5) }
}

/** Prompt block that pins the model to the brand kit. logoPlacement comes from the visual style. */
export function brandKitPrompt(kit: BrandKit, context: ContextContent | null, logoPlacement?: string): string {
  const lines: string[] = []
  if (kit.logo) {
    lines.push(
      `LOGO: the attached image is the official brand logo. Place it exactly once, small, where the wireframe places [LOGO]${logoPlacement ? ` (this style puts it: ${logoPlacement})` : ' (if unspecified: small, top left or top center, with clear space around it)'}. Never place it in a header bar or footer bar and never repeat it. Do not redraw, restyle, recolor, crop or distort it, and do not invent any other logo, wordmark or brand mark.`,
    )
  } else {
    lines.push('LOGO: none provided. Do not invent a logo, icon mark or stylized wordmark; use the company name as plain text if needed. Show the company name at most once, small.')
  }
  if (kit.palette.length) {
    lines.push(
      `BRAND PALETTE (use these exact colors as the dominant colors; only neutrals like white, off-white or near-black besides them): ${kit.palette.join(', ')}`,
    )
  }
  if (context) {
    lines.push(`BRAND STYLE: ${[context.brand_colors, `Tone: ${context.tone}`].filter(Boolean).join('. ')}`)
  }
  return lines.join('\n')
}
