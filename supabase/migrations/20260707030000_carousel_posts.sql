-- carousel-posts: headline/hook/cta/design_instructions on calendar_items (story 2); graphic_prompt
-- /alt_text (wireframe-authored, copied onto image rows) and slide_headline/slide_body
-- (carousel-slide-authored) on item_generations, plus kind='carousel_slide' (story 1).

alter table public.calendar_items
  add column headline text not null default '',
  add column hook text not null default '',
  add column cta text not null default '',
  add column design_instructions text not null default '';

-- Postgres auto-names the inline check constraint on `kind` from the init migration as
-- item_generations_kind_check; verify with \d item_generations if this drop ever fails.
alter table public.item_generations
  drop constraint item_generations_kind_check,
  add constraint item_generations_kind_check check (kind in ('wireframe', 'image', 'carousel_slide')),
  add column graphic_prompt text,
  add column alt_text text,
  add column slide_headline text,
  add column slide_body text;

comment on column public.item_generations.graphic_prompt is
  'Populated on kind=wireframe rows only; authored by generate-wireframe, consumed by generate-image '
  '(falls back to its inline template when null, for rows created before this migration).';
comment on column public.item_generations.alt_text is
  'Populated on kind=wireframe rows, copied onto the corresponding kind=image row(s) at generation time.';
comment on column public.item_generations.slide_headline is 'Populated on kind=carousel_slide rows only.';
comment on column public.item_generations.slide_body is 'Populated on kind=carousel_slide rows only.';
