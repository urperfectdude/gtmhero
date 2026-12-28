# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

gtmhero — AI content calendar. New users are hard-gated into a mandatory onboarding wizard
(no exit) until they approve a business context v1 —
filled in manually, or carried over from the free GTM strategy. User sets
a monthly goal/frequency/themes; OpenAI generates the month's posts; each post goes through an
**ASCII wireframe approval stage** before the best available `gpt-image` model renders downloadable graphics. v1 is
download-only (social publishing icons are disabled with "coming soon" tooltips; video format is
"coming soon").

Fixed stack decisions (do not substitute): **OpenAI** for all AI calls, **Supabase** for
DB/Auth/Storage/Edge Functions, **GitHub** Pages + Actions for hosting/CI. OpenAI is
**bring-your-own-key (BYOK)**: gtmhero holds no shared/project-wide OpenAI credential — every
user adds their own key (asked for when they first create content, or on the Settings page), stored in Supabase
Vault, and every AI-calling Edge Function resolves and bills against the caller's own key.

**Approved stack exception (generation-job-queue):** one long-running process lives outside
Supabase: the Deno **generation worker** in `worker/` (runs locally via `npm run worker`, packaged
as a Docker image / compose service for a self-hosted Supabase droplet). It processes
`public.generation_jobs` (auto wireframes after month generation, every graphic render).
Supabase is still the only DB/Auth/Storage/Realtime provider, OpenAI the only AI provider, and the
worker is BYOK like the Edge Functions (resolves each job owner's key; it holds no OpenAI key).
Don't add other services or providers on the strength of this exception. Production needs a
running worker; without one, jobs stay `queued`.

## SDLC workflow

Non-trivial features go through the `/sdlc` skill, which chains the project subagents
(`.claude/agents/`): requirements-analyst → solution-architect → implementer → qa-verifier.
Artifacts live in separate folders: requirements in `docs/requirements/`,
implementation plans in `plans/`, QA reports in `docs/qa/` — one kebab-case slug per feature
across all three. Trivial fixes skip the cycle.

## Commands

- `npm run dev` — Vite dev server (needs `.env.local`, see `.env.example`)
- `npm run build` — typecheck (`tsc -b`) + production build; run this before committing
- `npm run lint` — oxlint (not eslint)
- `supabase start` / `supabase stop` — local Supabase stack (Docker via colima: `colima start` first)
- `supabase functions serve --no-verify-jwt --env-file supabase/.env.local` — run Edge Functions locally (OpenAI is BYOK — no `OPENAI_API_KEY` needed in this file; add a real key via the app's Settings page to exercise AI features; `--no-verify-jwt` needed because the local gateway rejects the CLI's ES256 JWTs — functions do their own auth)
- `supabase db push` — apply `supabase/migrations/` to the linked project
- `npm run worker` — run the generation worker (Deno 2) against the local stack; needs
  `worker/.env.local` (copy `worker/.env.example`, paste the service_role key from `supabase status`)
- `npm run worker:stub` — fake OpenAI API on `127.0.0.1:8787` for keyless local testing (see
  `OPENAI_BASE_URL` below); `npm run worker:check` — `deno check` the worker
- `deno task --config worker/deno.json smoke` — scripted end-to-end queue checks against the local
  stack + stub (creates and deletes its own throwaway users). There are no other tests yet.

## Architecture

Static React SPA (GitHub Pages) + Supabase backend. The browser talks to Postgres directly via
`supabase-js` with the anon key — **RLS is the only security boundary** for direct table access.
Anything needing an OpenAI key runs in Deno Edge Functions (`supabase/functions/`) or the
generation worker (`worker/`), which use the service-role key and therefore must verify JWT + row
ownership themselves (see existing functions).

**OpenAI key storage (BYOK):** each user's own key lives only in Supabase Vault. The
`public.openai_keys` table (migration `20260706120000_openai_keys.sql`) holds one row per user —
`vault_secret_id` + `last_four` + `validated_at`, RLS `select`-only (no client insert/update/delete
policy exists; all writes go through security-definer RPCs). Three RPCs
(`set_openai_key`/`remove_openai_key`/`get_decrypted_openai_key`) have `EXECUTE` revoked from
`anon`/`authenticated` and granted only to `service_role` (Postgres auto-grants `EXECUTE` on new
functions to `anon`/`authenticated` by default — a bare `revoke ... from public` does **not**
undo that; must explicitly revoke from `public, anon, authenticated`). The `save-openai-key` Edge
Function is the only caller of `set_openai_key`/`remove_openai_key`, after one validation
`GET /v1/models` call. Every AI-calling function (`generate-calendar`, `suggest-brief`, `generate-wireframe`,
`generate-carousel`, `update-context`, `extract-website`, `analyze-csv-import`) and every worker
job calls `resolveOpenAIKey(admin, user.id)`
(`_shared/keys.ts`) right after its ownership check and passes the returned key as `chatJSON`/
`generateImage`'s first argument; a missing key throws `NoOpenAIKeyError`, mapped by
`aiErrorResponse` (`_shared/errors.ts`) to `422 {code: 'no_openai_key'}` — the frontend checks this
via `isNoOpenAIKeyError`/`ApiError.code` (`src/lib/aiGate.ts`, `src/lib/api.ts`) and renders a
shared `<OpenAIKeyGateBanner/>` linking to `/settings` instead of a raw error. There is no
project-wide `OPENAI_API_KEY` secret anymore — do not reintroduce one as a fallback.

Data flow for a post: `calendars` row upserted by the frontend → `generate-calendar` fn fills
`calendar_items` and inserts one `generation_jobs` row (kind='wireframe', source='auto') per
single_graphic item (best effort; never fails the month) → the worker drafts each wireframe into
`item_generations` (kind='wireframe') → user edits/approves; manual "Generate wireframe" /
"Regenerate with feedback" stay a synchronous `generate-wireframe` call (it cancels a queued auto
job for the item, 409s while one is running or a graphic job is active) → "Generate graphic" calls
the `enqueue_image_job` RPC → the worker renders PNGs to the private `post-media` bucket and
records `item_generations` (kind='image'). Both wireframe paths share `_shared/wireframeCore.ts` +
the `persist_wireframe` SQL function (which also sets `wireframe_ready` and does the
idea/draft → generated lifecycle bump), so auto and manual cannot drift; the render logic is
`_shared/imageCore.ts`. There is no `generate-image` function anymore and no synchronous render
path. `is_selected` marks the active attempt per slide; every regeneration bumps `attempt_no` and
keeps history.

**Job queue (generation-job-queue, migration `20260711000001`):** `generation_jobs` is RLS
select-only for the owner and in the `supabase_realtime` publication. Every write goes through
SQL functions: client RPCs `enqueue_image_job` / `cancel_generation_job` / `retry_generation_job`
(authenticated; errors carry the machine code in the Postgres `HINT`, which `callRpc` in
`src/lib/api.ts` maps to `ApiError.code`, so `isNoOpenAIKeyError` works unchanged), and
worker-only functions (`claim_generation_job`, `heartbeat_generation_job`, `begin_image_job`,
`complete_image_job`, `persist_wireframe`, `finish_generation_job`, `reap_stale_generation_jobs`,
revoked from `public, anon, authenticated`). A partial unique index allows one active
(queued/running) job per item and kind. Claims are atomic (`for update skip locked` under a
per-kind advisory lock that makes the caps exact): strict FIFO per user+kind, image jobs one at a
time per user, global caps from worker env. Every worker transition is fenced by the claim's
`lease_token`; leases are heartbeated and stale ones reaped (requeue or fail "Generation was
interrupted"). Image jobs set `calendar_items.status='generating'` only while actually running
and restore the pre-job status on failure. Deleting an item cancels its queued jobs (trigger) and
nulls `item_id` on job history (FKs are `on delete set null`). The UI (`src/features/calendar/
jobQueries.ts`, `JobStatus.tsx`) applies Realtime events into the `['generation-jobs']` cache,
polls every 15 s only while a job is active, and refreshes items/generations debounced on
transitions.
Each single_graphic item has a visual style (`calendar_items.visual_style`, null = brand default,
assigned by `generate-calendar` from the brand's `ContextContent.visual_styles`); every wireframe
attempt records the style it used (`item_generations.visual_style`) plus deterministic copy-budget
violations (`copy_warnings`), and the image render (`imageCore.ts`) uses the selected wireframe's
recorded style.

Two feedback loops feed AI quality:
- `context_versions` — append-only versions of the business context; "current" is a pointer on
  `business_contexts`. Every change stores an AI-written `change_summary`. Never mutate a version.
- `item_edits` — every manual field change a user makes to AI-generated items (recorded in
  `useUpdateItem`, src/features/calendar/queries.ts). Digested into generation prompts
  (`getEditsDigest`) and distillable into an `ai_learning` context version via `update-context`.

Onboarding gate: `AppLayout` calls `useCurrentContextVersionId()`
(`src/features/onboarding/queries.ts`) and redirects to `/onboarding` (outside `AppLayout`, its own
route) whenever a signed-in user has no `business_contexts.current_version_id`; `OnboardingPage`
does the reverse redirect once a version exists. Both treat the query's loading/error states
explicitly (loading spinner, retry screen) rather than falling through to the wrong page or
gate — never let this check fail open. Onboarding is one review
page (`OnboardingReview.tsx`): the website is mandatory and everything else is filled in from the
free GTM strategy (`toContext.ts`) or from `extract-website`; logo, company name and About are on top,
six more fields are under More details. For a new free strategy the same page comes first
(`StrategyReview.tsx`, state `review`): nothing is written until it is approved. Without a website, `StartForm` asks for it. `extract-website` crawls
the site (SSRF-guarded, static HTML only, homepage + up to 5 same-domain pages); with the user's key
AI drafts a `ContextContent` via `chatJSON`, without one it returns only what the site states in its
own tags plus logo and colours. The draft lives in React state only until approval, which saves
through `update-context` with `source: 'user_edit'`. The key is asked for
in `OpenAIKeyDialog` (`src/features/settings/`) when the user plans a month, or from
`<OpenAIKeyGateBanner/>` wherever an AI call has no key. Saving a profile (`update-context`) works
without a key: the change summary then just names the changed fields. Reading the website later is on
the Business context page.

Key frontend locations: pages in `src/pages/` (including `OnboardingPage.tsx`, `SettingsPage.tsx`),
calendar feature (grid, wizard, drawer, generation panel, TanStack Query hooks) in
`src/features/calendar/`, onboarding feature (wizard, gate query, `extract-website` invocation) in
`src/features/onboarding/`, OpenAI key status/save/remove queries in `src/features/settings/`, UI
primitives in `src/components/ui/` (hand-rolled, no shadcn CLI), domain types mirroring the schema
in `src/lib/types.ts`. Edge function invocation goes through `invokeFunction` in `src/lib/api.ts`,
which throws `ApiError` (carries `.code`, e.g. `'no_openai_key'`) instead of a plain `Error`.

## Conventions and gotchas

- Blog: one Markdown file per post in `content/blog/` (header: title, description, date). `scripts/blog.ts`,
  a Vite plugin, turns them into static pages at `/blog/<slug>/` plus `sitemap.xml`, outside the HashRouter
  so search engines can index them (`blog/` is generated and gitignored; styles in `src/blog.css`). Cite with
  `[^1]` and list `[^1]: [Title](url). Author, date.` at the end: the build fails on a missing or unused
  reference and on em or en dashes. Only cite pages you have opened, and say when a point is our own reading.
- Routing is **HashRouter** (GitHub Pages has no SPA fallback). Vite `base` comes from
  `VITE_BASE_PATH` (set by CI to `/<repo>/`).
- `calendar_items.scheduled_at` is `timestamp` **without** time zone on purpose — posting times
  are wall-clock. Don't "fix" it to timestamptz.
- OpenAI model IDs live in `supabase/functions/_shared/openai.ts` (image model is auto-selected, see below), overridable via
  `OPENAI_CHAT_MODEL` / `OPENAI_IMAGE_MODEL` / `OPENAI_IMAGE_QUALITY` secrets — these are the only
  remaining OpenAI-related project secrets; there is no project-wide `OPENAI_API_KEY` (BYOK).
  The worker honors the same three overrides. `OPENAI_BASE_URL` is a local-testing hook only (the
  `worker/dev/openai-stub.ts` fake API): `_shared/openai.ts` honors it solely for localhost,
  127.0.0.1, ::1 and host.docker.internal and ignores anything else with a warning, so it can never
  send users' keys to another host. Never set it in production.
- Edge functions share helpers from `supabase/functions/_shared/`; keep new functions on that
  pattern (cors preflight, `requireUser`, ownership check, jsonResponse/errorResponse). Any new
  AI-calling function must call `resolveOpenAIKey(admin, user.id)` (`_shared/keys.ts`) — never a
  project secret — and route its catch block through `aiErrorResponse` (`_shared/errors.ts`).
- Worker (`worker/`): imports `supabase/functions/_shared/*` directly (never fork it). Like an Edge
  Function it uses the service role, so every job must re-verify that `job.user_id` owns the item
  (the core readers filter on `calendars.user_id`; the SQL functions re-check) and must call
  `resolveOpenAIKey(admin, job.user_id)` per job (never cache keys across jobs). Job errors are
  classified by `_shared/jobErrors.ts` with the same codes as `aiErrorResponse` (`no_openai_key`,
  `openai_error`) plus short, scrubbed messages (no raw OpenAI bodies, no keys, no em dashes).
  `DATABASE_URL` must be a direct connection or the session-mode pooler (port 5432); the
  transaction pooler (6543) has no `LISTEN` and the worker refuses it. postgres.js: pass jsonb
  params with `sql.json(value)`, not a `JSON.stringify`'d string (it gets double-encoded).
- Never write `generation_jobs` from the browser or add insert/update policies for it; add a SQL
  function instead (revoke worker-only ones from `public, anon, authenticated`). Job transitions,
  cancels and retries are never `item_edits`.
- Any JSON equality check against `jsonb` read back from Postgres (e.g. "did the content actually
  change") must compare a key-order-independent serialization (see `stableStringify` in
  `update-context/index.ts`) — plain `JSON.stringify(a) === JSON.stringify(b)` will spuriously
  differ because jsonb does not preserve insertion order.
- Schema changes: add a new file to `supabase/migrations/` (never edit the applied one) and keep
  `src/lib/types.ts` in sync. Every table needs an RLS policy scoped to the owning user.
- `ContextContent` (`src/lib/types.ts` and `supabase/functions/_shared/context.ts`, kept literally
  identical) has grown optional fields beyond the original six (company name, website URL,
  industry, USP, key messaging, content pillars, competitors, social links) to support onboarding
  extraction — new fields must stay optional so pre-existing versions remain valid, and
  `contextToPrompt` must only append them when non-empty so old-shape prompts don't change.
- `extract-website` is the only function that makes outbound (non-OpenAI) HTTP fetches; it's
  user-URL-driven, so it must stay SSRF-guarded (protocol/hostname/DNS checks on the input URL,
  every redirect hop, and every discovered link) — don't relax this to add crawl features.
- **No em dashes anywhere** (product rule): not in UI copy, not in AI-generated content. UI strings
  use periods, commas, colons or parentheses instead. AI output is covered centrally in
  `_shared/openai.ts`: `chatJSON` appends a no-dash rule to every system prompt and runs
  `stripDashes` over every string in the parsed result; `generateImage` tells the model not to put
  dashes in on-image text. Keep all AI calls going through these helpers, and keep em dashes out
  of prompt text too (models mirror the prompt's style).
- Image model: by default `generateImage` lists the user's key's models and uses the best
  `gpt-image*` one (`rankImageModels`: newest version, then Sunburst > base > Flare > mini; cached
  per key for 1h). `OPENAI_IMAGE_MODEL` pins a model instead; if it stops existing, it falls back to
  the ranked pick. Quality defaults to `high` (`OPENAI_IMAGE_QUALITY` overrides). Never hardcode a
  model ID: OpenAI retires them (gpt-image-1 was shut down 2026-10-23).
- Visual styles (visual-style-presets): the catalog lives in `supabase/functions/_shared/visualStyles.ts`
  (full art-direction specs) with a byte-identical `VISUAL_STYLE_OPTIONS` block in
  `src/lib/visualStyles.ts`; `scripts/check-shared-sync.sh` (part of `npm run lint`) fails on drift.
  Ids are persisted, so never rename one; DB columns only format-check ids, so catalog changes need
  no migration. Shared design-quality rules and the copy-budget checker are in `_shared/designRules.ts`.
- `visual_style` overrides from the per-post picker are item_edits (via `useUpdateItem`); AI
  assignments by `generate-calendar` are not. The image render uses the wireframe's recorded style,
  not the item's current style. AI learning (`update-context` distill) may only ADD brand styles.
- `item_edits` must keep being written on user edits — the learning loop depends on it. Don't
  record `status` changes as edits.
- lucide-react v1 has no brand icons; social icons are inline SVGs in
  `src/components/ui/social-icons.tsx`.
- CI: `deploy-web.yml` (lint + build + Pages) and `deploy-supabase.yml` (db push + functions
  deploy, only on `supabase/**` changes). CI does not deploy the worker, and `functions deploy`
  never deletes removed functions (delete `generate-image` once by hand, see README). Frontend env comes from repo *variables*, Supabase
  credentials from repo *secrets* (see README).
