# Visual Style Presets

Feature slug: `visual-style-presets`

## Problem / goal

The user says the post graphics look "amateur and templated." Their example of a bad one has a
header bar with the logo and handle, a footer bar that repeats the logo and URL, a 3-item checklist
with descriptions, a laptop mockup, and a headline, subline and CTA. That is about 60 words with
every zone filled and no hierarchy. They want professional, design-led output that looks like
their reference examples.

Part of the cause is in the code. The ASCII template in `generate-wireframe/index.ts` hardcodes a
`[LOGO] ... @handle` header and a "brand footer bar". `brandKitPrompt` (`_shared/brandKit.ts`) puts
the logo in a "top-left header if unspecified". Nothing limits how much copy goes on the image.
Nothing gives the image model any art direction beyond "composition, imagery, mood".

Goal: add a fixed catalog of 7 named visual styles with real art direction. The brand picks which
styles it uses. Each post gets one style, which the user can override. Every style follows the same
design-quality rules: little copy, one focal visual, lots of whitespace, and no repeated logo.

## The catalog (fixed, 7 styles)

Each style has a stable identifier, a display name, a one-line description for the UI, and a
detailed art-direction spec. The spec is used by the wireframe step (layout and `graphic_prompt`)
and by the image step. Art direction is text only. The user's reference images are third-party
designs and must not be bundled, embedded or sent to OpenAI.

| # | Name | Gist the spec must capture |
|---|------|----------------------------|
| 1 | Modern SaaS hero (default) | Solid or gradient brand-color background, or a light one. Small logo at top center or top left. Short headline with one or two words highlighted in a brand color, plus one short subline. ONE strong focal visual, e.g. a photoreal 3D object metaphor (stacked binders with a DELAYED stamp and an hourglass), a top-down photo of a person on a laptop with floating UI notification cards and hand-drawn dashed arrows, a hand holding a phone with a glassy floating card, or a person at a desk with floating dashboard cards over a blurred office. One CTA pill. Generous whitespace. |
| 2 | Surrealist composition | Unexpected combinations of objects, unusual scale, imaginative environments. One surreal focal scene with minimal type. |
| 3 | Duotone photography | High-contrast photo rendered in exactly two brand colors, with very large type that interacts with the photo. |
| 4 | Brutalist / experimental typography | Huge condensed or striped display type, visible grid lines, raw textures, small technical microtype. |
| 5 | Swiss / International Typographic Style | Strict grid, flush-left grotesk type, bold geometric shapes. Restraint in the spirit of red/black/white, using brand colors instead. |
| 6 | 3D objects + modern illustration | Soft-textured 3D primitive shapes, palette dots, fine line geometry. Poster-like. |
| 7 | Collage / mixed-media editorial | Torn paper, cut-out black-and-white photos, tape, handwritten marks, stamps, kraft-paper background. |

The names, descriptions and specs are product copy and AI input, so they must contain no em dashes.

## User stories

### 1. Brand-level style selection in Business Context

As a user, I can choose which visual styles my brand uses so that my posts only use looks that fit
my brand.

Acceptance criteria:
- The Business Context page (`ContextPage`) shows all 7 styles as a multi-select (e.g. toggle
  cards or chips). Each shows its name and one-line description.
- Saving creates a new context version through the existing `update-context` flow, with an
  AI-written `change_summary`. It is append-only like every other context field, and unchanged
  content does not create a version (key-order-independent comparison applies).
- It is stored as a new **optional** `ContextContent` field holding a list of style identifiers. The
  field is added identically to `src/lib/types.ts` and `supabase/functions/_shared/context.ts`.
  Older versions without the field stay valid.
- With nothing selected, the brand's effective set is exactly ["Modern SaaS hero"]. The UI says so,
  e.g. "No styles selected. Posts will use Modern SaaS hero."
- If `contextToPrompt` includes the field, it adds the line only when the list is non-empty. That
  keeps prompts for old-shape contexts byte-identical.
- Unknown identifiers in stored content (e.g. from a future catalog change) are ignored, never
  treated as an error.

### 2. AI assigns a style per post on month generation

As a user, each generated post already has a sensible style, so the month looks varied but stays
on-brand.

Acceptance criteria:
- `generate-calendar` assigns every `single_graphic` item exactly one style from the brand's
  effective set.
- It varies styles sensibly by content, e.g. product announcements and launches lean toward
  Modern SaaS hero, thought leadership toward Swiss or Brutalist, and culture or story posts toward
  Collage or Duotone. It avoids long runs of the same style when the brand has several.
- If the model returns a style outside the brand's effective set, or none at all, the server
  replaces it with the brand default (never a style the brand did not select).
- Carousel and video items get no style (carousels are text-only and video is "coming soon").
- AI-assigned styles are **not** recorded as `item_edits`.

### 3. Per-post override in the item drawer

As a user, I can quickly change a post's style before I generate its wireframe.

Acceptance criteria:
- In `GenerationPanel` (inside `ItemDrawer`), `single_graphic` items show the current style as a
  compact chip row or select. One click changes it.
- The picker lists the brand's selected styles first and the other catalog styles after them.
  (Whether non-brand styles appear at all is open question 1.)
- Items with no stored style (existing items, manually created items, items whose type changed to
  `single_graphic`) display and use the brand default, labeled as the default.
- Changing the style does not change `status` and does not start any generation on its own.
- The next "Generate wireframe" uses the new style. A regenerate-with-feedback keeps the style
  currently set on the item.
- If the selected wireframe was made with a different style than the item's current one, the panel
  shows a short hint, e.g. "Wireframe uses Swiss. Regenerate to apply Duotone."
- **Learning loop decision:** a user override **is** an `item_edit`. `useUpdateItem` records it as
  a normal field change (old style to new style) because it signals preference. It then flows
  through `getEditsDigest` into future `generate-calendar` assignments and into `ai_learning`
  distillation via `update-context`. The digest must show style names (or stable identifiers the
  prompt can interpret), not opaque values.

### 4. Style-driven wireframe

As a user, my wireframe follows my chosen style's layout conventions instead of a fixed
header/body/footer template.

Acceptance criteria:
- `generate-wireframe` gets the item's style (or the brand default) and that style's
  art-direction spec. The hardcoded header and footer example template is removed or replaced with
  layout guidance for the style. Layout zones and their placement follow the style.
- The style used is saved with each wireframe attempt so history shows it and the image step can
  use it.
- `graphic_prompt` includes the style's art direction, the focal visual, typography treatment and
  color use. It still names any user-uploaded reference images (post-asset-requests behavior is
  unchanged).
- `asset_requests` still works. Requests must fit the style. For example, Duotone or Collage may
  ask for a real photo of a person, while Swiss or Brutalist usually returns [].
- Output contains no em dashes, using the same server-side sanitizing as asset requests.

### 5. Design-quality rules on every graphic

As a user, every graphic looks designed, not filled in.

Acceptance criteria (enforced in the wireframe prompt and repeated in the image prompt):
- Copy budget for on-image text: headline of 8 words or fewer, optional subline of 14 words or
  fewer, CTA of 5 words or fewer. No other marketing copy.
- No bullet or checklist blocks unless the style's spec calls for them. Brutalist microtype counts
  as decorative (index numbers, coordinates, short labels) and is limited in the style spec.
- The logo appears **once**, small, at the position the style specifies. No header or footer bars
  by default. No repeated handle or URL.
- Exactly one focal visual. Generous whitespace.
- One or two highlight words in a brand color (if the style uses highlighting).
- The copy budget is checked on the wireframe output. Exact enforcement is up to the architect.
  Over-budget copy must never pass through silently unchecked.
- `generate-calendar` also keeps the item's `headline` and `cta` fields within the same budget, so
  they stay usable as on-image copy.

### 6. Image rendering honors the style and the brand kit

As a user, the rendered PNG matches the approved wireframe's style and stays on-brand.

Acceptance criteria:
- `generate-image` uses the style recorded on the **selected wireframe attempt**, not the item's
  current value, so the image matches what was approved. Attempts from before this feature fall
  back to the brand default.
- The image prompt includes the style's art-direction spec and the design-quality rules. Both the
  `composedPrompt` path and the legacy `imagePrompt` fallback get them.
- Brand kit unchanged: the real logo is still the first reference image and is reproduced exactly.
  The exact hex palette is still pinned. `brandKitPrompt`'s logo position default ("top-left
  header") must no longer force a header. The logo goes where the style or wireframe puts it.
- Duotone uses two colors from the brand palette, the first two unless the spec says otherwise. If
  the palette has fewer than two colors, it pairs the one brand color with near-black or off-white.
- User-uploaded reference images (post-asset-requests) still pass through as labeled references
  after the logo, with the same caps and skip-on-error behavior.
- BYOK is unchanged. Calls bill against the user's own key, and a missing key still maps to
  `422 no_openai_key`.

## Scope

In scope:
- The fixed 7-style catalog with name, description and text-only art-direction spec.
- Brand-level multi-select on the Context page, as a versioned optional `ContextContent` field.
- Per-item style: AI-assigned on month generation, user-overridable in `GenerationPanel`, recorded
  per wireframe attempt.
- Style-aware prompts in `generate-calendar`, `generate-wireframe` and `generate-image`, plus the
  shared design-quality rules.
- Overrides recorded as `item_edits`.

Out of scope (non-goals):
- Bundling or sending the user's reference designs. Preview thumbnails or sample images per style.
- User-defined or custom styles, or editing the art-direction specs in the UI.
- Styles for carousels (text-only today) and video ("coming soon"). Social publishing (v1 is
  download-only).
- Choosing a style in the onboarding wizard. New users get the default until they set it on the
  Context page.
- Backfilling styles onto existing items (they use the brand default on the fly).
- Automatically regenerating wireframes or graphics when a style changes.
- Per-post fine-tuning beyond picking a style (feedback text and `design_instructions` still cover
  that).

## Data & AI impact

- **`ContextContent`:** new optional list-of-style-identifiers field, kept literally identical in
  both type files. It is versioned through `update-context` with no new source. Stable identifiers
  are required because they persist in jsonb and in `item_edits`.
- **`calendar_items`:** new nullable per-item style value. Null means brand default. Append-only
  migration, `src/lib/types.ts` kept in sync. The existing owner-scoped RLS on `calendar_items`
  covers it, so no new table or policy is expected. If the architect adds a constraint on allowed
  values, it must allow null and must not make future catalog changes painful.
- **`item_generations`:** each wireframe attempt records the style it was generated with. It is
  nullable for historical rows. RLS is unchanged.
- **Catalog location:** the specs are needed server-side (prompts). Names and descriptions are
  needed client-side (pickers). The architect decides how to keep them in sync. Like the
  `ContextContent` rule, they must not drift.
- **Edge Functions / prompts:** `generate-calendar` (assignment, headline/cta budget),
  `generate-wireframe` (style spec, template replaced, quality rules, style saved per attempt),
  `generate-image` (style spec plus rules in both prompt paths, Duotone colors), and
  `_shared/brandKit.ts` (`brandKitPrompt` logo default). No new AI-calling function. If one is
  added, it follows BYOK (`resolveOpenAIKey`, `aiErrorResponse`).
- **Learning loops:** overrides go into `item_edits` as normal field changes, while AI assignments
  and `status` changes do not. Style preferences can be distilled into an `ai_learning` context
  version through the existing `update-context` path. The brand style selection itself is a context
  version like any other.

## Open questions

1. **Can a per-post override pick a style the brand has not selected?** Recommendation: yes. Show
   the brand's styles first and the rest under "More styles", since the brand set guides the AI but
   should not block the user. The alternative is to restrict overrides to the brand's set.
2. **Should the AI later suggest adding styles to the brand set?** For example, `ai_learning`
   distillation proposes adding Duotone after repeated overrides to it. Recommendation: allow it
   only as part of the normal reviewable `update-context` proposal, never applied automatically.

## Decisions (open questions resolved by the user, 2026-12-10)

1. **Per-post overrides may use any of the 7 styles.** The drawer shows the brand's selected styles
   first and the remaining ones under "More styles".
2. **AI learning may suggest adding a style to the brand set**, only as part of the normal
   reviewable `update-context` proposal (e.g. after repeated overrides to a non-brand style), never
   applied automatically.
