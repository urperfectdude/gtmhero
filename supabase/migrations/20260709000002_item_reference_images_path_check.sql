-- post-asset-requests QA fix (D1/D2): item_reference_images.storage_path is written by the browser
-- and read/deleted by Edge Functions with the service role. Pin it to the exact shape the app writes,
-- <user_id>/<item_id>/<uuid>.<png|jpg|jpeg|webp>, using the row's own user_id and item_id, so a row
-- can never point outside its owner's item folder (no "../" traversal, no foreign paths).

-- The app only ever writes conforming paths, so any non-conforming row was hand-crafted. Drop such
-- rows (their objects, if any, are untouched) so the constraint can be added and validated.
delete from public.item_reference_images
where storage_path !~ (
  '^' || user_id::text || '/' || item_id::text
  || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|webp)$'
);

-- uuid::text is lowercase hex and hyphens only, so it is safe to splice into the regex.
alter table public.item_reference_images
  add constraint item_reference_images_storage_path_shape check (
    storage_path ~ (
      '^' || user_id::text || '/' || item_id::text
      || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|webp)$'
    )
  );
