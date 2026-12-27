-- 1. A review before writing: after "understand" a new strategy waits in state 'review' until the visitor
--    approves the details and the goal. Reading the site again from there really reads it again.
-- 2. Live research: two stages after the AI search report. research: web searches for tools, alternatives
--    and places to find customers. compare: turns them into checked comparisons. Made once per strategy.
-- Same function signatures as before, so the existing grants stay (service_role only).

alter table public.gtm_strategies add column reviewed boolean not null default false;
update public.gtm_strategies set reviewed = true; -- the ones that exist were started without a review
alter table public.gtm_strategies add column research jsonb;
alter table public.gtm_strategies drop constraint gtm_strategies_state_check;
alter table public.gtm_strategies add constraint gtm_strategies_state_check
  check (state in ('questions', 'review', 'writing', 'ready', 'failed', 'refused'));
alter table public.gtm_strategies drop constraint gtm_strategies_lease_stage_check;
alter table public.gtm_strategies add constraint gtm_strategies_lease_stage_check
  check (lease_stage in ('crawl', 'understand', 'focus', 'search', 'report', 'research', 'compare', 'plan', 'week'));
-- Switch the research off here (Supabase Table Editor). Strategies are then written without it.
alter table public.gtm_settings add column research boolean not null default true;

/* Hands the next due stage to one caller, or null. */
create or replace function public.gtm_claim(p_token_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.gtm_strategies;
  v_cached public.gtm_site_cache;
  v_stage text;
  v_report boolean := (select search_report from public.gtm_settings);
  v_research boolean := (select research from public.gtm_settings);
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
  elsif v_report and v.search_report is null and not v.pending ? 'search' then v_stage := 'search';
  elsif v_report and v.search_report is null then v_stage := 'report';
  elsif v_research and v.research is null and not v.pending ? 'research' then v_stage := 'research';
  elsif v_research and v.research is null then v_stage := 'compare';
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
    'search_report', v.search_report, 'research', v.research,
    'pages', case when v.site_state = 'ok' then v_cached.pages end,
    'reasoning_effort', (select reasoning_effort from public.gtm_settings));
end $$;

/* Stores a stage's output. Only the current lease may write. p_outcome: ok | failed | refused. */
create or replace function public.gtm_finish_stage(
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
    update public.gtm_daily set ai_calls = ai_calls + coalesce((p_usage->>'calls')::int, 1),
      searches = searches + coalesce((p_usage->>'searches')::int, 0),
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
  elsif p_outcome = 'ok' and p_stage = 'report' then
    -- The raw search answers have done their work, so they are not kept.
    update public.gtm_strategies set search_report = p_payload, pending = pending - 'search' where id = p_id;
  elsif p_outcome = 'ok' and p_stage = 'compare' then
    update public.gtm_strategies set research = p_payload, pending = pending - 'research' where id = p_id;
  elsif p_outcome = 'ok' then
    -- Before the first strategy is written, the visitor checks what we understood and the goal.
    update public.gtm_strategies
       set pending = pending || jsonb_build_object(p_stage, p_payload),
           state = case when p_stage = 'understand' and not reviewed then 'review' else state end
     where id = p_id;
  else
    update public.gtm_strategies
       set state = case when p_outcome = 'refused' and result is null then 'refused' else 'failed' end, error_code = coalesce(p_error, 'ai_failed')
     where id = p_id;
    update public.gtm_daily set failed = failed + 1 where day = public.gtm_today();
  end if;
  return true;
end $$;

/* Read the site again, or another address, before writing starts. ok | busy | bad_state | no_recrawls */
create or replace function public.gtm_recrawl(p_id uuid, p_website text, p_site_key text) returns text
language plpgsql security definer set search_path = '' as $$
declare v public.gtm_strategies;
begin
  select * into v from public.gtm_strategies where id = p_id and expires_at > now() for update;
  if not found or v.state not in ('questions', 'review') then return 'bad_state'; end if;
  if v.lease_until > now() then return 'busy'; end if;
  if v.recrawls_used >= 2 then return 'no_recrawls'; end if;
  -- Asked for fresh data, so the kept copy must not answer.
  delete from public.gtm_site_cache where site_key = p_site_key;
  update public.gtm_strategies
     set website = p_website, site_key = p_site_key, site_state = 'pending', recrawls_used = recrawls_used + 1,
         state = case when v.state = 'review' then 'writing' else v.state end,
         pending = '{}', description = case when v.state = 'review' then null else description end
   where id = p_id;
  return 'ok';
end $$;
