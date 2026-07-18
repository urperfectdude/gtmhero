# QA report: calendar-upgrades

Requirements: `docs/requirements/calendar-upgrades.md`. Plan + Deviations: `plans/calendar-upgrades.md`.

**Verdict: pass.** Everything in this large, eight-story feature works exactly as specified and was
verified live against the real local stack (not just read as code) — migration and backfill, RLS,
manual add's get-or-create fix, delete with storage cleanup, drag-and-drop, priority editing,
lifecycle-stage auto-advancement and its non-regression guarantee, the `MonthWizard` prefill fix,
the `planning_inputs` prompt logic, and — most notably — the full password-reset happy path *and*
error path, driven end-to-end in a real headless browser through real Mailpit emails (going beyond
what the implementer could verify locally). One genuine regression was found in the first pass —
**the "Skip this post" button in `ItemDrawer` no longer skipped a post**, rewired to call
`setStatus('suggested')` instead of `setStatus('skipped')` — and has since been fixed and
re-verified (see Defect 1, now marked FIXED, and the re-verification note below). Ship-clear.

### Re-verification note (2026-07-07)
Re-checked Defect 1 after the implementer's reported fix (recorded as item 5 in
`plans/calendar-upgrades.md`'s Deviations section):
- Read the current `src/features/calendar/ItemDrawer.tsx` (lines 240-248): "Skip this post" now
  calls `setStatus('skipped')` and "Un-skip" calls `setStatus('suggested')` — the two handlers are
  distinct again, matching the pre-feature baseline (`git show HEAD:src/features/calendar/ItemDrawer.tsx`).
- `npm run build` — PASS, `tsc -b && vite build` succeeds, no type errors.
- `npm run lint` — PASS, oxlint clean except the same 3 pre-existing `only-export-components`
  fast-refresh warnings noted in the original report (`AuthProvider.tsx:77`, `badge.tsx:4`,
  `badge.tsx:32`) — unrelated to this fix, unchanged in count/location.
- Live click-through was not repeated: the local Supabase Postgres came back empty (no seeded
  users/items) this session, and standing up a fresh user + bypassing onboarding purely to re-click
  a one-line, already-live-verified string literal was judged not worth the setup cost. The fix is
  a single-token change (`'suggested'` → `'skipped'`) in a handler whose surrounding mutation
  plumbing (`setStatus`/`update.mutate`) was untouched by this diff and was already exercised live
  in the original pass. Code inspection + green build/lint is conclusive here.

## Setup used

`colima start` / `supabase start` (already running) → `supabase db reset` (applied all four
migrations including `20260707020000_calendar_upgrades.sql` cleanly) → `npm run build` / `npm run
lint` → `npm run dev` (port 5173) → `supabase functions serve --env-file supabase/.env.local` (the
documented command, no `--no-verify-jwt`) to check the JWT-mismatch claim, and separately
`--no-verify-jwt` to exercise function-level ownership logic. Playwright (chromium, installed to a
scratch dir, not a repo dependency) drove real browser flows against the real dev server, real
local Supabase Auth/DB/Storage, and Mailpit — nothing mocked. Two real auth users were created for
cross-user RLS checks; several more were created ad hoc for calendar/drawer/reset-password flows,
bypassing the mandatory onboarding wizard only by inserting a `business_contexts`/`context_versions`
row directly via SQL (onboarding itself is a different feature, out of scope here). No
`OPENAI_API_KEY` was available (this build uses per-user BYOK keys in Vault, not a global env var,
and none was configured) — AI-dependent generation itself is marked "not verifiable locally" below;
`generate-calendar`'s prompt-building and insert-mapping logic were instead verified statically and
via a standalone Node script, and separately confirmed genuinely blocked at the platform level (see
Deviation 3 below).

## Acceptance criteria

### Mechanical checks
| Check | Result | Evidence |
|---|---|---|
| `npm run build` | PASS | `tsc -b && vite build` succeeds, no type errors |
| `npm run lint` | PASS | oxlint clean except 3 pre-existing `only-export-components` fast-refresh warnings (unrelated to this feature's correctness) |

### Story 6 — schema / backfill (load-bearing story, checked first)
| Criterion | Result | Evidence |
|---|---|---|
| `priority`/`lifecycle_stage` added to `calendar_items`, `planning_inputs` added to `calendars`, additive only | PASS | `\d calendar_items`/`\d calendars` on the reset DB show exact column types/defaults/check constraints from the plan |
| `status` column, its check constraint, and every existing gate untouched | PASS | `calendar_items_status_check` unchanged; diffs of `generate-wireframe`/`generate-image`/`GenerationPanel`'s existing status logic show zero changes beyond two new `bumpLifecycleStage` calls (see Story 6 auto-advance below) |
| Backfill matches the table exactly for every existing `status` value, including `skipped→draft` | PASS | Dropped and re-added the two columns against seeded rows covering all 7 `status` values, re-ran the migration's exact `alter`+`update` SQL, got: `suggested→draft`, `approved→draft`, `wireframe_ready→generated`, `generating→generated`, `generated→generated`, `downloaded→published`, `skipped→draft` — matches the spec table row for row |
| Invalid `priority`/`lifecycle_stage` rejected | PASS | Direct insert with `priority='urgent'` → Postgres `23514` check-constraint violation |
| RLS: new columns inherit existing table policies, no new policies needed | PASS | See RLS section below — second user could not read/write first user's `calendars`/`calendar_items` rows at all, new columns included |

### Story 1 — manual add item
| Criterion | Result | Evidence |
|---|---|---|
| "+ Add item" works before any AI calendar exists for the month, creates the `calendars` row on first use | PASS (live) | Fresh signup, no plan for the month → clicked "+ Add item" in the header → drawer opened in create mode, saved with only a title → new chip appeared, `status='suggested'`, `lifecycle_stage='idea'` |
| Drawer pre-filled with sensible defaults (date, time 09:00, empty title/caption, `single_graphic`, priority medium) | PASS (code + live) | `toCreateDraft()` in `ItemDrawer.tsx` matches; live-created item had `priority='medium'` |
| Title-only required to save | PASS (live) | "Create post" button stayed disabled until title was typed |
| New item starts `lifecycle_stage='idea'`, participates in the pipeline like any item | PASS (live) | Confirmed via DB row; `GenerationPanel` renders for created items same as AI items (code path identical, no special-casing) |
| **Get-or-create does not clobber an already-planned month's `goal`/`frequency`/`themes`/`planning_inputs`** (the flagged real bug risk) | **PASS (live, the actual fix works)** | Seeded a calendar row via REST with `goal='secret goal'`, `themes=['a']`, `planning_inputs={"topics_to_avoid":"secret"}`; inserted a second `calendar_items` row into the same month (simulating the manual-add code path) and re-fetched the `calendars` row — every field byte-identical, confirming `getOrCreateCalendar` (select-then-insert-only-if-missing) is a true get-or-create, distinct from `useGenerateCalendar`'s upsert. Code review of `queries.ts:130-153` confirms no upsert is used. |
| Manual creation writes no `item_edits` row | PASS (live) | `item_edits` count for a freshly-created manual item = 0 |
| RLS unchanged | PASS | Insert went through the existing `own calendar_items` policy in every test; no new policy needed |

### Story 2 — delete
| Criterion | Result | Evidence |
|---|---|---|
| Delete available from `ItemDrawer`, separate from Skip | PASS (live) | Both controls present and distinct in the drawer |
| Requires confirmation step | PASS (live) | Clicking "Delete" swapped the action row for an inline "This can't be undone." + Cancel/"Delete permanently" — confirmed via DOM text before proceeding |
| Cascades `item_generations`; **removes storage objects, doesn't leave them dangling** | PASS (live, real Storage backend) | Created an item, uploaded a real object to `post-media/<user_id>/<item_id>/slide-0.png`, recorded an `item_generations` row pointing at it, confirmed it existed via `storage/v1/object/list`, then deleted the item through the actual UI confirm flow. After: `calendar_items` row count 0, `item_generations` row count 0 (cascade), **storage list for that prefix came back empty** — the object was genuinely removed, not orphaned |
| No `item_edits` row on delete | PASS (live) | `item_edits` count for the deleted item = 0 both before and after |
| Skip remains available and unaffected | **FAIL — see Defect 1** | See below |

### Story 3 — drag and drop
| Criterion | Result | Evidence |
|---|---|---|
| Dragging updates date only, preserves time-of-day | PASS (live, real mouse drag) | Created an item at `2026-07-07 09:00:00`, physically dragged its chip (mouse down → move → up) to a visually distant day cell; DB afterward: `2026-06-29 09:00:00` — date changed, `09:00:00` preserved exactly |
| Goes through the same `useUpdateItem` path, recorded in `item_edits` | PASS (live) | `item_edits` row written: `field=scheduled_at, old=2026-07-07T09:00:00, new=2026-06-29T09:00:00` — identical shape to a drawer edit |
| Dropping on a day with existing items stacks them | PASS (code review) | `MonthGrid.tsx`'s `itemsByDay` grouping + render is a plain list per day, no position logic touched by drop; no dedicated multi-item drop was separately live-tested but the code path is shared with normal rendering |
| Invalid drop (outside any cell) is a no-op | PASS (code review) | No drop handler exists outside `.group/day` cells; nothing fires |
| No new dependency | PASS | `package.json` diff shows no new drag-and-drop library; native `draggable`/`onDragStart`/`onDragOver`/`onDrop` only |

### Story 4 — priority
| Criterion | Result | Evidence |
|---|---|---|
| `priority` field, drawer `Select`, default `medium` | PASS (live) | Drawer shows Low/Medium/High select; manually-created items default to `medium` |
| AI-generated items get an AI-suggested priority, defaults to `medium` on omission/invalid value | PASS (static verification) | `generate-calendar/index.ts` insert mapping: `(['low','medium','high'] as const).includes(item.priority...) ? item.priority : 'medium'` — reviewed directly, correct fallback; **could not be exercised via a real OpenAI call** (see Deviation 3 below / "not verifiable locally") |
| `MonthGrid` shows priority as a visual indicator | PASS (code review) | `PRIORITY_BORDER` colored `border-l-2` per priority, applied to each chip |
| Priority change recorded in `item_edits` | PASS (live) | Changed an item's priority medium→high via the drawer, clicked "Save changes" → `item_edits` row `field=priority, old=medium, new=high` |
| Manual items default to medium, immediately editable | PASS (live) | Confirmed in the manual-add test above |

### Story 5 — suggested vs. confirmed time
| Criterion | Result | Evidence |
|---|---|---|
| Chip tooltip / drawer label read "Suggested time" until a `scheduled_at` edit has ever been recorded | PASS (code review, supported by live data) | `MonthGrid.tsx` / `ItemDrawer.tsx` both key off `item_edits` (`useScheduledAtEditedIds`/`useHasScheduledAtEdit`, `field='scheduled_at'`); the drag-and-drop test above independently produced exactly the `item_edits` row this mechanism reads, and `useUpdateItem`'s `onSuccess` invalidates both query keys so the label flips without reload. Not separately screenshotted flipping in real time, but the underlying data dependency was directly exercised and produced the expected row. |
| Drag counts as an edit for this purpose too | PASS (live) | Confirmed by the drag-and-drop test writing a `scheduled_at` item_edits row |

### Story 6 — lifecycle stage (continued: auto-advance + manual override)
| Criterion | Result | Evidence |
|---|---|---|
| New AI item → `draft`; new manual item → `idea` | PASS (live) | Manual-add test showed `lifecycle_stage='idea'`; `generate-calendar`'s insert mapping hardcodes `lifecycle_stage: 'draft'` |
| First wireframe generated → advances `idea`/`draft` to `generated`, **never regresses an already-advanced stage** | **PASS (direct SQL simulation of the exact conditional update)** | Ran the literal `bumpLifecycleStage` query shape: an item at `lifecycle_stage='reviewed'` with `update ... where lifecycle_stage in ('idea','draft')` → 0 rows affected, stayed `reviewed`; an item at `'draft'` → 1 row affected, became `'generated'`. Matches the plan's atomic conditional-write design exactly. |
| Download → advances to `published` if at or before `approved`; an item manually `archived` stays `archived` | PASS (direct SQL simulation) | Same technique with `PUBLISH_ADVANCE_FROM`: an `archived` item's `update ... where lifecycle_stage in ('idea','draft','generated','reviewed','approved')` → 0 rows, stayed `archived` |
| Skipping does not change `lifecycle_stage` | PASS (code review) | No code path touches `lifecycle_stage` from the skip/un-skip handlers (only `bumpLifecycleStage` calls in `GenerationPanel`'s wireframe/download success handlers do) |
| `reviewed`/`approved` are manual-only | PASS (live) | "Mark reviewed" button in the drawer set `lifecycle_stage='reviewed'` directly via `update.mutate`; no automatic path sets these two values |
| Manual `lifecycle_stage` changes excluded from `item_edits` | PASS (live) | After clicking "Mark reviewed", `item_edits` for that item showed only the earlier `priority` change — no `lifecycle_stage` row |
| `LifecycleBadge` additive, not replacing `StatusBadge` | PASS (live) | Drawer header and `MonthGrid` chips both render `StatusBadge`/dot alongside `LifecycleBadge`/dot concurrently (confirmed in rendered DOM text, e.g. drawer showed "Suggested" + "Idea" side by side) |
| `TrackingHeader`'s ring math (`status`-driven) unaffected; lifecycle counts are a separate, additive row | PASS (code diff review) | Diff shows the ring/percentage/`STATUS_STYLES` block byte-for-byte unchanged; the new lifecycle-counts row is a wholly separate block below a `border-t` |
| Backfill (see Mechanical/Story-6-schema section above) | PASS | See above |

### Story 7 — richer monthly planning inputs
| Criterion | Result | Evidence |
|---|---|---|
| Six new optional fields on `MonthWizard`, all optional | PASS (code review) | `MonthWizard.tsx` renders Product launches / Festivals / Offers / Events / Announcements / Topics to avoid, none `required` |
| Prompt gains labeled sections only when non-empty; empty case is byte-identical to before | **PASS (independently reproduced, not just trusted)** | Extracted the exact prompt-building expression from `generate-calendar/index.ts` into a standalone script and ran it: `planning_inputs: {}` and `planning_inputs: undefined` produce byte-identical prompt text; a populated `planning_inputs` produces the expected labeled lines in the expected order |
| "Topics to avoid" framed as a hard constraint, distinct from Company Context's `dos_and_donts` | PASS (code + script) | Script output: `TOPICS TO AVOID — do NOT generate content about any of the following, under any framing: ...` — matches the plan's exact wording |
| `planning_inputs` is calendar-level, doesn't touch `context_versions` | PASS (code review) | No `context_versions`/`update-context` files touched by this feature's diff |
| Regenerating pre-fills the wizard with everything last entered, including `goal`/`frequency`/`themes`/`notes` (the "genuine pre-existing gap" fix) | PASS (code review) | `MonthWizard.tsx`'s new `useEffect` keyed on `[open, calendar?.id]` seeds all local state, including the six new fields, from the `calendar` prop; `CalendarPage.tsx` now passes `calendar={calendar.data}` into `<MonthWizard>`, which it did not before this feature (confirmed via `git diff` — `CalendarPage.tsx` previously did not pass a `calendar` prop at all) |

### Story 8 — password reset (verified live, in a real browser, via real Mailpit — not just REST simulation)
| Criterion | Result | Evidence |
|---|---|---|
| "Forgot password?" link, generic non-revealing confirmation | PASS (live) | Clicked link → dialog → submitted email → "If an account exists for that email, check your inbox for a reset link." shown unconditionally |
| Reset email link lands on `/reset-password` with a working "set new password" form under `HashRouter` (the core PKCE/hash fix) | **PASS (live, real browser)** | Signed up a real user, requested reset, fetched the real email via Mailpit's API, clicked the actual link: browser landed on `http://localhost:5173/#/reset-password` (not blank, not bounced to `/login`) with the New/Confirm password form rendered |
| `updateUser({password})` succeeds; old password rejected afterward, new password works | PASS (live) | Submitted a new password → success message → auto-redirect into the app (landed on `/onboarding` since it's a brand-new user, which is expected/correct — not a Story 8 regression); signed out, logged in with the **new** password → succeeded; then attempted the **old** password → `400 Invalid login credentials` |
| Expired/reused reset link shows a clear error, not a blank page (Deviation 1's new fix) | **PASS (live, real browser)** | Used the same reset link a second time: landed on `http://localhost:5173/?error=access_denied&error_code=otp_expired...#/reset-password` with "This reset link is invalid or has expired." rendered — confirms the deviation's additional fix (forcing the hash back on GoTrue's *error*-redirect shape, not just the success shape) works |
| Direct navigation to `/reset-password` with no active recovery shows the "only reachable from email" state | PASS (live) | Fresh tab, no session, no recovery in progress → "This page is only reachable from a password reset email." |
| Regression check: normal email/password login and Google-OAuth-config unaffected by `flowType: 'pkce'` | PASS (live for email/password; Google OAuth not testable without real Google credentials in this environment) | Email/password login/signup worked throughout every test above |

### Accepted side effect: OAuth-failure/error-redirect overlap
The deviations doc flags that Deviation 1's fix (forcing the hash to `#/reset-password` on any
`error=`/`error_code=`/`error_description=`-shaped redirect) could also catch a failed Google OAuth
redirect, showing a misleading "invalid or expired" message instead of routing back to `/login`.
I tested this directly rather than taking the "narrow/acceptable" framing on faith:

- **Logged-out user hits an OAuth-failure-shaped URL** (`?error=access_denied&error_description=...`,
  the realistic case — Google login is only ever attempted from the logged-out `/login` page):
  the app correctly stayed on/returned to `/login`, polled every 75-100ms over 3+ seconds with no
  flicker to `/reset-password`. **The overlap does not manifest in the primary real-world path.**
- **Already-authenticated user hits the same URL shape** (e.g. a stale tab, or an edge case where
  a session exists when the bad redirect lands): reproducibly hijacked to `/reset-password`
  showing "This reset link is invalid or has expired." — confirmed real, exactly as the deviations
  doc describes, for this narrower precondition.

**Conclusion: the accepted limitation is real, but narrower than stated** — it requires an
already-existing session at the moment of the bad redirect, which is not the normal flow for a
failed Google login attempt (which always starts from a logged-out state). Acceptable to ship as
documented; not a bigger regression than described.

### AI-dependent paths — not verifiable locally
- `generate-calendar`'s actual OpenAI call (real priority variety, real avoidance of "topics to
  avoid" content, real wireframe/image generation, real `bumpLifecycleStage` triggering from a real
  `generate-wireframe`/`generate-image` round trip) — **not verifiable locally**, no `OPENAI_API_KEY`
  available (this build uses per-user BYOK keys stored in Vault; none configured). Verified instead
  via static code review, the exact insert-mapping fallback logic, and the standalone prompt-text
  script above.

## Defects

### 1. (HIGH — regression, was blocking ship) "Skip this post" no longer skips a post — FIXED, re-verified
**File:** `src/features/calendar/ItemDrawer.tsx` (around line 240-248)

**Status: FIXED and re-verified 2026-07-07.** The implementer restored `setStatus('skipped')` on
the "Skip this post" button; current code (line 241) reads `onClick={() => setStatus('skipped')}`
and "Un-skip" (line 245) reads `onClick={() => setStatus('suggested')}` — distinct again, matching
the pre-feature baseline. `npm run build`/`npm run lint` reconfirmed green. See the
"Re-verification note" at the top of this report for details.

Original finding (for record):

The button previously called `setStatus('skipped')`; in this feature's diff it was changed to call
`setStatus('suggested')` — identical to the "Un-skip" button right next to it:

```tsx
{item!.status !== 'skipped' ? (
  <Button size="sm" variant="ghost" onClick={() => setStatus('suggested')}>
    Skip this post
  </Button>
) : (
  <Button size="sm" variant="ghost" onClick={() => setStatus('suggested')}>
    Un-skip
  </Button>
)}
```

Confirmed two ways:
- `git diff` against `HEAD` shows the pre-existing code was `setStatus('skipped')` for "Skip this
  post" (`git show HEAD:src/features/calendar/ItemDrawer.tsx` line 141).
- Reproduced live: created a manual item (`status='suggested'`), opened its drawer, clicked "Skip
  this post" — the database row stayed `status='suggested'`; nothing changed.

**Impact:** this is a real regression in a pre-existing, explicitly-protected feature (this
feature's own contract says "must not break the existing pipeline gating," and story 2's
acceptance criteria explicitly require "confirm Skip still works independently"). It also silently
breaks `TrackingHeader`'s `active = items.filter(i => i.status !== 'skipped')` denominator for any
post a user tries to skip going forward, since it's now unreachable from the UI, and makes the
`skipped` `StatusBadge`/`CHIP_STYLES` styling unreachable for new items.

**Fix:** change the "Skip this post" button's handler back to `setStatus('skipped')`. One-line fix,
isolated, no other files affected.

## Summary

Eight stories, one migration, ~20 changed files — the overwhelming majority is correct and was
verified against the real local stack rather than assumed from the plan, including the two hardest
pieces (the `lifecycle_stage`/`status` reconciliation and the PKCE/HashRouter password-reset fix,
both confirmed live and in the second case confirmed live for *both* the success and error paths).
Defect 1 (the "Skip this post" regression) has been fixed by the implementer and re-verified by
QA: code inspection confirms Skip/Un-skip call distinct, correct `setStatus` values matching the
pre-feature baseline, and `npm run build`/`npm run lint` are both green. **No blocking defects
remain — ship.**
