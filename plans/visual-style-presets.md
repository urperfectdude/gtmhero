# Plan: visual-style-presets

Requirements: `docs/requirements/visual-style-presets.md`. The Decisions section settles both open
questions. (1) A per-post override may pick **any** of the 7 styles: brand styles are listed first,
the rest under "More styles". (2) `ai_learning` distillation may **add** a style to the brand set,
but only through the normal user-triggered `update-context` distill path. That path creates a
versioned, summarized and restorable version. It is never applied silently by any other function.

All product copy and AI-facing text in this plan (style names, descriptions, specs, rules, prompts)
is written without em dashes or en dashes, and implementers must keep it that way.

## Approach

Add a fixed 7-style catalog in **one server module**, `supabase/functions/_shared/visualStyles.ts`.
It holds ids, names, descriptions, "best for" hints, logo placement, layout guidance, an example
ASCII skeleton, and the full art-direction spec. The frontend gets a **literally identical**
`VISUAL_STYLE_OPTIONS` block (id/name/description only) in `src/lib/visualStyles.ts`, wrapped in
sentinel comments. A tiny `scripts/check-shared-sync.sh` diffs the two blocks and runs as part of
`npm run lint`, so CI fails on drift. This is the same "kept literally identical" convention as
`ContextContent`, but mechanically enforced.

- The brand's selection is a new optional `ContextContent.visual_styles?: string[]`, versioned by
  `update-context`.
- The per-post choice is a nullable `calendar_items.visual_style` (null means brand default).
- Each wireframe/image attempt records `item_generations.visual_style`, so `generate-image` renders
  what was approved.
- All three generation functions share the new **design-quality rules** module
  `_shared/designRules.ts`. It contains the rule text plus a deterministic copy-budget checker.
- The checker runs on every wireframe and stores violations in `item_generations.copy_warnings`.
  The panel shows them with a one-click "Tighten copy" regenerate. Over-budget copy is never silent.
- We add **no automatic repair call**. With BYOK, a second gpt-5 call per wireframe doubles cost and
  latency, and wall-clock pressure is already high.
- `generate-calendar` keeps `headline`/`cta` in budget with a deterministic trim fallback.

Ids are format-checked in SQL (`^[a-z][a-z0-9_]{1,39}$`) but **not enumerated**, so adding or
retiring a catalog style never needs a migration. Unknown ids are ignored at read time everywhere.

Discarded alternatives:
- A DB table for the catalog. It would add RLS and fetching for static product copy.
- The frontend importing the Deno file directly. `tsconfig.app.json` includes only `src`, and Deno
  vs bundler resolution makes that fragile.
- An LLM repair retry for over-budget copy. It costs too much on BYOK and risks the 150s
  wall-clock limit.

## Catalog: ids, names, descriptions (shared block, identical in both files)

```ts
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
```

Ids are persisted in jsonb (`visual_styles`), in `calendar_items.visual_style`,
`item_generations.visual_style` and `item_edits.old_value/new_value`, so they must never be renamed.
A retired style is removed from the block. Stored references to it then fall back to the brand
default.

## Catalog: server-only spec (`_shared/visualStyles.ts`)

```ts
interface StyleSpec {
  bestFor: string           // used by generate-calendar assignment
  logoPlacement: string     // overrides brandKitPrompt's fallback position
  layout: string            // zones and placement for the wireframe
  artDirection: string      // full spec; may contain {DUOTONE_DARK} / {DUOTONE_LIGHT}
  usesHighlight: boolean    // 1 or 2 brand-color headline words
  extraLiteralWords: number // decorative microtype/handwriting allowance on top of the copy budget
  assetGuidance: string     // style-specific asset_requests steer
  exampleAscii: string      // structure-only skeleton (replaces the old fixed template)
}
const SPECS: Record<VisualStyleId, StyleSpec> = { ... }   // type forces one spec per id
export type VisualStyle = (typeof VISUAL_STYLE_OPTIONS)[number] & StyleSpec
export const VISUAL_STYLES: VisualStyle[] = VISUAL_STYLE_OPTIONS.map((o) => ({ ...o, ...SPECS[o.id] }))
```

Helpers, all pure:
- `getVisualStyle(id: unknown): VisualStyle | null`. Returns null for unknown or non-string values.
- `sanitizeStyleIds(raw: unknown): string[]`. Keeps strings that match the id format, deduped, in
  order. Unknown-but-well-formed ids are **kept**, so a future catalog's ids survive a round trip.
- `effectiveBrandStyleIds(content: ContextContent | null): VisualStyleId[]`. Returns the known ids
  from `content.visual_styles` in **catalog order**. If none are known it returns
  `[DEFAULT_VISUAL_STYLE_ID]`.
- `brandDefaultStyleId(content)`. Returns `effectiveBrandStyleIds(content)[0]`, so Modern SaaS hero
  when it is selected or nothing is selected, otherwise the first selected style in catalog order.
- `resolveItemStyle(itemStyle: string | null, content): VisualStyle`. Uses the item's style if it is
  a known id (any catalog style, per decision 1), otherwise the brand default.
- `duotonePair(palette: string[]): { dark: string; light: string } | null`. With 2 or more colors,
  take the first two and put the darker one (by relative luminance) in shadows. With 1 color, pair
  it with `#141414` if it is light (luminance > 0.5), otherwise with `#F4F1EA`. With 0 colors,
  return null.
- `renderArtDirection(style, palette)`. Replaces the `{DUOTONE_*}` placeholders. When
  `duotonePair` returns null it uses "one bold color drawn from the brand style description" and
  "off-white #F4F1EA".
- `styleLabel(id: string | null)`. Returns `"<Name> [<id>]"` for known ids, `"brand default"` for
  empty or null, and `"unknown style [<id>]"` otherwise. This label is used by the edits digest and
  by `contextToPrompt`.

### The seven specs (exact text)

**1. `modern_saas_hero`: Modern SaaS hero**
- bestFor: `product announcements, launches, feature highlights, offers, how-it-works and results posts`
- logoPlacement: `small, top center or top left, with clear space around it`
- layout: `Top: the small logo. Upper third: the headline, set large, with one short subline directly under it. Middle and lower half: ONE large focal visual, which may bleed slightly off an edge or overlap a soft background shape. Bottom: one CTA pill, centered or aligned with the headline. Keep at least a third of the canvas as calm background.`
- artDirection:
  `Premium SaaS marketing graphic. Background: a solid brand color, a smooth two-stop gradient between brand colors, or a light off-white with a faint brand-tinted glow. No busy patterns. Typography: one modern geometric or grotesk sans serif; headline bold to extra-bold, large and tightly set, sentence case; subline regular weight at roughly 40 percent of the headline size. Highlight one or two key headline words in a contrasting brand color or with a brand-color marker underline. Focal visual: exactly one, photoreal or high-end 3D, softly lit with realistic shadows, chosen as a concrete metaphor for the post's point. Examples of the right caliber: a stack of overflowing office binders stamped DELAYED next to an hourglass; a top-down photo of a person working on a laptop with two or three floating UI notification cards linked by hand-drawn dashed arrows; a hand holding a phone with one glassy, frosted card floating above the screen; a person at a desk with floating dashboard cards over a softly blurred office. Floating UI cards are simple: an icon, a title of at most 4 words, one number or status; rounded corners, soft drop shadows, light glassmorphism; at most 3 cards. CTA: one rounded pill in a brand color with short text. Finish: crisp edges, consistent corner radii, generous breathing room.`
- usesHighlight: `true`. extraLiteralWords: `0`. UI card text is described inside bracket zones and is
  not literal copy.
- assetGuidance: `Request a real app or product screenshot when the focal visual shows the product UI, or a real photo of a person only for team or customer posts. Otherwise [].`
- exampleAscii:
  ```
  +------------------------------------------+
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
  +------------------------------------------+
  ```

**2. `surrealist`: Surrealist composition**
- bestFor: `big ideas, vision and mission, metaphors for a customer problem, attention-grabbing awareness posts`
- logoPlacement: `small, in the bottom right or top left corner, never competing with the scene`
- layout: `The surreal scene fills all or most of the canvas. The headline sits in a calm area of the scene (sky, wall, floor or water), in the top or bottom third. The subline is optional. The CTA is optional, small and placed near the headline. No boxes, panels or cards.`
- artDirection:
  `One surreal focal scene built from an unexpected combination: an everyday object at impossible scale (a giant paperclip leaning against a skyscraper, a tiny person climbing a coffee cup), an object in the wrong world (an office chair alone in a vast desert, a staircase rising out of a laptop screen), or a physical metaphor for the post's idea. Photoreal rendering, cinematic soft directional light, long clean shadows, a restrained palette pulled toward the brand colors (the sky, walls or key object carry the brand color). The environment is uncluttered, with large calm areas reserved for type. Typography is minimal: a refined serif or clean sans, small to medium size, high contrast against the scene. Mood: imaginative, quiet, intriguing, gallery quality.`
- usesHighlight: `false`. extraLiteralWords: `0`.
- assetGuidance: `Usually []. Request a real product photo only if the scene depends on the actual product.`
- exampleAscii:
  ```
  +------------------------------------------+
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
  +------------------------------------------+
  ```

**3. `duotone_photo`: Duotone photography**
- bestFor: `culture, team and people stories, customer stories, events, quotes and human moments`
- logoPlacement: `small, in the top left or bottom left corner, in one of the two duotone colors`
- layout: `A full-bleed photo. The headline is very large (2 or 3 lines, may span the full width) and interacts with the subject: partly behind the subject's head or shoulders, or cropped by the canvas edge. The subline is small and tucked into a corner. The CTA is small text or a thin outlined pill near the subline.`
- artDirection:
  `Full-bleed, high-contrast photograph of one clear subject (a person, hands at work, a product or a place) converted to a true duotone using exactly two colors: {DUOTONE_DARK} for the shadows and {DUOTONE_LIGHT} for the highlights. No other hues appear in the photo. Deep shadows, clean highlights, a tight and confident crop. Typography: a heavy condensed or extra-bold grotesk at very large size, in one of the two duotone colors or white, interacting with the photo by overlapping it, sitting behind the subject's silhouette, or bleeding off the edge. Minimal supporting text. Mood: editorial, bold, human.`
- usesHighlight: `false`. extraLiteralWords: `0`.
- assetGuidance: `Often useful: a real photo of the person, team, place or product the post is about. Request it whenever the post names someone or something real.`
- exampleAscii:
  ```
  +------------------------------------------+
  | [LOGO]                                   |
  | [PHOTO: full-bleed duotone portrait]     |
  | HUGE                                     |
  | HEADLINE      [SUBJECT overlaps type]    |
  | WORDS                                    |
  |                                          |
  |                                          |
  | Small subline here           Join us >   |
  +------------------------------------------+
  ```

**4. `brutalist_type`: Brutalist typography**
- bestFor: `thought leadership, hot takes, opinions, manifestos, bold data points`
- logoPlacement: `small, inside a corner cell of the grid, usually bottom right`
- layout: `A visible grid of thin rules divides the canvas into cells. The headline is huge, condensed and uppercase, filling one or two grid rows edge to edge, and may be cropped. The subline sits small in a single cell. Up to 4 tiny microtype labels sit in corners or along the rules. The CTA is a small boxed label. No photo is needed.`
- artDirection:
  `Experimental typographic poster. Huge condensed or ultra-compressed display type, uppercase, tight leading, optionally striped, sliced, outlined or stretched, filling the frame. Thin visible grid lines and rules in near-black or a brand color. Raw textures: photocopy grain, halftone dots, paper noise, slight print misregistration. Palette: raw off-white paper background, near-black type, one brand color used as a hard accent block or on a single word. Small technical microtype in a monospace font (index numbers like 01/04, coordinates, a date, a version tag): at most 4 labels of at most 3 words each, purely decorative. No soft gradients, no glossy 3D, no stock photos. Mood: raw, confident, intellectual.`
- usesHighlight: `true` (one word in the accent block). extraLiteralWords: `10`.
- assetGuidance: `Usually []. Typographic posts rarely need real imagery.`
- exampleAscii:
  ```
  +------------------------------------------+
  | 01/04        | N 52.37        |   2026   |
  |--------------+----------------+----------|
  | HUGE CONDENSED                           |
  | HEADLINE                                 |
  |-------------------+----------------------|
  | Short subline     | [TEXTURE: halftone]  |
  |-------------------+----------------------|
  | > Read more                       [LOGO] |
  +------------------------------------------+
  ```

**5. `swiss_grid`: Swiss grid**
- bestFor: `insights, statistics, frameworks, principles, clear announcements`
- logoPlacement: `small, flush left on the top or bottom margin, aligned to the grid`
- layout: `A strict modular grid with wide margins. The headline is flush left and ragged right, in the upper or lower left. ONE bold geometric shape (circle, square, bar or diagonal band) is the focal element, large and aligned to the grid. The subline is small and flush left under the headline. The CTA is small and flush left. Most of the field stays empty.`
- artDirection:
  `International Typographic Style poster. Strict modular grid, wide consistent margins, asymmetric balance. Typography: a neo-grotesk sans in the spirit of Helvetica or Akzidenz, flush left and ragged right, bold headline, regular-weight subline, hierarchy created by size and weight alone. One bold flat geometric shape (a large circle, square, bar or diagonal band) is the single focal element. Color restraint in the spirit of classic red, black and white: use the primary brand color in place of red, plus near-black and white. No gradients, no shadows, no textures, no photos (unless one small cropped black and white photo is essential). Up to 2 tiny grid labels such as a section number. Mood: rational, precise, timeless.`
- usesHighlight: `false`. extraLiteralWords: `4`.
- assetGuidance: `Usually []. Only request a real photo when one small black and white image is essential to the point.`
- exampleAscii:
  ```
  +------------------------------------------+
  |  [LOGO]                                  |
  |                                          |
  |                 [SHAPE: big brand circle]|
  |                                          |
  |  Headline set                            |
  |  flush left                              |
  |  Short subline, regular weight           |
  |                                          |
  |  Read the guide                      01  |
  +------------------------------------------+
  ```

**6. `soft_3d`: 3D objects + illustration**
- bestFor: `concepts, processes, frameworks, educational posts, seasonal or celebratory posts`
- logoPlacement: `small, top left or bottom center`
- layout: `A poster layout. A balanced cluster of 3D primitives forms the focal composition in the center or lower two thirds. The headline is medium to large, at the top or bottom. A small row of palette dots and fine line geometry act as accents. The CTA is a small pill or short text.`
- artDirection:
  `Poster-like composition of soft, matte 3D primitive shapes (spheres, cylinders, arches, cubes, tori) with a subtle clay or velvet texture, stacked or balanced in an intentional arrangement that hints at the post's idea (balance, growth, connection, steps). Shapes use the brand palette plus soft neutrals, under soft studio lighting with gentle contact shadows. Accents: a small row of palette dots and fine thin line geometry (circles, arcs, crosshairs, dotted paths) in a dark or brand color. Background: a flat light neutral or a muted brand tint. Typography: a clean modern sans, medium weight, with generous tracking on small text. Mood: calm, modern, crafted, poster-like.`
- usesHighlight: `false`. extraLiteralWords: `0`.
- assetGuidance: `Usually []. Shapes are invented; request a real product photo only if the product itself must appear.`
- exampleAscii:
  ```
  +------------------------------------------+
  | [LOGO]                                   |
  |       Headline set medium-large          |
  |                                          |
  |   [FOCAL: balanced matte 3D primitives]  |
  |   [LINES: fine arcs and a dotted path]   |
  |                                          |
  |   [DOTS: row of 4 palette dots]          |
  |   One short subline                      |
  |               ( Learn how )              |
  +------------------------------------------+
  ```

**7. `collage_editorial`: Collage editorial**
- bestFor: `behind the scenes, founder and team stories, community, culture, recaps`
- logoPlacement: `small, as a sticker or stamp in one corner`
- layout: `A layered collage on kraft paper. ONE dominant cut-out photo is the focal element, with torn paper strips behind it. The headline sits on a torn paper label or is set in mixed cut-out type. A handwritten arrow or circle points at the subject. The CTA is a rubber stamp or a small taped label.`
- artDirection:
  `Mixed-media editorial collage. Background: kraft paper or warm recycled cardboard texture. One dominant cut-out black and white photo (a person, hands or an object) with a slightly rough white cut edge, plus at most two smaller supporting scraps. Torn paper pieces in brand colors, strips of masking tape, a rubber stamp mark, hand-drawn circles, underlines or arrows in marker. Headline on a torn paper strip or set in a bold sans mixed with typewriter type. Handwritten notes are decorative and at most 3 words. Real paper shadows and tactile depth. Mood: human, crafted, editorial, warm.`
- usesHighlight: `false`. extraLiteralWords: `3`.
- assetGuidance: `Often useful: a real photo of the founder, team, customer, workspace or event the post is about.`
- exampleAscii:
  ```
  +------------------------------------------+
  | [BG: kraft paper texture]                |
  | [TORN STRIP] Headline on torn paper      |
  |                                          |
  |   [FOCAL: cut-out b/w photo of person]   |
  |   [MARKER: hand-drawn arrow to subject]  |
  |          so true                         |
  |                                          |
  | [TAPE] Short subline on a label          |
  |                  Join us [STAMP]  [LOGO] |
  +------------------------------------------+
  ```

## Design-quality rules (`_shared/designRules.ts`, new)

```ts
export const COPY_BUDGET = { headline: 8, subline: 14, cta: 5 }
const WORDMARK_ALLOWANCE = 3 // company name as plain text when no logo exists
export function countWords(text: string): number // tokens containing a letter or digit (\p{L}|\p{N})
export function literalWordCount(ascii: string): number
export function checkCopyBudget(copy: unknown, ascii: string, style: VisualStyle): string[]
export function fitToBudget(text: string, max: number): string // generate-calendar fallback only
export const DESIGN_RULES_WIREFRAME: (style: VisualStyle) => string
export const DESIGN_RULES_IMAGE: string
```

`literalWordCount` works as follows. Drop lines that are pure borders
(`/^\s*[+|][-+=|\s]*$/`). Strip a leading and a trailing `|`. Remove all `[...]` spans with a
character-level depth counter that carries across lines, so an unclosed bracket still hides
continuation lines. Then count the remaining words.

`checkCopyBudget` returns human-readable violations, for example
`Headline is 11 words (max 8).`, `Subline is 19 words (max 14).`, `CTA is 7 words (max 5).`,
`3 highlighted words (max 2).`, `Highlighting is not used in this style.`,
`Wireframe has 41 words of on-image text (max 30 for Swiss grid).`. The literal limit is
`8 + 14 + 5 + WORDMARK_ALLOWANCE + style.extraLiteralWords`. A missing or malformed `copy` object
adds `On-image copy was not reported; check it manually.`. All checks are deterministic, cost no
API call, and output contains no dashes.

`fitToBudget` works as follows. If the text is within budget, return it unchanged. Otherwise cut at
the last `: , . ? !` boundary that lies within the first `max` words. Failing that, keep `max` words
and drop trailing stopwords (`a an the and or of to for in on at by with`). Finally strip any
trailing punctuation except `?` and `!`.

**DESIGN_RULES_WIREFRAME(style)** (exact text; the bracketed parts are interpolated):
```
DESIGN QUALITY RULES (mandatory for every style):
1. Copy budget for on-image text: headline at most 8 words; optional subline at most 14 words; optional CTA at most 5 words. No other marketing copy: no feature lists, no descriptions, no extra taglines, no website, no handle, no hashtags. The caption carries the detail, not the image.
2. No bullet points, checklists or numbered lists on the image.
3. The logo appears exactly once, as [LOGO], small, at this position: [style.logoPlacement]. No header bar, no footer bar, no repeated logo, handle or URL.
4. Exactly one focal visual. Everything else supports it or is empty space.
5. Generous whitespace: at least a third of the canvas stays empty or quiet background. Show it with empty rows.
6. Clear hierarchy: headline dominant, subline clearly secondary, CTA smallest.
7. [usesHighlight ? "Highlight 1 or 2 headline words in a brand color (list them in copy.highlight_words). Never more than 2." : "This style does not highlight headline words: copy.highlight_words must be []."]
8. [extraLiteralWords > 0 ? "Decorative text allowed by this style (labels, handwritten notes): at most " + extraLiteralWords + " words in total, never marketing copy." : "No decorative text beyond the headline, subline and CTA."]
Before answering, count the words in your headline, subline and CTA and shorten anything over budget.
```

**DESIGN_RULES_IMAGE** (exact text, appended to both image prompt builders):
```
DESIGN QUALITY (mandatory):
- Render only the on-image text given above: the headline, the optional subline, the optional CTA, and any tiny decorative labels the style allows. Add no other words: no extra taglines, feature lists, bullet points, checklists, body paragraphs, URLs, handles or hashtags. Text in UI cards, stamps or labels is 1 to 4 words.
- The logo appears exactly once, small, where the wireframe or style places it. No header bar, no footer bar, no second logo, no repeated brand name.
- Exactly one focal visual. Everything else is quiet background or empty space; keep at least a third of the canvas calm and uncluttered.
- Strong hierarchy: headline dominant, subline clearly smaller, CTA smallest. All text perfectly legible, correctly spelled, with comfortable margins from every edge.
- Professional, design-led finish: consistent alignment and spacing, no clip art, no placeholder or lorem ipsum text, no watermarks.
```

## Schema changes

New file `supabase/migrations/20260710000001_visual_style_presets.sql`. Do not edit any applied
migration.

```sql
-- visual-style-presets: per-item visual style (null = brand default), the style each
-- wireframe/image attempt was generated with, and deterministic copy-budget warnings.
-- Ids are format-checked, not enumerated: the catalog lives in code
-- (supabase/functions/_shared/visualStyles.ts), so catalog changes never need a migration.

alter table public.calendar_items
  add column visual_style text
    constraint calendar_items_visual_style_format
    check (visual_style is null or visual_style ~ '^[a-z][a-z0-9_]{1,39}$');

comment on column public.calendar_items.visual_style is
  'single_graphic only: catalog style id. NULL = brand default (first of the brand''s effective '
  'styles). AI-assigned by generate-calendar (not an item_edit); user overrides are item_edits.';

alter table public.item_generations
  add column visual_style text
    constraint item_generations_visual_style_format
    check (visual_style is null or visual_style ~ '^[a-z][a-z0-9_]{1,39}$'),
  add column copy_warnings text[] not null default '{}';

comment on column public.item_generations.visual_style is
  'Style id the attempt was generated with (wireframe rows; image rows copy it from the wireframe). '
  'NULL on pre-feature rows: consumers fall back to the brand default.';
comment on column public.item_generations.copy_warnings is
  'kind=wireframe: copy-budget violations found by generate-wireframe at insert time. [] = within budget.';
```

RLS: no new table. The existing `own calendar_items` and `own item_generations` policies already
scope the new columns to the owner. No new index is needed.

`src/lib/types.ts`:
- `ContextContent`: add `visual_styles?: string[]` with the comment
  `// visual-style-presets: catalog style ids; optional, empty/absent = Modern SaaS hero`. Make the
  identical edit in `_shared/context.ts`.
- **Do not** add `visual_styles` to `EMPTY_CONTEXT`. Keeping the key absent avoids spurious
  "changed" versions for old-shape contexts (see ContextPage below), and it keeps onboarding output
  unchanged.
- `CalendarItem`: add `visual_style: string | null`.
- `ItemGeneration`: add `visual_style: string | null` and `copy_warnings: string[]`.

## Edge Functions

### `_shared/context.ts`
- Add the `visual_styles?: string[]` field (identical to `types.ts`).
- In `contextToPrompt`, add one entry to `extras`, last in the list:
  `['Brand visual styles for graphics', known.length ? known.map(styleLabel).join(', ') : undefined]`,
  where `known` is the known ids of `content.visual_styles` in catalog order. The line appears only
  when non-empty, so old-shape prompts stay byte-identical. It must be in `contextToPrompt` so that
  `update-context`'s PREVIOUS/NEW diff can see a style change and write a real `change_summary`.
- In `getEditsDigest`, give `field === 'visual_style'` its own line:
  `- changed post visual style: "<styleLabel(old)>" -> "<styleLabel(new)>"`. An empty old value
  renders as "brand default". Other fields are unchanged.

### `_shared/brandKit.ts`
- Change the signature to `brandKitPrompt(kit, context, logoPlacement?: string)`.
- Replace the logo line with:
  `LOGO: the attached image is the official brand logo. Place it exactly once, small, where the wireframe places [LOGO]${logoPlacement ? ` (this style puts it: ${logoPlacement})` : ' (if unspecified: small, top left or top center, with clear space around it)'}. Never place it in a header bar or footer bar and never repeat it. Do not redraw, restyle, recolor, crop or distort it, and do not invent any other logo, wordmark or brand mark.`
- No-logo line: append `Show the company name at most once, small.`
- Palette and BRAND STYLE lines are unchanged.

### `update-context/index.ts`
- **user_edit path:** before the equality check, normalize:
  `const styles = sanitizeStyleIds(newContent.visual_styles); if (styles.length) newContent.visual_styles = styles; else delete newContent.visual_styles`.
  Bad values are ignored, never rejected.
- **distill path:**
  - Add `visual_styles` (array) to the field list in the system prompt. Add the rule:
    `visual_styles is a list of style ids. Echo it verbatim, except: if the edits show the user repeatedly (2 or more times) switching posts to a style id that is not in the list, you may ADD that id, and must then say so in change_summary (e.g. "Added Duotone photography to brand visual styles after repeated overrides"). Never remove a style. Valid ids: <all catalog ids with names>.`
  - Server guard after the call, in a helper `mergeDistilledStyles(current, proposed)`:
    - `added` = known proposed ids that are not in the current known set.
    - If `added` is empty, restore `current.content?.visual_styles` exactly. If it was absent,
      delete the key so the content shape stays the same.
    - Otherwise the result is `sanitizeStyleIds([...(current known ids, or [DEFAULT] if none), ...added])`,
      in catalog order, with any preserved unknown ids appended.
  - Result: AI learning can only add styles, it is visible in version history with a summary, and
    it can be reverted with "Load into editor". This satisfies decision 2.

### `generate-calendar/index.ts`
- `PlannedItem` gets `visual_style?: string`.
- Compute `brandStyles = effectiveBrandStyleIds(context.content).map(getVisualStyle)`.
- In the system prompt JSON shape, add `"visual_style": "<style id or null>"` and append these rules:
  ```
  - headline: at most 8 words. cta: at most 5 words. Both are used verbatim as on-image copy, so make them short and punchy.
  - visual_style: for every "single_graphic" item, pick exactly one id from BRAND VISUAL STYLES below that best fits the post's content. Use null for "carousel" and "video". Never use an id that is not listed.
  - Vary styles sensibly across the month when more than one is listed: launches, product and offer posts lean toward Modern SaaS hero; thought leadership and data toward Swiss grid or Brutalist typography; culture, people and story posts toward Collage editorial or Duotone photography; big-idea posts toward Surrealist composition; concept and how-to posts toward 3D objects + illustration (only among the listed styles). Never use the same style more than 3 posts in a row. If the user's past edits show style overrides, lean toward the styles they switched to (only among the listed styles).
  BRAND VISUAL STYLES (id: name, best for):
  <one line per brand style: `- ${s.id}: ${s.name}, best for ${s.bestFor}`>
  ```
- Row mapping:
  - `visual_style: content_type === 'single_graphic' ? (brandStyleIds.includes(item.visual_style) ? item.visual_style : brandDefault) : null`.
    The model can never inject a style outside the brand set.
  - `headline: fitToBudget(item.headline ?? '', COPY_BUDGET.headline)`
  - `cta: fitToBudget(item.cta ?? '', COPY_BUDGET.cta)`
  - Log `console.warn` when a trim happens.
- After mapping, run a run-length pass. When `brandStyleIds.length >= 2`, walk the single_graphic
  rows in `scheduled_at` order. Any 4th consecutive identical style is changed to the next brand
  style in catalog order, cyclically.
- AI assignments are plain inserts, so no `item_edits` are written (unchanged behavior).

### `generate-wireframe/index.ts`
- After `getCurrentContext`, set
  `const style = resolveItemStyle(item.visual_style, context.content); const palette = (context.content?.brand_colors_hex ?? []).filter(Boolean)`.
- Extend the `previous` select with `visual_style`. Add to the previous block:
  `previousStyleNote = prev style id && prev style id !== style.id ? '\nThe previous wireframe used the ' + name(prev) + ' style. Redo it in the ' + style.name + ' style, keeping only what the feedback asks to keep.' : ''`.
  A feedback regenerate reads `item.visual_style` fresh, so it uses the style currently set on the
  item (requirement 3).
- Inline `assetRequestsRule` is unchanged except for one appended line:
  `Style guidance for requests: ${style.assetGuidance}`.
- The response type adds `copy?: { headline?: string; subline?: string; cta?: string; highlight_words?: string[] }`.
- **Rewritten system prompt** (full text, interpolations in `${}`):
  ```
  You are a senior brand designer. You design ONE social media graphic as an ASCII wireframe that the user approves before an image model renders it.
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
  ${assetRequestsRule}
  ```
- **User message.** Keep the existing lines. After `FORMAT:`, add these lines, each only when
  non-empty:
  - `SUGGESTED HEADLINE (use or tighten): ${item.headline}`
  - `SUGGESTED CTA (use or tighten): ${item.cta}`
  - `BRAND PALETTE: ${palette.join(', ')}`
- **Post-processing.**
  - Copy-budget checks: `copyWarnings = checkCopyBudget(slide.copy, slide.ascii, style)` for slide 0.
  - Strip dashes from `slide.ascii`: `chatJSON` already applies `stripDashesDeep` to every string,
    which covers this requirement. Do **not** run `stripDashes` on the ASCII a second time, because
    its `-` borders are not em dashes and are untouched.
  - Insert `visual_style: style.id` and `copy_warnings: i === 0 ? copyWarnings : []` on each row.
  - Response stays `{ generations: inserted }`.
- `asset_requests` normalization and upload handling are unchanged.

### `generate-image/index.ts`
- Extend the wireframe select with `visual_style`. Compute
  `const style = getVisualStyle(wireframes[0].visual_style) ?? resolveItemStyle(null, context.content)`.
  It is taken from the **selected wireframe**, not the item. Pre-feature rows (null) fall back to
  the brand default.
- New local helper:
  `styleImageBlock(style, kit.palette) = 'VISUAL STYLE: ' + style.name + '\nART DIRECTION: ' + renderArtDirection(style, kit.palette)`.
  Duotone colors come from `kit.palette`, which may include colors sampled from the logo.
- `imagePrompt` (legacy) and `composedPrompt` both:
  - insert `styleImageBlock` before the brand kit block;
  - call `brandKitPrompt(kit, context, style.logoPlacement)`;
  - replace the last line `Flat modern design, strong typographic hierarchy, generous whitespace, no watermarks.`
    with `DESIGN_RULES_IMAGE`. The old line conflicts with the Duotone, Collage and 3D styles.
- `imagePrompt` adds one sentence after "Text in [BRACKETS]...":
  `Follow the wireframe's placement; render no text that is not in the wireframe.`
- Image rows insert `visual_style: style.id` (history only).
- References: still logo first, then item uploads. Caps, skip-on-error, BYOK and `aiErrorResponse`
  are untouched.

`generate-carousel`, `extract-website`, `analyze-csv-import` and `save-openai-key` are unchanged.
The only change they see is that `contextToPrompt` gains a line when the brand has styles.
No new AI-calling function is added.

## Frontend changes

- **`src/lib/visualStyles.ts`** (new): the shared `VISUAL_STYLE_OPTIONS` block (byte-identical),
  plus `isKnownStyle(id)`, `styleName(id)`, `effectiveBrandStyleIds(content)` and
  `brandDefaultStyleId(content)`. These mirror the server helpers (known ids in catalog order, else
  the default).
- **`scripts/check-shared-sync.sh`** (new) extracts both sentinel blocks with
  `sed -n '/BEGIN VISUAL_STYLE_OPTIONS/,/END VISUAL_STYLE_OPTIONS/p'`, runs `diff`, and exits
  non-zero on any difference. In `package.json`, change `lint` to
  `oxlint && sh scripts/check-shared-sync.sh`. `deploy-web.yml` already runs lint, so CI enforces
  the sync.
- **`src/features/visual-styles/queries.ts`** (new): `useBrandVisualStyles()` reads
  `business_contexts.current_version_id` and then `context_versions.content` (RLS-scoped). It
  returns `{ brandIds, defaultId, hasExplicitSelection }`. Query key
  `['context-current', userId, 'visual-styles']`, so ContextPage's existing
  `invalidateQueries({queryKey: ['context-current']})` refreshes it. While loading, callers treat
  the brand set as `[DEFAULT]`, but they disable the picker so it never writes a guess.
- **`src/features/visual-styles/BrandStylesField.tsx`** (new): a multi-select of toggle cards
  (name plus one-line description, check mark when selected) in a 2-column grid.
  - Props: `value: string[] | undefined` and `onChange(next: string[] | undefined)`.
  - Output: known ids in catalog order, followed by any unknown ids preserved unchanged. When the
    result is empty it outputs `undefined`.
  - Helper text: when no known style is selected, show
    "No styles selected. Posts will use Modern SaaS hero.". Otherwise show "The AI picks one of
    these per post. You can still choose any style on an individual post."
- **`src/pages/ContextPage.tsx`**:
  - Change `TextContextKey` to `Exclude<keyof ContextContent, 'brand_colors_hex' | 'visual_styles'>`.
  - Render `<BrandStylesField>` under a "Visual styles" heading, right after the
    `brand_colors`/`ColorSwatches` block (inside the loop's `key === 'brand_colors'` branch, or
    directly after the loop).
  - On save, build `content` so the key is omitted when empty:
    `const { visual_styles, ...rest } = form; const content = { ...rest, ...(visual_styles?.length ? { visual_styles } : {}), logo_asset_id }`.
  - Saving and "Load into editor" keep working, because `restore` spreads `version.content`, which
    either contains the key or does not.
- **`src/features/visual-styles/ItemStylePicker.tsx`** (new). Props:
  `item: CalendarItem`, `disabled: boolean`, `wireframeStyleId: string | null | undefined`.
  - **Chip row.** The brand styles come first. The effective style is chip-highlighted. If
    `item.visual_style` is null, the brand default chip gets a "default" suffix. A "More styles"
    toggle reveals the remaining catalog styles (decision 1). If the item's current style is a
    non-brand style, "More styles" starts expanded so the selection is visible.
  - **Click behavior.** Clicking a chip calls
    `useUpdateItem(item.calendar_id).mutate({ item, changes: { visual_style: id } })`, so
    `useUpdateItem` records the old to new `item_edit` (old `''` means default). Clicking the
    already-effective chip is a no-op, so nothing is written. Selecting a style never touches
    `status` and never invokes a function.
  - **Mismatch hint.** Shown when a wireframe exists and
    `(wireframeStyleId ?? brandDefault) !== effectiveItemStyle`. Text, in small amber:
    "Wireframe uses {A}. Regenerate to apply {B}."
  - The picker is shown only for `single_graphic` items. GenerationPanel already returns early for
    carousel and video.
- **`src/features/calendar/GenerationPanel.tsx`**:
  - Render `<ItemStylePicker item={item} disabled={busy} wireframeStyleId={wireframes.find(w => w.slide_index === 0)?.visual_style} />`
    at the top of Stage 1, above the heading row.
  - Under the wireframe textarea, if `currentWireframe?.copy_warnings?.length`, render an amber box.
    It lists the warnings under the title "On-image copy is over budget" and has a
    `Tighten copy` button that calls
    `wireframeMutation.mutate({ feedback: 'Shorten the on-image copy to fit the copy budget: ' + warnings.join(' ') })`.
    A user who edits the ASCII by hand may still approve: the box is advisory, it does not block.
- **`src/features/calendar/ItemDrawer.tsx`**:
  - Hint text only: Headline FieldGroup hint `"On-image copy, at most 8 words"`, CTA hint
    `"At most 5 words"`.
  - `visual_style` is **not** added to `Draft`/`saveChanges`. The drawer's save therefore never
    overwrites a picker change and never records a spurious style edit.
- `src/features/calendar/queries.ts`: no code change. `useUpdateItem` already records any changed
  field except `status`/`lifecycle_stage`, and `stringify(null)` gives `''`.

## Step-by-step implementation order

1. **Migration and types.** Add `20260710000001_visual_style_presets.sql`. Update
   `src/lib/types.ts` (`ContextContent.visual_styles?`, `CalendarItem.visual_style`,
   `ItemGeneration.visual_style`, `copy_warnings`). Verify: `supabase db reset` applies cleanly, and
   `npm run build` passes.
2. **Catalog.** Add `_shared/visualStyles.ts` (block, specs, helpers), `src/lib/visualStyles.ts`,
   and `scripts/check-shared-sync.sh`, and wire the script into `npm run lint`. Verify:
   `npm run lint` passes. Change one character in one block and confirm lint fails, then revert.
3. **Design rules.** Add `_shared/designRules.ts`. Verify with a scratch Deno eval (see
   Verification). The old 60-word example wireframe must produce warnings, and the 7 example
   skeletons must produce none.
4. **Context plumbing.** Update `_shared/context.ts` (field, `contextToPrompt` line, digest
   mapping). Verify that `contextToPrompt` output for an old-shape content object is byte-identical
   before and after.
5. **`update-context`.** Add sanitize on user_edit and the distill prompt plus
   `mergeDistilledStyles`. Verify by saving the same content twice (`unchanged: true`) and by
   distilling with no style edits (the `visual_styles` key shape is preserved).
6. **ContextPage UI.** Add `BrandStylesField` and the save-payload omission. Verify by clicking
   through (see Verification).
7. **`brandKit.ts`.** Change the logo line and add the `logoPlacement` param. Verify that it
   type-checks via `supabase functions serve` booting `generate-image`.
8. **`generate-calendar`.** Add style assignment, the brand-set guard, the run-length pass and the
   headline/cta budget. Verify by generating a month.
9. **`generate-wireframe`.** Rewrite the prompt, resolve the style, persist `visual_style` and
   `copy_warnings`. Verify by generating wireframes in 3 different styles.
10. **`generate-image`.** Use the wireframe-recorded style, add the style block and rules to both
    prompt paths, pass Duotone colors. Verify by rendering.
11. **Frontend picker.** Add `useBrandVisualStyles`, `ItemStylePicker`, GenerationPanel
    integration, the copy-warning box, and the ItemDrawer hints. Verify by clicking through.
12. **Docs.** Add CLAUDE.md lines under Conventions:
    - the catalog location and the sync script;
    - "`visual_style` overrides are item_edits; AI assignments are not";
    - "`generate-image` uses the wireframe's recorded style".
    Also add one line to the data-flow paragraph.

## Verification

Commands:
- `npm run lint` (includes the catalog sync diff) and `npm run build`.
- `colima start && supabase start && supabase db reset`, which applies all migrations. Then:
  ```sql
  update calendar_items set visual_style = 'Bad Id' where id = '<id>';    -- must fail (format check)
  update calendar_items set visual_style = 'future_style' where id = '<id>'; -- must succeed (not enumerated)
  update calendar_items set visual_style = null where id = '<id>';         -- must succeed
  ```
- `supabase functions serve --no-verify-jwt --env-file supabase/.env.local`, with a real key added
  in Settings.
- Prompt byte-identity: create `/private/tmp/claude-501/s/775419847768/scratchpad/ctx-check.ts`.
  It imports `contextToPrompt` from `supabase/functions/_shared/context.ts` and prints it for an
  old-shape object (the six base fields plus a few optional ones, no `visual_styles`). Run it with
  `deno run` against the current tree and against `git stash` of the change; the outputs must match.
- Copy checker: in the same scratch script, run `checkCopyBudget` on the user's bad example (header
  bar, footer, 3-item checklist, about 60 words). Expect at least the literal-word and headline
  violations. Run it on each style's `exampleAscii` with matching `copy` and expect `[]`.

Flows to click through (`npm run dev`):
1. **Context page.** With no styles selected the note reads "No styles selected. Posts will use
   Modern SaaS hero." Select Swiss grid and Duotone photography and save. A new version appears with
   an AI summary that mentions visual styles. Save again with no changes: "No changes to save."
   Deselect all and save: a new version appears and the key is absent in
   `select content from context_versions order by version_no desc limit 1`.
2. **Old version untouched.** "Load into editor" on a pre-feature version and save without edits.
   No `visual_styles` key is added (check `content ? 'visual_styles'` is false).
3. **Month generation** with brand styles {Swiss, Duotone, Collage}. Check with
   `select content_type, visual_style, headline, cta from calendar_items where calendar_id = '<id>' order by scheduled_at`:
   - every single_graphic row has one of the 3 ids;
   - carousel and video rows are null;
   - no run longer than 3;
   - every headline is at most 8 words and every cta at most 5;
   - `select count(*) from item_edits where field = 'visual_style'` is 0.
4. **Drawer picker.** Open a single_graphic item. Brand styles show first, with "More styles"
   collapsed. Pick Modern SaaS hero from More styles.
   - An `item_edits` row appears: `field='visual_style'`, old `swiss_grid`, new `modern_saas_hero`.
   - `status` is unchanged and no function call fires (Network tab).
   - On a manually created item ("+ Add item"), the chip for the brand default shows "default".
5. **Wireframe.** Generate. The ASCII follows the style (no header/footer bars, `[LOGO]` once).
   `item_generations.visual_style` = the item's style and `copy_warnings` = `{}` in the normal case.
   Switch the item to Duotone: the hint "Wireframe uses Modern SaaS hero. Regenerate to apply
   Duotone photography." appears. Regenerate with feedback: the new row's `visual_style` is
   `duotone_photo` and the prompt said to restyle.
6. **Copy warning.** Edit nothing, but regenerate with the feedback "add a 5-item feature checklist
   and a long tagline". Either the model refuses per the rules, or `copy_warnings` is non-empty and
   the amber box shows with `Tighten copy`. Clicking it regenerates with the auto-filled feedback.
7. **Image.** Approve, then change the item's style to Collage **before** clicking generate. The PNG
   still matches the approved wireframe's style, and the image row's `visual_style` equals the
   wireframe's. The logo appears once and is small (not in a header bar). For Duotone with a
   one-color palette, the photo uses that color plus near-black or off-white.
8. **References.** Upload a requested photo on a Duotone post. It is passed after the logo and named
   in the prompt (post-asset-requests unchanged).
9. **Learning loop.** After 2 or more overrides to a non-brand style, click "Learn from my edits".
   An `ai_learning` version appears. If the style was added, `change_summary` says so and the list
   still contains every previous id (and `modern_saas_hero` if the set was previously empty). Any
   other result means the server guard failed. Next month's generation can now assign that style.
10. **BYOK.** Remove the key in Settings and click Generate wireframe: `<OpenAIKeyGateBanner/>`
    appears (422 `no_openai_key`). The style picker itself still works without a key.
11. **Pre-feature data.** An item whose selected wireframe has `visual_style = null` renders with
    the brand default style, and the panel shows no false mismatch hint when the item style is also
    null.

## Deviations

- **`OnboardingWizard.tsx` type fix (not in the plan).** It has its own
  `TextContextKey = Exclude<keyof ContextContent, 'brand_colors_hex'>`. Once
  `visual_styles?: string[]` was added, the build broke. Like ContextPage, it now also excludes
  `'visual_styles'`. No behavior change: onboarding output still has no `visual_styles` key.
- **The ContextPage field uses `FieldGroup`.** `BrandStylesField` sits inside a
  `<FieldGroup label="Visual styles">` in the `brand_colors` branch, so it matches the other labels.
- **`ItemStylePicker` "More styles" expansion.** When the item's effective style is not a brand
  style, the extra row stays open (it is computed, not only the initial state), so the selected
  chip can never be hidden. The chip label suffix reads "(default)".
- **`styleLabel`/`getVisualStyle` accept `undefined`** as well as null, for convenience with
  untyped rows. Same results.
- **Verification method.** `supabase db reset` was not used (instructions said to apply with
  `supabase migration up --local`). I did not call OpenAI with any real key. The functions were run
  end to end through a scratch Deno harness. It imports the real handlers, talks to the local
  stack with a throwaway user and a fake Vault key, and stubs only `api.openai.com`. The harness
  covered:
  - update-context: normalize, unchanged, diff line, and the distill guard (add-only and restore);
  - generate-calendar: the brand-set guard, the run-length pass, carousel null, the trims, and no
    item_edits;
  - generate-wireframe: the style spec, the palette and suggestion lines, copy_warnings, the
    restyle note, and duotone colors;
  - generate-image: the wireframe-recorded style, the style block and rules, and the no-logo line;
  - the check constraint and RLS.

  The throwaway user and its data were deleted afterwards. The browser click-through flows were not
  run because the browser extension was unavailable.
