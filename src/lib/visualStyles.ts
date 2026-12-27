// visual-style-presets: frontend view of the style catalog. The VISUAL_STYLE_OPTIONS block is
// byte-identical to supabase/functions/_shared/visualStyles.ts (enforced by
// scripts/check-shared-sync.sh in `npm run lint`); the full art-direction specs are server-only.
import type { ContextContent } from './types'

// BEGIN VISUAL_STYLE_OPTIONS (keep byte-identical in src/lib/visualStyles.ts and supabase/functions/_shared/visualStyles.ts; checked by scripts/check-shared-sync.sh)
export const VISUAL_STYLE_OPTIONS = [
  { id: 'modern_saas_hero', name: 'Modern SaaS hero', description: 'Brand-color or light background, a short highlighted headline, one bold focal visual and a CTA pill.' },
  { id: 'surrealist', name: 'Surrealist composition', description: 'One dreamlike scene with unexpected objects and impossible scale, with minimal type.' },
  { id: 'duotone_photo', name: 'Duotone photography', description: 'A high-contrast photo in two brand colors with oversized type that plays with the image.' },
  { id: 'brutalist_type', name: 'Brutalist typography', description: 'Huge condensed display type, visible grid lines, raw textures and tiny technical labels.' },
  { id: 'swiss_grid', name: 'Swiss grid', description: 'Strict grid, flush-left grotesk type and one bold geometric shape in brand colors.' },
  { id: 'soft_3d', name: '3D objects + illustration', description: 'Soft-textured 3D shapes, palette dots and fine line geometry in a poster layout.' },
  { id: 'collage_editorial', name: 'Collage editorial', description: 'Torn paper, cut-out black and white photos, tape, stamps and handwritten marks on kraft paper.' },
] as const
export type VisualStyleId = (typeof VISUAL_STYLE_OPTIONS)[number]['id']
export const DEFAULT_VISUAL_STYLE_ID: VisualStyleId = 'modern_saas_hero'
// END VISUAL_STYLE_OPTIONS

export type VisualStyleOption = (typeof VISUAL_STYLE_OPTIONS)[number]

export function isKnownStyle(id: unknown): id is VisualStyleId {
  return typeof id === 'string' && VISUAL_STYLE_OPTIONS.some((o) => o.id === id)
}

export function getStyleOption(id: unknown): VisualStyleOption | null {
  return VISUAL_STYLE_OPTIONS.find((o) => o.id === id) ?? null
}

export function styleName(id: string | null | undefined): string {
  return getStyleOption(id)?.name ?? 'Unknown style'
}

/** Known ids of the brand's selection in catalog order; [default] when none are known. */
export function effectiveBrandStyleIds(content: ContextContent | null | undefined): VisualStyleId[] {
  const selected = new Set(Array.isArray(content?.visual_styles) ? content.visual_styles : [])
  const known = VISUAL_STYLE_OPTIONS.filter((o) => selected.has(o.id)).map((o) => o.id)
  return known.length ? known : [DEFAULT_VISUAL_STYLE_ID]
}

export function brandDefaultStyleId(content: ContextContent | null | undefined): VisualStyleId {
  return effectiveBrandStyleIds(content)[0]
}
