# QA report: onboarding-website-extraction

Verified 2026-07-06 against `docs/requirements/onboarding-website-extraction.md`
(plan + deviations: `plans/onboarding-website-extraction.md`).

**Verdict: pass with notes.** All acceptance criteria that are verifiable on the local stack
pass. The OpenAI-dependent criteria could not be exercised because `supabase/.env.local`
carries a placeholder `OPENAI_API_KEY`; those are marked NOT-VERIFIABLE below (verified up to
the OpenAI call boundary and by code inspection, never faked). One low-severity defect noted;
nothing blocks release, but the AI paths need one manual pass with a real key before/after deploy.

## How it was verified

- Mechanical: `npm run build` (tsc + vite) and `npm run lint` — both clean (two pre-existing
  fast-refresh warnings in untouched files: `badge.tsx`, `AuthProvider.tsx`).
- Local stack: colima + `supabase start`, `supabase functions serve --no-verify-jwt --env-file
  supabase/.env.local` (the `--no-verify-jwt` flag is the documented local-gateway workaround from
  commit abd3e0a; `requireUser` inside the functions still enforces auth — confirmed by 401s below),
  `npm run dev`.
- Function-level: curl against `extract-website` and `update-context` with real user JWTs.
- Browser-level: 26 headless-Chromium (playwright-core) checks driving the real UI across four
  users — a fresh user (manual path), a fresh user (extraction-failure path), a user created
  mid-run (save flow), and the pre-existing old-shape user. All 26 passed.
- DB-level: rows inspected via psql in the `supabase_db_gtmhero` container after every flow.

Test users: `smoke@test.local` (pre-existing old-shape context v1), `smoke2@test.local` /
`qa-flow@test.local` (fresh, completed onboarding during QA), `qa-new@test.local` (API-level save),
`qa-fail@test.local` (failure path, never saved).

## Story 1 — new users are routed into onboarding

| Criterion | Result | Evidence |
| --- | --- | --- |
| No `current_version_id` (or no `business_contexts` row) → redirected to onboarding on app entry | PASS | Fresh user login landed on `#/onboarding` (browser check A1); REST gate query returns 0 rows for a user with no `business_contexts` row → hook resolves `null` → redirect |
| User with a current version goes straight to the app — no wizard, no flicker | PASS | `smoke@test.local` landed on `#/` (C1); recorded navigation hashes `["#/","#/","#/login","#/login","#/","#/"]` contain no `#/onboarding` (C2); no calendar render for the new user before redirect (A2) |
| Wizard reachable only when signed in; deep-link with completed context bounces to calendar | PASS | `OnboardingPage` redirects signed-out users to `/login` (code); deep-link `#/onboarding` with context bounced to `#/` for both a just-onboarded user (A13) and the existing user (C3) |
| Loading state while the "has context?" check runs, not a wrong page | PASS | AppLayout renders the "Loading…" screen while `session && contextVersion.isLoading`; no calendar content observed pre-redirect (A2). See defect D1 for the query-*error* edge case |
| Works under HashRouter, no server redirects | PASS | All redirects observed as hash navigation on the Vite dev server; `#/` and `#/context` deep-links both bounced to `#/onboarding` for the ungated user (A3, A4) |

## Story 2 — wizard collects business basics

| Criterion | Result | Evidence |
| --- | --- | --- |
| Fields collected: company name, website URL, industry, audience, products/services, brand tone, competitors (opt), social links (opt) | PASS | All 14 fields present on the review step (REVIEW_FIELDS), same order as ContextPage |
| Company name required; competitors/social links/website optional; extracted fields non-empty before save | PASS | "Save & finish" disabled with required fields empty (A9), enabled after company name + industry + description + audience + tone + offerings filled (A11); competitors/social/USP/messaging/pillars/brand colors/dos & don'ts labeled "(optional)" and not enforced |
| Website URL validated for shape before extraction is offered; invalid input → inline error, not a failed crawl | PASS | "not a url" → inline error on step 1, no network call, stays on step 1 (A5, A6); scheme-less `example.com` normalized to `https://` |
| Social links are plain URLs, context only — no OAuth/publishing | PASS | Stored as newline-joined strings in `content.social_links`; no OAuth code anywhere in the diff; social icons untouched |
| Matches existing UI conventions | PASS | Wizard reuses `Button`/`Input`/`Textarea`/`FieldGroup` from `src/components/ui/`, card + step-indicator layout |

## Story 3 — AI extracts a draft profile

| Criterion | Result | Evidence |
| --- | --- | --- |
| Extraction triggered explicitly, not on keystroke | PASS | Only the "Analyze my website" button calls `useExtractWebsite` (B-flow observed) |
| Server-side crawl in an Edge Function on the `_shared` pattern (CORS, `requireUser`, JSON) | PASS | `extract-website` served and exercised; no `Authorization` header → `{"error":"Unauthorized"}` 401; garbage JWT → 401; OPTIONS preflight handled (code) |
| Homepage + up to 5 important same-domain pages, page cap + timeout, off-domain never followed | PASS (crawl) | `supabase.com` crawl completed within budget and reached the OpenAI call; `pickImportantLinks` keeps same-host (±www) only and every discovered link is re-vetted through `validateTarget` before fetch (code + live crawl) |
| OpenAI drafts mission/products/services/audience/voice/USP/messaging/pillars (+company name, industry) | NOT-VERIFIABLE | Placeholder `OPENAI_API_KEY`. Crawl→prompt→`chatJSON` pipeline confirmed live: response was `OpenAI chat failed (401): Incorrect API key provided: sk-REPLA*E-ME` [500] — i.e. everything up to the model call works. Prompt/merge code matches the plan (deterministic `website_url` + `social_links`; `dos_and_donts`/`competitors` forced empty) |
| Draft shown field-by-field; nothing persisted at this point | PASS (persistence) / NOT-VERIFIABLE (pre-fill render) | After the crawl + all probes: 0 `business_contexts`, 0 `context_versions` rows for the calling user. Pre-filled review render needs a real key; code applies the draft into local form state only |
| Progress state while crawling; cancel/skip available while it runs | PASS | "Reading your website… up to ~30 seconds" panel with spinner; Cancel clicked mid-flight dropped immediately to review (B5); late results discarded via `runId` guard (code) |
| Failures (unreachable, non-HTML, JS-only) → friendly error, manual path, typed values preserved, never blocks onboarding | PASS | curl: unreachable DNS → 422 "We could not find that website"; `robots.txt` (non-HTML) → 422 "We could not read that website…"; <300 chars text → 422 (code). Browser: friendly amber error + "Try again" (B2, B3); Skip preserved `Fail Co` + typed URL into the review form (B4); manual completion possible after failure |
| Re-run replaces draft; warn if edited fields would be overwritten | NOT-VERIFIABLE (needs a real draft) | Deviation 1 (confirm at click time) accepted; `hasDraft`/`dirtySinceDraft` + `window.confirm` logic verified by inspection; "Re-analyze website" shortcut present on review step |

SSRF guard (all via curl, all rejected with 400 before any fetch):
`http://localhost:54321`, `http://127.0.0.1:80/`, `http://[::1]/`, `http://10.0.0.1`,
`http://169.254.169.254/`, `http://192.168.1.1:443`, `http://foo.local`, `http://intranet`
(single-label), `http://example.com:8080` (non-standard port), `ftp://example.com`, and
`http://localtest.me` (public hostname whose DNS resolves to 127.0.0.1 — caught by the
`Deno.resolveDns` check). Empty URL → 400 "url is required". See note N3 on residual DNS-rebinding risk.

## Story 4 — review, edit, approve before anything is saved

| Criterion | Result | Evidence |
| --- | --- | --- |
| Every extracted field editable inline; edits win | PASS | All 14 review fields are controlled inputs; user-typed company name/URL win over draft values in `applyDraft` (code); typed values survived the failure path (B4) |
| Single approval creates one `context_versions` row (v1) via existing versioning; pointer updated | PASS | API save for `qa-new`: response `version_no: 1`, DB shows `source=user_edit`, `business_contexts.current_version_id` = new version id; browser saves for `smoke2`/`qa-flow` produced exactly one v1 each |
| Abandoning saves nothing; on return user is routed back into onboarding | PASS | Reload mid-wizard → back at onboarding step 1, empty draft (A10); `qa-fail` (analyzed, skipped, never saved) has 0 versions and no current pointer — still gated |
| `change_summary` reflects origin | PASS | With URL: `Initial context created during onboarding from supabase.com.`; manual: `Initial context created during onboarding (entered manually).` — both verbatim in DB (`update-context` initial-save branch uses the note with no OpenAI call) |
| After approval user lands on calendar; Context page shows v1 fully populated | PASS | Landed on `#/` after save (A12); `#/context` shows saved company name and history entry with the onboarding summary (A14, A15) |

RLS spot-check: each user sees only their own `business_contexts` row via REST; user A querying
user B's `context_versions` id returns `[]`.

## Story 5 — manual path

| Criterion | Result | Evidence |
| --- | --- | --- |
| Extraction step skippable; skipping → same review form with empty AI fields | PASS | Empty URL skips step 2 entirely (A7); explicit "Skip — fill in manually" from step 2 also lands on review (B4) |
| Same approval semantics | PASS | Manual saves produced identical v1 rows (`user_edit`, "entered manually" summary) |

## Story 6 — existing users and Context page keep working

| Criterion | Result | Evidence |
| --- | --- | --- |
| Old-shape versions load, render, generate; missing fields treated as empty | PASS | `smoke@test.local`'s six-key v1 renders: description populated, all 8 new fields blank, no crash (C4–C6); `{ ...EMPTY_CONTEXT, ...content }` spread covers missing keys |
| Context page saves still produce `user_edit` versions with AI summaries; distill unaffected | NOT-VERIFIABLE (AI summary/distill) / PASS (code) | Both branches call `chatJSON` — needs a real key. Diff shows no behavioral change to `update-context` beyond the distill prompt now naming the new JSON keys (with "echo unchanged fields verbatim" instruction); `item_edits` recording untouched |
| Generation prompts work with both shapes | PASS (source-level) | Executed the real `contextToPrompt` source: old six-key shape produces a **byte-identical** legacy prompt; new fields appended only when non-empty (blank/whitespace skipped); `generate-calendar` and `generate-wireframe` consume it unchanged. See note N2 on `generate-image` |

## Defects (by severity)

**D1 (low) — onboarding gate fails open if the gate query errors.**
`src/components/AppLayout.tsx`: when `useCurrentContextVersionId()` ends in an *error* state
(e.g. backend unreachable after the single retry), the component neither shows "Loading…" nor
redirects — it falls through and renders the app shell for a user who may have no context.
Symmetrically, `src/pages/OnboardingPage.tsx` renders the wizard on query error for a user who
*has* a context; completing it would append a v2 labeled "Initial context created during
onboarding…". Only reachable on transient network/backend failure; suggest treating
`isError` like the loading state (or showing a retry screen). Not release-blocking.

## Notes (no action required to ship)

- **N1 — AI paths need one manual pass with a real `OPENAI_API_KEY`:** extraction drafting +
  review pre-fill + re-run overwrite confirm, ContextPage AI change summaries, "Learn from my
  edits" distill, and end-to-end generation pickup. Everything up to the OpenAI boundary was
  exercised for real (the crawl produced a live OpenAI 401 for the placeholder key).
- **N2 — plan inaccuracy, not a code defect:** the plan claims all four generation functions
  consume context via `contextToPrompt`; `generate-image` actually builds its brand-style line
  from `brand_colors`/`tone`/`business_description` directly (pre-existing). Back-compat holds;
  new fields simply don't enrich image prompts.
- **N3 — residual SSRF risk (accepted design):** the guard resolves DNS then fetches, leaving a
  resolve-vs-fetch (DNS-rebinding) window. This matches the planned design; all static probes and
  a private-resolving hostname are correctly rejected.
- **N4 — local-only:** the functions gateway rejects the CLI's ES256 JWTs, so local verification
  requires `supabase functions serve --no-verify-jwt` (pre-existing, documented in abd3e0a);
  function-level auth via `requireUser` was confirmed intact (401s without/with bad JWT).
