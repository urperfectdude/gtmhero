# Calendar Upgrades

Feature slug: `calendar-upgrades` (PRD §5/§6, delivery plan item 3)

## Problem / goal

In the user's words (PRD §5/§6): monthly planning should take "product launches, festivals,
offers, events, important announcements, topics to avoid, custom notes" as inputs, and the
generated calendar should have a "Priority" and a "Suggested Time" per item; the calendar view
should support "drag & drop, change dates/topics/captions, delete, add manually"; and every item
should carry a full status lifecycle "Idea → Draft → Generated → Reviewed → Approved → Published →
Archived, with visual indicators." Separately, PRD §1 requires signup/login/logout/**reset
password**.

Today's build (per the delivery-plan note in `docs/PRD.md`) already ships AI-generated calendars,
per-item editing (title/caption/hashtags/date/time/format) with the `item_edits` learning loop, and
a wireframe→image generation pipeline gated by a narrower, mechanical `calendar_items.status`
(`suggested → approved → wireframe_ready → generating → generated → downloaded`, plus `skipped`).
Password reset is missing entirely (only signup/login/Google OAuth exist). This feature closes the
remaining gaps without breaking the pipeline gating that already works. It bundles several small
independent items (manual add, delete, drag & drop, priority, monthly-input fields, password reset)
plus one genuinely hard design problem: reconciling the PRD's user-facing content lifecycle with
the existing generation-pipeline `status` column.

## User stories

### 1. User manually adds a calendar item (not just AI-generated)

As a user, I can add a post to the calendar myself instead of only relying on AI generation.

Acceptance criteria:
- An "Add item" affordance is available on the calendar view (e.g. a button in the month header,
  and/or a `+` affordance on hovering an empty day cell in `MonthGrid`) and works even before any
  AI calendar has been generated for the month (creates the `calendars` row on first use, same
  upsert pattern `useGenerateCalendar` already uses, but without invoking `generate-calendar`).
- Opens the same drawer UI used for editing (`ItemDrawer`) pre-filled with sensible defaults: date
  = the clicked day (or today), time = a default slot (e.g. 09:00), title empty/placeholder,
  caption empty, format = `single_graphic`, theme empty, priority = default (see story 4).
- Title is the only required field to save; caption/hashtags/theme/priority may be filled in later.
- The new item's initial lifecycle stage is `idea` (see story 6) — it has not been through AI
  generation at all, distinguishing it from AI-suggested items whose starting stage is `draft`.
- The new row participates in the wireframe→image pipeline exactly like an AI-generated item (same
  `content_type`/`status` columns, same `GenerationPanel`) — manual items are first-class
  `calendar_items` rows, not a separate concept.
- Manually-created items are **not** written to `item_edits` on creation (there is no "AI original"
  to diff against — `item_edits` continues to mean "user changed something AI produced"), but any
  later edit to a manually-created item follows the normal `item_edits` path like any other item.
- RLS is unchanged (insert still goes through the existing `own calendar_items` policy scoped via
  the parent `calendars.user_id`).

### 2. User deletes a calendar item

As a user, I can permanently remove a post from the calendar (confirmed: this is not yet supported
— today only "skip" exists, which keeps the row and marks `status = 'skipped'`).

Acceptance criteria:
- A "Delete" action is available from `ItemDrawer` (and ideally from a hover affordance on the
  `MonthGrid` chip), separate from and in addition to "Skip"/"Un-skip".
- Delete requires a confirmation step (destructive, irreversible — unlike Skip, which is
  reversible).
- Deleting a row cascades to its `item_generations` (already `on delete cascade` in the schema) and
  removes its generated media from the `post-media` storage bucket (files at
  `<user_id>/<item_id>/...` — orphaned storage objects should be cleaned up, not left dangling,
  since the RLS-scoped bucket policy pattern does not auto-delete on row removal).
- Deleting an item does **not** write an `item_edits` row (deletion is not a field edit) and does
  not affect other items' `position`/ordering guarantees.
- Clarify intended semantics vs. Skip for the user (recommended UI copy: "Skip" = "AI shouldn't
  have suggested this, keep it visible as skipped for the month's record"; "Delete" = "remove this
  post entirely"). Both remain available; this story does not remove Skip.

### 3. User drags an item to a different date

As a user, I can drag a post chip on the month grid to a different day to reschedule it.

Acceptance criteria:
- Dragging a chip from one day cell to another updates `scheduled_at`'s date component only; the
  time-of-day component is preserved unless the user separately edits it in the drawer.
- The update goes through the same `useUpdateItem` path as manual date edits in `ItemDrawer`, so it
  is recorded in `item_edits` (field `scheduled_at`) exactly like a drawer edit — drag & drop is a
  UI shortcut for the same mutation, not a parallel code path.
- Dropping onto a day cell that already has items adds the item to that day (existing `position`
  ordering rules apply; multiple items per day are already supported and rendered as a stacked
  list).
- Basic affordances: dragged chip shows a visual "lifted" state; the drop-target day cell
  highlights on drag-over; an invalid drop (e.g. outside any day cell) is a no-op.
- Works with mouse/trackpad; touch-device drag support is nice-to-have, not required this
  iteration (see Scope).
- No new dependency is required (see Data & AI impact / Open questions for the recommended
  approach: native HTML5 drag-and-drop, consistent with "hand-rolled UI primitives, no component
  library" convention already applied to `src/components/ui/`).

### 4. User sets a priority on a calendar item

As a user, I can mark a post's priority so I know what to focus on first (PRD calendar-row field;
confirmed absent from `calendar_items`/`ItemStatus`/schema today).

Acceptance criteria:
- New `priority` field with a small fixed set of values (recommended: `low` / `medium` / `high`,
  default `medium`) editable from `ItemDrawer` via a `Select`, same pattern as the existing
  `content_type` field.
- AI-generated items get an AI-suggested priority as part of calendar generation (PRD §6 lists
  "priority" among the fields the AI generation should produce per item) — `generate-calendar`'s
  prompt/JSON contract and insert mapping both gain a `priority` field, defaulting to `medium` if
  the model omits/mis-formats it.
- `MonthGrid` shows priority as a small visual indicator on each chip (e.g. a colored dot/left
  border — high = a distinct accent color, medium = neutral, low = muted), without cluttering the
  compact chip layout.
- Changing priority in the drawer is a normal field edit and is recorded in `item_edits` (no
  special-casing needed — `useUpdateItem` already generically diffs any changed field except
  `status`).
- Manually-added items (story 1) default to `medium` priority, user-editable immediately.

### 5. Suggested time is visible and editable per item

As a user, I can see and adjust the AI's suggested posting time for each post, separate from the
date.

Acceptance criteria (mostly confirming/polishing what already exists — **not a new concept**):
- Confirmed: `calendar_items.scheduled_at` (`timestamp` without time zone, intentionally wall-clock
  per `CLAUDE.md`) already stores date **and** suggested time together, and `generate-calendar`'s
  prompt already asks the model for a distinct `time` field ("suggest engagement-friendly posting
  times... varied across the month") merged into `scheduled_at` on insert. `ItemDrawer` already
  renders separate Date and Time inputs bound to the same underlying field. **No schema change is
  needed for this story.**
- Gap to close: the *suggested* time is not visibly distinguished from a *user-confirmed* time
  anywhere in the UI today (once a user edits it, or even if they never look at it, it displays
  identically). This iteration adds a lightweight visual cue only: `MonthGrid`'s chip tooltip and
  `ItemDrawer`'s Time field label read "Suggested time" until the user has edited it at least once
  for that item (detectable via the existing `item_edits` history: has a `scheduled_at` edit ever
  been recorded for this item?), after which it's simply "Time." This is cosmetic — the underlying
  data model and edit-recording behavior are unchanged.
- If the user does not want this cosmetic distinction, this story can be dropped entirely with zero
  impact on the rest of this feature (see Open questions).

### 6. Full content-status lifecycle with visual indicators

As a user, I can see and set where each post is in its lifecycle (Idea → Draft → Generated →
Reviewed → Approved → Published → Archived) without breaking the existing wireframe/image
generation flow, which relies on today's narrower, mechanical status values to gate its UI.

This is the load-bearing story of this feature; see **"Status model reconciliation"** below for
the full design rationale before reading these acceptance criteria.

Acceptance criteria:
- A **new, separate column** `lifecycle_stage` is added to `calendar_items` (values: `idea`,
  `draft`, `generated`, `reviewed`, `approved`, `published`, `archived`). The existing `status`
  column, its check constraint, and every place that reads/writes it (`GenerationPanel`,
  `generate-wireframe`, `generate-image`, `ItemDrawer`'s Approve/Skip buttons, `StatusBadge`,
  `TrackingHeader`) are **unchanged** — the pipeline continues to gate exactly as it does today.
- `lifecycle_stage` is shown as its own badge (new `LifecycleBadge` component, same visual language
  as `StatusBadge` but a distinct color set) in `MonthGrid` chips and `ItemDrawer`'s header,
  alongside (not replacing) the existing pipeline `StatusBadge`.
- Auto-advancement (no user action required) keeps `lifecycle_stage` roughly in sync with pipeline
  milestones, per the mapping table below, while remaining fully user-overridable at any time via a
  `Select` in `ItemDrawer`:
  - New AI-generated item → `draft`. New manually-added item (story 1) → `idea`.
  - First wireframe generated (pipeline `status` becomes `wireframe_ready`) → `lifecycle_stage`
    advances to `generated` if it was `idea` or `draft` (never regresses a stage the user already
    advanced manually, e.g. if they'd already marked it `reviewed`).
  - Pipeline `status` becomes `downloaded` → `lifecycle_stage` advances to `published` if it was at
    or before `approved` (v1 is download-only; "download" is the closest real milestone to
    "published" until real publishing exists).
  - Marking an item `skipped` (pipeline `status`) does **not** change `lifecycle_stage` — a skipped
    idea is still an idea/draft that was never pursued, which is a different concept from
    `archived` (a post that went through its lifecycle and is now put away). Users may additionally
    set `lifecycle_stage = archived` themselves at any time regardless of pipeline `status`.
  - `reviewed` and `approved` are **manual-only** stages (no automatic trigger) — the user
    explicitly advances a post through "Mark reviewed" / "Approve for publish" actions in
    `ItemDrawer`, since only a human can judge whether generated content was actually reviewed or
    approved for use.
- Changing `lifecycle_stage` manually is recorded in `item_edits` like any other field (excluded
  the same way `status` is excluded today — see Open questions on whether `lifecycle_stage` changes
  should feed the edit-learning loop at all).
- `TrackingHeader`'s progress ring keeps using the existing pipeline `status` for its "N of M posts
  ready" math (generation-pipeline completion); a second, optional summary row of
  `lifecycle_stage` counts may be added alongside it for the PRD's "visual indicators" requirement,
  but is not required to replace the existing ring.
- **Backfill:** every existing `calendar_items` row gets a `lifecycle_stage` computed once, at
  migration time, from its current `status` per this table (see Data & AI impact for the exact
  migration SQL shape):

  | existing `status`  | backfilled `lifecycle_stage` |
  |---------------------|-------------------------------|
  | `suggested`         | `draft`                        |
  | `approved`           | `draft`                        |
  | `wireframe_ready`    | `generated`                    |
  | `generating`         | `generated`                    |
  | `generated`          | `generated`                    |
  | `downloaded`         | `published`                    |
  | `skipped`            | `draft` (unaffected by skip — see above; the row's own `status` stays `skipped` so nothing about "why it was skipped" is lost) |

- Nothing about this story changes the existing `status` check constraint, so the migration carries
  zero risk to `generate-wireframe`/`generate-image`/`GenerationPanel`, which is the explicit
  constraint given for this feature.

### 7. Richer monthly planning inputs

As a user, I can tell the AI about product launches, festivals, offers, events, announcements, and
topics to avoid when planning the month, not just a generic "goal" and a catch-all "notes" box.

Acceptance criteria:
- Confirmed gap: `MonthWizard` today collects only `goal`, `frequency`, `themes` (comma-separated
  free text), and one catch-all `notes` textarea ("Anything else? (optional) — Key dates, events,
  promos to plan around…"). None of product launches / festivals / offers / events / announcements
  / topics-to-avoid are distinct fields; everything gets mushed into free-text `notes` or `themes`
  today.
- `MonthWizard` gains distinct optional fields for: **product launches**, **festivals /
  observances**, **offers / promotions**, **events**, **important announcements**, and **topics to
  avoid** (each a short free-text input or textarea; all optional — the wizard must still work with
  only `goal`/`frequency` filled in, matching today's UX). The existing free-text `notes` field
  remains as "custom notes" (catch-all, for anything not covered above).
- `generate-calendar`'s prompt includes each of these as its own labeled section, **only when
  non-empty** (matching the existing pattern for `themes`/`notes`), so prompt size for users who
  fill in nothing new is unchanged.
- "Topics to avoid" is explicitly instructed to the model as a hard constraint ("do not generate
  content about the following topics: ...") — distinct from `dos_and_donts` in Company Context
  (which is brand-voice guidance, not month-specific).
- These new inputs are calendar-level (stored on the `calendars` row, scoped to one month), not
  Company Context fields — they do not feed `context_versions` or the edit-learning loop; they are
  one-off planning inputs for that month's generation, same lifecycle as existing `goal`/`themes`/
  `notes`.
- Regenerating the month (existing "Regenerate month" flow) carries forward whatever was last
  entered for these fields, pre-filling the wizard, same as `goal`/`frequency`/`themes`/`notes` do
  implicitly today via the existing calendar row.

### 8. User resets a forgotten password

As a user, I can reset my password if I forget it (PRD §1: "reset password" — confirmed entirely
absent from `LoginPage.tsx`; only email/password login/signup and Google OAuth exist).

Acceptance criteria:
- A "Forgot password?" link on `LoginPage` (login mode) prompts for an email and calls
  `supabase.auth.resetPasswordForEmail(email, { redirectTo: ... })`, showing a generic
  "if an account exists, check your inbox" confirmation (does not reveal whether the email is
  registered, standard practice).
- The reset email's link lands on a new in-app route (e.g. `/reset-password`) that presents a
  "set a new password" form (new password + confirm, client-side match/length validation) and
  calls `supabase.auth.updateUser({ password })` on submit, then redirects to login (or directly
  into the app, if a session already exists post-reset) with a success message.
- After a successful reset, the user can log in with the new password; the old password no longer
  works.
- Errors (expired/invalid reset link, weak password, network failure) show a clear message on the
  reset-password page, not a silent failure or redirect loop.
- This story explicitly flags a **platform integration risk for the architect to resolve** (not
  designed here): the app uses `HashRouter` (`#/path` routing, required for GitHub Pages), while
  Supabase's password-recovery redirect appends its own auth parameters to the URL (as a query
  string for PKCE flow, or a `#access_token=...` fragment for the implicit flow) — these two
  mechanisms both want to own the URL hash, and today's `AuthProvider` treats *any* resulting
  `onAuthStateChange` event (including `PASSWORD_RECOVERY`) as "signed in" and would redirect the
  recovering user away from `/login`/`/reset-password` before they can set a new password. The
  architect must choose a concrete approach (e.g. detecting the `PASSWORD_RECOVERY` event
  specifically and routing to `/reset-password` before the generic "has session → go to `/`"
  redirect fires, and/or confirming which Supabase auth flow type is configured) — flagged here as
  a hard requirement, not a suggestion to skip.

## Scope

In scope (this iteration):
- Manual "add item" on the calendar view (story 1).
- Delete for a single calendar item, including storage cleanup (story 2).
- Drag & drop to change an item's date within the month grid, mouse/trackpad only (story 3).
- `priority` field: schema, AI generation, drawer editing, chip indicator (story 4).
- Cosmetic "suggested vs. confirmed" time labeling, if desired (story 5) — otherwise a no-op
  confirmation that the underlying capability already exists.
- New `lifecycle_stage` field, orthogonal to the existing pipeline `status`, with auto-advancement,
  manual override, visual badges, and a backfill migration for existing rows (story 6).
- New optional monthly-planning input fields on `MonthWizard`/`calendars`/`generate-calendar`
  (story 7).
- Password reset flow: "Forgot password" link, reset-password page, Supabase Auth calls (story 8).

Out of scope (this iteration, per gtmhero v1 and this feature's own boundaries):
- Dragging items *between months* (only within the currently-viewed month's grid).
- Touch/mobile drag & drop (nice-to-have, not required).
- Reordering items *within* the same day by drag (only cross-day date changes; same-day ordering
  stays as today, driven by `position`/`scheduled_at`).
- Any change to `content_type` options, video, or social publishing — all remain "coming soon" per
  `CLAUDE.md`/PRD, untouched by this feature.
- Bulk operations (bulk delete, bulk priority change, bulk lifecycle-stage change).
- Any new dependency/library for drag & drop or anything else in this feature — existing stack only
  (Vite/React/Supabase; no new npm packages) per the constraints given.
- Replacing or renumbering the existing pipeline `status` enum/check constraint — explicitly
  preserved as-is (see story 6 and "Status model reconciliation").
- Notifications/reminders around lifecycle stages (e.g. "remind me to review this") — future work.
- Auto-transitioning `lifecycle_stage` to `archived` after some time/event — archiving stays a
  manual user action this iteration.
- Password reset via anything other than Supabase's built-in email-link flow (no SMS, no security
  questions).

## Status model reconciliation

The PRD's lifecycle (`Idea → Draft → Generated → Reviewed → Approved → Published → Archived`) is a
**user-facing content-workflow narrative**. The existing `calendar_items.status` (`suggested →
approved → wireframe_ready → generating → generated → downloaded → skipped`) is a **mechanical
pipeline state** that exists purely to gate the wireframe/image generation UI and to know what to
render in `GenerationPanel`/`StatusBadge`/`TrackingHeader`. These two concepts overlap in places
(both have an "approved" and a "generated" idea) but are not the same axis:

- The pipeline's `approved` means "the user approved the AI's *suggested post idea*, before any
  wireframe exists." The PRD's `Approved` means "final sign-off that generated content is ready to
  ship" — much later in the story, after `Reviewed`. These are different moments and collapsing
  them into one enum value would be a lossy, incorrect merge.
- The pipeline's `generating`/`downloaded` are pipeline-internal/transient or v1-specific
  (`downloaded` only makes sense because v1 has no real publishing) and don't map cleanly onto a
  generic content-lifecycle vocabulary a future non-download-only version would still want.
- Rewriting `status` into one unified enum would require touching every current gate
  (`generate-wireframe`/`generate-image`'s status writes, `GenerationPanel`'s implicit assumptions,
  `StatusBadge`/`STATUS_STYLES`, `TrackingHeader`'s counts) simultaneously with an irreversible
  migration of existing data's meaning — high risk for a feature whose explicit constraint is "must
  not break the existing pipeline."

**Recommendation: two orthogonal fields**, adopted in story 6 above — keep `status` completely
unchanged (pipeline mechanics) and add `lifecycle_stage` (PRD-facing narrative), with the
auto-advancement mapping and backfill table given there. This is additive-only (new nullable/
defaulted column + check constraint), requires no changes to any existing gating code, and gives a
clear, literal backfill story for every existing row. The alternative (one merged enum) is
explicitly rejected for the reasons above; it is not being carried forward as an open question
because the risk/benefit is clear-cut given this feature's stated constraints.

## Data & AI impact

**Schema changes** (new migration file, additive only, per project convention):

- `calendar_items` gains:
  - `priority text not null default 'medium' check (priority in ('low', 'medium', 'high'))`
  - `lifecycle_stage text not null default 'draft' check (lifecycle_stage in ('idea', 'draft', 'generated', 'reviewed', 'approved', 'published', 'archived'))`
    — default `'draft'` applies going forward; a one-time `update` statement in the same migration
    backfills existing rows per the table in story 6 (keyed off current `status`), then the column
    keeps its `'draft'` default for any future inserts that don't specify it explicitly (AI
    generation and manual-add both specify it explicitly, per story 6's mapping).
- `calendars` gains a nullable `planning_inputs jsonb not null default '{}'::jsonb` column holding
  the new optional monthly-input fields from story 7 (`product_launches`, `festivals`, `offers`,
  `events`, `announcements`, `topics_to_avoid`) as a single flexible bundle — avoids six narrow text
  columns for what is conceptually one "extra planning context" blob, and keeps future additions to
  this set migration-free (same reasoning as `context_versions.content jsonb`). Existing rows
  default to `{}`, which `generate-calendar` treats identically to "not provided" (no prompt
  sections added).
- `src/lib/types.ts` gains: `priority: 'low' | 'medium' | 'high'`,
  `lifecycle_stage: 'idea' | 'draft' | 'generated' | 'reviewed' | 'approved' | 'published' | 'archived'`
  on `CalendarItem`; `planning_inputs: { product_launches?: string; festivals?: string; offers?: string; events?: string; announcements?: string; topics_to_avoid?: string }`
  on `Calendar`. RLS is unchanged — both columns live on already-RLS-scoped tables
  (`calendar_items` via parent `calendars.user_id`; `calendars` directly).

**RLS:** no new tables, no new policies needed — new columns on existing RLS-scoped tables inherit
the existing `own calendar_items`/`own calendars` policies automatically.

**Edge Functions:**
- `generate-calendar`: prompt/JSON contract gains `priority` per item (existing `PlannedItem`
  interface gains a field; insert mapping defaults to `'medium'` if omitted/invalid, same fallback
  pattern already used for `content_type`) and gains the new `planning_inputs` sections in the user
  prompt (only non-empty ones included, mirroring the existing `themes`/`notes` handling); newly
  inserted rows get `lifecycle_stage: 'draft'` explicitly (or `'idea'` — not applicable, AI-generated
  items always start with full content, so `'draft'` per the mapping table).
- `generate-wireframe`/`generate-image`: **no changes** — they only read/write the existing
  `status` column, which is untouched. The only new behavior is that the frontend additionally
  auto-advances `lifecycle_stage` alongside these functions' existing `status` writes (a client-side
  concern in `useUpdateItem`/a new small helper, triggered off the query invalidation these
  functions already cause — not a change to the Edge Functions themselves, since they own `status`
  but not `lifecycle_stage` semantics).
- No new Edge Functions and no new OpenAI prompts beyond the `generate-calendar` extension above;
  manual add/delete/drag-and-drop/priority-edit/lifecycle-edit are all direct `supabase-js` table
  operations under RLS, consistent with "anything not needing the OpenAI key stays in the browser."

**Context-versioning loop (`context_versions`):** unaffected. None of this feature's new fields
(`priority`, `lifecycle_stage`, monthly `planning_inputs`) are Company Context fields — they are
calendar/item-level, not business-profile-level, and don't touch `contextToPrompt`/`business_contexts`.

**`item_edits` loop:** `priority` changes are recorded automatically (no special-casing — the
generic diff in `useUpdateItem` already covers any field except `status`). `lifecycle_stage` manual
changes are recorded the same way **except** where they'd double-count an already-implied change
(see Open questions — recommended default: exclude `lifecycle_stage` from `item_edits`, same
treatment as `status` today, since both are workflow-state fields rather than content fields the
AI should learn to write differently). Manual "add item" creation itself is not an edit (nothing to
diff against). Delete does not write an edit row (not a field change).

## Resolved questions (user decisions, 2026-07-07)

1. **Two orthogonal status fields vs. one merged enum?**
   **Two orthogonal fields** — `status` stays untouched, new `lifecycle_stage` column added, per
   "Status model reconciliation" above. Confirmed.

2. **Should `lifecycle_stage` changes feed `item_edits`?**
   **No** — treated like `status`, excluded from the edit-learning loop. (Default accepted.)

3. **Drag & drop implementation: native HTML5 DnD vs. a small library?**
   **Native HTML5 drag-and-drop** (`draggable`, `onDragStart`/`onDragOver`/`onDrop`), no new
   dependency. (Default accepted.)

4. **Story 5 (suggested-vs-confirmed time labeling): worth doing, or drop it?**
   Include it — small, low-risk, no dependencies from other stories. (Default accepted.)

5. **`planning_inputs` as one jsonb blob vs. individual `calendars` columns per field?**
   **jsonb blob** (`planning_inputs`). (Default accepted.)

6. **Backfilling `skipped` items to `lifecycle_stage`?**
   **`'draft'`** (per story 6's table) — `skipped` and `archived` are different concepts; the
   pipeline `status` already preserves "this was skipped" losslessly either way. (Default accepted.)

7. **Password-reset / `HashRouter` interaction** (see story 8's flagged risk).
   The architect must pick a concrete fix (special-casing the `PASSWORD_RECOVERY` auth event in
   `AuthProvider` before the generic session-redirect logic runs) — this is a hard requirement of
   story 8, not optional, since password reset cannot ship broken.
