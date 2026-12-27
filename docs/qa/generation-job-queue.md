# QA report: generation-job-queue

- Requirements: `docs/requirements/generation-job-queue.md` (including Decisions 1 and 2, 2026-12-11)
- Plan: `plans/generation-job-queue.md` (including Deviations 1 to 14 and the verification log)
- Date: 2026-12-11
- **Verdict: FIX FIRST.** One medium defect: the compose service packaging breaks every chat call,
  so auto wireframes fail. It is a one-line fix. Everything else passed, including the queue
  semantics, security, races, crash recovery, and BYOK handling. The other findings are low or
  informational.

## How this was verified

- **Mechanical checks.**
  - `npm run build` exited 0. The only warning is the existing chunk-size warning.
  - `npm run lint` exited 0: 3 existing `only-export-components` warnings, and `check-shared-sync` passes.
  - `deno check --node-modules-dir=auto`, run from the scratchpad, passes on every
    `supabase/functions/*/index.ts` and every `_shared/*.ts`.
  - `deno check` on the worker passes (`main.ts`, `dev/openai-stub.ts`, `dev/smoke.ts`).
- **Test harness.** I ran it against the already-running local stack; nothing was duplicated.
  - My own OpenAI stub (`npm run worker:stub`, port 8787).
  - My own worker (`OPENAI_BASE_URL=http://127.0.0.1:8787/v1` passed through the process
    environment; `worker/.env.local` was not edited).
  - A scratch router on 127.0.0.1:54399 that imports the real `generate-calendar` and
    `generate-wireframe` handlers with `OPENAI_BASE_URL` set to the stub. The running
    `functions serve` has no stub configured (its `supabase/.env.local` is empty), so calling it
    would have reached real OpenAI.
  - No real OpenAI call was made and no real user's key was used. All test users had fake
    `sk-qa-...` / `sk-test-...` Vault keys.
- **Implementer's smoke suite.** `worker/dev/smoke.ts`, with `FUNCTIONS_URL` pointed at the
  router: **64 checks, ALL PASS.**
- **My own scenarios.** Scratch script `qa.ts`, with a live worker: **32 checks, ALL PASS.**
  They cover the following:
  - Realtime scoping.
  - 10 parallel enqueues.
  - Anon and cross-user RPC denials.
  - Worker-only RPC denials.
  - Per-user wireframe cap.
  - A style change while queued.
  - An item switched to carousel while queued.
  - The wireframe-job no-key, retry and supersede paths.
  - `job_active` when enqueueing during a wireframe job.
  - A 401 body echoing the key.
  - 409 for a manual wireframe while an auto job runs.
  - A cross-user `generate-wireframe` call.
  - The enqueue-failure path.
  - `item_edits` untouched.
- **psql race and recovery tests.** These use two concurrent sessions, with the user simulated via
  `set local role authenticated` + `request.jwt.claims`.
  - Claim-vs-cancel in both orders.
  - Lease fencing with a stale token.
  - Reaper requeue and item-status restore.
  - Real `kill -9` mid-render, then a short-lease restart.
  - Real SIGTERM mid-render with a 2 s grace.
  - Enqueue-to-start latency.
- **Cleanup.** Every throwaway user, their calendars, contexts, Vault keys and `post-media`
  objects were deleted.
  - Afterwards: 0 `qa-%` / `smoke-%` auth users, 0 orphan job rows, 0 leftover storage objects.
  - My stub, worker and router processes are stopped, and ports 8787/54399 are free.
  - The temporary `revoke insert on generation_jobs from service_role` (used for the
    enqueue-failure test) was restored. Grants re-checked: `DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE`.
  - A scratch id file I accidentally wrote to `worker/job3.txt` was removed.
- **Not done.**
  - No browser click-through (I was told not to drive the user's Chrome). UI criteria are
    covered by code review plus the headless data path (RLS-filtered Realtime events and the
    jobs query).
  - No `docker build` (pulling `denoland/deno:2.5.6` is an unapproved download).
  - No `db reset`, push, remote action or commit.

## Acceptance criteria

### Story 1: automatic wireframes after month generation

| Criterion | Result | Evidence |
|---|---|---|
| One wireframe job per inserted `single_graphic` item; none for carousel/video | PASS | smoke: "one auto wireframe job per single graphic", "no jobs for carousel/video"; response `wireframes_queued` matches. |
| `generate-calendar` returns without waiting; grid shows Queued/Drafting | PASS (data) / code review (UI) | The handler inserts jobs after `ready` and returns. `MonthGrid` renders `<JobChip/>` from `latestJobsByItem`. The browser was not driven. |
| No jobs if `generate-calendar` fails | PASS (code review) | Enqueue happens only after a successful insert and the `ready` update; the catch path never enqueues. |
| Enqueue failure after insert: month still succeeds, failure logged | PASS | `service_role` INSERT was temporarily revoked. Result: 200, items inserted, 0 jobs, `wireframes_queued: 0`, calendar `ready`, router log shows `generate-calendar: wireframe enqueue failed`. |
| Auto wireframe identical to manual (row shape, `wireframe_ready`, lifecycle only from idea/draft) | PASS | Both paths go through `draftWireframe` + `persist_wireframe`. smoke: "exactly one selected wireframe with full row shape", "items wireframe_ready + lifecycle generated", "manual wireframe sets status + lifecycle server-side". |
| Reads item, style, context and uploads at run time | PASS | qa: a third job was held queued by the per-user cap of 2. Its item's style changed to `swiss_grid` while queued, and the resulting wireframe has `visual_style = swiss_grid`. |
| Skips (canceled, no OpenAI call) if item gone, no longer single_graphic, or already has a selected wireframe | PASS | qa: switched to carousel gives `canceled/skipped`. smoke: manual-vs-queued gives no second wireframe; deleted item gives `canceled "Post was removed."`. The existing-wireframe check runs before key resolution. |
| Only items created by `generate-calendar` are auto-drafted | PASS (code review) | Only `generate-calendar` inserts `source='auto'` jobs; manual "+ Add item" has no enqueue. |
| Never followed by an automatic render | PASS (code review) | No code path enqueues an image job except `enqueue_image_job` / `retry_generation_job` (user RPCs). |

### Story 2: queued graphic generation

| Criterion | Result | Evidence |
|---|---|---|
| Generate / regenerate (whole or slide) enqueues and returns immediately; panel shows job status | PASS (data) / code review (UI) | `imageMutation` persists drafts, then calls `enqueue_image_job`; the button's `loading` covers only the RPC. `JobStatusCard` replaces the button while active. |
| Unsaved wireframe / prompt / alt edits persisted before enqueue | PASS (code review) | The update runs before the RPC and now throws on error (previously ignored). |
| One image job per user at a time, FIFO; global cap configurable | PASS | smoke: "A's renders strictly sequential", "started in enqueue order", "B's render overlapped A's (global cap 2)". Cap from `WORKER_IMAGE_CONCURRENCY`, enforced under a per-kind advisory lock. |
| Render identical to old `generate-image` (prompts, refs, style from wireframe, paths, rows, attempt bump, `is_selected`, feedback) | PASS | smoke: "attempt 1, selected, path, style, feedback stored", "PNG uploaded". psql: `user_feedback='Make it bluer'` stored. Slides render sequentially, as allowed. |
| Renders the wireframe as of job start; drawer locks wireframe/style/references while active | PASS (data) / code review (UI) | `loadImageInputs` reads at run time. `layoutLocked` disables the style picker, reference panel, textarea/prompt/alt (`readOnly`), Regenerate, Tighten copy and slide regenerate, and shows the required note. Server side: `generate-wireframe` returns 409 `job_active` (smoke). |
| No approved wireframe: UI unavailable, server rejects with a clear message | PASS | The button only renders when `wireframes.length > 0`. RPC returns `no_wireframe` (smoke; qa for a non-existent slide index). |
| Survives tab close / sign-out | PASS | Jobs run in the worker independent of any browser. Every scenario ran with no browser at all. |

### Story 3: live status

| Criterion | Result | Evidence |
|---|---|---|
| States queued / running / succeeded / failed / canceled | PASS | Check constraint on `status`. |
| Grid chip: Queued / Drafting wireframe / Rendering graphic / Failed; nothing for succeeded | PASS (code review) | `JobChip` shows short text ("Drafting" / "Rendering"), with the full label in `title` / `aria-label` (see INFO-4). Succeeded jobs are dropped from the cache. |
| Drawer: own-queue position, running and retry attempt, failed message + Retry, Cancel while queued | PASS (code review) | `jobStatusLabel` / `queuePosition` are computed only from the user's own RLS-visible rows. Ordinal helper checked, including 11th to 13th. |
| Live within seconds; generations and items refresh on completion | PASS (data) | qa: A received its job events over Realtime. Diff effect invalidates `['items', cal]`, `['generations', item]` and `['reference-images', item]` with a 750 ms debounce. 15 s polling while active. |
| Events for off-screen items cause no errors or refetch storms | PASS (code review) | Events merge via `setQueryData`; `invalidateQueries` refetches only mounted queries, debounced and batched. |
| No em dashes in new UI copy | PASS | `grep —` over `JobStatus.tsx`, `jobQueries.ts`, worker, `jobErrors.ts`, the migration and all added `src` lines: no hits (the only match is the scrub regex). No stored `error_message` contains an em dash (qa). |

### Story 4: cancel

| Criterion | Result | Evidence |
|---|---|---|
| Owner cancels a queued job; never picked up; no OpenAI call | PASS | smoke: "cancel queued job -> canceled", "canceled job made no OpenAI call". |
| Running job cannot be canceled; UI disables Cancel with tooltip | PASS | smoke: "cancel running job -> Already started.". `JobStatusCard` renders a disabled Cancel with the tooltip "Running jobs cannot be canceled.". |
| Canceling an auto wireframe leaves manual generate available; canceling an image job leaves status and images untouched | PASS | smoke: "cancel left item status untouched". The Generate wireframe button shows whenever there is no wireframe and no running wireframe job. |
| Race-safe | PASS | psql, claim first: the cancel blocked about 3 s on the row lock, then raised `already_started`; the job stayed `running`. Cancel first (lock held 4 s): the concurrent claim returned 0 rows immediately (`skip locked`); the job ended `canceled_by_user`. |

### Story 5: failures, retries, missing key

| Criterion | Result | Evidence |
|---|---|---|
| Transient failures retried with backoff up to 3 attempts | PASS | smoke: 500 x1 succeeds with `attempts=2`; 500 x5 fails after 3 attempts with a final message (no "Retrying."). |
| Permanent failures fail immediately | PASS | smoke: 401 and 429 `insufficient_quota` give `attempts=1`. `no_wireframe` / not owned / no key are permanent by classification. |
| No key: code `no_openai_key`, standard message, drawer shows gate banner, grid shows Failed | PASS (data) / code review (UI) | qa: auto wireframe without a key gives `failed/no_openai_key` with "Add your OpenAI API key in Settings to generate content.". `JobStatusCard` renders `<OpenAIKeyGateBanner/>` for that code. |
| Enqueue rejected up front without a key (no row) | PASS | smoke (image); qa: wireframe retry without a key gives `no_openai_key`, with the row count unchanged. |
| Error messages short, no secrets, no em dashes | PASS | qa: the stub's 401 body echoed the user's full key; the stored message is the fixed "Your OpenAI account rejected the key..." with no `sk-`. Worker log line shows `Incorrect API key provided: sk-***` (scrubbed). |
| Retry respects idempotency; works after adding a key | PASS | smoke (image) and qa (wireframe: `source='retry'`, `retry_of` set, old job superseded). |
| Image failure restores the pre-job item status | PASS | smoke: regenerate failure gives `generated`; first-render failure gives `wireframe_ready`. psql: reaper and release restore `prev_item_status`. |

### Story 6: idempotency

| Criterion | Result | Evidence |
|---|---|---|
| At most one active job per item and kind, DB-enforced | PASS | Partial unique index `generation_jobs_active_item_uniq`. qa: 10 parallel `enqueue_image_job` give 1 job id, 1 row, 0 errors. |
| Crash rerun never duplicates `is_selected` or bumps `attempt_no` twice | PASS | psql: after `kill -9` the rerun reused `reserved_attempt_no=1`, with exactly one selected image for slide 0. smoke: "one logical job bumps attempt_no once". |
| Regeneration enqueues only for new items | PASS | smoke: "after regeneration only the new items get wireframes (one each)". |

### Story 7: restarts and crashes

| Criterion | Result | Evidence |
|---|---|---|
| Atomic claims; LISTEN/NOTIFY plus polling | PASS | `for update of j skip locked` under an advisory xact lock. Enqueue to `started_at` took 11, 15 and 30 ms (poll interval is 5 s, so NOTIFY works). |
| Dead worker's job requeued or failed "Generation was interrupted"; item status restored | PASS | Real `kill -9` mid-render: the item stayed `generating` until the lease expired. The restarted worker reaped it ("reaped stale jobs" count 1), requeued it with the attempt counted, and it succeeded (`attempts=2`); item `generated`. psql: the reaper restored `wireframe_ready`, and the stale token's finish, heartbeat and complete returned `lost` / `false`. |
| Jobs queued while the worker is down run on start | PASS | The SIGTERM-released job ran when the next worker started. |
| SIGTERM: stop claiming, finish or release | PASS | SIGTERM with a 2 s grace during a 20 s render. The job was back to `queued`, `attempts=0`, lease cleared, item status restored; the worker exited cleanly. The next worker completed it. |

### Story 8: regeneration and deletion while pending

| Criterion | Result | Evidence |
|---|---|---|
| Wizard warns that queued drafts and graphics will be canceled | PASS (code review) | `MonthWizard` regenerate text: "Queued wireframe drafts and graphics for the current posts will be canceled." |
| Queued jobs canceled "Month was regenerated." | PASS | smoke: queued jobs canceled with "Month was regenerated." or "Post was removed." (the trigger is the backstop). |
| Running job for a deleted item writes nothing, cleans its files, ends canceled | PASS | smoke: "running job for deleted item ends canceled", "no files left", "no generation rows". |
| Single item delete behaves the same | PASS | smoke: the trigger cancels the queued job; a running job ends `item_removed`. |
| Job history doesn't block item or calendar deletion | PASS | smoke: "B deletes own calendar with job history" (FKs `on delete set null`). |

### Story 9: run it locally

| Criterion | Result | Evidence |
|---|---|---|
| Single documented command; local env file; no OpenAI key anywhere | PASS | `npm run worker` (`worker/.env.local`, from `.env.example`). The worker warns about and ignores `OPENAI_API_KEY`. |
| Honors `OPENAI_CHAT_MODEL` / `IMAGE_MODEL` / `IMAGE_QUALITY` like Edge Functions | PASS with caveat | Same `_shared/openai.ts` module. However, the compose file defaults them to empty strings, which breaks the chat model (MED-1). |
| README and run skill describe the worker; stale `OPENAI_API_KEY` note fixed | PASS | Both updated. The run skill now explains BYOK and the stub. |
| Dockerfile / compose service provided | FAIL (MED-1) / NOT-VERIFIABLE (build) | Files exist, but compose breaks chat calls. `docker build` was not run (download not approved). |

### Data, security and decisions

| Check | Result | Evidence |
|---|---|---|
| RLS on `generation_jobs`: select own only, no client writes | PASS | `relrowsecurity=t`. One policy: `select` with `auth.uid() = user_id`. Table grants for anon/authenticated are only `SELECT, REFERENCES, TRIGGER`. smoke: client insert, update and delete are denied. qa: B cannot read A's job by id. |
| Security-definer functions: grants and `search_path` | PASS | Catalog query: all 13 definer functions have `search_path=public`. The worker-only ones and helpers (`claim`, `heartbeat`, `begin`, `complete`, `persist_wireframe`, `finish`, `reap`, `_require_openai_key`, `_restore_item_after_image_job`, `cancel_jobs_for_deleted_item`) have anon=f, authenticated=f, service_role=t. Client RPCs have anon=f, authenticated=t. PostgREST calls from authenticated users to each worker function return permission denied. See INFO-1 on `pg_temp`. |
| Users can't enqueue, cancel or retry others' items or jobs; queue positions don't leak | PASS | smoke and qa: B on A's item or job gives `not_found` for enqueue, cancel and retry; `generate-wireframe` gives 404. Positions are computed client-side from RLS-visible rows only. |
| Realtime scoped to owner | PASS | qa: B subscribed with **no filter** and received 0 of A's events; A received its own events. |
| Worker re-verifies ownership and resolves the key per job | PASS (code review + tests) | `loadImageInputs` / `draftWireframe` filter on `calendars.user_id`; `begin_image_job`, `complete_image_job` and `persist_wireframe` re-check. `resolveOpenAIKey(admin, job.user_id)` is called per job. See LOW-1 on the model cache. |
| `OPENAI_BASE_URL` guard is local-only | PASS | `resolveOpenAIBase` probe: honored for `127.0.0.1`, `localhost`, `[::1]`, `host.docker.internal` (numeric aliases `127.1` and `0x7f000001` normalize to 127.0.0.1). Rejected and defaulted to api.openai.com for `127.0.0.1.evil.com`, `localhost@evil.com`, `evil.com/?h=localhost`, other hosts, `ftp:`, `javascript:`, and `localhost.`. No remaining hard-coded `api.openai.com` outside the default constant. |
| Key material never stored in job errors | PASS | All stored messages are fixed strings or scrubbed `PermanentJobError` messages. Raw OpenAI bodies go to logs only, scrubbed with `sk-***`. |
| Manual wireframe vs auto job (Decision 1) | PASS | smoke: a queued auto job is canceled `replaced_by_manual`. qa: a running auto job gives 409 `job_active`. smoke: an active image job gives 409. A manual regenerate after an auto draft gives attempt 2 selected and attempt 1 kept. |
| Worker lanes and concurrency | PASS | Separate wireframe and image lanes. qa: the per-user wireframe cap of 2 holds the third job queued. smoke: image per-user 1 / global 2. |
| Worker on any Postgres via a direct connection (Decision 2) | PASS (code review) | Needs only `DATABASE_URL` / `SUPABASE_URL` / service role. Rejects port 6543 at boot. No feature flag. |
| `item_edits` not written by jobs; `context_versions` untouched | PASS | smoke and qa: 0 `item_edits` rows across all job flows. Jobs never insert context versions. |
| Docs accuracy (CLAUDE.md, README, run skill) | PASS (minor nits) | Stack exception, data flow, queue section, `OPENAI_BASE_URL`, worker commands and the one-time `functions delete generate-image` are all accurate against the code. Two stale code comments (INFO-3). |

## Defects (by severity)

### MED-1. The compose service breaks every chat call (all auto wireframes fail)

`worker/docker-compose.worker.yml` passes `OPENAI_CHAT_MODEL: ${OPENAI_CHAT_MODEL:-}`. When the
operator does not set it, the container env var is an **empty string**, and
`_shared/openai.ts:5` uses `??`:

```ts
export const CHAT_MODEL = Deno.env.get('OPENAI_CHAT_MODEL') ?? 'gpt-5'
```

Verified: `OPENAI_CHAT_MODEL= deno eval "...console.log(CHAT_MODEL)"` prints `""`. Every chat
completion would then go out with `model: ""`. OpenAI returns 400, which `classifyJobError` maps to a
permanent "Your OpenAI account returned an error: 400.", so every auto wireframe fails on the
packaged worker. `OPENAI_IMAGE_MODEL` and `OPENAI_IMAGE_QUALITY` use `||` and are fine.

Fix: either change `CHAT_MODEL` to `|| 'gpt-5'`, or drop the three empty-default lines from the
compose file. Prefer the code fix, since the same empty-string trap applies to Edge Function
secrets.

### LOW-1. The worker keeps users' plaintext keys in a never-evicted in-memory map

`_shared/openai.ts` `bestModelCache = new Map<string, ...>()` is keyed by the raw API key. The TTL
is checked only on read, and nothing is ever deleted. In a short-lived Edge Function this was
harmless. In the long-running worker, every user's key stays in process memory for the life of
the process, and the map grows without bound. This also cuts against CLAUDE.md's "never cache keys
across jobs". Fix: key the map by a SHA-256 of the key (or by `user_id`), and evict expired or
oldest entries.

### LOW-2. `retry_generation_job` accepts superseded failed jobs

The function only checks `status = 'failed'`. A failed image job that was already retried, or
replaced by a newer successful render, can be retried again through the RPC. That starts another
render of the old payload and bills the user's key again. The UI never shows superseded jobs, so
only a direct API call can do this. Fix: reject when `superseded_at is not null` (hint
`invalid_state`).

### LOW-3. Manual wireframe (synchronous) vs. image enqueue from another tab or device

`generate-wireframe` checks for active jobs before its OpenAI call (which takes several seconds),
but a manual wireframe is not a job. `enqueue_image_job` from a second tab can start a render of
the current wireframe while the manual regenerate is in flight. When `persist_wireframe` commits,
the selected wireframe no longer matches the graphic. The same tab is protected
(`disabled={wireframeMutation.isPending}`). Possible fix: have `persist_wireframe` (manual path)
refuse while an image job is active, or have the image job record and compare the wireframe
`attempt_no`.

### LOW-4. Polling-only fallback can miss short-lived jobs

The diff effect in `useGenerationJobsSync` only invalidates for jobs present in the previous cache
snapshot. With Realtime unavailable, a job that is created and finished between two 15 s polls
never triggers a refresh, for example a retry or enqueue from another device. The new wireframe or
graphic then appears only on the next unrelated refetch. With Realtime working this does not
occur.

### INFO-1. Security-definer `search_path = public` does not pin `pg_temp` last

This matches the repo's 13 existing definer functions and is not exploitable through PostgREST,
because clients cannot create temp tables. Hardening option for a future migration:
`set search_path = public, pg_temp` (or `''` with qualified names).

### INFO-2. Reaper-failed jobs can leave orphan PNGs

A stale holder may have uploaded `attempt-N-slide-i.png` before its lease was reaped. If that
reap marks the job `failed` (max attempts), the file is never cleaned up. The handler-side terminal
failure does clean up (Deviation 3). It costs storage only.

### INFO-3. Stale comments

The comments at `supabase/functions/generate-carousel/index.ts:107` and
`supabase/functions/_shared/designRules.ts:1` still mention `generate-image`.

### INFO-4. The grid chip's visible text is "Drafting" / "Rendering"

The full "Drafting wireframe" / "Rendering graphic" is only in `title` and `aria-label`. The plan
approved this, but it is a looser reading of the Story 3 grid wording.

### INFO-5. The `item_id` filter in the client query drops failed jobs whose item was deleted

This is intended (they are history), noted for completeness. Realtime DELETE events, which
Supabase does not RLS-filter and which carry only the PK, are ignored by the handler
(`if (row?.id)`).

## Not verified

- **`docker build -f worker/Dockerfile .` and the compose run.** These need a `denoland/deno:2.5.6`
  pull, which was not approved. One related risk is unverified: `RUN deno cache main.ts` runs as
  root before `USER deno`, so a runtime write to `DENO_DIR` or the lockfile could hit permissions.
- **Visual UI flows in a browser.** I did not drive the user's Chrome. This covers chip rendering,
  card placement, disabled states, tooltip and banner. They are checked by code review plus the
  headless data path only.

## Post-QA fixes (2026-12-11)

- **MED-1 fixed:** `_shared/openai.ts` now uses `Deno.env.get('OPENAI_CHAT_MODEL') || 'gpt-5'`, so the
  compose file's empty `${OPENAI_CHAT_MODEL:-}` falls back to the default. Verified: with
  `OPENAI_CHAT_MODEL=''`, `CHAT_MODEL` resolves to `"gpt-5"`. (Image model and quality already used `||`.)
- **LOW-1 fixed:** `bestModelCache` is keyed by a SHA-256 fingerprint of the API key (raw keys are no
  longer held as map keys) and capped at 500 entries, evicting oldest first.
- **Dockerfile:** files are copied `--chown=deno:deno` and `deno cache` runs as the `deno` user, so
  the runtime user owns its cache. Still not built (base image pull not approved).
- Stale `generate-image` comments in `generate-carousel/index.ts` and `_shared/designRules.ts` updated.
- Not changed: LOW-2 (retry of an already-retried failed job via direct RPC), LOW-3 (cross-tab
  manual-wireframe vs image enqueue race), LOW-4 (polling gap when Realtime is down), informational
  items. None are reachable through the normal UI flow in a single tab.
- Re-checked: `npm run build`, `npm run lint`, `npm run worker:check`, `deno check` on
  generate-wireframe and generate-calendar all pass.
