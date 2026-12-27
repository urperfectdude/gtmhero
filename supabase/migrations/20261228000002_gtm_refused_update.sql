-- free-gtm-strategy: a refused update must not lock a visitor out of their finished strategy.
-- Same signature, so the existing grants stay (service_role only).

/* Stores a stage's output. Only the current lease may write. p_outcome: ok | failed | refused.
   The old strategy stays until the last stage swaps in the new one. A refused UPDATE is a failed update
   (error_code 'refused'): the finished strategy stays readable, editable, shareable and deletable. */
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
       set state = case when p_outcome = 'refused' and result is null then 'refused' else 'failed' end, error_code = coalesce(p_error, 'ai_failed')
     where id = p_id;
    update public.gtm_daily set failed = failed + 1 where day = public.gtm_today();
  end if;
  return true;
end $$;

update public.gtm_strategies set state = 'failed', error_code = 'refused' where state = 'refused' and result is not null;
