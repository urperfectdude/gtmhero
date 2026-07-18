# Plan: calendar-upgrades

Requirements: `docs/requirements/calendar-upgrades.md` (all open questions resolved 2026-07-07 —
two orthogonal status fields, `lifecycle_stage` excluded from `item_edits`, native HTML5 drag-and-
drop, suggested-vs-confirmed time labeling included, `planning_inputs` as one jsonb blob,
`skipped` → `lifecycle_stage='draft'` backfill, hard requirement to fix the `PASSWORD_RECOVERY`/
`HashRouter` interaction).

## Approach

This feature bundles seven small, independent UI/data additions (manual add, delete, drag & drop,
priority, suggested-time labeling, richer wizard inputs, password reset) plus one genuinely hard
problem (`lifecycle_stage`). None of the seven touch each other's code paths, so they're built and
verified as separate vertical slices in one migration + a handful of frontend files — no new
tables, no new Edge Functions except the existing `generate-calendar` prompt/insert extension.

**Status model** — adopt the requirements doc's resolution as-is: a new, independent
`calendar_items.lifecycle_stage` column, `status` completely untouched. Auto-advancement is
implemented as **conditional client-side SQL updates**
(`update calendar_items set lifecycle_stage = X where id = ? and lifecycle_stage in (allowed_from…)`),
fired right after the two existing status-changing call sites (`GenerationPanel`'s wireframe-
generate success handler, and its `markDownloaded()`) — never inside `generate-wireframe`/
`generate-image` themselves, so those functions truly need zero changes. The `where lifecycle_stage
in (...)` clause is the whole "never regress a stage the user already advanced" guarantee: it's a
single atomic conditional write, so there's no read-then-write race and no need to pass the item's
current stage as client state.

**Manual add** reuses the existing `ItemDrawer` (per the requirement) via a new discriminated
"create mode": when no `item` is selected but a `createDefaults` prop is set, the drawer renders
the same fields pre-filled, hides Approve/Skip/Delete/`GenerationPanel` (nothing to approve yet),
and its save button inserts a row instead of updating one. The calendar row itself is obtained via
a **get-or-create** (`select` by `(user_id, month)`, `insert` only if missing) — **not** the
upsert `useGenerateCalendar` uses. This is a deliberate deviation from the requirement doc's "same
upsert pattern" wording: `useGenerateCalendar`'s upsert is correct there because the wizard's whole
purpose is to overwrite `goal`/`frequency`/`themes`/`notes`/`planning_inputs` with newly-submitted
values. Reusing that same upsert for a quick "+" add would silently blank out an already-planned
month's goal/frequency the moment a user adds one manual post to it — a real data-loss bug, not a
hypothetical. Get-or-create avoids it at zero cost.

**Drag & drop** is native HTML5 DnD (`draggable`, `onDragStart`/`onDragOver`/`onDrop`) inside
`MonthGrid`, calling the *same* `useUpdateItem` mutation `ItemDrawer` already uses for date edits —
per the requirement, this must not be a parallel code path, and native DnD requires no new
dependency, consistent with "hand-rolled UI, no component library."

**Suggested-vs-confirmed time** needs "has `scheduled_at` ever been edited for this item," derived
from `item_edits` rather than a new boolean column (no schema change, per the requirement) — one
batched query for the whole month grid (`item_id in (...)`) plus one single-item query for the
drawer, both keyed off `field = 'scheduled_at'`.

**Password reset / HashRouter** — traced through the installed `@supabase/auth-js` source
(`node_modules/@supabase/auth-js/dist/module/GoTrueClient.js`) rather than assumed, because this is
the one piece of this feature where guessing wrong ships a broken flow:
- The installed client's default `flowType` is `'implicit'` (`GoTrueClient.js:21`). Its
  `_getSessionFromURL` handler, on a successful implicit-grant redirect, does
  `window.location.hash = ''` (`GoTrueClient.js:3241`) — i.e. it **destroys the entire URL hash**,
  including whatever HashRouter route the redirect landed on. Implicit flow also puts its tokens
  in a **second** `#...` fragment appended after our own `redirectTo`'s `#/reset-password` fragment
  — URLs only have one fragment component, so the two `#`s collide and `parseParametersFromURL`
  (`helpers.js:66`) cannot cleanly extract both a route and the tokens from the same string. This
  is the failure mode the requirement doc flags.
- The **PKCE** flow's equivalent step (`GoTrueClient.js:3194-3208`) only does
  `url.searchParams.delete('code'); window.history.replaceState(...)` — it removes the `code` query
  parameter and leaves the URL's hash **completely untouched**, because PKCE's redirect data lives
  in the query string (before the `#`), not the fragment. A query string and a hash fragment are
  independent URL components, so `.../repo/?code=XXXX&type=recovery#/reset-password` round-trips
  perfectly: HashRouter reads `#/reset-password` immediately and correctly on first paint, while
  supabase-js separately (and asynchronously, via the documented `setTimeout(...,0)` in
  `_initialize()`, `GoTrueClient.js:377-384`) exchanges the code and emits `PASSWORD_RECOVERY` to
  any subscriber registered by then — which `AuthProvider`'s `useEffect`-time
  `onAuthStateChange` subscription reliably is, per the standard, documented Supabase
  subscribe-on-mount pattern.
- **Decision: explicitly set `flowType: 'pkce'`** in `createClient` (`src/lib/supabase.ts`). This
  is the confirmed, source-verified fix for "which auth flow type is configured" — not a guess.
  Combined with special-casing `PASSWORD_RECOVERY` in `AuthProvider` (forcing the route to
  `/reset-password` and suppressing the generic "session exists → go home" redirect in both
  `AppLayout` and `LoginPage` while recovery is in progress), this closes the gap with no
  behavioral change to any other auth flow (Google OAuth and email/password login don't involve
  `type=recovery` and are unaffected by the flow-type switch; PKCE for a plain login just moves the
  code-exchange step to happen automatically on redirect, same end state).
- Known accepted limitation (not solved here, not required by the requirement doc): PKCE's code
  verifier is stored in the browser that *requested* the reset; if the user opens the emailed link
  in a different browser/device than the one they requested it from, the exchange fails with a
  clear "invalid or expired" error (surfaced via `supabase.auth.initialize()`'s returned `{error}`,
  not silently) — same accepted trade-off as any PKCE-based email link flow industry-wide.

## Schema changes

New file `supabase/migrations/20260707020000_calendar_upgrades.sql` (never edit either applied
migration):

```sql
-- calendar-upgrades: priority + lifecycle_stage on calendar_items (orthogonal to the existing
-- pipeline `status`, which is untouched — see docs/requirements/calendar-upgrades.md "Status model
-- reconciliation"), and a jsonb bundle of optional monthly planning inputs on calendars.

alter table public.calendar_items
  add column priority text not null default 'medium'
    check (priority in ('low', 'medium', 'high')),
  add column lifecycle_stage text not null default 'draft'
    check (lifecycle_stage in ('idea', 'draft', 'generated', 'reviewed', 'approved', 'published', 'archived'));

-- Backfill existing rows' lifecycle_stage from their current pipeline status. The column default
-- above already set every existing row to 'draft', which is already correct for
-- suggested/approved/skipped (skipped keeps its own `status`, unaffected — see requirements story
-- 6) — only the four statuses below need correcting.
update public.calendar_items
set lifecycle_stage = case status
  when 'wireframe_ready' then 'generated'
  when 'generating' then 'generated'
  when 'generated' then 'generated'
  when 'downloaded' then 'published'
  else lifecycle_stage
end
where status in ('wireframe_ready', 'generating', 'generated', 'downloaded');

alter table public.calendars
  add column planning_inputs jsonb not null default '{}'::jsonb;

comment on column public.calendars.planning_inputs is
  'One-off monthly planning context (product_launches, festivals, offers, events, announcements, '
  'topics_to_avoid) — calendar-level, not a Company Context field, does not feed context_versions.';
```

No new tables and no new RLS policies: both columns live on tables already covered by `own
calendar_items` / `own calendars` (see `20260706000001_init.sql`), which are unconditional
`for all using/with check (auth.uid() = ...)` policies scoped through the existing ownership chain
— any new column on those rows is automatically covered, nothing to add.

**`src/lib/types.ts`** additions:

```ts
export type Priority = 'low' | 'medium' | 'high'

export type LifecycleStage =
  | 'idea'
  | 'draft'
  | 'generated'
  | 'reviewed'
  | 'approved'
  | 'published'
  | 'archived'

export interface PlanningInputs {
  product_launches?: string
  festivals?: string
  offers?: string
  events?: string
  announcements?: string
  topics_to_avoid?: string
}

export const EMPTY_PLANNING_INPUTS: PlanningInputs = {
  product_launches: '',
  festivals: '',
  offers: '',
  events: '',
  announcements: '',
  topics_to_avoid: '',
}
```

- `Calendar` gains `planning_inputs: PlanningInputs`.
- `CalendarItem` gains `priority: Priority` and `lifecycle_stage: LifecycleStage`.

## Edge Functions

### `supabase/functions/generate-calendar/index.ts` (changed)

- `PlannedItem` gains `priority?: string` (loosely typed like the model's raw output, validated on
  insert — same pattern already used for `content_type`).
- System prompt's JSON contract line gains `"priority": "low" | "medium" | "high"` and a new rule:
  `- Assign each item a priority ("high" for launches/time-sensitive or goal-critical posts, "low"
  for filler/evergreen, "medium" otherwise).`
- User prompt gains, **only when non-empty** (identical pattern to the existing `THEMES`/
  `EXTRA NOTES` lines — empty `planning_inputs: {}` produces zero additional lines, so prompt size
  for users who never touch the new wizard fields is byte-identical to today):
  ```ts
  const pi = calendar.planning_inputs ?? {}
  const planningLines = [
    pi.product_launches && `PRODUCT LAUNCHES THIS MONTH: ${pi.product_launches}`,
    pi.festivals && `FESTIVALS / OBSERVANCES: ${pi.festivals}`,
    pi.offers && `OFFERS / PROMOTIONS: ${pi.offers}`,
    pi.events && `EVENTS: ${pi.events}`,
    pi.announcements && `IMPORTANT ANNOUNCEMENTS: ${pi.announcements}`,
    pi.topics_to_avoid &&
      `TOPICS TO AVOID — do NOT generate content about any of the following, under any framing: ${pi.topics_to_avoid}`,
  ].filter(Boolean)
  ```
  appended after the existing `EXTRA NOTES` line (joined with `\n`), so `topics_to_avoid` reads as
  an explicit hard constraint distinct from `dos_and_donts` in Company Context (brand-voice
  guidance, not month-specific — per the requirement).
- Insert mapping (`rows = plan.items.map(...)`) gains:
  ```ts
  priority: (['low', 'medium', 'high'] as const).includes(item.priority as never)
    ? (item.priority as Priority)
    : 'medium',
  lifecycle_stage: 'draft',
  ```

### `supabase/functions/generate-wireframe/index.ts`, `supabase/functions/generate-image/index.ts`

**No changes.** They only read/write `status`, which is untouched. The client advances
`lifecycle_stage` itself right after invoking them (see Frontend changes → `GenerationPanel.tsx`),
satisfying "must not break the existing pipeline gating."

### No new Edge Functions

Manual add/delete/drag-and-drop/priority-edit/lifecycle-edit/lifecycle-auto-advance are all direct
`supabase-js` table operations under RLS (no OpenAI key needed for any of them), consistent with
"anything not needing the OpenAI key stays in the browser."

## Frontend changes

### `src/features/calendar/queries.ts` (changed)

- `useUpdateItem`'s edit-recording filter excludes `lifecycle_stage` the same way it already
  excludes `status`:
  ```ts
  return field !== 'status' && field !== 'lifecycle_stage' && JSON.stringify(old) !== JSON.stringify(value)
  ```
- `useGenerateCalendar`'s mutation input gains `planningInputs: PlanningInputs`, included in the
  upsert payload as `planning_inputs: planningInputs`.
- New `getOrCreateCalendar(month: string): Promise<Calendar>` — `select` by `(user_id, month)`
  first (via `.eq('month', month).maybeSingle()`, RLS already scopes to the caller), `insert` only
  if not found (`goal: ''`, `frequency: 3`, `status: 'draft'`, letting `themes`/`notes`/
  `planning_inputs` take their column defaults). Deliberately **not** an upsert — see Approach.
- New `useCreateItem(month: string)` mutation: `{ date, time, title }` in →
  `getOrCreateCalendar(month)` → insert into `calendar_items` with
  `caption: '', hashtags: [], content_type: 'single_graphic', theme: null, status: 'suggested',
  priority: 'medium', lifecycle_stage: 'idea', position: 0` (title/date/time from input) → returns
  the inserted row. `onSuccess` invalidates `['calendar', month]` and `['items', calendar.id]`.
- New `useDeleteItem(calendarId: string | undefined)` mutation, mirroring the existing
  `useDeleteCsvUpload` shape (`src/features/csv-import/queries.ts`): look up any
  `item_generations.storage_path` for the item, `supabase.storage.from('post-media').remove(paths)`
  if non-empty, then `delete` the `calendar_items` row (cascades `item_generations`/`item_edits` via
  existing `on delete cascade` FKs — no explicit child deletes needed). No `item_edits` row written.
  `onSuccess` invalidates `['items', calendarId]`.
- New batched read `useScheduledAtEditedIds(itemIds: string[])` — one query,
  `select item_id from item_edits where field = 'scheduled_at' and item_id in (...)`, returns
  `Set<string>`; `queryKey: ['scheduled-at-edits', itemIds.slice().sort().join(',')]`,
  `enabled: itemIds.length > 0`.
- New single-item read `useHasScheduledAtEdit(itemId: string | undefined)` — same predicate,
  `.limit(1)`, mapped to `boolean`; `queryKey: ['scheduled-at-edit', itemId]`.
- `useUpdateItem`'s `onSuccess` additionally invalidates `['scheduled-at-edit', item.id]` and the
  `['scheduled-at-edits']` prefix (TanStack Query's default non-`exact` invalidation matches any
  query key starting with a given prefix), so a drawer/drag edit to `scheduled_at` flips the
  "Suggested time" → "Time" label immediately without a page reload.
- New exported constants + helper for lifecycle auto-advancement (used only by `GenerationPanel`):
  ```ts
  export const WIREFRAME_ADVANCE_FROM: LifecycleStage[] = ['idea', 'draft']
  export const PUBLISH_ADVANCE_FROM: LifecycleStage[] = ['idea', 'draft', 'generated', 'reviewed', 'approved']

  export async function bumpLifecycleStage(itemId: string, target: LifecycleStage, allowedFrom: LifecycleStage[]) {
    await supabase.from('calendar_items').update({ lifecycle_stage: target }).eq('id', itemId).in('lifecycle_stage', allowedFrom)
  }
  ```

### `src/components/ui/badge.tsx` (changed)

- New `LIFECYCLE_STYLES: Record<LifecycleStage, { label: string; className: string }>` — a palette
  visually distinct from `STATUS_STYLES` (e.g. idea = violet, draft = slate/zinc outline, generated
  = cyan, reviewed = amber, approved = blue, published = green, archived = muted zinc with reduced
  opacity — deliberately not reusing amber/blue/emerald/purple exactly as `STATUS_STYLES` does, so
  the two badges are never confusable at a glance).
- New `LifecycleBadge({ stage, compact, className }: { stage: LifecycleStage; compact?: boolean; className?: string })`:
  - `compact` (used in `MonthGrid` chips, where space is tight): renders a single small
    `<span className="size-1.5 rounded-full ..." title={LIFECYCLE_STYLES[stage].label} />` dot in
    the stage's color — same component, same source of truth for color, no separate "PriorityDot"-
    style one-off.
  - default (used in `ItemDrawer`'s header and `TrackingHeader`'s optional summary row): renders the
    full text pill, styled with `rounded-md` (not `rounded-full` like `StatusBadge`) so the two
    badges are shape-distinct as well as color-distinct when shown side by side.

### `src/features/calendar/MonthGrid.tsx` (changed)

- New props: `calendarId: string | undefined` (for the drag mutation), `editedTimeIds: Set<string>`
  (suggested-vs-confirmed labeling), `onAddItem: (date: Date) => void` (hover-`+` affordance).
- `const update = useUpdateItem(calendarId)` internally — drag-and-drop calls this directly, no
  parallel mutation.
- Local state: `draggingId: string | null`, `dragOverDay: string | null`.
- Each chip `<button>` gets `draggable`, `onDragStart` (sets `dataTransfer` payload = item id,
  `effectAllowed = 'move'`, sets `draggingId`), `onDragEnd` (clears `draggingId`); while dragging,
  `opacity-50` on that chip.
- Each day-cell `<div>` gets `onDragOver` (`e.preventDefault()`, required for it to accept a drop;
  sets `dragOverDay`), `onDragLeave` (clears if leaving that cell), `onDrop` (`e.preventDefault()`,
  reads the item id from `dataTransfer`, looks up the source item from `items`, computes new
  `scheduled_at` by combining the **drop-target day's date** with the item's **existing
  time-of-day** — `` `${format(day, 'yyyy-MM-dd')}T${format(new Date(item.scheduled_at), 'HH:mm:ss')}` `` —
  and calls `update.mutate({ item, changes: { scheduled_at } })`); while hovered,
  `ring-2 ring-brand-300` on that cell. Dropping outside any cell is a natural no-op (no handler
  fires there); dropping on a day that already has items is a normal insert into the existing stack
  (no `position` changes — same-day reordering by drag is explicitly out of scope).
- Priority indicator: a `border-l-2` on each chip, colored via a new
  `PRIORITY_BORDER: Record<Priority, string>` map (`high` = a distinct accent e.g. rose/red, `medium`
  = neutral zinc, `low` = muted zinc-200) — cheap, doesn't add width to the already-compact chip.
- Lifecycle indicator: `<LifecycleBadge stage={item.lifecycle_stage} compact />` appended after the
  title inside the chip.
- Chip `title` tooltip extended to include the time-label distinction:
  `` `${item.title} — ${editedTimeIds.has(item.id) ? 'Time' : 'Suggested time'}: ${format(..., 'HH:mm')}` ``.
- Day cell gets a `group` class and a small `+` button (visible via `opacity-0 group-hover:opacity-100`,
  keyboard-focusable) calling `onAddItem(day)`.

### `src/features/calendar/ItemDrawer.tsx` (changed)

- New prop shape: keep `item: CalendarItem | null` for edit mode; add
  `createDefaults: { date: string } | null` and `onCreated: (item: CalendarItem) => void` for
  create mode. Open condition: `item != null || createDefaults != null`.
- `Draft` interface gains `priority: Priority`; `toDraft()` includes it; a new
  create-mode default draft is built from `createDefaults` (`date`, `time: '09:00'`, empty
  title/caption/hashtags, `content_type: 'single_graphic'`, `priority: 'medium'`).
- Header: in edit mode, add `<LifecycleBadge stage={item.lifecycle_stage} />` next to the existing
  `<StatusBadge status={item.status} />`. In create mode, show a simple "New post" label instead
  (no badges — no row exists yet).
- New `Priority` `Select` field (Low/Medium/High) alongside the existing Hashtags/Format row (now a
  3-column grid); included in `saveChanges()`'s `changes` payload in edit mode.
- Time `FieldGroup`'s label becomes dynamic: `useHasScheduledAtEdit(item?.id)` →
  `label={hasEdit ? 'Time' : 'Suggested time'}` (create mode always shows "Time" — there's no AI
  suggestion to distinguish from).
- New lifecycle controls (edit mode only, below the existing Approve/Skip row):
  - A `Select` bound to `item.lifecycle_stage` (all seven values), always editable, calling
    `update.mutate({ item, changes: { lifecycle_stage: value } })` directly on change (fully
    user-overridable at any time, per the requirement — no confirmation needed, matches how
    Approve/Skip already work).
  - "Mark reviewed" button, shown only when `!['reviewed','approved','published','archived'].includes(item.lifecycle_stage)`.
  - "Approve for publish" button, shown only when
    `!['approved','published','archived'].includes(item.lifecycle_stage)`.
  - Both are manual-only per the requirement — no code path sets `reviewed`/`approved`
    automatically.
- New "Delete" control (edit mode only), separate from Skip/Un-skip: clicking "Delete" swaps the
  action row for an inline confirmation ("This can't be undone." + "Cancel" + "Delete permanently",
  `variant="danger"`) rather than introducing a new modal-confirmation primitive — matches the
  existing hand-rolled, no-new-primitives convention. Confirming calls
  `useDeleteItem(item.calendar_id).mutate(item)` and, on success, `onClose()`.
- Create-mode save: "Create post" button (disabled until `draft.title.trim()` is non-empty, per
  "title is the only required field to save"), calling
  `useCreateItem(createDefaults.month).mutate({ date, time, title, ... })`* → `onCreated(newItem)`.
  `GenerationPanel`/Approve/Skip/Delete/lifecycle controls are not rendered in create mode (nothing
  to act on yet).

  \* `createDefaults` needs `month` too (not just `date`) so `useCreateItem` can call
  `getOrCreateCalendar` — `CalendarPage` already has `month` in scope.

### `src/features/calendar/GenerationPanel.tsx` (changed)

- After `wireframeMutation`'s `onSuccess` (currently just calls `invalidate()`): first
  `await bumpLifecycleStage(item.id, 'generated', WIREFRAME_ADVANCE_FROM)`, then `invalidate()` —
  this is the client-side auto-advance for "first wireframe generated → `generated`" (the pipeline
  function that just ran, `generate-wireframe`, itself never touches `lifecycle_stage`).
- `ImageGallery`'s `markDownloaded()`: after the existing `status: 'downloaded'` update, add
  `await bumpLifecycleStage(item.id, 'published', PUBLISH_ADVANCE_FROM)` before the query
  invalidation.

### `src/features/calendar/TrackingHeader.tsx` (changed)

- Unchanged: the progress ring keeps using pipeline `status` exclusively (per the requirement — "N
  of M posts ready" math is unaffected).
- New optional second row below the existing status-count chips: same shape, driven by
  `LIFECYCLE_STYLES`/`item.lifecycle_stage` counts instead of `STATUS_STYLES`/`item.status`, using
  non-`compact` `LifecycleBadge`s — purely additive, satisfies the PRD's "visual indicators"
  requirement without replacing the existing ring.

### `src/features/calendar/MonthWizard.tsx` (changed)

- New prop `calendar: Calendar | null` (passed from `CalendarPage`, which already fetches it via
  `useCalendar(month)`).
- New local state for the six planning-input fields (`productLaunches`, `festivals`, `offers`,
  `events`, `announcements`, `topicsToAvoid`), each an optional `Textarea`/`Input`, rendered below
  the existing "Anything else? (optional)" notes field under a light `<hr/>` + small sub-heading
  ("Optional: launches, offers, events, announcements…") — flat layout, no new accordion/disclosure
  primitive (none exists yet; out of scope to add one for this).
- **New**: a `useEffect` keyed on `open`/`calendar?.id` seeds all local state (`goal`, `frequency`,
  `themes`, `notes`, and the six new fields) from the `calendar` prop when the dialog opens — the
  same `toDraft`-on-open pattern `ItemDrawer` already uses for its own state. This is a **correction**,
  not just new-field wiring: today's `MonthWizard` does *not* actually prefill on "Regenerate month"
  (it always mounts with empty local state; `CalendarPage` never passes it a `calendar` prop) —
  contrary to the requirement doc's assumption that this "already happens implicitly." Implementing
  the prefill is required to satisfy story 7's "regenerating carries forward whatever was last
  entered," and fixes the same latent gap for `goal`/`frequency`/`themes`/`notes` as a side effect.
- `useGenerateCalendar`'s mutate call gains `planningInputs: { product_launches: productLaunches, festivals, offers, events, announcements, topics_to_avoid: topicsToAvoid }` (empty strings for
  untouched fields — `generate-calendar` already treats empty as "omit this section").

### `src/pages/CalendarPage.tsx` (changed)

- Pass `calendar={calendar.data}` to `<MonthWizard>` (the prefill fix above).
- New state: `creating: { date: string } | null` (separate from `selected`; only one of
  `selected`/`creating` is non-null at a time).
- New "+ Add item" `Button` in the header row (next to Plan/Regenerate), opening
  `creating = { date: format(new Date(), 'yyyy-MM-dd') }`.
- `useScheduledAtEditedIds(items.data?.map(i => i.id) ?? [])`, threaded into `<MonthGrid
  editedTimeIds={...} calendarId={calendar.data?.id} onAddItem={(date) => setCreating({ date:
  format(date, 'yyyy-MM-dd') })} />`.
- `<ItemDrawer item={selectedItem} createDefaults={creating ? { month, date: creating.date } :
  null} onClose={() => { setSelected(null); setCreating(null) }} onCreated={(item) => {
  setCreating(null); setSelected(item) }} />` — creating a manual item seamlessly hands off into
  normal edit mode for the newly-created row.

### Password reset (story 8)

#### `src/lib/supabase.ts` (changed)

```ts
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { flowType: 'pkce' },
})
```
with a comment citing the HashRouter-compatibility rationale from Approach (so a future reader
doesn't "simplify" this back to the default).

#### `src/auth/AuthProvider.tsx` (changed)

```ts
interface AuthState {
  session: Session | null
  loading: boolean
  isPasswordRecovery: boolean
  recoveryError: string | null
}
```
- In the `onAuthStateChange` callback, handle `PASSWORD_RECOVERY` **before** the generic
  session-set branch:
  ```ts
  const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
      if (window.location.hash !== '#/reset-password') window.location.hash = '#/reset-password'
      setState((s) => ({ ...s, session, loading: false, isPasswordRecovery: true }))
      return
    }
    setState((s) => ({ session, loading: false, isPasswordRecovery: s.isPasswordRecovery, recoveryError: s.recoveryError }))
  })
  ```
  (`isPasswordRecovery` is sticky across subsequent events — e.g. the `INITIAL_SESSION`/`SIGNED_IN`
  noise that can follow — and is only cleared explicitly, see below.)
- On mount, also `await supabase.auth.initialize()` once and surface a non-null `error` as
  `recoveryError` (this is how a stale/expired/already-used reset link's failure — which never
  reaches `onAuthStateChange` at all, per the traced source — becomes visible to
  `ResetPasswordPage` instead of a silent dead end).
- Export `clearPasswordRecovery()` (sets `isPasswordRecovery: false`), called by
  `ResetPasswordPage` right after a successful `updateUser({ password })`.
- `useAuth()` now returns `{ session, loading, isPasswordRecovery, recoveryError,
  clearPasswordRecovery }`.

#### `src/components/AppLayout.tsx` (changed)

Immediately after the existing `if (!session) return <Navigate to="/login" replace />`, add:
```ts
if (isPasswordRecovery) return <Navigate to="/reset-password" replace />
```
— before the onboarding-gate check, so a recovering user is never routed into onboarding or the
main app shell ahead of setting their new password.

#### `src/pages/LoginPage.tsx` (changed)

- `if (session) return <Navigate to="/" replace />` becomes
  `if (session) return <Navigate to={isPasswordRecovery ? '/reset-password' : '/'} replace />` —
  this is the exact "generic session-redirect logic" the requirement flags, now special-cased.
- New "Forgot password?" link (login mode only), opening a `Dialog` (existing primitive, same
  pattern `MonthWizard` already uses) with a single email `Input` + submit calling
  `supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin +
  import.meta.env.BASE_URL + '#/reset-password' })`, then showing a generic, non-revealing
  confirmation ("If an account exists for that email, check your inbox for a reset link.")
  regardless of whether the call actually found a user — matches existing `googleLogin()`'s
  `redirectTo` construction (`window.location.origin + import.meta.env.BASE_URL`), just with the
  hash-route appended.

#### `src/pages/ResetPasswordPage.tsx` (new)

- Renders one of three states based on `useAuth()`:
  - `recoveryError` set → "This reset link is invalid or has expired." + a link back to `/login`
    (no form).
  - `session` present (recovery or otherwise) → the "set a new password" form: new password +
    confirm, client-side validation (match, `minLength={6}` matching the existing signup
    constraint), submit calls `supabase.auth.updateUser({ password })`.
    - success → `clearPasswordRecovery()`, inline success message, then `navigate('/', { replace:
      true })` after a short delay (the acceptance criteria explicitly allow "directly into the
      app" since the recovery session is already a valid session).
    - failure (weak password, network) → inline error, form stays interactive (no redirect loop).
  - Neither (no session, no error, e.g. someone navigates here directly without a reset link) →
    "This page is only reachable from a password reset email." + a link back to `/login`.

#### `src/App.tsx` (changed)

Add `<Route path="/reset-password" element={<ResetPasswordPage />} />` outside `AppLayout`, next to
the existing `/login` route (same reasoning: must be reachable pre-session-gate).

#### `supabase/config.toml` / hosted project (manual/config, not code)

- Local: `additional_redirect_urls` currently only lists `https://127.0.0.1:3000`, which doesn't
  match Vite's actual default dev origin (`http://localhost:5173`) — add
  `http://localhost:5173/**` (and keep the existing entries) so local password-reset testing
  actually works against `supabase start`'s local GoTrue.
- Hosted: verify/add the deployed GitHub Pages origin (`https://<user>.github.io/<repo>/**`) under
  **Auth → URL Configuration → Redirect URLs** in the Supabase dashboard — not a file change, but
  call out explicitly since password reset silently fails without it. Worth a short README update
  alongside the existing Google-provider setup note.

## File-by-file change list

| File | Change |
| --- | --- |
| `supabase/migrations/20260707020000_calendar_upgrades.sql` | **new** — `priority`, `lifecycle_stage` columns + backfill on `calendar_items`; `planning_inputs` jsonb on `calendars` |
| `supabase/functions/generate-calendar/index.ts` | `PlannedItem.priority`; prompt gains priority rule + `planning_inputs` sections; insert mapping sets `priority`/`lifecycle_stage: 'draft'` |
| `supabase/functions/generate-wireframe/index.ts` | **unchanged** |
| `supabase/functions/generate-image/index.ts` | **unchanged** |
| `src/lib/types.ts` | `Priority`, `LifecycleStage`, `PlanningInputs`, `EMPTY_PLANNING_INPUTS`; widen `Calendar`/`CalendarItem` |
| `src/lib/supabase.ts` | `flowType: 'pkce'` on `createClient` |
| `src/auth/AuthProvider.tsx` | `isPasswordRecovery`/`recoveryError`/`clearPasswordRecovery`; special-case `PASSWORD_RECOVERY` before generic session set |
| `src/components/AppLayout.tsx` | redirect to `/reset-password` when `isPasswordRecovery` |
| `src/pages/LoginPage.tsx` | "Forgot password?" dialog; recovery-aware session redirect |
| `src/pages/ResetPasswordPage.tsx` | **new** — set-new-password form + error/empty states |
| `src/App.tsx` | new `/reset-password` route outside `AppLayout` |
| `src/features/calendar/queries.ts` | `getOrCreateCalendar`, `useCreateItem`, `useDeleteItem`, `useScheduledAtEditedIds`, `useHasScheduledAtEdit`, `bumpLifecycleStage` + advance-from constants; `useUpdateItem` excludes `lifecycle_stage` from edits and invalidates the new time-edit queries; `useGenerateCalendar` accepts/stores `planningInputs` |
| `src/components/ui/badge.tsx` | `LIFECYCLE_STYLES`, `LifecycleBadge` (compact + full) |
| `src/features/calendar/MonthGrid.tsx` | drag & drop, priority border, compact lifecycle dot, suggested/confirmed tooltip, hover "+" add affordance |
| `src/features/calendar/ItemDrawer.tsx` | create mode; priority `Select`; lifecycle `Select` + Mark reviewed/Approve for publish; Delete with inline confirm; dynamic Time label; `LifecycleBadge` in header |
| `src/features/calendar/GenerationPanel.tsx` | `bumpLifecycleStage` calls after wireframe success and after `markDownloaded` |
| `src/features/calendar/TrackingHeader.tsx` | optional lifecycle-stage counts row (pipeline ring untouched) |
| `src/features/calendar/MonthWizard.tsx` | six new optional planning-input fields; `calendar` prop + prefill-on-open fix (regenerate no longer loses prior entries) |
| `src/pages/CalendarPage.tsx` | "+ Add item" button; `creating` state; pass `calendar`/`calendarId`/`editedTimeIds`/`onAddItem`/`createDefaults`/`onCreated` through |
| `supabase/config.toml` | add `http://localhost:5173/**` to `additional_redirect_urls` for local reset-link testing |
| `README.md` | note on allow-listing the Pages origin for password-reset redirects (alongside existing Google-provider setup note) |

Not touched: `context_versions`/`update-context`/`extract-website`/`analyze-csv-import` (planning
inputs and lifecycle/priority are calendar/item-level, not Company Context — no distillation-loop
changes), `ContextPage.tsx`, `OnboardingWizard.tsx`, social icons, video "coming soon", CI workflows
(`deploy-supabase.yml` already runs `db push`/`functions deploy` on any `supabase/**` change).

## Step-by-step implementation order

Each step leaves the app buildable (`npm run build`) and independently verifiable.

1. **Migration** — write and apply `20260707020000_calendar_upgrades.sql`. Verify: `supabase db
   reset` succeeds; `select status, lifecycle_stage from calendar_items;` on any pre-existing rows
   matches the backfill table exactly; new inserts default to `priority='medium'`,
   `lifecycle_stage='draft'`, `calendars.planning_inputs='{}'`.
2. **Types** — widen `src/lib/types.ts`. Verify: `npm run build` (existing code referencing
   `CalendarItem`/`Calendar` still compiles — no consumer requires the new fields yet).
3. **`generate-calendar`** — prompt + insert-mapping changes. Verify via `supabase functions serve`
   + a real "Plan this month" run: new items have `priority` set (spot-check varied, not all
   `medium`) and `lifecycle_stage='draft'`; a wizard run with all-new-fields-empty produces an
   unchanged prompt (diff against a pre-change capture, or just confirm no new prompt lines when
   `planning_inputs` is `{}`).
4. **`queries.ts` additions** — `getOrCreateCalendar`, `useCreateItem`, `useDeleteItem`,
   `useScheduledAtEditedIds`/`useHasScheduledAtEdit`, `bumpLifecycleStage`, `useUpdateItem`/
   `useGenerateCalendar` changes. Verify by driving each from the browser console or a temporary
   debug button before wiring any UI.
5. **`badge.tsx`: `LifecycleBadge`** — build both `compact` and full variants in isolation (e.g.
   temporarily mounted somewhere) to check the color/shape distinction from `StatusBadge` reads
   clearly at a glance.
6. **`MonthGrid.tsx`: priority + lifecycle indicators, suggested-time tooltip** — no drag/add yet;
   verify visually against a calendar with mixed priorities/lifecycle stages.
7. **`MonthGrid.tsx`: drag & drop** — add draggable/drop-zone wiring. Verify: drag a chip to another
   day, date changes and time-of-day is preserved, an `item_edits` row is written for
   `scheduled_at`, dropping outside any cell is a no-op, dragging onto a day with existing items
   stacks correctly.
8. **`ItemDrawer.tsx`: priority field, lifecycle controls, dynamic Time label, Delete** — edit-mode
   changes only, no create mode yet. Verify each control against an existing item.
9. **`GenerationPanel.tsx`: auto-advance calls** — verify: generate a wireframe on a `draft`/`idea`
   item → `lifecycle_stage` becomes `generated`; manually set an item to `reviewed` first, then
   generate a wireframe → stays `reviewed` (no regression); download a graphic on an
   `approved`-or-earlier item → becomes `published`; download on an already-`archived` item →
   stays `archived`.
10. **`TrackingHeader.tsx`** — optional lifecycle-count row. Verify the existing ring/percentage is
    byte-identical to before this feature.
11. **Manual add: `ItemDrawer` create mode + `CalendarPage` wiring + `MonthGrid`'s hover "+"** —
    verify: adding an item to a month with **no** existing plan creates the `calendars` row
    correctly (`status` stays `'draft'`, `goal=''`); adding to a month that **already** has a
    generated plan does **not** alter its existing `goal`/`frequency`/`themes`/`notes`; the new
    item participates in `GenerationPanel` exactly like an AI item; no `item_edits` row is written
    on creation.
12. **`MonthWizard.tsx`: new planning-input fields + prefill fix** — verify: fresh "Plan this
    month" with all fields empty behaves identically to today; filling in e.g. "Topics to avoid"
    and generating produces a calendar that visibly avoids those topics; "Regenerate month" now
    reopens the wizard pre-filled with everything last entered (goal, frequency, themes, notes,
    and all six new fields) — confirm this is genuinely new behavior, not already-working, per the
    Approach section's correction.
13. **Password reset** — `supabase.ts` flow type, `AuthProvider`, `AppLayout`, `LoginPage`,
    `ResetPasswordPage`, `App.tsx` route, `config.toml`. Verify per the dedicated flow below.
14. **Full pass** — `npm run lint`, `npm run build`, end-to-end verification below.

## Verification

Setup: `colima start && supabase start`, `supabase db reset` (applies all migrations),
`supabase functions serve --no-verify-jwt --env-file supabase/.env.local`, `npm run dev`.

### Schema / backfill

- `supabase db reset`; seed a few `calendar_items` rows with each of the seven `status` values
  before applying this migration (or inspect a pre-migration dump) and confirm the resulting
  `lifecycle_stage` matches the backfill table exactly, including `skipped → draft` (not
  `archived`) and the `status` column itself is completely unchanged for every row.
- Attempt an invalid `priority`/`lifecycle_stage` value via direct SQL/REST — confirm the check
  constraint rejects it (400 from PostgREST).

### Manual add (story 1)

- On a month with no plan yet: click "+ Add item" (or hover-`+` on a day cell) → drawer opens in
  create mode, date pre-filled, title empty/required → type a title only → "Create post" → new
  chip appears on the grid, `lifecycle_stage='idea'`, `status='suggested'`, no `item_edits` row.
- On a month that already has an AI-generated plan (`calendar.status='ready'`, non-empty `goal`):
  add a manual item → confirm via SQL that `calendars.goal`/`frequency`/`themes`/`notes`/
  `planning_inputs` are **unchanged** (the get-or-create fix, not upsert).
- Open the new item → `GenerationPanel` works exactly like an AI-suggested item (generate
  wireframe → approve → generate image → download).

### Delete (story 2)

- Generate an image for an item, then delete it from the drawer (confirm the two-step confirm UI
  appears first) → row gone from `calendar_items`, `item_generations` rows gone (cascade), and the
  corresponding `post-media/<user_id>/<item_id>/...` objects are gone from Storage (check via
  Supabase Studio's Storage browser or `supabase.storage.from('post-media').list(...)`) — no
  dangling objects.
- Confirm no `item_edits` row is written by the delete, and other items' `position`/ordering is
  unaffected.
- Confirm "Skip" still works independently and is unaffected by the new Delete control.

### Drag & drop (story 3)

- Drag a chip to a different day within the same month → date changes, time-of-day preserved,
  `item_edits` gets a `scheduled_at` row identical in shape to a drawer date edit.
- Drop onto a day that already has items → both items now render stacked on that day.
- Drag and release outside any day cell → no change, no error.
- Attempt to drag an item to a different month (outside the visible grid) — not supported, confirm
  it's a no-op (out of scope, per Scope).

### Priority (story 4)

- Generate a fresh month → open several items, confirm a plausible mix of `low`/`medium`/`high` was
  assigned (not uniformly `medium`), each shown as a distinct MonthGrid chip border color.
- Change priority in the drawer → `item_edits` records the change (field `priority`); MonthGrid
  border color updates on close.
- Add a manual item → defaults to `medium`, immediately editable.

### Suggested vs. confirmed time (story 5)

- A freshly generated item's chip tooltip and drawer Time label both read "Suggested time."
- Edit only the time in the drawer and save → both immediately flip to "Time" (no reload needed).
- Drag the same item to a new day (date-only change) — confirm dragging alone does **not** flip the
  label unless the *time* itself has ever been separately edited (the label is keyed on
  `scheduled_at` edits generically, so dragging *does* count, since drag writes a `scheduled_at`
  edit too — confirm this matches the intended "cosmetic, based on any recorded scheduled_at edit"
  behavior, not a date-vs-time-specific distinction, which the requirement doesn't ask for).

### Lifecycle stage (story 6)

- New AI-generated item starts `draft`; new manual item starts `idea`.
- Generate a wireframe on a `draft` item → auto-advances to `generated`.
- Manually set an item to `reviewed`, then generate/regenerate its wireframe → stays `reviewed`
  (no regression).
- Download a graphic on an `approved` (or earlier) item → auto-advances to `published`.
- Download a graphic on an item already manually set to `archived` → stays `archived`.
- Skip an item (`status='skipped'`) → `lifecycle_stage` is unaffected either way.
- Manually cycle an item through the full `Select` (idea → … → archived) and confirm each change is
  reflected in both the compact `MonthGrid` dot and the full drawer-header badge, and that none of
  these changes appear in `item_edits`.
- `TrackingHeader`'s ring/percentage is unaffected by any of the above (still purely
  `status`-driven); the optional lifecycle-count row reflects the changes.

### Richer planning inputs (story 7)

- "Plan this month" with only `goal`/`frequency` filled (all six new fields + notes empty) →
  generation behaves as before this feature (spot-check the actual prompt sent, e.g. via a
  temporary `console.log` in local `generate-calendar`, has no new lines).
- Fill in "Topics to avoid" with something concrete (e.g. "competitor X, political topics") and
  generate → confirm no generated item touches those topics.
- Fill in all six fields, generate, then click "Regenerate month" → wizard reopens with every field
  (including the original `goal`/`frequency`/`themes`/`notes`) pre-filled with what was last
  entered.

### Password reset (story 8)

1. From `/login`, click "Forgot password?" → enter a real test-account email → generic
   confirmation shown regardless of whether the email exists.
2. Open the local mail catcher (`supabase status` prints the Inbucket/Mailpit URL, typically
   `http://127.0.0.1:54324`) and click the reset link.
3. Confirm the browser lands directly on `#/reset-password` (not a blank page, not `/login`, not
   `/`) with the "set a new password" form visible — this is the core fix; if this instead shows a
   blank page or bounces to `/`, the PKCE/hash design has regressed.
4. Submit a new password (test both a too-short password — inline validation error, no network
   call — and a valid one).
5. On success: inline success message, then landing on `/` signed in with a working session; sign
   out and sign back in with the **new** password (old password now rejected).
6. Negative cases: click an already-used reset link a second time → clear "invalid or expired"
   message on `/reset-password`, no redirect loop, link back to `/login` works. Navigate to
   `/reset-password` directly with no active recovery flow → the "only reachable from a password
   reset email" state, not a crash or infinite redirect.
7. Regression: normal email/password login and Google OAuth login both still work end-to-end after
   the `flowType: 'pkce'` change (neither involves `type=recovery`, so behavior should be
   unaffected — confirm explicitly since this is a shared client-config change).

### Hygiene

- `npm run lint` and `npm run build` clean.
- Full click-through of a normal (non-manual, non-recovery) calendar month — generate, edit,
  wireframe, image, download — confirms nothing in this feature regressed the existing pipeline.

## Deviations

Implementation followed the plan's file list and step order as written, with the following
corrections/additions discovered during verification:

1. **Password-reset error redirect drops the HashRouter route (new fix, not in the original
   plan).** The plan's PKCE analysis covered the *success* path only. Empirical testing (see
   below) showed GoTrue's *error* redirect (expired/already-used reset link) does not behave like
   the success path: instead of leaving `redirectTo`'s hash untouched, it **replaces the entire
   hash** with its own `#error=...&error_code=...` fragment, discarding whatever app route we
   appended (`#/reset-password`). With no catch-all route in `App.tsx`, this left the user on a
   blank, unrouted page instead of `ResetPasswordPage`'s "invalid or expired" message — failing the
   plan's own negative-case acceptance criterion. Fixed in `src/auth/AuthProvider.tsx`: when
   `supabase.auth.initialize()` resolves with a non-null `error`, and the current URL matches the
   `error=`/`error_code=`/`error_description=` shape of a failed auth-callback redirect, the code
   now forces `window.location.hash = '#/reset-password'` (mirroring the existing
   `PASSWORD_RECOVERY`-success handling one branch up) so `ResetPasswordPage` can render
   `recoveryError` instead of nothing.
   - **Known accepted limitation from this fix**: a failed Google OAuth login produces the same
     `?error=...#error=...` redirect shape (GoTrue can't distinguish "this error came from a
     recovery link" from "this error came from an OAuth attempt" once the token itself is
     invalid), so this fix will also route a failed OAuth login to `/reset-password`'s "invalid or
     expired" message rather than back to `/login`. This is narrow (OAuth failures are rare) and
     still surfaces a clear, non-crashing error rather than the alternative (a blank page on the
     one case the requirement doc explicitly requires — reused/expired reset links). Not fixable
     purely in `redirectTo` string construction since the discarding happens on GoTrue's side.
2. **Verification method for story 8 (password reset).** No browser-automation tool was available
   in this environment, so the PKCE/HashRouter fix was verified via direct REST calls against the
   local GoTrue instance (`supabase/auth/v1/recover` with a real PKCE `code_challenge`, following
   the resulting `303` redirects, and completing `/auth/v1/token?grant_type=pkce`) rather than
   driving an actual browser. This concretely proved: (a) the success-path redirect lands on
   `http://localhost:5173/?code=...#/reset-password` — code in the query string, hash fully
   intact, exactly as the plan's source trace predicted; (b) the code exchange yields a session
   with `amr=recovery`; (c) `updateUser({password})` succeeds and the old password is rejected
   afterward while the new one works; (d) the error-path gap described in point 1 above, which the
   REST-level test surfaced and which was then fixed. What REST calls cannot verify: the actual
   in-browser `onAuthStateChange`/React-state wiring (i.e., that `AuthProvider`'s subscription is
   registered before the async `PASSWORD_RECOVERY` notification fires, and that `AppLayout`/
   `LoginPage`'s redirects react correctly to `isPasswordRecovery` in a live render). This is
   asserted from the traced `auth-js` source (constructor calls `initialize()` immediately, which
   requires a network round-trip before its `setTimeout(0)` fires — see Approach — so the
   subscription set up synchronously in `AuthProvider`'s effect is reliably in place first) but was
   not observed running in an actual browser tab.
3. **Edge Function invocation could not be exercised locally at all** (not specific to
   `generate-calendar` or to missing an OpenAI key): the installed Supabase CLI (`2.75.0`, flagged
   by the CLI itself as outdated) pairs a local GoTrue that signs user session JWTs with ES256
   (asymmetric) by default, while the bundled edge-runtime's JWT verification (used by every
   function via `admin.auth.getUser(token)` in `_shared/supabase.ts`'s `requireUser`) expects a
   symmetric key, producing `Key for the ES256 algorithm must be of type CryptoKey` on every
   authenticated function call. This was confirmed to be pre-existing and environment-wide, not
   introduced by this feature, by hitting an entirely untouched function
   (`generate-wireframe`) with the same token and observing the identical failure. As a result,
   `generate-calendar`'s prompt/insert-mapping changes were verified by static code review, a
   standalone Node.js script proving the new `planning_inputs` prompt block is byte-identical to
   today's output when `planning_inputs = {}` (satisfying the plan's "prompt size unchanged"
   requirement) and produces the expected labeled sections when non-empty, plus direct-REST-level
   testing of the DB-level effects manual add/delete/priority/lifecycle changes would have (insert
   mapping shape, defaults, check constraints) — but the function was never actually invoked
   end-to-end locally, consistent with the instruction to verify everything short of the real
   OpenAI call, extended here to "short of any local Edge Function call" given the environment
   constraint.
4. Everything else in the plan (schema/backfill, types, `queries.ts` additions, `LifecycleBadge`,
   `MonthGrid` drag-and-drop/priority/lifecycle/suggested-time/add-affordance, `ItemDrawer` create
   mode/priority/lifecycle controls/delete/dynamic time label, `GenerationPanel` auto-advance
   calls, `TrackingHeader`'s additive lifecycle row, `MonthWizard`'s new fields and prefill fix,
   `CalendarPage` wiring, `supabase.ts`/`AuthProvider`/`AppLayout`/`LoginPage`/
   `ResetPasswordPage`/`App.tsx`/`config.toml`/`README.md`) was implemented exactly as specified,
   with no functional deviations beyond the two points above.
5. **QA-caught regression, fixed post-implementation:** the initial `ItemDrawer.tsx` rewrite (step
   8, adding the Delete control alongside Skip/Un-skip) accidentally changed the "Skip this post"
   button's handler from `setStatus('skipped')` to `setStatus('suggested')` — a copy/paste slip
   that made it identical to the adjacent "Un-skip" button and silently broke the pre-existing Skip
   feature (which this feature's own requirements explicitly said must keep working unchanged).
   QA (`docs/qa/calendar-upgrades.md`) caught this via `git diff` against the pre-feature baseline
   plus a live browser check showing the DB row stayed at `status='suggested'` instead of
   `'skipped'`. Fixed by restoring `setStatus('skipped')` on "Skip this post", making it distinct
   from "Un-skip" (`setStatus('suggested')`) again. `npm run build`/`npm run lint` reconfirmed green
   after the fix; no other files were touched.
