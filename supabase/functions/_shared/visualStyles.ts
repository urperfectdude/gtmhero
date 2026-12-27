// visual-style-presets: the fixed catalog of visual styles a brand can pick for its graphics.
// The VISUAL_STYLE_OPTIONS block is mirrored byte-for-byte in src/lib/visualStyles.ts
// (scripts/check-shared-sync.sh fails `npm run lint` on drift). The full art-direction specs
// below are server-only. Ids are persisted (jsonb, calendar_items, item_generations,
// item_edits): never rename one. A retired style is removed from the block and stored
// references to it fall back to the brand default.
import type { ContextContent } from './context.ts'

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

export const STYLE_ID_PATTERN = /^[a-z][a-z0-9_]{1,39}$/

interface StyleSpec {
  bestFor: string // used by generate-calendar assignment
  logoPlacement: string // overrides brandKitPrompt's fallback position
  layout: string // zones and placement for the wireframe
  artDirection: string // full spec; may contain {DUOTONE_DARK} / {DUOTONE_LIGHT}
  usesHighlight: boolean // 1 or 2 brand-color headline words
  extraLiteralWords: number // decorative microtype/handwriting allowance on top of the copy budget
  assetGuidance: string // style-specific asset_requests steer
  exampleAscii: string // structure-only skeleton
}

const SPECS: Record<VisualStyleId, StyleSpec> = {
  modern_saas_hero: {
    bestFor: 'product announcements, launches, feature highlights, offers, how-it-works and results posts',
    logoPlacement: 'small, top center or top left, with clear space around it',
    layout:
      'Top: the small logo. Upper third: the headline, set large, with one short subline directly under it. Middle and lower half: ONE large focal visual, which may bleed slightly off an edge or overlap a soft background shape. Bottom: one CTA pill, centered or aligned with the headline. Keep at least a third of the canvas as calm background.',
    artDirection:
      "Premium SaaS marketing graphic. Background: a solid brand color, a smooth two-stop gradient between brand colors, or a light off-white with a faint brand-tinted glow. No busy patterns. Typography: one modern geometric or grotesk sans serif; headline bold to extra-bold, large and tightly set, sentence case; subline regular weight at roughly 40 percent of the headline size. Highlight one or two key headline words in a contrasting brand color or with a brand-color marker underline. Focal visual: exactly one, photoreal or high-end 3D, softly lit with realistic shadows, chosen as a concrete metaphor for the post's point. Examples of the right caliber: a stack of overflowing office binders stamped DELAYED next to an hourglass; a top-down photo of a person working on a laptop with two or three floating UI notification cards linked by hand-drawn dashed arrows; a hand holding a phone with one glassy, frosted card floating above the screen; a person at a desk with floating dashboard cards over a softly blurred office. Floating UI cards are simple: an icon, a title of at most 4 words, one number or status; rounded corners, soft drop shadows, light glassmorphism; at most 3 cards. CTA: one rounded pill in a brand color with short text. Finish: crisp edges, consistent corner radii, generous breathing room.",
    usesHighlight: true,
    extraLiteralWords: 0,
    assetGuidance:
      'Request a real app or product screenshot when the focal visual shows the product UI, or a real photo of a person only for team or customer posts. Otherwise [].',
    exampleAscii: `+------------------------------------------+
|                 [LOGO]                   |
|                                          |
|         Short bold headline here         |
|       One short supporting subline       |
|                                          |
|  [FOCAL: hand holding phone, glass card] |
|  [UI CARD: check icon, 2 word status]    |
|                                          |
|              ( Get started )             |
|                                          |
+------------------------------------------+`,
  },
  surrealist: {
    bestFor: 'big ideas, vision and mission, metaphors for a customer problem, attention-grabbing awareness posts',
    logoPlacement: 'small, in the bottom right or top left corner, never competing with the scene',
    layout:
      'The surreal scene fills all or most of the canvas. The headline sits in a calm area of the scene (sky, wall, floor or water), in the top or bottom third. The subline is optional. The CTA is optional, small and placed near the headline. No boxes, panels or cards.',
    artDirection:
      "One surreal focal scene built from an unexpected combination: an everyday object at impossible scale (a giant paperclip leaning against a skyscraper, a tiny person climbing a coffee cup), an object in the wrong world (an office chair alone in a vast desert, a staircase rising out of a laptop screen), or a physical metaphor for the post's idea. Photoreal rendering, cinematic soft directional light, long clean shadows, a restrained palette pulled toward the brand colors (the sky, walls or key object carry the brand color). The environment is uncluttered, with large calm areas reserved for type. Typography is minimal: a refined serif or clean sans, small to medium size, high contrast against the scene. Mood: imaginative, quiet, intriguing, gallery quality.",
    usesHighlight: false,
    extraLiteralWords: 0,
    assetGuidance: 'Usually []. Request a real product photo only if the scene depends on the actual product.',
    exampleAscii: `+------------------------------------------+
| [SCENE: full-bleed surreal environment]  |
|                                          |
|     Quiet headline in the open sky       |
|                                          |
|                                          |
|   [FOCAL: object at impossible scale]    |
|   [DETAIL: tiny figure, long shadow]     |
|                                          |
|                                          |
|                                  [LOGO]  |
+------------------------------------------+`,
  },
  duotone_photo: {
    bestFor: 'culture, team and people stories, customer stories, events, quotes and human moments',
    logoPlacement: 'small, in the top left or bottom left corner, in one of the two duotone colors',
    layout:
      "A full-bleed photo. The headline is very large (2 or 3 lines, may span the full width) and interacts with the subject: partly behind the subject's head or shoulders, or cropped by the canvas edge. The subline is small and tucked into a corner. The CTA is small text or a thin outlined pill near the subline.",
    artDirection:
      "Full-bleed, high-contrast photograph of one clear subject (a person, hands at work, a product or a place) converted to a true duotone using exactly two colors: {DUOTONE_DARK} for the shadows and {DUOTONE_LIGHT} for the highlights. No other hues appear in the photo. Deep shadows, clean highlights, a tight and confident crop. Typography: a heavy condensed or extra-bold grotesk at very large size, in one of the two duotone colors or white, interacting with the photo by overlapping it, sitting behind the subject's silhouette, or bleeding off the edge. Minimal supporting text. Mood: editorial, bold, human.",
    usesHighlight: false,
    extraLiteralWords: 0,
    assetGuidance:
      'Often useful: a real photo of the person, team, place or product the post is about. Request it whenever the post names someone or something real.',
    exampleAscii: `+------------------------------------------+
| [LOGO]                                   |
| [PHOTO: full-bleed duotone portrait]     |
| HUGE                                     |
| HEADLINE      [SUBJECT overlaps type]    |
| WORDS                                    |
|                                          |
|                                          |
| Small subline here           Join us >   |
+------------------------------------------+`,
  },
  brutalist_type: {
    bestFor: 'thought leadership, hot takes, opinions, manifestos, bold data points',
    logoPlacement: 'small, inside a corner cell of the grid, usually bottom right',
    layout:
      'A visible grid of thin rules divides the canvas into cells. The headline is huge, condensed and uppercase, filling one or two grid rows edge to edge, and may be cropped. The subline sits small in a single cell. Up to 4 tiny microtype labels sit in corners or along the rules. The CTA is a small boxed label. No photo is needed.',
    artDirection:
      'Experimental typographic poster. Huge condensed or ultra-compressed display type, uppercase, tight leading, optionally striped, sliced, outlined or stretched, filling the frame. Thin visible grid lines and rules in near-black or a brand color. Raw textures: photocopy grain, halftone dots, paper noise, slight print misregistration. Palette: raw off-white paper background, near-black type, one brand color used as a hard accent block or on a single word. Small technical microtype in a monospace font (index numbers like 01/04, coordinates, a date, a version tag): at most 4 labels of at most 3 words each, purely decorative. No soft gradients, no glossy 3D, no stock photos. Mood: raw, confident, intellectual.',
    usesHighlight: true,
    extraLiteralWords: 10,
    assetGuidance: 'Usually []. Typographic posts rarely need real imagery.',
    exampleAscii: `+------------------------------------------+
| 01/04        | N 52.37        |   2026   |
|--------------+----------------+----------|
| HUGE CONDENSED                           |
| HEADLINE                                 |
|-------------------+----------------------|
| Short subline     | [TEXTURE: halftone]  |
|-------------------+----------------------|
| > Read more                       [LOGO] |
+------------------------------------------+`,
  },
  swiss_grid: {
    bestFor: 'insights, statistics, frameworks, principles, clear announcements',
    logoPlacement: 'small, flush left on the top or bottom margin, aligned to the grid',
    layout:
      'A strict modular grid with wide margins. The headline is flush left and ragged right, in the upper or lower left. ONE bold geometric shape (circle, square, bar or diagonal band) is the focal element, large and aligned to the grid. The subline is small and flush left under the headline. The CTA is small and flush left. Most of the field stays empty.',
    artDirection:
      'International Typographic Style poster. Strict modular grid, wide consistent margins, asymmetric balance. Typography: a neo-grotesk sans in the spirit of Helvetica or Akzidenz, flush left and ragged right, bold headline, regular-weight subline, hierarchy created by size and weight alone. One bold flat geometric shape (a large circle, square, bar or diagonal band) is the single focal element. Color restraint in the spirit of classic red, black and white: use the primary brand color in place of red, plus near-black and white. No gradients, no shadows, no textures, no photos (unless one small cropped black and white photo is essential). Up to 2 tiny grid labels such as a section number. Mood: rational, precise, timeless.',
    usesHighlight: false,
    extraLiteralWords: 4,
    assetGuidance: 'Usually []. Only request a real photo when one small black and white image is essential to the point.',
    exampleAscii: `+------------------------------------------+
|  [LOGO]                                  |
|                                          |
|                 [SHAPE: big brand circle]|
|                                          |
|  Headline set                            |
|  flush left                              |
|  Short subline, regular weight           |
|                                          |
|  Read the guide                      01  |
+------------------------------------------+`,
  },
  soft_3d: {
    bestFor: 'concepts, processes, frameworks, educational posts, seasonal or celebratory posts',
    logoPlacement: 'small, top left or bottom center',
    layout:
      'A poster layout. A balanced cluster of 3D primitives forms the focal composition in the center or lower two thirds. The headline is medium to large, at the top or bottom. A small row of palette dots and fine line geometry act as accents. The CTA is a small pill or short text.',
    artDirection:
      "Poster-like composition of soft, matte 3D primitive shapes (spheres, cylinders, arches, cubes, tori) with a subtle clay or velvet texture, stacked or balanced in an intentional arrangement that hints at the post's idea (balance, growth, connection, steps). Shapes use the brand palette plus soft neutrals, under soft studio lighting with gentle contact shadows. Accents: a small row of palette dots and fine thin line geometry (circles, arcs, crosshairs, dotted paths) in a dark or brand color. Background: a flat light neutral or a muted brand tint. Typography: a clean modern sans, medium weight, with generous tracking on small text. Mood: calm, modern, crafted, poster-like.",
    usesHighlight: false,
    extraLiteralWords: 0,
    assetGuidance:
      'Usually []. Shapes are invented; request a real product photo only if the product itself must appear.',
    exampleAscii: `+------------------------------------------+
| [LOGO]                                   |
|       Headline set medium-large          |
|                                          |
|   [FOCAL: balanced matte 3D primitives]  |
|   [LINES: fine arcs and a dotted path]   |
|                                          |
|   [DOTS: row of 4 palette dots]          |
|   One short subline                      |
|               ( Learn how )              |
+------------------------------------------+`,
  },
  collage_editorial: {
    bestFor: 'behind the scenes, founder and team stories, community, culture, recaps',
    logoPlacement: 'small, as a sticker or stamp in one corner',
    layout:
      'A layered collage on kraft paper. ONE dominant cut-out photo is the focal element, with torn paper strips behind it. The headline sits on a torn paper label or is set in mixed cut-out type. A handwritten arrow or circle points at the subject. The CTA is a rubber stamp or a small taped label.',
    artDirection:
      'Mixed-media editorial collage. Background: kraft paper or warm recycled cardboard texture. One dominant cut-out black and white photo (a person, hands or an object) with a slightly rough white cut edge, plus at most two smaller supporting scraps. Torn paper pieces in brand colors, strips of masking tape, a rubber stamp mark, hand-drawn circles, underlines or arrows in marker. Headline on a torn paper strip or set in a bold sans mixed with typewriter type. Handwritten notes are decorative and at most 3 words. Real paper shadows and tactile depth. Mood: human, crafted, editorial, warm.',
    usesHighlight: false,
    extraLiteralWords: 3,
    assetGuidance:
      'Often useful: a real photo of the founder, team, customer, workspace or event the post is about.',
    exampleAscii: `+------------------------------------------+
| [BG: kraft paper texture]                |
| [TORN STRIP] Headline on torn paper      |
|                                          |
|   [FOCAL: cut-out b/w photo of person]   |
|   [MARKER: hand-drawn arrow to subject]  |
|          so true                         |
|                                          |
| [TAPE] Short subline on a label          |
|                  Join us [STAMP]  [LOGO] |
+------------------------------------------+`,
  },
}

export type VisualStyle = (typeof VISUAL_STYLE_OPTIONS)[number] & StyleSpec

export const VISUAL_STYLES: VisualStyle[] = VISUAL_STYLE_OPTIONS.map((o) => ({ ...o, ...SPECS[o.id] }))

const BY_ID = new Map<string, VisualStyle>(VISUAL_STYLES.map((s) => [s.id, s]))

/** The catalog style for an id, or null for unknown / non-string values. */
export function getVisualStyle(id: unknown): VisualStyle | null {
  return typeof id === 'string' ? (BY_ID.get(id) ?? null) : null
}

/** Well-formed ids, deduped, in input order. Unknown-but-well-formed ids are kept so a future
 * catalog's ids survive a round trip. */
export function sanitizeStyleIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const v of raw) {
    if (typeof v === 'string' && STYLE_ID_PATTERN.test(v) && !out.includes(v)) out.push(v)
  }
  return out
}

/** Known ids of the brand's selection in catalog order; [default] when none are known. */
export function effectiveBrandStyleIds(content: ContextContent | null): VisualStyleId[] {
  const selected = new Set(Array.isArray(content?.visual_styles) ? content.visual_styles : [])
  const known = VISUAL_STYLES.filter((s) => selected.has(s.id)).map((s) => s.id)
  return known.length ? known : [DEFAULT_VISUAL_STYLE_ID]
}

export function brandDefaultStyleId(content: ContextContent | null): VisualStyleId {
  return effectiveBrandStyleIds(content)[0]
}

/** The item's style when it is any known catalog id, otherwise the brand default. */
export function resolveItemStyle(itemStyle: string | null | undefined, content: ContextContent | null): VisualStyle {
  return getVisualStyle(itemStyle) ?? BY_ID.get(brandDefaultStyleId(content))!
}

function luminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  let h = m[1]
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Shadow (dark) and highlight (light) colors for the Duotone style, from the brand palette. */
export function duotonePair(palette: string[]): { dark: string; light: string } | null {
  const colors = palette.filter((c) => luminance(c) !== null)
  if (colors.length === 0) return null
  if (colors.length === 1) {
    const c = colors[0]
    return luminance(c)! > 0.5 ? { dark: '#141414', light: c } : { dark: c, light: '#F4F1EA' }
  }
  const [a, b] = colors
  return luminance(a)! <= luminance(b)! ? { dark: a, light: b } : { dark: b, light: a }
}

/** The style's art direction with the duotone placeholders filled from the palette. */
export function renderArtDirection(style: VisualStyle, palette: string[]): string {
  const pair = duotonePair(palette)
  return style.artDirection
    .replaceAll('{DUOTONE_DARK}', pair?.dark ?? 'one bold color drawn from the brand style description')
    .replaceAll('{DUOTONE_LIGHT}', pair?.light ?? 'off-white #F4F1EA')
}

/** Human label for prompts and the edits digest. */
export function styleLabel(id: string | null | undefined): string {
  if (!id) return 'brand default'
  const s = getVisualStyle(id)
  return s ? `${s.name} [${s.id}]` : `unknown style [${id}]`
}
