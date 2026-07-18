# CSV Import of Past Content

Feature slug: `csv-import` (PRD §4, delivery plan item 2)

## Problem / goal

In the user's words (PRD §4): "Users upload CSVs of previous content calendars... AI analyzes
posting frequency, writing style, campaign patterns, topic clusters, seasonality, common CTAs,
audience preferences — and folds the findings into Company Context." Today the only way AI learns
a brand's voice and cadence is the onboarding wizard (website crawl or manual fields) plus the slow
drip of `item_edits` on content GTM Hero itself generated. Users who already ran a content program
elsewhere (or in a spreadsheet) have to re-teach the AI everything from scratch by editing
generated posts one at a time. Goal: let a user upload a CSV export of what they already posted, so
the AI can read real historical behavior — not just a static profile — and immediately generate
more on-brand, on-cadence calendars.

Following `onboarding-website-extraction`'s precedent: this is **not** a new parallel memory
system. The CSV analysis is drafted by AI, shown to the user for review, and only becomes part of
Company Context through the existing append-only `context_versions` model when the user explicitly
approves it — same "review and approve before it's saved" shape as the website-extraction draft.

## User stories

### 1. User uploads a CSV of past content

As a user, I can upload a CSV file of my previous content calendar so the AI can learn from it.

Acceptance criteria:
- Upload is available both (a) as an optional step during onboarding, offered alongside/after the
  website-extraction step, and (b) at any later time from the Context page (see Scope/Open
  questions on placement default).
- Accepted file type is `.csv` (comma-separated; a reasonable attempt is made to sniff `;`-
  delimited and tab-delimited files as a fallback, since non-technical users export these from
  Excel/Sheets in varied locales).
- A client-side size cap is enforced before upload (recommended default 5 MB / ~20,000 rows — see
  open questions) with a friendly error above that; this keeps the payload inside Edge Function
  request-size limits and keeps OpenAI pre-aggregation bounded.
- Upload shows progress and a clear success/failure state; a failed upload never blocks the rest
  of onboarding or the Context page.
- Encoding issues (BOM, non-UTF-8 such as Windows-1252 exports) are detected and handled, or the
  user gets a specific "couldn't read this file's encoding" error rather than a generic failure or
  silently mangled text.

### 2. AI understands whatever columns the CSV actually has

As a user with a messy or partial CSV, I still get useful analysis even if my columns don't match
the "ideal" schema exactly.

Acceptance criteria:
- Supported concepts, matched by flexible header aliasing (case/spacing/synonym-insensitive, e.g.
  `date`/`posted_on`/`publish date`, `platform`/`channel`, `content title`/`title`/`post name`,
  `caption`/`copy`/`post text`, `cta`/`call to action`, `topic`/`theme`/`category`,
  `hashtags`/`tags`, `performance`/`engagement`/`likes`): date, platform, content title, caption,
  CTA, topic, hashtags, performance (optional).
- Missing optional columns are simply absent from analysis (e.g. no `performance` column just
  means no performance-informed insights) — never a hard error.
- Extra/unrecognized columns are ignored for analysis (not fatal), though the raw file is still
  stored (see Data & AI impact) so nothing is silently lost.
- Malformed dates (mixed formats within one file, e.g. `3/4/24`, `2024-03-04`, `March 4, 2024`) are
  parsed best-effort per row; unparseable rows are excluded from date/frequency/seasonality
  analysis but still counted and still contribute to non-date-dependent analysis (style, topics,
  CTAs). The user sees a count of skipped/unparsed rows, not a silent drop.
- Rows missing every recognized column entirely are skipped and counted in the same way.
- If zero usable rows remain after parsing, the user gets a clear "we couldn't find recognizable
  content-calendar columns in this file" error with guidance, not a vague failure or an empty
  analysis presented as if it succeeded.

### 3. AI analyzes and summarizes patterns

As a user, after uploading, I can see what the AI learned before it changes anything about my
business context.

Acceptance criteria:
- The analysis produces, at minimum: typical posting frequency (posts per week/month), day-of-week
  and time-of-day patterns where dates are usable, a description of writing style/voice observed
  in captions, recurring campaign or topic patterns, topic clusters, seasonality/timing patterns
  (e.g. more posts near holidays or specific months), common CTAs, and any audience-preference
  signal inferable from the data (e.g. topics/formats correlated with higher `performance` values,
  only when that column is present).
- Because CSVs can be hundreds/thousands of rows, the raw rows are never sent to OpenAI verbatim
  in full for large files — see Data & AI impact for the pre-aggregation approach. The user-facing
  quality of the summary should be effectively the same regardless of file size (aggregation
  preserves the signal that matters: frequency, distributions, representative examples), though
  very large files may take noticeably longer to process (progress state expected).
- Output is presented as a readable draft (not raw JSON) mapped onto Company Context fields (most
  naturally: tone/voice, content pillars, key messaging/CTAs, and a new "historical patterns"
  note — see Data & AI impact for the exact field shape) — mirroring how the website-extraction
  draft is field-by-field editable before save.
- Processing has a visible progress/loading state (this can take real time for large files) and a
  cancel option consistent with the extraction UX pattern from onboarding.

### 4. User reviews, edits, and approves before Company Context changes

As a user, nothing from my CSV becomes part of my Company Context until I explicitly approve it,
and I can edit whatever the AI drafted.

Acceptance criteria:
- The CSV-derived draft is shown merged into (not replacing) the current Company Context editor —
  same review-and-edit pattern as onboarding extraction, applied to whichever page the upload
  happened on (see Scope).
- A single explicit approval action saves a new `context_versions` row through the existing
  `update-context` path, with a `change_summary`/note that identifies the CSV as the source (e.g.
  "Updated context from imported CSV: 2023-content-calendar.csv (412 rows analyzed)").
  This is a **normal `user_edit` version** — no new source value, consistent with how onboarding
  reused `user_edit` rather than adding a migration.
- Declining to approve (navigating away, editing back to prior values, or an explicit "discard"
  action) leaves the current Company Context untouched. The uploaded file record persists
  regardless (see Data & AI impact) so the user isn't forced to re-upload if they just want to
  revisit the analysis later.
- The user can re-run analysis on the same uploaded file (e.g. after the AI mis-detected a column)
  without re-uploading, and can upload again to replace/supplement.

### 5. User can see and manage past uploads

As a user, I can see what CSVs I've uploaded and when they were analyzed.

Acceptance criteria:
- A simple list (upload date, filename, row count analyzed, whether its findings were ever
  approved into a context version) is visible on the Context page.
- A user can delete a past upload (removes the stored file and its summary row); this does not
  retroactively change any `context_versions` row already saved from it, consistent with the
  append-only versioning model (deleting the source never rewrites history).
- Re-analysis and deletion are both scoped to the owning user (RLS + Edge Function ownership
  checks), like every other user-owned resource in this codebase.

### 6. Existing context, versioning, and other AI workflows keep working

As an existing user, calendar generation, wireframe/image generation, and the edit-learning loop
are unaffected by this feature except that Company Context may now include CSV-derived fields.

Acceptance criteria:
- Old context versions (pre-dating this feature) still load and generate correctly; any new
  optional `ContextContent` fields are simply absent/empty for them.
- `contextToPrompt` appends CSV-derived fields only when non-empty, so prompt size/content for
  users who never import a CSV is unchanged.
- `item_edits` and the "Learn from my edits" distill flow are unaffected — CSV import is a
  separate, explicit, user-approved input into context, not folded into the edits digest.

## Scope

In scope (this iteration):
- CSV upload UI, offered as an optional step in onboarding and as a standalone action on the
  Context page (recommended default placement — see open questions).
- Client-side parsing/validation (size cap, delimiter sniffing, encoding handling) before upload.
- Raw file persisted to Supabase Storage; a summary row persisted in Postgres (schema below).
- One new Edge Function: parses/aggregates the CSV server-side (or accepts client-parsed rows —
  see open questions), calls OpenAI to produce a structured analysis, returns a draft mapped onto
  Company Context fields (not persisted to context until approved).
- Approval flow that writes a new context version through the existing `update-context` function
  (reusing `user_edit` as source, no migration to the check constraint), exactly like onboarding
  extraction.
- A management list (view/delete) of past uploads on the Context page.
- Flexible column-header aliasing and graceful handling of malformed/missing data as described in
  story 2.

Out of scope (this iteration):
- Any use of `performance` data beyond a simple correlational note in the analysis draft — no
  charts, no analytics dashboard, no per-post performance tracking UI.
- Automatic/scheduled re-import, CSV export *of* GTM Hero's own calendars (round-tripping), or
  connecting to a third-party analytics/social API to pull historical data directly (only manual
  CSV upload is in scope, matching the PRD).
- Turning imported historical posts into actual `calendar_items` rows (e.g. an "import as draft
  posts" feature) — this iteration only feeds Company Context, per PRD §4's own framing ("folds
  the findings into Company Context"). If the user wants their historical posts visible/editable
  as calendar items, that is a distinct future feature.
- Video and social publishing remain "coming soon," unaffected by this feature.
- Multi-file batch upload/merge-across-files analysis in one pass (each upload is analyzed
  independently; the user can approve multiple times, each producing its own version).
- CSV row-level PII/compliance scanning beyond basic encoding/size handling.

## Data & AI impact

**New tables** (new migration file, additive only, per project convention):

- `csv_uploads` — one row per uploaded file:
  - `id`, `user_id` (owner, RLS-scoped like every other table)
  - `filename text`, `storage_path text` (private bucket, see below), `row_count int`,
    `skipped_row_count int`, `uploaded_at timestamptz default now()`
  - `analysis jsonb` — the last AI-produced analysis/draft for this file (nullable until analyzed;
    overwritten on re-analysis, since this is a cache of an idempotent derivation, not a learning
    artifact — no history needed here)
  - `applied_version_id uuid references context_versions(id)` nullable — set when the user
    approves a draft derived from this file, so story 5's "was this ever approved" indicator is a
    simple join, and so deleting the upload later doesn't need to touch `context_versions` (FK is
    nullable/no cascade-delete of the version).
  - RLS: `own csv_uploads` policy scoped to `user_id = auth.uid()`, same pattern as
    `business_contexts`/`calendars`/etc. in `20260706000001_init.sql`.
- New private Storage bucket `csv-uploads` (or a `csv/` prefix inside a new bucket), same
  `<user_id>/<upload_id>/<filename>` path convention and per-user
  read/write/delete storage.objects policies as the existing `post-media` bucket.

**`ContextContent` shape** grows optional fields, same pattern as onboarding's additions (flat
strings, optional, appended only when non-empty in `contextToPrompt`, kept identical between
`src/lib/types.ts` and `supabase/functions/_shared/context.ts`):
- `posting_frequency` (e.g. "3x/week, mostly Tue/Thu/Sat mornings")
- `historical_style_notes` (writing-style/voice observations distilled from real captions)
- `historical_topics` (topic clusters/campaign patterns observed)
- `historical_ctas` (common CTAs observed)
- `seasonality_notes` (timing/seasonal patterns)
- Existing fields `tone`, `content_pillars`, `key_messaging` may also be *suggested* updates in the
  draft (the user can choose to merge CSV findings into those instead of/alongside the new fields)
  — the review UI should make clear which existing fields the AI proposes changing versus which
  new fields it's adding, consistent with "never overwrite user edits automatically."

**RLS:** `csv_uploads` needs a user-scoped policy; the new storage bucket needs the same
read/write/delete-by-owner policies as `post-media`. No changes to existing tables' RLS.

**Edge Functions:**
- New `analyze-csv-import` function, on the `_shared/` pattern (CORS preflight, `requireUser`,
  ownership check on the `csv_uploads.user_id` before acting, `jsonResponse`/`errorResponse`).
  Takes an uploaded file reference (or raw rows — see open questions on client vs. server parsing),
  performs pre-aggregation (row counts, per-week/day frequency histograms, sampled/representative
  captions, hashtag and CTA frequency tables, topic groupings) so only a bounded, structured
  summary — not thousands of raw rows — is sent to OpenAI (`chatJSON`), keeping the request inside
  practical context-window and edge-function CPU/time limits. Returns a draft mapped onto the
  `ContextContent` fields above, plus row/skipped-row counts, without persisting to
  `context_versions`.
- Reuses `update-context` unchanged for the approval save (same as onboarding) — a shape change to
  `ContextContent` only, no behavioral change to that function.
- One new OpenAI prompt (CSV pattern analysis over pre-aggregated data, not raw rows).

**Context-versioning loop:** CSV-approved saves are normal `user_edit` versions via the existing
append-only path; `change_summary` identifies the CSV origin (file name, rows analyzed). No new
`source` value, no migration to the `context_versions.source` check constraint — same reasoning
onboarding used.

**item_edits loop:** unaffected. CSV import is a distinct, explicit, user-approved context input,
not a calendar-item edit; it is not written to `item_edits` and does not feed the distill/"Learn
from my edits" flow.

## Open questions

Each with a recommended default so work can proceed without the user answering.

1. **Where does upload live: onboarding, Context page, or both?**
   Recommended default: **both** — offered as an optional (skippable) step in the onboarding
   wizard right after the website-extraction step, and always available later from the Context
   page for existing users or anyone who skipped it. This matches the PRD's framing (a standalone
   §4 feature, not folded into §2 onboarding) while still giving new users the option up front.

2. **Size/row cap for uploads.**
   Recommended default: 5 MB and ~20,000 rows, enforced client-side before upload begins (clear
   error above the cap, suggesting the user trim/export a smaller date range). This keeps payloads
   well inside Supabase Edge Function limits and keeps pre-aggregation fast; it comfortably covers
   a business posting daily for years (20,000 rows ≈ 18 years of daily posts).

3. **What gets persisted, and for how long?**
   Recommended default: persist the **raw CSV file** in a private Storage bucket (for audit /
   re-analysis, per the PRD's implied "CSV Uploads" entity) plus a **summary row** in Postgres
   (`csv_uploads`: filename, row/skipped-row counts, the last `analysis` jsonb draft, and a
   pointer to the `context_versions` row it produced, if approved) — no separate table of
   per-row imported data. Raw rows themselves are never persisted outside the original file
   (no `csv_rows` table). Retention: keep indefinitely until the user deletes the upload (no
   auto-expiry in v1) — users may want to re-analyze later with an improved prompt, and the file
   is already access-controlled like every other private bucket in this app.

4. **Client-side vs. server-side CSV parsing.**
   Recommended default: **parse and validate on the client** (header aliasing, delimiter/encoding
   detection, date parsing, row counting) using a small CSV parsing library, then upload both the
   original raw file (to Storage, for audit) and a pre-aggregated JSON summary (frequency
   histograms, sampled captions, hashtag/CTA tables) to the Edge Function for the OpenAI call. This
   avoids shipping a CSV parser into Deno/edge-function code, keeps the function payload small and
   bounded regardless of original file size, and matches the pattern of doing UI-adjacent work in
   the SPA and only AI-key-requiring work in the function. Malformed-file error messaging (story 2)
   is then naturally client-side and immediate rather than a round trip.

5. **New `ContextContent` fields vs. reusing `tone`/`content_pillars`/`key_messaging` outright.**
   Recommended default: add the five new optional fields listed under Data & AI impact rather than
   overwriting the existing three, and let the review UI present CSV suggestions for the existing
   fields as separate proposed edits the user can accept or ignore per field — consistent with
   "never overwrite user edits automatically" and with how onboarding grew the shape additively.

6. **Historical posts as calendar items?**
   Recommended default: **no**, out of scope this iteration (see Scope). If desired later, it's a
   separate feature (e.g. "import as archived calendar" with its own status-lifecycle
   implications), not part of this PRD item.
