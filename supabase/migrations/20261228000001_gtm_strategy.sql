-- free-gtm-strategy, part 1: the public "website to GTM strategy" tool.
-- These rows belong to visitors without an account, so there is no user to scope a policy to. RLS is
-- on with NO policies, table privileges are revoked, and the only way in is the gtm-strategy Edge
-- Function, which checks the private link's token. The owner reads two views in owner_reports.

create extension if not exists pg_cron;

-- ── Tables ──────────────────────────────────────────────────────────────────────────────────────

-- One row. Edit it in the Supabase Table Editor to change limits or switch the tool off.
create table public.gtm_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default true,
  daily_limit int not null default 30 check (daily_limit >= 0),
  visitor_limit int not null default 2 check (visitor_limit >= 0),
  -- 'low' keeps every AI stage inside the Free plan's time limit. Null means the model's default.
  reasoning_effort text default 'low' check (reasoning_effort in ('minimal', 'low', 'medium', 'high'))
);
insert into public.gtm_settings default values;

-- One row per UTC day, no personal data. reserved is what the daily limit counts.
create table public.gtm_daily (
  day date primary key,
  reserved int not null default 0,
  started int not null default 0,
  finished int not null default 0,
  failed int not null default 0,
  leads int not null default 0,
  checkins_confirmed int not null default 0,
  ai_calls int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0
);

create table public.gtm_strategies (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  website text not null check (length(website) <= 300),
  site_key text not null check (length(site_key) <= 300),  -- host without www, plus path and query
  site_state text not null default 'pending' check (site_state in ('pending', 'ok', 'unreadable')),
  social_links jsonb not null default '[]',                 -- from the crawl, for onboarding
  state text not null default 'questions' check (state in ('questions', 'writing', 'ready', 'failed', 'refused')),
  answers jsonb,
  description text check (length(description) <= 1200),
  corrections jsonb not null default '{}',
  pending jsonb not null default '{}',                      -- finished stages of the run in progress
  result jsonb,                                             -- last finished strategy
  result_text text,                                         -- the same as plain text, with the answers
  updates_used int not null default 0 check (updates_used <= 2),
  retries_used int not null default 0 check (retries_used <= 3),
  recrawls_used int not null default 0 check (recrawls_used <= 2),
  slot_day date,                                            -- daily slot held but not used yet
  lease_stage text check (lease_stage in ('crawl', 'understand', 'focus', 'plan', 'week')),
  lease_token uuid,
  lease_until timestamptz,
  error_code text,
  usage jsonb not null default '[]',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '120 days'
);
create index gtm_strategies_expires_at_idx on public.gtm_strategies (expires_at);

-- Keyed hashes for the visitor limit, purged after 48 hours. Never a raw IP address.
create table public.gtm_hits (
  id bigint generated always as identity primary key,
  kind text not null,
  hash text not null,
  strategy_id uuid references public.gtm_strategies (id) on delete set null,
  created_at timestamptz not null default now()
);
create index gtm_hits_lookup_idx on public.gtm_hits (kind, hash, created_at);
create index gtm_hits_strategy_idx on public.gtm_hits (strategy_id);

-- Public page text only, purged after 7 days.
create table public.gtm_site_cache (
  site_key text primary key,
  pages jsonb not null,
  social_links jsonb not null default '[]',
  fetched_at timestamptz not null default now()
);

-- A row exists only after the visitor ticks the box and presses the button.
create table public.gtm_leads (
  strategy_id uuid primary key references public.gtm_strategies (id) on delete cascade,
  email text not null check (length(email) <= 254),
  email_confirmed boolean not null default false,
  website text not null,
  consent_text text not null,
  created_at timestamptz not null default now()
);

alter table public.gtm_settings enable row level security;
alter table public.gtm_daily enable row level security;
alter table public.gtm_strategies enable row level security;
alter table public.gtm_hits enable row level security;
alter table public.gtm_site_cache enable row level security;
alter table public.gtm_leads enable row level security;
revoke all on public.gtm_settings, public.gtm_daily, public.gtm_strategies, public.gtm_hits,
  public.gtm_site_cache, public.gtm_leads from public, anon, authenticated;
revoke all on sequence public.gtm_hits_id_seq from public, anon, authenticated;

-- ── The owner's two lists. This schema must never be added to the API's exposed schemas. ─────────

create schema owner_reports;
revoke all on schema owner_reports from public, anon, authenticated;

create view owner_reports.leads as                 -- a join, so Postgres makes it read-only
  select l.created_at, l.email,
         case when l.email_confirmed then 'confirmed' else 'unconfirmed' end as email_status,
         l.website, s.result_text as strategy
    from public.gtm_leads l
    join public.gtm_strategies s on s.id = l.strategy_id
   where s.expires_at > now();

create view owner_reports.daily_totals as          -- "offset 0" makes a one-table view read-only
  select day, started, finished, failed, checkins_confirmed, leads, ai_calls, input_tokens, output_tokens
    from public.gtm_daily offset 0;

revoke all on all tables in schema owner_reports from public, anon, authenticated;

-- ── Functions ───────────────────────────────────────────────────────────────────────────────────

create function public.gtm_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'utc')::date $$;

/* Takes one of today's slots. Null means the daily limit is reached. The row lock makes it exact. */
create function public.gtm_take_slot() returns date
language plpgsql security definer set search_path = '' as $$
declare v_day date;
begin
  insert into public.gtm_daily (day) values (public.gtm_today()) on conflict do nothing;
  update public.gtm_daily d set reserved = d.reserved + 1
    from public.gtm_settings s
   where d.day = public.gtm_today() and d.reserved < s.daily_limit
  returning d.day into v_day;
  return v_day;
end $$;

/* Is another strategy from the same visitor being worked on right now? */
create function public.gtm_visitor_busy(p_hash text, p_except uuid) returns boolean
language sql security definer set search_path = '' as $$
  select exists (
    select 1 from public.gtm_hits h join public.gtm_strategies s on s.id = h.strategy_id
     where h.kind = 'start' and h.hash = p_hash and s.lease_until > now() and s.id is distinct from p_except)
$$;

/* ok | exists | off | visitor_cap | busy | daily_cap. All checks and writes happen under one lock. */
create function public.gtm_start(p_token_hash text, p_website text, p_site_key text, p_visitor_hash text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_settings public.gtm_settings;
  v_cached public.gtm_site_cache;
  v_day date;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('gtm_start'));
  if exists (select 1 from public.gtm_strategies where token_hash = p_token_hash) then return 'exists'; end if;
  select * into strict v_settings from public.gtm_settings;
  if not v_settings.enabled then return 'off'; end if;
  if (select count(*) from public.gtm_hits
       where kind = 'start' and hash = p_visitor_hash and created_at > now() - interval '24 hours') >= v_settings.visitor_limit
  then return 'visitor_cap'; end if;
  if public.gtm_visitor_busy(p_visitor_hash, null) then return 'busy'; end if;
  v_day := public.gtm_take_slot();
  if v_day is null then return 'daily_cap'; end if;

  select * into v_cached from public.gtm_site_cache
   where site_key = p_site_key and fetched_at > now() - interval '7 days';
  insert into public.gtm_strategies (token_hash, website, site_key, slot_day, site_state, social_links)
  values (p_token_hash, p_website, p_site_key, v_day,
          case when v_cached.site_key is null then 'pending' else 'ok' end, coalesce(v_cached.social_links, '[]'))
  returning id into v_id;
  insert into public.gtm_hits (kind, hash, strategy_id) values ('start', p_visitor_hash, v_id);
  return 'ok';
end $$;

/* Starts a run. first: after the questions. update: from corrections. retry: after a failure, keeping
   the finished stages, so only the rest is paid for again.
   ok | off | busy | bad_state | describe | no_updates | no_retries | daily_cap */
create function public.gtm_begin_run(p_id uuid, p_kind text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v public.gtm_strategies;
  v_hash text;
begin
  perform pg_advisory_xact_lock(hashtext('gtm_start'));
  select * into v from public.gtm_strategies where id = p_id and expires_at > now() for update;
  if not found then return 'bad_state'; end if;
  if not (select enabled from public.gtm_settings) then return 'off'; end if;

  if p_kind = 'first' then
    if v.state <> 'questions' then return 'bad_state'; end if;
    if v.site_state = 'unreadable' and v.description is null then return 'describe'; end if;
  elsif p_kind = 'update' then
    if v.result is null or v.state not in ('ready', 'failed') then return 'bad_state'; end if;
    if v.updates_used >= 2 then return 'no_updates'; end if;
  elsif p_kind = 'retry' then
    if v.state <> 'failed' then return 'bad_state'; end if;
    if v.retries_used >= 3 then return 'no_retries'; end if;
  else
    return 'bad_state';
  end if;

  select hash into v_hash from public.gtm_hits where strategy_id = p_id and kind = 'start' limit 1;
  if v_hash is not null and public.gtm_visitor_busy(v_hash, p_id) then return 'busy'; end if;
  if not (p_kind = 'first' and v.slot_day is not null) and public.gtm_take_slot() is null then return 'daily_cap'; end if;

  update public.gtm_strategies set
    state = 'writing',
    slot_day = null,
    error_code = null,
    pending = case when p_kind = 'update' then '{}' else pending end,
    updates_used = updates_used + (p_kind = 'update')::int,
    retries_used = retries_used + (p_kind = 'retry')::int
  where id = p_id;
  insert into public.gtm_daily (day) values (public.gtm_today()) on conflict do nothing;
  update public.gtm_daily set started = started + 1 where day = public.gtm_today();
  return 'ok';
end $$;

/* The site could not be read. Before a run this only opens the description field. During a first run
   the visitor goes back to the questions and keeps the slot; an update or retry fails and can be retried. */
create function public.gtm_site_unreadable(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.gtm_strategies;
begin
  select * into strict v from public.gtm_strategies where id = p_id for update;
  if v.state <> 'writing' or v.description is not null then
    update public.gtm_strategies set site_state = 'unreadable' where id = p_id;
  elsif v.result is null then
    update public.gtm_strategies set site_state = 'unreadable', state = 'questions', slot_day = public.gtm_today() where id = p_id;
    update public.gtm_daily set started = greatest(started - 1, 0) where day = public.gtm_today();
  else
    update public.gtm_strategies set site_state = 'pending', state = 'failed', error_code = 'site_unreadable' where id = p_id;
    update public.gtm_daily set failed = failed + 1 where day = public.gtm_today();
  end if;
end $$;

/* Hands out the next stage with a fresh lease, or null when there is nothing to do. A stage that was
   cut off is recorded here: a crawl becomes "unreadable", an AI stage fails with "interrupted". AI
   work never restarts by itself, so every paid run comes from a counted click. */
create function public.gtm_claim(p_token_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.gtm_strategies;
  v_cached public.gtm_site_cache;
  v_stage text;
begin
  select * into v from public.gtm_strategies where token_hash = p_token_hash and expires_at > now() for update;
  if not found or v.lease_until > now() then return null; end if;

  if v.lease_stage is not null then
    update public.gtm_strategies set lease_stage = null, lease_token = null, lease_until = null where id = v.id;
    if v.lease_stage = 'crawl' then
      perform public.gtm_site_unreadable(v.id);
    else
      update public.gtm_strategies set state = 'failed', error_code = 'interrupted' where id = v.id;
      insert into public.gtm_daily (day) values (public.gtm_today()) on conflict do nothing;
      update public.gtm_daily set failed = failed + 1 where day = public.gtm_today();
    end if;
    select * into v from public.gtm_strategies where id = v.id;
  end if;

  if v.site_state <> 'unreadable' then
    select * into v_cached from public.gtm_site_cache
     where site_key = v.site_key and fetched_at > now() - interval '7 days';
  end if;
  if v.site_state = 'pending' and v_cached.site_key is not null then
    update public.gtm_strategies set site_state = 'ok', social_links = v_cached.social_links where id = v.id;
    v.site_state := 'ok';
  end if;

  if v.site_state = 'pending' and v.state in ('questions', 'writing') then
    v_stage := 'crawl';
  elsif v.state <> 'writing' then
    return null;
  elsif v.site_state = 'ok' and v_cached.site_key is null then
    v_stage := 'crawl';                            -- the 7-day site text is gone
  elsif not v.pending ? 'understand' then v_stage := 'understand';
  elsif not v.pending ? 'focus' then v_stage := 'focus';
  elsif not v.pending ? 'plan' then v_stage := 'plan';
  else v_stage := 'week';
  end if;

  -- Longer than the function's own deadline for the stage (45 s crawl, 60 s AI), and no longer than
  -- the 75 s the Free plan leaves a request, so a killed stage shows up quickly.
  update public.gtm_strategies
     set lease_stage = v_stage, lease_token = gen_random_uuid(), lease_until = now() + interval '75 seconds'
   where id = v.id returning * into v;
  return jsonb_build_object(
    'id', v.id, 'stage', v_stage, 'lease', v.lease_token, 'website', v.website, 'site_key', v.site_key,
    'answers', v.answers, 'description', v.description, 'corrections', v.corrections, 'pending', v.pending,
    'pages', case when v.site_state = 'ok' then v_cached.pages end,
    'reasoning_effort', (select reasoning_effort from public.gtm_settings));
end $$;

/* Stores a stage's output. Only the current lease may write. p_outcome: ok | failed | refused.
   The old strategy stays until the last stage swaps in the new one. */
create function public.gtm_finish_stage(
  p_id uuid, p_lease uuid, p_stage text, p_outcome text, p_payload jsonb, p_usage jsonb, p_error text default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare v public.gtm_strategies;
begin
  update public.gtm_strategies set lease_stage = null, lease_token = null, lease_until = null
   where id = p_id and lease_token = p_lease and lease_stage = p_stage
  returning * into v;
  if not found then return false; end if;

  insert into public.gtm_daily (day) values (public.gtm_today()) on conflict do nothing;
  if p_usage is not null then
    update public.gtm_strategies set usage = usage || jsonb_build_array(p_usage) where id = p_id;
    update public.gtm_daily set ai_calls = ai_calls + 1,
      input_tokens = input_tokens + coalesce((p_usage->>'input_tokens')::bigint, 0),
      output_tokens = output_tokens + coalesce((p_usage->>'output_tokens')::bigint, 0)
    where day = public.gtm_today();
  end if;

  if p_stage = 'crawl' then
    if p_outcome = 'ok' then
      insert into public.gtm_site_cache (site_key, pages, social_links)
      values (v.site_key, p_payload->'pages', p_payload->'social_links')
      on conflict (site_key) do update
        set pages = excluded.pages, social_links = excluded.social_links, fetched_at = now();
      update public.gtm_strategies set site_state = 'ok', social_links = p_payload->'social_links' where id = p_id;
    else
      perform public.gtm_site_unreadable(p_id);
    end if;
  elsif p_outcome = 'ok' and p_stage = 'week' then
    update public.gtm_strategies
       set result = p_payload->'result', result_text = p_payload->>'text', pending = '{}', state = 'ready', error_code = null
     where id = p_id;
    update public.gtm_daily set finished = finished + 1 where day = public.gtm_today();
  elsif p_outcome = 'ok' then
    update public.gtm_strategies set pending = pending || jsonb_build_object(p_stage, p_payload) where id = p_id;
  else
    update public.gtm_strategies
       set state = case when p_outcome = 'refused' then 'refused' else 'failed' end, error_code = coalesce(p_error, 'ai_failed')
     where id = p_id;
    update public.gtm_daily set failed = failed + 1 where day = public.gtm_today();
  end if;
  return true;
end $$;

/* Read the site again, or another address, before writing starts. ok | busy | bad_state | no_recrawls */
create function public.gtm_recrawl(p_id uuid, p_website text, p_site_key text) returns text
language plpgsql security definer set search_path = '' as $$
declare v public.gtm_strategies;
begin
  select * into v from public.gtm_strategies where id = p_id and expires_at > now() for update;
  if not found or v.state <> 'questions' then return 'bad_state'; end if;
  if v.lease_until > now() then return 'busy'; end if;
  if v.recrawls_used >= 2 then return 'no_recrawls'; end if;
  update public.gtm_strategies
     set website = p_website, site_key = p_site_key, site_state = 'pending', recrawls_used = recrawls_used + 1
   where id = p_id;
  return 'ok';
end $$;

/* Follow-up opt-in. False when there is no finished strategy to share. */
create function public.gtm_share(p_id uuid, p_email text, p_consent text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_website text; v_new boolean;
begin
  select website into v_website from public.gtm_strategies
   where id = p_id and expires_at > now() and result is not null for update;
  if not found then return false; end if;
  v_new := not exists (select 1 from public.gtm_leads where strategy_id = p_id);
  insert into public.gtm_leads (strategy_id, email, website, consent_text) values (p_id, p_email, v_website, p_consent)
  on conflict (strategy_id) do update set email = excluded.email, email_confirmed = false,
    website = excluded.website, consent_text = excluded.consent_text, created_at = now();
  if v_new then
    insert into public.gtm_daily (day) values (public.gtm_today()) on conflict do nothing;
    update public.gtm_daily set leads = leads + 1 where day = public.gtm_today();
  end if;
  return true;
end $$;

/* Hourly: really deletes what has expired, and gives back slots held by people who never answered. */
create function public.gtm_purge() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.gtm_strategies where expires_at <= now();
  delete from public.gtm_hits where created_at < now() - interval '48 hours';
  delete from public.gtm_site_cache where fetched_at < now() - interval '7 days';
  with freed as (
    update public.gtm_strategies s set slot_day = null
      from (select id, slot_day from public.gtm_strategies
             where state = 'questions' and slot_day is not null and created_at < now() - interval '1 hour'
               for update) held
     where s.id = held.id
    returning held.slot_day)
  update public.gtm_daily d set reserved = greatest(d.reserved - f.n, 0)
    from (select slot_day, count(*)::int as n from freed group by 1) f
   where d.day = f.slot_day;
end $$;

revoke execute on function
  public.gtm_today(), public.gtm_take_slot(), public.gtm_visitor_busy(text, uuid),
  public.gtm_start(text, text, text, text), public.gtm_begin_run(uuid, text),
  public.gtm_site_unreadable(uuid), public.gtm_claim(text),
  public.gtm_finish_stage(uuid, uuid, text, text, jsonb, jsonb, text),
  public.gtm_recrawl(uuid, text, text), public.gtm_share(uuid, text, text), public.gtm_purge()
from public, anon, authenticated;
grant execute on function
  public.gtm_start(text, text, text, text), public.gtm_begin_run(uuid, text), public.gtm_claim(text),
  public.gtm_finish_stage(uuid, uuid, text, text, jsonb, jsonb, text),
  public.gtm_recrawl(uuid, text, text), public.gtm_share(uuid, text, text), public.gtm_purge()
to service_role;

select cron.schedule('gtm-purge', '17 * * * *', 'select public.gtm_purge()');
