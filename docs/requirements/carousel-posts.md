# Carousel Posts

Feature slug: `carousel-posts` (PRD §7, delivery plan item 4 — last item in the delivery plan)

## Problem / goal

In the user's words (PRD §7): "Each calendar item has: Generate Content. Initially support only:
Single Graphic Post, Carousel (text only initially). Video generation UI should exist but remain
disabled, showing 'Coming Soon'. Generated output includes: Headline, Hook, Caption, Hashtags,
Graphic prompt, Design instructions, CTA, Alt text."

Today's build (confirmed by reading `src/features/calendar/{GenerationPanel,ItemDrawer,queries}.tsx`,
`supabase/functions/{generate-wireframe,generate-image,generate-calendar}/index.ts`, and
`supabase/migrations/20260706000001_init.sql`) already has `content_type` as a three-way enum
(`single_graphic` / `carousel` / `video`) with a working selector in `ItemDrawer`, and video is
already correctly disabled end-to-end (`GenerationPanel` shows a "coming soon" panel,
`generate-wireframe` rejects it with a 422) — **PRD story 3 (video UI disabled) is already
satisfied**; this feature only needs to confirm it doesn't regress.

Two real gaps remain, and one existing behavior actively **contradicts** the PRD and must change:

1. **Carousel is not text-only today — it silently generates real images.** `content_type ===
   'carousel'` currently runs through the *exact same* wireframe→image pipeline as
   `single_graphic`, just with `CAROUSEL_SLIDES = 5` ASCII wireframes and 5 `gpt-image-1` renders
   (`generate-wireframe/index.ts:11,36`, `generate-image/index.ts:75,92-93`). This predates the
   PRD's explicit "Carousel (text only initially)" instruction and must be replaced by a text-only
   flow — this is the load-bearing change in this feature, not an incremental addition.
2. **The generated-output field set is incomplete.** Today's per-item generated content is just
   `title`, `caption`, `hashtags` (`calendar_items` columns) plus an ASCII `wireframe_text` and an
   ephemeral, never-stored image prompt built inline in `generate-image`'s `imagePrompt()` function.
   Missing entirely: a distinct **headline**, **hook**, **CTA**, **design instructions**, a
   **stored/editable graphic prompt**, and **alt text** (today's `<img alt="Slide N">` in
   `ImageGallery` is a placeholder, not AI-generated accessibility text — a real, if minor,
   accessibility gap).

## User stories

### 1. Carousel is a text-only content type, with no wireframe/image approval gate

As a user, I can generate a carousel's slide copy (headline + body per slide) as text I can review,
edit, and download — without any image being rendered, and without going through the
wireframe-approval step that exists specifically to cheaply vet a *layout* before spending an image
generation call.

Rationale for dropping the wireframe gate for carousels specifically: the wireframe stage's entire
purpose (per its own code comment: "so the user can approve/adjust the layout cheaply before any
image generation") is to de-risk the image-render step. A text-only carousel has no image-render
step, so there is nothing for a wireframe to gate — carrying it forward would just be an extra click
with no purpose it currently serves.

Acceptance criteria:
- Selecting `content_type = 'carousel'` in `ItemDrawer` and opening `GenerationPanel` shows a new,
  distinct panel (not the wireframe/image sections used by `single_graphic`) with a single
  "Generate carousel" action.
- One click calls a new edge function (`generate-carousel`) that returns 4–8 slides (AI's choice
  within that bound; see Open questions), each with its own `slide_headline` and `slide_body` text,
  written to `item_generations` (new `kind = 'carousel_slide'` — see Data & AI impact for why this
  extends the existing table rather than introducing a new one).
- Each slide's headline/body is independently editable inline (same UX pattern as the existing
  wireframe textarea: edit-in-place, saved on next generate/download action), and the whole set can
  be regenerated with optional feedback text (mirrors `wireframeMutation`'s
  `feedback` param), each regeneration bumping `attempt_no` and keeping history exactly like
  wireframes/images do today (`is_selected` marks the active attempt).
- A single slide can also be individually regenerated (mirrors per-slide wireframe/image
  regeneration today).
- A "Download" action exports the current slide set as a single text file (recommended `.txt`
  with slides separated by a clear delimiter and slide number, plus headline/body labeled) — no
  ZIP, no image, no `post-media` storage bucket usage for this content type. A "Copy to clipboard"
  convenience action is included alongside it.
- Downloading sets `calendar_items.status = 'downloaded'` and advances `lifecycle_stage` exactly
  like the existing image-download path (`bumpLifecycleStage(item.id, 'published',
  PUBLISH_ADVANCE_FROM)`) — reuses the same status/lifecycle machinery, no new values needed.
- `content_type = 'carousel'` items skip `status = 'wireframe_ready'`/`'generating'` entirely (those
  remain meaningful only for `single_graphic`'s image pipeline); `generate-carousel` transitions the
  item directly `suggested`/`approved` → `generated` on success (existing enum values, no schema
  change to the `status` check constraint).
- Editing an individual slide's headline/body directly in `item_generations` does **not** write an
  `item_edits` row — this matches today's precedent exactly (manual wireframe-text edits in
  `GenerationPanel` already bypass `item_edits` the same way; `item_edits` is scoped to
  `calendar_items` fields only, per its existing design).
- The existing `single_graphic` wireframe→image pipeline (`GenerationPanel`, `generate-wireframe`,
  `generate-image`) is **completely unchanged** by this story — this only replaces carousel's
  current (undocumented, PRD-contradicting) behavior, never touches the single-graphic path.
- Video remains disabled exactly as today (regression check only, no new work): `GenerationPanel`
  still shows the "coming soon" panel for `content_type === 'video'`, `generate-wireframe`/
  `generate-image` still reject it with a 422, and `ItemDrawer`'s Format selector still shows
  "Video (coming soon)" as a selectable-but-inert option.

### 2. Generated output includes the full PRD field set, visible and editable

As a user, when I generate content for a post I can see and edit a headline, hook, caption,
hashtags, graphic prompt, design instructions, CTA, and alt text — not just a title/caption/
hashtags — so the AI produces genuinely complete, ready-to-use content rather than me having to
manually author the missing pieces every time.

Acceptance criteria:
- `calendar_items` gains four new fields, populated by `generate-calendar` and editable in
  `ItemDrawer` alongside the existing Title/Caption/Hashtags fields: **Headline** (the punchy
  on-image/lead line — distinct from `title`, which stays the short internal/calendar-chip label
  used for the month grid), **Hook** (the attention-grabbing opening line, broken out of `caption`
  rather than buried inside it), **CTA** (the call to action, today implicitly part of the caption
  text), **Design instructions** (item-level styling/branding guidance — fonts, colors, layout
  notes — distinct from the per-slide graphic prompt below; feeds into `generate-image`'s prompt
  construction as a real input, not decorative metadata).
- `generate-calendar`'s `PlannedItem` interface and prompt gain `headline`, `hook`, and `cta` per
  item (design_instructions is optional per-item from `generate-calendar`, since it's most useful
  once a wireframe exists — see below); insert mapping defaults empty string if the model
  omits/mis-formats any of them (same fallback pattern already used for `content_type`/`priority`).
- **Graphic prompt** and **Alt text** are per-slide (a carousel-of-images, if it existed, would need
  a different prompt/alt-text per slide; today's `single_graphic` case is just "1 slide"), so they
  live on `item_generations`, authored at wireframe-generation time (not image time): `generate-
  wireframe`'s prompt/JSON contract gains `graphic_prompt` and `alt_text` per slide (alongside the
  existing `ascii`), stored on the `kind = 'wireframe'` row. Both are shown as editable fields next
  to the existing ASCII textarea in `GenerationPanel`, before the user clicks "Approve → Generate
  graphic(s)".
- `generate-image` is a **functional consumer** of the stored `graphic_prompt`, not just a display
  of it: when the selected wireframe row has a non-null `graphic_prompt`, `generate-image` uses it
  (merged with `design_instructions` and brand context) as the actual prompt sent to `gpt-image-1`,
  replacing today's fully-inline `imagePrompt()` template. For backward compatibility with any
  wireframe rows generated before this migration (`graphic_prompt IS NULL`), `generate-image` falls
  back to building the prompt the way it does today — no data backfill required, no break for
  in-flight items.
- `alt_text` is copied from the wireframe row onto the resulting `kind = 'image'` row(s) at
  `generate-image` insert time (denormalized for direct use, no join needed at render time), and
  `ImageGallery`'s `<img>` tags use it (`alt={img.alt_text ?? \`Slide ${img.slide_index + 1}\`}`)
  instead of today's generic placeholder — closing the real accessibility gap noted above.
- All eight PRD-named fields are now present somewhere in the model: Headline, Hook, Caption,
  Hashtags (all existing/new `calendar_items` columns), Graphic prompt, Alt text (new
  `item_generations` columns, per-slide), CTA, Design instructions (new `calendar_items` columns,
  item-level).
- Editing Headline/Hook/CTA/Design instructions in `ItemDrawer` is recorded in `item_edits` via the
  existing generic diff in `useUpdateItem` — no special-casing needed, exactly like `priority`/
  `content_type` today; these new fields are genuinely AI-authored content the model should learn
  to write better from user corrections, unlike `status`/`lifecycle_stage` which are explicitly
  excluded.
- This story applies to **both** `single_graphic` and `carousel` items for the `calendar_items`-level
  fields (headline/hook/cta/design_instructions); `graphic_prompt`/`alt_text` only apply where an
  image is actually produced, i.e. `single_graphic` only, per story 1 (carousels have no images in
  this iteration).

### 3. Video content-type UI exists and stays disabled (confirmation only)

As a user, I can see that video is a planned content type, clearly marked "Coming soon," without
being able to actually generate one.

Acceptance criteria (already met by the existing build — this story is a regression check, not new
work):
- `ItemDrawer`'s Format `Select` lists "Video (coming soon)" as a selectable option (selecting it is
  allowed — it just leads to the disabled panel below, consistent with how the rest of the app
  handles "coming soon").
- `GenerationPanel` renders a dedicated disabled state for `content_type === 'video'` (icon + "Video
  generation is coming soon" message), never reaching the wireframe/image or new carousel UI.
- `generate-wireframe` (and by extension `generate-image`, which requires an approved wireframe)
  rejects `content_type === 'video'` server-side with a 422, so the disabled state cannot be
  bypassed via direct function calls.
- No changes required for this story; it is carried in this feature's QA pass purely to confirm the
  other two stories haven't regressed it.

## Scope

In scope (this iteration):
- Text-only carousel generation: new `generate-carousel` edge function, new `item_generations.kind =
  'carousel_slide'`, no-gate generate → edit → download flow (story 1).
- Replacing carousel's current (undocumented) image-generation behavior with the text-only flow —
  this is a required change, not an optional add-on, to comply with the PRD.
- New `calendar_items` fields: `headline`, `hook`, `cta`, `design_instructions` (story 2).
- New `item_generations` fields: `graphic_prompt`, `alt_text` (wireframe-authored, copied to image
  rows), `slide_headline`, `slide_body` (carousel-slide-authored) (story 2, story 1).
- `generate-calendar` and `generate-wireframe` prompt/JSON contract extensions to produce the above.
- `generate-image` consuming the stored `graphic_prompt` (with backward-compatible fallback) instead
  of only its inline template.
- Alt text wired into `ImageGallery`'s rendered `<img>` tags.
- Regression confirmation of the existing video "coming soon" UI (story 3) — no code changes
  expected.

Out of scope (this iteration, per gtmhero v1 and this feature's own boundaries):
- Carousel **image** slides (per-slide `gpt-image-1` renders for carousels) — explicitly deferred by
  the PRD ("text only initially"); the schema additions here (`kind = 'carousel_slide'`) are chosen
  so that a future "carousel images" feature can add a `kind = 'carousel_image'` row type without
  another redesign, but building that render path is not part of this feature.
- Enabling video generation — UI-only confirmation, no generation capability added.
- Any publishing/social-posting implications of carousels or the new fields — v1 remains
  download-only; no new publish affordances.
- Bulk regeneration across multiple items at once.
- A rich-text or Markdown editor for slide copy — plain textareas, consistent with today's wireframe
  editing UX.
- Changing `title`'s existing meaning/usage in `MonthGrid`/calendar chips — `title` stays the short
  internal label; `headline` is additive, not a replacement.
- Any change to `context_versions`/Company Context — none of the new fields are business-profile
  fields.

## Data & AI impact

**Why extend `item_generations` rather than introduce a new table for carousels:** `item_generations`
is already a generic "attempt at generating something for this item, with `attempt_no`/
`slide_index`/`is_selected` history and per-attempt user feedback" — that shape fits carousel slides
exactly (each slide is independently regenerable, has attempt history, and a currently-selected
version), identically to how wireframes and images already work. A new table would duplicate all of
that machinery (`useGenerations`, attempt-numbering, `is_selected` toggling, cascade-on-delete via
the existing FK to `calendar_items`) for no benefit. The recommendation is to add a new `kind` value
and a handful of new nullable columns used only by the kinds that need them (the table already works
this way — `wireframe_text` is null on image rows, `storage_path` is null on wireframe rows).

**Schema changes** (new migration file, additive only, per project convention):

- `calendar_items` gains:
  - `headline text not null default ''`
  - `hook text not null default ''`
  - `cta text not null default ''`
  - `design_instructions text not null default ''`
- `item_generations`:
  - `kind` check constraint extended: `check (kind in ('wireframe', 'image', 'carousel_slide'))`
  - gains `graphic_prompt text` (nullable — populated on `kind = 'wireframe'` rows only)
  - gains `alt_text text` (nullable — populated on `kind = 'wireframe'` rows, copied onto the
    corresponding `kind = 'image'` row(s) at generation time)
  - gains `slide_headline text` (nullable — populated on `kind = 'carousel_slide'` rows only)
  - gains `slide_body text` (nullable — populated on `kind = 'carousel_slide'` rows only; kept as a
    distinct new column rather than reusing `wireframe_text`, since overloading one column with two
    different meanings across kinds — ASCII wireframe vs. carousel slide copy — would be confusing
    for anyone reading the table later; the marginal cost of one more nullable column is low)
- `src/lib/types.ts`: `ContentType`/`ItemStatus` unchanged; `CalendarItem` gains `headline: string`,
  `hook: string`, `cta: string`, `design_instructions: string`; `ItemGeneration.kind` gains
  `'carousel_slide'`; `ItemGeneration` gains `graphic_prompt: string | null`, `alt_text: string |
  null`, `slide_headline: string | null`, `slide_body: string | null`.

**RLS:** no new tables, no new policies. All new columns live on already-RLS-scoped tables
(`calendar_items` directly, `item_generations` via the existing `calendar_items` → `calendars` →
`user_id` chain) and inherit the existing `own calendar_items`/`own item_generations` policies
automatically, same pattern as `calendar-upgrades`' additive columns.

**Edge Functions:**
- New `generate-carousel` function, following the shared pattern (`cors` preflight, `requireUser`,
  ownership check via `calendars!inner(user_id)`, `resolveOpenAIKey`, `jsonResponse`/
  `aiErrorResponse`) already used by `generate-wireframe`/`generate-image`. Produces 4–8 `{headline,
  body}` slides in one `chatJSON` call, inserts `kind = 'carousel_slide'` rows (mirrors the existing
  wireframe insert: bump `attempt_no`, unset previous `is_selected`, insert new rows selected),
  updates `calendar_items.status = 'generated'` directly (no `wireframe_ready`/`generating`
  intermediate states for this content type).
- `generate-wireframe`: prompt/JSON contract extended to also return `graphic_prompt` and `alt_text`
  per slide (alongside existing `ascii`); insert mapping stores them on the wireframe row. Its
  existing `CAROUSEL_SLIDES = 5` branch and the `item.content_type === 'carousel'` slide-count logic
  are **removed** (carousels no longer go through this function at all — `generate-carousel` replaces
  that path entirely); the video 422 guard is unchanged.
- `generate-image`: reads `graphic_prompt`/`alt_text` off the selected wireframe row; uses
  `graphic_prompt` (merged with `design_instructions` and brand context) as the actual image prompt
  when present, else falls back to today's `imagePrompt()` template (backward compat for
  pre-migration wireframe rows); copies `alt_text` onto each inserted `kind = 'image'` row. Its
  `item.content_type === 'carousel'` branch (slide-count/parallel-slide logic) is **removed** along
  with `generate-wireframe`'s, since carousels no longer reach this function.
- `generate-calendar`: `PlannedItem` interface and prompt gain `headline`, `hook`, `cta` per item
  (insert mapping defaults `''` if omitted/invalid, same fallback pattern as `content_type`/
  `priority`); `design_instructions` is left for the user/wireframe stage to fill in rather than
  generated at the monthly-planning stage (it's most useful once there's an actual layout to give
  styling notes about).
- No other Edge Functions change. RLS/ownership-check pattern is unchanged everywhere.

**Context-versioning loop (`context_versions`):** unaffected — none of this feature's new fields
(`headline`, `hook`, `cta`, `design_instructions`, `graphic_prompt`, `alt_text`, carousel slide
fields) are Company Context fields; they're calendar-item/generation-level, not business-profile-
level.

**`item_edits` loop:** `headline`/`hook`/`cta`/`design_instructions` changes on `calendar_items` are
recorded automatically via `useUpdateItem`'s existing generic diff (no special-casing — these are
genuine AI-authored content fields the model should learn to write better from corrections, same
treatment as `title`/`caption`/`hashtags` today). `item_generations`-level edits — carousel slide
headline/body edits, and any direct edits to `graphic_prompt`/`alt_text` in the wireframe stage —
are **not** recorded in `item_edits`, matching today's exact precedent for wireframe-text edits
(which also bypass it); `item_edits` remains scoped to `calendar_items` fields only.

## Resolved questions (user decisions, 2026-07-07)

1. **Carousel slide count: fixed vs. AI-chosen range?**
   AI-chosen within a bounded range (4–8 slides), defaulting to 5 if the model omits a clear
   count. (Default accepted, not separately asked — low-stakes, non-conflicting.)

2. **Is it acceptable to remove carousel's current (undocumented) image-generation behavior?**
   **Yes — make carousel genuinely text-only.** Confirmed: the current behavior (secretly reusing
   the wireframe→image pipeline for 5 rendered image slides) contradicts the PRD's explicit "text
   only initially" instruction and is replaced with a new no-gate `generate-carousel` function.

3. **`headline` as a genuinely new field vs. relabeling `title`?**
   **New, distinct `headline` column** — `title` stays exactly as-is (short internal/calendar-chip
   label). Confirmed.

4. **Should the stored `graphic_prompt` be functionally wired into `generate-image` or shown only
   as read-only/decorative metadata?**
   **Functional and editable** — `generate-image` actually uses the stored `graphic_prompt` to
   build its render prompt, with a fallback to today's template for items generated before this
   migration. Confirmed.

5. **Carousel text download format: single combined file vs. one file per slide?**
   Single combined `.txt` file (slides clearly delimited and labeled) plus a "copy to clipboard"
   action. (Default accepted, not separately asked — low-stakes, non-conflicting.)
