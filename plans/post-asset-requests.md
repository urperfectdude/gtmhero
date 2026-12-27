# Plan: post-asset-requests

Requirements: `docs/requirements/post-asset-requests.md`. The Decisions section settles two things:
(1) uploads belong to the **item**, not the wireframe attempt, so they survive wireframe
regeneration, keep their label, keep being used as references, and the next wireframe prompt is
told about them so it does not ask for them again; (2) a user-initiated **"Add image"** chip is in
v1 with a small cap.

## Approach

AI-proposed requests live **on the wireframe attempt** as a new `asset_requests jsonb` column on
`item_generations`. Each element is `{id, label, detail, zone}` and the `id` is minted server-side.
Dismissals go in a sibling `dismissed_asset_request_ids text[]` column, so the AI output itself is
never changed after insert. Uploads live in a new **item-scoped table `item_reference_images`**
plus a new private bucket **`post-references`** with bucket-level `allowed_mime_types`
(png/jpeg/webp) and `file_size_limit` (5 MB). An upload links to the request it satisfied through
`request_id` (nullable, since user-added images have none) and keeps its own copy of
`label`/`detail`/`zone`. That copy lets it outlive the wireframe attempt that asked for it. The
browser does upload, replace, remove and dismiss directly under RLS, the same way
`brand_logos`/`csv_uploads` work. None of these actions involve OpenAI or service-role logic, so
no new Edge Function is needed. Only `generate-wireframe` changes: its prompt and schema gain
requests, and it gets told which uploads already exist. `generate-image` also changes: it loads
the item's uploads with an ownership check, appends them to `references` after the logo, and adds
a labelled reference block to both prompt builders. Shared logic goes in one new
`_shared/references.ts`.

Why requests are a column and not their own table: they are immutable AI output tied 1:1 to a
wireframe row. That matches how `graphic_prompt`/`alt_text` already live on that row. The existing
`own item_generations` RLS policy covers them, and history comes for free. Why uploads are a table
and not part of that jsonb: under decision 1 they must outlive the attempt, and they need their own
storage lifecycle.

**Caps (decision 2):** at most **3** AI requests per wireframe, at most **2** user-added uploads per
item, and at most **5** uploads per item in total. So one graphic gets at most **6 reference
images** (logo + 5), well under the 16 input images `/v1/images/edits` accepts. The total cap
matters because requested uploads build up over repeated wireframe regenerations. When an item
already has `n` uploads, the next wireframe may request at most `min(3, 5 - n)`. All three caps
are checked on the client for UX. A `before insert` trigger enforces them in the DB. Every limit
gets a clear message.

## Schema changes

New file `supabase/migrations/20260709000001_post_asset_requests.sql`. Never edit applied ones.

```sql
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
```

Notes:
- There is no storage `update` policy on purpose. Replace writes a **new** object path (the
  extension may change, e.g. png to jpg), updates the row, then deletes the old object. No upsert
  is needed.
- `user_id` is denormalized so the path prefix and the RLS check line up without an extra join.
  The policy still requires item ownership through `calendar_items -> calendars`, as the
  requirements ask.
- The `trigger function` has no `security definer`, so the cross-grant gotcha does not apply. It
  is an ordinary trigger function that is never called directly.

`src/lib/types.ts` additions:

```ts
export interface AssetRequest {
  id: string
  label: string
  detail: string | null
  zone: string | null // bracket-zone name in the wireframe, e.g. "VISUAL"
}

// ItemGeneration gains:
//   asset_requests: AssetRequest[]
//   dismissed_asset_request_ids: string[]

export interface ItemReferenceImage {
  id: string
  item_id: string
  user_id: string
  source: 'requested' | 'user_added'
  request_id: string | null
  generation_id: string | null
  label: string
  detail: string | null
  zone: string | null
  storage_path: string
  filename: string
  mime_type: 'image/png' | 'image/jpeg' | 'image/webp'
  byte_size: number
  created_at: string
  updated_at: string
}
```

## Edge Functions

### New shared module `supabase/functions/_shared/references.ts`

- Constants `MAX_AI_REQUESTS = 3`, `MAX_USER_ADDED = 2`, `MAX_ITEM_REFERENCES = 5`, and
  `REFERENCE_TYPES = ['image/png','image/jpeg','image/webp']`.
- `type AssetRequest` is identical to the frontend type.
- `normalizeAssetRequests(raw: unknown, existingLabels: string[], max: number): AssetRequest[]`:
  - Drops anything that isn't an object with a non-empty string `label`.
  - Trims label to 60 chars, detail to 140 (empty becomes null), and zone to 60 (strips surrounding
    `[ ]` and a trailing `:`).
  - Drops brand-logo requests: label matches `/^\s*(the\s+)?((brand|company|our)\s+)?logo\s*$/i`,
    or contains "logo" together with the company name. Third-party logos such as "Client logo"
    stay.
  - Drops case-insensitive duplicates, both among the new requests and against `existingLabels`.
  - Runs `stripDashes` on every string as belt-and-braces. `chatJSON` already strips deep, but this
    covers any future non-chatJSON caller.
  - Assigns `id: crypto.randomUUID()` to each request and truncates the list to `max`.
- `loadItemReferences(admin, userId, itemId): Promise<LoadedReference[]>`, where
  `LoadedReference = { image: ReferenceImage; label; detail; zone; requestId }`:
  - Selects from `item_reference_images` with `.eq('item_id', itemId).eq('user_id', userId)`,
    ordered by `created_at`, `.limit(MAX_ITEM_REFERENCES)`. The caller has already
    ownership-checked the item. The `user_id` filter adds a second check.
  - Skips any row whose `storage_path` does not start with `${userId}/${itemId}/` or whose
    `mime_type` is not in `REFERENCE_TYPES`.
  - Downloads each object from `post-references` inside its own try/catch. A missing object or
    read error causes `console.warn` and a **skip**, never a throw.
  - Sends `filename` to OpenAI as `reference-<n>.<ext>`. Users' original filenames are not sent.
- `referenceImagesPrompt(hasLogo: boolean, refs: LoadedReference[], currentRequests:
  AssetRequest[]): string` returns `''` when `refs.length === 0`. That keeps today's prompts
  byte-identical when there are no uploads. Otherwise it returns:

```
REFERENCE IMAGES (attached in this order):
- Image 1: the official brand logo (see LOGO below).          <- only when hasLogo
- Image 2: App screenshot (daily MCQ screen). Real image supplied by the brand. Place it in the [VISUAL] zone.
- Image 3: Photo of the trainer. Real image supplied by the brand. Place it where the layout calls for "Photo of the trainer", or wherever supporting imagery fits best.
Use every supplied reference image as real imagery: keep its content recognizable and faithful (you may scale it, crop it to fit its zone, or frame it, e.g. a screenshot inside a phone mockup). Do not redraw it, do not invent a substitute for it, and do not render its label as text.
```

  Zone resolution: if the upload's `request_id` matches a request on the **currently selected**
  wireframe, use that request's `zone`. Otherwise use the upload's stored `zone`, and if that is
  null too, use the "where the layout calls for '<label>'" phrasing. Numbering starts at 2 when
  there is a logo and at 1 when there isn't.

`brandKitPrompt` is **unchanged**, as the requirements ask. The reference block resolves
"the attached image" to Image 1.

### `supabase/functions/generate-wireframe/index.ts`

1. After the ownership check and `resolveOpenAIKey`, load
   `item_reference_images(label, detail)` for the item with `.eq('user_id', user.id)`. Set
   `maxRequests = Math.max(0, Math.min(MAX_AI_REQUESTS, MAX_ITEM_REFERENCES - uploads.length))`.
2. Extend the chatJSON result type to
   `{ slides: { ascii; graphic_prompt; alt_text; asset_requests?: unknown }[] }`.
3. System prompt changes. Update the JSON line to
   `{"slides": [{"ascii": "...", "graphic_prompt": "...", "alt_text": "...", "asset_requests": [{"label": "...", "detail": "...", "zone": "..."}]}]}`
   and append:

```
asset_requests: 0 to ${maxRequests} real images the brand could supply that would make THIS graphic more authentic than an AI-invented visual. Each must correspond to a [BRACKETED] visual zone in your wireframe that depicts something real and specific to this business: e.g. an app or product screenshot, a photo of a real person, team or location, a client or partner logo, a real product shot. 
- label: 2 to 5 words naming the image, e.g. "App screenshot", "Photo of the trainer", "Client logo".
- detail: optional, one short line saying which one, e.g. "daily MCQ screen". Use "" if not needed.
- zone: the bracket zone name it fills, e.g. "VISUAL".
Return [] when nothing real would help (pure typographic, quote or abstract posts); this is common and fine. Never request the brand's own logo: it is supplied automatically. Never request stock imagery, icons, illustrations or backgrounds.
```

   When `maxRequests === 0`, the line instead says
   `asset_requests: always return [] (the reference image limit for this post is reached).`
4. User prompt: when uploads exist, add the following after `FORMAT:` and before `previousBlock`:

```
REFERENCE IMAGES ALREADY PROVIDED BY THE USER (real images that will be given to the image model):
- App screenshot: daily MCQ screen
- Photo of the trainer
Design the layout around these: give each one its own [BRACKETED] zone that names it, e.g. [PHOTO: Photo of the trainer], and mention each by name in graphic_prompt. Do not request any of these again in asset_requests.
```

5. On insert, add `asset_requests: i === 0 ? normalizeAssetRequests(slide.asset_requests,
   uploads.map(u => u.label), maxRequests) : []` to each row. There is only one slide for
   single_graphic.
6. The `select('*')` response already carries the new columns. Nothing else changes: carousel and
   video guards, BYOK, `aiErrorResponse`, and status updates stay as they are.

### `supabase/functions/generate-image/index.ts`

1. Add `asset_requests` to the selected-wireframe `select(...)`.
2. After `loadBrandKit`, add:
   `const uploads = item.content_type === 'single_graphic' ? await loadItemReferences(admin, user.id, item.id) : []`.
   Then set `const references = [...(kit.logo ? [kit.logo] : []), ...uploads.map(u => u.image)]`.
   This applies to both first generation and the `slide_index`/`feedback` regenerate path, because
   both go through the same code.
3. Inside the per-wireframe map, build
   `refsBlock = referenceImagesPrompt(!!kit.logo, uploads, wf.asset_requests ?? [])`. Pass it to
   **both** `composedPrompt(...)` and the legacy `imagePrompt(...)` through a new `refsBlock: string`
   parameter, inserted on the line directly before `${brandKitPrompt(kit, context)}`. An empty
   string leaves today's prompt text unchanged apart from one blank line. To keep it byte-identical,
   emit `${refsBlock ? refsBlock + '\n' : ''}`.
4. Nothing else changes: ownership check, `resolveOpenAIKey`, status rollback, `aiErrorResponse`.
   `generateImage` already switches to `/v1/images/edits` and `input_fidelity: 'high'` when
   `references.length > 0`. The existing fallback that drops `input_fidelity` when it is
   unsupported still applies.

### `supabase/functions/generate-calendar/index.ts` (best-effort cleanup)

Before the existing `delete().eq('calendar_id', calendar.id)`, collect
`item_reference_images.storage_path` for the items being deleted. Join through
`calendar_items.calendar_id` using two queries: item ids, then paths with `.in('item_id', ids)`.
Call `admin.storage.from('post-references').remove(paths)` inside try/catch, ignoring errors. Rows
cascade automatically. This does not fix the existing post-media orphaning in that path, which is
out of scope.

No new Edge Function, so there are no new BYOK surfaces.

## Frontend changes

### `src/features/calendar/referenceImageValidation.ts` (new)

Follows the `validateLogoFile` pattern:
- `ACCEPTED_REFERENCE_MIME_TYPES = ['image/png','image/jpeg','image/webp']` and
  `MAX_REFERENCE_BYTES = 5 * 1024 * 1024`.
- `validateReferenceImageFile(file): {ok:true; mimeType} | {ok:false; message}`. It resolves the
  MIME type from `file.type`, falling back to the extension (png/jpg/jpeg/webp) when `type` is
  empty, so `contentType` can always be set on upload and the bucket check passes.
- Specific rejections before any network call:
  - SVG: "SVG isn't supported. Upload a PNG, JPEG or WebP instead."
  - HEIC/HEIF: "HEIC photos aren't supported. Export it as JPEG or PNG first."
  - GIF: "GIFs aren't supported. Upload a PNG, JPEG or WebP instead."
  - ICO and anything else: "That file type isn't supported. Upload a PNG, JPEG or WebP instead."
  - Over 5 MB: "Files over 5 MB aren't supported. Try a smaller export."
- The copy contains no em dashes.

### `src/features/calendar/queries.ts` (extend)

- `useReferenceImages(itemId)`: query key `['reference-images', itemId]`, selects `*` from
  `item_reference_images` for the item, ordered by `created_at`.
- `useUploadReferenceImage(item)`: mutation that takes
  `{ file, source, label, detail?, zone?, requestId?, generationId? }`. It:
  1. Validates the file.
  2. Re-counts fresh rows for the item and applies the cap messages ("This post already has 5
     reference images. Remove one to add another." / "You can add up to 2 extra images per post.").
     The DB trigger is the final guard.
  3. Uploads to `post-references` at `${userId}/${item.id}/${uuid}.${ext}` with `contentType`.
  4. Inserts the row. If the insert fails, it removes the just-uploaded object (best-effort) and
     rethrows. It maps a `reference_image_cap` DB error to the same friendly message.
- `useReplaceReferenceImage(item)`: takes `{ ref, file }`. It validates, uploads a new object path,
  updates `storage_path`/`filename`/`mime_type`/`byte_size`/`updated_at`, then removes the old
  object (best-effort).
- `useRemoveReferenceImage(item)`: removes the storage object, then deletes the row, in that order,
  like `useDeleteBrandLogo`.
- `useSetAssetRequestDismissed(item)`: takes `{ generation, requestId, dismissed }`. It computes the
  new `dismissed_asset_request_ids` from the generation row (add or remove the id, deduped) and
  runs `supabase.from('item_generations').update({ dismissed_asset_request_ids }).eq('id', generation.id)`.
  On success it invalidates `['generations', item.id]`.
- None of these call `useUpdateItem` or write `item_edits`, and none of them change
  `calendar_items.status` or `lifecycle_stage`. All of them invalidate `['reference-images',
  item.id]` only, plus `['generations', item.id]` for dismiss.
- `useDeleteItem`: before deleting the row, also select `item_reference_images.storage_path` for the
  item and `supabase.storage.from('post-references').remove(paths)`. Wrap this in try/catch so it
  stays best-effort and can never block item deletion. Rows cascade.

### `src/features/calendar/ReferenceImagesPanel.tsx` (new)

Props: `{ item: CalendarItem; wireframe: ItemGeneration | undefined; disabled: boolean }`.
- Data: `useReferenceImages(item.id)`, plus the wireframe's `asset_requests` and
  `dismissed_asset_request_ids` (default `[]`, so pre-feature rows render nothing).
- Derived lists:
  - `satisfied` = all uploads.
  - `open` = requests with no upload whose `request_id === r.id` and whose id is not dismissed.
  - `dismissed` = requests with no upload whose id is dismissed.
  - `atCap` = `uploads.length >= 5`.
  - `userAddedCount` = uploads where `source === 'user_added'`.
- Renders nothing when there are no uploads, no open or dismissed requests, and the wireframe is
  missing. The "Add image" chip is still shown whenever a wireframe exists.
- Layout: a small heading "Reference images (optional)", then a flex-wrap row of chips:
  - **Open request chip** (yellow): `rounded-full border border-amber-300 bg-amber-50
    text-amber-800 text-xs`. Text is "Needs: {label}". The detail is a second muted line when
    present, and is also in the `Tooltip`. Actions:
    - Upload (`Upload` icon button, hidden `<input type="file" accept="image/png,image/jpeg,image/webp">`)
      calls the upload mutation with `source: 'requested'`, `requestId`, `generationId:
      wireframe.id`, and `label`/`detail`/`zone` copied from the request.
    - Dismiss (`X` icon, aria-label "Dismiss request").
    - When `atCap`, Upload is disabled with tooltip "Limit of 5 reference images per post. Remove
      one to add another."
  - **Satisfied chip** (neutral or emerald: `border-emerald-200 bg-emerald-50`): a 32px rounded
    thumbnail from `signedUrl(ref.storage_path, 3600, 'post-references')` (same
    effect/cancel pattern as `ImageGallery`), the label (plus "Added" for user_added), and Replace
    and Remove actions. Remove brings back the yellow chip when the request still belongs to the
    current wireframe. Otherwise the chip simply disappears.
  - **"Add image" chip** (dashed border, `ImagePlus` icon): shown when `userAddedCount < 2 &&
    !atCap && wireframe`. Clicking it opens an inline compact `Input` for an optional label
    (placeholder "What is it? e.g. Product photo", max 60) with a "Choose file" button. An empty
    label defaults to "Reference image". It uploads with `source: 'user_added'`.
  - **"Show dismissed (n)"** text link when `dismissed.length > 0`. It toggles muted chips with a
    "Restore" action that calls `useSetAssetRequestDismissed({dismissed:false})`.
- Per-chip mutation errors and validation messages show inline under the row in `text-xs
  text-red-600`. Validation failures never hit the network.
- Footer hint (`text-[11px] text-zinc-400`): "Uploaded images are sent to OpenAI with your key
  when the graphic is generated. Adding or removing one doesn't regenerate automatically."
- Nothing here gates "Approve, Generate graphic".

### `src/features/calendar/GenerationPanel.tsx`

- Render `<ReferenceImagesPanel item={item} wireframe={wireframes.find(w => w.slide_index === 0)}
  disabled={busy} />` inside the Stage 1 block when `wireframes.length > 0`, between the
  graphic-prompt/alt-text fields and the feedback/regenerate controls. That makes it visible both
  before and after a graphic exists, since Stage 1 stays rendered.
- Carousel and video return early above, so no chips render for them (story 2). An item with no
  wireframe never reaches the block.
- The `imageMutation` / `wireframeMutation` logic is unchanged. After `wireframeMutation` succeeds,
  also invalidate `['reference-images', item.id]` (harmless, and keeps things consistent).

`ItemDrawer.tsx` needs no changes. It already mounts `GenerationPanel`.

## Step-by-step implementation order

1. **Migration + types.** Add `20260709000001_post_asset_requests.sql` and update
   `src/lib/types.ts`. Verify with `supabase db reset` (local). Then
   `\d public.item_reference_images` and
   `select id, file_size_limit, allowed_mime_types from storage.buckets where id='post-references'`.
   `npm run build` must still pass.
2. **`_shared/references.ts`** with normalize, load and prompt helpers. Verify with
   `deno check supabase/functions/_shared/references.ts`.
3. **generate-wireframe**: prompt, schema, existing-uploads block and persistence. Verify by
   generating a wireframe for a product-y post. Check that `asset_requests` is a 0-3 element array
   with uuid ids, contains no em dashes, and has no brand-logo request.
4. **generate-image**: load references and add `refsBlock`. Verify that with no uploads, the
   prompt is identical to before (temporarily log it, or compare against a known prompt) and
   references are logo-only.
5. **Frontend validation + query hooks** (`referenceImageValidation.ts`, `queries.ts` additions,
   `useDeleteItem` cleanup). Verify with `npm run build`.
6. **`ReferenceImagesPanel.tsx` + `GenerationPanel` wiring.** Verify the UI flows below.
7. **generate-calendar cleanup** of `post-references` objects on regenerate.
8. `npm run lint && npm run build`. Optional doc touch-up: a CLAUDE.md "Data flow" sentence that
   mentions `item_reference_images` / `post-references` (the implementer's call).

## Verification

Commands:
- `colima start && supabase start && supabase db reset`. The migration applies cleanly on top of
  all existing ones.
- `supabase functions serve --no-verify-jwt --env-file supabase/.env.local`, then `npm run dev`.
  Add a real OpenAI key in Settings.
- `deno check supabase/functions/generate-wireframe/index.ts supabase/functions/generate-image/index.ts supabase/functions/generate-calendar/index.ts`
- `npm run lint && npm run build`

Security checks (local SQL / second account):
- Create user B. As B, through supabase-js:
  - `select` from `item_reference_images` returns 0 rows of user A's.
  - `insert` a row with A's `item_id` (even with `user_id` = B) is rejected by RLS.
  - `createSignedUrl` / `download` on A's `post-references` path fails.
  - `upload` to `<A-uid>/...` fails.
- As A, upload a 6 MB PNG directly with `supabase.storage.from('post-references').upload(...)`,
  bypassing UI validation. It is rejected by the bucket. Upload an SVG with
  `contentType: 'image/svg+xml'`. It is rejected.
- Insert a 6th row (or a 3rd `user_added`) through SQL as A. The trigger raises
  `reference_image_cap`.
- Call `generate-image` as B with A's `item_id`. It returns 404 and no references are loaded.
- `select has_function_privilege('anon', 'public.enforce_item_reference_image_caps()', 'execute')`
  is irrelevant (trigger only). No RPC is exposed.

UI flows (single-graphic item in the drawer):
1. Generate a wireframe for something like "New daily MCQ feature in our app". One or more yellow
   "Needs: App screenshot" chips appear, with the detail on hover or a second line. Reload: they
   are still there.
2. Upload a `.heic`, a `.svg` and a 7 MB JPEG. Each shows its specific message and no request
   appears in the Network tab. Upload a valid PNG. The chip turns into the thumbnail state. Item
   status and lifecycle badge are unchanged, and no generation starts.
3. Approve and generate the graphic. In the function logs or network payload, `references` has the
   logo plus the upload. The prompt contains "Image 2: App screenshot ... Place it in the [...]
   zone". The rendered PNG visibly uses the screenshot.
4. Replace the upload with a JPEG. The thumbnail updates and the old object is gone from the
   bucket. Remove it. The yellow chip returns.
5. Dismiss a request. It disappears and stays gone after reload. "Show dismissed (1)" then
   "Restore" brings it back. Generating with an open or dismissed request is never blocked.
6. Regenerate the wireframe with feedback while one upload exists. The upload chip is still there,
   the new wireframe has a bracket zone naming it, and the new `asset_requests` does not repeat
   its label.
7. "Add image": add two user images (one with label, one blank, which becomes "Reference image").
   The "Add image" chip then hides. Fill uploads to 5 total. Upload actions disable with the cap
   tooltip.
8. Delete one upload's storage object by hand (Studio), then generate. The graphic still renders,
   and the log shows a skip warning.
9. Open a wireframe created before the migration. No chips, no errors. Carousel and video items
   show no chips.
10. Delete the item. Its `post-references` objects are removed and its `item_reference_images`
    rows are gone (cascade). Regenerate a month's calendar. That item's reference objects are
    removed best-effort.
11. Learning loop is untouched. After steps 2-7, `select * from item_edits where item_id = ...`
    shows no new rows from uploads or dismissals. A caption edit still writes an `item_edits` row.
12. BYOK: remove the key in Settings, then click Generate graphic with uploads present. The shared
    `<OpenAIKeyGateBanner/>` appears (422 `no_openai_key`).

## Deviations

- **Migration applied with `supabase migration up`, not `supabase db reset`** (step 1 / Verification),
  so the user's local data was preserved. The remote project was not pushed to.
- **Brand-logo filter regex widened.** The plan's `/^\s*(the\s+)?((brand|company|our)\s+)?logo\s*$/i`
  let "Our brand logo" through because it allows only one qualifier word. It is now
  `/^\s*(the\s+)?((brand|company|our|brand's|company's)\s+)*logo\s*$/i`. Third-party logos
  ("Client logo") still pass.
- **`normalizeAssetRequests` takes an optional 4th `companyName` argument.** The "contains 'logo'
  together with the company name" rule needs the name. `generate-wireframe` passes
  `context.content?.company_name`.
- **The uploads block example in the wireframe prompt uses the first real upload's label**
  (`[PHOTO: <label>]`) instead of the fixed "Photo of the trainer" text, so the example matches
  what is actually attached.
- **The reference-image cap constants are duplicated on the frontend** (`MAX_ITEM_REFERENCES`,
  `MAX_USER_ADDED_REFERENCES` in `src/features/calendar/queries.ts`). The frontend can't import
  from `supabase/functions/_shared/`. The DB trigger is the source of truth.
- **`loadItemReferences` returns `[]` with a warning if the `item_reference_images` select
  fails**, rather than throwing. This applies the plan's "never fail the render" rule to the query
  as well as to object downloads.
- **The thumbnail re-sign `useEffect` in `ReferenceImagesPanel` keys on `refs.data`**, the same
  pattern `ImageGallery` uses, rather than a derived string key.
- **No CLAUDE.md edit.** The optional "Data flow" touch-up was left for the user to decide on.
- `deno check` on `generate-image` (and anything else importing `_shared/brandKit.ts`) fails on an
  error that already existed before this change: TS2322 at `extract-website/brand.ts:397`
  (`new Blob([data])` with `Uint8Array<ArrayBufferLike>`). That file is part of the user's
  uncommitted work, so it was left alone. The new and changed files type-check, and the functions
  server boots and serves all three changed functions.

### QA fix-first round (D1-D3)

- **D1 (path traversal):** new migration `20260709000002_item_reference_images_path_check.sql`
  (the applied `20260709000001` was not edited) adds CHECK `item_reference_images_storage_path_shape`
  pinning `storage_path` to `^<user_id>/<item_id>/<uuid>\.(png|jpg|jpeg|webp)$` against the row's own
  columns. It first deletes any non-conforming rows (the app never writes them; there were 0 locally),
  leaving their storage objects alone. `loadItemReferences` now uses a new exported
  `isOwnReferencePath(userId, itemId, path)` (`_shared/references.ts`, exact 3-segment match, lowercase
  UUIDs) instead of `startsWith(prefix)`, as defense in depth.
- **D2:** `generate-calendar`'s cleanup now selects `item_id, storage_path` filtered by
  `user_id = user.id` and passes only paths that satisfy `isOwnReferencePath(user.id, item_id, path)`
  to the service-role `remove`. That is the only service-role deletion in the feature.
- **D3:** `validateReferenceImageFile` rejects `file.size === 0` with "That file is empty. Choose a
  different image." (applies to both upload and replace, which share the validator).
- **D4** left as is (informational).
