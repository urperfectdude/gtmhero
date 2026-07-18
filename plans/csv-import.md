# Plan: csv-import

Requirements: `docs/requirements/csv-import.md` (all open questions resolved 2026-07-06 — upload
offered both in onboarding and on the Context page, 5 MB / ~20,000-row client cap, raw file in a
private Storage bucket + `csv_uploads` summary row, client-side parsing/aggregation with the
Edge Function only doing the OpenAI call on the bounded aggregate, five new optional
`ContextContent` fields with per-field accept/ignore, no `calendar_items` backfill).

## Approach

Add one new table (`csv_uploads`) + one new private Storage bucket (`csv-uploads`) + one new Edge
Function (`analyze-csv-import`), following the `onboarding-website-extraction` shape exactly: the
browser does all the heavy lifting (file read, encoding/delimiter sniffing, header aliasing, date
parsing, aggregation into bounded histograms/samples) and uploads only two small things to the
backend — the raw file (to Storage, for audit/re-analysis) and a JSON aggregate (to the Edge
Function, for the one OpenAI call). The function's only jobs are: verify the caller owns the
`csv_uploads` row, call `chatJSON` on the aggregate, cache the result back onto that row
(`analysis` jsonb — overwritten on re-analysis, it's a derivation cache not a learning artifact),
and return a draft mapped onto `ContextContent`. Approval reuses `update-context` completely
unchanged, exactly like onboarding extraction: the CSV review UI only ever mutates the *client-side
form state* that the Context page (or the onboarding wizard's existing review step) already owns,
then the page's existing "Save" action persists it as one `user_edit` version. A shared
`src/features/csv-import/` module (parser, query hooks, an uploader component, a per-field
accept/ignore review component) is used by both call sites so there is exactly one CSV parsing
implementation and one review UI.

Rationale: this keeps the append-only versioning and edit-learning loops untouched (CSV import is
just another way to populate the same `content` object before the same single save button), avoids
shipping a CSV parser into Deno (the function only ever sees JSON), and keeps the Edge Function
payload bounded regardless of file size — directly satisfying the "effectively same quality
regardless of file size" and "CPU/time limit" requirements. Discarded alternative: parsing/
aggregating the CSV server-side (upload raw file only, function does the CSV work) — rejected per
the resolved open question; it would require a CSV parsing library in Deno, make error messages
(encoding/malformed rows) a round trip instead of instant client-side feedback, and re-introduce
unbounded function payload/CPU cost for large files.

## Schema changes

New file `supabase/migrations/20260707000001_csv_uploads.sql` (never edit the applied
`20260706000001_init.sql`):

```sql
-- CSV import: raw file storage + a summary/analysis-cache row per upload.
-- Additive only; folds into Company Context through the existing
-- context_versions/update-context path once the user approves a draft.

create table public.csv_uploads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  filename text not null,
  storage_path text not null,
  row_count int not null default 0,
  skipped_row_count int not null default 0,
  -- Cache of the last AI-produced draft for this file. Nullable until
  -- analyzed; overwritten on re-analysis (idempotent derivation, not a
  -- learning artifact -- no history needed here, unlike context_versions).
  analysis jsonb,
  -- Set once the user approves a draft derived from this file, so "was this
  -- ever approved" is a simple null check and deleting the upload later never
  -- touches context_versions (no cascade).
  applied_version_id uuid references public.context_versions (id) on delete set null,
  uploaded_at timestamptz not null default now()
);

create index csv_uploads_user_idx on public.csv_uploads (user_id, uploaded_at desc);

alter table public.csv_uploads enable row level security;

create policy "own csv_uploads" on public.csv_uploads
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Private bucket for raw uploaded CSV files; paths are <user_id>/<upload_id>/<filename>.
insert into storage.buckets (id, name, public)
values ('csv-uploads', 'csv-uploads', false)
on conflict (id) do nothing;

create policy "own csv-uploads read" on storage.objects
  for select using (
    bucket_id = 'csv-uploads' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own csv-uploads write" on storage.objects
  for insert with check (
    bucket_id = 'csv-uploads' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own csv-uploads delete" on storage.objects
  for delete using (
    bucket_id = 'csv-uploads' and (storage.foldername(name))[1] = auth.uid()::text
  );
```

Note: unlike `post-media` (written only by service-role Edge Functions), the **client** uploads
directly to `csv-uploads` with the anon key — RLS is the only guard, hence explicit
insert/select/delete policies scoped by the `<user_id>/...` path prefix (no update policy needed;
uploads are immutable, re-analysis reuses the same object via re-download, not overwrite).

**`ContextContent` shape** (`src/lib/types.ts` and `supabase/functions/_shared/context.ts`, kept
identical) grows five more optional fields, same additive pattern as onboarding's eight:

```ts
export interface ContextContent {
  // ...existing six + onboarding's eight...
  // csv-import — optional so pre-existing versions stay valid
  posting_frequency?: string      // e.g. "3x/week, mostly Tue/Thu/Sat mornings"
  historical_style_notes?: string // writing-style/voice observations from real captions
  historical_topics?: string      // topic clusters / campaign patterns observed
  historical_ctas?: string        // common CTAs observed
  seasonality_notes?: string      // timing/seasonal patterns
}
```

`EMPTY_CONTEXT` gains all five as `''`. `contextToPrompt` in `_shared/context.ts` appends them to
the same `extras` array (only when non-empty), so:
- old-shape contexts and users who never import a CSV produce byte-identical prompts to today,
- `generate-calendar` / `generate-wireframe` / `generate-image` / `update-context` pick up the new
  fields automatically with zero changes to those four functions (same mechanism onboarding used).

No changes to `context_versions.source` (`user_edit` stays the only source CSV approval uses, same
reasoning onboarding used — no migration to that check constraint) and no changes to any other
existing table's RLS.

## Dependencies

`papaparse` (+ `@types/papaparse`) is not currently a dependency (`package.json` has no CSV
library) — add both to `package.json` (`npm install papaparse @types/papaparse`). Used purely
client-side for delimiter-tolerant row splitting; header aliasing, date parsing, and aggregation
are hand-written since they're business-logic, not generic parsing.

## Edge Functions

### New: `supabase/functions/analyze-csv-import/`

Follows the `_shared` pattern exactly: CORS preflight, `adminClient()` + `requireUser`, ownership
check on `csv_uploads.user_id` before acting, `jsonResponse`/`errorResponse`. Unlike
`extract-website` (fully stateless) this one both reads and writes one user-owned row, so the
ownership check is a real query, not just the JWT check.

**Request:** `{ upload_id: string; aggregate: CsvAggregate }` (aggregate shape below, built
entirely client-side — the function never receives raw rows).

**Response:** `{ draft: { new_fields: Pick<ContextContent, 'posting_frequency' | 'historical_style_notes' | 'historical_topics' | 'historical_ctas' | 'seasonality_notes'>; suggested_updates: { tone?: string; content_pillars?: string; key_messaging?: string } }, row_count: number, skipped_row_count: number }`

**`analyze-csv-import/index.ts`:**
1. `requireUser`, parse body, `400` if `upload_id`/`aggregate` missing.
2. Fetch `csv_uploads` row by id, `404` if missing or `user_id !== user.id` (ownership check,
   mirrors the `calendar_items` join-based checks elsewhere but as a direct row-owner check like
   `business_contexts`).
3. Fetch current context via `getCurrentContext` (existing helper) so the prompt can show the
   model the existing `tone` / `content_pillars` / `key_messaging` values and ask it to *propose*
   edits rather than invent from nothing.
4. One `chatJSON` call — system prompt:
   > You analyze pre-aggregated statistics about a brand's past social media posts (never raw
   > post text beyond a few short representative examples) and draft additions to their business
   > context. Return JSON: `{"posting_frequency": "...", "historical_style_notes": "...",
   > "historical_topics": "...", "historical_ctas": "...", "seasonality_notes": "...",
   > "suggested_tone": "...", "suggested_content_pillars": "...", "suggested_key_messaging": "..."}`.
   > posting_frequency: a short phrase covering cadence and, if the data supports it, preferred
   > days/times. historical_style_notes: 2-4 sentences on voice/style observed in the sampled
   > captions. historical_topics: comma-separated recurring topic clusters/campaigns.
   > historical_ctas: comma-separated common calls to action observed. seasonality_notes: any
   > timing/holiday/monthly patterns, or "" if the date range is too short/absent. The
   > `suggested_*` fields are edits to the CURRENT context's tone/content_pillars/key_messaging —
   > return "" for any of them where the current value is already accurate and needs no change; do
   > not invent facts not supported by the aggregate; if a `performance` field is present in the
   > aggregate, factor correlated topics/formats into historical_topics or seasonality_notes as
   > relevant, otherwise ignore performance entirely.
   >
   > user message: `Current context:\n${contextToPrompt(current.content)}\n\nCSV AGGREGATE (from ${aggregate.row_count} usable rows of ${aggregate.total_rows} total, ${aggregate.skipped_row_count} skipped):\n${JSON.stringify(aggregate, null, 0)}`
5. Map the model's `suggested_*` keys onto `suggested_updates` (omit empty ones), map the five
   direct keys onto `new_fields` (default `''` for any missing/non-string key).
6. `admin.update({ analysis: { new_fields, suggested_updates }, row_count: aggregate.row_count, skipped_row_count: aggregate.skipped_row_count }).eq('id', upload_id)`.
7. Return `{ draft: { new_fields, suggested_updates }, row_count, skipped_row_count }`.

Errors: `400` missing fields, `404` upload not found/not owned, `401` unauthorized, `500` other
(OpenAI failure etc. — the `csv_uploads` row is left with `analysis: null`, so the UI can offer
"try again" without re-uploading).

### Changed: `supabase/functions/update-context/index.ts`

**No behavioral change**, same as onboarding's addition. Only the imported `ContextContent` type
widens via `_shared/context.ts`. Optionally extend the `distill` prompt's echoed JSON key list to
name the five new fields too (one-line tweak, same as the onboarding deviation already made) so
"Learn from my edits" doesn't accidentally drop them when both features are in play.

### Unchanged: `extract-website`, `generate-calendar`, `generate-wireframe`, `generate-image`

Pick up the new fields for free via `contextToPrompt`.

## Client-side CSV module (the "heavy lifting")

### `src/features/csv-import/csvParser.ts` (new, pure functions — no React/Supabase imports, so it
can be exercised from a scratch script during verification)

- `MAX_FILE_BYTES = 5 * 1024 * 1024`, `MAX_ROWS = 20_000`.
- `readFileText(file: File): Promise<{ text: string; encodingNote?: string }>` — reads the file as
  `ArrayBuffer`; strips a UTF-8 BOM if present; decodes with
  `new TextDecoder('utf-8', { fatal: true }).decode(...)`; on `TypeError` (invalid UTF-8), retries
  with `new TextDecoder('windows-1252').decode(...)` and sets `encodingNote` ("This file wasn't
  UTF-8 — we decoded it as Windows-1252, common for Excel exports. Check special characters
  below."); if that also throws or the result is empty, throws `CsvImportError('encoding', ...)`
  surfaced verbatim by the UI as "couldn't read this file's encoding."
- `sniffAndParse(text: string): Papa.ParseResult<Record<string, string>>` — `Papa.parse(text, {
  header: true, skipEmptyLines: true, delimitersToGuess: [',', ';', '\t'] })` (Papa's delimiter
  auto-detection covers the comma/semicolon/tab-sniffing requirement).
- `ALIASES: Record<CanonicalColumn, string[]>` — normalized (lowercase, strip non-alnum) alias
  lists per the requirements doc: `date` → `[date, postedon, publishdate, posteddate, datetime]`,
  `platform` → `[platform, channel]`, `title` → `[contenttitle, title, postname, headline]`,
  `caption` → `[caption, copy, posttext, content, description]`, `cta` → `[cta, calltoaction]`,
  `topic` → `[topic, theme, category]`, `hashtags` → `[hashtags, tags]`, `performance` →
  `[performance, engagement, likes, views, clicks]`.
- `mapHeaders(fields: string[]): Partial<Record<CanonicalColumn, string>>` — normalizes each
  header, matches against `ALIASES`, first match wins per canonical column; unmatched headers are
  simply absent from the map (extra columns ignored for analysis, per story 2 — the raw file is
  still in Storage so nothing is lost).
- `parseDate(raw: string): Date | null` — tries, in order: native `Date` parse for ISO
  (`yyyy-MM-dd[THH:mm]`), then `date-fns/parse` against a fixed list of common formats
  (`M/d/yy`, `M/d/yyyy`, `d/M/yyyy`, `MMMM d, yyyy`, `MMM d, yyyy`, `yyyy/MM/dd`), returning the
  first that produces a valid `Date` with a plausible year (2000–2100); otherwise `null`.
- `normalizeRows(result, headerMap): { rows: NormalizedRow[]; skippedCount: number; totalCount: number }`
  where `NormalizedRow = { date: Date | null, rawDate: string, platform, title, caption, cta, topic, hashtags: string[], performance: number | null }`.
  A row is **skipped** (counted, excluded entirely) only if *every* recognized column is
  empty/absent for it; a row with an unparseable date is **kept** (date: null) and still
  contributes to non-date analysis, per story 2's distinction. `hashtags` splits on
  whitespace/comma and strips a leading `#`.
- `buildAggregate(rows, totalCount, skippedCount): CsvAggregate` — the bounded structured summary
  sent to the Edge Function:
  ```ts
  interface CsvAggregate {
    total_rows: number
    row_count: number        // usable rows (rows.length)
    skipped_row_count: number
    date_range: { earliest: string; latest: string } | null
    weekday_histogram: Record<string, number>          // 'Mon'..'Sun', only over rows with a date
    posts_per_week_estimate: number | null              // rows-with-date / distinct ISO weeks spanned
    platform_counts: Record<string, number>
    topic_counts: Record<string, number>                 // top 20 by frequency
    hashtag_counts: Record<string, number>                // top 30 by frequency
    cta_samples: string[]                                 // up to 20 distinct, most frequent first
    caption_samples: string[]                              // up to 25, stratified: spread evenly
                                                            // across the date range (or randomly if
                                                            // no usable dates) rather than just the
                                                            // first N, truncated to ~300 chars each
    month_histogram: Record<string, number>               // 'Jan'..'Dec', only over rows with a date
    performance_present: boolean
    top_topics_by_performance: { topic: string; avg_performance: number }[] | null // only if performance_present
  }
  ```
  All maps are capped (top-N) and all sample arrays are capped and length-truncated so the
  aggregate stays small (a few KB) regardless of whether the file has 50 or 20,000 rows — this is
  what keeps OpenAI quality "effectively the same regardless of file size" while bounding the
  function payload.
- `CsvImportError` — `{ kind: 'size' | 'encoding' | 'no-columns' | 'too-many-rows'; message: string }`,
  thrown by the orchestrating function below and caught by the UI for the specific friendly
  messages story 1/2 require (never a generic failure).
- `parseAndAggregate(file: File): Promise<{ aggregate: CsvAggregate; encodingNote?: string }>` —
  orchestrates all of the above: size cap check first (`size` error, "Files over 5 MB aren't
  supported yet — try exporting a smaller date range."), then `readFileText`, `sniffAndParse`,
  `mapHeaders` (if zero canonical columns matched at all → `no-columns` error: "We couldn't find
  recognizable content-calendar columns in this file. Expected at least one of: date, platform,
  title, caption, CTA, topic, or hashtags."), `normalizeRows`, row-count cap check on
  `totalCount` (`too-many-rows`, "This file has more than 20,000 rows — trim it to a smaller date
  range and try again."), then a final check: if `rows.length === 0` after skipping → `no-columns`
  error (same "couldn't find recognizable columns" message — story 2's "zero usable rows" case),
  then `buildAggregate`.

### `src/features/csv-import/queries.ts` (new)

```ts
export interface CsvUpload { id: string; user_id: string; filename: string; storage_path: string;
  row_count: number; skipped_row_count: number;
  analysis: { new_fields: ...; suggested_updates: ... } | null;
  applied_version_id: string | null; uploaded_at: string }

export interface CsvDraft { new_fields: Pick<ContextContent, 'posting_frequency' | 'historical_style_notes' | 'historical_topics' | 'historical_ctas' | 'seasonality_notes'>;
  suggested_updates: Partial<Pick<ContextContent, 'tone' | 'content_pillars' | 'key_messaging'>> }
```

- `useCsvUploads()` — `queryKey: ['csv-uploads', userId]`, selects `*` from `csv_uploads` ordered
  `uploaded_at desc` (RLS-scoped). Used by the Context-page list only.
- `useCreateAndAnalyzeCsvUpload()` — one mutation taking `File`, doing the full pipeline described
  under "Frontend changes" below (parse → upload to Storage → insert row → invoke function),
  reporting progress via an optional `onProgress(stage: 'parsing' | 'uploading' | 'analyzing')`
  callback param (mirrors the onboarding wizard's progress messaging, not a query-level concern).
  Returns `{ upload: CsvUpload; draft: CsvDraft }`. Invalidates `['csv-uploads']` on success.
- `useReanalyzeCsvUpload()` — takes an existing `CsvUpload`, downloads the blob
  (`supabase.storage.from('csv-uploads').download(storage_path)`), re-runs `parseAndAggregate`
  (accepting a `Blob`→`File`-shaped input; `parseAndAggregate` is typed to accept `Blob | File`),
  calls `analyze-csv-import` again with the same `upload_id`. Same return/invalidation shape.
- `useDeleteCsvUpload()` — `supabase.storage.from('csv-uploads').remove([storage_path])` then
  `supabase.from('csv_uploads').delete().eq('id', id)` (RLS-scoped; no Edge Function needed, same
  as every other pure-CRUD, no-service-role-key-required delete in this app). Invalidates
  `['csv-uploads']`.
- `useMarkCsvUploadApplied()` — tiny mutation: `supabase.from('csv_uploads').update({ applied_version_id: versionId }).eq('id', uploadId)`, called by the host page right after an
  `update-context` save succeeds if that save incorporated a CSV draft (glue kept in the page, not
  hidden in `update-context`, since the function has no reason to know about `csv_uploads`).

## Frontend changes

### `src/features/csv-import/CsvUploader.tsx` (new)

One component used by both call sites; owns only the upload/analyze pipeline and its progress
state, never the `ContextContent` form itself:

- Props: `{ existingUpload?: CsvUpload; onAnalyzed: (upload: CsvUpload, draft: CsvDraft) => void }`.
  No `existingUpload` → fresh-upload mode (file picker). With it → re-analyze mode (single button,
  no file picker, uses `useReanalyzeCsvUpload`).
- File picker: `<input type="file" accept=".csv,text/csv">`; on change, immediately run
  `parseAndAggregate` client-side (this is where size/encoding/no-columns/too-many-rows errors
  surface **before** any network call, per story 1's "friendly error above that").
- Progress states, mirroring the `extract-website` step's messaging pattern (spinner + "this can
  take a moment for large files" + Cancel): `parsing` (near-instant, but still a state) →
  `uploading` → `analyzing`. A `runId` ref (same technique as `OnboardingWizard.startAnalyze`)
  lets Cancel discard a late-resolving mutation.
  Cancelling never blocks the rest of the page (story 1's "failed upload never blocks onboarding
  or Context page").
- On success: shows a compact summary ("`412` rows analyzed, `8` skipped — see below") and calls
  `onAnalyzed`.
- On failure: friendly inline error (client-parse errors show `err.message` directly since
  `csvParser` messages are already user-facing; network/function errors show
  "Something went wrong analyzing this file — you can try again without re-uploading." plus a
  Retry that re-invokes analysis on the same already-uploaded row when the failure happened after
  upload, per story 4's "re-run analysis on the same uploaded file").

### `src/features/csv-import/CsvSuggestionReview.tsx` (new)

Per-field accept/ignore review, given a `draft: CsvDraft`, the current form's relevant values
(`tone`, `content_pillars`, `key_messaging`), and a callback:

- Props: `{ draft: CsvDraft; current: Pick<ContextContent, 'tone' | 'content_pillars' | 'key_messaging'>; onApply: (accepted: Partial<ContextContent>, summaryNote: string) => void }`.
- Renders the five new fields first, each with a checkbox (default **checked** — purely additive,
  never overwrites an existing field) + an editable `Textarea` showing the draft value (editable
  before applying, since "user can edit whatever the AI drafted" per story 4).
- Then, only for `suggested_updates` keys the model actually returned non-empty, a "Suggested
  changes to your existing context" section: for each, a two-column current-vs-suggested diff
  view, checkbox default **unchecked** (existing fields are never auto-applied, consistent with
  "never overwrite user edits automatically"), editable `Textarea` for the suggested value.
- "Apply accepted fields" button: builds `accepted` from checked items only (unchecked new fields
  are simply omitted, not written as empty strings — they stay whatever the form already had),
  builds `summaryNote` = `` `Updated context from imported CSV: ${filename} (${row_count} rows analyzed)` `` and calls `onApply`. This never itself calls `update-context` — the host page's existing
  save button does that, keeping "single explicit approval action" literally true (one Save
  button, whether or not CSV fields are part of the payload).

### `src/features/csv-import/CsvUploadsList.tsx` (new, Context-page only)

Story 5's management list: `useCsvUploads()` rendered as rows (filename, `uploaded_at`, `row_count`
analyzed, a `Badge` "Approved"/"Not yet approved" from `applied_version_id != null`), each with
"Review" (loads the cached `upload.analysis` straight into `CsvSuggestionReview` — no
re-parse/re-call needed to just look at it again), "Re-analyze" (renders `CsvUploader` in
re-analyze mode inline), and "Delete" (`useDeleteCsvUpload`, `window.confirm` guard matching the
existing app's confirm-before-destructive-action convention, e.g. none exists yet but this matches
`window.confirm` already used in `OnboardingWizard`'s re-analyze-overwrite guard).

### `src/pages/ContextPage.tsx` (changed)

- Extend `FIELDS` with the five new entries (Posting frequency, Historical style notes, Historical
  topics, Historical CTAs, Seasonality notes) appended after `content_pillars`/before `competitors`
  (grouped with the other "learned" fields), each with a hint noting it's usually filled by CSV
  import.
- New section "Import past content (CSV)": an "Upload CSV" button that opens a `Dialog` (existing
  primitive) containing `CsvUploader` (fresh-upload mode). On `onAnalyzed`, close the upload dialog
  and open a second `Dialog` containing `CsvSuggestionReview` (`current` = the live `form`'s
  tone/content_pillars/key_messaging). Its `onApply(accepted, summaryNote)`:
  `setForm(f => ({ ...f, ...accepted }))`, `setNote(summaryNote)`, stash
  `pendingCsvUploadId = upload.id` in local state, close the dialog — the user reviews the merged
  form (now visibly containing the CSV fields, same as any other field) and clicks the page's
  existing "Save new version" button themselves.
- The existing `save` mutation's `onSuccess`: if `pendingCsvUploadId` is set, call
  `useMarkCsvUploadApplied().mutate({ uploadId: pendingCsvUploadId, versionId: data.version.id })`
  and clear it.
- Render `CsvUploadsList` below the version-history aside (or as a third column on wide screens) —
  it works standalone via `useCsvUploads()`/`useDeleteCsvUpload()` regardless of the dialog flow
  above, so "Review" on a past (non-just-uploaded) row follows the identical apply-into-form path.

### `src/features/onboarding/OnboardingWizard.tsx` (changed)

Insert a new optional step between the existing "Analyze" (website) step and "Review & approve",
so the flow becomes 4 steps: **Basics → Website (optional) → Import CSV (optional) → Review**.
- `type Step = 1 | 2 | 3 | 4`; `StepIndicator` labels become
  `['Basics', 'Website', 'Import CSV', 'Review & approve']`.
- New step 3 body: short explainer ("Have a spreadsheet of what you've already posted? Upload it
  and we'll learn your cadence and voice from it.") + `CsvUploader` (fresh-upload mode) + "Skip —
  I don't have one" button, both advancing to step 4. `onAnalyzed` merges `draft.new_fields` (all
  accepted by default, consistent with `CsvSuggestionReview`'s default-checked additive fields) and
  any non-empty `draft.suggested_updates` **only when the corresponding form field is still empty**
  (onboarding has no pre-existing context to protect, so a suggested `tone`/`content_pillars`
  makes sense to accept only if the user/website draft didn't already fill it — avoids clobbering
  the just-crawled website draft) directly into `form`, stashes
  `csvUpload = { id, filename, rowCount }` in local state, then `setStep(4)`. No separate
  accept/ignore UI in the onboarding path — the step-4 review form (already fully editable) *is*
  the review, matching the existing "Review & approve" step's role for the website draft; this
  keeps onboarding's single-review-screen shape onboarding already established rather than
  stacking two review UIs before the user ever reaches step 4.
- Step 4 (Review & approve): `REVIEW_FIELDS` gains the five new entries (same order/placement as
  ContextPage's `FIELDS`), all optional.
- `finish()`'s `note` construction extends to mention the CSV when present:
  `[url && `from ${hostname}`, csvUpload && `and ${csvUpload.rowCount} rows imported from ${csvUpload.filename}`].filter(Boolean).join(' ')`
  folded into the existing "Initial context created during onboarding ..." sentence.
- On `save` success, if `csvUpload` is set, call `useMarkCsvUploadApplied` with the returned
  `version.id` (same glue as ContextPage), before `onDone()`.
- Step 3 is entirely skippable and never blocks Basics/Website/Review (story 1's "a failed upload
  never blocks the rest of onboarding").

### `src/lib/types.ts` (changed)

Widen `ContextContent` + `EMPTY_CONTEXT` with the five new keys (above).

### Not touched

`src/features/calendar/**`, `generate-calendar`/`generate-wireframe`/`generate-image`,
`item_edits`/distill flow (only the prompt's echoed key list gets the one-line addition noted
above), social icons, video "coming soon", `AppLayout` gating logic.

## File-by-file change list

| File | Change |
| --- | --- |
| `supabase/migrations/20260707000001_csv_uploads.sql` | **new** — `csv_uploads` table, RLS, `csv-uploads` bucket + storage policies |
| `supabase/functions/_shared/context.ts` | widen `ContextContent`; `contextToPrompt` appends the 5 new fields when non-empty |
| `supabase/functions/analyze-csv-import/index.ts` | **new** — auth, ownership check, `chatJSON` over the aggregate, cache to `csv_uploads.analysis`, respond |
| `supabase/functions/update-context/index.ts` | prompt-only tweak: distill JSON key list also names the 5 new fields |
| `package.json` | add `papaparse`, `@types/papaparse` |
| `src/lib/types.ts` | widen `ContextContent`, extend `EMPTY_CONTEXT` |
| `src/features/csv-import/csvParser.ts` | **new** — encoding/delimiter detection, header aliasing, date parsing, row normalization, aggregation, `CsvImportError` |
| `src/features/csv-import/queries.ts` | **new** — `useCsvUploads`, `useCreateAndAnalyzeCsvUpload`, `useReanalyzeCsvUpload`, `useDeleteCsvUpload`, `useMarkCsvUploadApplied` |
| `src/features/csv-import/CsvUploader.tsx` | **new** — shared upload/re-analyze + progress/cancel UI |
| `src/features/csv-import/CsvSuggestionReview.tsx` | **new** — per-field accept/ignore review UI |
| `src/features/csv-import/CsvUploadsList.tsx` | **new** — Context-page management list (view/review/re-analyze/delete) |
| `src/pages/ContextPage.tsx` | add 5 `FIELDS` entries; "Import CSV" dialog flow; render `CsvUploadsList`; mark-applied glue |
| `src/features/onboarding/OnboardingWizard.tsx` | insert optional CSV step (3 of 4); extend `REVIEW_FIELDS`; extend `finish()` note; mark-applied glue |

No changes to `src/App.tsx`, `src/components/AppLayout.tsx`, or any `src/components/ui/*`
primitive (`Dialog`, `Button`, `FieldGroup`/`Input`/`Textarea`, `Badge` are reused as-is). No CI
changes (`deploy-supabase.yml` already deploys all functions on `supabase/**` changes and applies
new migrations on `db push`).

## Step-by-step implementation order

Each step leaves the app buildable (`npm run build`) and independently verifiable.

1. **Migration** — write and apply `20260707000001_csv_uploads.sql`. Verify: `supabase db reset`
   succeeds; `select * from csv_uploads;` and a manual `insert`/`select` under a test JWT (RLS)
   from the SQL editor or via `psql` with `set role authenticated; set request.jwt.claims...`.
2. **Types + prompt plumbing** — widen `ContextContent`/`EMPTY_CONTEXT`, extend `contextToPrompt`,
   distill-prompt key-list tweak. Verify: `npm run build`; existing context save/load unaffected.
3. **`csvParser.ts`** — pure module, no Supabase/React dependency. Verify in isolation with a
   throwaway Vite/node script or `tsx` against the fixture CSVs below (see Verification) before
   wiring any UI or network calls.
4. **`analyze-csv-import` function** — verify with `curl` against `supabase functions serve` using
   a hand-built aggregate JSON (see Verification) before any UI depends on it.
5. **`queries.ts`** — upload/insert/analyze/reanalyze/delete/mark-applied hooks. Verify by driving
   them from the browser console or a temporary debug button before building the real UI.
6. **`CsvUploader.tsx` + `CsvSuggestionReview.tsx`** — build and manually exercise standalone
   (e.g. temporarily mounted on `ContextPage` without the dialog wrapper) against the fixture CSVs.
7. **`CsvUploadsList.tsx` + `ContextPage.tsx` wiring** — dialogs, apply-into-form,
   mark-applied-on-save glue, list rendering.
8. **`OnboardingWizard.tsx`** — new step 3, `REVIEW_FIELDS` extension, `finish()` note, mark-applied
   glue, `StepIndicator` update.
9. **Full pass** — `npm run lint`, `npm run build`, end-to-end verification below.

## Verification

Setup: `colima start && supabase start`, `supabase db reset` (applies both migrations),
`supabase functions serve --env-file supabase/.env.local`, `npm run dev`.

### Fixture CSVs (create under `/private/tmp/claude-.../scratchpad` or any scratch dir, not committed)

- `clean.csv` — ~30 rows, headers `Date,Platform,Content Title,Caption,CTA,Topic,Hashtags,Performance`
  with mixed but individually-consistent date formats across rows (`2024-03-04`, `3/5/2024`,
  `March 6, 2024`) to exercise multi-format date parsing.
- `messy-headers.csv` — same data, headers renamed to synonyms (`posted_on`, `channel`,
  `post name`, `copy`, `call to action`, `theme`, `tags`) to exercise alias matching, plus 2 extra
  unrecognized columns (e.g. `Internal Notes`) to confirm they're ignored, not fatal.
  aliasing.
- `malformed-dates.csv` — 10 rows where the date column has unparseable garbage in ~half the rows
  (e.g. `n/a`, `TBD`, empty) — confirms those rows are kept (not skipped) and excluded only from
  date-dependent aggregates, with a visible skipped/unparsed count in the UI.
  aliasing.
- `no-recognizable-columns.csv` — headers like `Foo,Bar,Baz` with no alias match at all — must
  surface the "couldn't find recognizable content-calendar columns" error, not a silent
  empty-analysis success.
- `semicolon.csv` and `tab.csv` — same data as `clean.csv`, `;`-delimited and tab-delimited, to
  exercise delimiter sniffing.
- `bom-utf8.csv` — `clean.csv` re-saved with a UTF-8 BOM — must parse cleanly (BOM stripped).
- `windows-1252.csv` — a copy with a non-ASCII byte (e.g. a curly quote in a caption) encoded as
  Windows-1252 — must decode via the fallback path with a visible (non-blocking) encoding note.
- `too-big.csv` — any file > 5 MB (e.g. `yes | head -c 6000000 > too-big.csv` prefixed with a valid
  header row) — must be rejected client-side before any network call, with the size-cap message.
- `too-many-rows.csv` — a valid small-row-width CSV with > 20,000 rows (generate with a short
  script) — must be rejected with the row-cap message.

### `csvParser.ts` in isolation (step 3)

Run each fixture through `parseAndAggregate` from a scratch `tsx` script (or a temporary debug
route) and confirm: correct `row_count`/`skipped_row_count` per fixture, correct error `kind` for
the four error fixtures, non-empty `weekday_histogram`/`month_histogram` only when dates parsed,
`caption_samples`/`hashtag_counts`/`cta_samples` populated and capped regardless of input size.

### `analyze-csv-import` in isolation (step 4)

```sh
JWT=$(curl -s http://127.0.0.1:54321/auth/v1/token?grant_type=password \
  -H "apikey: $ANON_KEY" -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"..."}' | jq -r .access_token)

# 1. Insert a csv_uploads row directly (simulating the client's pre-analysis insert):
UPLOAD_ID=$(curl -s "$SUPABASE_URL/rest/v1/csv_uploads" -H "apikey: $ANON_KEY" \
  -H "Authorization: Bearer $JWT" -H "Content-Type: application/json" -H "Prefer: return=representation" \
  -d '{"filename":"clean.csv","storage_path":"x/y/clean.csv","row_count":30,"skipped_row_count":0}' \
  | jq -r '.[0].id')

# 2. Call the function with a hand-built aggregate:
curl -s http://127.0.0.1:54321/functions/v1/analyze-csv-import \
  -H "Authorization: Bearer $JWT" -H "Content-Type: application/json" \
  -d "{\"upload_id\":\"$UPLOAD_ID\",\"aggregate\":{...}}" | jq .
```
- Valid aggregate + real key → `draft.new_fields` all populated, `draft.suggested_updates` only
  contains keys the model actually proposed. `select analysis from csv_uploads where id = '$UPLOAD_ID';`
  shows the cached draft.
- `upload_id` belonging to another user (or nonexistent) → `404`.
- No `Authorization` header → `401`.
- Missing `aggregate` → `400`.

### End-to-end flows (browser)

1. **Context page — happy path** — existing user with a saved context → Import CSV → upload
   `clean.csv` → progress states visible → review dialog shows all 5 new fields checked +
   populated, no suggested-updates section (or one, depending on model output) → apply → form now
   shows the new fields → click "Save new version" → new `context_versions` row, `change_summary`
   mentions the CSV filename + row count; `csv_uploads.applied_version_id` now set (confirm via
   SQL or the list's "Approved" badge); generation prompt (spot-check via `generate-calendar`)
   includes the new lines.
2. **Malformed-file errors** — try `no-recognizable-columns.csv`, `too-big.csv`,
   `too-many-rows.csv` one at a time from the Context page uploader: each shows its specific
   friendly message immediately, no network call for the first two (size/row-count checked
   client-side), the page is otherwise unaffected (still usable, no crash).
3. **Malformed dates** — upload `malformed-dates.csv`, confirm the reported skipped/unparsed count
   in the progress/summary UI matches the fixture's known garbage-date row count, and
   `seasonality_notes`/frequency fields are still populated from the remaining rows (not empty).
4. **Encoding** — upload `bom-utf8.csv` (clean, no visible note) and `windows-1252.csv` (visible
   but non-blocking encoding note, special character renders correctly in the caption sample if
   surfaced in review).
5. **Delimiter sniffing** — upload `semicolon.csv` and `tab.csv`, confirm identical results to
   `clean.csv`.
6. **Re-analyze without re-upload** — on a past upload row in `CsvUploadsList`, click "Re-analyze"
   → confirm no file picker appears, a fresh `analyze-csv-import` call happens (new `analysis`
   cache), `row_count`/`skipped_row_count` unchanged (same file).
7. **Decline / discard** — upload + review a CSV, then navigate away (or don't click Save) →
   `context_versions` unchanged, but the `csv_uploads` row still exists and is re-reviewable later
   (click "Review" on it in the list — loads the cached analysis without re-parsing).
8. **Delete** — delete a past upload → row and Storage object both gone (confirm via
   `select` and the Storage browser in Supabase Studio); any `context_versions` row it previously
   produced is untouched (still visible in version history).
9. **Onboarding path** — fresh signup → Basics → skip or complete Website step → new "Import CSV"
   step: upload `clean.csv` → auto-merges into the review step's form (fields visibly filled,
   editable) → Save & finish → v1's `change_summary` mentions both the website hostname (if used)
   and the CSV row count; `csv_uploads.applied_version_id` set to v1's id. Also verify the
   "Skip — I don't have one" path leaves the review step exactly as onboarding-website-extraction
   already verified it (no regression).
10. **Old-shape regression** — a context version predating this feature still loads on the Context
    page with the five new fields blank; saving still works; `generate-calendar` prompt is
    unchanged for a user who never imports a CSV (spot-check prompt text has no new lines when all
    five fields are empty).
11. **Hygiene** — `npm run lint`, `npm run build` clean.

## Addendum (2026-07-06, from `openai-byok`)

The `openai-byok` feature removed the shared project-wide `OPENAI_API_KEY` secret entirely — every
AI-calling Edge Function now resolves the *calling user's own* OpenAI key via
`resolveOpenAIKey(admin, user.id)` (`supabase/functions/_shared/keys.ts`) and passes it as the
leading argument to `chatJSON`/`generateImage` (`supabase/functions/_shared/openai.ts`), mapping a
missing key through `aiErrorResponse` (`supabase/functions/_shared/errors.ts`) to a `422
no_openai_key` response the frontend renders as a shared `<OpenAIKeyGateBanner/>`.

When `analyze-csv-import` (step 4 above, "One `chatJSON` call") is implemented, it **must** follow
this exact pattern — not read `OPENAI_API_KEY`, which no longer exists:

```ts
import { resolveOpenAIKey } from '../_shared/keys.ts'
import { aiErrorResponse } from '../_shared/errors.ts'
// ... after requireUser + the ownership check, before the chatJSON call:
const apiKey = await resolveOpenAIKey(admin, user.id)
// ...
const result = await chatJSON<...>(apiKey, SYSTEM, prompt)
// ... in the catch block:
return aiErrorResponse(err)
```

This makes `analyze-csv-import` the sixth AI-calling function gated by "no key on file" exactly
like the other five (`generate-calendar`, `generate-wireframe`, `generate-image`,
`update-context`, `extract-website`) — no separate design needed, just apply the established
pattern when this plan is picked up for implementation.

## Deviations

Implementation followed the plan closely. Notable deviations/adaptations:

1. **`analyze-csv-import` BYOK wiring** — followed the addendum exactly: ownership check first,
   then `resolveOpenAIKey(admin, user.id)`, `chatJSON(apiKey, SYSTEM, prompt)`, and the whole
   handler wrapped so any failure (including `NoOpenAIKeyError`) maps through `aiErrorResponse`.
   Verified against the local stack: `422 no_openai_key` for a user with no key on file, `400` for
   missing `upload_id`/`aggregate`, `401` for no auth header, `404` for a nonexistent or
   cross-user `upload_id`. No deviation from the addendum.

2. **Onboarding step numbering** — the plan's onboarding section (written before `openai-byok`)
   describes a 4-step flow (Basics → Website → Import CSV → Review) that omits the mandatory
   "OpenAI key" step the BYOK feature since inserted as step 2. The actual current wizard has 5
   steps: Basics(1) → OpenAI key(2) → Website(3) → **Import CSV(4, new)** → Review(5). Implemented
   the CSV step as step 4 (between the existing Website-analyze step 3 and Review, now step 5)
   rather than renumbering to match the plan's stale 4-step description, since that's the only
   placement consistent with both this plan's intent ("insert between Analyze and Review") and the
   already-shipped key-gate step. `Step` type widened to `1 | 2 | 3 | 4 | 5`; `StepIndicator` labels
   became `['Basics', 'OpenAI key', 'Website', 'Import CSV', 'Review & approve']`.

3. **`useCreateAndAnalyzeCsvUpload` return shape** — added an optional `encodingNote?: string` to
   the resolved value (plan's `queries.ts` sketch only lists `{ upload, draft }`). This is additive
   and needed so `CsvUploader` can surface the Windows-1252 fallback note without a second read of
   Storage; `CsvUploadsList`/`CsvSuggestionReview` ignore it.

4. **`CsvUploader` progress-stage plumbing** — split into two stage-type unions
   (`UploadProgressStage = 'parsing' | 'uploading' | 'analyzing'` for fresh uploads,
   `ReanalyzeProgressStage = 'downloading' | 'analyzing'` for re-analysis) rather than one shared
   union, since re-analysis downloads instead of uploads. Cosmetic; both surface through the same
   `STAGE_LABEL` map in the component.

5. **Layout** — `CsvUploadsList` and the "Import past content (CSV)" action render in a new wrapper
   `<div className="space-y-6">` alongside the existing version-history `<aside>` in the page's
   second grid column, per the plan's "render below the version-history aside" option (rather than
   a third column), to keep the existing two-column grid (`lg:grid-cols-[1fr_340px]`) unchanged.

6. **QA fix (Medium): fresh-upload analyze failures had no in-place retry.** QA found that when a
   *fresh* upload's Storage/insert steps succeeded but the `analyze-csv-import` call itself failed
   (transient OpenAI error, network blip), `CsvUploader`'s failure copy claimed "you can try again
   without re-uploading" but the retry button only rendered in re-analyze mode (`existingUpload`
   set) — a fresh upload had no way to recover in place, and in onboarding step 4 (no
   `CsvUploadsList` there) the created `csv_uploads` row/Storage file were effectively orphaned.
   Fixed by:
   - `queries.ts`: new `CsvUploadPartialError` (extends `ApiError`, so `isNoOpenAIKeyError` still
     recognizes a wrapped 422) carrying the already-created `CsvUpload` row. `useCreateAndAnalyzeCsvUpload`'s
     `mutationFn` now catches only the `analyze-csv-import` call's failure and rethrows this wrapped
     error with the row attached; storage-upload/insert failures (before any row exists) still throw
     unwrapped, since there's nothing to retry in that case. The hook's `onError` also invalidates
     `['csv-uploads']` on a `CsvUploadPartialError` so the Context page's `CsvUploadsList` picks up
     the not-yet-analyzed row as a second recovery path.
   - `CsvUploader.tsx`: new `createdUpload` state, set from `err.upload` when `handleFileChange`'s
     mutation fails with `CsvUploadPartialError`. `retryAnalysis` now targets
     `existingUpload ?? createdUpload` (same `useReanalyzeCsvUpload` code path either way) instead
     of bailing out when `existingUpload` is absent. The error panel's "Try again" button — and the
     "you can try again without re-uploading" line — now render whenever `existingUpload ||
     createdUpload` is set, not only in re-analyze mode; `errorMessage()` no longer bakes that claim
     into the generic message, so a genuine pre-row failure (e.g. the Storage upload itself failing)
     shows a plain "Something went wrong analyzing this file." with no false retry-without-reupload
     promise.
   - Verified: `npm run build` and `npm run lint` both green (same 2 pre-existing, unrelated
     warnings as before); both changed modules load cleanly through Vite's dev-server transform
     (HTTP 200, no import/circular-dependency errors). The actual failure-then-retry click-through
     itself is not independently browser-verified in this environment (no real OpenAI key, no
     browser-automation tool), consistent with the rest of this feature's verification notes above.

## Verification performed

- `npm run build` and `npm run lint` clean after every step and at the end (final state: build
  succeeds, lint has only 2 pre-existing warnings in files untouched by this feature).
- `csvParser.ts` exercised in isolation via a scratch `tsx` script against fixture CSVs matching
  every case in the plan's Verification section (clean multi-date-format, messy/aliased headers +
  extra ignored columns, malformed dates kept-not-skipped with correct excluded-from-histogram
  behavior, no-recognizable-columns error, semicolon/tab delimiter sniffing, UTF-8 BOM stripping,
  Windows-1252 fallback with visible encoding note and correctly decoded special character,
  >5 MB size-cap rejection, >20,000-row cap rejection) — all row/skipped counts, error kinds, and
  aggregate shapes matched expectations.
- Local Supabase stack (`supabase db reset`) applied the new migration cleanly. Verified directly
  against Postgres: `csv_uploads` schema/indexes/FKs, the `own csv_uploads` RLS policy, the
  `csv-uploads` private bucket, and its three storage.objects policies all exist as specified.
- `supabase functions serve --no-verify-jwt` (the `--no-verify-jwt` flag was needed to work around
  a local edge-runtime/JWT-algorithm mismatch that 401s *every* function locally, including
  pre-existing ones like `update-context` — confirmed this is a pre-existing local-environment
  quirk, not caused by this feature; `requireUser`'s own `admin.auth.getUser` check still runs and
  correctly gates access). Exercised `analyze-csv-import` end-to-end against real signed-up test
  users and real `csv_uploads` rows via curl: 422 no-key gate, 400s, 401, 404 (both nonexistent and
  cross-user-owned `upload_id`), and confirmed a failed (no-key) call leaves `analysis: null` on
  the row (retry-without-reupload works).
- Verified Storage RLS directly: a user can upload/download/delete objects under their own
  `<user_id>/...` prefix; a second user gets 404 reading the first user's object and 403 attempting
  to write under the first user's prefix.
- Verified `csv_uploads` CRUD (insert, update `applied_version_id`, delete) via the anon key +
  user JWT exactly as `queries.ts` performs it (no service-role key), and confirmed deleting a
  `csv_uploads` row does not remove or alter the `context_versions` row it was applied to
  (append-only integrity intact).
- Verified `update-context` still accepts and persists all five new `ContextContent` fields
  end-to-end (POST with the new fields → `200` → `context_versions.content` contains them) and that
  the very first ("initial") save path, which needs no OpenAI key, is unaffected.
- Verified via `vite`'s dev-server module transform (HTTP 200 for every new/changed module) that
  the full import graph resolves at runtime with no circular-import or path errors:
  `csvParser.ts`, `queries.ts`, `CsvUploader.tsx`, `CsvSuggestionReview.tsx`,
  `CsvUploadsList.tsx`, `ContextPage.tsx`, `OnboardingWizard.tsx`.
- **Not verified** (no real OpenAI key available in this environment, consistent with the
  `openai-byok` implementation's own limitation): the actual `chatJSON` call inside
  `analyze-csv-import` producing a real draft from a real aggregate, and full browser click-through
  of the upload → progress → review → apply → save flow (no browser-automation tool in this
  session). Reviewed the wiring by hand instead (state transitions, dialog open/close, prop
  threading) in `ContextPage.tsx` and `OnboardingWizard.tsx`.

## Unrelated observation

`.claude/agents/release-manager.md` is missing from the working tree (shows as deleted in
`git status`) at the start of this session, despite the repo being reported clean beforehand. This
implementer did not touch `.claude/` at any point. Left as-is per instructions not to modify
configuration/agent files; flagged here for the user's awareness, not fixed.
