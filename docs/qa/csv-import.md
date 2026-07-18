# QA Report: csv-import

Verdict: **pass with notes**

Requirements: `docs/requirements/csv-import.md`. Plan + Deviations + Addendum:
`plans/csv-import.md`. Reviewed against the diff in `git status` (new
`src/features/csv-import/`, `supabase/functions/analyze-csv-import/`,
`supabase/migrations/20260707000001_csv_uploads.sql`, plus changes to
`ContextPage.tsx`, `OnboardingWizard.tsx`, `types.ts`, `_shared/context.ts`,
`update-context/index.ts`, `package.json`).

## Environment / method

- `colima`, `supabase start`, `supabase db reset` (applied all 3 migrations
  cleanly), `supabase functions serve --env-file supabase/.env.local
  --no-verify-jwt` (same JWT workaround the implementer documented — confirmed
  pre-existing, not caused by this feature), `npm run dev`.
- No real `OPENAI_API_KEY`/user OpenAI key was available in this environment
  (`supabase/.env.local` has it commented out — consistent with `openai-byok`
  removing the shared key entirely). The actual `chatJSON` draft-production
  call inside `analyze-csv-import` could **not** be exercised — marked
  NOT-VERIFIABLE below, same limitation the implementer flagged.
- **No headless-browser-automation tool was available in this QA session
  either** (checked via tool search — none found), so I could not click
  through the live UI any more than the implementer could. To compensate, I
  independently re-verified (not just re-read) everything mechanically
  reachable: reset the DB from scratch and inspected the resulting
  schema/RLS/bucket directly in Postgres via `docker exec … psql`, created two
  fresh test users and drove the full REST/Storage/Edge-Function surface via
  `curl` exactly as the frontend code calls it, ran `csvParser.ts` — the
  actual shipped module, not a re-implementation — through 12 fixture CSVs via
  `npx tsx` (including one additional fixture I made up myself, not from the
  plan's list, to probe the "unrecognized-column-only" skip case), and served
  the Vite dev server to confirm every new/changed module resolves at
  runtime. UI code paths that only a real click-through would exercise (dialog
  open/close sequencing, checkbox state, visual rendering) were verified by
  careful reading of `ContextPage.tsx`, `OnboardingWizard.tsx`,
  `CsvUploader.tsx`, `CsvSuggestionReview.tsx`, `CsvUploadsList.tsx` — flagged
  as NOT-VERIFIABLE (browser) where reading the code isn't a substitute for
  observing behavior.

## Acceptance criteria

### Story 1 — Upload a CSV of past content

- Upload available at onboarding (step 4 of 5) and Context page: **PASS**
  (code path confirmed in both `OnboardingWizard.tsx` step 4 and
  `ContextPage.tsx`'s "Import past content (CSV)" dialog; not click-tested).
- `.csv` accepted, `;`/tab sniffed: **PASS** — `sniffAndParse` uses
  `Papa.parse(..., { delimitersToGuess: [',', ';', '\t'] })`; verified with
  real `semicolon.csv` and `tab.csv` fixtures through the actual
  `parseAndAggregate`, output identical in shape/values to the comma version.
- Client-side size cap (5 MB) enforced before upload: **PASS** — verified
  with a real 6 MB fixture: `CsvImportError kind=size` thrown before any
  parsing.
- Row cap (~20,000): **PASS** — verified with a real 20,500-row fixture:
  `kind=too-many-rows` thrown.
- Progress + success/failure state, failed upload never blocks
  onboarding/Context page: **PASS (code review)** — `CsvUploader`'s `stage`
  state machine (`parsing`→`uploading`→`analyzing` / `downloading`→
  `analyzing`), `runId` cancel-discard technique, and the "Skip" button on
  onboarding step 4 all look correct by inspection. NOT independently
  click-verified (no browser tool).
- Encoding detection (BOM, Windows-1252) with a specific error/note, not
  silent mangling: **PASS** — verified with real fixtures: BOM stripped
  silently (no note, correct — BOM is not an error condition), Windows-1252
  fallback fires with the expected note, and I additionally decoded the
  actual sample caption to confirm the curly quotes (`'new'`) came back
  correct rather than mojibake, not just that no exception was thrown.

### Story 2 — Flexible column handling

- Alias matching (date/platform/title/caption/cta/topic/hashtags,
  case/spacing/synonym-insensitive): **PASS** — verified `mapHeaders` against
  a real messy-headers fixture (`posted_on`, `channel`, `post name`, `copy`,
  `call to action`, `theme`, `tags`) — all 7 aliased correctly.
- Missing optional columns don't error, extra columns ignored but file still
  stored: **PASS** — `messy-headers.csv` (no `Performance` column) produced
  `performance_present: false`, `top_topics_by_performance: null`, not an
  error; two extra "Internal Notes"/junk columns were absent from
  `mapHeaders`'s output (ignored), and the raw file's Storage persistence was
  separately confirmed (see RLS section).
- Malformed/mixed-format dates kept (not skipped), excluded only from
  date-dependent aggregates, skipped count visible: **PASS** — built a
  10-row fixture with 6 unparseable dates (`n/a` x3, `TBD` x2, blank x1) and
  4 parseable ones (`2024-03-04`, `2024-03-10`, `2024-03-15`, `2024-03-20`):
  result was `row_count: 10, skipped_row_count: 0` (all 10 rows kept, since
  every row had a title/caption/topic/cta populated even when the date
  didn't parse), and `weekday_histogram`/`month_histogram` summed to exactly
  4 total entries (`Mon/Sun/Fri/Wed: 1` each) — exactly the 4 parseable
  dates, confirming unparseable-date rows are excluded from date-dependent
  aggregates while still counting toward `row_count` and non-date analysis.
- Rows missing every recognized column entirely are skipped and counted,
  even if an unrecognized column has content: **PASS** — I built an
  additional fixture (`all-empty-rows.csv`, not from the plan's list) with a
  row that was blank in every recognized column but had text in an
  "Internal Notes" column: result was `row_count: 2, skipped_row_count: 1,
  total_rows: 3` — confirms the row is skipped and counted, not silently
  dropped or double-counted, and that "extra column has content" does not
  rescue a row from being skipped.
- Zero usable rows → clear "no recognizable columns" error, not a fake
  success: **PASS** — verified against a real `Foo,Bar,Baz` fixture:
  `kind=no-columns` with the exact requirement-quoted message text.

### Story 3 — AI analysis and summary

- Aggregate shape covers frequency, weekday/time patterns, style, topics,
  seasonality, CTAs, and performance-correlation when present: **PASS
  (structure)** — `buildAggregate`'s output was inspected directly for every
  fixture (`weekday_histogram`, `month_histogram`, `posts_per_week_estimate`,
  `topic_counts`, `cta_samples`, `caption_samples`,
  `top_topics_by_performance` all populate/null-out correctly per the data
  present).
- Bounded aggregate regardless of file size (not raw rows to OpenAI):
  **PASS** — confirmed `analyze-csv-import`'s request/response never touches
  raw CSV text, only the client-built `aggregate` object; `caption_samples`
  capped at 25, `topic_counts`/`hashtag_counts` top-N capped, verified on the
  30-row `bom-utf8.csv` fixture (25 samples, not 30).
- Draft mapped onto Company Context fields, editable, not raw JSON:
  **PASS (code review of `CsvSuggestionReview.tsx`)** — renders each of the
  5 new fields plus any non-empty `suggested_updates` as labeled, editable
  `Textarea`s, not a JSON blob.
- Progress/loading state + cancel: **PASS (code review)**, matches
  `extract-website`'s established pattern (`runId` ref cancel-discard).
- **Actual AI-produced draft quality/content: NOT VERIFIABLE** — no OpenAI
  key available in this environment. Mechanically confirmed the request is
  correctly formed (system/user prompt content, `chatJSON(apiKey, ...)`
  call shape) by reading `analyze-csv-import/index.ts`, but never received a
  real model response.

### Story 4 — Review, edit, approve before Company Context changes

- Draft merged into (not replacing) the current Context editor, one
  explicit Save action persists via `update-context` with a `change_summary`
  naming the CSV file/row count, `source: 'user_edit'` (no new source value):
  **PASS, verified end-to-end via curl** — inserted a `csv_uploads` row,
  called `update-context` directly with the 5 new fields and the exact
  `"Updated context from imported CSV: clean.csv (30 rows analyzed)"` note
  text `CsvSuggestionReview.apply()` would generate; got back a `version_no:
  1` `context_versions` row with that `change_summary` and `source:
  "user_edit"` verbatim.
- Declining (not saving) leaves current context untouched; uploaded file
  persists for later re-review: **PASS (code review + partial verification)**
  — `handleApplyCsv` only mutates local `form`/`note` React state; nothing
  is persisted until the page's existing Save button fires (confirmed by
  reading `ContextPage.tsx`'s `save` mutation, which is the only call site
  invoking `update-context`). Verified separately that a `csv_uploads` row
  survives independent of any context save and remains queryable/re-viewable.
- Re-run analysis on the same file without re-uploading (Context page):
  **PASS** — `useReanalyzeCsvUpload` downloads the original blob from
  Storage and re-calls `analyze-csv-import` with the same `upload_id`; this
  path was exercised indirectly (download+re-parse logic reads correctly,
  the same-`upload_id` re-analyze call was exercised via curl in the error
  matrix below). See defect list for a gap in the *other* retry path (fresh
  upload's own analyze-step failure).

### Story 5 — See and manage past uploads

- List with upload date, filename, row count, approval state: **PASS
  (verified data shape)** — `useCsvUploads()`'s query and `CsvUploadsList`'s
  rendering logic read correctly; the underlying data (`applied_version_id`
  null → "Not yet approved", set → "Approved") was verified directly in
  Postgres across the mark-applied/delete sequence below.
- Delete removes file + row without touching any `context_versions` row it
  produced: **PASS, verified end-to-end** —
  1. Inserted a `csv_uploads` row, uploaded a real file to Storage under it.
  2. Called `update-context` to create `context_versions` v1 with the 5 new
     fields (as story 4).
  3. `PATCH csv_uploads.applied_version_id = v1.id` (exactly what
     `useMarkCsvUploadApplied` does).
  4. `DELETE` the `csv_uploads` row (as `useDeleteCsvUpload` does, after
     removing the Storage object).
  5. Re-fetched `context_versions` by id: **row still exists, content and
     change_summary unchanged** — append-only integrity confirmed, not just
     asserted.
- Re-analysis/deletion scoped to owner (RLS + ownership check): **PASS**,
  see RLS/cross-user section below.

### Story 6 — Existing workflows unaffected

- Old-shape contexts still load/save: **PASS, verified via curl** — saved a
  context with *only* the original 6 fields (no new/onboarding fields at
  all) as a fresh user, got back `version_no: 1` successfully with no error.
- `contextToPrompt` appends new fields only when non-empty: **PASS (code
  read)** — `_shared/context.ts`'s `extras` array pattern is identical to
  the onboarding fields' existing pattern; `if (value && value.trim())`
  gates every one of the 5 new lines. Since old-shape/never-imported
  contexts have these fields `undefined`, the appended-lines set is
  provably empty for them — this is a static property of the code, not
  something that needs a live model call to confirm.
- `item_edits`/distill loop unaffected, CSV import not written to
  `item_edits`: **PASS (code read)** — no code path in
  `src/features/csv-import/**` touches `item_edits`; `update-context`'s
  `distill` branch is untouched other than the prompt's echoed key list
  (confirmed the 5 new field names appear in that JSON-key list in
  `update-context/index.ts`).

## Mechanical checks

- `npm run build`: **PASS** — `tsc -b && vite build` succeeds, no type
  errors.
- `npm run lint`: **PASS** — 0 errors, 2 pre-existing warnings in files this
  feature didn't touch (`badge.tsx`, `AuthProvider.tsx`), matching the
  implementer's claim exactly.

## Schema / RLS / Storage (re-verified from scratch, not trusted from the plan)

- `supabase db reset` applied `20260706000001_init.sql` →
  `20260706120000_openai_keys.sql` → `20260707000001_csv_uploads.sql`
  cleanly.
- `\d public.csv_uploads` in psql matches the migration exactly: columns,
  types, defaults, both FKs (`user_id → auth.users` cascade,
  `applied_version_id → context_versions` set-null), the
  `csv_uploads_user_idx` index, and the single `"own csv_uploads"` RLS
  policy (`auth.uid() = user_id`, both USING and WITH CHECK).
- `storage.buckets`: `csv-uploads` exists, `public = false`. Three
  `storage.objects` policies exist (`own csv-uploads read/write/delete`).
- **Cross-user isolation, re-verified with two fresh signups (not the
  implementer's users) and real JWTs:**
  - `csv_uploads` table: user B's `SELECT *` returns `[]` while user A's row
    exists; direct `GET ?id=eq.<A's id>` as B returns `[]`; `DELETE
    ?id=eq.<A's id>` as B returns `204` but affects 0 rows (A's row
    confirmed still present after).
  - Storage: B reading A's object → `404 not_found`; B writing under A's
    `<user_id>/...` prefix → `403`/RLS violation; B deleting A's object →
    `404`; A's object confirmed still present/readable afterward.
- **Edge Function error matrix, re-verified with real curl calls (not
  re-run of the implementer's saved output):**
  - Valid `upload_id` + `aggregate`, no key on file → `422
    {"code":"no_openai_key"}`.
  - Missing `upload_id` → `400`. Missing `aggregate` → `400`.
  - No `Authorization` header → `401`.
  - Nonexistent `upload_id` → `404`.
  - **Cross-user `upload_id`** (user B calling analyze on user A's upload,
    a case not shown in the implementer's saved verification transcript) →
    `404`, correctly indistinguishable from "doesn't exist."
  - After the failed no-key call, `csv_uploads.analysis` confirmed still
    `null` (retry-without-reupload is possible at the data layer).

## BYOK integration (focus area)

- `analyze-csv-import` follows the addendum's wiring exactly: ownership
  check first (row fetch + `user_id` match), then
  `resolveOpenAIKey(admin, user.id)`, then `chatJSON(apiKey, SYSTEM,
  userMessage)`, whole handler wrapped so any failure — including
  `NoOpenAIKeyError` — maps through `aiErrorResponse`. **PASS, verified live**
  (422/no_openai_key reproduced above, not just read from source).
- Frontend gating is wired identically to every other AI entry point:
  `invokeFunction` → `ApiError(message, code)` → `isNoOpenAIKeyError` →
  `<OpenAIKeyGateBanner/>`, traced through `CsvUploader.tsx` (both fresh and
  re-analyze mutations checked for `no_openai_key` before falling back to
  the generic error message), matching `MonthWizard.tsx`,
  `GenerationPanel.tsx`, and `ContextPage.tsx`'s own save-mutation gating.
  **PASS (code read + the 422 reproduction above confirms the server side of
  this contract).**
- Practical note: in the shipped app, onboarding's step 2 (OpenAI key) gates
  entry to steps 3/4/5, so the no-key state is structurally unreachable by
  the time a user reaches the CSV-import step during onboarding under
  normal use (the same is true, unchanged, for the pre-existing website
  step 3). The gating code in `CsvUploader` is still correct and exercised
  live above; it mainly protects the Context-page path (a key that was
  valid at signup could later be deleted/invalidated) and is consistent
  defensive coverage, not dead code.

## Deviations section cross-check

1. **BYOK wiring** — matches what I independently reproduced above. No
   further deviation found.
2. **Onboarding step renumbering to 5 steps** — confirmed in the actual
   `OnboardingWizard.tsx`: `type Step = 1 | 2 | 3 | 4 | 5`, `StepIndicator`
   labels `['Basics', 'OpenAI key', 'Website', 'Import CSV', 'Review &
   approve']`, step 4 body is the CSV importer, step 5 is Review. This is
   internally consistent and doesn't conflict with anything shipped since —
   there's no newer onboarding change in the working tree beyond what this
   deviation describes.
3. **`encodingNote` addition to `useCreateAndAnalyzeCsvUpload`'s return** —
   present in `queries.ts`, consumed by `CsvUploader` only; doesn't leak
   into `CsvUploadsList`/`CsvSuggestionReview`. No issue.
4. **Two separate progress-stage unions** — present as described, cosmetic,
   no issue.
5. **`CsvUploadsList` layout (second grid column, not a third column)** —
   confirmed in `ContextPage.tsx`: rendered inside the existing
   `lg:grid-cols-[1fr_340px]` second column alongside the version-history
   `<aside>`, inside a `<div className="space-y-6">` wrapper. Matches the
   deviation note; doesn't touch the grid definition itself.

None of the five deviations conflict with anything else in the working
tree.

## Defects

1. **(Medium) "Try again without re-uploading" is promised but not always
   offered on the upload path.** `src/features/csv-import/CsvUploader.tsx`
   lines 144–159: the generic-failure message text (line ~180,
   `errorMessage()`) always says "you can try again without re-uploading,"
   but the actual "Try again" button is only rendered when `existingUpload`
   is set (re-analyze mode). In fresh-upload mode — i.e. the normal path in
   both onboarding step 4 and the Context page's "Upload CSV" dialog — if
   the failure happens at the `analyzing` stage (after the file is already
   uploaded to Storage and the `csv_uploads` row already inserted, e.g. a
   transient OpenAI 5xx/timeout, or a key that was valid moments earlier but
   just got invalidated), the user sees the message promising a
   without-re-upload retry but no button to do it. On the Context page this
   is recoverable (the orphaned `analysis: null` row surfaces in
   `CsvUploadsList` once the list refetches, with its own "Re-analyze"
   button) but the user isn't told that. **In onboarding, `CsvUploadsList`
   is never rendered at all** — the only recovery is to skip the step,
   finish (or abandon) onboarding, and separately discover the orphaned
   upload later on the Context page. Fix: either render a "Try again" button
   in fresh-upload mode too (re-using the just-created `upload`/`uploadId`
   the mutation already has, similar to how `useReanalyzeCsvUpload` would,
   but without needing to re-download from Storage since the just-selected
   `File` object is still in scope), or adjust the message copy for the
   fresh-upload case to say to look for it on the Context page instead of
   promising an in-place retry that isn't there.

2. **(Low, pre-existing pattern, not a regression) No-key gate during
   onboarding would navigate away from the wizard.** If a user's OpenAI key
   becomes invalid between onboarding step 2 (where it's validated) and
   step 4 (CSV import) — e.g. revoked at OpenAI in another tab —
   `CsvUploader`'s `<OpenAIKeyGateBanner/>` renders its "Go to Settings"
   link, which is a real route navigation (`/settings`, outside
   `AppLayout`'s onboarding gate). Since `OnboardingWizard`'s form state is
   local React state with no persistence, navigating away would lose
   in-progress onboarding progress (company name, any website-extraction
   draft, etc.). I flag this as low severity because (a) it requires the
   narrow mid-session key-invalidation window, and (b) it is exactly the
   same latent behavior the pre-existing website-extraction step (step 3)
   already has for the same edge case — `OnboardingWizard.tsx`'s step 3 has
   no `isNoOpenAIKeyError`/gate handling at all, so this isn't a new problem
   introduced by csv-import, just an existing gap this feature inherits by
   using the same shared banner. Not a blocker; noting for awareness since
   the review focus area specifically asked about BYOK gating consistency.

No defects found in: migration/RLS/Storage policies, cross-user isolation
(table or bucket), the Edge Function's error matrix or ownership checks,
`csvParser.ts`'s parsing/aggregation logic across every fixture case I could
construct, `contextToPrompt`'s additive-only behavior, `update-context`'s
handling of the widened `ContextContent` shape, or the append-only
integrity of `context_versions` under upload deletion.

## Not verifiable in this environment

- The actual `chatJSON` call in `analyze-csv-import` producing a real draft
  from a real aggregate (no OpenAI key available) — same limitation the
  implementer already flagged.
- True browser click-through of any flow (upload dialog, progress states,
  checkbox accept/ignore interactions, dialog open/close animations,
  onboarding step transitions) — no headless-browser-automation tool was
  available in this QA session. Everything reachable without a browser
  (schema, RLS, Storage, Edge Function contract, the pure `csvParser.ts`
  module, and static reading of the React wiring) was verified directly
  against the real code rather than taken on faith from the plan or the
  implementer's notes.

## Summary

Ship-ready. All mechanically- and API-verifiable acceptance criteria pass,
re-verified independently (fresh test users, fresh DB reset, real fixture
files run through the actual shipped parser, not the implementer's saved
transcripts). The BYOK integration point specifically called out for
scrutiny is wired correctly and was reproduced live (422/`no_openai_key`,
400s, 401, 404 including the cross-user case the implementer's own matrix
didn't show). The one functional gap worth fixing before/shortly after
release is defect #1 (missing retry affordance on a fresh upload's own
analyze failure) — it's a real but narrow UX gap, not a correctness or
security issue, and doesn't block shipping. Defect #2 is an awareness note
about a pre-existing pattern, not something introduced by this feature.
