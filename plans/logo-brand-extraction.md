# Plan: logo-brand-extraction

Requirements: `docs/requirements/logo-brand-extraction.md` (all open questions resolved — free-text
`brand_colors` kept alongside new structured `brand_colors_hex: string[]`; **single** best-guess
logo candidate only; soft cap ~6 logo variants, free-text `variant_label`; ongoing management UI on
**both** Context and Settings pages sharing one component; PNG/JPEG/WebP/ICO only, SVG rejected,
5 MB client-side cap; re-analysis re-runs candidate discovery but never touches already-kept
variants).

## Approach

Extend `extract-website` with a new best-effort brand-asset discovery pass that runs entirely on
HTML the crawl has already fetched (`crawlSite` in `crawl.ts` gains one new field, `html`, on each
`CrawledPage`, so this pass never issues extra page fetches): a deterministic logo-candidate ranker
(link-icon > og:image/twitter:image > `<img>` tags containing "logo", header/nav-weighted) tries, in
confidence order, up to 4 candidate URLs — reusing `validateTarget` (SSRF guard) on every one and
every redirect hop — and returns the bytes of the **first one that fetches successfully** within a
new, separate time/byte budget (`LOGO_BUDGET_MS`/`PER_LOGO_BYTES`/`TOTAL_LOGO_BYTES` in a new
`brand.ts` module), which is what turns "try several candidates, skip failures" (story 1's fetch
resilience) into "return exactly one" (decision 2) without contradiction. In parallel, a
CSS-custom-property / inline-style regex scan plus (for PNG/JPEG only — see below) a decoded-pixel
dominant-color sampler produce a capped list of hex candidates that get folded into the *existing*
`chatJSON` call as grounding input for the free-text `brand_colors` composition, and are returned
separately as `colorCandidates` for `brand_colors_hex`. Both passes are wrapped in one outer
try/catch that can never reach the function's existing success path with a failure — any exception
degrades to `logoCandidate: null, colorCandidates: []`, leaving today's text-draft behavior and
response shape byte-for-byte intact per story 1/2's "best-effort only" requirement.

Persisting a kept/uploaded logo (Storage write + `brand_logos` insert) is a **direct client write**
— confirmed appropriate, following the `csv_uploads` precedent exactly: no data leaves the user's
own session for this operation, RLS is a sufficient security boundary (identical shape to
`csv_uploads`' "own csv_uploads" `for all` policy plus three `storage.objects` policies), and no
OpenAI call or other service-role-only logic is involved. The one hardening question worth flagging
explicitly: making "exactly one `is_active` row per user" atomic. `item_generations.is_selected`
(the acknowledged precedent for this convention) has no DB-level enforcement either — it's a
two-step app-level toggle done from trusted service-role Edge Function code. Here the toggle runs
from the browser under RLS instead, which is a strictly less trusted caller, so a two-step
client-side "unset old, then set new" has a narrow (single-user, low-frequency, cosmetic-only)
race window. **Discarded alternative:** a small security-invoker Postgres function
`set_active_brand_logo(p_logo_id uuid)` doing both updates in one transaction, callable via
`supabase.rpc()` (still not an Edge Function, so it doesn't violate "no new Edge Function needed").
This is the more correct design, but the failure mode of skipping it (worst case: briefly two rows
read as "active," resolved by whichever the user clicked last) is cosmetic and self-healing on the
next toggle, so v1 ships the plain two-step client update and this RPC is called out here as the
first thing to add if it ever causes a visible bug — not built speculatively.

**Naming clarification vs. the requirements doc:** the Data & AI impact section says the response
"grows `logoCandidates`" (plural) — that phrasing predates decision 2 (locked: single best guess
only) and was not corrected inline. This plan uses **`logoCandidate` (singular, nullable object)**
as the actual field name, matching the locked decision; flagging this explicitly so qa-verifier
checks the singular shape, not a plural array.

**Placement clarification vs. the requirements doc:** story 5's bullet "structured brand-color
swatches are editable on both pages" is read here as "Context page and onboarding review" (where
`ContextContent`, including the existing free-text `brand_colors`, is already edited today), **not**
literally forking a `brand_colors`/`brand_colors_hex` editor onto the Settings page too. Settings
has never held any `ContextContent` field — only the unrelated OpenAI-key resource — and every
`ContextContent` change in this app flows through exactly one `update-context` call tracked by one
version-history list on the Context page; duplicating that onto Settings would fork the
single-save-button/versioning model this whole feature area depends on. Decision 4 (both pages get
a "Brand assets" surface, shared component) is honored literally for what it names explicitly —
**logo variant list/upload/mark-active/delete** — via `BrandAssetsPanel`, mounted on both Context
and Settings pages (and, a third time, inside the onboarding Review step). Only the *logo* surface
is duplicated; the *color-swatch* editor stays wherever `ContextContent` is otherwise edited
(Context page + onboarding). This is the one call in this plan a requirements-analyst/user should
double check if full Settings-page context editing was actually intended.

**Image decoding in Deno — chosen library and why:** this codebase has no image-decoding dependency
today. Two families were considered: WASM codec bundles (e.g. `@jsquash/png`/`@jsquash/webp`, built
for Cloudflare Workers/edge runtimes) and **[`imagescript`](https://deno.land/x/imagescript)**, a
pure-TypeScript (no WASM, no native bindings, no filesystem access) Deno module supporting PNG and
JPEG decode, imported directly by URL like any other Deno remote import (no `npm:` specifier, no
bundled binary asset). **Chosen: `imagescript`**, for three reasons specific to this codebase's
constraints: (1) Supabase Edge Functions bundle each function via `eszip` at deploy time — a plain
`https://deno.land/x/...` TS import is the same import style already proven to work for this
project's one existing external dependency (`jsr:@supabase/supabase-js@2`), whereas WASM-bundle npm
packages that `fetch()` their `.wasm` binary relative to `import.meta.url` at runtime are a known
source of edge-runtime cold-start/bundling failures that would need real verification against this
specific Supabase project before trusting them; (2) it avoids adding an entire WASM blob (tens to
hundreds of KB) to a function's cold-start payload for a "best-effort, nice-to-have" feature; (3) it
only needs to decode the two formats that actually carry usable color signal — **WebP and ICO decode
are explicitly skipped** (treated as "not decodable," same code path as a genuine decode failure,
per story 2's best-effort requirement) since `imagescript` doesn't support them and favicon-sized
ICOs are low-value for brand-color sampling anyway. Implementer must confirm the current latest
published tag on `deno.land/x/imagescript` before pinning (do not use `@latest`, per Deno import
best practice); pixel-accessor method names below are illustrative and must be checked against that
version's actual API (`getRGBAAt` or equivalent).

Width/height for the **persisted** `brand_logos` row are captured **client-side**, in the browser,
via `createImageBitmap(file)` (standard Web API, works for PNG/JPEG/WebP; best-effort — a
`try/catch` around it, `null`/`null` on failure, e.g. many browsers can't decode `.ico` this way) —
not from the Deno pipeline, which only ever uses decoded pixels transiently for color sampling and
never needs to report dimensions back to the client. This keeps the "no new Deno image dependency
risk beyond what color-sampling strictly needs" boundary clean, and mirrors how `csv-import`'s
"heavy lifting" (parsing/aggregation) already lives client-side rather than in the Edge Function.

## Schema changes

New file `supabase/migrations/20260708000001_brand_logos.sql` (never edit either applied migration):

```sql
-- Brand logo library: user-managed logo variants (extracted from their
-- website or directly uploaded), independent of business_contexts/
-- context_versions so a logo can exist before any context version does —
-- same reasoning csv_uploads already uses. Additive only.
-- ContextContent.logo_asset_id (src/lib/types.ts) is an unenforced jsonb
-- snapshot pointer into this table, not a DB foreign key (consistent with
-- every other ContextContent field never being relationally enforced).

create table public.brand_logos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  filename text not null,
  storage_path text not null,
  mime_type text not null,
  byte_size int not null,
  width int,   -- nullable: best-effort, decoded client-side at upload/keep time
  height int,
  source text not null check (source in ('extracted', 'user_upload')),
  variant_label text not null default '',
  is_active boolean not null default false,
  created_at timestamptz not null default now()
);

create index brand_logos_user_idx on public.brand_logos (user_id, created_at desc);

alter table public.brand_logos enable row level security;

create policy "own brand_logos" on public.brand_logos
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Private bucket for logo files; paths are <user_id>/<logo_id>/<filename>.
insert into storage.buckets (id, name, public)
values ('brand-logos', 'brand-logos', false)
on conflict (id) do nothing;

create policy "own brand-logos read" on storage.objects
  for select using (
    bucket_id = 'brand-logos' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own brand-logos write" on storage.objects
  for insert with check (
    bucket_id = 'brand-logos' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own brand-logos delete" on storage.objects
  for delete using (
    bucket_id = 'brand-logos' and (storage.foldername(name))[1] = auth.uid()::text
  );
```

No update policy on `storage.objects` (uploads immutable — relabeling/mark-active only ever touches
the `brand_logos` row, never the stored file — same reasoning `csv-uploads` already uses). The
`brand_logos` table's single `for all` policy does cover row `update` (relabel, mark-active),
unlike the immutable Storage object.

**`ContextContent` shape** (`src/lib/types.ts` and `supabase/functions/_shared/context.ts`, kept
literally identical) grows two more optional fields:

```ts
export interface ContextContent {
  // ...existing fields...
  // logo-brand-extraction — optional so pre-existing versions stay valid
  brand_colors_hex?: string[]  // structured swatches alongside (not replacing) brand_colors
  logo_asset_id?: string       // snapshot pointer to brand_logos.id active when this version was
                                // saved; NOT a DB FK, and explicitly excluded from contextToPrompt
}
```

`EMPTY_CONTEXT` gains `brand_colors_hex: []` and `logo_asset_id: ''`. `contextToPrompt`'s `extras`
array gains exactly one tuple (not `logo_asset_id` — it's a storage pointer, not model input):

```ts
['Brand colors (hex)', content.brand_colors_hex?.length ? content.brand_colors_hex.join(', ') : undefined],
```

This is the **only** prompt-text change; because it rides through the one shared `contextToPrompt`
helper, `generate-calendar`/`generate-wireframe`/`generate-image` pick it up automatically with
**zero code changes to those three files** — satisfying story 6's "prompts are not modified to
consume ... structured hex colors" literally (no diff in those functions' own code) while still
letting the model see grounded color values in the same place it already sees `brand_colors` text,
exactly as story 2 intends. Old-shape contexts and users who never add brand assets get a
byte-for-byte unchanged prompt, same guarantee every prior optional-field addition has kept.

## Edge Functions

### Changed: `supabase/functions/extract-website/crawl.ts`

Add one field to the existing interface (no behavior change to text extraction):

```ts
export interface CrawledPage {
  url: string
  title: string
  text: string
  html: string   // new — raw fetched HTML, for brand.ts's logo/color heuristics only
}
```

Populate it in both places `pages` is built (`{ url: homepage.finalUrl.href, title: homeText.title,
text: homeText.text, html: homepage.html }` and the equivalent line in the subpage `Promise.allSettled`
map). `validateTarget` is already exported and reused as-is by the new module.

### New: `supabase/functions/extract-website/brand.ts`

Module-local constants, separate and additive to `crawl.ts`'s text-crawl budget (never shared or
subtracted from `PER_PAGE_BYTES`/`TOTAL_BYTES`/`OVERALL_BUDGET_MS`):

```ts
const PER_LOGO_BYTES = 3 * 1024 * 1024        // one candidate image's fetch cap
const TOTAL_LOGO_BYTES = 6 * 1024 * 1024      // across every candidate tried this call
const LOGO_BUDGET_MS = 8_000                  // wall-clock budget for this whole pass
const MAX_LOGO_CANDIDATES_TRIED = 4
const ALLOWED_LOGO_CONTENT_TYPES = [
  'image/png', 'image/jpeg', 'image/jpg', 'image/webp',
  'image/x-icon', 'image/vnd.microsoft.icon',
]
```

Exports:

- `rankLogoCandidates(pages: {url: string; html: string}[]): {url: string; source: 'link_icon' |
  'og_image' | 'img_logo'}[]` — pure, synchronous, no fetches. For each page: (1) regex-match
  `<link rel="icon"|"shortcut icon"|"apple-touch-icon">` tags, sort apple-touch-icon before plain
  favicon and larger declared `sizes="WxH"` before smaller (apple-touch-icon is usually the site's
  actual mark at decent resolution, a materially better logo proxy than a 16×16 favicon); (2) read
  `og:image`/`twitter:image` `<meta>` content; (3) regex every `<img>` tag, score it `+1` if
  `src`/`data-src`/`alt`/`class`/`id` contains "logo" (case-insensitive), `+1` more if its match
  index falls inside a `<header>...</header>` or `<nav>...</nav>` byte range on the same page.
  Concatenate in that category order, dedupe by resolved absolute URL (`new URL(href, pageUrl)`, not
  restricted to same-domain per story 1). This is the full "in order of confidence" heuristic list
  from the requirements doc, flattened into one ordered array so `discoverLogo` can fall through
  categories on fetch failure while still ultimately returning one result.
- `discoverLogo(pages, deadline: number): Promise<{url, source, bytes: Uint8Array, mimeType:
  string} | null>` — takes `rankLogoCandidates(pages).slice(0, MAX_LOGO_CANDIDATES_TRIED)`, tries
  each in order (`validateTarget` → a small `fetchImage` mirroring `crawl.ts`'s `fetchHtml`
  redirect-hop handling, capped at 3 hops, `Accept: image/*`, content-type checked against
  `ALLOWED_LOGO_CONTENT_TYPES`, byte-capped at `min(PER_LOGO_BYTES, remaining TOTAL_LOGO_BYTES)`)
  and returns the **first** one that fetches successfully; a failure/oversized/timeout/
  wrong-content-type candidate is simply skipped and the loop continues to the next-best one (story
  1's "skipped in favor of next-best candidate, never a hard error"); returns `null` once candidates
  or budget/deadline are exhausted.
- `extractCssColorCandidates(htmls: string[]): string[]` — regex-scans every page's raw HTML for (a)
  `--brand-*`/`--color-*` custom-property declarations inside `<style>` blocks
  (`/--(?:brand|color)[\w-]*\s*:\s*(#[0-9a-f]{3,8}|rgba?\([^)]+\))/gi`) and (b) hex/`rgb()` literals
  inside inline `style="..."` attributes; normalizes 3-digit hex to 6-digit and `rgb()`/`rgba()` to
  hex, dedupes, drops pure white/black, returns in first-seen order (custom properties before inline
  styles, since a declared design-system variable is a stronger brand signal than an arbitrary
  inline color) capped at 6.
- `sampleDominantColors(bytes: Uint8Array, mimeType: string): Promise<string[]>` — returns `[]`
  immediately (no decode attempted) unless `mimeType` matches `image/png|jpe?g`. Otherwise:
  `imagescript`-decodes the bytes inside a `try/catch` (any failure → `[]`, never thrown further);
  walks a bounded sample of pixels (stride chosen so at most ~4,000 pixels are read regardless of
  image resolution — keeps this O(1)-ish regardless of a 4K logo file slipping through), skips
  near-transparent (`alpha < 200`) and near-white/near-black (background fill) pixels, buckets the
  rest by a 4-bit-per-channel quantization (4096 buckets), takes the top ~8 by frequency, converts
  bucket centers back to hex, de-duplicates visually-similar entries (small Euclidean distance
  threshold), returns up to 6.
- Orchestration lives in `index.ts` (below), not in `brand.ts`, so the "merge CSS candidates +
  image-sampled candidates, cap at 6 total" policy is visible where the final `colorCandidates`
  value is assembled and returned.

### Changed: `supabase/functions/extract-website/index.ts`

After the existing `const { pages, socialLinks } = await crawlSite(body.url)` line, insert a
self-contained best-effort block whose only visible effect on failure is `logoCandidate: null,
colorCandidates: []` — it must never throw past this point:

```ts
let logoCandidate: { previewDataUrl: string; sourceUrl: string; mimeType: string; source: string } | null = null
let colorCandidates: string[] = []
try {
  const brandDeadline = Date.now() + LOGO_BUDGET_MS // fresh window, starts only after the text
                                                     // crawl is fully done — strictly additive,
                                                     // never stolen from OVERALL_BUDGET_MS
  const cssColors = extractCssColorCandidates(pages.map((p) => p.html))
  const found = await discoverLogo(pages, brandDeadline)
  let imageColors: string[] = []
  if (found) {
    imageColors = await sampleDominantColors(found.bytes, found.mimeType)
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
```

Then, before the `chatJSON` call, append (only if non-empty) `\nCOLOR CANDIDATES DETECTED ON SITE:
${colorCandidates.join(', ')}\n` to `prompt`, and tweak one clause of `SYSTEM`:

> `brand_colors`: if COLOR CANDIDATES are listed, write one short human-readable phrase describing
> them (e.g. "Deep violet (#4C1D95) and white, minimal") grounded in those exact hex values — do not
> invent colors outside that list; if none are listed, only mention colors clearly evident from the
> text, else `""`.

`draft.brand_colors_hex = colorCandidates` (new line in the existing `draft` object literal — every
other field unchanged). Response becomes:

```ts
return jsonResponse({
  draft,
  pages: pages.map((p) => ({ url: p.url, title: p.title })),
  logoCandidate,     // singular, nullable — see naming clarification above
  colorCandidates,
})
```

Still calls `resolveOpenAIKey` exactly once, unchanged position in the function — no new AI-calling
surface, no new BYOK touchpoint, per the requirements doc.

### Unchanged (pick up the new field automatically): `generate-calendar`, `generate-wireframe`,
`generate-image`

### Changed (required, not optional — corrects the requirements doc): `supabase/functions/update-context/index.ts`

The requirements doc states "no functional change" for `update-context`, but the `distill` branch's
`chatJSON` call **must** be extended, for the identical reason `csv-import` already needed the same
fix: its prompt asks the model to return one JSON object naming every `ContextContent` key and
instructs "echo fields you are not changing verbatim" — any key not named in that list is simply
absent from the model's response, and that response becomes the *entire* new version's `content`.
Without adding `brand_colors_hex`/`logo_asset_id` to the named-keys list, the very next "Learn from
my edits" (`ai_learning`) version would silently **drop** a user's already-set logo pointer and hex
swatches — a direct regression of story 6's "old context versions keep working" / append-only
integrity guarantee, once both features are in play for the same user. Fix: add
`brand_colors_hex, logo_asset_id` to the named-key list in the distill system prompt string, with an
explicit "echo `brand_colors_hex` and `logo_asset_id` verbatim from the current context — never
invent or drop them" instruction, mirroring the CSV-import fix already applied to this same prompt
for its five fields.

## Frontend changes

### `src/lib/api.ts` (changed, additive)

`signedUrl(path: string, expiresIn = 3600, bucket = 'post-media')` — widen the existing
`post-media`-hardcoded helper with an optional third parameter (default preserves every existing
call site's behavior with zero changes needed there) so `BrandAssetsPanel` can request signed URLs
against the `brand-logos` bucket the same way `GenerationPanel.tsx` already does for `post-media`.

### `src/features/brand-assets/` (new feature module, mirrors `src/features/csv-import/`'s shape)

**`types.ts`** — `export const LOGO_SOFT_CAP = 6`; `BrandLogo` interface mirroring the table 1:1.

**`validation.ts`** — `ACCEPTED_LOGO_MIME_TYPES = ['image/png','image/jpeg','image/webp','image/x-icon','image/vnd.microsoft.icon']`,
`MAX_LOGO_BYTES = 5 * 1024 * 1024`, `validateLogoFile(file: File): { ok: true } | { ok: false;
message: string }` — checks `file.type` against the allowlist (falling back to extension sniffing
for browsers that report an empty `type`), rejects `.svg`/`image/svg+xml` with an explicit message
("SVG isn't supported yet — upload a PNG, JPEG, WebP, or ICO instead."), checks `file.size` against
the cap ("Files over 5 MB aren't supported — try a smaller export of your logo."). Called
client-side before any network call, same UX shape as `csvParser.ts`'s validation.

**`queries.ts`**:
- `useBrandLogos()` — `queryKey: ['brand-logos', userId]`, selects `*` ordered `created_at desc`
  (RLS-scoped). Used by every mount of `BrandAssetsPanel`.
- `persistBrandLogo(...)` (internal helper, not exported) — shared by the next two hooks: given a
  `Blob`/`File`, `filename`, `mimeType`, `source: 'extracted' | 'user_upload'`, decodes width/height
  via `createImageBitmap(blob).then(b => ({width: b.width, height: b.height})).catch(() => ({width:
  null, height: null}))`, generates `id = crypto.randomUUID()`, uploads to
  `brand-logos/<user_id>/<id>/<filename>`, inserts the `brand_logos` row (`variant_label: ''`,
  `is_active: false` — new variants never auto-activate; the user explicitly marks one active).
- `useUploadBrandLogo()` — mutation `{ file: File }`: `validateLogoFile` first (throws a plain
  `Error` with the friendly message on failure, before any network call), a soft-cap check against
  the current `brand_logos` count (`throw new Error('You've reached the soft limit of 6 logo
  variants — delete one to add another.')` if `>= LOGO_SOFT_CAP`, checked against fresh data, not
  stale cache), then `persistBrandLogo(file, file.name, file.type, 'user_upload')`. Invalidates
  `['brand-logos']`.
- `useKeepExtractedLogo()` — mutation `{ candidate: { previewDataUrl, sourceUrl, mimeType, source }
  }`: same soft-cap check; converts the data URL back to a `Blob` (`await (await
  fetch(candidate.previewDataUrl)).blob()` — no network call, `data:` URLs resolve locally);
  derives a filename from `sourceUrl`'s path basename, falling back to `logo.png`/`logo.jpg`/etc.
  from `mimeType` when the URL has no usable name; `persistBrandLogo(blob, filename, mimeType,
  'extracted')`. Invalidates `['brand-logos']`. This is what makes story 3/4's "kept as soon as the
  user keeps it, not deferred to Save & finish" true, and what makes story 3's "reload on return"
  possible (the row already exists in Postgres, independent of onboarding's in-memory `form`).
- `useRenameBrandLogo()` — `update({ variant_label }).eq('id', id)`. Invalidates `['brand-logos']`.
- `useMarkBrandLogoActive()` — two sequential RLS-scoped updates: `update({is_active:
  false}).eq('user_id', userId).eq('is_active', true)` then `update({is_active: true}).eq('id',
  id)`. Invalidates `['brand-logos']`. (See Approach for why this is two steps, not one RPC, in v1.)
- `useDeleteBrandLogo()` — `storage.from('brand-logos').remove([storage_path])` then `.delete().eq('id', id)`
  (RLS-scoped, no Edge Function — identical shape to `useDeleteCsvUpload`). Invalidates
  `['brand-logos']`. Never touches `context_versions` (story 5's "deleting never rewrites history";
  a since-deleted `logo_asset_id` becomes a dangling pointer by design — see Data & AI impact).

### `src/features/brand-assets/BrandAssetsPanel.tsx` (new — the one shared component)

Mounted, unmodified, from **three** places: Context page, Settings page, and the onboarding Review
step (exceeding decision 4's "at least share between Context and Settings"). Props: `{ compact?:
boolean }` (visual density only — identical behavior everywhere, so "share list/upload/mark-active/
delete logic" is literally one implementation, not three).

- `useBrandLogos()` for the list; signed thumbnail URLs fetched the same way
  `GenerationPanel.tsx`'s slide thumbnails already are (`useState<Record<string,string>>` +
  `useEffect` + `Promise.all(... signedUrl(path, 3600, 'brand-logos'))`, cancelled-guard on unmount).
- File input (`accept="image/png,image/jpeg,image/webp,image/x-icon,.ico"`) + "Upload logo" button
  → `useUploadBrandLogo()`; client-side `validateLogoFile` error shown inline before any network
  call (same UX shape as `CsvUploader`).
- Per-row: thumbnail, editable `variant_label` (inline text input, blur-to-save via
  `useRenameBrandLogo`, placeholder suggestions "Logo / Light / Dark / Icon" per the resolved open
  question), an "Active" `Badge` or a "Mark active" button (`useMarkBrandLogoActive`), source badge
  (`Badge` reading "Extracted" or "Uploaded"), "Delete" with the same `window.confirm` guard
  `CsvUploadsList` already uses.
- Disables/hints when `data.length >= LOGO_SOFT_CAP` ("You've reached the soft limit of 6 — delete
  one to add another.") rather than hard-blocking at the DB level, per the resolved soft-cap
  decision.
- Empty state ("No logos yet — upload one or extract one from your website during onboarding.") is
  a normal, non-error state, per story 3's "empty state ... is a normal outcome."

### `src/features/brand-assets/LogoCandidateCard.tsx` (new, onboarding-only)

Props: `{ candidate: LogoCandidate; onKeep: () => void; onDiscard: () => void; keeping: boolean }`.
Renders the `previewDataUrl` as an `<img>`, source label ("Found via your site's icon" /
"Found via a page image" / "Found via a logo image on your site" depending on `source`), "Keep this
logo" (→ `useKeepExtractedLogo`, disabled while `keeping`) and "Discard" (purely local — clears
`logoCandidate` from wizard state, **no re-fetch, no model call**, per story 3's "instant UI action"
requirement) buttons.

### `src/features/brand-assets/ColorSwatches.tsx` (new; mounted on Context page + onboarding review only — see Approach's placement clarification)

Props: `{ colors: string[]; onChange: (colors: string[]) => void }`. Renders each hex as a small
chip (color swatch box + hex text + an `×` remove button), plus a compact "+ Add color" affordance
(a text input validated as `/^#[0-9a-f]{6}$/i` before appending) so the field stays genuinely
editable, not just prunable, matching story 3/5's "individually removable ... remains directly
editable" language applied to the analogous free-text field. Sits directly beside the existing
`brand_colors` `Textarea` in both mount points, never replacing it.

### `src/pages/ContextPage.tsx` (changed)

- Add a `ColorSwatches` row immediately after the existing `brand_colors` `FieldGroup`, bound to
  `form.brand_colors_hex ?? []` / `setForm(f => ({...f, brand_colors_hex: next}))`.
- New card "Brand assets" (same visual shape as the "Import past content (CSV)" card, placed
  alongside it in the second column) rendering `<BrandAssetsPanel />`.
- `save.mutate` call sites: compute `activeLogoId = brandLogos.data?.find(l => l.is_active)?.id ??
  ''` from a `useBrandLogos()` call already needed for the panel, and pass `content: { ...form,
  logo_asset_id: activeLogoId }` — computed at submit time (not stored as intermediate form state)
  so it always reflects whichever logo is active *right now*, per the "snapshot pointer... at save
  time" requirement, with no effect-ordering risk.

### `src/pages/SettingsPage.tsx` (changed)

- New section, same card styling as the existing OpenAI-key section, titled "Brand assets",
  rendering `<BrandAssetsPanel compact />`. No `ContextContent`/color-swatch editing here — see
  Approach's placement clarification.

### `src/features/onboarding/OnboardingWizard.tsx` (changed)

- `ExtractResponse` (in `src/features/onboarding/queries.ts`) widens to include `logoCandidate` and
  `colorCandidates`, threaded straight through `useExtractWebsite`.
- Step 5 ("Review & approve") gains a new section, placed after the `brand_colors` field (which
  itself gains the `ColorSwatches` row exactly as on the Context page) and before `offerings`:
  **Logo** — shown unconditionally (regardless of whether website analysis ran, per story 3),
  containing, in order: (a) `LogoCandidateCard` if `logoCandidate` is set and not yet
  kept/discarded this session, (b) `<BrandAssetsPanel compact />` underneath it, showing whatever
  the user has already kept/uploaded (including from a prior, abandoned onboarding session — story
  3's "reload on return," which works for free since `BrandAssetsPanel` reads live from
  `brand_logos` via RLS, not from wizard-local state).
- Re-analyzing the website (`startAnalyze`, already reachable from step 5 via "Re-analyze website")
  replaces `logoCandidate`/`colorCandidates` in wizard state exactly like it replaces the rest of
  `data.draft` — it **never** touches `brand_logos` rows (`BrandAssetsPanel` isn't re-rendered with
  different data by this action; it independently reflects whatever's already persisted), which is
  exactly story 4/decision 5's "re-analysis... never deletes/replaces/touches variants the user has
  already kept or uploaded." No new code is needed to guarantee this — it falls out of persistence
  already happening at keep-time rather than at Save & finish.
- `finish()`: same `logo_asset_id` snapshot-at-submit-time pattern as `ContextPage.tsx` (needs its
  own `useBrandLogos()` call).
- Step 3's "This can take up to ~30 seconds" copy becomes "~40 seconds" — the new additive
  `LOGO_BUDGET_MS` (8s) plus the always-present `chatJSON` call means worst case is meaningfully
  higher than today's 25s text-crawl-only budget; this is a one-line copy honesty fix, not a
  behavior change.

### `src/lib/types.ts` (changed)

Widen `ContextContent` + `EMPTY_CONTEXT` with the two new keys (above).

### Not touched

`src/features/calendar/**`, `generate-calendar`/`generate-wireframe`/`generate-image` (pick up the
new prompt line automatically, no file diff), `item_edits`/edit-recording (brand assets are not
calendar-item edits, per story 6), social icons, video "coming soon", `AppLayout` gating logic,
`csv-import/**` (unrelated feature, no interaction).

## File-by-file change list

| File | Change |
| --- | --- |
| `supabase/migrations/20260708000001_brand_logos.sql` | **new** — `brand_logos` table, RLS, `brand-logos` bucket + storage policies |
| `supabase/functions/extract-website/crawl.ts` | add `html` field to `CrawledPage`, populate for homepage + subpages |
| `supabase/functions/extract-website/brand.ts` | **new** — logo candidate ranking + SSRF-guarded fetch, CSS/inline-style color scan, `imagescript`-based dominant-color sampling |
| `supabase/functions/extract-website/index.ts` | best-effort brand-asset block; `colorCandidates` fed into the existing `chatJSON` prompt; `brand_colors_hex` on `draft`; `logoCandidate`/`colorCandidates` in response |
| `supabase/functions/_shared/context.ts` | widen `ContextContent`; `contextToPrompt` appends hex line when non-empty |
| `supabase/functions/update-context/index.ts` | distill prompt's named-key list gains `brand_colors_hex`, `logo_asset_id` with an explicit echo-verbatim instruction |
| `src/lib/types.ts` | widen `ContextContent`, extend `EMPTY_CONTEXT` |
| `src/lib/api.ts` | `signedUrl(path, expiresIn, bucket = 'post-media')` — add optional bucket param |
| `src/features/brand-assets/types.ts` | **new** — `BrandLogo`, `LOGO_SOFT_CAP` |
| `src/features/brand-assets/validation.ts` | **new** — `validateLogoFile` (type/size/SVG-rejection) |
| `src/features/brand-assets/queries.ts` | **new** — `useBrandLogos`, `useUploadBrandLogo`, `useKeepExtractedLogo`, `useRenameBrandLogo`, `useMarkBrandLogoActive`, `useDeleteBrandLogo` |
| `src/features/brand-assets/BrandAssetsPanel.tsx` | **new** — shared list/upload/mark-active/delete UI, mounted 3×: Context, Settings, Onboarding |
| `src/features/brand-assets/LogoCandidateCard.tsx` | **new** — onboarding-only extracted-candidate preview/keep/discard |
| `src/features/brand-assets/ColorSwatches.tsx` | **new** — hex swatch editor, mounted on Context page + onboarding only |
| `src/features/onboarding/queries.ts` | widen `ExtractResponse` with `logoCandidate`/`colorCandidates` |
| `src/features/onboarding/OnboardingWizard.tsx` | Logo + color-swatch section in step 5; `logo_asset_id` snapshot on finish; step-3 copy tweak |
| `src/pages/ContextPage.tsx` | `ColorSwatches` row; "Brand assets" card; `logo_asset_id` snapshot on save |
| `src/pages/SettingsPage.tsx` | "Brand assets" section (`BrandAssetsPanel` only, no color-swatch/`ContextContent` editing) |
| `package.json` | no new npm dependency — `imagescript` is a Deno-only remote import inside the Edge Function, not a Node/browser package |

No changes to `src/App.tsx`, `src/components/AppLayout.tsx`, `src/components/ui/*` primitives
(`Dialog`, `Button`, `Badge`, `FieldGroup`/`Input`/`Textarea` reused as-is), `csv-import/**`, or CI
(`deploy-supabase.yml` already deploys all functions and applies new migrations on `db push`).

## Step-by-step implementation order

Each step leaves the app buildable (`npm run build`) and independently verifiable.

1. **Migration** — write and apply `20260708000001_brand_logos.sql`. Verify: `supabase db reset`
   succeeds; table/index/RLS policy/bucket/storage policies all present; a manual insert/select
   under a test JWT confirms RLS scoping (own rows visible, other users' rows not).
2. **Types + prompt plumbing** — widen `ContextContent`/`EMPTY_CONTEXT`, extend `contextToPrompt`,
   extend the `update-context` distill prompt's named-key list. Verify: `npm run build`; existing
   context save/load and the existing "Learn from my edits" flow unaffected for a context with no
   brand fields set.
3. **`crawl.ts` + `brand.ts`** — add the `html` field, then build `rankLogoCandidates`/
   `extractCssColorCandidates` as pure functions first (no network), unit-exercise them from a
   scratch script against saved HTML fixtures (see Verification) before wiring in `discoverLogo`'s
   fetch/decode logic.
4. **`discoverLogo` + `sampleDominantColors`** — confirm the pinned `imagescript` import resolves
   through `supabase functions serve` (a real deploy-time bundling risk per the Approach section)
   before writing any orchestration in `index.ts`; exercise against a couple of real PNG/JPEG logo
   URLs and one intentionally-oversized/wrong-content-type URL to confirm graceful skip-to-next.
5. **`extract-website/index.ts` wiring** — the best-effort block, prompt/system tweaks, response
   shape. Verify via `curl` against `supabase functions serve` for: a site with a clear logo +
   colors, a site with none (empty-but-successful), and a forced brand-asset-pass failure (e.g.
   temporarily throw inside the try) confirming the text draft is still returned unchanged.
6. **`src/lib/api.ts` + `brand-assets/{types,validation,queries}.ts`** — verify hooks by driving
   them from the browser console or a temporary debug button (upload, keep-from-data-url, rename,
   mark-active, delete, soft-cap rejection) before building any UI.
7. **`BrandAssetsPanel.tsx` + `LogoCandidateCard.tsx` + `ColorSwatches.tsx`** — build and manually
   exercise standalone (temporarily mounted on `ContextPage`) before wiring the full page flows.
8. **`ContextPage.tsx` + `SettingsPage.tsx` wiring** — cards, `logo_asset_id` snapshot-on-save glue.
9. **`OnboardingWizard.tsx` wiring** — step 5 Logo/color sections, `finish()` glue, step-3 copy.
10. **Full pass** — `npm run lint`, `npm run build`, end-to-end verification below.

## Verification

Setup: `colima start && supabase start`, `supabase db reset` (applies both prior migrations plus
the new one), `supabase functions serve --no-verify-jwt --env-file supabase/.env.local`, `npm run dev`.

### Fixtures

- A real small business website with an obvious header/nav logo `<img>` (for `img_logo` path), one
  with only a favicon/apple-touch-icon and no logo `<img>` (for `link_icon` path), one using an
  off-domain CDN for its logo image (Webflow/Squarespace/Cloudinary-hosted — confirms the
  not-restricted-to-same-domain SSRF-guarded fetch works), and one with visible `--brand-*`/
  `--color-*` CSS custom properties in a `<style>` block (for the color-candidate scan).
- One logo PNG > 3 MB (to exercise `PER_LOGO_BYTES` skip-and-fall-through) and one non-image URL
  masquerading as a logo link (wrong content-type skip).
- Local files for upload UI testing: valid PNG/JPEG/WebP/ICO under 5 MB, an SVG (must be rejected
  client-side with the specific message, no network call), a file > 5 MB (same).

### `brand.ts` in isolation (step 3/4)

Run `rankLogoCandidates`/`extractCssColorCandidates` against saved HTML fixtures via a scratch
`tsx`/Deno script; confirm candidate ordering matches the documented confidence order and header/nav
weighting, confirm CSS custom-property hits precede inline-style hits, confirm all outputs are
capped. Run `discoverLogo` against real URLs (see above) confirming the oversized/wrong-content-type
fixtures are skipped in favor of the next candidate rather than erroring.

### `extract-website` end-to-end (step 5)

```sh
curl -s http://127.0.0.1:54321/functions/v1/extract-website \
  -H "Authorization: Bearer $JWT" -H "Content-Type: application/json" \
  -d '{"url":"https://example-with-a-logo.com"}' | jq '.logoCandidate, .colorCandidates, .draft.brand_colors, .draft.brand_colors_hex'
```
- Site with an obvious logo → `logoCandidate` non-null with a `data:image/...;base64,...`
  `previewDataUrl`, plausible `source`; `colorCandidates` non-empty; `draft.brand_colors` mentions
  specific hex values from that list; `draft.brand_colors_hex` matches `colorCandidates`.
- Site with no logo/colors detectable → `logoCandidate: null`, `colorCandidates: []`,
  `draft.brand_colors` behaves exactly as it does today (prose-guess-or-empty) — confirms zero
  regression to the pre-existing behavior.
- Temporarily force an exception inside the new try/catch (or point at a URL that 500s mid-fetch) →
  response still `200` with a full `draft`/`pages` and `logoCandidate: null, colorCandidates: []` —
  proves best-effort isolation from the text draft.
- No `Authorization` header → `401`, unchanged. No OpenAI key on file → `422 no_openai_key`,
  unchanged (brand-asset extraction runs before the `chatJSON` call and doesn't itself need a key).

### `brand-assets` hooks + UI (steps 6-9, browser)

1. **Upload flow (Context page)** — Upload a valid PNG → appears in `BrandAssetsPanel` with a
   thumbnail (signed URL resolves), label editable, "Mark active" available. Upload a second,
   rename it, mark it active → the first automatically shows inactive (only one `Badge` "Active" at
   a time, confirm via `select is_active from brand_logos` too). Delete the inactive one → gone from
   both the list and Storage; the active one and any saved `context_versions` are unaffected.
2. **Validation** — Try uploading an `.svg` and a > 5 MB file: both rejected client-side with the
   specific message, no network request fires (check DevTools Network tab), rest of the page
   unaffected.
3. **Soft cap** — Upload 6 logos, confirm the 7th attempt is blocked client-side with the soft-cap
   message and no network call; delete one, confirm upload becomes possible again.
4. **Onboarding — extraction path** — Fresh signup → Basics with a website that has an obvious logo
   → Website step → step 5 shows `LogoCandidateCard` with the found image; "Discard" removes it
   instantly with no network activity (confirm via DevTools); re-run "Re-analyze website" → a fresh
   candidate appears (network call observed), any previously **kept** logo (from a prior "Keep this
   logo" click) is still listed in the embedded `BrandAssetsPanel` and untouched by the re-analyze
   call (confirm via `select` — same row, same `created_at`).
5. **Onboarding — keep + resume** — Click "Keep this logo," confirm a `brand_logos` row + Storage
   object exist immediately (before clicking "Save & finish"); abandon the wizard (reload the page
   without finishing); sign back in → still mid-onboarding (gate unaffected, per story 6) → step 5
   still shows the kept logo in `BrandAssetsPanel` (story 3's "reload on return").
6. **Color swatches** — On the same onboarding review step and on the Context page, confirm
   extracted hex swatches render as chips next to the free-text `brand_colors` field, are
   individually removable, and a manually-typed `#rrggbb` can be added; the free-text field remains
   independently editable exactly as today.
7. **Save snapshot** — With one logo marked active and 2+ hex swatches present, save a new context
   version (Context page or onboarding finish) → `context_versions.content.logo_asset_id` equals
   that active row's id, `brand_colors_hex` matches the swatch list; the free-text `brand_colors`
   field is whatever text is currently in the box (independent value, not derived).
8. **Dangling pointer** — Delete the `brand_logos` row referenced by an already-saved version's
   `logo_asset_id` → reloading that old version (Context page's "Load into editor") does not error;
   the app treats the missing id as "no logo for this historical version" (no crash, no dead image
   render — confirm `BrandAssetsPanel`/any future consumer never assumes the id resolves).
9. **Settings page** — "Brand assets" section shows the identical list/actions as the Context page's
   (same data, same signed URLs, mark-active from Settings reflects immediately on Context page
   after a refetch) — confirms one shared component, not two implementations. No `brand_colors`
   text/swatch editor present on Settings (per the placement clarification).
10. **Old-shape regression** — A context version predating this feature still loads on the Context
    page with no swatches and an empty "Brand assets" panel (RLS-scoped, unrelated to that
    version); saving still works; `generate-calendar`/`generate-wireframe`/`generate-image` prompts
    for a user who never adds brand assets are unchanged (spot-check: no "Brand colors (hex)" line
    appears when `brand_colors_hex` is empty).
11. **Hygiene** — `npm run lint`, `npm run build` clean.

## Acceptance-criteria-to-implementation mapping (for qa-verifier)

| Story / AC | Implemented by |
| --- | --- |
| 1: heuristic order, header/nav weighting, no extra page fetches | `brand.ts:rankLogoCandidates`, fed `pages[].html` from `crawl.ts` |
| 1: SSRF guard on every candidate + redirect hop, off-domain allowed | `brand.ts:discoverLogo` → `validateTarget` (reused from `crawl.ts`) on the candidate and every hop inside `fetchImage` |
| 1: per-image byte cap + additive time/byte budget, skip-not-fail | `PER_LOGO_BYTES`/`TOTAL_LOGO_BYTES`/`LOGO_BUDGET_MS` in `brand.ts`; fresh deadline computed after `crawlSite` returns in `index.ts` |
| 1: best-effort, never breaks the text draft | outer `try/catch` in `index.ts` around the whole brand-asset block |
| 1: preview-only, nothing persisted by the call | `logoCandidate.previewDataUrl` (data URL) only; no Storage/table write inside `extract-website` |
| 2: CSS custom properties + inline styles + logo dominant colors | `brand.ts:extractCssColorCandidates` + `sampleDominantColors` |
| 2: candidates fed to the model, not invented | `COLOR CANDIDATES DETECTED ON SITE` prompt line + `SYSTEM` clause tweak in `index.ts` |
| 2: raw hex values returned/stored separately | `colorCandidates` response field → `ContextContent.brand_colors_hex` |
| 2: best-effort, empty on failure | `sampleDominantColors` returns `[]` on any decode error or unsupported mime type; `extractCssColorCandidates` returns `[]` on no matches |
| 3: Logo section always shown, empty state normal | `OnboardingWizard.tsx` step 5, unconditional render |
| 3: candidate preview keep/discard, discard is local/instant | `LogoCandidateCard.tsx` |
| 3: swatches shown next to free-text field, both editable | `ColorSwatches.tsx` mounted beside `brand_colors` `Textarea` |
| 3: reload on return | `useKeepExtractedLogo`/`useBrandLogos` read/write real rows, independent of wizard-local state |
| 4: multiple labeled variants, one active at a time | `brand_logos.variant_label` (free text) + `is_active` + `useMarkBrandLogoActive`'s two-step toggle |
| 4: independent per-variant removal | `useDeleteBrandLogo` |
| 4: client-side validation before any network call | `validation.ts:validateLogoFile`, called first in `useUploadBrandLogo`/before file selection triggers a mutation |
| 4: persisted immediately, not deferred to Save & finish | `useUploadBrandLogo`/`useKeepExtractedLogo` write on click, not on `finish()` |
| 5: both Context and Settings pages, shared component | `BrandAssetsPanel.tsx` mounted from both (+ onboarding) |
| 5: swatches editable outside onboarding | `ColorSwatches.tsx` on `ContextPage.tsx` (see placement clarification for Settings) |
| 5: delete never rewrites `context_versions`; dangling pointer tolerated | `useDeleteBrandLogo` touches only `brand_logos`; no reader ever assumes `logo_asset_id` resolves |
| 6: old versions unaffected | `brand_colors_hex`/`logo_asset_id` optional everywhere; `contextToPrompt` appends conditionally |
| 6: never forced back through onboarding | no gate changes; `useCurrentContextVersionId` untouched |
| 6: `generate-image`/`generate-wireframe` prompts not specially modified | zero diffs to those two files; only inherited via shared `contextToPrompt` |
| 6: distill/`ai_learning` doesn't drop the two new fields | `update-context/index.ts` distill prompt named-key-list fix |

## Deviations

**1. `imagescript` dropped entirely — replaced with a hand-written PNG-only decoder.**

The plan's step 4 explicitly called for verifying the pinned `imagescript` import resolves
through `supabase functions serve` before building on it, and flagged this as a real risk. It
does not resolve: every published tag of `imagescript` (checked `1.4.0`, the latest, and `1.0.11`,
the oldest pre-JPEG-support tag) loads its zlib inflate via a statically-imported `.wasm` ES
module (`import * as wasm from './zlib.wasm'`). This project's Supabase edge-runtime
(`v1.70.0`, Deno-v2.1.4-compatible) cannot resolve such a module's own `"env"` WASM imports as a
graph node and fails to boot the function at all:

```
worker boot error: Relative import path "env" not prefixed with / or ./ or ../
```

Confirmed via `supabase functions serve` exactly as the plan's step 4 prescribed (see the
function's `docker logs supabase_edge_runtime_gtmhero` output during implementation). This is not
fixable by picking a different tag — the WASM zlib dependency predates JPEG support and is present
in every released version.

**Resolution:** `supabase/functions/extract-website/brand.ts` now contains a small,
dependency-free PNG decoder (`decodePng`, private to the module) built on
`DecompressionStream('deflate')` — a standard Web Streams API, not a WASM ES-module import, so it
carries none of the graph-resolution risk above. It handles the PNG spec's chunk parsing and
scanline unfiltering (Sub/Up/Average/Paeth) for the common case: non-interlaced, 8-bit-depth
grayscale / RGB / grayscale+alpha / RGBA. Interlaced, 16-bit, or palette (`colorType` 3) PNGs
return `null` from `decodePng` and degrade through the exact same best-effort path as a genuine
decode failure.

**Net effect on scope:** `sampleDominantColors`' `mimeType` gate narrowed from
`/^image\/(png|jpe?g)$/` to `/^image\/png$/` — **JPEG dominant-color sampling is not implemented**
in this iteration. JPEG now degrades to "not decodable" the same way WebP/ICO already did in the
original design (colorType-3/interlaced/16-bit PNGs join that same bucket). This only affects the
`sampleDominantColors` pixel-sampling path, not logo *discovery*: a JPEG logo can still be found,
fetched, and kept as a `logoCandidate` / `brand_logos` row exactly as before — it just contributes
no colors to `colorCandidates`. Given the feature is explicitly "best-effort, nice-to-have" (per
the plan's own framing) and CSS-custom-property/inline-style extraction remains fully intact as a
second, independent color source, this is judged an acceptable, narrowly-scoped reduction rather
than a reason to block or re-architect. Verified against real sites during implementation
(`stripe.com` → `.ico` favicon found, correctly skipped for color sampling since ICO was never
supported; `github.com` → PNG favicon decoded, dominant color `#222222` extracted; `webflow.com` →
off-domain-CDN-hosted PNG favicon decoded, 6 distinct blue shades extracted) — all via a temporary,
since-deleted debug Edge Function exercising `crawlSite`/`discoverLogo`/`sampleDominantColors`
directly, bypassing the BYOK `chatJSON` call this environment has no real OpenAI key for.

**2. One doc-bug fix inside `brand.ts` itself (not a design deviation, but worth recording):** the
first draft of `extractCssColorCandidates`'s JSDoc comment used a literal `--brand-*/--color-*`
in prose, whose `*/` sequence terminates a `/** */` block comment early and produced a *second*,
unrelated Deno parse error (`Expression expected`) on top of the `imagescript` one above. Fixed by
rewording to `--brand-… / --color-…`. Mentioned here only because it was caught via the same
`supabase functions serve` boot-error verification step and is easy to reintroduce if this comment
is ever edited again.
