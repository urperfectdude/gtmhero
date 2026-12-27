-- post-asset-requests: AI-proposed reference-image requests per wireframe attempt (immutable jsonb
-- + separate dismissal array), and item-scoped user uploads used as gpt-image reference images.

alter table public.item_generations
  add column asset_requests jsonb not null default '[]'::jsonb,
  add column dismissed_asset_request_ids text[] not null default '{}';

comment on column public.item_generations.asset_requests is
  'kind=wireframe rows only: 0-3 [{id,label,detail,zone}] authored by generate-wireframe. Never '
  'mutated after insert; pre-feature rows default to []. Dismissal lives in dismissed_asset_request_ids.';
comment on column public.item_generations.dismissed_asset_request_ids is
  'Request ids (from asset_requests) the user dismissed. Not an item_edit.';

create table public.item_reference_images (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.calendar_items (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null check (source in ('requested', 'user_added')),
  request_id text,                        -- asset_requests[].id this satisfied; null for user_added
  generation_id uuid references public.item_generations (id) on delete set null, -- requesting wireframe row
  label text not null check (char_length(label) between 1 and 60),
  detail text check (detail is null or char_length(detail) <= 140),
  zone text check (zone is null or char_length(zone) <= 60),
  storage_path text not null,
  filename text not null,
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  byte_size int not null check (byte_size > 0 and byte_size <= 5242880),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((source = 'requested') = (request_id is not null))
);

create index item_reference_images_item_idx on public.item_reference_images (item_id, created_at);
create unique index item_reference_images_request_uniq
  on public.item_reference_images (item_id, request_id) where request_id is not null;

alter table public.item_reference_images enable row level security;

create policy "own item_reference_images" on public.item_reference_images
  for all using (
    auth.uid() = user_id and exists (
      select 1 from public.calendar_items ci
      join public.calendars c on c.id = ci.calendar_id
      where ci.id = item_id and c.user_id = auth.uid()
    )
  ) with check (
    auth.uid() = user_id and exists (
      select 1 from public.calendar_items ci
      join public.calendars c on c.id = ci.calendar_id
      where ci.id = item_id and c.user_id = auth.uid()
    )
  );

-- Caps: <= 5 uploads per item, <= 2 of them user_added. Keeps references (logo + 5) well under the
-- edits endpoint's input-image limit. Runs as the invoker; the owner can see all their own rows.
create or replace function public.enforce_item_reference_image_caps()
returns trigger language plpgsql as $$
declare
  total int;
  user_added int;
begin
  select count(*), count(*) filter (where source = 'user_added')
    into total, user_added
    from public.item_reference_images where item_id = new.item_id;
  if total >= 5 then
    raise exception 'reference_image_cap: at most 5 reference images per post' using errcode = 'check_violation';
  end if;
  if new.source = 'user_added' and user_added >= 2 then
    raise exception 'reference_image_cap: at most 2 added images per post' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger item_reference_images_caps
  before insert on public.item_reference_images
  for each row execute function public.enforce_item_reference_image_caps();

-- Private bucket; paths are <user_id>/<item_id>/<uuid>.<ext>. Type/size enforced server-side.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('post-references', 'post-references', false, 5242880,
        array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "own post-references read" on storage.objects
  for select using (
    bucket_id = 'post-references' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own post-references write" on storage.objects
  for insert with check (
    bucket_id = 'post-references' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own post-references delete" on storage.objects
  for delete using (
    bucket_id = 'post-references' and (storage.foldername(name))[1] = auth.uid()::text
  );
