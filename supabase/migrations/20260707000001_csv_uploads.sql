-- CSV import: raw file storage + a summary/analysis-cache row per upload.
-- Additive only; folds into Company Context through the existing
-- context_versions/update-context path once the user approves a draft.

create table public.csv_uploads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  filename text not null,
  storage_path text not null,
  row_count int not null default 0,
  skipped_row_count int not null default 0,
  -- Cache of the last AI-produced draft for this file. Nullable until
  -- analyzed; overwritten on re-analysis (idempotent derivation, not a
  -- learning artifact -- no history needed here, unlike context_versions).
  analysis jsonb,
  -- Set once the user approves a draft derived from this file, so "was this
  -- ever approved" is a simple null check and deleting the upload later never
  -- touches context_versions (no cascade).
  applied_version_id uuid references public.context_versions (id) on delete set null,
  uploaded_at timestamptz not null default now()
);

create index csv_uploads_user_idx on public.csv_uploads (user_id, uploaded_at desc);

alter table public.csv_uploads enable row level security;

create policy "own csv_uploads" on public.csv_uploads
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Private bucket for raw uploaded CSV files; paths are <user_id>/<upload_id>/<filename>.
insert into storage.buckets (id, name, public)
values ('csv-uploads', 'csv-uploads', false)
on conflict (id) do nothing;

create policy "own csv-uploads read" on storage.objects
  for select using (
    bucket_id = 'csv-uploads' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own csv-uploads write" on storage.objects
  for insert with check (
    bucket_id = 'csv-uploads' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own csv-uploads delete" on storage.objects
  for delete using (
    bucket_id = 'csv-uploads' and (storage.foldername(name))[1] = auth.uid()::text
  );
