-- Teams of agents around the big decisions (worker/strategy/agents.ts). scout: researchers search the web
-- before the focus is chosen. propose: strategists argue for different ways to win. critique: reviewers
-- test the 90-day plan and an editor repairs it.
-- The service asks for these stages with p_agents. One that is still on the old version does not, and
-- keeps its old stages, so the database can be updated first.

-- Switch the teams off here (Supabase Table Editor). One agent then makes each decision, as before.
alter table public.gtm_settings add column agents boolean not null default true;
alter table public.gtm_strategies drop constraint gtm_strategies_lease_stage_check;
alter table public.gtm_strategies add constraint gtm_strategies_lease_stage_check
  check (lease_stage in ('crawl', 'understand', 'scout', 'propose', 'focus', 'search', 'report', 'research', 'compare', 'plan', 'critique', 'week'));

drop function public.gtm_claim(text); -- a new argument makes a new function, so the grants follow again below

/* Hands the next due stage to one caller, or null. */
create function public.gtm_claim(p_token_hash text, p_agents boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.gtm_strategies;
  v_cached public.gtm_site_cache;
  v_stage text;
  v_report boolean := (select search_report from public.gtm_settings);
  v_research boolean := (select research from public.gtm_settings);
  v_agents boolean := p_agents and (select agents from public.gtm_settings);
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
  -- An update keeps to what was already researched, so it pays for no new searches.
  elsif v_agents and v.result is null and not v.pending ?| array['focus', 'propose', 'scout'] then v_stage := 'scout';
  elsif v_agents and not v.pending ?| array['focus', 'propose'] then v_stage := 'propose';
  elsif not v.pending ? 'focus' then v_stage := 'focus';
  elsif v_report and v.search_report is null and not v.pending ? 'search' then v_stage := 'search';
  elsif v_report and v.search_report is null then v_stage := 'report';
  elsif v_research and v.research is null and not v.pending ? 'research' then v_stage := 'research';
  elsif v_research and v.research is null then v_stage := 'compare';
  elsif not v.pending ? 'plan' then v_stage := 'plan';
  elsif v_agents and not v.pending ? 'critique' then v_stage := 'critique';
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

revoke execute on function public.gtm_claim(text, boolean) from public, anon, authenticated;
grant execute on function public.gtm_claim(text, boolean) to service_role;
