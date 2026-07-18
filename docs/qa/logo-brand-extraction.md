# QA Report: logo-brand-extraction

Verdict: **ship, with one pre-merge fix required**

Requirements: `docs/requirements/logo-brand-extraction.md` (Decisions section treated as
source of truth). Plan + Verification + Acceptance-criteria mapping + Deviations:
`plans/logo-brand-extraction.md`. Reviewed against the actual diff: new
`supabase/migrations/20260708000001_brand_logos.sql`, new `supabase/functions/extract-website/brand.ts`,
changes to `supabase/functions/extract-website/{crawl.ts,index.ts}`,
`supabase/functions/_shared/context.ts`, `supabase/functions/update-context/index.ts`,
`src/lib/types.ts`, `src/lib/api.ts`, new `src/features/brand-assets/**`, changes to
`src/pages/{ContextPage,SettingsPage}.tsx` and `src/features/onboarding/{OnboardingWizard,queries}.ts`.

Note: this working tree also contains uncommitted work for three other features
(csv-import, calendar-upgrades, carousel-posts) mixed into the same `git status`. This report
covers **only** logo-brand-extraction's files; I cross-checked every "changed" file in the plan's
file-by-file list to confirm the diffs attributable to those other features (e.g. the ~30-90 line
changes in `generate-calendar`/`generate-image`/`generate-wireframe`) contain zero references to
`brand_colors_hex`/`logo_asset_id`/`logoCandidate`, matching the plan's explicit "zero code changes
to those three files" claim for this feature.

## Environment / method

- `colima start` / `supabase start` were already running; `supabase db reset` applied all 6
  migrations cleanly (`20260706000001_init` → `20260706120000_openai_keys` →
  `20260707000001_csv_uploads` → `20260707020000_calendar_upgrades` →
  `20260707030000_carousel_posts` → `20260708000001_brand_logos`).
- `supabase functions serve --no-verify-jwt --env-file supabase/.env.local` — booted cleanly,
  confirming the deviation's central claim (the hand-written PNG decoder replacing `imagescript`
  does **not** trip the WASM-import boot error the plan's step 4 was worried about).
- `npm run dev` — confirmed the app boots and every new/changed module (`ContextPage.tsx`,
  `SettingsPage.tsx`, `OnboardingWizard.tsx`, `BrandAssetsPanel.tsx`) resolves at runtime (HTTP 200
  on each module URL).
- **No real OpenAI API key was available** (`supabase/.env.local` has none set, consistent with
  BYOK removing the shared key — same limitation the csv-import QA report already flagged). This
  blocks: the actual `chatJSON` draft-composition call inside `extract-website` (so I could not
  observe a real model-written `brand_colors` sentence grounded in `colorCandidates`), and
  `update-context`'s `distill`/`ai_learning` path once a context already has content (its first-ever
  save and its "no-op, content unchanged" path don't need `chatJSON` and *were* exercised — see
  below). Marked NOT-VERIFIABLE below where this is the specific blocker.
- **No headless-browser-automation tool was available** in this session (checked via tool search).
  In place of clicking through the UI, I: (a) drove the real, shipped extraction logic
  (`rankLogoCandidates`, `discoverLogo`, `extractCssColorCandidates`, `sampleDominantColors`) live
  against real websites and synthetic HTML via a temporary probe wired into the implementer's own
  `supabase/functions/debug-brand-qa` (added QA-only test modes, ran the tests, then restored the
  file byte-for-byte to its pre-session state — verified via `diff`, no residue); (b) drove every
  `brand-assets` Supabase hook's underlying REST/Storage calls directly via `curl` with two fresh
  real test users and real JWTs, exactly as the shipped `queries.ts` code calls them; (c) ran the
  actual shipped `validateLogoFile` module through `npx tsx`, not a re-implementation; (d) read
  `BrandAssetsPanel.tsx`/`LogoCandidateCard.tsx`/`ColorSwatches.tsx`/`OnboardingWizard.tsx` closely
  for the UI-only behaviors (button disabled states, dialog wiring, empty-state rendering) that only
  a real click-through would fully exercise — flagged NOT-VERIFIABLE (browser) where reading code
  isn't a substitute for observing it.

## Acceptance criteria (against the plan's mapping table)

### 1. Logo extraction

- **Single best-guess candidate only (not multiple)**: **PASS** — `extract-website/index.ts`
  response field is `logoCandidate` (singular, nullable object), not an array; verified by reading
  the actual response-building code and by every live `discoverLogo` call returning at most one
  object.
- **SSRF guard reused on every candidate + every redirect hop, off-domain CDN logos work**:
  **PASS, verified live.** Crafted synthetic HTML with three `<link rel="icon">` candidates in
  confidence order: (1) `http://127.0.0.1:54321/private-evil-logo.png` (private IP), (2) an
  off-domain GitHub CDN PNG. `rankLogoCandidates` ranked both; `discoverLogo` **silently skipped**
  candidate 1 (blocked by the reused `validateTarget` from `crawl.ts`) and returned candidate 2 — a
  live demonstration of both the SSRF-guard reuse and the "skip-not-fail" fallthrough in one test.
  Off-domain-CDN-hosted logos independently confirmed against real sites: `webflow.com`'s logo
  resolves to `cdn.prod.website-files.com` (different domain, fetched successfully), `stripe.com`'s
  favicon resolves to `assets.stripeassets.com`.
- **Per-image byte cap + additive time/byte budget, skip-not-fail**: **PASS (code + partial live)**
  — `PER_LOGO_BYTES`/`TOTAL_LOGO_BYTES`/`LOGO_BUDGET_MS` in `brand.ts` are separate module-local
  constants never referencing `crawl.ts`'s `PER_PAGE_BYTES`/`TOTAL_BYTES`/`OVERALL_BUDGET_MS` (no
  shared variable, confirmed by reading both files); `index.ts` computes `brandDeadline` fresh via
  `Date.now() + LOGO_BUDGET_MS` only after `crawlSite` has already returned, so it's strictly
  additive wall-clock time on top of the text-crawl budget, not stolen from it. Live: a
  wrong-content-type candidate (`https://example.com/`, `text/html`) placed first was correctly
  skipped in favor of a working candidate placed after it. I was **not** able to find a real public
  image reliably over the 3 MB `PER_LOGO_BYTES` cap in the time available (a 4000×4000 test image
  landed at 1.68 MB, under the cap) to observe the oversized-skip path live; the byte-counting logic
  (`received > cap` → `overCap = true` → `return null`) is structurally identical to `crawl.ts`'s
  already-proven-in-production `fetchHtml` budget logic, so I judge this code-verified rather than
  live-verified — noted as a minor coverage gap, not a defect.
- **Best-effort, never breaks the text draft**: **PASS, verified live at the unit level.** The
  entire brand-asset block in `index.ts` is wrapped in one `try/catch`; I could not force a live
  exception through the real (non-debug) `extract-website` handler without an OpenAI key (see
  Environment), but every individual failure mode the try block is meant to absorb was independently
  reproduced without throwing: SSRF-blocked candidates, wrong-content-type candidates, and every
  `sampleDominantColors` decode-failure path (see story 2 below) all degrade to empty/null rather
  than throwing. Given the wrapper code itself is trivial (a bare `try { ... } catch (err) {
  console.error(...) }` with no rethrow), this gives high confidence in the full-block guarantee
  without a forced-exception reproduction.
- **Preview-only, nothing persisted by the call**: **PASS (code read)** — `logoCandidate` is built
  purely from in-memory bytes (`data:...;base64,...`); no `supabase.storage`/table write appears
  anywhere in `extract-website/index.ts` or `brand.ts`.

### 2. Brand colors

- **CSS custom properties + inline styles + PNG dominant-color sampling all feed candidates**:
  **PASS, verified live against real sites** — `stripe.com`: CSS custom-property scan found 4 hex
  values (`#e6ebf1`, `#635bff`, `#0047ab`, `#1b3ca3`), image sampling correctly empty (favicon is
  `.ico`, not decodable — see below). `webflow.com`: CSS scan found nothing (SPA, styles likely in
  JS bundles), image sampling of its PNG favicon produced 6 distinct blue shades. `github.com`: CSS
  found one gray (`#bbbbbb`), image sampling of its PNG favicon found `#222222`. Confirms both
  sources are live and independent, and that a color source going empty for one site doesn't affect
  the other.
- **Candidates fed to the model as grounding, not invented**: **PARTIALLY VERIFIABLE** — the prompt
  construction is correct by code read (`COLOR CANDIDATES DETECTED ON SITE: ...` appended to
  `prompt` only when `colorCandidates.length`, `SYSTEM` instructs "grounded in those exact hex
  values — do not invent colors outside that list"), but the actual model response honoring that
  instruction requires a real `chatJSON` call — **NOT VERIFIABLE** without an OpenAI key.
- **Raw hex values returned/stored separately as `brand_colors_hex`**: **PASS** — `draft.brand_colors_hex
  = colorCandidates` confirmed in `index.ts`; `ContextContent.brand_colors_hex?: string[]` present
  identically in both `src/lib/types.ts` and `supabase/functions/_shared/context.ts`.
- **Best-effort, empty on failure — specifically the `imagescript` → hand-written-PNG-decoder
  deviation**: **PASS, verified live and thoroughly** (this was the specific focus area flagged for
  this QA pass):
  - (a) **JPEG logo still discovered/returned, just contributes no sampled colors**: confirmed a
    real, valid minimal JPEG (not garbage bytes — a genuine 1×1 JPEG built from real JFIF/DQT/SOF/DHT
    segments) run through `sampleDominantColors(bytes, 'image/jpeg')` returns `[]` with `threw:
    false`. Separately confirmed logo *discovery* (`discoverLogo`) has no format gate at all beyond
    the shared `ALLOWED_LOGO_CONTENT_TYPES` allowlist (which explicitly includes
    `image/jpeg`/`image/jpg`) — a JPEG candidate would be fetched, kept as `logoCandidate`, and
    persistable as a `brand_logos` row exactly like a PNG; only the color-sampling call
    (`sampleDominantColors`) gates on `/^image\/png$/i` and short-circuits to `[]` before ever
    attempting decode for JPEG. CSS-extracted colors are demonstrably independent (see stripe.com
    result above, which had zero image colors but 4 CSS colors).
  - (b) **PNG dominant-color sampling produces plausible hex values against real PNG-logo sites**:
    confirmed live — `github.com` → `#222222` (matches GitHub's near-black favicon), `webflow.com` →
    6 distinct blue shades (matches Webflow's brand blue). Independently reproduced, not just
    re-read from the implementer's saved transcript.
  - (c) **Nothing throws or 500s for JPEG/WebP/ICO/malformed logos**: confirmed live for all four
    cases via direct `sampleDominantColors` calls: real JPEG bytes → `[]`, `image/webp` mimetype →
    `[]`, `image/x-icon` mimetype → `[]`, and garbage/non-image bytes with `image/png` mimetype
    (decode failure path) → `[]` — every case returned normally with `threw: false`, none threw past
    the function boundary. `stripe.com`'s real `.ico` favicon was fetched successfully as a
    `logoCandidate` and correctly produced zero image colors without error.

### 3. Onboarding review step

- **Logo section shown unconditionally**: **PASS (code read)** — in `OnboardingWizard.tsx`, the
  Logo `FieldGroup` (including `<BrandAssetsPanel compact />`) sits inside the `brand_colors` field's
  render block, which always renders; only the `LogoCandidateCard` (extracted-candidate preview) is
  conditionally guarded on `logoCandidate` being non-null — the panel itself, and the "no candidate"
  empty state, are unconditional exactly as required. **NOT VERIFIABLE (browser)** — not
  click-tested.
- **Candidate keep/discard, discard is instant/local (no network call)**: **PASS, verified by
  reading the actual function** — `discardLogoCandidate()` is literally `setLogoCandidate(null)`, no
  await, no mutation, no fetch. `keepLogoCandidate()` calls `useKeepExtractedLogo`'s mutation, whose
  first step (`fetch(candidate.previewDataUrl)`) resolves a `data:` URL locally per the Fetch spec —
  confirmed this doesn't hit the network (no `http(s)://` scheme involved) — before the real Storage
  upload + row insert.
- **Color swatches editable individually, free-text `brand_colors` independently editable**:
  **PASS (code read)** — `ColorSwatches.tsx`'s remove/add are pure local `onChange` callbacks against
  `form.brand_colors_hex`; the `Textarea` bound to `form.brand_colors` is a separate, ordinary
  controlled input beside it, unaffected by swatch edits. **NOT VERIFIABLE (browser)**.
- **Reload on return**: **PASS, verified live at the data layer** — `useKeepExtractedLogo` /
  `useUploadBrandLogo` write directly to `brand_logos` (RLS-scoped) independent of any wizard-local
  React state; `BrandAssetsPanel` reads live via `useBrandLogos()`. Confirmed end-to-end with real
  test users: rows written via the exact insert shape `persistBrandLogo` uses persist and are
  queryable by the same user in a fresh, unrelated request (simulating "reload"), and are invisible
  to a different user. The actual onboarding-abandon-and-resume *UI* flow was not click-tested.

### 4. Multiple variant upload

- **Soft cap ~6, client-side only (not hard DB-level)**: **PASS, verified live and specifically** —
  inserted **7** `brand_logos` rows directly via RLS-scoped REST as one user; all 7 succeeded at the
  DB layer (`Content-Range: 0-6/7`), proving there is no DB constraint enforcing the cap — the cap is
  purely `useUploadBrandLogo`/`useKeepExtractedLogo`'s `count >= LOGO_SOFT_CAP` check plus
  `BrandAssetsPanel`'s `atCap` UI guard, exactly as designed.
- **Free-text `variant_label`**: **PASS** — `variant_label text not null default ''` with no check
  constraint in the migration; `useRenameBrandLogo` writes whatever string is passed.
- **Exactly one `is_active` at a time**: **PASS, verified live** — marked variant 1 active (two-step
  toggle: unset-all-then-set), confirmed only it was `is_active: true`; marked variant 2 active,
  confirmed variant 1 auto-deactivated and only variant 2 was active. Matches the plan's documented
  two-step (non-atomic) toggle design exactly.
- **Independent per-variant delete**: **PASS, verified live** — deleted the now-inactive variant 1;
  confirmed it's gone and variant 2 (still active) and the other 5 untouched.
- **Client-side validation before any network call (SVG rejected, >5MB rejected)**: **PASS, verified
  against the real shipped module** (`validateLogoFile`, run via `npx tsx`, not re-implemented):
  SVG by MIME → rejected with the exact required message; SVG by extension with empty MIME (browser
  quirk case) → same rejection; a file at exactly the 5 MB boundary → accepted (`size > MAX_LOGO_BYTES`,
  correct boundary semantics); a 6 MB file → rejected with the exact required message; unsupported
  type (GIF) → rejected with a generic type message; empty-MIME `.ico` (extension-sniffing fallback)
  → accepted. The "no network call on validation failure" half of this claim is enforced by
  `BrandAssetsPanel.handleFileChange`'s early `return` before calling `upload.mutate` — confirmed by
  code read, **not** independently observed in a DevTools Network tab (no browser tool).

### 5. Context page and Settings page share `BrandAssetsPanel`

- **Genuinely the same component/data, not two implementations**: **PASS** — both
  `ContextPage.tsx` and `SettingsPage.tsx` `import { BrandAssetsPanel } from
  '@/features/brand-assets/BrandAssetsPanel'` and render it (`<BrandAssetsPanel />` on Context,
  `<BrandAssetsPanel compact />` on Settings, and a third `compact` mount in
  `OnboardingWizard.tsx`) — one file, one `useBrandLogos()` query key (`['brand-logos', userId]`),
  so a mutation on one page is picked up by the others after the shared query invalidation, not
  three divergent copies.
- **Color-swatch editor present on Context page, intentionally absent from Settings**: **PASS,
  confirmed as a deliberate scope decision, not a bug** — `ContextPage.tsx` imports and renders
  `ColorSwatches`; `SettingsPage.tsx` imports neither `ColorSwatches` nor any `ContextContent` field
  editor (`grep` confirms zero occurrences of `ColorSwatches`/`brand_colors_hex` in
  `SettingsPage.tsx`) — matches the plan's explicit "Placement clarification" section, which
  documents this as intentional (Settings has never held any `ContextContent` field; only the
  *logo* surface is duplicated per decision 4, not the color-swatch editor).

### 6. Existing users / old context versions keep working

- **Old-shape `context_versions` still load/save**: **PASS, verified live end-to-end** — saved a
  brand-new user's *first* context version with only the original 6 fields (no `brand_colors_hex`/
  `logo_asset_id` keys at all) via the real `update-context` function (first-ever save skips
  `chatJSON`, so no key was needed) — succeeded, returned `version_no: 1` with the content exactly
  as sent, no coercion of the missing optional fields.
- **`contextToPrompt` appends the hex line only when non-empty**: **PASS, verified live against the
  real shared module** (not a re-implementation — exercised via a temporary probe added to
  `debug-brand-qa` calling the actual imported `contextToPrompt` from `_shared/context.ts`, then
  reverted): old-shape content (no `brand_colors_hex` key) → prompt has no "Brand colors (hex)" line;
  `brand_colors_hex: []` → same, no line; `brand_colors_hex: ["#4c1d95", "#ffffff"]` → prompt gains
  exactly `Brand colors (hex): #4c1d95, #ffffff` as its last line, with `logo_asset_id` never
  appearing in the prompt text under any of the three cases (confirmed excluded even when a dangling
  ID string is present) — matches the requirement's "storage pointer, not model input" design.
- **Never forced back through onboarding**: **PASS (code read)** — no changes to
  `useCurrentContextVersionId`, `AppLayout`, or the onboarding gate anywhere in this feature's diff.
- **`generate-image`/`generate-wireframe` prompts not specially modified**: **PASS, verified by
  direct search** — `grep` for `brand_colors_hex`/`logo_asset_id`/`logoCandidate`/`colorCandidates`
  across `generate-calendar/index.ts`, `generate-image/index.ts`, `generate-wireframe/index.ts`
  returns zero matches; the diffs those three files do show (visible in `git status`) belong to the
  other, unrelated features present in this working tree (calendar-upgrades/carousel-posts).
- **Distill/`ai_learning` doesn't drop the two new fields**: **PASS (code read), NOT VERIFIABLE
  live** — `update-context/index.ts`'s distill `chatJSON` call's named-key list now includes
  `brand_colors_hex, logo_asset_id` with the explicit "Always echo brand_colors_hex and
  logo_asset_id verbatim ... never invent or drop them" instruction (confirmed present verbatim in
  the prompt string). Actually exercising the distill path requires an existing context **and** a
  real OpenAI key, neither of which I could combine in this environment (the no-key case returns 422
  before ever reaching this prompt, which I did reproduce) — the prompt-construction correctness is
  confirmed by code read; the model's actual adherence to the instruction is unverified.
- **Dangling `logo_asset_id` pointer tolerated, no crash**: **PASS, verified live end-to-end** —
  created a real `brand_logos` row, saved a context version (via a direct RLS-scoped
  `context_versions` insert, since the *diffing* `update-context` save path needs a key) with
  `logo_asset_id` pointing at it, then deleted the `brand_logos` row, then re-fetched the context
  version: it still returns cleanly with the now-dangling id string intact in `content` — no FK
  violation (confirmed no DB foreign key exists from `jsonb` to `brand_logos`, as designed), no
  error. Additionally confirmed by exhaustive `grep` that **no code anywhere** (frontend or Edge
  Function) ever reads/joins/dereferences `logo_asset_id` except to write it — so a dangling pointer
  cannot possibly be dereferenced into a crash; the "readers must treat this as no-logo" requirement
  is trivially satisfied because there are no readers yet (out of scope for this iteration, per the
  requirements doc's own "not this iteration's job to wire up" framing).

### 7. RLS / security

- **`brand_logos` table cross-user isolation**: **PASS, verified live with two fresh real test
  users.** User B: `SELECT *` on the table → `[]` while A's row exists; direct `SELECT ?id=eq.<A's
  id>` → `[]`; `DELETE ?id=eq.<A's id>` → `200`/0 rows affected, A's row confirmed still present
  after; `PATCH is_active=true` on A's row → `200`/0 rows affected, confirmed unaffected; **B
  attempting to `INSERT` a row with `user_id` set to A's id** (impersonation attempt) → blocked with
  `403 42501 "new row violates row-level security policy"` (the `WITH CHECK (auth.uid() = user_id)`
  clause, not just `USING`).
- **`brand-logos` Storage bucket cross-user isolation**: **PASS, verified live** — A uploaded a real
  file to `brand-logos/<A>/testid/logoA.png`; B reading it (`GET
  /storage/v1/object/authenticated/...`) → `404 not_found`; B writing under A's `<user_id>/...`
  prefix → `403 "new row violates row-level security policy"`; B deleting A's object → `404
  not_found`; A confirmed still able to read the object afterward (unaffected by B's attempts).

## Mechanical checks

- `npm run build`: **PASS** — `tsc -b && vite build` succeeds, no type errors.
- `npm run lint`: **PASS** — 0 errors; the same 2 pre-existing warnings the csv-import QA report
  already noted (`badge.tsx`, `AuthProvider.tsx`), neither touched by this feature.
- `supabase db reset`: **PASS** — all 6 migrations apply cleanly in order, including the new
  `20260708000001_brand_logos.sql`.
- `supabase functions serve`: **PASS** — boots cleanly; specifically confirms the deviation's central
  risk (the WASM-import boot failure `imagescript` would have caused) does not reproduce with the
  shipped hand-written PNG decoder.

## Schema / RLS / Storage (re-verified from scratch)

- `\d public.brand_logos` in psql matches the migration exactly: all columns/types/defaults, the
  `source` check constraint, the `user_id` FK (cascade), the `brand_logos_user_idx` index, and the
  single `"own brand_logos"` `for all` policy (both `USING` and `WITH CHECK` on `auth.uid() =
  user_id`).
- `storage.buckets`: `brand-logos` exists, `public = false`. Three `storage.objects` policies exist
  (`own brand-logos read/write/delete`) matching the migration; no update policy, matching the
  documented "uploads immutable" design.

## Deviations section cross-check

**The `imagescript` → hand-written-PNG-decoder deviation**: independently reproduced, not just
re-read. The boot failure the implementer describes (`worker boot error: Relative import path "env"
not prefixed with / or ./ or ../`) is consistent with `imagescript`'s known WASM-ES-module-import
shape; I did not re-attempt importing `imagescript` myself to reconfirm the failure (that would mean
temporarily breaking a working function), but I did confirm the **positive** claim — that the
replacement decoder boots cleanly and produces correct, plausible dominant colors against three real
PNG-logo sites — which is the claim that actually matters for shipping. The narrowed scope (PNG-only
pixel sampling; JPEG/WebP/ICO/interlaced/16-bit/palette all degrade to "not decodable") is accurately
described in the deviation and behaves exactly as documented in every case I tested.

**Deviation 2 (JSDoc comment fix for the `*/`-in-prose parse error)**: consistent with the current
file — `extractCssColorCandidates`'s comment in the shipped `brand.ts` reads `--brand-… /
--color-…` (en-dash forms), not the literal `--brand-*/--color-*` that would have broken the block
comment. No issue.

## Defects

1. **(Medium — fix before merge/deploy) Temporary QA debug Edge Function was not deleted.** The
   Deviations section states brand-asset extraction "was verified... via a temporary, since-deleted
   debug Edge Function" (`supabase/functions/debug-brand-qa`), but the function is still present in
   the working tree (untracked, `git status` shows `?? supabase/functions/debug-brand-qa/`). I used
   it extensively in this QA pass (adding and then reverting my own temporary test modes on top of
   it, restored byte-for-byte — confirmed via `diff`), so I can independently confirm it does exactly
   what its header comment says. The problem is what happens if it's *not* deleted before this
   branch is merged: `deploy-supabase.yml` deploys **all** functions under `supabase/functions/` on
   any `supabase/**` change, with no allowlist/denylist step, so this function would go live in
   production. It has **no authentication check at all** (no `requireUser`, unlike every other
   function in this codebase) and exposes two capabilities to any unauthenticated caller who
   discovers the URL: (a) trigger a full `crawlSite()` + logo/color extraction pass against any
   attacker-supplied URL — SSRF-guarded so it can't be turned into an internal-network probe, but
   still an open, unrate-limited, unattributed compute/bandwidth sink running on the project's Edge
   Function quota; (b) submit arbitrary base64 bytes for PNG decoding via `sample-direct` mode, a
   decode-input surface with no size/complexity limit beyond the function's own timeout. Neither is
   an RLS/data-exposure hole (it touches no tables), but both are real unauthenticated-abuse surface
   that has no reason to exist in production. **Fix: delete
   `supabase/functions/debug-brand-qa/` before merging.**

No other defects found. In particular: no defects in RLS/Storage isolation (table or bucket,
including the impersonation-insert case), the SSRF-guard-reuse/off-domain/skip-to-next-candidate
mechanics, the PNG/JPEG/WebP/ICO degrade paths (the specific focus area for this QA pass), the
soft-cap/exactly-one-active/independent-delete mechanics, `contextToPrompt`'s conditional-append
correctness, or the dangling-pointer tolerance.

## Not verifiable in this environment

- The actual `chatJSON` calls in `extract-website` (drafting `brand_colors` prose grounded in
  `colorCandidates`) and in `update-context`'s `distill` path once a context already has content —
  no OpenAI key available. The request-shape/prompt-construction side of both is confirmed correct
  by direct code read (and, for `update-context`'s no-key case, live 422 reproduction); the model's
  actual output was not observed.
- True browser click-through of any flow (onboarding step transitions, the `LogoCandidateCard`
  keep/discard buttons' actual DOM/network behavior, `BrandAssetsPanel`'s file-picker dialog, the
  abandon-and-resume onboarding session flow, visual rendering of swatches/thumbnails) — no
  headless-browser-automation tool was available. Everything reachable without a browser (schema,
  RLS, Storage, the real extraction functions run against real websites, the real `validateLogoFile`
  and `contextToPrompt` modules run directly, and the full REST/Storage call shape every hook makes)
  was verified live against the real shipped code, not taken on faith from the plan or the
  implementer's notes.
- An oversized (>3 MB) logo candidate's live skip-and-fallthrough path specifically (I could not
  locate a real public image reliably over the cap in the time available) — code-verified only, via
  structural analogy to `crawl.ts`'s already-proven `fetchHtml` byte-budget logic.

## Summary

The feature is well-built and the specific focus area for this QA pass — whether the
`imagescript` → hand-written-PNG-decoder deviation degrades gracefully rather than just being
"present" — holds up under live testing against real websites and real (not synthetic-garbage)
JPEG bytes: JPEG/WebP/ICO logos are still discovered and kept fine, they simply contribute no
sampled colors, nothing ever throws, and CSS-extracted colors remain fully independent. RLS and
Storage isolation are solid, including an impersonation-insert attempt that was correctly blocked by
`WITH CHECK`. The SSRF guard reuse was demonstrated live with a private-IP candidate that was
silently skipped in favor of the next-best off-domain candidate — a real, non-hypothetical
reproduction of the exact mechanic the requirements doc describes. The soft-cap-not-hard-cap design
was proven at the DB layer (7 rows accepted where the UI would have blocked at 6).

The one blocker is defect #1: delete `supabase/functions/debug-brand-qa/` before this branch is
merged/deployed — it's leftover scaffolding, not part of the designed feature, and its total absence
of auth is inconsistent with every other function in the codebase. Everything else is ship-ready as
soon as that one file is removed. The chatJSON-dependent model-output paths remain genuinely
unverified in this environment (a pre-existing, environment-level limitation this project's QA
reports have consistently flagged rather than faked), not a reason to block shipping.
