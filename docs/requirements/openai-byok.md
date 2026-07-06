# Bring Your Own OpenAI Key (BYOK)

Feature slug: `openai-byok`

## Problem / goal

In the user's words: "every user should have the option to use their own OpenAI API key, and
remove our default OpenAI key."

Today every AI-calling Edge Function (`generate-calendar`, `generate-wireframe`,
`generate-image`, `update-context`, `extract-website`) authenticates to OpenAI with a single
shared `OPENAI_API_KEY` secret set on the Supabase project (`supabase/functions/_shared/openai.ts`).
All usage across all users bills to one account controlled by gtmhero. The user wants to shift
this: every user brings their own OpenAI API key, and the shared platform key goes away, so
usage/cost is the user's own and not something gtmhero has to fund or meter as the product grows.

Goal: give every user a place to save (and later update/remove) their own OpenAI API key, have
every existing AI entry point use that key instead of a shared secret, and make it unambiguous
what happens — and what a user should do — when no key is on file.

## User stories

### 1. User adds their own OpenAI API key

As a user, I can enter my OpenAI API key somewhere in the app so gtmhero uses my own OpenAI
account for all AI generation.

Acceptance criteria:
- A Settings area exists (new — no Settings surface exists in the app today) reachable from the
  main app nav, alongside Calendar and Context.
- The user can paste an OpenAI API key into a field and save it.
- After saving, the key is never redisplayed in plaintext — the UI shows a masked indicator
  (e.g. "Key saved, ending in ****abcd") and a way to replace or remove it, never the raw value
  again, consistent with treating it as a secret.
- Saving persists the key such that every subsequent AI-calling Edge Function invocation for
  this user uses it (see stories 4-6).
- The save action gives immediate feedback: success, or a clear error if the key is malformed or
  rejected (see story 2, validation).

### 2. Saving validates the key before committing

As a user, when I save my OpenAI key I find out immediately if I typo'd it or it's invalid,
rather than discovering it mid-generation deep in a wizard.

Acceptance criteria:
- On save, the backend makes one lightweight call to OpenAI (e.g. `GET /v1/models`) using the
  submitted key before persisting it.
- If OpenAI rejects the key (401/403) or the call fails in a way that indicates an invalid key,
  the save is rejected with a clear inline error ("This key doesn't look valid — check for typos
  or an extra space") and nothing is stored.
- If the validation call itself fails for a transient/network reason (not an auth rejection),
  the user gets a distinct, retryable error rather than being told the key is invalid.
- Successful validation and save happen as a single user-facing action (no separate "test" step
  the user must remember to click).

### 3. User updates or removes their key

As a user, I can replace my key with a new one, or remove it entirely.

Acceptance criteria:
- Replacing follows the same validate-then-save path as story 1/2; the old key is fully
  overwritten (never kept alongside the new one).
- Removing the key is a distinct, explicit action (not just clearing a masked field) and results
  in no key on file — the user immediately sees the "no key" state (story 5) and is told what
  removing it means (no AI generation will work until a new key is added).
- Removing a key never deletes any existing content (calendars, items, generations, context) —
  only future AI calls are affected.

### 4. Mandatory onboarding step: add your OpenAI key before the wizard can proceed

As a new user, onboarding requires me to add a working OpenAI API key before I can use the
"Analyze my website" extraction step or reach the app — mirroring how the business-context
wizard itself is already mandatory.

Acceptance criteria:
- The onboarding wizard (`OnboardingWizard.tsx`, from `onboarding-website-extraction`) gains a
  new required step: add and validate an OpenAI API key. This step is inserted before the
  "Analyze my website" step, since extraction itself needs a key to run.
- The wizard cannot be completed (context cannot be approved/saved) without a validated key on
  file — same hard-gate posture as the existing "no context version → onboarding" redirect in
  `AppLayout`.
- The manual-entry path (no website / skip extraction) still requires the key step first — the
  key is needed for the context save's AI change-summary step too, not just extraction.
- Existing users (who already completed onboarding under the old flow, before this feature)
  are NOT retroactively blocked by this new step — see story 5 for how they're gated instead.

### 5. Consistent "no key" experience for existing users and every other AI entry point

As an existing user with no OpenAI key on file (added before this feature, or having removed
their key since), every place in the app that would otherwise call OpenAI tells me the same
clear thing — add a key — rather than failing in five different ways.

Acceptance criteria:
- Entry points affected: calendar generation, wireframe generation/regeneration, image
  generation/regeneration, context save's AI change-summary step, context "Learn from my edits"
  (distill). (Website extraction is covered by the mandatory onboarding gate in story 4 for new
  users; existing users don't see onboarding again per story 4's last bullet.)
- A user with no key on file who triggers any of these sees a single, consistent message/prompt
  ("Add your OpenAI API key in Settings to generate content") with a direct link/action to
  Settings, not a raw error, a stuck spinner, or a generic 500.
- Proactive disabling of the most prominent action (the calendar's main "Generate" button) is
  preferred where cheap to add; at minimum every entry point must reach a friendly gated state
  rather than a raw failure.
- `update-context` non-AI paths (e.g. saving a context version when content is unchanged, which
  today short-circuits before calling OpenAI) are unaffected by key gating — only the
  AI-calling paths within it (change-summary generation, distill) are gated.

### 6. Every AI-calling Edge Function uses the caller's own key

As a user, once I've added my key, all generation (calendar, wireframes, images, context
summaries/distill, website extraction) runs against my own OpenAI account and bills to me, not
to a shared gtmhero account.

Acceptance criteria:
- No AI-calling Edge Function reads a project-wide `OPENAI_API_KEY` secret to serve a user
  request; each function resolves the key for the authenticated caller and uses only that.
- Model ID overrides (`OPENAI_CHAT_MODEL`, `OPENAI_IMAGE_MODEL`, `OPENAI_IMAGE_QUALITY`) keep
  working exactly as today — those are model choices, not credentials, and stay project-level
  secrets.
- The shared platform `OPENAI_API_KEY` secret is removed from use for serving user requests (see
  Open Questions for whether it's kept as an ops fallback or deleted outright).
- Errors from the user's own key (rate limits, quota exceeded, model access denied) are
  surfaced distinctly from "no key on file" — a user with a valid-but-quota-exhausted key should
  not see the "add your key" message, but a clear "your OpenAI account returned an error: ..."
  message instead, so they know to check their own OpenAI billing/usage rather than re-adding a
  key that is in fact fine.

### 7. Users understand billing now goes through their own OpenAI account

As a user, I understand that using gtmhero's AI features now costs me money directly through my
own OpenAI account.

Acceptance criteria:
- The Settings area where the key is added includes a clear, plain-language note that OpenAI
  usage (chat and image generation) will be billed to the user's own OpenAI account, with a link
  to OpenAI's pricing/usage dashboard.
- This is a one-time expectation-setting note in the UI copy — gtmhero does not build any
  in-app cost estimation, usage metering, or spend caps as part of this feature (out of scope,
  below).

## Scope

In scope (this iteration):
- A new Settings page/area (first in the app) for adding, validating, replacing, and removing a
  per-user OpenAI API key.
- Secure server-side storage of the key, never returned to the client in plaintext after the
  initial save.
- Key validation against OpenAI at save time (lightweight models-list-style call).
- Updating every existing AI-calling Edge Function (`generate-calendar`, `generate-wireframe`,
  `generate-image`, `update-context`, `extract-website`) to resolve and use the calling user's
  own key instead of the shared `OPENAI_API_KEY` secret.
- A new mandatory step in the onboarding wizard (story 4) that hard-gates completion on having a
  validated key on file, inserted before the "Analyze my website" step.
- A consistent "add your key" gating experience for existing users across every other AI entry
  point listed in story 5.
- Removing the shared platform key entirely for serving user requests — no fallback (see
  Resolved Questions below).
- User-facing copy noting that OpenAI usage now bills to the user's own account.

Out of scope (this iteration):
- Any billing, usage metering, cost estimation, or spend-cap feature inside gtmhero itself —
  OpenAI's own billing is the only mechanism; gtmhero only sets the expectation in copy.
- Support for OpenAI-compatible third-party providers, multiple keys per user, or per-workflow
  keys (e.g. a different key for chat vs. image) — one key per user for all AI calls.
- Team/workspace-level key sharing (each account is a single user/workspace per existing model;
  no multi-seat concept exists yet).
- The not-yet-built `analyze-csv-import` function (see Dependencies below) — this feature does
  not implement it, only establishes the key-resolution pattern it must later follow.
- Social publishing, video generation — unchanged, still "coming soon" per v1 scope.
- Any change to `generate-calendar`/`generate-wireframe`/`generate-image`/`update-context`/
  `extract-website`'s actual prompts, business logic, or output shape beyond how they obtain the
  OpenAI key.
- Retroactively re-running past generations that were made under the old shared key.

## Data & AI impact

- **New/changed tables:** a new place to store one OpenAI API key per user is required — either
  a new table (e.g. `user_secrets` / a column on an existing per-user row) scoped by
  `user_id` with RLS, or a Vault-backed secret referenced by an id stored in such a row (see Open
  Questions for the storage-mechanism recommendation). Whatever the shape, this is the first
  place gtmhero stores a user-supplied credential, so it needs its own RLS policy scoped to
  `auth.uid() = user_id` for any client-visible metadata (e.g. "is a key set", "last 4 chars",
  "validated at") — the plaintext key itself must never be selectable by the anon-key client
  under RLS, only readable by the service-role Edge Functions that need it.
- **RLS implications:** unlike every existing table, this one holds a genuine secret, not just
  private business content. The RLS policy (or Vault access pattern) must guarantee the raw key
  is unreachable via `supabase-js` with the anon key even under a correct RLS policy mistake
  scenario (i.e., prefer storing the plaintext/encrypted value in a column that is never
  selected by any client-safe view, or in Vault where only service-role can decrypt) — this is
  the central architectural decision, flagged as an open question below.
- **Edge Functions:**
  - New: a small key-management surface (save/validate + remove) — likely a new Edge Function
    (e.g. `save-openai-key`) since validation requires calling OpenAI with the service-role
    context, following the existing `_shared` pattern (CORS, `requireUser`, `jsonResponse`/
    `errorResponse`).
  - Changed: `_shared/openai.ts` changes from a project-secret-only `API_KEY()` to a
    per-call key resolved for the authenticated user; every caller (`generate-calendar`,
    `generate-wireframe`, `generate-image`, `update-context`, `extract-website`) must pass the
    resolved user id (or key) through, since `chatJSON`/`generateImage` today take no caller
    identity at all. This is a signature change to the shared helper affecting all five existing
    functions.
  - The not-yet-built `analyze-csv-import` (see `plans/csv-import.md`) also calls `chatJSON` and
    will need to follow whatever key-resolution pattern this feature establishes — noted as a
    dependency for its (still separate) implementation, not designed here.
  - New prompt: none: the validation call is a plain `GET /v1/models`, not a chat/image
    generation call, so it doesn't touch `chatJSON`/`generateImage` or existing prompts.
- **Context-versioning loop:** unaffected in shape — `update-context`'s AI paths (change-summary,
  distill) still produce the same `context_versions` rows; they simply source their OpenAI
  credential differently. A user with no key on file cannot distill or get an AI change summary
  (gated per story 5, or blocked from reaching this point at all by story 4's onboarding gate for
  new users); this does not change what's stored once a key is present.
- **`item_edits` learning loop:** unaffected — `item_edits` capture is a Postgres-level concern
  in the frontend (`useUpdateItem`), independent of which OpenAI key later reads the digest.

## Dependencies / reconciliation notes

- `plans/csv-import.md` is an approved-but-unimplemented plan for a new `analyze-csv-import`
  function that also calls `chatJSON`. That plan predates this feature and does not yet account
  for per-user keys. This requirements doc does not redesign `csv-import`; the architect
  implementing this feature should leave a clear note (or the csv-import plan's own review) that
  `analyze-csv-import`, when built, must resolve the caller's own key exactly like the other five
  functions do post-this-feature, not read a project-wide secret.

## Resolved questions (user decisions, 2026-07-06)

1. **Where/how is the key stored server-side?**
   **Supabase Vault** (`supabase_vault` extension), with app-level AES encryption (a new
   `OPENAI_KEY_ENCRYPTION_SECRET` Edge Function secret) as the fallback if Vault turns out
   unavailable/awkward in the pinned local CLI version. Either way: store only a Vault secret id
   (or ciphertext) + small metadata (last 4 chars, `validated_at`) in a normal RLS-protected table
   row — the plaintext key itself is never selectable by the anon-key client. The architect
   should confirm local CLI support for Vault before committing to it and fall back if needed.
   (Default accepted.)

2. **Does the shared `OPENAI_API_KEY` secret stay as an admin/ops fallback, or is it removed
   entirely with no fallback?**
   **Removed entirely, no fallback.** Matches the user's literal instruction. A user with no key
   cannot generate anything; story 5 (existing users) and story 4 (new users, via the mandatory
   onboarding gate) make that state clear and actionable everywhere. (Default accepted.)

3. **Should adding an OpenAI key become a mandatory, gated step of onboarding, or purely an
   optional Settings action discovered at first use?**
   **Mandatory onboarding step — the non-default option.** The user chose the harder gate: a new
   required step in the onboarding wizard (story 4), inserted before "Analyze my website" (which
   itself needs a key to run), blocks completion until a validated key is on file. Existing users
   who completed onboarding before this feature shipped are not retroactively sent back through
   onboarding — they're gated reactively per story 5 instead.

4. **Should Settings/the app proactively disable AI-triggering buttons when no key is on file, or
   is reactive gating (after the user clicks) acceptable for this iteration?**
   **Reactive-but-consistent for this iteration** (every entry point in story 5 catches the "no
   key" condition and shows the same message/link), with proactive disabling of the calendar's
   main "Generate" button as a nice-to-have if time allows — not a hard requirement to instrument
   every generate/regenerate button app-wide. (Default accepted.) Note this only applies to
   *existing* users per story 5; new users can't reach any generate button without a key at all,
   per story 4's hard onboarding gate.
