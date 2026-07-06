# Plan: openai-byok

Requirements: `docs/requirements/openai-byok.md` (all open questions resolved 2026-07-06 —
Vault-preferred storage, shared key removed with no fallback, mandatory onboarding step, reactive
gating for existing users with proactive disable of the calendar Generate button as a nice-to-have).

## Approach

**Storage-mechanism finding (checked live, not assumed).** Started the local stack
(`colima start && supabase start`, Supabase CLI 2.75.0, Postgres 17.6) and confirmed
`supabase_vault` is **already installed by default** (`select * from pg_available_extensions where
name = 'supabase_vault'` → `installed_version 0.3.1`, no `create extension` needed). I smoke-tested
the actual primitives against the running container (`vault.create_secret`, `vault.update_secret`,
`vault.decrypted_secrets`, then a full throwaway `openai_keys` table + three wrapper functions in a
rolled-back transaction) — everything works end to end: create → decrypt → replace → remove, and
`information_schema.role_table_grants` confirms `anon`/`authenticated` have **zero** grants on
`vault.secrets`/`vault.decrypted_secrets` (only `postgres` and `service_role` do), so the plaintext
key is unreachable via `supabase-js` with the anon key even if every RLS policy on a wrapper were
deleted by mistake. **Decision: use Supabase Vault, no fallback AES encryption / no
`OPENAI_KEY_ENCRYPTION_SECRET` needed** — the resolved-questions doc's fallback path is moot on this
CLI/Postgres pairing.

One real gotcha the smoke test caught and the migration below fixes: Postgres/Supabase's default
privileges (`pg_default_acl` shows `postgres`'s default ACL for schema `public` auto-grants
`EXECUTE` on every new function to `anon` **and** `authenticated`, not just `PUBLIC`). A bare
`revoke all ... from public` after `create function` does **not** revoke this — I verified
`has_function_privilege('anon', ..., 'execute')` returned `true` until the migration also does
`revoke execute on function ... from public, anon, authenticated` explicitly, then `grant ... to
service_role`. Every wrapper function below carries that explicit revoke.

**Design:** one new table `public.openai_keys` (one row per user: `vault_secret_id` + `last_four` +
`validated_at`, nothing else) with a **select-only** RLS policy — no client-side insert/update/
delete policy exists at all, so even a compromised anon-key client can only ever read its own
last-4/validated-at metadata, never write a row (which would otherwise let a user point
`vault_secret_id` at someone else's secret) or read the plaintext. All writes happen through three
`security definer` SQL functions (`set_openai_key`, `remove_openai_key`, `get_decrypted_openai_key`)
whose `EXECUTE` is granted only to `service_role`, called via `admin.rpc(...)` from Edge Functions —
the same "service-role bypasses RLS, function must verify ownership" posture the rest of the app
already uses, just one layer more locked down because this is the first genuine credential gtmhero
stores. A new Edge Function `save-openai-key` (action: `'save' | 'remove'`) is the only place that
calls `set_openai_key`/`remove_openai_key`, after validating the key with one `GET
https://api.openai.com/v1/models` call. `_shared/openai.ts`'s `chatJSON`/`generateImage` gain a
leading `apiKey: string` parameter; a new `_shared/keys.ts` exports `resolveOpenAIKey(admin,
userId)` (throws a typed `NoOpenAIKeyError` when no row exists) and every AI-calling function calls
it once, right after its existing ownership check, before doing anything with side effects. A new
`_shared/errors.ts` exports `aiErrorResponse(err)` centralizing the three-way split every one of the
five functions now needs: `NoOpenAIKeyError` → `422` with `code: 'no_openai_key'`; an OpenAI-side
failure (rate limit/quota/model access — `chatJSON`/`generateImage` already throw a distinctive
`OpenAI (chat|image generation) failed (...)` message) → `502` with `code: 'openai_error'` and a
"your OpenAI account returned an error" prefix; everything else unchanged. `errorResponse` in
`_shared/cors.ts` gains an optional third `code` argument (backward compatible) so the JSON body
carries `{ error, code }`; `src/lib/api.ts`'s `invokeFunction` throws a new `ApiError extends Error`
with `.code` set from that field, so every mutation call site can cheaply check
`isNoOpenAIKeyError(err)` and render one shared `<OpenAIKeyGateBanner/>` instead of the raw message.

Rationale for one function + one shared resolver over five bespoke checks: it's the smallest surface
that satisfies "every entry point reaches the same friendly gated state" (story 5) — a single
`NoOpenAIKeyError` → single `aiErrorResponse` mapping → single frontend banner component means the
five call sites differ only in *where* they call `resolveOpenAIKey`, not in *how* they handle its
failure. Discarded alternative: giving each function its own inline "no key" check/message — rejected
because the acceptance criterion is explicitly about consistency across five different code paths,
and duplicating the message string five times is exactly how gtmhero would end up with five
different wordings after the next edit to one of them.

## Schema changes

New file `supabase/migrations/20260706120000_openai_keys.sql` (never edit the applied
`20260706000001_init.sql`; timestamp sits after `init` same-day, before `csv-import`'s
still-unimplemented planned `20260707000001_csv_uploads.sql`):

```sql
-- Per-user OpenAI API key storage for BYOK. The plaintext key lives only in
-- Supabase Vault (pre-installed on both local and hosted Supabase Postgres —
-- confirmed via `select * from pg_available_extensions where name =
-- 'supabase_vault'` showing installed_version 0.3.1 on Supabase CLI 2.75.0 /
-- Postgres 17.6; no `create extension` needed). This table only ever stores a
-- Vault secret id + small metadata; the raw key is never selectable through
-- PostgREST by anon/authenticated — vault.secrets/vault.decrypted_secrets
-- grant SELECT only to postgres/service_role, and the RPCs below additionally
-- revoke EXECUTE from anon/authenticated as defense in depth (Postgres's
-- default ACLs on schema public auto-grant EXECUTE on new functions to
-- anon/authenticated, not just PUBLIC — a bare "revoke ... from public" does
-- NOT remove that; confirmed by testing, hence the explicit revoke below).

create table public.openai_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  vault_secret_id uuid not null,
  last_four text not null,
  validated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.openai_keys enable row level security;

-- Select-only: client-visible metadata (has-a-key / last 4 chars /
-- validated_at). No insert/update/delete policy for authenticated/anon at
-- all -- every write goes through the security-definer RPCs below, called
-- only by the service-role save-openai-key Edge Function.
create policy "own openai_keys select" on public.openai_keys
  for select using (auth.uid() = user_id);

create or replace function public.get_decrypted_openai_key(p_user_id uuid)
returns text
language sql
security definer
set search_path = public, vault
as $$
  select vault.decrypted_secrets.decrypted_secret
  from public.openai_keys
  join vault.decrypted_secrets on vault.decrypted_secrets.id = public.openai_keys.vault_secret_id
  where public.openai_keys.user_id = p_user_id;
$$;

revoke execute on function public.get_decrypted_openai_key(uuid) from public, anon, authenticated;
grant execute on function public.get_decrypted_openai_key(uuid) to service_role;

create or replace function public.set_openai_key(p_user_id uuid, p_api_key text, p_last_four text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_existing_secret_id uuid;
begin
  select vault_secret_id into v_existing_secret_id
  from public.openai_keys where user_id = p_user_id;

  if v_existing_secret_id is not null then
    perform vault.update_secret(v_existing_secret_id, p_api_key);
    update public.openai_keys
      set last_four = p_last_four, validated_at = now(), updated_at = now()
      where user_id = p_user_id;
  else
    insert into public.openai_keys (user_id, vault_secret_id, last_four, validated_at)
    values (
      p_user_id,
      vault.create_secret(p_api_key, 'openai_key_' || p_user_id::text,
                           'OpenAI API key for gtmhero user ' || p_user_id::text),
      p_last_four,
      now()
    );
  end if;
end;
$$;

revoke execute on function public.set_openai_key(uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_openai_key(uuid, text, text) to service_role;

-- Deletes the caller's key entirely (row + underlying Vault secret). Never
-- touches calendars/items/generations/context -- only future AI calls.
create or replace function public.remove_openai_key(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_secret_id uuid;
begin
  select vault_secret_id into v_secret_id
  from public.openai_keys where user_id = p_user_id;

  delete from public.openai_keys where user_id = p_user_id;

  if v_secret_id is not null then
    delete from vault.secrets where id = v_secret_id;
  end if;
end;
$$;

revoke execute on function public.remove_openai_key(uuid) from public, anon, authenticated;
grant execute on function public.remove_openai_key(uuid) to service_role;
```

`security definer` functions run as their owner (`postgres`, who also owns `public.openai_keys`),
which bypasses RLS on that table the same way the service-role Edge Function client already bypasses
RLS everywhere else — the function body is the ownership check (it only ever operates on the
`p_user_id` passed in by the trusted service-role caller).

`src/lib/types.ts` gets one new interface (metadata only — no plaintext field exists to type):

```ts
export interface OpenAIKeyStatus {
  hasKey: boolean
  lastFour: string | null
  validatedAt: string | null
}
```

No changes to `ContextContent`, `CalendarItem`, or any other existing type.

## Edge Functions

### New: `supabase/functions/save-openai-key/index.ts`

Follows the `_shared` pattern: CORS preflight, `adminClient()` + `requireUser`, `jsonResponse`/
`errorResponse`. Body: `{ action: 'save', api_key: string } | { action: 'remove' }`.

- `action: 'remove'` → `admin.rpc('remove_openai_key', { p_user_id: user.id })` → `{ removed: true }`.
- `action: 'save'` (default when `api_key` present):
  1. Trim `api_key`; empty → `400`.
  2. Validate: `fetch('https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer ' +
     api_key } })`.
     - `res.ok` → proceed.
     - `401`/`403` → `422`, `code: 'invalid_key'`, message "This key doesn't look valid — check for
       typos or an extra space." (nothing persisted).
     - any other non-ok status, or the `fetch` itself throwing (network/timeout) → `502`,
       `code: 'validation_failed'`, message "Couldn't verify this key right now — check your
       connection and try again." (nothing persisted — distinct from "invalid" per story 2).
  3. `last_four = api_key.slice(-4)`; `admin.rpc('set_openai_key', { p_user_id: user.id, p_api_key:
     api_key, p_last_four: last_four })`.
  4. `jsonResponse({ last_four, validated_at: new Date().toISOString() })`.

No prompt/model call here beyond the validation `GET /v1/models` — this function does not use
`chatJSON`/`generateImage` at all, so it is not one of the "five AI-calling functions" and does not
call `resolveOpenAIKey` (it's how the key gets created in the first place).

### Changed: `supabase/functions/_shared/openai.ts`

```ts
export async function chatJSON<T>(apiKey: string, system: string, user: string): Promise<T> { ... }
export async function generateImage(
  apiKey: string,
  prompt: string,
  size: '1024x1024' | '1024x1536' | '1536x1024' = '1024x1024',
): Promise<Uint8Array> { ... }
```

Both use `apiKey` in the `Authorization` header instead of a module-level `API_KEY()`. Delete
`API_KEY()` entirely — no `OPENAI_API_KEY` read anywhere in this file anymore (resolved question 2:
no fallback). `CHAT_MODEL`/`IMAGE_MODEL` constants and their env overrides are untouched (model
choice, not credentials, stay project-level secrets per the requirements doc).

### New: `supabase/functions/_shared/keys.ts`

```ts
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'

export class NoOpenAIKeyError extends Error {
  constructor() {
    super('No OpenAI API key on file for this user.')
    this.name = 'NoOpenAIKeyError'
  }
}

/** Resolves the authenticated caller's own OpenAI key via the Vault-backed
 * get_decrypted_openai_key RPC (service-role only). Throws NoOpenAIKeyError
 * when the user has never saved one, or removed it. */
export async function resolveOpenAIKey(admin: SupabaseClient, userId: string): Promise<string> {
  const { data, error } = await admin.rpc('get_decrypted_openai_key', { p_user_id: userId })
  if (error) throw error
  if (!data) throw new NoOpenAIKeyError()
  return data as string
}
```

### New: `supabase/functions/_shared/errors.ts`

```ts
import { errorResponse } from './cors.ts'
import { NoOpenAIKeyError } from './keys.ts'

/** Standard catch-block mapping for every AI-calling function: "no key on
 * file" (→ Settings) vs. the caller's own OpenAI account erroring (rate
 * limit/quota/model access) vs. everything else. */
export function aiErrorResponse(err: unknown): Response {
  if (err instanceof NoOpenAIKeyError) {
    return errorResponse(
      'Add your OpenAI API key in Settings to generate content.',
      422,
      'no_openai_key',
    )
  }
  const message = err instanceof Error ? err.message : String(err)
  if (message === 'Unauthorized') return errorResponse(message, 401)
  if (/^OpenAI (chat|image generation) failed/.test(message)) {
    return errorResponse(`Your OpenAI account returned an error: ${message}`, 502, 'openai_error')
  }
  return errorResponse(message, 500)
}
```

### Changed: `supabase/functions/_shared/cors.ts`

```ts
export function errorResponse(message: string, status = 400, code?: string): Response {
  return jsonResponse(code ? { error: message, code } : { error: message }, status)
}
```

### Changed: the five existing AI-calling functions

Each gets one new line — `const apiKey = await resolveOpenAIKey(admin, user.id)` — placed right
after the existing ownership check and *before* any status-mutating side effect, and its `catch`
block's message-building collapses to `return aiErrorResponse(err)` (keeping any existing
status-rollback logic that runs before that return). `chatJSON`/`generateImage` calls get `apiKey`
prepended as their first argument. No prompt/business-logic changes.

- **`generate-calendar/index.ts`** — resolve the key immediately after the calendar
  ownership `select` and *before* the `update({ status: 'generating' })` call (so a user with no key
  never sees a pointless generating→failed flicker); pass `apiKey` into the `chatJSON` call. Catch
  block keeps `if (calendarId) await admin.from('calendars').update({ status: 'failed' })...` then
  `return aiErrorResponse(err)`.
- **`generate-wireframe/index.ts`** — resolve the key after the item lookup, keeping the existing
  video-type `422` check first (video is rejected regardless of key state — no key round trip
  needed for that path). Pass `apiKey` into `chatJSON`.
- **`generate-image/index.ts`** — resolve the key right after the item lookup and *before* the
  `update({ status: 'generating' })` call (same flicker-avoidance reasoning as generate-calendar).
  Pass `apiKey` into every `generateImage(...)` call inside the `Promise.all` map. Catch block keeps
  its existing "roll status back to `wireframe_ready`" logic, then `return aiErrorResponse(err)`.
- **`update-context/index.ts`** — resolve the key **inline, only in the two branches that actually
  call `chatJSON`**: right before the distill `chatJSON` call, and right before the change-summary
  `chatJSON` call (the `else` branch's inner `else`, reached only when `current.content` exists and
  differs from `newContent`). The "no current content yet" branch (`changeSummary = body.note ||
  'Initial business context.'`) and the "unchanged" short-circuit (`jsonResponse({ unchanged: true,
  ... })`) are untouched and never call `resolveOpenAIKey` — this is what keeps "non-AI paths...
  unaffected by key gating" (story 5's last bullet) literally true. Catch block: `return
  aiErrorResponse(err)`.
- **`extract-website/index.ts`** — resolve the key immediately after `requireUser`, before parsing
  the body / crawling (fail fast, no wasted crawl budget on a user with no key). Pass `apiKey` into
  the `chatJSON` call. Catch block keeps the existing `CrawlError` branch first, then falls through
  to `return aiErrorResponse(err)` for everything else.

### Dependency note for `analyze-csv-import` (not built this cycle)

`plans/csv-import.md` describes a not-yet-built function that will also call `chatJSON`. When it's
implemented, it must call `resolveOpenAIKey(admin, user.id)` exactly like the five functions above
and pass the result as `chatJSON`'s first argument — it must **not** read a project-wide secret.
Flag this to whoever picks up `csv-import` next (e.g. a one-line addendum to `plans/csv-import.md`
at that time); this plan does not modify that file.

## Frontend changes

- **`src/lib/api.ts`** — add `export class ApiError extends Error { code?: string; constructor(message: string, code?: string) { super(message); this.name = 'ApiError'; this.code = code } }`.
  `invokeFunction` throws `new ApiError(payload.error, payload.code)` wherever it currently throws a
  plain `Error` from a parsed `{ error }` payload (both the `context.json()` branch and the
  `data.error` branch at the bottom), preserving today's behavior for callers that only read
  `.message`.
- **`src/lib/aiGate.ts`** (new, tiny) —
  ```ts
  import { ApiError } from './api'
  export const NO_OPENAI_KEY_CODE = 'no_openai_key'
  export function isNoOpenAIKeyError(err: unknown): boolean {
    return err instanceof ApiError && err.code === NO_OPENAI_KEY_CODE
  }
  ```
- **`src/components/ui/openai-key-gate-banner.tsx`** (new) — the one shared "add your key" banner,
  `<Link to="/settings">` (react-router, works fine under `HashRouter`), used at every gated call
  site instead of the raw `error.message` whenever `isNoOpenAIKeyError(error)` is true.
- **`src/features/settings/queries.ts`** (new) — mirrors the
  `src/features/onboarding/queries.ts` hook shape:
  - `useOpenAIKeyStatus()`: `useQuery({ queryKey: ['openai-key-status', userId], enabled: !!userId,
    queryFn: ... })` selecting `last_four, validated_at` from `openai_keys` via `.maybeSingle()`
    (RLS-scoped, no `user_id` filter needed) and shaping into `OpenAIKeyStatus`.
  - `useSaveOpenAIKey()`: mutation wrapping `invokeFunction<{ last_four: string; validated_at: string
    }>('save-openai-key', { action: 'save', api_key })`; `onSuccess` seeds
    `['openai-key-status', userId]` immediately (same pattern as
    `useSaveOnboardingContext` seeding `['context-current', userId]`) then invalidates.
  - `useRemoveOpenAIKey()`: mutation wrapping `invokeFunction('save-openai-key', { action: 'remove'
    })`; `onSuccess` seeds `{ hasKey: false, lastFour: null, validatedAt: null }` then invalidates.
- **`src/pages/SettingsPage.tsx`** (new) — first Settings surface in the app:
  - Billing notice (story 7): a short paragraph — "GTM Hero uses your own OpenAI account for every
    AI generation (calendar planning, wireframes, graphics, context summaries) — usage is billed
    directly to you." with links to `https://platform.openai.com/usage` and
    `https://openai.com/api/pricing/`. Rendered above/alongside the key card, always visible
    regardless of key state (one-time expectation-setting copy, no in-app metering per scope).
  - No key on file (`hasKey === false`) or in "replace" mode: a form with one `Input type="password"`
    (never rendered as plaintext once saved) + "Save & validate" `Button` (`loading={save.isPending}`).
    Inline error text switches on `err instanceof ApiError && err.code`: `'invalid_key'` → "This key
    doesn't look valid — check for typos or an extra space."; `'validation_failed'` → "Couldn't
    verify this key right now — check your connection and try again."; anything else → `err.message`.
  - Key on file (`hasKey === true`, view mode): a `Badge` "Key saved, ending in ****`{lastFour}`" +
    "Validated `{formatted validatedAt}`" + `Button variant="secondary"` "Replace key" (flips to the
    form above, pre-empty, same validate-then-save path — never shows the old key) + `Button
    variant="danger"` "Remove key".
  - Remove is a distinct, explicit action per story 3: clicking "Remove key" opens the existing
    `Dialog` component with a confirmation ("Removing your key means no AI generation will work until
    you add a new one. Your calendars, items, generations, and business context are not affected.")
    and a `Button variant="danger"` that actually calls `useRemoveOpenAIKey().mutate()` — never a bare
    `onClick` that just clears the field.
- **`src/components/AppLayout.tsx`** — add a `Settings` nav item (lucide `Settings` icon) alongside
  Calendar/Context: `{ to: '/settings', label: 'Settings', icon: Settings }`. No new gating logic in
  `AppLayout` itself — existing users are never blocked from any route by a missing key (story 5),
  only individual AI actions are gated (reactively) at their own call sites.
- **`src/App.tsx`** — add `<Route path="/settings" element={<SettingsPage />} />` as a sibling of `/`
  and `/context` inside the existing `AppLayout` route.
- **`src/features/onboarding/OnboardingWizard.tsx`** — new mandatory step inserted between "Basics"
  and "Analyze" (story 4). `type Step = 1 | 2 | 3 | 4` (`1` Basics, `2` OpenAI key — new, `3` Analyze,
  `4` Review & approve); `StepIndicator`'s `steps` array becomes `['Basics', 'OpenAI key', 'Analyze',
  'Review & approve']`.
  - `continueFromBasics()` now always advances to `setStep(2)` (the key step) regardless of whether
    a website URL was entered — both the extraction path and the manual path go through it first,
    per story 4's last-but-one bullet.
  - New step 2 body reuses `useOpenAIKeyStatus`/`useSaveOpenAIKey` from
    `src/features/settings/queries.ts` (no duplicated key-save logic): password input + "Save &
    validate" button; on success shows the same masked "Key saved, ending in ****abcd" state as
    Settings; a short one-line billing note (reuses the Settings copy, shortened). A "Continue"
    button is **disabled until `openaiKeyStatus.data?.hasKey === true`** — this is the hard gate
    (client-enforced, matching the existing "no context version → onboarding" gate's own
    client-side-only enforcement style, not a server-side block). "Back" returns to step 1.
  - `startAnalyze()`/`skipAnalyze()` now set `setStep(4)` (was `3`); the analyze step's "Back" button
    now returns to `setStep(2)` (was `backToBasics()` → step 1) — going back from Analyze lands on
    the key step, not all the way to Basics; a new/kept "Back to basics" affordance is not required
    since the key step already has its own Back to step 1.
  - Review step (`step === 4`, was `step === 3`)'s "Back" goes to `setStep(websiteUrl ? 3 : 2)` (was
    `2 : 1`); "Re-analyze website" goes to `setStep(3)` (was `2`); the `if (step === 3 && hasDraft)`
    dirty-check in `setField` becomes `step === 4`.
  - `finish()` gets one defensive guard before calling `save.mutate(...)`: if
    `!openaiKeyStatus.data?.hasKey`, `setStep(2)` and return instead of submitting — belt-and-braces
    given the Continue-button gate above already prevents reaching step 4 without a key.
  - Note for implementers: `update-context`'s very first save for a brand-new user (no
    `current.content` yet, which is exactly onboarding's case) does **not** itself call `chatJSON`
    today — `changeSummary` is just `body.note`. The mandatory key step therefore isn't gating a
    literal AI call at that specific moment, but it correctly gates the "Analyze my website" step
    (which does call AI) and every context save/distill the user makes afterward from the Context
    page — and matches the resolved requirement's literal instruction ("inserted before the Analyze
    my website step... blocks completion until a validated key is on file") regardless.
- **Reactive gating at the other four entry points** (story 5) — each site already has an
  `isError`/`error` it renders; swap the raw message for the shared banner when the error is a
  no-key error:
  - **`src/features/calendar/MonthWizard.tsx`** — `generate.isError && (isNoOpenAIKeyError(generate.error) ? <OpenAIKeyGateBanner /> : <p className="text-sm text-red-600">{generate.error.message}</p>)`.
  - **`src/features/calendar/GenerationPanel.tsx`** — same swap for the combined
    `wireframeMutation.error ?? imageMutation.error` rendered near the bottom of the panel (covers
    both wireframe gen/regen and image gen/regen — all four flow through the same two mutations).
  - **`src/pages/ContextPage.tsx`** — the `save` mutation's `onError` currently does
    `setFeedback(err.message)`; track a second `feedbackKind: 'info' | 'error' | 'gate'` alongside
    `feedback` (or simplest: check `save.error` directly at render time the same way MonthWizard
    does, instead of routing through the `feedback` string) and render `<OpenAIKeyGateBanner/>` when
    `isNoOpenAIKeyError(save.error)`, covering both "Save new version" (change-summary path) and
    "Learn from my edits" (distill path) — the two AI-calling actions on this page. The non-AI
    "unchanged" success path (`data.unchanged`) is untouched.
- **Nice-to-have proactive disable (calendar's main Generate button, per resolved question 4)** —
  **`src/pages/CalendarPage.tsx`**: call `useOpenAIKeyStatus()`; when it has loaded and
  `hasKey === false`, wrap the "Plan this month" / "Regenerate month" `Button` in the existing
  `Tooltip` component with label "Add your OpenAI API key in Settings first" and `disabled` — same
  pattern already used for the disabled social-publish buttons in `GenerationPanel.tsx`. This only
  ever applies to existing users past onboarding (new users can't reach this page without a key at
  all, per the hard onboarding gate), and is purely additive: the reactive gate above still fires if
  a key is removed in another tab mid-session, since disabling is a query-state UI nicety, not a
  substitute for the server-side gate.

## File-by-file change list

| File | Change |
| --- | --- |
| `supabase/migrations/20260706120000_openai_keys.sql` | **new** — `openai_keys` table + RLS (select-only) + 3 security-definer RPCs |
| `supabase/functions/save-openai-key/index.ts` | **new** — validate-then-save / remove |
| `supabase/functions/_shared/keys.ts` | **new** — `resolveOpenAIKey`, `NoOpenAIKeyError` |
| `supabase/functions/_shared/errors.ts` | **new** — `aiErrorResponse` (shared catch-block mapping) |
| `supabase/functions/_shared/openai.ts` | `chatJSON`/`generateImage` take a leading `apiKey`; delete `API_KEY()`/`OPENAI_API_KEY` read |
| `supabase/functions/_shared/cors.ts` | `errorResponse` gains optional `code` param |
| `supabase/functions/generate-calendar/index.ts` | resolve key before `status: 'generating'`; pass `apiKey` to `chatJSON`; `aiErrorResponse` in catch |
| `supabase/functions/generate-wireframe/index.ts` | resolve key after item lookup (video check stays first); pass `apiKey`; `aiErrorResponse` |
| `supabase/functions/generate-image/index.ts` | resolve key before `status: 'generating'`; pass `apiKey` to every `generateImage` call; `aiErrorResponse` |
| `supabase/functions/update-context/index.ts` | resolve key inline in the distill branch and the change-summary branch only; `aiErrorResponse` |
| `supabase/functions/extract-website/index.ts` | resolve key right after `requireUser`; pass `apiKey`; `aiErrorResponse` (after the existing `CrawlError` branch) |
| `src/lib/types.ts` | add `OpenAIKeyStatus` |
| `src/lib/api.ts` | add `ApiError` (carries `.code`); `invokeFunction` throws it |
| `src/lib/aiGate.ts` | **new** — `isNoOpenAIKeyError` |
| `src/components/ui/openai-key-gate-banner.tsx` | **new** — shared "add your key" banner + Settings link |
| `src/features/settings/queries.ts` | **new** — `useOpenAIKeyStatus`, `useSaveOpenAIKey`, `useRemoveOpenAIKey` |
| `src/pages/SettingsPage.tsx` | **new** — add/replace/remove UI, masked display, billing notice |
| `src/components/AppLayout.tsx` | add Settings nav item |
| `src/App.tsx` | add `/settings` route |
| `src/features/onboarding/OnboardingWizard.tsx` | new mandatory step 2 (OpenAI key); renumber steps 2→3 (Analyze), 3→4 (Review) and all `setStep` call sites |
| `src/features/calendar/MonthWizard.tsx` | gate-aware error rendering |
| `src/features/calendar/GenerationPanel.tsx` | gate-aware error rendering (covers wireframe + image gen/regen) |
| `src/pages/ContextPage.tsx` | gate-aware error rendering (covers change-summary + distill) |
| `src/pages/CalendarPage.tsx` | nice-to-have: disable Generate/Regenerate button + tooltip when no key |
| `supabase/.env.local` | remove the placeholder `OPENAI_API_KEY` line (no longer read by any function); local dev now adds a real key through the running app's Settings page instead |
| `README.md` | replace the "Set the OpenAI key for Edge Functions" one-time-setup step with: nothing to set for OpenAI — each user adds their own key in-app; keep `OPENAI_CHAT_MODEL`/`OPENAI_IMAGE_MODEL`/`OPENAI_IMAGE_QUALITY` as the only remaining optional secrets |

No changes to `supabase/functions/extract-website/crawl.ts`, `src/features/calendar/queries.ts`,
`src/features/calendar/MonthGrid.tsx`, `src/features/calendar/ItemDrawer.tsx`,
`src/features/calendar/TrackingHeader.tsx`, or any `item_edits`/`context_versions` logic —
this feature only changes *how* the OpenAI credential is obtained, never the prompts, schema shape,
or learning-loop behavior around it.

## Step-by-step implementation order

Each step leaves the app buildable (`npm run build`) and independently verifiable.

1. **Migration** — write and apply `20260706120000_openai_keys.sql` locally (`supabase db reset` or
   `supabase migration up`). Verify with the SQL smoke test below (table + RPC grants) before
   touching any Edge Function.
2. **`_shared` plumbing** — `keys.ts`, `errors.ts`, `openai.ts` signature change, `cors.ts` `code`
   param. Nothing calls the new signature yet; `npm run build` isn't affected (Deno functions aren't
   part of the Vite build) but `supabase functions serve` should still boot cleanly.
3. **`save-openai-key` function** — build and curl-test in isolation (valid key, invalid key,
   network-failure simulation, remove, replace) before wiring any frontend to it.
4. **Update the five AI-calling functions** — one at a time, each independently curl-testable: with
   no key on file (expect `422`/`no_openai_key`), then after saving a real key via
   `save-openai-key` (expect success, matching today's behavior), then with a deliberately garbage
   key already saved that OpenAI itself rejects at call time (expect `502`/`openai_error`, not
   `no_openai_key`).
5. **Frontend: `api.ts`/`aiGate.ts`/banner component** — small, no visible behavior change yet since
   nothing calls `isNoOpenAIKeyError` until later steps.
6. **Settings page** — `features/settings/queries.ts`, `SettingsPage.tsx`, nav item, route. Verify
   save/replace/remove end to end against the real functions from step 3.
7. **Onboarding wizard step** — renumber steps, add the key step, wire the hard Continue-button gate
   and `finish()` guard. Verify both the extraction path and the manual path pass through it and
   cannot reach Review without a validated key.
8. **Reactive gating at the four remaining entry points** — MonthWizard, GenerationPanel, ContextPage
   error rendering; CalendarPage proactive-disable nice-to-have.
9. **Docs/env cleanup** — `supabase/.env.local`, `README.md`; if a shared `OPENAI_API_KEY` secret is
   set on the linked hosted project, run `supabase secrets unset OPENAI_API_KEY` as part of rollout
   (not required for local dev, which never had project secrets to begin with beyond `.env.local`).
10. **Full pass** — `npm run lint`, `npm run build`, end-to-end verification below.

## Verification

**Setup:** `colima start && supabase start`, `supabase db reset` (applies the new migration),
`supabase functions serve --env-file supabase/.env.local` (this file no longer needs
`OPENAI_API_KEY` after step 9 — the served functions never read it), `npm run dev`. You need one real
OpenAI API key (yours) to exercise the actual validate/generate paths.

**Migration/RPC sanity (SQL, before any function code):**

```sh
docker exec -i supabase_db_gtmhero psql -U postgres -d postgres -c \
  "select has_function_privilege('anon', 'public.get_decrypted_openai_key(uuid)', 'execute'),
          has_function_privilege('authenticated', 'public.get_decrypted_openai_key(uuid)', 'execute'),
          has_function_privilege('service_role', 'public.get_decrypted_openai_key(uuid)', 'execute');"
# expect: f | f | t
```

**`save-openai-key` in isolation:**

```sh
JWT=$(curl -s "http://127.0.0.1:54321/auth/v1/token?grant_type=password" \
  -H "apikey: $ANON_KEY" -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"..."}' | jq -r .access_token)

# invalid key -> 422 invalid_key, nothing stored
curl -s http://127.0.0.1:54321/functions/v1/save-openai-key \
  -H "Authorization: Bearer $JWT" -H "Content-Type: application/json" \
  -d '{"action":"save","api_key":"sk-not-a-real-key"}' | jq .

# real key -> 200, { last_four, validated_at }; confirm via
# select last_four, validated_at from openai_keys; (as postgres) shows exactly one row
# and select decrypted_secret from vault.decrypted_secrets; (as postgres) shows the real key,
# but the same select run as the anon/authenticated role (or via supabase-js with the anon key)
# must error/return nothing.
curl -s http://127.0.0.1:54321/functions/v1/save-openai-key \
  -H "Authorization: Bearer $JWT" -H "Content-Type: application/json" \
  -d '{"action":"save","api_key":"'"$REAL_OPENAI_KEY"'"}' | jq .

# replace -> still exactly one row in openai_keys, new last_four, old vault secret overwritten not duplicated
# remove -> { removed: true }; row gone; vault.secrets row gone
curl -s http://127.0.0.1:54321/functions/v1/save-openai-key \
  -H "Authorization: Bearer $JWT" -H "Content-Type: application/json" -d '{"action":"remove"}' | jq .
```

**The five AI-calling functions, each in both states:**

- No key on file → every one of `generate-calendar`, `generate-wireframe`, `generate-image`,
  `update-context` (with `{"distill":true}` and with a changed `content` against an existing
  version), `extract-website` returns `422` with `{"error":"Add your OpenAI API key in
  Settings to generate content.","code":"no_openai_key"}`.
- `update-context` **without** a key, called with the "no current content yet" shape (first-ever
  save) or with identical `content` (unchanged) → succeeds normally, no `no_openai_key` error —
  confirms the non-AI paths stay ungated.
- A garbage-but-present key (save a fake key directly into `openai_keys`/Vault via SQL, bypassing
  validation, to simulate "valid at save time, now revoked") → the underlying `chatJSON`/
  `generateImage` call itself 401s → `502` with `code: 'openai_error'` and a "Your OpenAI account
  returned an error" message, never `no_openai_key`.
- Real key on file → all five behave exactly as before this feature (unchanged prompts/outputs).

**Browser end-to-end:**

1. **New user** — sign up → onboarding lands on Basics → Continue always goes to the new "OpenAI
   key" step (try both with and without entering a website URL first) → Continue is disabled until a
   key validates → paste an invalid key (inline error, not stored) → paste a real key (masked
   confirmation, Continue enables) → (website path) Analyze my website succeeds → Review → Save &
   finish → lands on Calendar. Confirm in SQL exactly one `openai_keys` row for this user.
2. **New user, manual path** — same, but skip the website field/step; confirm the key step still
   appears before Review and blocks it identically.
3. **Existing user regression** — a user who completed onboarding before this feature (or in local
   dev, a fresh user whose context row already has a version, simulating "existing"): never sees the
   onboarding wizard again; lands straight on Calendar with no key on file.
4. **Reactive gating, existing user with no key** — click "Plan this month" (see the disabled/
   tooltip nice-to-have first, then force the call e.g. via curl or by re-enabling in devtools) →
   banner "Add your OpenAI API key in Settings to generate content." with a working `/settings` link,
   not a raw error/spinner/500. Repeat for: generate wireframe, regenerate wireframe (with feedback),
   generate image, regenerate one slide, Context page "Save new version" (after editing a field),
   Context page "Learn from my edits" (after making at least one item edit).
5. **Add a key via Settings, retry** — after adding a key in `/settings`, every one of the six
   actions above now succeeds normally; the calendar's Generate button is no longer disabled.
6. **Replace/remove in Settings** — replace shows the same validate-then-save path (old key fully
   overwritten — confirm only one `openai_keys` row and the old key string no longer decrypts to
   anything, since `vault.update_secret` in place). Remove requires the explicit confirm dialog;
   afterward the masked display flips to "no key" state and any generate action immediately shows
   the gate banner again; confirm no calendars/items/generations/context rows were touched by
   add/replace/remove.
7. **Hygiene** — `npm run lint`, `npm run build` clean; grep the repo for `OPENAI_API_KEY` outside
   `_shared/openai.ts`'s model-override constants and `README.md`/`.env.local` cleanup — should be
   zero remaining reads of a shared key to serve a user request.

## Deviations

Implemented as planned with the following small deviations, none of which change the security
model or any acceptance criterion:

1. **`generate-image/index.ts`: key resolution ordering.** The plan said "resolve the key right
   after the item lookup and before `status: 'generating'`." I placed `resolveOpenAIKey` after the
   existing "no approved wireframe found" `422` check instead (still before the `status:
   'generating'` mutation). Rationale: that check is a cheap, always-required precondition
   independent of the key; failing fast on it avoids resolving a key (a Vault RPC round trip) for a
   request that's going to 422 either way. Verified: `generate-image` with no wireframe and no key
   on file still returns the wireframe-missing 422, not `no_openai_key` — matches the "ownership/
   precondition checks run before key resolution" pattern already used by `generate-wireframe`'s
   video-type check.

2. **Shared `keyErrorMessage` helper, not planned explicitly.** The plan described the
   invalid_key/validation_failed/fallback message mapping only in `SettingsPage.tsx`'s prose and
   didn't say to share it with the onboarding wizard's key step. Since both places need the exact
   same three-way mapping (and the plan's own stated rationale for `aiErrorResponse` is "avoid the
   next edit producing five different wordings"), I factored it into one exported
   `keyErrorMessage(err)` in `src/lib/aiGate.ts` and imported it from both `SettingsPage.tsx` and
   `OnboardingWizard.tsx`'s step 2, rather than duplicating the same three `if` branches twice.

3. **`CalendarPage.tsx`: proactive disable applied to both "Plan this month" buttons.** The plan
   named "the calendar's main Generate button" (singular). The page actually renders two: the
   header button (shown once a calendar exists in any state) and a second full-size CTA inside the
   empty-state card (shown when there's no plan yet for the month). Disabling only the header
   button would have left the empty-state CTA active and immediately failing for a keyless user, so
   I applied the same `disabled` + `Tooltip` treatment to both.

4. **Onboarding step-transition helper names.** The plan specifies the required transitions (e.g.
   "Continue is disabled until `hasKey===true`", "Back returns to step 1", "analyze step's Back
   goes to step 2 not `backToBasics()`") but doesn't name every function. I added
   `continueFromKeyStep()` (step 2 → 3 if a website URL was entered, else → 4) and renamed the
   existing `backToBasics()` to `backFromAnalyze()` since it now targets step 2, not step 1. All
   named transition targets in the plan (`continueFromBasics` → 2 always; `startAnalyze`/
   `skipAnalyze` → 4; review's Back → `websiteUrl ? 3 : 2`; "Re-analyze website" → 3; `finish()`
   guard → 2 when no key) are implemented exactly as specified.

5. **Local-dev-only note (not a code deviation):** the local Supabase CLI's GoTrue issues ES256-
   signed JWTs that the bundled `supabase functions serve` gateway's own JWT verifier rejects
   (`JWSInvalid`/`ERR_JWS_INVALID`) before a request ever reaches a function — a pre-existing
   environment quirk unrelated to this feature (already documented in `CLAUDE.md`'s Commands
   section, which prescribes `--no-verify-jwt`). All curl-based function testing below was run with
   `supabase functions serve --no-verify-jwt --env-file supabase/.env.local`; each function's own
   `requireUser` (which calls `admin.auth.getUser(token)` against Supabase Auth directly) still
   performed real JWT verification, so this does not weaken any test performed.

6. **`CLAUDE.md` line 31 now slightly stale, left unedited.** It still says the `--env-file` "file
   must define `OPENAI_API_KEY`" — no longer true after this feature (`supabase/.env.local` no
   longer sets it and no function reads it). Per this task's constraints, CLAUDE.md is not mine to
   edit; flagging here for whoever next touches that file.

## Addendum: QA-found defect fix (2026-07-06)

QA (`docs/qa/openai-byok.md`) found a Medium-severity defect in `update-context`'s "unchanged
content" short-circuit (`supabase/functions/update-context/index.ts`): it compared
`JSON.stringify(current.content) === JSON.stringify(newContent)`, which is sensitive to object key
*order*. Postgres jsonb does not preserve the frontend's insertion order when it round-trips
`current.content` back out of the database, so this comparison practically never matched even for
semantically-identical content — an existing no-key user who edits nothing and clicks "Save new
version" fell through to the AI change-summary branch and got wrongly gated with the "add your
key" banner instead of "No changes to save." This bug predates `openai-byok` (present since
`a98b854`, the original `JSON.stringify` equality check), but BYOK's key-gating is what surfaced it
as a user-visible regression of this feature's own acceptance criterion ("non-AI paths... unaffected
by key gating"), so it's fixed here.

**Fix:** added a `stableStringify()` helper in `update-context/index.ts` that recursively sorts
object keys before serializing (arrays keep positional order; primitives serialize as before), and
swapped the equality check to `stableStringify(current.content) === stableStringify(newContent)`.
No other files changed.

**Verified live** against the local stack (fresh no-key user): saved an initial context, then
re-submitted byte-for-byte-identical field values in a *different* key order (reproducing the
jsonb round-trip reordering) — now correctly returns `{"unchanged": true, "version_id": "..."}`
instead of `422 no_openai_key`. Confirmed the genuinely-changed-content path is unaffected: a real
content change still proceeds to the AI change-summary branch and (for this still-keyless test
user) correctly gates with `422 no_openai_key`, as intended. `npm run build` and `npm run lint`
stayed green (this file is a Deno Edge Function, outside the Vite/tsc build graph, so it was
verified via `supabase functions serve` rather than `tsc`).
