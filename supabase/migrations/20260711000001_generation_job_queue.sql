-- generation-job-queue: Postgres-backed queue for auto wireframes and graphic renders, processed by
-- the standalone Deno worker (worker/). Clients can only SELECT their own rows; every write goes
-- through the security-definer functions below. Worker-only functions are revoked from
-- public, anon, authenticated (see CLAUDE.md: a bare "revoke from public" is not enough, because
-- Supabase auto-grants EXECUTE on new functions to anon/authenticated).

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
  error_code text,                                      -- no_openai_key | openai_error | temporary | interrupted | item_removed | no_wireframe | internal | ...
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
create index generation_jobs_retry_of_idx on public.generation_jobs (retry_of) where retry_of is not null;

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
    v_job := enqueue_image_job(v_old.item_id, (v_old.payload->>'slide_index')::int, v_old.payload->>'feedback');
    update generation_jobs set superseded_at = coalesce(superseded_at, now()) where id = v_old.id;
    return v_job;
  end if;
  perform _require_openai_key(auth.uid());
  insert into generation_jobs (user_id, calendar_id, item_id, kind, source, payload, retry_of)
  values (v_old.user_id, v_old.calendar_id, v_old.item_id, 'wireframe', 'retry', v_old.payload, v_old.id)
  on conflict (item_id, kind) where status in ('queued', 'running') do nothing
  returning * into v_job;
  if v_job.id is null then
    select * into v_job from generation_jobs where item_id = v_old.item_id and kind = 'wireframe' and status in ('queued', 'running');
  end if;
  update generation_jobs set superseded_at = coalesce(superseded_at, now()) where id = v_old.id;
  return v_job;
end $$;

revoke execute on function public.enqueue_image_job(uuid, int, text) from public, anon;
revoke execute on function public.cancel_generation_job(uuid) from public, anon;
revoke execute on function public.retry_generation_job(uuid) from public, anon;
grant execute on function public.enqueue_image_job(uuid, int, text) to authenticated;
grant execute on function public.cancel_generation_job(uuid) to authenticated;
grant execute on function public.retry_generation_job(uuid) to authenticated;

-- ── Worker / service-role functions ─────────────────────────────────────────
-- Claims the oldest eligible queued job of p_kind: strict FIFO per user+kind (no older queued job of
-- the same user+kind may exist), at most p_per_user running per user+kind and p_global running in
-- total. The per-kind advisory lock makes both caps exact across any number of workers.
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
   for update of j skip locked;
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
