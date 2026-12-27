# Generation Job Queue

Feature slug: `generation-job-queue`

## Problem / goal

Today every AI generation step for a single-graphic post is a synchronous Edge Function call that
the browser waits on: `GenerationPanel` calls `generate-wireframe` and `generate-image` via
`invokeFunction` and blocks until the response arrives. That causes three problems the user wants
fixed:

1. **Wireframes are not ready when the month is.** After `generate-calendar` fills a month, the
   user has to open every single-graphic post and click "Generate wireframe" one at a time before
   anything can be approved. The user wants a layout wireframe drafted automatically for every
   `single_graphic` item as soon as the month is generated (carousels and video are skipped), billed
   to the user's own OpenAI key (BYOK).
2. **Several graphics at once are fired in parallel and tied to the open tab.** Graphic (image)
   generation stays manual, one post at a time, but when the user triggers 2, 3 or more graphics
   they must be properly queued and processed in order, not fired in parallel, and they must keep
   going if the tab is closed.
3. **Long-running AI work should not live inside request/response.** gtmhero will be self-hosted
   on Supabase on a DigitalOcean droplet. Long-running AI work (the automatic wireframes and all
   graphic renders) moves out of Edge Functions into a Postgres-backed job queue processed by a
   separate Deno worker process (one more container alongside self-hosted Supabase). Browser and
   Edge Functions only enqueue. The worker reuses the existing Deno code in
   `supabase/functions/_shared/` (prompts, brand kit, references, visual styles, design rules,
   OpenAI helpers, key resolution).

**Approved stack exception.** The separate worker process is an approved, documented exception to
the CLAUDE.md fixed-stack rule (Supabase for DB/Auth/Storage/Edge Functions). Supabase is still the
only database, auth, storage and Realtime provider; OpenAI is still the only AI provider and still
BYOK. The exception must be written down in CLAUDE.md and README as part of this feature.

## User stories

### 1. Wireframes are drafted automatically after month generation

As a user, when I generate (or regenerate) a month, a layout wireframe is drafted in the background
for every single-graphic post, so I can go straight to reviewing layouts.

Acceptance criteria:
- When `generate-calendar` succeeds, exactly one wireframe job is enqueued per inserted item with
  `content_type = 'single_graphic'`. No jobs are enqueued for `carousel` or `video` items.
- `generate-calendar` itself still returns as soon as the items are inserted; it does not wait for
  any wireframe. The month grid renders immediately with every single-graphic item showing a
  "Queued" (or "Drafting wireframe") state.
- If `generate-calendar` fails, no wireframe jobs are enqueued.
- If enqueueing the wireframe jobs fails after the items were inserted, the month generation is
  still reported as successful (items are not rolled back); affected items simply have no wireframe
  and the manual "Generate wireframe" action remains available. The failure is logged server-side.
- An auto-drafted wireframe is indistinguishable from a manually generated one: same prompt, same
  `item_generations` row shape (kind `'wireframe'`, `attempt_no`, `is_selected`, `graphic_prompt`,
  `alt_text`, `asset_requests`, `visual_style`, `copy_warnings`), same item side effects as today's
  manual path (`calendar_items.status` becomes `'wireframe_ready'`; `lifecycle_stage` advances to
  `'generated'` only from `idea`/`draft`, matching `WIREFRAME_ADVANCE_FROM`).
- The wireframe job reads the item, its visual style, the current business context and the item's
  reference uploads at the time it **runs**, not when it was enqueued (so a style change made while
  queued is honored).
- At run time the job skips itself (ends as `canceled` with a short reason, no OpenAI call) if the
  item no longer exists, is no longer `single_graphic`, or already has a selected wireframe (for
  example the user generated one manually in the meantime).
- Auto-drafting applies only to items created by `generate-calendar`. Items added manually
  ("+ Add item") or switched to `single_graphic` later keep the existing manual "Generate wireframe"
  action.
- Auto wireframes are never followed by an automatic graphic render. Graphic generation remains a
  user action.

### 2. Graphic generation is queued, not fired in parallel

As a user, I can click "Generate graphic" on several posts in a row and each one is queued and
rendered in turn, without keeping the tab open.

Acceptance criteria:
- Clicking "Generate graphic" (first render) or "Regenerate" with feedback (whole graphic or a
  single slide, as today) enqueues an image job and returns immediately. The button does not spin
  for the duration of the render; the panel switches to the job's live status.
- Any unsaved manual edits to the wireframe text, `graphic_prompt` and `alt_text` are persisted
  before the job is enqueued (same as today), so the job renders what the user approved.
- Image jobs for one user run **one at a time**, in the order they were enqueued (FIFO per user).
  The worker also enforces a small global concurrency cap across all users (value configurable
  via worker environment; architect picks the default).
- The render itself produces exactly what today's `generate-image` produces: same prompts
  (`composedPrompt` / legacy `imagePrompt` fallback), brand kit logo plus item reference uploads as
  references, the visual style recorded on the approved wireframe, PNG(s) uploaded to the private
  `post-media` bucket under `<user_id>/<item_id>/...`, `item_generations` (kind `'image'`) rows
  with a bumped `attempt_no`, `is_selected` moved to the new attempt per slide, `user_feedback`
  stored.
- The image job renders from the selected wireframe as it is when the job starts running. While an
  image job for an item is queued or running, the item drawer disables editing and regenerating
  that item's wireframe and changing its visual style, with a short explanation (for example
  "Wait for the queued graphic to finish or cancel it to edit the layout.").
- "Generate graphic" still requires an approved (selected) wireframe; with none, the action is
  unavailable in the UI and the enqueue is rejected server-side with a clear message.
- Jobs keep running and complete if the user closes the tab or signs out; on return, the grid and
  drawer show the final result.

### 3. Live job status on the calendar grid and in the item drawer

As a user, I can see where each post is in the queue without refreshing.

Acceptance criteria:
- Every job has one of these states: `queued`, `running`, `succeeded`, `failed`, `canceled`.
- **Month grid:** each item with an active (queued or running) or recently failed job shows a
  compact indicator: "Queued", "Drafting wireframe" / "Rendering graphic" while running, or
  "Failed" (with retry available from the drawer). Succeeded jobs show nothing extra; the item's
  normal status display takes over.
- **Item drawer (`GenerationPanel`):** shows the active job for the item with
  - queued: its position in the **user's own** queue for that job kind (for example "Queued, 3rd
    in line"); positions never reveal other users' jobs or global queue length;
  - running: a running indicator (and, for retries, which attempt it is, for example
    "Retrying, attempt 2 of 3");
  - failed: the error message and a Retry action;
  - a Cancel action while queued (see story 4).
- Status changes appear in the open browser within a few seconds without a manual refresh
  (Supabase Realtime or polling; architect decides). On completion the generations and items
  queries refresh so the new wireframe or graphic appears automatically.
- Status updates arriving for items not on screen do not cause errors or full-page refetch storms.
- All UI copy for these states follows the project rule: no em dashes.

### 4. Cancel a queued job

As a user, I can cancel a job that has not started yet.

Acceptance criteria:
- A `queued` job can be canceled by its owner from the item drawer; it moves to `canceled` and is
  never picked up by the worker. No OpenAI call is made and nothing is billed.
- A `running` job cannot be canceled in this iteration (the Cancel action is hidden or disabled
  with a tooltip once it is running).
- Canceling an auto-wireframe job leaves the item with no wireframe and the manual
  "Generate wireframe" action available. Canceling an image job leaves the item's status and
  existing images untouched.
- Cancel is race-safe: if the worker claims the job at the same moment, exactly one outcome wins
  (either it is canceled and never runs, or it runs and the cancel is rejected with "Already
  started").

### 5. Failures, retries and the missing-key gate

As a user, when a job fails I understand why and can retry it.

Acceptance criteria:
- **Transient failures** (OpenAI rate limit 429 that is not a quota error, OpenAI 5xx, network
  timeouts, temporary Storage/DB errors) are retried automatically by the worker with backoff, up
  to a fixed maximum number of attempts (architect picks, for example 3). Only after the last
  attempt fails does the job become `failed`.
- **Permanent failures** fail immediately without retry: no OpenAI key on file, invalid/revoked key
  (OpenAI 401/403), insufficient quota, content-policy rejection, missing approved wireframe, item
  not found / not owned.
- **No key (the 422 `no_openai_key` equivalent):** when `resolveOpenAIKey` throws
  `NoOpenAIKeyError` the job fails with a machine-readable error code `no_openai_key` and the same
  user-facing message as today ("Add your OpenAI API key in Settings to generate content."). The
  drawer renders the shared `<OpenAIKeyGateBanner/>` for such a failed job instead of a raw error,
  and the grid shows the item as failed. Other OpenAI account errors carry the `openai_error` code
  and message, mirroring `aiErrorResponse`.
- No-key failures also apply when enqueueing from the browser: if the user has no key, the enqueue
  is rejected up front with `no_openai_key` and the gate banner is shown (no job is created that is
  certain to fail). Jobs already queued when a key is removed fail at run time as above.
- Failed job error messages shown to the user are short, human-readable and contain no secrets
  (never the API key, service-role key or raw stack traces); no em dashes.
- **Retry:** a failed job can be retried by its owner from the drawer. Retry respects all
  idempotency rules below (it cannot create a second active job for the same item and kind). After
  adding a key in Settings, retrying a `no_openai_key` failure works without any other step.
- On image job failure, `calendar_items.status` is restored to what it was before the job started
  (for example `'generated'` stays `'generated'` when a regenerate fails, `'wireframe_ready'` when a
  first render fails). The item is never left on `'generating'`.

### 6. Idempotency and duplicates

As a user, double-clicking or clicking again on another device never produces duplicate work or
duplicate charges.

Acceptance criteria:
- At most **one active** (queued or running) **image** job per item, and at most one active
  **wireframe** job per item, enforced in the database (not only in the UI). A second enqueue for
  the same item and kind while one is active is rejected (or returns the existing job); the UI shows
  the existing job's status.
- Re-running a job after a worker crash (see story 7) never leaves two `is_selected` image attempts
  for the same slide or two selected wireframes, and never bumps `attempt_no` twice for one logical
  job.
- Month regeneration enqueues fresh wireframe jobs only for the newly inserted items.

### 7. Jobs survive worker restarts and crashes

As a user, a worker crash or deploy does not leave my posts stuck forever.

Acceptance criteria:
- Jobs are claimed atomically (no two workers or worker slots ever run the same job). The worker
  picks up new jobs promptly (LISTEN/NOTIFY for near-instant pickup) and also polls on an interval
  so jobs are still processed if a notification is missed or the worker was down when they were
  enqueued.
- A `running` job whose worker died (no completion and no heartbeat/lease renewal within a
  configurable timeout) is detected and either re-queued (if attempts remain) or marked `failed`
  with a clear "Generation was interrupted" message. Recovery also restores the item's
  `calendar_items.status` per story 5.
- Jobs enqueued while the worker is not running stay `queued` and are processed when it starts.
- On SIGTERM the worker stops claiming new jobs and either finishes or releases its in-flight jobs
  so they are not left as stale `running`.

### 8. Month regeneration while jobs are pending

As a user, regenerating a month does not leave orphan jobs or render graphics for posts that no
longer exist.

Acceptance criteria:
- Month regeneration is allowed while jobs for that month are queued or running. Before regenerating,
  the month wizard confirmation tells the user that queued drafts and graphics for the current posts
  will be canceled.
- All `queued` jobs for items of the regenerated calendar are moved to `canceled` (reason "Month was
  regenerated") as part of regeneration; none of them run afterwards.
- A job that is already `running` for a deleted item finishes without writing anything visible:
  it does not resurrect the item or attach rows to a new item, and any files it uploaded are cleaned
  up best-effort. It ends as `canceled` (or `failed` with a "Post was removed" reason).
- Deleting a single item behaves the same way for that item's jobs.
- Job history rows do not block item or calendar deletion.

### 9. Run it locally

As a developer, I can run the worker locally next to `supabase start`.

Acceptance criteria:
- A single documented command (for example `deno task worker`, or a compose file) starts the worker
  against the local Supabase stack, using the local DB connection string, Supabase URL and
  service-role key from a local env file. No OpenAI key is configured anywhere (BYOK; users add
  theirs in Settings).
- The worker honors the existing `OPENAI_CHAT_MODEL` / `OPENAI_IMAGE_MODEL` /
  `OPENAI_IMAGE_QUALITY` overrides the same way Edge Functions do.
- README and `.claude/skills/run/SKILL.md` describe starting the worker as part of the local run
  order (and the run skill's stale note about `OPENAI_API_KEY` in `supabase/.env.local` is
  corrected, since BYOK removed it).
- The worker is packaged so it can be added as one more service to the self-hosted Supabase
  docker-compose (a Dockerfile or compose service definition is provided), but deploying it to the
  droplet is out of scope (see below).

## Scope

In scope:
- A Postgres jobs table used as the queue, with owner-scoped RLS, for two job kinds: single-graphic
  wireframe drafting and single-graphic image rendering (first render and regenerate, whole graphic
  or one slide).
- Automatic wireframe enqueueing for every `single_graphic` item after `generate-calendar`.
- Moving image rendering for single graphics from the synchronous `generate-image` call to queued
  jobs.
- A standalone Deno worker process reusing `supabase/functions/_shared/`, with atomic claiming,
  LISTEN/NOTIFY plus polling, per-user and global concurrency limits, transient retries, stale-job
  recovery and graceful shutdown.
- Live status (queued position, running, succeeded, failed with retry, canceled) on the month grid
  and in the item drawer; cancel for queued jobs.
- Local run tooling and docs (README, run skill, CLAUDE.md including the stack exception and the
  new architecture/data flow).

Out of scope (non-goals) for this iteration:
- CI/CD and deployment of the worker (or the whole stack) to the DigitalOcean droplet; changes to
  `deploy-supabase.yml` / `deploy-web.yml` beyond what is needed to keep them green. Separate
  follow-up work.
- Migrating hosting from Supabase Cloud to the droplet.
- Carousel text generation (`generate-carousel`) stays a synchronous Edge Function call, unchanged
  (unless a trivial shared-code refactor touches it). Video remains "coming soon".
- `generate-calendar`, `update-context`, `extract-website`, `analyze-csv-import` and
  `save-openai-key` stay synchronous Edge Functions (apart from `generate-calendar` enqueueing
  wireframe jobs).
- Automatic graphic rendering (graphics are always user-triggered).
- Bulk "generate graphics for all/selected posts" actions; a dedicated queue/jobs page; reordering
  or prioritizing queued jobs; canceling running jobs.
- Push, email or browser notifications when jobs finish.
- Social publishing (v1 remains download-only).

## Data & AI impact

- **New table: jobs queue.** One row per job: owner (`user_id`), kind (wireframe / image), target
  item, payload (for image jobs: optional `slide_index`, optional `feedback`; for wireframes:
  optional `feedback` if manual wireframes are routed through the queue), status
  (`queued`/`running`/`succeeded`/`failed`/`canceled`), attempt count and max attempts, error code
  and message, timestamps (created, started, finished, next-run-after for backoff), and whatever
  lease/heartbeat fields the architect needs for stale detection. Exact shape is the architect's.
- **Constraints:** a partial uniqueness guarantee so an item can have at most one active job per
  kind; indexes suitable for FIFO claiming per user and for "my active jobs" lookups.
- **RLS:** owner-scoped. Users can `select` their own jobs only. Users can only create jobs for
  items they own, and `user_id` is always the caller (never client-chosen). Users can only
  transition their own `queued` jobs to `canceled`; they can never set `running`/`succeeded`/
  `failed`, attempt counts, errors or lease fields. Whether creation goes through a direct insert,
  a security-definer RPC or an Edge Function is the architect's choice, but any security-definer
  RPC must explicitly revoke `EXECUTE` from `public, anon, authenticated` where it is meant to be
  service-only (see CLAUDE.md gotcha). Queue position must be computable for the owner without
  exposing other users' rows.
- **Worker trust boundary:** the worker uses the service-role key / a privileged DB connection, so
  like Edge Functions it must re-verify at run time that the job's `user_id` owns the item
  (`calendar_items -> calendars.user_id`) before reading context, references or keys, and must call
  `resolveOpenAIKey(admin, job.user_id)` for every job. No project-wide OpenAI key, ever.
- **Realtime:** if Supabase Realtime is used for status, the jobs table (and/or `calendar_items`) is
  added to the Realtime publication and RLS must restrict change events to the owner.
- **Cascades:** deleting an item or calendar must not be blocked by job rows; job rows for deleted
  items are canceled/cleaned (cascade or set-null; architect decides) and never visible to others.
- **`calendar_items.status`:** no new enum values are required by these requirements (queue state
  lives on jobs). `'generating'` keeps meaning "an image render is actively running" and is set when
  the image job starts running, not at enqueue; on success it becomes `'generated'`; on failure or
  crash recovery it is restored to the pre-job value. Wireframe jobs set `'wireframe_ready'` on
  success exactly like today. If the architect prefers adding a value (for example `'queued'`), it
  needs a migration and `src/lib/types.ts` sync and must not break existing status displays.
- **Edge Functions:**
  - `generate-calendar`: after a successful insert, enqueues wireframe jobs for single-graphic
    items; on regeneration, cancels queued jobs for the calendar's old items before deleting them.
  - `generate-image`: the browser no longer calls it synchronously. Its rendering logic moves into
    shared code the worker runs. Whether the endpoint is removed, kept as a thin enqueue endpoint,
    or kept for another caller is the architect's call; the UI must not have a synchronous path left.
  - `generate-wireframe`: its prompt-building and persistence logic moves into shared code reused by
    the worker for auto wireframes, so the auto and manual paths cannot drift.
  - No prompt content changes are required. The image path no longer needs `Promise.all` to fit an
    Edge Function wall clock; slides of one job may be rendered sequentially.
- **Worker code:** new Deno entrypoint outside `supabase/functions/` (location is the architect's),
  importing `supabase/functions/_shared/*` without forking it. Any new code that calls OpenAI keeps
  the BYOK pattern and maps errors with the same codes as `aiErrorResponse`
  (`no_openai_key`, `openai_error`).
- **Migrations:** new append-only migration(s); never edit applied ones. `src/lib/types.ts` gets the
  job type(s) and any changed status unions.
- **Learning loops:**
  - `item_edits`: unchanged. Jobs, status transitions, cancels and retries are not recorded as
    edits. Manual wireframe/graphic-prompt/alt-text edits persisted before enqueueing an image job
    keep their current behavior. `getEditsDigest` input is unaffected.
  - `context_versions`: unchanged. Jobs read the current context version at run time; jobs never
    create context versions. (Recording the context version used on the job for traceability is
    optional.)
- **Onboarding gate:** unaffected. Jobs can only originate from onboarded users (month generation
  requires a current context); the worker fails a job cleanly if no current context exists.
- **Cost:** auto wireframes add one chat call per single-graphic item per month generation (and per
  regeneration) on the user's own key. Canceled-while-queued jobs cost nothing.

## Open questions

1. **Manual wireframe generate/regenerate: queue or stay synchronous?** Auto wireframes must use the
   queue. Should the drawer's manual "Generate wireframe" and "Regenerate with feedback" also become
   queued jobs (one code path, one status display, duplicate-job rule covers auto vs manual races),
   or stay a synchronous `generate-wireframe` call (feels faster when the queue is idle, but two
   paths)? Recommendation: queue them too, with the per-user wireframe lane separate from the image
   lane so a quick layout tweak is not stuck behind a backlog of graphic renders.
2. **Production gap until the droplet exists.** Production currently runs on Supabase Cloud and
   droplet deployment is follow-up work, so once this ships there is no worker in production and
   jobs would sit in `queued`. Pick one: (a) hold the production release of this feature (migration
   and frontend) until the droplet worker is live; (b) require the worker to also run against the
   hosted Supabase database (direct, non-pooled connection) so it can be started anywhere,
   including the droplet, before the full self-hosting migration; or (c) ship behind a flag that
   keeps today's synchronous path in production until the worker is deployed. Recommendation: (b),
   which the architecture already allows if the worker only needs a Postgres URL, the Supabase URL
   and the service-role key.

## Decisions (open questions resolved by the user, 2026-12-11)

1. **Manual wireframe actions stay synchronous.** "Generate wireframe" and "Regenerate with
   feedback" keep calling the `generate-wireframe` Edge Function directly as today. Only the
   automatic post-month-generation wireframes and graphic (image) generation go through the queue.
   Manual wireframe calls must still respect the one-active-job rule: if an auto-wireframe job for the
   item is queued or running, the manual button is disabled (or the queued auto job is canceled
   first) so the two never race to write a selected wireframe.
2. **The worker runs against any Supabase Postgres** via a direct (non-pooled) connection string:
   Supabase Cloud today, the self-hosted DigitalOcean droplet later. No feature flag; production
   needs a running worker once this ships (deployment itself remains a separate follow-up).
