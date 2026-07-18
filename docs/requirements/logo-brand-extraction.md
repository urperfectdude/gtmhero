# Logo & Brand Color Extraction

Feature slug: `logo-brand-extraction`

## Problem / goal

In the user's words: extend the existing website-crawl onboarding flow so it doesn't just draft
text fields — it should also "extract the company logo from the crawled website if one is
available... and download/store it" and "extract brand colors programmatically from the site...
rather than relying solely on the LLM guessing `brand_colors` from page text as today." Today,
`extract-website` reads homepage + subpage text and asks the model to *describe* brand colors in
a free-text sentence, and there is no concept of a logo anywhere in the product — not extracted,
not uploadable, not stored. Every generated graphic (`generate-image`) currently only gets a text
description of "brand style" (`brand_colors` + `tone` + `business_description`); there is no visual
brand asset available to any part of the product. Goal: give users an editable, versioned-adjacent
library of their brand's actual logo file(s) and real (not guessed) brand color values, surfaced
first in the onboarding Review & approve step, reusable later from the Context page, and available
as a foundation for future features (e.g. compositing the logo into generated graphics) — which is
explicitly **not** this iteration's job to wire up.

This is a new capability (outbound image fetch/parse, binary asset storage, multi-file upload UI),
not a copy-tweak of the existing text-extraction flow, and is sized accordingly below.

## Decisions (locked before design)

The user has answered the open questions below; these override the "recommended default" language
elsewhere in this doc where they differ from it:

1. **Brand colors:** keep both — free-text `brand_colors` stays as-is; add `brand_colors_hex:
   string[]` as a new optional structured field. (Matches the recommended default.)
2. **Logo candidates surfaced during review:** **single best guess only**, not multiple ranked
   candidates — story 1 and open question 6 below are amended accordingly (see inline notes).
3. **Variant cap/labels:** soft cap of ~6 variants per user, free-text `variant_label`. (Matches the
   recommended default.)
4. **Ongoing management UI:** **both** the Context page and the Settings page get a "Brand assets"
   surface — story 5 is amended accordingly (see inline note). The architect should decide the
   simplest way to share the list/upload/mark-active/delete UI between the two pages (e.g. one
   feature component rendered from both) rather than building it twice.
5. File type/size limits (open question 3) and re-analysis behavior (open question 4) were not
   separately raised to the user — proceed with each question's recommended default as written
   below.

## User stories

### 1. A logo candidate is extracted during the website crawl

As a user who enters my website URL in onboarding, I can see a logo GTM Hero found on my site
without having to hunt for a file myself.

Acceptance criteria:
- `extract-website` looks for logo candidates using, in order of confidence: `<link rel="icon"
  | rel="shortcut icon" | rel="apple-touch-icon">`, `<meta property="og:image">` / `twitter:image`,
  and `<img>` tags whose `src`/`alt`/`class`/`id` contain "logo" (case-insensitive), with images
  inside `<header>`/`<nav>` weighted higher than images elsewhere on the page — all sourced from
  HTML the crawl has *already fetched* for the text draft (no new page fetches beyond the existing
  homepage + up to 5 subpages). **Decision: only the single highest-confidence candidate is fetched
  and returned** (not a ranked shortlist) — simpler heuristic, simpler review UI; the user can
  always discard it and upload their own.
- Each candidate image URL is fetched through the **same SSRF guard** already used for HTML pages
  (`validateTarget` in `supabase/functions/extract-website/crawl.ts`: protocol/hostname/private-IP/
  DNS checks, re-validated on every redirect hop) — this applies regardless of whether the image
  URL is on the crawled domain or an off-domain CDN (very common for logos: Cloudinary, Webflow,
  Squarespace, WordPress asset CDNs, etc.); unlike subpage discovery, logo/image candidates are
  **not** restricted to the same domain, but every one — same-domain or not — still goes through the
  full guard before any byte is fetched.
- A per-image byte cap and a small additional time/byte budget (separate from, and on top of, the
  existing `PER_PAGE_BYTES`/`TOTAL_BYTES`/`OVERALL_BUDGET_MS` text-crawl budget) bounds how much
  logo-fetching work one `extract-website` call can do; a candidate that exceeds the cap or fails
  to fetch is skipped in favor of the next-best candidate, never a hard error.
- Logo extraction is strictly best-effort: any failure (no candidates found, all candidates fail to
  fetch, image decode failure) leaves `extract-website`'s existing text-draft behavior and response
  shape completely unaffected — it must never turn a previously-successful text extraction into a
  failure, and never blocks the wizard from proceeding.
- The extracted candidate(s) are returned to the caller for **preview only** (e.g. as data URLs) —
  nothing is written to Storage or any table until the user keeps or approves one, matching how the
  text draft itself is unsaved until Review & approve (see Scope/Data & AI impact for exactly where
  the "nothing persisted yet" line falls once uploads are involved).

### 2. Brand colors are extracted programmatically, not guessed from prose

As a user, the brand colors GTM Hero suggests should reflect colors that actually appear on my
site, not the model's free association from reading my "About" page.

Acceptance criteria:
- `extract-website` scans the HTML it already fetched for CSS custom properties (`--brand-*` /
  `--color-*` style custom properties in `<style>` blocks), inline `style="..."` color literals,
  and — best-effort — dominant colors sampled from the extracted logo image itself, producing a
  deterministic list of candidate hex values (capped at a small number, e.g. 5–6).
- These candidate hex values are given to the model as *input* (not asked to invent), so the
  existing free-text `brand_colors` field is composed as a human-readable description grounded in
  real detected values (e.g. "Deep violet (#4C1D95) and white, minimal") instead of purely guessed
  from page prose as today.
- The raw hex candidates are also returned/stored as their own structured value (see Data & AI
  impact — `brand_colors_hex`), separate from the free-text description, so they can be rendered
  as swatches and used programmatically later without re-parsing a sentence.
- As with logo extraction, color extraction is best-effort: if no reliable colors are found, the
  candidate list is simply empty and the free-text field falls back to today's prose-guess
  behavior — this must never be a hard failure of the extraction call.

### 3. User reviews, edits, and approves the extracted logo before anything is final

As a user in the Review & approve step, I can see what logo GTM Hero found, remove it if it's
wrong, and know nothing is final until I say so.

Acceptance criteria:
- Step 5 (Review & approve) of `OnboardingWizard.tsx` gains a Logo section, shown regardless of
  whether website analysis ran (manual-path users can add a logo too) and regardless of whether
  any candidate was found (an empty state with only "upload your own" is a normal outcome).
- The extracted candidate (if any) is shown as an image preview the user can keep or discard before
  it becomes part of the user's stored logo library — discarding it never re-fetches or asks the
  model again; it's a local, instant UI action.
- The extracted color candidates are shown as small labeled swatches (hex + a color chip) next to
  the existing free-text "Brand colors & visual style" field, individually removable, alongside the
  existing free-text field which remains directly editable exactly as it is today.
- If the user backs out of onboarding and returns later (same unfinished-onboarding gate as today),
  any logo(s) they already kept/uploaded in a prior session are reloaded and still there — see
  story 4's persistence model for why this is possible even before Save & finish.

### 4. User can upload and manage multiple logo variants

As a user, I can upload more than one version of my logo (e.g. light-background, dark-background,
square icon) during review, not just replace a single image.

Acceptance criteria:
- The Logo section supports adding multiple files (one at a time or multi-select), each stored as
  its own variant with a short user-editable label (e.g. "Light", "Dark", "Icon" — see open
  questions for whether labels are free text or a fixed preset list).
- One variant can be marked "primary" / active (the one used by default anywhere a single logo is
  needed later); marking a new one active un-marks the previous one — exactly one active variant
  at a time per user, mirroring the existing `is_selected` single-active-item convention used for
  `item_generations` attempts.
- Each variant can be removed independently without affecting the others.
- Uploads are validated client-side before any network call: file type allowlist and a size cap
  (see open questions for exact values), with a clear inline error above the cap/type mismatch —
  same UX shape as the CSV uploader's client-side validation.
- Following the precedent set by `csv_uploads` (raw file + row persist immediately on upload,
  independent of whether the surrounding wizard is ever completed), a kept/uploaded logo is written
  to Storage and its row inserted **as soon as the user keeps/uploads it** — not deferred to Save &
  finish. This sidesteps the "wizard holds everything in local state until approval" pattern for
  this one artifact class, exactly as CSV import already does, and is what makes story 3's
  "reload on return" possible.

### 5. Logos and brand colors are available beyond onboarding

As a user, once I've approved my context, I can see, replace, and manage my logo(s) and brand
colors from **both** the Context page and the Settings page.

Acceptance criteria:
- **Decision: both the Context page and the Settings page** gain a "Brand assets" section
  (placement on the Context page mirrors the existing "Import past content (CSV)" card and
  `CsvUploadsList`) listing the user's logo variants (thumbnail, label, which one is active,
  upload/extraction source) with the ability to add, relabel, mark-active, or delete a variant at
  any time — independent of saving a new context version. The two surfaces should share one
  underlying feature component (list/upload/mark-active/delete logic) rather than duplicating it;
  the architect should design this shared component and how each page mounts it.
- The structured brand-color swatches are editable on both pages the same way they are in
  onboarding review, alongside the existing free-text `brand_colors` field.
- Deleting a logo variant never rewrites `context_versions` history (append-only, same reasoning
  `csv_uploads` deletion already uses) — old versions' `logo_asset_id` pointer (see Data & AI
  impact) may reference a since-deleted row; readers must treat a dangling pointer as "no logo for
  this historical version," not an error.

### 6. Existing users, other AI workflows, and old context versions keep working

As an existing user, nothing about this feature changes calendar generation, wireframe/image
generation, or old context versions unless I explicitly add brand assets.

Acceptance criteria:
- Old `context_versions` rows (pre-dating this feature) have no `logo_asset_id` /
  `brand_colors_hex` and continue to load and generate exactly as before.
- `contextToPrompt` appends the new hex-swatch line only when `brand_colors_hex` is non-empty, so
  prompt text for users who never add brand assets is byte-for-byte unchanged.
- Existing users are never forced back through onboarding for this feature — brand assets are
  addable at any time from the Context page, same reactive (never gate-forcing) posture as BYOK
  key rollout.
- `generate-image` / `generate-wireframe` prompts are **not** modified to consume the logo file or
  structured hex colors in this iteration (see Scope) — `brand_colors` free text continues to feed
  them exactly as today, now simply grounded in better-sourced values from story 2.

## Scope

In scope (this iteration):
- Logo-candidate discovery and SSRF-guarded fetch inside `extract-website`, from HTML the crawl
  already retrieves (no new page fetches beyond today's homepage + up to 5 subpages).
- Programmatic brand-color candidate extraction (CSS custom properties, inline styles, dominant
  colors sampled from the logo image) inside `extract-website`, feeding the existing LLM
  `brand_colors` composition step instead of replacing it outright.
- New optional `ContextContent` fields: `brand_colors_hex` (structured array) and `logo_asset_id`
  (pointer to the active logo at save time) — additive, optional, never breaking old versions.
- A new logo library: private Storage bucket + table, RLS-scoped per user, supporting multiple
  labeled variants, one marked active at a time, uploaded either from an extracted candidate or a
  direct user upload.
- Onboarding wizard (Review & approve step) UI: preview extracted candidate(s), keep/discard,
  upload additional variants, edit color swatches alongside the existing free-text field.
- Context page UI: ongoing management (list, add, relabel, mark-active, delete) of logo variants
  and structured brand colors, independent of saving a context version.
- Best-effort-only extraction: any logo/color extraction failure degrades gracefully to today's
  behavior (empty candidates / prose-only `brand_colors`), never a hard failure of `extract-website`.

Out of scope (this iteration):
- Actually wiring the stored logo file or structured hex colors into `generate-image`'s or
  `generate-wireframe`'s prompts/compositing (e.g. overlaying the logo onto a generated graphic).
  This feature only stores and surfaces brand assets for a later feature to consume.
- Any AI-driven ranking/selection of "the one true logo" beyond the extraction heuristics described
  in story 1 — the user is always the final arbiter via Review & approve.
- Video and social publishing remain "coming soon," unaffected by this feature.
- Automated logo removal/background-transparency processing, favicon generation, or any image
  editing beyond storing what was found/uploaded as-is.
- Bulk/batch brand-asset import (e.g. a ZIP of logo files) — one file at a time via the upload UI.
- Any change to how `item_edits` or the "Learn from my edits" distill flow work — brand assets are
  a distinct, explicit, user-managed input, not a calendar-item edit.

## Data & AI impact

**New table** (new migration file, additive only, per project convention) — `brand_logos`, one row
per stored logo variant:
- `id`, `user_id` (owner; RLS-scoped the same way as every other user-owned table — **not** FK'd
  through `business_contexts`, so a logo can be uploaded before any context version, or even any
  `business_contexts` row, exists yet — same reasoning `csv_uploads` already uses)
- `filename`, `storage_path` (private bucket, see below), `mime_type`, `byte_size`
- `width`/`height` (nullable — best-effort from image decode; may be absent, e.g. for a format that
  couldn't be decoded)
- `source` (`'extracted'` or `'user_upload'`)
- `variant_label` (short user-editable text — see open questions on free text vs. a fixed preset)
- `is_active` (boolean; exactly one active row per user at a time, mirroring the existing
  `item_generations.is_selected` single-active-attempt convention)
- `created_at`
- RLS: `own brand_logos` policy scoped to `user_id = auth.uid()`, identical shape to `csv_uploads`.

**New private Storage bucket** `brand-logos`, path convention `<user_id>/<logo_id>/<filename>`,
same per-owner read/write/delete `storage.objects` policies as the existing `post-media` and
`csv-uploads` buckets.

**`ContextContent` shape** grows two new optional fields (kept literally identical between
`src/lib/types.ts` and `supabase/functions/_shared/context.ts`, appended only when non-empty in
`contextToPrompt` so old-shape prompts are unchanged):
- `brand_colors_hex?: string[]` — structured swatches alongside (not replacing) the existing
  free-text `brand_colors` field.
- `logo_asset_id?: string` — a snapshot pointer to whichever `brand_logos.id` was active when this
  context version was saved; not an enforced DB foreign key from inside `jsonb` (consistent with
  how no other `ContextContent` field is relationally enforced), and explicitly **excluded** from
  `contextToPrompt` — it's a storage pointer, not text the model needs.

**Edge Functions:**
- `extract-website` gains logo-candidate discovery + SSRF-guarded image fetch + CSS/inline-style +
  image-color extraction, all layered onto its existing crawl (reusing `validateTarget` from
  `crawl.ts` for every image URL and redirect hop, per story 1). Its response grows
  `logoCandidates` (preview-only, e.g. data URLs — nothing persisted by this call) and
  `colorCandidates` (hex strings) alongside the existing `draft`/`pages`. Still calls
  `resolveOpenAIKey` exactly once per invocation as today — no new AI-calling surface, no new BYOK
  touchpoint.
- Persisting a kept/uploaded logo (Storage write + `brand_logos` insert) does **not** need a new
  Edge Function or AI call: following the `csv_uploads` precedent, this can be a direct client
  write (`supabase-js` Storage upload + table insert), RLS-scoped to the signed-in user, exactly
  like `useCreateAndAnalyzeCsvUpload` does for the raw CSV file today. The architect should confirm
  this is still appropriate once the exact upload flow (extracted-candidate-to-storage vs. raw file
  upload) is designed.
- `update-context` requires no functional change — `logo_asset_id`/`brand_colors_hex` are just more
  fields inside the `content` jsonb it already accepts opaquely.

**Context-versioning loop:** `logo_asset_id`/`brand_colors_hex` ride inside the normal `user_edit`
(or `ai_learning`) `context_versions` row exactly like every other field — no new `source` value,
no migration to the `context_versions.source` check constraint.

**item_edits loop:** unaffected — brand asset changes are not calendar-item edits and are not
written to `item_edits`.

**Sizing/complexity flag for the architect:** image byte-fetching, content-type/size validation,
and (new to this codebase) programmatic pixel-level dominant-color sampling from a decoded image
are meaningfully larger scope than the existing text-only crawl — there is no existing Deno-image-
decoding dependency in this codebase to build on, and the per-image fetch budget needs to be
additive to (not stolen from) the existing `TOTAL_BYTES`/`OVERALL_BUDGET_MS` text-crawl budget so
extraction quality for the existing text draft doesn't regress.

## Open questions — resolved

All six are now decided (see "Decisions (locked before design)" above for the four the user
answered directly); resolutions restated here for traceability:

1. **`brand_colors` structured or free text?** → **Keep both**: existing free-text field unchanged,
   plus new optional `brand_colors_hex: string[]`.
2. **Variant cap / label format?** → Soft cap **~6** variants per user, **free-text**
   `variant_label` with placeholder suggestions ("Logo", "Light", "Dark", "Icon").
3. **Accepted file types / size limit / SVG?** → Recommended default accepted: PNG, JPEG, WebP, ICO;
   **SVG rejected in v1**; **max 5 MB** per file, validated client-side before any network call.
4. **Does re-analysis touch already-kept logo variants?** → Recommended default accepted:
   re-analyzing always re-runs candidate discovery and offers a new candidate for review, but never
   deletes/replaces/touches variants the user has already kept or uploaded.
5. **Where does ongoing management live?** → **Both** the Context page and the Settings page (user
   overrode the recommended Context-page-only default); share one underlying feature component
   between the two rather than duplicating logic.
6. **Single best guess or multiple ranked candidates?** → **Single best guess** (user overrode the
   recommended default of up to 3 ranked candidates); simpler heuristic and simpler review UI.
