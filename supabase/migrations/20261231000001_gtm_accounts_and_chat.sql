-- 1. A strategy belongs to the account that started it, so its owner finds it again on any device.
--    The private link still works for anyone who has it, and its token is still stored only as a hash.
-- 2. The plan chat: one short AI call per message, limited per strategy, with one step of undo.

alter table public.gtm_strategies add column user_id uuid references auth.users (id) on delete cascade;
create index gtm_strategies_user_id_idx on public.gtm_strategies (user_id, created_at desc);
alter table public.gtm_strategies add column chats_used int not null default 0;
alter table public.gtm_strategies add column chat_until timestamptz;  -- a message is being answered
alter table public.gtm_strategies add column undo_result jsonb;       -- the plan before the last chat change
-- 0 switches the chat off.
alter table public.gtm_settings add column chat_limit int not null default 20 check (chat_limit >= 0);

/* Counts a message before it is paid for. ok | off | chat_busy | bad_state | chat_limit */
create function public.gtm_chat_begin(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v public.gtm_strategies;
  v_settings public.gtm_settings;
begin
  select * into strict v_settings from public.gtm_settings;
  if not v_settings.enabled then return 'off'; end if;
  select * into v from public.gtm_strategies where id = p_id and expires_at > now() for update;
  if not found or v.result is null or v.state <> 'ready' then return 'bad_state'; end if;
  if v.chat_until > now() then return 'chat_busy'; end if;
  if v.chats_used >= v_settings.chat_limit then return 'chat_limit'; end if;
  update public.gtm_strategies set chats_used = chats_used + 1, chat_until = now() + interval '60 seconds' where id = p_id;
  return 'ok';
end $$;

/* Stores the answer. p_result is null when nothing changes. A message that failed is given back.
   False when the change could not be saved, because the plan is being rewritten. */
create function public.gtm_chat_end(p_id uuid, p_failed boolean, p_result jsonb, p_text text, p_usage jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_saved boolean := true;
begin
  update public.gtm_strategies set chat_until = null, chats_used = greatest(chats_used - p_failed::int, 0) where id = p_id;
  if p_result is not null then
    update public.gtm_strategies set undo_result = result, result = p_result, result_text = p_text where id = p_id and state = 'ready';
    v_saved := found;
  end if;
  if p_usage is not null then
    insert into public.gtm_daily (day) values (public.gtm_today()) on conflict do nothing;
    update public.gtm_daily set ai_calls = ai_calls + 1,
      input_tokens = input_tokens + coalesce((p_usage->>'input_tokens')::bigint, 0),
      output_tokens = output_tokens + coalesce((p_usage->>'output_tokens')::bigint, 0)
    where day = public.gtm_today();
  end if;
  return v_saved;
end $$;

/* A rewritten strategy has nothing to undo. */
create function public.gtm_forget_undo() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.undo_result := null;
  return new;
end $$;
create trigger gtm_forget_undo before update of state on public.gtm_strategies
  for each row when (old.state = 'writing' and new.state = 'ready') execute function public.gtm_forget_undo();

revoke execute on function public.gtm_chat_begin(uuid), public.gtm_chat_end(uuid, boolean, jsonb, text, jsonb), public.gtm_forget_undo()
  from public, anon, authenticated;
grant execute on function public.gtm_chat_begin(uuid), public.gtm_chat_end(uuid, boolean, jsonb, text, jsonb) to service_role;
