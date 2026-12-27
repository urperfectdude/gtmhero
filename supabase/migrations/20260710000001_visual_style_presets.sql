-- visual-style-presets: per-item visual style (null = brand default), the style each
-- wireframe/image attempt was generated with, and deterministic copy-budget warnings.
-- Ids are format-checked, not enumerated: the catalog lives in code
-- (supabase/functions/_shared/visualStyles.ts), so catalog changes never need a migration.

alter table public.calendar_items
  add column visual_style text
    constraint calendar_items_visual_style_format
    check (visual_style is null or visual_style ~ '^[a-z][a-z0-9_]{1,39}$');

comment on column public.calendar_items.visual_style is
  'single_graphic only: catalog style id. NULL = brand default (first of the brand''s effective '
  'styles). AI-assigned by generate-calendar (not an item_edit); user overrides are item_edits.';

alter table public.item_generations
  add column visual_style text
    constraint item_generations_visual_style_format
    check (visual_style is null or visual_style ~ '^[a-z][a-z0-9_]{1,39}$'),
  add column copy_warnings text[] not null default '{}';

comment on column public.item_generations.visual_style is
  'Style id the attempt was generated with (wireframe rows; image rows copy it from the wireframe). '
  'NULL on pre-feature rows: consumers fall back to the brand default.';
comment on column public.item_generations.copy_warnings is
  'kind=wireframe: copy-budget violations found by generate-wireframe at insert time. [] = within budget.';
