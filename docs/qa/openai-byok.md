# QA report: openai-byok

Requirements: `docs/requirements/openai-byok.md`. Plan + Deviations: `plans/openai-byok.md`.

**Verdict: pass with notes.** Core BYOK mechanism, security model, onboarding gate, Settings
CRUD, and reactive gating all work as specified and were exercised end to end (backend via curl
against the local stack, frontend via a headless Playwright browser against `npm run dev`). One
real defect was found and confirmed live in the browser (context-save "unchanged" short-circuit
never actually short-circuits, so it's gated when it shouldn't be) — pre-existing logic, not
introduced by this feature, but it directly breaks one of this feature's own acceptance criteria
and should be fixed before/soon after shipping. No OpenAI key was available in this environment, so
true generation success (a real valid key all the way through) could not be exercised — this is
called out per criterion below rather than faked.

## Setup used

`colima start` (already running) → `supabase start` (already running) → `supabase db reset`
(applied `20260706120000_openai_keys.sql` cleanly) → `supabase functions serve --no-verify-jwt
--env-file supabase/.env.local` → `npm run dev` (port 5173). Browser flows driven with Playwright
(chromium, installed to a scratch dir since not a repo dependency) against the real dev server and
real local Supabase/Edge Functions — not mocked. Two real auth users were created via signup for
cross-user RLS checks. `OPENAI_API_KEY` is intentionally absent everywhere (that's the point of this
feature); no real OpenAI key was available, so genuine end-to-end generation success is untested —
called out explicitly below, never assumed to pass.

## Acceptance criteria

### Story 1 — user adds their own OpenAI API key
| Criterion | Result | Evidence |
|---|---|---|
| Settings area reachable from main nav | PASS | Nav shows Calendar / Business Context / Settings for both new and existing users (screenshots `61-settings-no-key.png`, `71-settings-with-key.png`) |
| Paste key, save | PASS | Settings form + onboarding step 2 form both submit via `useSaveOpenAIKey` → `save-openai-key` function |
| Never redisplayed in plaintext; masked "ending in ****abcd" | PASS | After DB-level key insert, Settings/onboarding showed `Key saved, ending in ****abcd`/`****wxyz`/`****1234` in every case; grepped rendered page text for the raw fake key string — never present |
| Persists for subsequent Edge Function calls | PASS | `resolveOpenAIKey` reads the same Vault-backed row; confirmed a garbage-but-saved key reached the real OpenAI API from `generate-calendar` (see Story 6) |
| Immediate feedback: success or clear error | PASS | Invalid key → inline red text under the field within ~1-2s; screenshot `13-invalid-key-error.png` |

### Story 2 — validation before committing
| Criterion | Result | Evidence |
|---|---|---|
| One lightweight `GET /v1/models` call before persisting | PASS (code) | `supabase/functions/save-openai-key/index.ts:32` |
| 401/403 → rejected, clear message, nothing stored | PASS | `curl` with `sk-not-a-real-key...` → `422 {"error":"This key doesn't look valid — check for typos or an extra space.","code":"invalid_key"}`; confirmed `openai_keys` had 0 rows afterward |
| Transient/network failure → distinct retryable error | PASS (code review only) | `save-openai-key/index.ts:35-41` catches the `fetch` throw and returns `502`/`validation_failed` distinctly from `invalid_key`; not exercised live (would require breaking outbound DNS/network mid-test) — code path is straightforward and low-risk |
| Validate+save is one action | PASS | Single "Save & validate" button, no separate test step, in both Settings and onboarding |

### Story 3 — update/remove key
| Criterion | Result | Evidence |
|---|---|---|
| Replace follows same validate-then-save path, old key fully overwritten | PASS | Settings "Replace key" opens an empty (never pre-filled) password input; submitting an invalid key while replacing showed the inline error and the DB row's `last_four` was unchanged (`141`-`144` screenshots; SQL check confirmed `last_four='1234'` untouched after a failed replace attempt) |
| Remove is a distinct, explicit action with a "what this means" message | PASS | Clicking "Remove key" opens a confirm `Dialog` reading "Removing your key means no AI generation will work until you add a new one. Your calendars, items, generations, and business context are not affected." (screenshot `81-remove-confirm-dialog.png`) |
| Remove never deletes existing content | PASS | SQL before/after: `context_versions` count for the user stayed at 1 across add/remove cycles |

### Story 4 — mandatory onboarding key step
| Criterion | Result | Evidence |
|---|---|---|
| New required step inserted before "Analyze my website" | PASS | Step indicator shows `Basics → OpenAI key → Analyze → Review & approve`; screenshot `02-after-signup-submit.png` |
| Wizard cannot complete without a validated key (hard gate) | PASS | `Continue` button on step 2 confirmed `disabled` via `isDisabled()` both before any attempt and after an invalid-key attempt; only became enabled once a DB-level key row existed (`Continue enabled now: true`, screenshot `21-step2-with-key-on-file.png`) |
| Manual path (no website) still requires the key step first | PASS | Signed up fresh, entered only a company name (no URL), `Continue` from Basics still landed on the OpenAI-key step, not Analyze |
| Website path also requires the key step first, before Analyze | PASS | Separate fresh signup with a website URL entered — `Continue` from Basics still landed on the OpenAI-key step (not skipped to Analyze); confirmed step 2 renders `OpenAI API key` heading in both cases |
| Existing users not retroactively sent through onboarding | PASS | See Story 5 |

Full new-user manual-path run completed end to end: Basics → key step (invalid key rejected inline,
`Continue` stayed disabled) → DB-level key inserted to simulate a validated key → masked badge
appeared, `Continue` enabled → skipped Analyze (no website) → Review (filled required fields) →
"Save & finish" → landed on `/` (Calendar). SQL confirmed **exactly one** `openai_keys` row and one
`context_versions` row (`source: user_edit`, non-AI first-save path) for that user.

### Story 5 — consistent "no key" experience for existing users
| Criterion | Result | Evidence |
|---|---|---|
| Existing user (context already exists, no key) lands straight on Calendar, no onboarding | PASS | Logged in as a user with an existing `context_versions` row and no `openai_keys` row → landed on `/` directly; onboarding wizard text absent |
| Calendar generation (MonthWizard) — consistent message + Settings link | PASS (backend contract verified; UI verified by code parity, see note) | `curl` to `generate-calendar` with no key → `422 {"error":"Add your OpenAI API key in Settings to generate content.","code":"no_openai_key"}`. `MonthWizard.tsx` renders `isNoOpenAIKeyError(generate.error) ? <OpenAIKeyGateBanner/> : ...` — identical pattern to GenerationPanel/ContextPage, both of which *were* clicked through live (below) and rendered the banner correctly for the same error shape. I attempted to force-click the proactively-disabled button open via DOM manipulation in Playwright to get a literal screenshot of this exact banner in the dialog, but the disabled state kept getting restored by React re-renders before the click landed — this is a test-harness limitation (ironically caused by the proactive-disable nice-to-have working correctly), not a product defect |
| Wireframe generation/regeneration — same banner | PASS | Clicked "Regenerate wireframe" on an approved-wireframe item with no key on file → banner "Add your OpenAI API key in Settings to generate content." with working "Go to Settings" link rendered inline in the drawer (screenshot `111-gen-panel-gate-wireframe.png`) |
| Image generation/regeneration — same banner | PASS | Clicked "Approve → Generate graphic" with no key on file → same banner rendered |
| Context "Save new version" (change-summary) — same banner | PASS | Edited a context field, clicked "Save new version" with no key → banner rendered (screenshot `123-context-save-with-changes.png`) |
| Context "Learn from my edits" (distill) — same banner | PARTIAL — precondition, not key, fires first | With zero `item_edits` rows, distill correctly returns "No user edits to learn from yet." (422, no key involved) before ever reaching `resolveOpenAIKey` — this matches the code's precondition-before-key-check ordering and is not a defect, but it means the *key-gated* distill path itself (edits exist, no key) was not directly observed in this pass; the code (`update-context/index.ts:36-45`) resolves the key inside the same `if (body.distill)` branch used by the verified change-summary branch, so the mechanism is the same, just not independently exercised with edits present |
| Proactive disable of Generate button (nice-to-have) | PASS | Both "Plan this month" instances (header + empty-state CTA, per Deviation 3) confirmed `disabled=true` via `isDisabled()` for a no-key existing user, and `disabled=false` once a key was added — matches Deviation 3's claim of covering both buttons |
| `update-context` non-AI paths stay ungated | **FAIL — see Defect 1** | First-ever save (no `current.content`) correctly bypasses key resolution and succeeds with no key (verified via curl and via onboarding's `finish()`, which is exactly this path). But the "unchanged content" short-circuit **does not fire** in real usage — see Defect 1 below — so a keyless user hitting "Save new version" with zero edits gets gated instead of "No changes to save." |

### Story 6 — every AI-calling function uses the caller's own key
| Criterion | Result | Evidence |
|---|---|---|
| No function reads a project-wide `OPENAI_API_KEY` to serve a request | PASS | `grep -rn OPENAI_API_KEY` across `src/`, `supabase/functions/` returns zero code hits — only docs/plans mention it historically. `_shared/openai.ts` takes `apiKey` as a parameter, no module-level secret read |
| Model overrides (`OPENAI_CHAT_MODEL`/`OPENAI_IMAGE_MODEL`/`OPENAI_IMAGE_QUALITY`) unaffected | PASS | Untouched constants in `_shared/openai.ts`, still env-driven |
| Shared key removed with no fallback | PASS | `supabase/.env.local` has no `OPENAI_API_KEY` line; functions never read it |
| Own-key errors surfaced distinctly from "no key" | PASS | Inserted a garbage-but-present key directly into Vault (simulating "valid at save time, later revoked"), then called `generate-calendar` → real network call to OpenAI, real `401` from OpenAI, surfaced as `502 {"error":"Your OpenAI account returned an error: OpenAI chat failed (401): ...","code":"openai_error"}` — distinct status, code, and message from the `422`/`no_openai_key` case. This is the strongest available proof the wiring is correct end-to-end short of a valid key |
| All five functions gate correctly with no key | PASS | Verified `generate-calendar`, `generate-wireframe`, `generate-image` (both with and without a precondition-blocking missing wireframe — see Deviation 1 below), `update-context` (distill and change-summary branches), `extract-website` — every one returned `422`/`no_openai_key` with no key on file (except where a cheaper precondition legitimately fires first, matching Deviation 1's stated rationale) |
| True generation success with a real key | **NOT VERIFIABLE LOCALLY** | No `OPENAI_API_KEY`/real key available in this environment. The garbage-key test above proves the request reaches OpenAI's API correctly (real 401 came back), which is as close to "proof of correct wiring" as is possible without a funded OpenAI account |

### Story 7 — billing expectation-setting copy
| Criterion | Result | Evidence |
|---|---|---|
| Settings shows plain-language billing note with pricing/usage links | PASS | "GTM Hero uses your own OpenAI account for every AI generation (calendar planning, wireframes, graphics, context summaries) — usage is billed directly to you." with working links to `platform.openai.com/usage` and `openai.com/api/pricing` (screenshot `61-settings-no-key.png`) |
| Same note (shortened) appears in onboarding | PASS | Step 2 shows a one-line version with a usage-dashboard link (screenshot `02-after-signup-submit.png` step indicator; content confirmed in `12-step2-key.png`) |

## Security / RLS verification

| Check | Result | Evidence |
|---|---|---|
| `anon`/`authenticated` cannot `EXECUTE` `get_decrypted_openai_key`/`set_openai_key`/`remove_openai_key` | PASS | `has_function_privilege` for all three: `anon=f, authenticated=f, service_role=t` |
| `anon`/`authenticated` cannot `SELECT` `vault.decrypted_secrets`/`vault.secrets` | PASS | `SET ROLE authenticated`/`anon` + direct `select` → `ERROR: permission denied for schema vault` (both roles) |
| `openai_keys` table: no INSERT/UPDATE/DELETE policy for `authenticated`, despite table-level GRANTs existing | PASS | `SET ROLE authenticated` + `INSERT` → `ERROR: new row violates row-level security policy for table "openai_keys"` — confirms RLS blocks writes even though `information_schema.role_table_grants` shows `authenticated` holds table-level INSERT/UPDATE/DELETE grants (Supabase's default schema grants) |
| Cross-user isolation: user A cannot read user B's `openai_keys` metadata row | PASS | Created a second real auth user; queried `openai_keys` via PostgREST with that user's own JWT → `[]` (empty), while user A's own JWT correctly returned their one row |
| Plaintext key never reachable via anon-key client under a correct RLS setup | PASS | Combination of the above three checks |

## Defects

**Defect 1 (Medium) — `update-context`'s "unchanged content" short-circuit never actually fires,
so a no-op context save is incorrectly key-gated.**

`supabase/functions/update-context/index.ts:54` compares
`JSON.stringify(current.content) === JSON.stringify(newContent)` to decide whether to skip the
AI change-summary call. `current.content` comes back from Postgres `jsonb`, which does **not**
preserve the original key insertion order (confirmed via `select content from context_versions`:
stored order was `usp, tone, audience, industry, offerings, competitors, website_url,
brand_colors, company_name, social_links, dos_and_donts, key_messaging, content_pillars,
business_description` — alphabetized-ish, not the field order the frontend uses).
`ContextPage.tsx`'s form state is seeded via `{ ...EMPTY_CONTEXT, ...currentVersion.content }`,
so it always carries `EMPTY_CONTEXT`'s literal declaration order (`business_description` first,
per `src/lib/types.ts:34-49`). These two orders never match, so `JSON.stringify` inequality is
essentially guaranteed even when the *content* is identical — the "unchanged" branch is
unreachable in practice through the real UI.

Reproduced live: as an existing user with no OpenAI key, opened Business Context, made **no**
edits, clicked "Save new version" → got the "Add your OpenAI API key in Settings to generate
content." gate banner instead of "No changes to save." (screenshot
`122-context-save-no-changes.png`). This directly contradicts the requirements doc's story 5 last
bullet ("`update-context`'s non-AI paths ... are unaffected by key gating — only the AI-calling
paths ... are gated") and the plan's own explicit verification step ("`update-context` **without**
a key, called with... identical `content` (unchanged) → succeeds normally, no `no_openai_key`
error — confirms the non-AI paths stay ungated").

This line of code predates this feature (present unchanged since commit `a98b854`, before the BYOK
diff), so it is not a regression introduced by this PR — but it is squarely relevant to this
feature's own gating-consistency claim: every keyless user who edits nothing and clicks "Save new
version" is gated when they shouldn't be, and (once a key exists) burns an unnecessary OpenAI
call generating a change-summary for a no-op save. Suggested fix: compare on a stable
representation (e.g. sort object keys before `JSON.stringify`, or do a deep-equal that's
order-independent) rather than raw `JSON.stringify` equality.

## Mechanical checks

- `npm run build` — clean (`tsc -b && vite build`, no errors; pre-existing chunk-size warning only).
- `npm run lint` (oxlint) — clean; only two pre-existing `react(only-export-components)` warnings
  in `badge.tsx`/`AuthProvider.tsx`, unrelated to this feature.
- `grep -rn OPENAI_API_KEY` outside docs/plans — zero code hits.

## Notes / limitations

- No real OpenAI API key was available in this environment (per task constraints). True
  generate-success paths (calendar plan, wireframe text, image bytes, extraction draft, distill
  content) were not exercised with a working key — the garbage-key test (real `401` surfaced as a
  distinct `502`/`openai_error`) is the strongest available proxy that the request pipeline up to
  the OpenAI call is wired correctly.
- The distill *key-gated* path (edits present, no key) was not independently observed live because
  no `item_edits` existed for the test account in this pass; the precondition check ("No user edits
  to learn from yet") correctly fired first, which is itself correct behavior, but leaves that one
  specific combination unobserved. Low risk given the identical code pattern to the verified
  change-summary branch in the same function.
- MonthWizard's gate banner was confirmed via its backend contract (curl) and via code parity with
  two sibling components that were fully click-tested live; a literal screenshot of the banner
  inside the MonthWizard dialog itself was not obtained because forcing the proactively-disabled
  button open via DOM manipulation in headless Chromium proved unreliable (React kept restoring
  the disabled state before the click registered) — a test-harness limitation, not a product issue.
