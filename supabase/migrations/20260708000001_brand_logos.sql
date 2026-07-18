-- Brand logo library: user-managed logo variants (extracted from their
-- website or directly uploaded), independent of business_contexts/
-- context_versions so a logo can exist before any context version does --
-- same reasoning csv_uploads already uses. Additive only.
-- ContextContent.logo_asset_id (src/lib/types.ts) is an unenforced jsonb
-- snapshot pointer into this table, not a DB foreign key (consistent with
-- every other ContextContent field never being relationally enforced).

create table public.brand_logos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  filename text not null,
  storage_path text not null,
  mime_type text not null,
  byte_size int not null,
  width int,   -- nullable: best-effort, decoded client-side at upload/keep time
  height int,
  source text not null check (source in ('extracted', 'user_upload')),
  variant_label text not null default '',
  is_active boolean not null default false,
  created_at timestamptz not null default now()
);

create index brand_logos_user_idx on public.brand_logos (user_id, created_at desc);

alter table public.brand_logos enable row level security;

create policy "own brand_logos" on public.brand_logos
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Private bucket for logo files; paths are <user_id>/<logo_id>/<filename>.
insert into storage.buckets (id, name, public)
values ('brand-logos', 'brand-logos', false)
on conflict (id) do nothing;

create policy "own brand-logos read" on storage.objects
  for select using (
    bucket_id = 'brand-logos' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own brand-logos write" on storage.objects
  for insert with check (
    bucket_id = 'brand-logos' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own brand-logos delete" on storage.objects
  for delete using (
    bucket_id = 'brand-logos' and (storage.foldername(name))[1] = auth.uid()::text
  );
