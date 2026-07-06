-- Per-user OpenAI API key storage for BYOK. The plaintext key lives only in
-- Supabase Vault (pre-installed on both local and hosted Supabase Postgres —
-- confirmed via `select * from pg_available_extensions where name =
-- 'supabase_vault'` showing installed_version 0.3.1 on Supabase CLI 2.75.0 /
-- Postgres 17.6; no `create extension` needed). This table only ever stores a
-- Vault secret id + small metadata; the raw key is never selectable through
-- PostgREST by anon/authenticated — vault.secrets/vault.decrypted_secrets
-- grant SELECT only to postgres/service_role, and the RPCs below additionally
-- revoke EXECUTE from anon/authenticated as defense in depth (Postgres's
-- default ACLs on schema public auto-grant EXECUTE on new functions to
-- anon/authenticated, not just PUBLIC — a bare "revoke ... from public" does
-- NOT remove that; confirmed by testing, hence the explicit revoke below).

create table public.openai_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  vault_secret_id uuid not null,
  last_four text not null,
  validated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.openai_keys enable row level security;

-- Select-only: client-visible metadata (has-a-key / last 4 chars /
-- validated_at). No insert/update/delete policy for authenticated/anon at
-- all -- every write goes through the security-definer RPCs below, called
-- only by the service-role save-openai-key Edge Function.
create policy "own openai_keys select" on public.openai_keys
  for select using (auth.uid() = user_id);

create or replace function public.get_decrypted_openai_key(p_user_id uuid)
returns text
language sql
security definer
set search_path = public, vault
as $$
  select vault.decrypted_secrets.decrypted_secret
  from public.openai_keys
  join vault.decrypted_secrets on vault.decrypted_secrets.id = public.openai_keys.vault_secret_id
  where public.openai_keys.user_id = p_user_id;
$$;

revoke execute on function public.get_decrypted_openai_key(uuid) from public, anon, authenticated;
grant execute on function public.get_decrypted_openai_key(uuid) to service_role;

create or replace function public.set_openai_key(p_user_id uuid, p_api_key text, p_last_four text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_existing_secret_id uuid;
begin
  select vault_secret_id into v_existing_secret_id
  from public.openai_keys where user_id = p_user_id;

  if v_existing_secret_id is not null then
    perform vault.update_secret(v_existing_secret_id, p_api_key);
    update public.openai_keys
      set last_four = p_last_four, validated_at = now(), updated_at = now()
      where user_id = p_user_id;
  else
    insert into public.openai_keys (user_id, vault_secret_id, last_four, validated_at)
    values (
      p_user_id,
      vault.create_secret(p_api_key, 'openai_key_' || p_user_id::text,
                           'OpenAI API key for gtmhero user ' || p_user_id::text),
      p_last_four,
      now()
    );
  end if;
end;
$$;

revoke execute on function public.set_openai_key(uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_openai_key(uuid, text, text) to service_role;

-- Deletes the caller's key entirely (row + underlying Vault secret). Never
-- touches calendars/items/generations/context -- only future AI calls.
create or replace function public.remove_openai_key(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_secret_id uuid;
begin
  select vault_secret_id into v_secret_id
  from public.openai_keys where user_id = p_user_id;

  delete from public.openai_keys where user_id = p_user_id;

  if v_secret_id is not null then
    delete from vault.secrets where id = v_secret_id;
  end if;
end;
$$;

revoke execute on function public.remove_openai_key(uuid) from public, anon, authenticated;
grant execute on function public.remove_openai_key(uuid) to service_role;
