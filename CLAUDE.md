# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

gtmhero — AI content calendar. New users are hard-gated into a mandatory onboarding wizard
(no exit) until they approve a business context v1 — optionally AI-drafted from their website via
a server-side crawl, or filled in manually. User sets a monthly goal/frequency/themes; OpenAI
generates the month's posts; each post goes through an **ASCII wireframe approval stage** before
`gpt-image-1` renders downloadable graphics. v1 is download-only (social publishing icons are
disabled with "coming soon" tooltips; video format is "coming soon").

Fixed stack decisions (do not substitute): **OpenAI** for all AI calls, **Supabase** for
DB/Auth/Storage/Edge Functions, **GitHub** Pages + Actions for hosting/CI.

## SDLC workflow

Non-trivial features go through the `/sdlc` skill, which chains the project subagents
(`.claude/agents/`): requirements-analyst → solution-architect → implementer → qa-verifier →
release-manager. Artifacts live in separate folders: requirements in `docs/requirements/`,
implementation plans in `plans/`, QA reports in `docs/qa/` — one kebab-case slug per feature
across all three. Trivial fixes skip the cycle.

## Commands

- `npm run dev` — Vite dev server (needs `.env.local`, see `.env.example`)
- `npm run build` — typecheck (`tsc -b`) + production build; run this before committing
- `npm run lint` — oxlint (not eslint)
- `supabase start` / `supabase stop` — local Supabase stack (Docker via colima: `colima start` first)
- `supabase functions serve --no-verify-jwt --env-file supabase/.env.local` — run Edge Functions locally (file must define `OPENAI_API_KEY`; `--no-verify-jwt` needed because the local gateway rejects the CLI's ES256 JWTs — functions do their own auth)
- `supabase db push` — apply `supabase/migrations/` to the linked project
- There are no tests yet.

## Architecture

Static React SPA (GitHub Pages) + Supabase backend. The browser talks to Postgres directly via
`supabase-js` with the anon key — **RLS is the only security boundary** for direct table access.
Anything needing the OpenAI key runs in Deno Edge Functions (`supabase/functions/`), which use the
service-role key and therefore must verify JWT + row ownership themselves (see existing functions).

Data flow for a post: `calendars` row upserted by the frontend → `generate-calendar` fn fills
`calendar_items` → `generate-wireframe` fn writes ASCII attempts to `item_generations`
(kind='wireframe') → user approves → `generate-image` fn renders PNGs to the private `post-media`
bucket and records `item_generations` (kind='image'). `is_selected` marks the active attempt per
slide; every regeneration bumps `attempt_no` and keeps history.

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
gate — never let this check fail open. The wizard (`OnboardingWizard.tsx`) holds its draft in
local React state only (nothing persisted pre-approval) and can optionally call the
`extract-website` Edge Function to crawl the user's site (SSRF-guarded, static HTML only,
homepage + up to 5 same-domain pages) and draft a `ContextContent` via `chatJSON`; approval saves
through the existing `update-context` function with `source: 'user_edit'` — no dedicated
onboarding source or table.

Key frontend locations: pages in `src/pages/` (including `OnboardingPage.tsx`), calendar feature
(grid, wizard, drawer, generation panel, TanStack Query hooks) in `src/features/calendar/`,
onboarding feature (wizard, gate query, `extract-website` invocation) in `src/features/onboarding/`,
UI primitives in `src/components/ui/` (hand-rolled, no shadcn CLI), domain types mirroring the
schema in `src/lib/types.ts`. Edge function invocation goes through `invokeFunction` in
`src/lib/api.ts`.

## Conventions and gotchas

- Routing is **HashRouter** (GitHub Pages has no SPA fallback). Vite `base` comes from
  `VITE_BASE_PATH` (set by CI to `/<repo>/`).
- `calendar_items.scheduled_at` is `timestamp` **without** time zone on purpose — posting times
  are wall-clock. Don't "fix" it to timestamptz.
- OpenAI model IDs live in `supabase/functions/_shared/openai.ts`, overridable via
  `OPENAI_CHAT_MODEL` / `OPENAI_IMAGE_MODEL` / `OPENAI_IMAGE_QUALITY` secrets.
- Edge functions share helpers from `supabase/functions/_shared/`; keep new functions on that
  pattern (cors preflight, `requireUser`, ownership check, jsonResponse/errorResponse).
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
- `item_edits` must keep being written on user edits — the learning loop depends on it. Don't
  record `status` changes as edits.
- lucide-react v1 has no brand icons; social icons are inline SVGs in
  `src/components/ui/social-icons.tsx`.
- CI: `deploy-web.yml` (lint + build + Pages) and `deploy-supabase.yml` (db push + functions
  deploy, only on `supabase/**` changes). Frontend env comes from repo *variables*, Supabase
  credentials from repo *secrets* (see README).
