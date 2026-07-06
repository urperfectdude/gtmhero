-- gtmhero initial schema: business context (versioned), calendars, items,
-- generations (wireframe/image attempts), and edit history for AI learning.

create table public.business_contexts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  current_version_id uuid,
  created_at timestamptz not null default now(),
  unique (user_id)
);

create table public.context_versions (
  id uuid primary key default gen_random_uuid(),
  context_id uuid not null references public.business_contexts (id) on delete cascade,
  version_no int not null,
  content jsonb not null,
  change_summary text not null default '',
  source text not null default 'user_edit' check (source in ('user_edit', 'ai_learning')),
  created_at timestamptz not null default now(),
  unique (context_id, version_no)
);

alter table public.business_contexts
  add constraint business_contexts_current_version_fkey
  foreign key (current_version_id) references public.context_versions (id);

create table public.calendars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  month date not null,
  goal text not null,
  frequency int not null check (frequency between 1 and 14),
  themes text[] not null default '{}',
  notes text,
  status text not null default 'draft' check (status in ('draft', 'generating', 'ready', 'failed')),
  context_version_id uuid references public.context_versions (id),
  created_at timestamptz not null default now(),
  unique (user_id, month)
);

create table public.calendar_items (
  id uuid primary key default gen_random_uuid(),
  calendar_id uuid not null references public.calendars (id) on delete cascade,
  -- Wall-clock posting time (no timezone): "9am" means 9am wherever the user is.
  scheduled_at timestamp not null,
  title text not null,
  caption text not null default '',
  hashtags text[] not null default '{}',
  content_type text not null default 'single_graphic'
    check (content_type in ('single_graphic', 'carousel', 'video')),
  theme text,
  status text not null default 'suggested'
    check (status in ('suggested', 'approved', 'wireframe_ready', 'generating', 'generated', 'downloaded', 'skipped')),
  position int not null default 0,
  created_at timestamptz not null default now()
);

create table public.item_generations (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.calendar_items (id) on delete cascade,
  kind text not null check (kind in ('wireframe', 'image')),
  attempt_no int not null default 1,
  slide_index int not null default 0,
  wireframe_text text,
  user_feedback text,
  storage_path text,
  is_selected boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.item_edits (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.calendar_items (id) on delete cascade,
  field text not null,
  old_value text,
  new_value text,
  created_at timestamptz not null default now()
);

create index calendar_items_calendar_idx on public.calendar_items (calendar_id, scheduled_at);
create index item_generations_item_idx on public.item_generations (item_id, kind, created_at desc);
create index item_edits_item_idx on public.item_edits (item_id, created_at desc);
create index context_versions_context_idx on public.context_versions (context_id, version_no desc);

-- Row Level Security: users only see their own rows. Child tables resolve
-- ownership through their parent.
alter table public.business_contexts enable row level security;
alter table public.context_versions enable row level security;
alter table public.calendars enable row level security;
alter table public.calendar_items enable row level security;
alter table public.item_generations enable row level security;
alter table public.item_edits enable row level security;

create policy "own business_contexts" on public.business_contexts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own context_versions" on public.context_versions
  for all using (
    exists (
      select 1 from public.business_contexts bc
      where bc.id = context_id and bc.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.business_contexts bc
      where bc.id = context_id and bc.user_id = auth.uid()
    )
  );

create policy "own calendars" on public.calendars
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own calendar_items" on public.calendar_items
  for all using (
    exists (
      select 1 from public.calendars c
      where c.id = calendar_id and c.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.calendars c
      where c.id = calendar_id and c.user_id = auth.uid()
    )
  );

create policy "own item_generations" on public.item_generations
  for all using (
    exists (
      select 1 from public.calendar_items ci
      join public.calendars c on c.id = ci.calendar_id
      where ci.id = item_id and c.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.calendar_items ci
      join public.calendars c on c.id = ci.calendar_id
      where ci.id = item_id and c.user_id = auth.uid()
    )
  );

create policy "own item_edits" on public.item_edits
  for all using (
    exists (
      select 1 from public.calendar_items ci
      join public.calendars c on c.id = ci.calendar_id
      where ci.id = item_id and c.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.calendar_items ci
      join public.calendars c on c.id = ci.calendar_id
      where ci.id = item_id and c.user_id = auth.uid()
    )
  );

-- Private bucket for generated post media; paths are <user_id>/<item_id>/...
insert into storage.buckets (id, name, public)
values ('post-media', 'post-media', false)
on conflict (id) do nothing;

create policy "own post-media read" on storage.objects
  for select using (
    bucket_id = 'post-media' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own post-media write" on storage.objects
  for insert with check (
    bucket_id = 'post-media' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own post-media delete" on storage.objects
  for delete using (
    bucket_id = 'post-media' and (storage.foldername(name))[1] = auth.uid()::text
  );
