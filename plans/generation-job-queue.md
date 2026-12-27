# Plan: generation-job-queue

Requirements: `docs/requirements/generation-job-queue.md` (including the 2026-12-11 Decisions:
manual wireframe actions stay synchronous; the worker connects to any Supabase Postgres through a
direct connection string).

## Approach

Add a Postgres-backed queue (`public.generation_jobs`) and a standalone Deno worker (`worker/` at
the repo root) that imports `supabase/functions/_shared/*` directly. All job state transitions
(claim, heartbeat, begin, complete, fail/retry/release, reap) and all user-facing queue actions
(enqueue image, cancel, retry) are **SQL functions in the migration**, so atomicity, fencing,
idempotency and ownership checks live in one place and are testable with `psql`. Browsers enqueue
image jobs through a `security definer` RPC (`enqueue_image_job`) that checks ownership, the
approved wireframe and key presence up front; `generate-calendar` enqueues wireframe jobs with its
service-role client. The worker uses **two connections**: `postgres.js` on `DATABASE_URL` (direct,
session-capable) for `LISTEN generation_jobs` and the job-lifecycle functions, and the existing
supabase-js service-role client (`adminClient()` from `_shared/supabase.ts`, unchanged) for
Storage, Vault (`resolveOpenAIKey`, unchanged) and the shared read helpers (context, brand kit,
references), which all take a `SupabaseClient`. The prompt-building and persistence logic of
`generate-wireframe` moves into `_shared/wireframeCore.ts` (used by both the edge function and the
worker, so auto and manual cannot drift), the render logic of `generate-image` moves into
`_shared/imageCore.ts` (worker only), and `generate-image` is deleted so no synchronous render
path remains. The UI uses **Supabase Realtime** on `generation_jobs` (RLS-filtered, applied into
the TanStack cache with `setQueryData`, no refetch per event) plus a 15 s polling fallback only
while active jobs exist. Rationale: SQL functions with a per-lane advisory lock give exact
per-user/global caps and race-free cancel with very little worker code; reusing `adminClient`
keeps `resolveOpenAIKey`/`loadBrandKit`/`loadItemReferences` byte-identical between Edge Functions
and the worker; Realtime is already part of both Supabase Cloud and the self-hosted stack.

Discarded (contentious only): (a) doing everything in the worker via direct SQL (would fork
`resolveOpenAIKey` and the shared readers onto a second DB client); (b) keeping `generate-image`
as a thin enqueue endpoint (adds a cold-start hop for no gain; the RPC can return
`no_openai_key` the same way via `hint`).

### Key design decisions

| Topic | Decision |
|---|---|
| Worker location / runtime | `worker/` at repo root, Deno 2, own `worker/deno.json`; imports `../supabase/functions/_shared/*.ts` (no fork). |
| DB access | `npm:postgres@3.4.5` (postgres.js) on `DATABASE_URL` for LISTEN + lifecycle RPCs; supabase-js service-role client for Storage, Vault RPC, shared reads, `persist_wireframe`. |
| Connection string | Direct, non-pooled (`db.<ref>.supabase.co:5432`) or Supavisor **session** mode (port 5432). Transaction-mode pooler (6543) does not support LISTEN and must not be used. |
| Lanes | `wireframe`: global cap `WORKER_WIREFRAME_CONCURRENCY=4`, per-user `WORKER_WIREFRAME_PER_USER=2`. `image`: global cap `WORKER_IMAGE_CONCURRENCY=2`, per-user fixed at **1** (requirement). Separate lanes so a backlog of renders never blocks wireframe drafting. |
| Ordering | Strict FIFO per user and kind: a job is claimable only if no older `queued` job of the same user+kind exists (a job in backoff holds its user's lane, max ~1 min). Cross-user order is global `created_at`. |
| Caps are exact across workers | `claim_generation_job` takes `pg_advisory_xact_lock(hashtext('generation_jobs:'||kind))` then counts running jobs in SQL. Claims are millisecond transactions, so the serialization is harmless at this scale. |
| Atomic claim | `select ... for update skip locked` inside the claim function; `status='running'`, `attempts+1`, new `lease_token`. |
| Fencing | Every worker-side transition requires `id`, `status='running'` and the `lease_token` from the claim. A reaped-then-reclaimed job can never be finalized by the stale holder. |
| Lease / heartbeat | `WORKER_LEASE_SECONDS=120`, heartbeat every `WORKER_HEARTBEAT_SECONDS=20`. |
| Retry | `max_attempts=3` (column default). Transient errors back off `30 s * 2^(attempts-1)` + 0 to 10 s jitter (30 s, 60 s). Permanent errors fail immediately. |
| Stale reaper | `reap_stale_generation_jobs()` every `WORKER_REAP_SECONDS=30` (and once at boot): expired leases requeue (attempts remain) or fail with "Generation was interrupted. Try again."; image items restored from `prev_item_status`. |
| Pickup | `LISTEN generation_jobs` (row trigger `pg_notify('generation_jobs', kind)`; identical payloads collapse per transaction, so a 13-row insert is one notification) + poll every `WORKER_POLL_SECONDS=5`. |
| Shutdown | SIGTERM/SIGINT: stop claiming, `UNLISTEN`, wait up to `WORKER_SHUTDOWN_GRACE_SECONDS=45` for in-flight jobs, then `release` the rest (back to `queued`, attempt not counted, item status restored), close pools, exit 0. Compose `stop_grace_period: 60s`. |
| Idempotency of image attempts | `begin_image_job` reserves `attempt_no` once (`reserved_attempt_no`, reused on retries); storage paths `<user>/<item>/attempt-<n>-slide-<i>.png` with `upsert: true`; `complete_image_job` is one transaction (unselect + insert + item status + job succeeded). A crash before commit leaves nothing visible; a rerun overwrites the same files and inserts once. |
| Deleted items | `item_id`/`calendar_id` FKs are `on delete set null`; a `before delete` trigger on `calendar_items` cancels that item's `queued` jobs ("Post was removed."). A running job finds its item gone at persist time, writes nothing, cleans up its uploads and ends `canceled`. |
| Manual wireframe vs queue | `generate-wireframe` stays synchronous. Before calling OpenAI it: cancels a `queued` wireframe job for the item (manual "jumps the queue"); returns 409 if a wireframe job is `running`; returns 409 if an image job is active. UI mirrors this (manual button disabled while a wireframe job runs or an image job is active). |
| Lifecycle bump | Moves server-side into `persist_wireframe` (same `idea`/`draft` -> `generated` rule as `WIREFRAME_ADVANCE_FROM`), so auto and manual behave identically. The client `bumpLifecycleStage` call after a manual wireframe is removed. |
| Status column | No new `calendar_items.status` value. `'generating'` is set only by `begin_image_job` (job actually running). |
| UI live status | Realtime `postgres_changes` on `generation_jobs` filtered `user_id=eq.<uid>`, merged into cache; debounced (750 ms) invalidation of `['items', calendar_id]` / `['generations', item_id]` on transitions; `refetchInterval: 15000` only while any job is active. |
| Queue position | Computed client-side from the user's own rows (RLS guarantees only own rows are visible): `1 + count(own queued jobs of same kind created earlier)`. |
| Test hook | New `OPENAI_BASE_URL` env (default `https://api.openai.com/v1`) read by `_shared/openai.ts` and `save-openai-key`; a local stub server `worker/dev/openai-stub.ts` lets everything run with fake keys. Local/testing only, never a project secret. |

## Schema changes

New file `supabase/migrations/20260711000001_generation_job_queue.sql` (never edit applied ones):

```sql
-- generation-job-queue: Postgres-backed queue for auto wireframes and graphic renders, processed by
-- the standalone Deno worker (worker/). Clients can only SELECT their own rows; every write goes
-- through the security-definer functions below. Worker-only functions are revoked from
-- public, anon, authenticated (see CLAUDE.md: a bare "revoke from public" is not enough).

create table public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  calendar_id uuid references public.calendars (id) on delete set null,
  item_id uuid references public.calendar_items (id) on delete set null,
  kind text not null check (kind in ('wireframe', 'image')),
  source text not null default 'user' check (source in ('auto', 'user', 'retry')),
  payload jsonb not null default '{}'::jsonb,          -- image: {slide_index?, feedback?}
  status text not null default 'queued'
    check (status in ('queued', 'running', 'succeeded', 'failed', 'canceled')),
  attempts int not null default 0,
  max_attempts int not null default 3 check (max_attempts between 1 and 10),
  run_after timestamptz not null default now(),
  locked_by text,
  lease_token uuid,
  locked_until timestamptz,
  prev_item_status text,                                -- image jobs: status to restore on failure
  reserved_attempt_no int,                              -- image jobs: attempt_no reserved once
  error_code text,                                      -- no_openai_key | openai_error | interrupted | item_removed | no_wireframe | internal | ...
  error_message text,
  retry_of uuid references public.generation_jobs (id) on delete set null,
  superseded_at timestamptz,                            -- failed job hidden once a newer job/result exists
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);

comment on table public.generation_jobs is
  'generation-job-queue. Worker-processed AI jobs (auto wireframes, graphic renders). Select-only for owners.';

-- One active job per item and kind (DB-enforced idempotency).
create unique index generation_jobs_active_item_uniq
  on public.generation_jobs (item_id, kind) where status in ('queued', 'running');
-- Claiming (FIFO) and per-user lane checks.
create index generation_jobs_claim_idx on public.generation_jobs (kind, created_at, id) where status = 'queued';
create index generation_jobs_lane_idx on public.generation_jobs (user_id, kind, status, created_at);
-- Reaper.
create index generation_jobs_lease_idx on public.generation_jobs (locked_until) where status = 'running';
-- Regeneration cancel and "my jobs" reads.
create index generation_jobs_calendar_idx on public.generation_jobs (calendar_id) where status = 'queued';
create index generation_jobs_user_recent_idx on public.generation_jobs (user_id, created_at desc);

alter table public.generation_jobs enable row level security;
create policy "own generation_jobs read" on public.generation_jobs
  for select using (auth.uid() = user_id);
-- No insert/update/delete policies. Belt and braces:
revoke insert, update, delete, truncate on public.generation_jobs from anon, authenticated;

-- Realtime: change events are RLS-filtered per subscriber (select policy above).
alter publication supabase_realtime add table public.generation_jobs;

create function public.generation_jobs_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger generation_jobs_touch before update on public.generation_jobs
  for each row execute function public.generation_jobs_touch();

-- Near-instant worker pickup. pg_notify collapses identical payloads within one transaction.
create function public.generation_jobs_notify() returns trigger language plpgsql as $$
begin
  if new.status = 'queued' then perform pg_notify('generation_jobs', new.kind); end if;
  return null;
end $$;
create trigger generation_jobs_notify after insert or update of status on public.generation_jobs
  for each row execute function public.generation_jobs_notify();

-- Deleting an item (single delete or month regeneration) cancels its queued jobs.
create function public.cancel_jobs_for_deleted_item() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update generation_jobs
     set status = 'canceled', error_code = 'item_removed', error_message = 'Post was removed.',
         finished_at = now()
   where item_id = old.id and status = 'queued';
  return old;
end $$;
revoke execute on function public.cancel_jobs_for_deleted_item() from public, anon, authenticated;
create trigger calendar_items_cancel_jobs before delete on public.calendar_items
  for each row execute function public.cancel_jobs_for_deleted_item();

-- ── Internal helpers ────────────────────────────────────────────────────────
-- Errors raised for the client carry the machine code in HINT (mapped to ApiError.code).
create function public._require_openai_key(p_user_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from openai_keys where user_id = p_user_id) then
    raise exception using message = 'Add your OpenAI API key in Settings to generate content.',
                          hint = 'no_openai_key';
  end if;
end $$;
revoke execute on function public._require_openai_key(uuid) from public, anon, authenticated;

create function public._restore_item_after_image_job(p_job public.generation_jobs) returns void
language sql security definer set search_path = public as $$
  update calendar_items set status = coalesce(p_job.prev_item_status, 'wireframe_ready')
   where id = p_job.item_id and status = 'generating' and p_job.kind = 'image';
$$;
revoke execute on function public._restore_item_after_image_job(public.generation_jobs) from public, anon, authenticated;

-- ── Client RPCs (authenticated) ─────────────────────────────────────────────
create function public.enqueue_image_job(p_item_id uuid, p_slide_index int default null, p_feedback text default null)
returns public.generation_jobs
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_item record;
  v_job generation_jobs;
begin
  if v_uid is null then raise exception using message = 'Not signed in.', hint = 'unauthorized'; end if;
  select ci.id, ci.calendar_id, ci.content_type into v_item
    from calendar_items ci join calendars c on c.id = ci.calendar_id
   where ci.id = p_item_id and c.user_id = v_uid;
  if not found then raise exception using message = 'Post not found.', hint = 'not_found'; end if;
  if v_item.content_type <> 'single_graphic' then
    raise exception using message = 'Graphics can only be queued for single graphic posts.', hint = 'invalid_item';
  end if;
  if not exists (select 1 from item_generations g
                  where g.item_id = p_item_id and g.kind = 'wireframe' and g.is_selected
                    and (p_slide_index is null or g.slide_index = p_slide_index)) then
    raise exception using message = 'No approved wireframe found. Generate a wireframe first.', hint = 'no_wireframe';
  end if;
  perform _require_openai_key(v_uid);
  if exists (select 1 from generation_jobs where item_id = p_item_id and kind = 'wireframe'
              and status in ('queued', 'running')) then
    raise exception using message = 'A wireframe is still being drafted for this post.', hint = 'job_active';
  end if;

  insert into generation_jobs (user_id, calendar_id, item_id, kind, source, payload)
  values (v_uid, v_item.calendar_id, p_item_id, 'image', 'user',
          jsonb_strip_nulls(jsonb_build_object(
            'slide_index', p_slide_index,
            'feedback', nullif(left(btrim(coalesce(p_feedback, '')), 2000), ''))))
  on conflict (item_id, kind) where status in ('queued', 'running') do nothing
  returning * into v_job;

  if v_job.id is null then  -- already active: return the existing job (idempotent double click)
    select * into v_job from generation_jobs
     where item_id = p_item_id and kind = 'image' and status in ('queued', 'running');
    return v_job;
  end if;
  update generation_jobs set superseded_at = now()
   where item_id = p_item_id and kind = 'image' and status = 'failed' and superseded_at is null;
  return v_job;
end $$;

create function public.cancel_generation_job(p_job_id uuid) returns public.generation_jobs
language plpgsql security definer set search_path = public as $$
declare v_job generation_jobs; v_status text;
begin
  -- Race-safe against claim_generation_job: whichever takes the row lock first wins; the loser
  -- re-evaluates "status = 'queued'" after the lock is released.
  update generation_jobs
     set status = 'canceled', error_code = 'canceled_by_user', error_message = 'Canceled.', finished_at = now()
   where id = p_job_id and user_id = auth.uid() and status = 'queued'
  returning * into v_job;
  if v_job.id is not null then return v_job; end if;
  select status into v_status from generation_jobs where id = p_job_id and user_id = auth.uid();
  if not found then raise exception using message = 'Job not found.', hint = 'not_found'; end if;
  if v_status = 'running' then raise exception using message = 'Already started.', hint = 'already_started'; end if;
  select * into v_job from generation_jobs where id = p_job_id;
  return v_job;  -- already terminal: no-op
end $$;

create function public.retry_generation_job(p_job_id uuid) returns public.generation_jobs
language plpgsql security definer set search_path = public as $$
declare v_old generation_jobs; v_job generation_jobs;
begin
  select * into v_old from generation_jobs where id = p_job_id and user_id = auth.uid();
  if not found then raise exception using message = 'Job not found.', hint = 'not_found'; end if;
  if v_old.status <> 'failed' then raise exception using message = 'Only failed jobs can be retried.', hint = 'invalid_state'; end if;
  if v_old.item_id is null then raise exception using message = 'Post was removed.', hint = 'not_found'; end if;
  if v_old.kind = 'image' then
    -- same up-front checks as a fresh enqueue (ownership, wireframe, key, no active wireframe job)
    return enqueue_image_job(v_old.item_id, (v_old.payload->>'slide_index')::int, v_old.payload->>'feedback');
  end if;
  perform _require_openai_key(auth.uid());
  insert into generation_jobs (user_id, calendar_id, item_id, kind, source, payload, retry_of)
  values (v_old.user_id, v_old.calendar_id, v_old.item_id, 'wireframe', 'retry', v_old.payload, v_old.id)
  on conflict (item_id, kind) where status in ('queued', 'running') do nothing
  returning * into v_job;
  if v_job.id is null then
    select * into v_job from generation_jobs where item_id = v_old.item_id and kind = 'wireframe' and status in ('queued', 'running');
  end if;
  update generation_jobs set superseded_at = now() where id = v_old.id;
  return v_job;
end $$;

revoke execute on function public.enqueue_image_job(uuid, int, text) from public, anon;
revoke execute on function public.cancel_generation_job(uuid) from public, anon;
revoke execute on function public.retry_generation_job(uuid) from public, anon;
grant execute on function public.enqueue_image_job(uuid, int, text) to authenticated;
grant execute on function public.cancel_generation_job(uuid) to authenticated;
grant execute on function public.retry_generation_job(uuid) to authenticated;

-- ── Worker / service-role functions ─────────────────────────────────────────
create function public.claim_generation_job(
  p_kind text, p_worker text, p_per_user int, p_global int, p_lease_seconds int
) returns setof public.generation_jobs
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('generation_jobs:' || p_kind));
  if (select count(*) from generation_jobs where kind = p_kind and status = 'running') >= p_global then
    return;
  end if;
  select j.id into v_id
    from generation_jobs j
   where j.kind = p_kind and j.status = 'queued' and j.run_after <= now()
     and not exists (select 1 from generation_jobs o
                      where o.user_id = j.user_id and o.kind = j.kind and o.status = 'queued'
                        and (o.created_at, o.id) < (j.created_at, j.id))
     and (select count(*) from generation_jobs r
           where r.user_id = j.user_id and r.kind = j.kind and r.status = 'running') < p_per_user
   order by j.created_at, j.id
   limit 1
   for update skip locked;
  if v_id is null then return; end if;
  return query
    update generation_jobs
       set status = 'running', attempts = attempts + 1, locked_by = p_worker,
           lease_token = gen_random_uuid(), locked_until = now() + make_interval(secs => p_lease_seconds),
           started_at = coalesce(started_at, now())
     where id = v_id
    returning *;
end $$;

create function public.heartbeat_generation_job(p_job_id uuid, p_token uuid, p_lease_seconds int) returns boolean
language sql security definer set search_path = public as $$
  with u as (
    update generation_jobs set locked_until = now() + make_interval(secs => p_lease_seconds)
     where id = p_job_id and status = 'running' and lease_token = p_token returning 1)
  select exists (select 1 from u);
$$;

-- Image job start: re-verifies ownership, reserves attempt_no once, records the status to restore,
-- sets calendar_items.status = 'generating'. Returns null when the item is gone or not owned.
create function public.begin_image_job(p_job_id uuid, p_token uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_job generation_jobs; v_status text; v_attempt int;
begin
  select * into v_job from generation_jobs
   where id = p_job_id and status = 'running' and lease_token = p_token for update;
  if not found then raise exception using message = 'job_lost'; end if;
  select ci.status into v_status
    from calendar_items ci join calendars c on c.id = ci.calendar_id
   where ci.id = v_job.item_id and c.user_id = v_job.user_id
   for update of ci;
  if not found then return null; end if;
  v_attempt := coalesce(v_job.reserved_attempt_no,
    (select coalesce(max(attempt_no), 0) + 1 from item_generations where item_id = v_job.item_id and kind = 'image'));
  update generation_jobs
     set reserved_attempt_no = v_attempt,
         prev_item_status = coalesce(prev_item_status, nullif(v_status, 'generating'))
   where id = p_job_id;
  update calendar_items set status = 'generating' where id = v_job.item_id;
  return v_attempt;
end $$;

-- p_rows: [{slide_index, storage_path, alt_text, visual_style}]. Returns 'ok' | 'item_gone' | 'lost'.
-- 'item_gone' does NOT finalize the job: the worker removes its uploads, then finishes it canceled.
create function public.complete_image_job(p_job_id uuid, p_token uuid, p_rows jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare v_job generation_jobs;
begin
  select * into v_job from generation_jobs
   where id = p_job_id and status = 'running' and lease_token = p_token for update;
  if not found then return 'lost'; end if;
  perform 1 from calendar_items ci join calendars c on c.id = ci.calendar_id
   where ci.id = v_job.item_id and c.user_id = v_job.user_id for update of ci;
  if not found then return 'item_gone'; end if;

  update item_generations set is_selected = false
   where item_id = v_job.item_id and kind = 'image'
     and slide_index in (select (r->>'slide_index')::int from jsonb_array_elements(p_rows) r);
  insert into item_generations (item_id, kind, attempt_no, slide_index, storage_path, user_feedback,
                                is_selected, alt_text, visual_style)
  select v_job.item_id, 'image', v_job.reserved_attempt_no, r.slide_index, r.storage_path,
         v_job.payload->>'feedback', true, r.alt_text, r.visual_style
    from jsonb_to_recordset(p_rows) as r(slide_index int, storage_path text, alt_text text, visual_style text);
  update calendar_items set status = 'generated' where id = v_job.item_id;
  update generation_jobs
     set status = 'succeeded', finished_at = now(), lease_token = null, locked_until = null,
         error_code = null, error_message = null
   where id = p_job_id;
  update generation_jobs set superseded_at = now()
   where item_id = v_job.item_id and kind = 'image' and status = 'failed' and superseded_at is null;
  return 'ok';
end $$;

-- Shared by the generate-wireframe Edge Function (p_job_id null) and the worker (fenced job).
-- p_rows: [{slide_index, wireframe_text, graphic_prompt, alt_text, visual_style, copy_warnings, asset_requests}]
-- Returns {outcome: 'ok', generations: [...]} | {outcome: 'item_gone' | 'skipped' | 'lost', reason?}.
-- Only 'ok' finalizes the job (succeeded); the worker finalizes the other outcomes.
create function public.persist_wireframe(
  p_user_id uuid, p_item_id uuid, p_rows jsonb, p_feedback text,
  p_job_id uuid default null, p_token uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_type text; v_attempt int;
begin
  if p_job_id is not null then
    perform 1 from generation_jobs
     where id = p_job_id and status = 'running' and lease_token = p_token and user_id = p_user_id for update;
    if not found then return jsonb_build_object('outcome', 'lost'); end if;
  end if;
  select ci.content_type into v_type
    from calendar_items ci join calendars c on c.id = ci.calendar_id
   where ci.id = p_item_id and c.user_id = p_user_id for update of ci;
  if not found then return jsonb_build_object('outcome', 'item_gone'); end if;
  if p_job_id is not null then
    if v_type <> 'single_graphic' then
      return jsonb_build_object('outcome', 'skipped', 'reason', 'Post is no longer a single graphic.');
    end if;
    if exists (select 1 from item_generations where item_id = p_item_id and kind = 'wireframe' and is_selected) then
      return jsonb_build_object('outcome', 'skipped', 'reason', 'This post already has a wireframe.');
    end if;
  end if;

  select coalesce(max(attempt_no), 0) + 1 into v_attempt
    from item_generations where item_id = p_item_id and kind = 'wireframe';
  update item_generations set is_selected = false where item_id = p_item_id and kind = 'wireframe';
  insert into item_generations (item_id, kind, attempt_no, slide_index, wireframe_text, user_feedback,
                                is_selected, graphic_prompt, alt_text, visual_style, copy_warnings, asset_requests)
  select p_item_id, 'wireframe', v_attempt, r.slide_index, r.wireframe_text, p_feedback, true,
         r.graphic_prompt, r.alt_text, r.visual_style, coalesce(r.copy_warnings, '{}'), coalesce(r.asset_requests, '[]'::jsonb)
    from jsonb_to_recordset(p_rows) as r(slide_index int, wireframe_text text, graphic_prompt text, alt_text text,
                                         visual_style text, copy_warnings text[], asset_requests jsonb);
  -- Mirrors WIREFRAME_ADVANCE_FROM (src/features/calendar/queries.ts): idea/draft -> generated only.
  update calendar_items
     set status = 'wireframe_ready',
         lifecycle_stage = case when lifecycle_stage in ('idea', 'draft') then 'generated' else lifecycle_stage end
   where id = p_item_id;
  if p_job_id is not null then
    update generation_jobs
       set status = 'succeeded', finished_at = now(), lease_token = null, locked_until = null,
           error_code = null, error_message = null
     where id = p_job_id;
  end if;
  update generation_jobs set superseded_at = now()
   where item_id = p_item_id and kind = 'wireframe' and status = 'failed' and superseded_at is null;
  return jsonb_build_object('outcome', 'ok', 'generations',
    (select coalesce(jsonb_agg(to_jsonb(g) order by g.slide_index), '[]'::jsonb)
       from item_generations g where g.item_id = p_item_id and g.kind = 'wireframe' and g.attempt_no = v_attempt));
end $$;

-- p_outcome: 'retry' (transient; requeue with backoff if attempts remain, else failed) | 'failed' |
-- 'canceled' | 'release' (shutdown: requeue now, attempt not counted).
-- Non-success outcomes always restore the item's status for image jobs. Returns the new status or 'lost'.
create function public.finish_generation_job(
  p_job_id uuid, p_token uuid, p_outcome text, p_code text, p_message text, p_retry_seconds int default 0
) returns text
language plpgsql security definer set search_path = public as $$
declare v_job generation_jobs; v_status text;
begin
  select * into v_job from generation_jobs
   where id = p_job_id and status = 'running' and lease_token = p_token for update;
  if not found then return 'lost'; end if;
  if p_outcome = 'release' then
    update generation_jobs set status = 'queued', attempts = greatest(attempts - 1, 0), run_after = now(),
           locked_by = null, lease_token = null, locked_until = null where id = p_job_id;
    v_status := 'queued';
  elsif p_outcome = 'retry' and v_job.attempts < v_job.max_attempts then
    update generation_jobs set status = 'queued', run_after = now() + make_interval(secs => p_retry_seconds),
           locked_by = null, lease_token = null, locked_until = null,
           error_code = p_code, error_message = p_message where id = p_job_id;
    v_status := 'queued';
  else
    v_status := case when p_outcome = 'canceled' then 'canceled' else 'failed' end;
    update generation_jobs set status = v_status, finished_at = now(),
           lease_token = null, locked_until = null, error_code = p_code, error_message = p_message
     where id = p_job_id;
  end if;
  perform _restore_item_after_image_job(v_job);
  return v_status;
end $$;

create function public.reap_stale_generation_jobs(p_backoff_seconds int default 30) returns int
language plpgsql security definer set search_path = public as $$
declare v_job generation_jobs; v_count int := 0;
begin
  for v_job in
    select * from generation_jobs where status = 'running' and locked_until < now() for update skip locked
  loop
    if v_job.attempts < v_job.max_attempts then
      update generation_jobs set status = 'queued', run_after = now() + make_interval(secs => p_backoff_seconds),
             locked_by = null, lease_token = null, locked_until = null,
             error_code = 'interrupted', error_message = 'Generation was interrupted. Retrying.'
       where id = v_job.id;
    else
      update generation_jobs set status = 'failed', finished_at = now(), lease_token = null, locked_until = null,
             error_code = 'interrupted', error_message = 'Generation was interrupted. Try again.'
       where id = v_job.id;
    end if;
    perform _restore_item_after_image_job(v_job);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Service-only (worker via DATABASE_URL as the owning role, Edge Functions via service_role).
revoke execute on function public.claim_generation_job(text, text, int, int, int) from public, anon, authenticated;
revoke execute on function public.heartbeat_generation_job(uuid, uuid, int) from public, anon, authenticated;
revoke execute on function public.begin_image_job(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.complete_image_job(uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.persist_wireframe(uuid, uuid, jsonb, text, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.finish_generation_job(uuid, uuid, text, text, text, int) from public, anon, authenticated;
revoke execute on function public.reap_stale_generation_jobs(int) from public, anon, authenticated;
grant execute on function public.claim_generation_job(text, text, int, int, int) to service_role;
grant execute on function public.heartbeat_generation_job(uuid, uuid, int) to service_role;
grant execute on function public.begin_image_job(uuid, uuid) to service_role;
grant execute on function public.complete_image_job(uuid, uuid, jsonb) to service_role;
grant execute on function public.persist_wireframe(uuid, uuid, jsonb, text, uuid, uuid) to service_role;
grant execute on function public.finish_generation_job(uuid, uuid, text, text, text, int) to service_role;
grant execute on function public.reap_stale_generation_jobs(int) to service_role;
```

Notes for the implementer:
- Verify the `jsonb_to_recordset` text[] conversion for `copy_warnings` (PG 10+ converts JSON arrays);
  if it misbehaves, declare it `jsonb` and convert with `array(select jsonb_array_elements_text(...))`.
- `_restore_item_after_image_job` takes a composite argument; if the implementer prefers, inline it
  as an `update` in the three callers.
- The worker connects as the `postgres` role (owner of these functions), so it can execute them
  without the `service_role` grant; the grant exists for `admin.rpc('persist_wireframe')` from Edge
  Functions and the worker's supabase-js client.

### `src/lib/types.ts`

Add (no changes to `ItemStatus`):

```ts
export type GenerationJobKind = 'wireframe' | 'image'
export type GenerationJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled'
export interface GenerationJob {
  id: string
  user_id: string
  calendar_id: string | null
  item_id: string | null
  kind: GenerationJobKind
  source: 'auto' | 'user' | 'retry'
  payload: { slide_index?: number; feedback?: string }
  status: GenerationJobStatus
  attempts: number
  max_attempts: number
  run_after: string
  error_code: string | null
  error_message: string | null
  retry_of: string | null
  superseded_at: string | null
  created_at: string
  started_at: string | null
  finished_at: string | null
  updated_at: string
  // locked_by / lease_token / locked_until / prev_item_status / reserved_attempt_no are
  // readable but worker-internal; omit from the type.
}
```

## Edge Functions and shared code

### `_shared/openai.ts` (changed)
- Add `export const OPENAI_API_BASE = (Deno.env.get('OPENAI_BASE_URL') || 'https://api.openai.com/v1').replace(/\/+$/, '')`
  and replace the four hard-coded `https://api.openai.com/v1` URLs. Comment: "Local testing only
  (stub server). Never set in production; it would send users' keys elsewhere."
- No prompt or model changes. `OPENAI_CHAT_MODEL` / `OPENAI_IMAGE_MODEL` / `OPENAI_IMAGE_QUALITY`
  are read at module load exactly as today, so the worker honors them automatically.

### `save-openai-key/index.ts` (changed)
- Use `${OPENAI_API_BASE}/models` for validation so a stub key can be saved locally through the UI.

### `_shared/jobErrors.ts` (new)
```ts
export class PermanentJobError extends Error { constructor(public code: string, message: string) }
export interface ClassifiedJobError { code: string; message: string; transient: boolean }
export function classifyJobError(err: unknown): ClassifiedJobError
```
Classification (codes mirror `aiErrorResponse`):

| Input | code | transient | user message (no em dashes, max 300 chars, `sk-[A-Za-z0-9_\-*]+` scrubbed) |
|---|---|---|---|
| `NoOpenAIKeyError` | `no_openai_key` | no | "Add your OpenAI API key in Settings to generate content." |
| `PermanentJobError` | its code | no | its message |
| `OpenAI ... failed (401|403)` | `openai_error` | no | "Your OpenAI account rejected the key. Update it in Settings." |
| `(429)` with `insufficient_quota` | `openai_error` | no | "Your OpenAI account is out of credits or over its quota." |
| `(429)` otherwise | `openai_error` | yes | "OpenAI rate limit reached. Retrying." |
| `(5xx)` | `openai_error` | yes | "OpenAI had a temporary problem. Retrying." |
| `(400)` with `moderation`/`content_policy`/`safety` | `openai_error` | no | "OpenAI declined to generate this content. Adjust the wireframe and try again." |
| `(400)/(404)` other, "no gpt-image model" | `openai_error` | no | "Your OpenAI account returned an error: <status>." |
| `TypeError` (fetch/network), `AbortError`, Storage/PostgREST 5xx, `ECONNRESET`, `57P01`/`08xxx` | `temporary` | yes | "A temporary error interrupted generation. Retrying." |
| anything else | `internal` | no | "Something went wrong while generating. Try again." (full error goes to worker logs only) |

Status is parsed from the existing message shape `OpenAI (chat|image generation|model list) failed (NNN): body`.
The raw OpenAI body is never stored. When a transient error exhausts attempts, the stored message
drops the "Retrying." suffix (worker passes the final-variant message on the last attempt:
`retrying = job.attempts < job.max_attempts`).

### `_shared/wireframeCore.ts` (new; logic moved verbatim from `generate-wireframe/index.ts`)
```ts
export type WireframeResult =
  | { outcome: 'ok'; generations: unknown[] }
  | { outcome: 'item_gone' | 'lost' }
  | { outcome: 'skipped'; reason: string }

export async function draftWireframe(
  admin: SupabaseClient,
  opts: { userId: string; itemId: string; feedback?: string; job?: { id: string; token: string } },
): Promise<WireframeResult>
```
Order (same as today, plus job checks):
1. Load item with `calendars!inner(user_id, goal)` filtered on `opts.userId`. Missing -> `item_gone`.
2. `video` / `carousel` -> `skipped` with today's exact messages ("Video generation is coming soon." /
   "Carousels use generate-carousel, not generate-wireframe."). Job path uses the reason as the
   cancel message.
3. Job path only: if a selected wireframe exists -> `skipped` "This post already has a wireframe."
   (no OpenAI call, no key lookup).
4. `resolveOpenAIKey(admin, opts.userId)` (throws `NoOpenAIKeyError`).
5. Everything from `getCurrentContext` through `checkCopyBudget` moved unchanged (style resolution,
   uploads block, previous-wireframe block, the full system/user prompts, `normalizeAssetRequests`).
   If `getCurrentContext` yields no current version for a job, throw
   `PermanentJobError('no_context', 'Finish setting up your business context first.')` (check what
   `getCurrentContext` returns today and only add this if it does not already throw).
6. Persist via `admin.rpc('persist_wireframe', {p_user_id, p_item_id, p_rows, p_feedback, p_job_id, p_token})`
   with rows `{slide_index, wireframe_text: ascii, graphic_prompt, alt_text, visual_style: style.id,
   copy_warnings, asset_requests}` (same per-slide rules as today: warnings/requests on slide 0 only).
   Return its outcome.

### `_shared/imageCore.ts` (new; logic moved verbatim from `generate-image/index.ts`)
- Move `styleImageBlock`, `imagePrompt`, `composedPrompt` unchanged.
- ```ts
  export async function loadImageInputs(admin, userId, itemId, slideIndex?: number):
    Promise<{ item: ItemRow; wireframes: WireframeRow[] } | null>   // null = item gone / not owned
  ```
  Throws `PermanentJobError('no_wireframe', 'No approved wireframe found. Generate a wireframe first.')`
  when no selected wireframe (for the requested slide) exists.
- ```ts
  export async function renderImageSlides(admin, apiKey, opts: {
    userId: string; item: ItemRow; wireframes: WireframeRow[]; feedback?: string; attemptNo: number
  }): Promise<{ slide_index: number; storage_path: string; alt_text: string | null; visual_style: string }[]>
  ```
  Same context/brand kit/style/reference loading and prompt choice as today; slides rendered
  **sequentially** (no `Promise.all`); upload to `post-media` at
  `${userId}/${item.id}/attempt-${attemptNo}-slide-${i}.png` with `upsert: true`.
- `export async function removeUploadedImages(admin, paths: string[])` best-effort cleanup.

### `generate-wireframe/index.ts` (changed, thin)
cors -> `requireUser` -> validate `item_id` -> **queue guard**:
- active `image` job for the item -> `409 {code: 'job_active'}` "Wait for the queued graphic to finish or cancel it to edit the layout."
- `running` wireframe job -> `409 {code: 'job_active'}` "A wireframe is already being drafted for this post."
- `queued` wireframe job -> `admin.from('generation_jobs').update({status:'canceled', error_code:'replaced_by_manual', error_message:'Replaced by a manual wireframe.', finished_at}).eq('id', id).eq('status','queued')`; if 0 rows updated (just claimed) -> the running 409 above.

Then `draftWireframe(admin, { userId: user.id, itemId, feedback })` and map: `ok` -> `jsonResponse({generations})`;
`item_gone` -> 404 "Item not found"; `skipped` -> 422 with the reason. Catch -> `aiErrorResponse` (unchanged).
Note the guard does an ownership-scoped read (`.eq('user_id', user.id)`).

### `generate-image/` (deleted)
Remove the directory. After the first deploy, run `supabase functions delete generate-image
--project-ref <ref>` once (CI deploys only what exists; it does not delete). Record this in README.

### `generate-calendar/index.ts` (changed)
- Before the existing best-effort reference cleanup/delete of old items:
  ```ts
  await admin.from('generation_jobs')
    .update({ status: 'canceled', error_code: 'month_regenerated', error_message: 'Month was regenerated.', finished_at: new Date().toISOString() })
    .eq('calendar_id', calendar.id).eq('status', 'queued')
  ```
  (best-effort, logged; the `before delete` trigger is the backstop). Running jobs of old items are
  handled by the worker's item-gone path.
- Change the insert to `.insert(rows).select('id, content_type')`.
- After the calendar is marked `ready`, in its own `try/catch` (never fails the response):
  ```ts
  const jobs = inserted.filter((r) => r.content_type === 'single_graphic').map((r) => ({
    user_id: user.id, calendar_id: calendar.id, item_id: r.id, kind: 'wireframe', source: 'auto', payload: {},
  }))
  if (jobs.length) { const { error } = await admin.from('generation_jobs').insert(jobs); if (error) throw error }
  ```
  On error: `console.error('generate-calendar: wireframe enqueue failed', { calendar_id, error })`.
- Response becomes `{ inserted: rows.length, wireframes_queued: n }`.
- Prompt unchanged.

### Not changed
`generate-carousel`, `update-context`, `extract-website`, `analyze-csv-import`, `_shared/keys.ts`,
`_shared/errors.ts`, `_shared/supabase.ts`, `_shared/brandKit.ts`, `_shared/references.ts`,
`_shared/visualStyles.ts`, `_shared/designRules.ts`, `_shared/context.ts`.

## Worker (`worker/`, new)

```
worker/
  deno.json                 tasks + imports (postgres)
  deno.lock
  main.ts                   boot, LISTEN, poll, reap, signals
  config.ts                 env parsing/validation (numbers with defaults; required vars)
  db.ts                     postgres.js pool + typed wrappers for the lifecycle functions
  lane.ts                   Lane class: slots, pump(), in-flight registry, heartbeats
  jobs/wireframe.ts         runWireframeJob(job, ctx)
  jobs/image.ts             runImageJob(job, ctx)
  log.ts                    JSON-line logger (job id, kind, user id, outcome, ms; never keys/prompts)
  Dockerfile
  docker-compose.worker.yml compose service to merge into the self-hosted Supabase compose
  .env.example
  dev/openai-stub.ts        fake OpenAI API for local verification
  dev/smoke.ts              scripted end-to-end checks (see Verification)
```

`worker/deno.json`:
```json
{
  "tasks": {
    "start": "deno run --env-file=.env.local --allow-net --allow-env --allow-read=.. main.ts",
    "stub": "deno run --allow-net --allow-env dev/openai-stub.ts",
    "smoke": "deno run --env-file=.env.local --allow-net --allow-env --allow-read=.. dev/smoke.ts",
    "check": "deno check main.ts dev/openai-stub.ts dev/smoke.ts"
  },
  "imports": { "postgres": "npm:postgres@3.4.5" }
}
```
Root `package.json` scripts: `"worker": "deno task --config worker/deno.json start"`,
`"worker:stub": "deno task --config worker/deno.json stub"`. (Deno runs tasks with cwd = config dir.)
`--allow-net` is required anyway; `_shared/brandKit.ts` statically imports
`extract-website/brand.ts -> crawl.ts`, which is fine (no file reads, `Deno.resolveDns` only under net).

`worker/.env.example`:
```
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres   # direct or session pooler, never :6543
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_SERVICE_ROLE_KEY=<service_role key from `supabase status`>
WORKER_IMAGE_CONCURRENCY=2
WORKER_WIREFRAME_CONCURRENCY=4
WORKER_WIREFRAME_PER_USER=2
WORKER_LEASE_SECONDS=120
WORKER_HEARTBEAT_SECONDS=20
WORKER_POLL_SECONDS=5
WORKER_REAP_SECONDS=30
WORKER_SHUTDOWN_GRACE_SECONDS=45
# OPENAI_CHAT_MODEL= / OPENAI_IMAGE_MODEL= / OPENAI_IMAGE_QUALITY=   (same overrides as Edge Functions)
# OPENAI_BASE_URL=http://127.0.0.1:8787/v1                          (local stub only, never production)
# There is intentionally no OPENAI_API_KEY (BYOK).
```

`config.ts`: fail fast if `DATABASE_URL`/`SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` missing; reject
`DATABASE_URL` with port `6543` (transaction pooler) with a clear message; log a warning if
`OPENAI_BASE_URL` is set; log a warning and ignore if `OPENAI_API_KEY` is set (never read it).
Worker id = `${Deno.hostname()}:${Deno.pid}:${crypto.randomUUID().slice(0, 8)}`.

`main.ts` flow:
1. `sql = postgres(DATABASE_URL, { max: 6, idle_timeout: 30, connection: { application_name: 'gtmhero-worker' } })`;
   `admin = adminClient()`.
2. Lanes: `wireframe` (slots = `WORKER_WIREFRAME_CONCURRENCY`, perUser = `WORKER_WIREFRAME_PER_USER`,
   handler `runWireframeJob`), `image` (slots = `WORKER_IMAGE_CONCURRENCY`, perUser = 1, handler `runImageJob`).
   `p_global` passed to `claim_generation_job` = the lane's configured concurrency (exact across workers).
3. `Lane.pump()`: while `!stopping && inFlight < slots`: `job = claim(kind)`; none -> return; else
   register, start heartbeat interval (`heartbeat_generation_job`; `false` -> mark `lost`, log), run
   handler, finally clear heartbeat, unregister, `pump()` again. Guard against re-entrant pumps with a
   `pumping` flag + `again` flag.
4. `await sql.listen('generation_jobs', (kind) => lanes[kind]?.pump())`; poll interval pumps all
   lanes; reap interval calls `reap_stale_generation_jobs(30)` then pumps; run reap + pump once at boot.
   postgres.js re-LISTENs automatically on reconnect; polling covers any gap.
5. Signals: `Deno.addSignalListener('SIGTERM' | 'SIGINT')` -> `stopping = true`, unlisten, clear
   intervals, `await Promise.race([allSettled(inFlight), sleep(grace)])`, then for each remaining job
   `finish_generation_job(id, token, 'release', null, null)`, `await sql.end({ timeout: 5 })`, `Deno.exit(0)`.
   (In-flight OpenAI fetches are abandoned on exit; the released job reruns from scratch, and image
   uploads are upserted to the same reserved path.)

`jobs/wireframe.ts`:
```
try {
  const r = await draftWireframe(admin, { userId: job.user_id, itemId: job.item_id, job: { id, token } })
  ok -> done (persist_wireframe already marked succeeded)
  item_gone -> finish(canceled, 'item_removed', 'Post was removed.')
  skipped -> finish(canceled, 'skipped', r.reason)
  lost -> log only
} catch (e) { const c = classifyJobError(e); finish(c.transient ? 'retry' : 'failed', c.code, msg, backoff(job.attempts)) }
```
If `job.item_id` is null at claim time (deleted before claim but the trigger missed it), finish
canceled "Post was removed." without calling the core.

`jobs/image.ts`:
1. `item_id` null -> canceled "Post was removed.".
2. `inputs = loadImageInputs(admin, job.user_id, job.item_id, payload.slide_index)`; null -> canceled
   "Post was removed." (no `PermanentJobError` -> continues).
3. `apiKey = resolveOpenAIKey(admin, job.user_id)` (BYOK, per job, never cached across jobs).
4. `attemptNo = begin_image_job(id, token)`; null -> canceled "Post was removed.".
5. `results = renderImageSlides(admin, apiKey, {..., feedback: payload.feedback, attemptNo})`.
6. `complete_image_job(id, token, results)`: `ok` -> done; `item_gone` -> `removeUploadedImages(paths)`
   then finish canceled "Post was removed."; `lost` -> log (files are at the reserved path; the
   reclaimed run overwrites them).
7. catch -> classify -> `finish(retry|failed)` (restores `calendar_items.status` server-side).

Backoff: `30 * 2 ** (attempts - 1) + random(0..10)` seconds.

### `worker/Dockerfile`
Build context = repo root (`docker build -f worker/Dockerfile -t gtmhero-worker .`):
```dockerfile
FROM denoland/deno:2.5.6
WORKDIR /app
COPY supabase/functions/_shared supabase/functions/_shared
COPY supabase/functions/extract-website supabase/functions/extract-website
COPY worker worker
WORKDIR /app/worker
RUN deno cache main.ts
USER deno
CMD ["deno", "run", "--allow-net", "--allow-env", "--allow-read=/app", "main.ts"]
```
(Pin to the current Deno 2.x at implementation time; env comes from the container, not `--env-file`.)
Add `worker/.dockerignore`-equivalent root `.dockerignore` entries: `node_modules`, `dist`, `*.local`, `.git`.

### `worker/docker-compose.worker.yml`
Merged into the self-hosted Supabase compose with `docker compose -f docker-compose.yml -f <path>/docker-compose.worker.yml up -d`:
```yaml
services:
  gtmhero-worker:
    build:
      context: ${GTMHERO_REPO_DIR:-../gtmhero}
      dockerfile: worker/Dockerfile
    restart: unless-stopped
    stop_grace_period: 60s
    depends_on:
      db: { condition: service_healthy }
      kong: { condition: service_started }
    environment:
      DATABASE_URL: postgres://postgres:${POSTGRES_PASSWORD}@db:${POSTGRES_PORT}/${POSTGRES_DB}
      SUPABASE_URL: http://kong:8000
      SUPABASE_SERVICE_ROLE_KEY: ${SERVICE_ROLE_KEY}
      WORKER_IMAGE_CONCURRENCY: ${WORKER_IMAGE_CONCURRENCY:-2}
      WORKER_WIREFRAME_CONCURRENCY: ${WORKER_WIREFRAME_CONCURRENCY:-4}
      WORKER_WIREFRAME_PER_USER: ${WORKER_WIREFRAME_PER_USER:-2}
      OPENAI_CHAT_MODEL: ${OPENAI_CHAT_MODEL:-}
      OPENAI_IMAGE_MODEL: ${OPENAI_IMAGE_MODEL:-}
      OPENAI_IMAGE_QUALITY: ${OPENAI_IMAGE_QUALITY:-}
```
Deployment to the droplet is out of scope; this is packaging only.

## Frontend changes

### `src/lib/api.ts`
Add `callRpc<T>(fn: string, args: Record<string, unknown>): Promise<T>` that calls
`supabase.rpc` and converts a `PostgrestError` into `ApiError(error.message, error.hint || undefined)`.
`isNoOpenAIKeyError` then works unchanged for `enqueue_image_job` / `retry_generation_job` rejections.

### `src/features/calendar/jobQueries.ts` (new)
- `useGenerationJobs()` -> query key `['generation-jobs']`; selects own rows with
  `.or('status.in.(queued,running),and(status.eq.failed,superseded_at.is.null)')`, ordered by
  `created_at`, limit 500. `refetchInterval: (q) => hasActive(q.state.data) ? 15000 : false`.
- `useGenerationJobsSync()` (mount once in `CalendarPage`): subscribes
  `supabase.channel('generation-jobs:' + userId).on('postgres_changes', { event: '*', schema: 'public',
  table: 'generation_jobs', filter: 'user_id=eq.' + userId }, ...)`; for each event merges the row
  into the `['generation-jobs']` cache via `setQueryData` (removes it when status is `succeeded`/
  `canceled` or `superseded_at` is set). Also contains a **diff effect** over the cached data
  (runs for both Realtime and polling updates): when a job disappears from or changes status in
  the active set, collect `calendar_id`s and `item_id`s and invalidate `['items', calendarId]` and
  `['generations', itemId]` (plus `['reference-images', itemId]` for wireframe kinds) after a 750 ms
  debounce. Unknown items/calendars just mark inactive queries stale (no refetch storm). Unsubscribe
  on unmount / user change.
- `latestJobsByItem(jobs): Map<itemId, { wireframe?: GenerationJob; image?: GenerationJob }>`.
- `queuePosition(jobs, job): number` = `1 + own queued jobs of same kind with earlier created_at`.
- `jobStatusLabel(job, jobs)` copy (no em dashes):
  - queued, attempts 0: "Queued, 1st in line" / "2nd" / "3rd" / "Nth" (ordinal helper)
  - queued, attempts > 0: "Retrying soon (attempt {attempts+1} of {max})"
  - running, wireframe: "Drafting wireframe"; image: "Rendering graphic"; attempts > 1 appends
    ", attempt {attempts} of {max}" ("Retrying, attempt 2 of 3")
  - failed: `error_message`
- `useEnqueueImageJob(item)` -> `callRpc('enqueue_image_job', { p_item_id, p_slide_index, p_feedback })`;
  `onSuccess` sets the returned row into the cache.
- `useCancelJob()` -> `callRpc('cancel_generation_job', { p_job_id })` (an `already_started` error shows "Already started.").
- `useRetryJob()` -> `callRpc('retry_generation_job', { p_job_id })`.

### `src/features/calendar/JobStatus.tsx` (new)
- `<JobChip job />` for the grid: icon + short visible text ("Queued" / "Drafting" / "Rendering" /
  "Failed"), `title` and `aria-label` with the full label ("Queued", "Drafting wireframe",
  "Rendering graphic", "Failed"). Failed = red, running = purple pulse, queued = zinc.
- `<JobStatusCard job jobs onCancel onRetry />` for the drawer: status line from `jobStatusLabel`;
  Cancel button only when `queued`; when `running` show a disabled Cancel with `Tooltip`
  "Running jobs cannot be canceled."; when `failed` with `error_code === 'no_openai_key'` render
  `<OpenAIKeyGateBanner/>` plus Retry, otherwise the message plus Retry.

### `src/features/calendar/GenerationPanel.tsx` (changed)
- Read `useGenerationJobs()`; derive `wireframeJob` and `imageJob` for `item.id` (active or
  unsuperseded failed).
- `imageMutation` becomes: persist drafts (as today, but **throw** on the update error), then
  `enqueueImageJob.mutateAsync({ slide_index, feedback })`; `onSuccess`: clear feedback, reset drafts,
  invalidate `['generations', item.id]`. Button `loading` only covers the enqueue round-trip.
- `imageActive = imageJob?.status in (queued, running)`; `wireframeRunning = wireframeJob?.status === 'running'`.
- When `imageActive`: `ItemStylePicker disabled`, `ReferenceImagesPanel disabled`, wireframe
  textarea / graphic prompt / alt text `readOnly`, "Regenerate wireframe" and "Tighten copy"
  disabled, "Generate graphic" replaced by `<JobStatusCard/>`, and the note "Wait for the queued
  graphic to finish or cancel it to edit the layout." (running: "Wait for the graphic to finish
  rendering to edit the layout."). Slide regenerate buttons in `ImageGallery` disabled.
- Wireframe job: when `queued` show `<JobStatusCard/>` (Cancel) and keep "Generate wireframe"
  enabled (the edge function cancels the queued job first); when `running` hide the manual button
  and show the card; when `failed` show the card with Retry (manual "Generate wireframe" also stays
  available).
- Manual wireframe `onSuccess`: drop the `bumpLifecycleStage` call (now server-side); also invalidate
  `['generation-jobs']` (the edge function may have canceled a queued job).
- Stage 2 renders when `images.length > 0 || imageActive`; replace the "this can take up to a
  minute" pending text with the job card.
- `error` display: enqueue errors use the existing `isNoOpenAIKeyError` -> `<OpenAIKeyGateBanner/>`
  branch; `job_active` 409 from `generate-wireframe` shows its message.

### `src/features/calendar/MonthGrid.tsx` (changed)
- New prop `jobsByItem: Map<string, { wireframe?: GenerationJob; image?: GenerationJob }>`.
- In each item button, before the `LifecycleBadge`, render `<JobChip/>` for the item's most relevant
  job: running image > running wireframe > queued image > queued wireframe > failed (either).
  Succeeded jobs are not in the cache, so nothing extra shows.

### `src/pages/CalendarPage.tsx` (changed)
- Call `useGenerationJobsSync()` and `useGenerationJobs()`; build `jobsByItem` with `useMemo` and
  pass it to `MonthGrid`.

### `src/features/calendar/MonthWizard.tsx` (changed)
- Regenerate warning text: "Regenerating replaces all existing items for this month, including their
  generated media links. Queued wireframe drafts and graphics for the current posts will be canceled."

### `src/features/calendar/queries.ts` (changed)
- `useGenerateCalendar.onSuccess` and `useDeleteItem.onSuccess`: also invalidate `['generation-jobs']`.
- Keep `WIREFRAME_ADVANCE_FROM` (add a comment that `persist_wireframe` mirrors it); keep
  `bumpLifecycleStage` (still used by downloads).
- `useUpdateItem` unchanged: jobs, cancels and retries never write `item_edits`.

## Docs (part of this feature)
- **CLAUDE.md**: (1) stack exception paragraph: the `worker/` Deno process is an approved exception;
  Supabase remains the only DB/Auth/Storage/Realtime, OpenAI the only AI provider, BYOK unchanged;
  (2) data flow: `generate-calendar` enqueues wireframe jobs; image renders are `enqueue_image_job`
  -> worker; `generate-image` no longer exists; manual wireframes stay synchronous via
  `wireframeCore.ts` + `persist_wireframe`; (3) gotchas: all `generation_jobs` writes go through the
  SQL functions (select-only RLS), worker must re-verify ownership and call `resolveOpenAIKey` per job,
  `OPENAI_BASE_URL` is local-test only (update the "only remaining OpenAI-related project secrets"
  line), `DATABASE_URL` must be direct/session-mode (no 6543), `npm run worker` in commands.
- **README**: worker section (env, `npm run worker`, Docker/compose, production requires a running
  worker, one-time `supabase functions delete generate-image`).
- **`.claude/skills/run/SKILL.md`**: add step "Worker: `cp worker/.env.example worker/.env.local`
  (fill the service_role key from `supabase status`), `npm run worker` (background)" after Edge
  Functions; replace the stale `OPENAI_API_KEY` note with the BYOK explanation (add a key via
  Settings; for keyless testing run `npm run worker:stub` and set `OPENAI_BASE_URL`).

## Step-by-step implementation order

1. **OpenAI base URL + stub.** `OPENAI_API_BASE` in `_shared/openai.ts`, use it in `save-openai-key`;
   write `worker/dev/openai-stub.ts`. Verify: `npm run worker:stub`, `curl :8787/v1/models`.
2. **Migration + types.** Add the migration, `supabase db reset`, add `GenerationJob` types.
   Verify with the SQL checks in Verification 2.
3. **Shared cores.** Add `_shared/jobErrors.ts`, `_shared/wireframeCore.ts`, `_shared/imageCore.ts`;
   refactor `generate-wireframe` to the thin wrapper + queue guard. Verify a manual wireframe through
   the UI with the stub key: same row shape as before, status `wireframe_ready`, lifecycle bumped.
4. **generate-calendar** cancel + enqueue. Verify: generate a month (stub); `generation_jobs` has one
   `queued` `auto` wireframe job per single graphic, none for carousel/video.
5. **Worker skeleton + wireframe lane** (`config`, `db`, `lane`, `main`, `jobs/wireframe`). Verify the
   queued auto jobs from step 4 complete; `deno task --config worker/deno.json check`.
6. **Image lane** (`jobs/image.ts`), delete `supabase/functions/generate-image/`. Verify via
   `select enqueue_image_job(...)` as a user (smoke script) that a PNG lands in `post-media`.
7. **Frontend**: `callRpc`, `jobQueries.ts`, `JobStatus.tsx`, `GenerationPanel`, `MonthGrid`,
   `CalendarPage`, `MonthWizard`, `queries.ts`. Verify `npm run lint && npm run build` and the UI flows.
8. **Packaging**: `worker/deno.json` tasks, root npm scripts, `Dockerfile`, compose file,
   `.env.example`, `.dockerignore`. Verify `docker build -f worker/Dockerfile -t gtmhero-worker .`.
9. **Smoke script** `worker/dev/smoke.ts` (scenarios below).
10. **Docs**: CLAUDE.md, README, run skill.

## Verification

All runnable without a real OpenAI key.

### 1. Setup
```
colima start && supabase start && supabase db reset
npm run worker:stub                                   # fake OpenAI on :8787 (background)
# supabase/.env.local: OPENAI_BASE_URL=http://host.docker.internal:8787/v1   (functions run in Docker)
supabase functions serve --no-verify-jwt --env-file supabase/.env.local
cp worker/.env.example worker/.env.local              # service_role key from `supabase status`
# worker/.env.local: OPENAI_BASE_URL=http://127.0.0.1:8787/v1
npm run worker
npm run dev
npm run lint && npm run build && deno task --config worker/deno.json check
```
Stub behavior (`worker/dev/openai-stub.ts`): `GET /v1/models` -> `gpt-image-1`, `gpt-5`; chat
completions return a canned month plan (parses "MONTH: <Month YYYY>" and "Exactly N items" from the
prompt and spreads valid dates; every 4th item a carousel, one video) or a canned wireframe JSON
(when the system prompt contains "ASCII wireframe"); `/v1/images/generations|edits` return a valid
1024 PNG after `STUB_IMAGE_DELAY_MS` (default 3000). Control: `POST /__fail {"status": 429|500|401|400, "body": "...", "count": n}`
fails the next n AI calls; `POST /__delay {"ms": n}`; `GET /__log` lists calls with start/end
timestamps and the last 4 chars of the bearer key; `POST /__reset`. Any key starting with `sk-`
validates. Sign up two users (Inbucket at :54324), onboard both with keys `sk-test-aaaa` and
`sk-test-bbbb` via the UI key step (validated against the stub).

### 2. Database and RLS (psql `postgresql://postgres:postgres@127.0.0.1:54322/postgres`, or smoke.ts)
- As user A (supabase-js with A's session): `from('generation_jobs').insert(...)`, `.update({status:'succeeded'})`,
  `.delete()` all fail; `rpc('claim_generation_job', ...)`, `rpc('finish_generation_job', ...)`,
  `rpc('persist_wireframe', ...)`, `rpc('reap_stale_generation_jobs')` fail with permission denied
  (anon key too). `\df+` shows no `authenticated` EXECUTE on worker functions.
- User B selects A's jobs: 0 rows. B calls `cancel_generation_job(<A's job>)`: "Job not found.".
  B calls `enqueue_image_job(<A's item>)`: "Post not found.".
- Unique index: two concurrent `enqueue_image_job` for the same item return the same job id;
  `select count(*) ... where status in ('queued','running')` = 1.
- Enqueue without a wireframe -> hint `no_wireframe`; for a carousel -> `invalid_item`; after
  `select remove_openai_key('<A uid>')` -> hint `no_openai_key` and no row created.

### 3. Story 1: auto wireframes (UI)
- Generate a month for A. The grid renders immediately; every single graphic shows "Queued", then
  "Drafting", then its normal `wireframe_ready` chip, without refresh. Carousels/video show nothing.
- `select kind, source, status, count(*) from generation_jobs group by 1,2,3` matches the number of
  single graphics; `item_generations` rows for auto wireframes have `attempt_no`, `is_selected`,
  `graphic_prompt`, `alt_text`, `asset_requests`, `visual_style`, `copy_warnings` populated and
  `calendar_items.lifecycle_stage = 'generated'`.
- Stop the worker, regenerate the month, change one queued item's style, start the worker: its
  wireframe uses the new style (`item_generations.visual_style`).
- Stop the worker, generate a month, open an item and click "Generate wireframe": it succeeds
  synchronously; its auto job becomes `canceled` (`replaced_by_manual`); start the worker: no second
  wireframe for that item (`/__log` shows no extra chat call).
- Simulate enqueue failure (temporarily `revoke insert on generation_jobs from service_role` in psql):
  month generation still succeeds, function log shows "wireframe enqueue failed"; restore the grant.

### 4. Story 2: queued graphics
- `/__delay {"ms": 8000}`. For A, click "Generate graphic" on 3 items in quick succession, then close
  the tab. `/__log` shows A's three image calls strictly sequential (each start after the previous
  end) in click order; `generation_jobs.started_at` order equals `created_at` order. Reopen: all three
  show graphics.
- Concurrently enqueue 1 graphic for B while A's are queued: B's render overlaps A's (global cap 2).
- Edit the wireframe text, then click Generate: the job renders the edited text (the edit is in
  `item_generations.wireframe_text` before the job row's `created_at`).
- While an image job is queued: style picker, wireframe fields, reference panel and "Regenerate
  wireframe" are disabled with the explanation; calling `generate-wireframe` directly returns 409
  `job_active`.

### 5. Story 3: live status
- Drawer shows "Queued, 2nd in line" for the second of A's queued images; B never sees A's jobs
  affect B's positions. Running shows "Rendering graphic". Open DevTools Network: no burst of
  `items`/`generations` refetches during a 13-wireframe month (debounced). Disable Realtime
  (`supabase stop` not needed: block the websocket in DevTools) and confirm status still updates
  within ~15 s via polling.
- Copy check: `grep -rn "—" src/features/calendar/JobStatus.tsx src/features/calendar/jobQueries.ts`
  returns nothing.

### 6. Story 4: cancel
- Queue 2 images, cancel the second while the first runs: it becomes `canceled`, `/__log` has no
  call for it. Click Cancel on the running one via a stale UI (or `rpc('cancel_generation_job')`):
  "Already started.". Cancel an auto wireframe: item has no wireframe and "Generate wireframe" is available.
- Race: in two psql sessions, `begin; select * from generation_jobs where id = X for update;` (simulating a
  claim) then call `cancel_generation_job(X)` as the user in another session: it blocks, then once
  the first sets `status='running'` and commits, raises "Already started.".

### 7. Story 5: failures and retries
- `/__fail {"status": 500, "count": 1}` then enqueue: job shows "Retrying soon (attempt 2 of 3)",
  then succeeds; `attempts = 2`.
- `/__fail {"status": 500, "count": 5}`: job `failed` after 3 attempts; item status restored
  (`wireframe_ready` for a first render, `generated` for a regenerate). Retry from the drawer after
  `/__reset` succeeds; old job `superseded_at` set.
- `/__fail {"status": 401, "count": 1}`: fails immediately (`attempts = 1`), `error_code='openai_error'`,
  message contains no `sk-` text. `/__fail {"status": 429, "body": "{\"error\":{\"code\":\"insufficient_quota\"}}"}`:
  fails immediately.
- With a queued job and the worker stopped, remove A's key in Settings, start the worker: job fails
  `no_openai_key`; drawer shows `<OpenAIKeyGateBanner/>`; grid shows "Failed". Add the key back,
  click Retry: succeeds.

### 8. Story 6/7: idempotency and crashes
- `/__delay {"ms": 30000}`, enqueue, `kill -9` the worker mid-render. Item shows `generating`.
  Restart with `WORKER_LEASE_SECONDS=20 WORKER_REAP_SECONDS=5`: the job requeues ("Generation was
  interrupted. Retrying."), item status restored then set again, job succeeds. Check:
  `select slide_index, count(*) filter (where is_selected) from item_generations where item_id = X and kind = 'image' group by 1` = 1 per slide,
  and `select count(distinct attempt_no)` increased by exactly 1.
- Same with `max_attempts` exhausted (`update generation_jobs set max_attempts = 1 where id = X` before the kill):
  `failed`, "Generation was interrupted. Try again.", item status restored.
- With the worker stopped, enqueue jobs; start it: they run (no NOTIFY needed). Stop the worker with
  SIGTERM during a 30 s render with `WORKER_SHUTDOWN_GRACE_SECONDS=2`: job returns to `queued` with
  `attempts` unchanged, item status restored; restart completes it.

### 9. Story 8: regeneration and deletion
- Stop the worker, generate a month, regenerate it: old jobs `canceled` with "Month was regenerated."
  (or "Post was removed." via the trigger), new jobs queued; start the worker: only new items get wireframes.
- `/__delay {"ms": 15000}`, start a render, delete the item from the drawer: job ends `canceled`
  "Post was removed."; `storage.objects` has no files under `<uid>/<item_id>/`; no `item_generations`
  rows for the deleted id. Delete a calendar with job rows: succeeds (FK set null).

### 10. Packaging
- `docker build -f worker/Dockerfile -t gtmhero-worker .` succeeds;
  `docker run --rm --add-host host.docker.internal:host-gateway -e DATABASE_URL=postgresql://postgres:postgres@host.docker.internal:54322/postgres -e SUPABASE_URL=http://host.docker.internal:54321 -e SUPABASE_SERVICE_ROLE_KEY=... -e OPENAI_BASE_URL=http://host.docker.internal:8787/v1 gtmhero-worker`
  processes a queued job; `docker stop` triggers graceful release.
- `worker/dev/smoke.ts` (`deno task --config worker/deno.json smoke`) automates sections 2, 4 (ordering via
  `/__log`), 6, 7 and 9 against the local stack and exits non-zero on any failed assertion.

### 11. Learning loops
- After all flows: `select count(*) from item_edits` increased only by the deliberate field edits made in
  the drawer (no rows for job transitions, cancels, retries); `context_versions` count unchanged by jobs.

## Deviations

Recorded by the implementer (2026-12-11).

1. **`OPENAI_BASE_URL` host allowlist (user addition at approval).** `_shared/openai.ts` exports
   `resolveOpenAIBase()`: the variable is honored only when its URL host is `localhost`,
   `127.0.0.1`, `::1` or `host.docker.internal` (http/https). Anything else (including lookalikes
   such as `127.0.0.1.evil.com` or `localhost@evil.com`) is ignored with a logged warning and the
   default `https://api.openai.com/v1` is used. `save-openai-key` uses the same `OPENAI_API_BASE`.
2. **`loadImageInputs` returns a discriminated union** (`ok` / `item_gone` / `skipped`) instead of
   `null`, so an item switched away from `single_graphic` after enqueue ends `canceled`
   ("Post is no longer a single graphic.") rather than being reported as "Post was removed.".
3. **`imageStoragePath()` exported from `imageCore.ts`.** The worker computes the reserved paths up
   front so it can remove uploads both on the `item_gone` path and when an image job fails
   terminally (nothing references that attempt's files then). Plan only cleaned up on `item_gone`.
4. **Retry backoff base is configurable**: `WORKER_RETRY_BASE_SECONDS` (default 30, so the plan's
   30 s / 60 s + 0 to 10 s jitter is the default). Jitter is `0..base/3`. The reaper's requeue
   backoff uses the same base (plan hard-coded 30). Needed to verify retry and crash scenarios in
   seconds; production behavior unchanged.
5. **`classifyJobError` returns `message` and `finalMessage`** (the latter without "Retrying."), so
   the worker stores the final variant on the last attempt as the plan intended, without string
   surgery.
6. **`finishJob` via postgres.js, `persist_wireframe` via supabase-js**, as planned. One fix: jsonb
   params must use `sql.json(rows)`; a `JSON.stringify`'d string cast to `::jsonb` is
   double-encoded by postgres.js ("cannot call jsonb_to_recordset on a non-array"). Documented in
   CLAUDE.md.
7. **`retry_generation_job` (image)** also marks the old failed job superseded explicitly (the plan
   relied on `enqueue_image_job`'s blanket supersede, which does not run when the enqueue returns an
   existing active job). `superseded_at` uses `coalesce` so it is never overwritten.
8. **`claim_generation_job`** uses `for update of j skip locked` (explicit table) and an extra
   `generation_jobs_retry_of_idx` index was added for the self-referencing FK.
9. **Worker permissions**: `--allow-net --allow-env` only (no `--allow-read`; module loading does
   not need it). Worker id uses `$HOSTNAME` instead of `Deno.hostname()` (which needs
   `--allow-sys`).
10. **Edge Function `generate-wireframe` queue guard** also scopes the cancel to the caller's jobs
    (`.eq('user_id', user.id)` on the read) and returns 409 `job_active` when the cancel loses the
    race to a claim, as planned; `generate-calendar`'s cancel is additionally filtered on
    `user_id`.
11. **UI placement**: the image job card replaces the "Approve, Generate graphic" button in Stage 1
    (with the lock note under it) instead of also appearing in Stage 2; Stage 2 renders only when
    images exist. Avoids two identical cards. The wireframe job card sits under the Stage 1 header.
12. **npm scripts**: also added `worker:check`. The `smoke` task needs `SUPABASE_ANON_KEY`
    (documented in `worker/.env.example`) and accepts `FUNCTIONS_URL` / `STUB_URL`. The stub's
    `/__delay` also accepts `chat_ms` (used to test regeneration while wireframe jobs are pending).
13. **Batch-inserted auto wireframe jobs share `created_at`** (one transaction), so FIFO among one
    month's auto jobs falls back to `id` order. Harmless (they are independent and capped per user);
    image jobs are enqueued one RPC at a time and keep strict click order. `created_at` was left as
    `now()` because the migration was already applied locally.
14. **Not verified locally**: `docker build` / compose run (pulling the Deno base image is a download
    that was not approved in this run), and the in-browser UI flows (the Chrome extension was not
    connected). The UI data path was verified headlessly instead: the `useGenerationJobs` query
    filter, and RLS-filtered Realtime events (owner receives INSERT/UPDATE transitions, a second
    user receives none). Dockerfile pins `denoland/deno:2.5.6`; local verification ran on Deno 2.9.8.

### Verification performed

- `npm run build`, `npm run lint`, `deno check --node-modules-dir=auto` on all Edge Functions,
  the new `_shared` modules and the worker (main, stub, smoke): all clean.
- Migration applied with `supabase migration up --local`; grants checked (worker functions not
  executable by anon/authenticated; client RPCs by authenticated only).
- `worker/dev/smoke.ts` against the local stack + stub + the real `generate-calendar` /
  `generate-wireframe` handlers served with `OPENAI_BASE_URL` pointing at the stub: ALL PASS
  (auto wireframes, regeneration cancel, manual-vs-queue, RLS/RPC denials, FIFO and global cap via
  the stub call log, idempotent enqueue, cancel and "Already started.", 500 retry, 3-attempt
  failure with status restore, 401 / insufficient_quota permanent, no-key at enqueue and at run
  time plus retry, delete item with queued/running jobs incl. storage cleanup, calendar delete with
  job history, no item_edits).
- Manually: job enqueued while the worker was down is picked up on start; `kill -9` mid-render
  then restart with a short lease: requeued "Generation was interrupted. Retrying.", item status
  restored, rerun reused the reserved attempt_no, one selected image; SIGTERM mid-render with a 2 s
  grace: job released to `queued` with attempts restored and item status restored, then completed
  by a fresh worker; two-session cancel/claim race: cancel blocks on the row lock then raises
  "Already started.".
- Edited functions boot under the running `functions serve` (401 without auth);
  `generate-image` returns 404.
