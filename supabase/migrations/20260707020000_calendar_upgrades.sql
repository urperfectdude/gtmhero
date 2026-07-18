-- calendar-upgrades: priority + lifecycle_stage on calendar_items (orthogonal to the existing
-- pipeline `status`, which is untouched — see docs/requirements/calendar-upgrades.md "Status model
-- reconciliation"), and a jsonb bundle of optional monthly planning inputs on calendars.

alter table public.calendar_items
  add column priority text not null default 'medium'
    check (priority in ('low', 'medium', 'high')),
  add column lifecycle_stage text not null default 'draft'
    check (lifecycle_stage in ('idea', 'draft', 'generated', 'reviewed', 'approved', 'published', 'archived'));

-- Backfill existing rows' lifecycle_stage from their current pipeline status. The column default
-- above already set every existing row to 'draft', which is already correct for
-- suggested/approved/skipped (skipped keeps its own `status`, unaffected — see requirements story
-- 6) — only the four statuses below need correcting.
update public.calendar_items
set lifecycle_stage = case status
  when 'wireframe_ready' then 'generated'
  when 'generating' then 'generated'
  when 'generated' then 'generated'
  when 'downloaded' then 'published'
  else lifecycle_stage
end
where status in ('wireframe_ready', 'generating', 'generated', 'downloaded');

alter table public.calendars
  add column planning_inputs jsonb not null default '{}'::jsonb;

comment on column public.calendars.planning_inputs is
  'One-off monthly planning context (product_launches, festivals, offers, events, announcements, '
  'topics_to_avoid) — calendar-level, not a Company Context field, does not feed context_versions.';
