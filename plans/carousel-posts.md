# Plan: carousel-posts

Requirements: `docs/requirements/carousel-posts.md` (all open questions resolved 2026-07-07 —
AI-chosen 4-8 slide count defaulting to 5, carousel's current image-pipeline reuse removed and
replaced with a new no-gate `generate-carousel` function, `item_generations.kind = 'carousel_slide'`
extends the existing table, `headline` is a genuinely new column distinct from `title`,
`graphic_prompt` becomes a functional input to `generate-image` with a pre-migration fallback,
carousel downloads as one combined `.txt` + copy-to-clipboard).

## Approach

This feature is two independent-but-adjacent changes to the same three files
(`generate-wireframe`, `generate-image`, `GenerationPanel`): **(1)** carousel stops secretly riding
the wireframe→image pipeline and gets its own text-only, no-gate `generate-carousel` function, and
**(2)** the generated-output field set is completed (`headline`/`hook`/`cta`/`design_instructions`
on `calendar_items`; `graphic_prompt`/`alt_text` on wireframe rows, made *functional* in
`generate-image` rather than decorative). Both changes are additive at the schema level (one new
migration, no table drop/rename) and are built as one feature because story 2's `graphic_prompt`/
`alt_text` fields are authored at the same `generate-wireframe` call site that story 1 is
simplifying (removing its carousel branch), so touching that function once for both is less risky
than two separate passes.

The **carousel UI** becomes a new sibling component, `CarouselPanel`, rendered by
`GenerationPanel` in place of (not alongside) the existing wireframe/image "Stage 1"/"Stage 2"
sections when `content_type === 'carousel'` — mirroring exactly how the existing `video` branch
already swaps in a dedicated panel, just with real functionality instead of a disabled state. This
keeps the `single_graphic` code path (the majority of the file) completely untouched, which the
requirements doc calls out explicitly as a hard constraint ("completely unchanged by this story").

**Why extend `item_generations` instead of a new table:** already resolved in the requirements doc
(`item_generations` is a generic "attempt with history + `is_selected`" table; carousel slides fit
that shape exactly, identical to how wireframes/images already work there) — not re-litigated here.

**Why `generate-image` needs a fallback branch, not a hard cutover:** any wireframe row created
before this migration has `graphic_prompt IS NULL`. Rather than backfilling (out of scope, no LLM
call safe to run silently against old data) `generate-image` branches on `graphic_prompt == null`
and reuses today's exact inline template for those rows — a pure additive change, zero risk to
in-flight `single_graphic` items mid-pipeline at deploy time.

**Defensive addition beyond the letter of the requirements doc (small, low-risk, flagged
explicitly):** `generate-wireframe` gains a guard rejecting `content_type === 'carousel'` with a
422, mirroring the existing video guard one line below it. The requirements doc only says to
*remove* the carousel branch, not to add a guard, but leaving the function silently answerable for
a content type it's no longer designed for (now always `slideCount = 1`, so a stray call would
quietly produce one wireframe on the wrong shape) is a needless footgun for a two-line fix that
matches an existing precedent in the same function. `generate-image` needs no equivalent guard: it
already 422s with "No approved wireframe found" for any item with zero selected wireframe rows,
which every carousel item now naturally has once `generate-wireframe` stops writing them — so that
protection falls out for free.

## Schema changes

New file `supabase/migrations/20260707030000_carousel_posts.sql` (never edit either applied
migration):

```sql
-- carousel-posts: headline/hook/cta/design_instructions on calendar_items (story 2); graphic_prompt
-- /alt_text (wireframe-authored, copied onto image rows) and slide_headline/slide_body
-- (carousel-slide-authored) on item_generations, plus kind='carousel_slide' (story 1).

alter table public.calendar_items
  add column headline text not null default '',
  add column hook text not null default '',
  add column cta text not null default '',
  add column design_instructions text not null default '';

-- Postgres auto-names the inline check constraint on `kind` from the init migration as
-- item_generations_kind_check; verify with \d item_generations if this drop ever fails.
alter table public.item_generations
  drop constraint item_generations_kind_check,
  add constraint item_generations_kind_check check (kind in ('wireframe', 'image', 'carousel_slide')),
  add column graphic_prompt text,
  add column alt_text text,
  add column slide_headline text,
  add column slide_body text;

comment on column public.item_generations.graphic_prompt is
  'Populated on kind=wireframe rows only; authored by generate-wireframe, consumed by generate-image '
  '(falls back to its inline template when null, for rows created before this migration).';
comment on column public.item_generations.alt_text is
  'Populated on kind=wireframe rows, copied onto the corresponding kind=image row(s) at generation time.';
comment on column public.item_generations.slide_headline is 'Populated on kind=carousel_slide rows only.';
comment on column public.item_generations.slide_body is 'Populated on kind=carousel_slide rows only.';
```

No new tables, no new RLS policies: `calendar_items` and `item_generations` both already have
unconditional ownership-chained policies (`own calendar_items`, `own item_generations` in
`20260706000001_init.sql`) that cover any new column automatically — same reasoning as
`calendar-upgrades`' additive columns.

**`src/lib/types.ts` changes:**

```ts
export interface CalendarItem {
  // ...unchanged fields...
  headline: string
  hook: string
  cta: string
  design_instructions: string
}

export interface ItemGeneration {
  id: string
  item_id: string
  kind: 'wireframe' | 'image' | 'carousel_slide'
  attempt_no: number
  slide_index: number
  wireframe_text: string | null
  user_feedback: string | null
  storage_path: string | null
  is_selected: boolean
  graphic_prompt: string | null
  alt_text: string | null
  slide_headline: string | null
  slide_body: string | null
  created_at: string
}
```

`ContentType`/`ItemStatus` are unchanged (per requirements: no new status values needed —
carousel skips `wireframe_ready`/`generating` and goes `suggested`/`approved` → `generated`
directly, using existing enum members).

## Edge Functions

### `supabase/functions/generate-carousel/index.ts` (new)

Follows the shared pattern exactly (`cors` preflight, `requireUser`, ownership check via
`calendars!inner(user_id)`, `resolveOpenAIKey`, `jsonResponse`/`aiErrorResponse`). No wireframe
stage, no intermediate `status` — one call produces the full slide set or regenerates it (with
feedback), and a second mode regenerates a single slide in place.

```ts
// Produces text-only carousel slide copy (headline + body per slide, AI-chosen count 4-8,
// default 5) with no wireframe/image approval gate — carousels have no image-render step in this
// iteration, so there is nothing for a wireframe to gate (see requirements doc, story 1
// rationale). Pass slide_index to regenerate just that one slide, keeping the rest of the current
// set intact; omit it to regenerate the whole set (feedback optional either way).
import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts'
import { adminClient, requireUser } from '../_shared/supabase.ts'
import { chatJSON } from '../_shared/openai.ts'
import { contextToPrompt, getCurrentContext } from '../_shared/context.ts'
import { resolveOpenAIKey } from '../_shared/keys.ts'
import { aiErrorResponse } from '../_shared/errors.ts'

const MIN_SLIDES = 4
const MAX_SLIDES = 8
const DEFAULT_SLIDES = 5

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const admin = adminClient()

  try {
    const user = await requireUser(req, admin)
    const body = (await req.json()) as { item_id?: string; feedback?: string; slide_index?: number }
    if (!body.item_id) return errorResponse('item_id is required')

    const { data: item, error: itemError } = await admin
      .from('calendar_items')
      .select('*, calendars!inner(user_id)')
      .eq('id', body.item_id)
      .eq('calendars.user_id', user.id)
      .single()
    if (itemError || !item) return errorResponse('Item not found', 404)
    if (item.content_type !== 'carousel') {
      return errorResponse('This item is not a carousel.', 422)
    }

    const apiKey = await resolveOpenAIKey(admin, user.id)
    const context = await getCurrentContext(admin, user.id)

    const { data: previous } = await admin
      .from('item_generations')
      .select('slide_index, slide_headline, slide_body')
      .eq('item_id', item.id)
      .eq('kind', 'carousel_slide')
      .eq('is_selected', true)
      .order('slide_index')

    const { data: lastAttempt } = await admin
      .from('item_generations')
      .select('attempt_no')
      .eq('item_id', item.id)
      .eq('kind', 'carousel_slide')
      .order('attempt_no', { ascending: false })
      .limit(1)
      .maybeSingle()
    const attemptNo = (lastAttempt?.attempt_no ?? 0) + 1

    let newSlides: { headline: string; body: string }[]

    if (typeof body.slide_index === 'number') {
      if (!previous || previous.length === 0) {
        return errorResponse('No existing carousel to regenerate a slide from.', 422)
      }
      const target = previous.find((p) => p.slide_index === body.slide_index)
      const result = await chatJSON<{ slide: { headline: string; body: string } }>(
        apiKey,
        `You write short-form carousel post copy for social media.
Return JSON: {"slide": {"headline": "...", "body": "..."}} — exactly one replacement slide.
Headline: punchy, on-image lead line (<= 8 words). Body: 1-3 sentences of supporting copy.`,
        `BUSINESS CONTEXT:\n${contextToPrompt(context.content)}\n
POST TITLE: ${item.title}
POST CAPTION: ${item.caption}
THEME: ${item.theme ?? ''}
FULL CURRENT SLIDE SET (context only, do not repeat verbatim):
${previous.map((p, i) => `${i + 1}. ${p.slide_headline} -- ${p.slide_body}`).join('\n')}
SLIDE TO REPLACE: slide ${body.slide_index + 1} (currently "${target?.slide_headline ?? ''}")
${body.feedback ? `USER FEEDBACK (apply this): ${body.feedback}` : ''}`,
      )
      if (!result.slide) throw new Error('Model returned no replacement slide')
      newSlides = [result.slide]
    } else {
      const previousBlock =
        previous && previous.length > 0 && body.feedback
          ? `\nPREVIOUS SLIDE SET (revise it according to the feedback):\n${previous
              .map((p, i) => `${i + 1}. ${p.slide_headline} -- ${p.slide_body}`)
              .join('\n')}\nUSER FEEDBACK: ${body.feedback}`
          : ''
      const result = await chatJSON<{ slides: { headline: string; body: string }[] }>(
        apiKey,
        `You write short-form carousel post copy for social media.
Return JSON: {"slides": [{"headline": "...", "body": "..."}]} with between ${MIN_SLIDES} and ${MAX_SLIDES} slides -- pick whatever count best fits the content (default to ${DEFAULT_SLIDES} if you have no strong reason to pick more or fewer).
Slide 1 = hook, middle slides = value/story/steps, last slide = CTA.
Headline: punchy, on-image lead line (<= 8 words) per slide. Body: 1-3 sentences of supporting copy per slide.`,
        `BUSINESS CONTEXT:\n${contextToPrompt(context.content)}\n
POST TITLE: ${item.title}
POST CAPTION: ${item.caption}
THEME: ${item.theme ?? ''}${previousBlock}`,
      )
      if (!Array.isArray(result.slides) || result.slides.length === 0) {
        throw new Error('Model returned no carousel slides')
      }
      newSlides = result.slides
    }

    // Full regen unselects the *entire* current set (its length may differ from the new one);
    // single-slide regen only unselects that one index -- same asymmetry as
    // generate-wireframe (full) vs. generate-image (per-slide) today.
    let unselect = admin
      .from('item_generations')
      .update({ is_selected: false })
      .eq('item_id', item.id)
      .eq('kind', 'carousel_slide')
    if (typeof body.slide_index === 'number') unselect = unselect.eq('slide_index', body.slide_index)
    await unselect

    const targetIndexes =
      typeof body.slide_index === 'number' ? [body.slide_index] : newSlides.map((_, i) => i)

    const { data: inserted, error: insertError } = await admin
      .from('item_generations')
      .insert(
        newSlides.map((slide, i) => ({
          item_id: item.id,
          kind: 'carousel_slide',
          attempt_no: attemptNo,
          slide_index: targetIndexes[i],
          slide_headline: slide.headline,
          slide_body: slide.body,
          user_feedback: body.feedback ?? null,
          is_selected: true,
        })),
      )
      .select('*')
    if (insertError) throw insertError

    await admin.from('calendar_items').update({ status: 'generated' }).eq('id', item.id)

    return jsonResponse({ generations: inserted })
  } catch (err) {
    return aiErrorResponse(err)
  }
})
```

No error-path status rollback is needed (unlike `generate-image`'s `catch`): carousel never enters
a transient `generating` status, so there is nothing to roll back.

### `supabase/functions/generate-wireframe/index.ts` (changed)

- Delete `const CAROUSEL_SLIDES = 5` and the `item.content_type === 'carousel' ? CAROUSEL_SLIDES :
  1` ternary — `slideCount` is now always `1` (only `single_graphic` reaches this function).
- New guard, right after the existing video 422:
  ```ts
  if (item.content_type === 'carousel') {
    return errorResponse('Carousels use generate-carousel, not generate-wireframe.', 422)
  }
  ```
- `chatJSON` system prompt's JSON contract line changes from `{"slides": [{"ascii": "..."}]}` to
  `{"slides": [{"ascii": "...", "graphic_prompt": "...", "alt_text": "..."}]}`, with added
  instructions: `graphic_prompt` = a complete, standalone `gpt-image-1` prompt describing the final
  graphic (not the ASCII box itself — actual visual direction: composition, imagery, mood);
  `alt_text` = a concise (<= 125 char) accessibility description of the finished image's content
  (not "a wireframe" — describe what the *rendered graphic* will show).
- Insert mapping gains `graphic_prompt: slide.graphic_prompt ?? null, alt_text: slide.alt_text ??
  null` per row (same fallback-to-null pattern as everywhere else in this codebase when a model
  field might be missing/malformed).

### `supabase/functions/generate-image/index.ts` (changed)

- `wireframeQuery`'s `.select(...)` gains `graphic_prompt, alt_text`:
  `.select('slide_index, wireframe_text, graphic_prompt, alt_text')`.
- Delete `const totalSlides = item.content_type === 'carousel' ? undefined : 1` and the
  `slideInfo` carousel ternary — always `'SINGLE POST GRAPHIC.'` (only `single_graphic` reaches
  this function; carousel items now never have a selected wireframe row, so they 422 out via the
  existing "No approved wireframe found" check with zero new code).
- New prompt-building branch, added alongside the existing (renamed-in-place, otherwise verbatim)
  `imagePrompt()` fallback:
  ```ts
  function composedPrompt(
    graphicPrompt: string,
    designInstructions: string,
    context: ContextContent | null,
    slideInfo: string,
    feedback?: string,
  ): string {
    return `${graphicPrompt}

${slideInfo}
${designInstructions.trim() ? `DESIGN INSTRUCTIONS (apply exactly): ${designInstructions}` : ''}
BRAND STYLE: ${context ? `${context.brand_colors}. Tone: ${context.tone}. Business: ${context.business_description}` : 'clean, modern, professional'}
${feedback ? `\nREVISION FEEDBACK (apply this): ${feedback}` : ''}
Flat modern design, strong typographic hierarchy, generous whitespace, no watermarks.`
  }
  ```
  and at the call site:
  ```ts
  const prompt = wf.graphic_prompt?.trim()
    ? composedPrompt(wf.graphic_prompt, item.design_instructions ?? '', context.content, slideInfo, body.feedback)
    : imagePrompt(wf.wireframe_text ?? '', context.content, item, slideInfo, body.feedback) // pre-migration fallback, unchanged
  const png = await generateImage(apiKey, prompt)
  ```
- Each `results` entry carries `alt_text: wf.alt_text ?? null` through so the insert mapping can
  copy it: `results.map(...) => ({ slide_index, storage_path, alt_text })`, and the insert row gains
  `alt_text: r.alt_text`.

### `supabase/functions/generate-calendar/index.ts` (changed)

- `PlannedItem` interface gains `headline?: string`, `hook?: string`, `cta?: string` (loosely
  typed/optional like the model's raw output, same as the existing `priority?: string`).
- System prompt's JSON contract line gains `"headline": "...", "hook": "...", "cta": "..."` fields
  per item, with a short rule addition: *"headline is the punchy on-image lead line (distinct from
  title, the short internal label); hook is the attention-grabbing opening line the caption should
  build on; cta is the explicit call to action."* `design_instructions` is deliberately **not**
  requested here (left for the wireframe stage, per requirements — "most useful once there's an
  actual layout").
- Insert mapping (`rows = plan.items.map(...)`) gains:
  ```ts
  headline: item.headline ?? '',
  hook: item.hook ?? '',
  cta: item.cta ?? '',
  design_instructions: '',
  ```

No other Edge Functions change (`extract-website`, `analyze-csv-import`, `update-context`,
`save-openai-key` are untouched — none of this feature's fields are Company Context fields).

## Frontend changes

### `src/lib/types.ts` (changed)

As in Schema changes above.

### `src/features/calendar/queries.ts` (changed)

No new hooks are strictly required: `useUpdateItem`'s existing generic diff already records
`headline`/`hook`/`cta`/`design_instructions` edits into `item_edits` automatically the moment
`ItemDrawer` includes them in a `changes` payload (same as `title`/`caption`/`hashtags` today — the
filter only excludes `status`/`lifecycle_stage` by name, nothing to add). Carousel slide
edits/generation go through direct `supabase-js` calls inside the new `CarouselPanel` component,
mirroring how `GenerationPanel` already persists `wireframeDraft` inline without a dedicated
`queries.ts` hook.

### `src/features/calendar/CarouselPanel.tsx` (new)

Text-only generate/edit/download panel, structurally parallel to `GenerationPanel`'s wireframe
stage but with no approval gate and no image stage.

- `useGenerations(item.id)`, filtered to `kind === 'carousel_slide' && is_selected`, sorted by
  `slide_index`.
- Local state: `feedback: string`, `drafts: Record<string, { headline: string; body: string }>`
  keyed by generation `id` (undefined entries fall back to the stored `slide_headline`/
  `slide_body` — identical edit-in-place pattern to `GenerationPanel`'s `wireframeDraft`).
- `carouselMutation = useMutation((body: { feedback?: string; slide_index?: number }) =>
  invokeFunction('generate-carousel', { item_id: item.id, ...body }))`; `onSuccess` clears
  `feedback`/`drafts` and invalidates `['generations', item.id]` + `['items', item.calendar_id]`
  (status flips to `generated`).
- `flushDrafts()` helper: `Promise.all` of `supabase.from('item_generations').update({
  slide_headline, slide_body }).eq('id', genId)` for every dirty entry in `drafts` — called before
  `carouselMutation.mutate(...)` (matching "saved on next generate/download action") and before
  building the download/copy text.
- Per-slide UI: for each selected slide, an `Input` (headline) + `Textarea` (body) bound through
  `drafts`, plus a "Regenerate this slide" button
  (`carouselMutation.mutate({ slide_index: slide.slide_index, feedback: feedback || undefined })`).
- When no slides exist yet: single "Generate carousel" button
  (`carouselMutation.mutate({})`).
- When slides exist: a shared feedback `Textarea` + "Regenerate all" button
  (`carouselMutation.mutate({ feedback: feedback || undefined })`), mirroring
  `wireframeMutation`'s regenerate-with-feedback UX.
- `combinedText()`: builds the single `.txt` payload from the current slides merged with any
  in-progress `drafts`, e.g.:
  ```
  ${item.title}

  --- Slide 1 ---
  Headline: ...
  Body: ...

  --- Slide 2 ---
  Headline: ...
  Body: ...
  ```
- "Download" button: `await flushDrafts()`, `triggerDownload(new Blob([combinedText()], { type:
  'text/plain' }), \`${slugify(item.title)}-carousel.txt\`)`, then the same
  `status: 'downloaded'` + `bumpLifecycleStage(item.id, 'published', PUBLISH_ADVANCE_FROM)` +
  invalidate sequence `ImageGallery.markDownloaded()` already does today (reused verbatim, not
  reimplemented — extract `markDownloaded(item)` as a small shared helper in `GenerationPanel.tsx`
  or duplicate the four-line body; either is fine, prefer extracting since both call sites now need
  it identically).
- "Copy to clipboard" button (new `lucide-react` `Copy` icon): `await flushDrafts();
  await navigator.clipboard.writeText(combinedText())`, with a transient "Copied!" label swap
  (`useState` + `setTimeout`, no toast primitive exists yet — keep it inline and simple).
- Error rendering: identical `isNoOpenAIKeyError(error) ? <OpenAIKeyGateBanner /> : <p
  className="text-sm text-red-600">{error.message}</p>` pattern already used in `GenerationPanel`.
- No `post-media` storage usage anywhere in this component — purely `item_generations` rows.

### `src/features/calendar/GenerationPanel.tsx` (changed)

- Import and render `<CarouselPanel item={item} />` for `content_type === 'carousel'`, in place of
  the "Stage 1"/"Stage 2" sections — added as a new early-return-style branch positioned right after
  the existing `video` branch:
  ```ts
  if (item.content_type === 'carousel') {
    return <CarouselPanel item={item} />
  }
  ```
  Per the requirements doc's own framing this is a *distinct* panel, so it does not need to include
  the shared "Publish to…" disabled-icons footer that `single_graphic` shows — `CarouselPanel` may
  optionally render its own copy of that footer for visual consistency, but it is not required by
  any acceptance criterion; recommend omitting it to keep `CarouselPanel` focused, since v1 carousel
  publish affordances are explicitly out of scope either way.
- Wireframe stage (Stage 1, `single_graphic` only now) gains two new editable fields alongside the
  existing ASCII `textarea`, following the exact same "local draft state, persisted right before
  the next generate action" pattern as `wireframeDraft`:
  - `graphicPromptDraft: string | null` — a `Textarea` labeled "Graphic prompt", seeded from
    `currentWireframe?.graphic_prompt ?? ''`.
  - `altTextDraft: string | null` — an `Input` labeled "Alt text", seeded from
    `currentWireframe?.alt_text ?? ''`.
  - `imageMutation`'s persist-before-generate step extends from only persisting `wireframe_text` to
    also persisting `graphic_prompt`/`alt_text` when their drafts differ from the stored values (same
    `supabase.from('item_generations').update({...}).eq('id', currentWireframe.id)` call, just a
    larger patch object).
  - Both drafts reset (`useEffect` on `item.id`, alongside the existing `wireframeDraft`/`slide`
    reset) and whenever the user switches slides (there's only ever 1 slide now that carousels are
    excluded, but the multi-wireframe UI scaffolding is otherwise untouched in case a future
    `single_graphic`-adjacent multi-slide format is added).
- `ImageGallery`'s `<img>` tag changes from `alt={\`Slide ${img.slide_index + 1}\`}` to
  `alt={img.alt_text ?? \`Slide ${img.slide_index + 1}\`}` — closes the accessibility gap; no other
  change to `ImageGallery`.
- Extract `markDownloaded(item)` (today inline inside `ImageGallery`) into a small shared function
  exported from this file (or `queries.ts`, either is fine) so `CarouselPanel` can call the
  identical status/lifecycle sequence without duplicating it.

### `src/features/calendar/ItemDrawer.tsx` (changed)

- `Draft` interface gains `headline: string`, `hook: string`, `cta: string`, `design_instructions:
  string`.
- `toDraft()`/`toCreateDraft()` both include the four new fields (`''` defaults in create mode).
- New fields, placed alongside the existing Title/Caption/Hashtags fields per the requirement:
  - `FieldGroup label="Headline"` (`Input`) directly below the existing Title field.
  - `FieldGroup label="Hook"` (`Textarea`, small, e.g. `min-h-16`) directly below the existing
    Caption field.
  - New 2-column grid row below the existing Hashtags/Format/Priority row: `FieldGroup
    label="CTA"` (`Input`) and `FieldGroup label="Design instructions" hint="Fonts, colors, layout
    notes — feeds into graphic generation">` (`Textarea`).
- `saveChanges()`'s `changes` payload gains `headline: draft.headline, hook: draft.hook, cta:
  draft.cta, design_instructions: draft.design_instructions` — `useUpdateItem`'s existing generic
  diff records each as an `item_edits` row with no further change needed there.
- No change to the Format `Select` (video/carousel/single_graphic options are unchanged) — story 3
  is a regression check only.

## File-by-file change list

| File | Change |
| --- | --- |
| `supabase/migrations/20260707030000_carousel_posts.sql` | **new** — `headline`/`hook`/`cta`/`design_instructions` on `calendar_items`; `graphic_prompt`/`alt_text`/`slide_headline`/`slide_body` on `item_generations`; `kind` check constraint extended |
| `supabase/functions/generate-carousel/index.ts` | **new** — no-gate text-only carousel slide generation/regeneration (full set or single slide) |
| `supabase/functions/generate-wireframe/index.ts` | remove `CAROUSEL_SLIDES`/carousel slide-count branch; add carousel 422 guard; JSON contract + insert mapping gain `graphic_prompt`/`alt_text` |
| `supabase/functions/generate-image/index.ts` | remove carousel slide-count/`slideInfo` branch; consume stored `graphic_prompt` (merged with `design_instructions`) with fallback to today's `imagePrompt()`; copy `alt_text` onto inserted image rows |
| `supabase/functions/generate-calendar/index.ts` | `PlannedItem` gains `headline`/`hook`/`cta`; prompt contract + insert mapping updated |
| `src/lib/types.ts` | `CalendarItem` gains 4 fields; `ItemGeneration.kind` gains `'carousel_slide'`; `ItemGeneration` gains 4 nullable fields |
| `src/features/calendar/CarouselPanel.tsx` | **new** — generate/edit/regenerate (full + per-slide)/download (`.txt`)/copy-to-clipboard UI |
| `src/features/calendar/GenerationPanel.tsx` | render `CarouselPanel` for `content_type === 'carousel'`; new `graphic_prompt`/`alt_text` draft fields in the wireframe stage; `alt_text`-aware `<img alt>`; extract shared `markDownloaded` |
| `src/features/calendar/ItemDrawer.tsx` | `Draft` + form fields for Headline/Hook/CTA/Design instructions; `saveChanges()` payload extended |
| `src/features/calendar/queries.ts` | **no changes required** (existing generic `item_edits` diff and inline-`supabase-js` patterns already cover everything) |

Not touched: `src/components/ui/badge.tsx` (no new status/lifecycle values), `MonthGrid.tsx`,
`TrackingHeader.tsx`, `MonthWizard.tsx`, `CalendarPage.tsx`, `context.ts`/`update-context`/
`extract-website`/`analyze-csv-import` (none of this feature's fields are Company Context fields),
`social-icons.tsx`, CI workflows (`deploy-supabase.yml` already runs `db push`/`functions deploy` on
any `supabase/**` change, which covers the new function automatically).

## Step-by-step implementation order

Each step leaves the app buildable (`npm run build`) and independently verifiable.

1. **Migration** — write and apply `20260707030000_carousel_posts.sql`. Verify: `supabase db
   reset` succeeds; `\d item_generations` shows the updated check constraint and four new nullable
   columns; existing rows are unaffected (all new columns null/default on old data).
2. **Types** — widen `src/lib/types.ts`. Verify: `npm run build` (no consumer requires the new
   fields yet, so this alone should not break anything).
3. **`generate-calendar`** — `PlannedItem`/prompt/insert changes. Verify via `supabase functions
   serve` + a "Plan this month" run: new items have non-empty `headline`/`hook`/`cta` (spot-check a
   few, not uniformly empty), `design_instructions` is `''` on every fresh item.
4. **`generate-wireframe`** — remove carousel branch, add carousel guard, extend JSON contract +
   insert mapping. Verify on a `single_graphic` item: wireframe row now has non-null
   `graphic_prompt`/`alt_text`; call the function directly with a `carousel` item's `item_id` and
   confirm a 422.
5. **`generate-image`** — remove carousel branch, add `composedPrompt`/fallback logic, copy
   `alt_text`. Verify two cases: (a) a *new* wireframe (has `graphic_prompt`) generates an image
   whose visible content plausibly reflects the stored `graphic_prompt`/`design_instructions`
   rather than the ASCII-derived template; (b) a wireframe row manually nulled-out
   (`graphic_prompt = null` via SQL, simulating a pre-migration row) still generates successfully
   using the old inline template — no error, no behavior change from today.
6. **`generate-carousel`** — new function. Verify directly (curl/`supabase functions serve`) on a
   `carousel`-type item: full generate returns 4-8 slides, `calendar_items.status` becomes
   `generated` (no `wireframe_ready`/`generating` in between); regenerate-all with feedback bumps
   `attempt_no` and replaces the full set; regenerate a single `slide_index` only replaces that row
   (others keep their prior `attempt_no`/content); calling it on a `single_graphic`/`video` item
   returns a 422.
7. **`GenerationPanel.tsx`**: extract `markDownloaded`, add `graphic_prompt`/`alt_text` draft
   fields to the wireframe stage, wire `alt_text` into `ImageGallery`'s `<img>`. Verify on an
   existing `single_graphic` item: editing Graphic prompt/Alt text before "Approve → Generate
   graphic" persists them onto the wireframe row; the resulting image row's `alt_text` matches;
   `<img alt>` in the DOM reflects it (inspect element).
8. **`CarouselPanel.tsx`** (new) + `GenerationPanel.tsx`'s carousel branch. Verify end-to-end:
   select `carousel` format → "Generate carousel" → slides render editable → edit one slide inline
   → "Regenerate this slide" → only that slide changes/bumps attempt history → edit again →
   "Download" produces a single `.txt` with all current (including just-edited) slide text,
   clearly delimited/labeled, item flips to `status='downloaded'` + `lifecycle_stage='published'`
   → "Copy to clipboard" produces identical text on the clipboard.
9. **`ItemDrawer.tsx`** — Headline/Hook/CTA/Design instructions fields. Verify: editing each
   produces a corresponding `item_edits` row (field name, old/new value) exactly like editing Title
   does today; fields round-trip correctly on reopen.
10. **Full pass** — `npm run lint`, `npm run build`, end-to-end verification below.

## Verification

Setup: `colima start && supabase start`, `supabase db reset` (applies all migrations),
`supabase functions serve --no-verify-jwt --env-file supabase/.env.local`, `npm run dev`.

### Schema

- `supabase db reset` succeeds cleanly; inspect `item_generations`'s check constraint via `\d
  item_generations` in `psql` (or Studio) and confirm `'carousel_slide'` is an allowed `kind`.
- Attempt to insert an `item_generations` row with an invalid `kind` (e.g. `'foo'`) via direct
  SQL/REST — confirm the check constraint rejects it (400).

### Carousel is text-only, no gate (story 1)

- Create/select a `carousel`-format item → `GenerationPanel` shows the new distinct panel, not the
  wireframe/image sections — confirm no "Approve → Generate graphic" language or ASCII textarea
  ever appears for this item.
- Click "Generate carousel" → between 4 and 8 slides appear (headline + body each), item status
  goes directly `suggested`/`approved` → `generated` (never touches `wireframe_ready`/`generating`
  — confirm via a quick `select status from calendar_items` during generation, or by the absence of
  any "Generating…" pipeline badge state).
- No row is ever written to the `post-media` storage bucket for this item (check via Storage
  browser or `supabase.storage.from('post-media').list('<user_id>/<item_id>')` — empty).
- Edit a slide's headline/body inline, then regenerate a *different* slide with feedback — confirm
  the edited slide's inline edit was **not** lost (it should have been persisted at the moment of
  that regenerate action, per "saved on next generate/download action"), and no `item_edits` row
  was written for the slide edit (query `item_edits` for the item — should show zero rows from
  slide edits, matching the wireframe-edit precedent).
- Regenerate the whole set with feedback → `attempt_no` increments, slide count may legitimately
  change (e.g. 5 → 7), old higher-index slides from a shrinking regen disappear from the UI (their
  `is_selected` flipped false, still present in history via SQL).
- Download → single `.txt` file, slides clearly delimited and labeled (headline/body labeled per
  slide), item becomes `status='downloaded'`, `lifecycle_stage='published'`. Copy to clipboard →
  paste somewhere and confirm identical content to the downloaded file.
- Confirm the existing `single_graphic` pipeline (wireframe → approve → image → download) is
  **byte-for-byte unchanged** in its UI flow (diff this feature's `git diff` against
  `GenerationPanel.tsx` to confirm the `single_graphic` render path's JSX is untouched aside from
  the new draft fields called out in step 7 above).

### Generated output field set (story 2)

- Generate a fresh month → open several items → confirm `Headline`/`Hook`/`CTA` are populated
  (non-empty, plausible) alongside existing Title/Caption/Hashtags; `Design instructions` starts
  empty.
- Edit Headline/Hook/CTA/Design instructions in `ItemDrawer`, save → confirm each produces an
  `item_edits` row (`select * from item_edits where item_id = '<id>' order by created_at desc`).
- On a `single_graphic` item: generate a wireframe → confirm the wireframe row's `graphic_prompt`/
  `alt_text` are populated and editable in the panel; fill in `Design instructions` in the drawer,
  then "Approve → Generate graphic" → inspect the actual prompt sent (temporary `console.log` in
  local `generate-image`, or infer from the rendered image's content) reflects both the stored
  `graphic_prompt` and `design_instructions`.
- Simulate a pre-migration row: `update item_generations set graphic_prompt = null, alt_text = null
  where id = '<some wireframe row>'` → regenerate its image → succeeds using the old inline
  template, no error, no crash.
- Inspect a generated image's `<img>` tag in the DOM → `alt` attribute is the AI-authored
  `alt_text`, not the generic "Slide N" placeholder (unless `alt_text` is null, in which case the
  placeholder is the correct fallback).

### Video regression check (story 3, no code changes expected)

- `ItemDrawer`'s Format `Select` still lists "Video (coming soon)" as selectable.
- Selecting it in `GenerationPanel` still shows the disabled "Video generation is coming soon"
  panel, never reaching wireframe/image/carousel UI.
- Direct calls to `generate-wireframe` and `generate-image` with a `video`-content-type item's
  `item_id` both still return 422.

### Hygiene

- `npm run lint` and `npm run build` clean.
- Full click-through of one `single_graphic` item and one `carousel` item in the same month,
  confirming neither regressed the other and both correctly reach `status='downloaded'`/
  `lifecycle_stage='published'` via their respective download actions.

## Deviations

Implementation followed the plan's file-by-file list and step order exactly, with one structural
change made during implementation to avoid a circular ES module import:

1. **`markDownloaded`/`triggerDownload`/`slugify` extraction location.** The plan explicitly left
   this as "extract `markDownloaded(item)` as a small shared helper in `GenerationPanel.tsx` or
   `queries.ts`, either is fine." Extracting it into `GenerationPanel.tsx` (as the plan's primary
   suggestion) would have created a circular import: `GenerationPanel.tsx` already imports
   `CarouselPanel` (to render it for `content_type === 'carousel'`), so `CarouselPanel.tsx`
   importing `markDownloaded` back from `GenerationPanel.tsx` would be a two-file cycle. Instead:
   - `markDownloaded(item)` was added to `src/features/calendar/queries.ts` (the plan's explicitly
     allowed alternate location — it already imports `supabase` and owns `bumpLifecycleStage`/
     `PUBLISH_ADVANCE_FROM`, so no new dependency was introduced there).
   - `triggerDownload`/`slugify` (generic, non-Supabase browser helpers not mentioned as needing a
     specific home in the plan) were moved to `src/lib/utils.ts` alongside the existing `cn` helper,
     rather than kept as page-local functions in `GenerationPanel.tsx`, since `CarouselPanel.tsx`
     needed them too and `src/lib/utils.ts` is the existing shared-helpers module with no risk of a
     cycle back into either calendar component.
   Net effect is identical to the plan's intent (single shared implementation, no duplication,
   `CarouselPanel`'s download reaches `status='downloaded'`/`lifecycle_stage='published'` via the
   exact same call as `ImageGallery`'s PNG/ZIP downloads) — only the extraction target module
   differs from the plan's first-listed (non-mandatory) option.

No other deviations. All schema, edge function, and frontend changes match the plan's file-by-file
list verbatim, including the defensive carousel guard in `generate-wireframe` and the
`graphic_prompt`/`design_instructions`-merged `composedPrompt()` fallback logic in `generate-image`.

## Verification performed

- `supabase db reset` applied all five migrations (including the new
  `20260707030000_carousel_posts.sql`) cleanly. `\d item_generations` confirmed the extended
  `item_generations_kind_check` constraint (`'wireframe' | 'image' | 'carousel_slide'`) and the four
  new nullable columns; `\d calendar_items` confirmed the four new `not null default ''` columns.
- Inserting an `item_generations` row with `kind = 'foo'` was rejected by the check constraint
  (confirmed via direct SQL against the local Postgres container).
- With `supabase functions serve --no-verify-jwt --env-file supabase/.env.local` and a real
  (password-grant) JWT for a locally-created test user, exercised every new/changed function via
  curl:
  - `generate-carousel` on a `carousel` item with no OpenAI key on file → `422 no_openai_key`.
  - `generate-carousel` on a `single_graphic` item and a `video` item → both `422 "This item is not
    a carousel."`.
  - `generate-wireframe` on the `carousel` item → `422 "Carousels use generate-carousel, not
    generate-wireframe."` (the new defensive guard).
  - `generate-wireframe` on the `video` item → `422 "Video generation is coming soon."` (regression
    check, unchanged).
  - `generate-image` on the `carousel` item and the `video` item → both `422 "No approved wireframe
    found"` (falls out for free once `generate-wireframe` no longer writes carousel wireframe rows,
    per the plan's stated reasoning — no code needed).
  - After saving a garbage-but-present OpenAI key via the `set_openai_key` Vault RPC (same technique
    used in the prior `openai-byok` feature's QA pass, since no real/funded OpenAI key is available
    in this environment): `generate-wireframe`, `generate-carousel`, and `generate-calendar` each
    produced a genuine `502 openai_error` with OpenAI's real `401 invalid_api_key` body — proof each
    function's request-building logic (including the new `graphic_prompt`/`alt_text` JSON-contract
    fields and `headline`/`hook`/`cta` fields) runs without a runtime error up to the actual OpenAI
    call.
  - `generate-image`'s `composedPrompt()` branch: manually inserted a wireframe row with a non-null
    `graphic_prompt`/`alt_text` (plus a `design_instructions` value on the item) and called
    `generate-image` — reached OpenAI's image endpoint and got the same real `401` (proving the
    `wf.graphic_prompt?.trim()` branch and `composedPrompt()` template built without error). Then
    nulled `graphic_prompt`/`alt_text` on that same row (simulating a pre-migration wireframe row)
    and called `generate-image` again — identical real `401`, proving the `imagePrompt()` fallback
    branch also runs cleanly with no crash and no behavior change from before this feature.
  - Manually rolled back status after the induced image error was confirmed unchanged
    (`wireframe_ready`, matching the existing catch-block rollback behavior).
  - Simulated the full `item_generations` insert/regenerate lifecycle for `kind = 'carousel_slide'`
    directly via SQL, matching exactly what `generate-carousel`'s code performs: inserted a 5-slide
    attempt 1 (all `is_selected = true`); simulated a single-slide regenerate (unselect slide_index 1
    only, insert a new attempt-2 row at that index) — confirmed the other four slides kept
    `attempt_no = 1` and their content, while slide 1's new copy became selected; simulated a full
    regenerate that shrinks 5 slides to 3 (unselect the entire kind, insert 3 new attempt-3 rows) —
    confirmed only 3 slides show as currently selected, and all 9 historical rows (both attempts)
    remain queryable with correct `is_selected` flags.
  - Confirmed zero `item_generations` rows have a non-null `storage_path` for the carousel test item
    (no `post-media` bucket usage for carousels), and that `calendar_items.status` for that item
    never advanced past `suggested` from any of the SQL-only carousel_slide simulation above (status
    only becomes `generated` inside `generate-carousel`'s own code path, which was separately code-
    reviewed against the plan's exact listing).
- `npm run build` (`tsc -b && vite build`) and `npm run lint` (`oxlint`) both pass cleanly after
  every step, with only 3 pre-existing warnings in unrelated files
  (`src/components/ui/badge.tsx`, `src/auth/AuthProvider.tsx`) — no errors.

## Not verifiable locally

- True end-to-end AI generation success (`generate-calendar` producing real
  `headline`/`hook`/`cta`, `generate-wireframe` producing a real `graphic_prompt`/`alt_text`,
  `generate-carousel` producing real 4-8 slide copy, `generate-image` rendering an actual PNG whose
  visible content reflects the stored `graphic_prompt`/`design_instructions`) — no real/funded
  OpenAI key is available in this environment. The garbage-key tests above are the strongest
  available proxy (same approach used in the prior `openai-byok` feature's QA pass): they prove
  every request reaches OpenAI with a well-formed payload and fails only on the (deliberately fake)
  API key, not on any bug in this feature's code.
- Full browser click-through of `CarouselPanel`'s UI (generate → edit inline → regenerate one slide
  → regenerate all with feedback → download `.txt` → copy to clipboard) and of the new Headline/
  Hook/CTA/Design instructions fields in `ItemDrawer` — verified by code review and by the
  underlying data-layer behavior (SQL simulation above, plus `useUpdateItem`'s pre-existing generic
  `item_edits` diff, unchanged and reviewed) rather than a live browser session, since no browser
  automation tool was available in this session.
