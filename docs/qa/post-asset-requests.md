# QA report: post-asset-requests

Date: 2026-12-10
Requirements: `docs/requirements/post-asset-requests.md` (the contract)
Plan: `plans/post-asset-requests.md` (Deviations section reviewed)

## Verdict: SHIP (after the fix-first round; see "Re-verification" at the end)

The original verdict below was FIX FIRST. D1-D3 were fixed and re-verified on 2026-12-10.

### Original verdict (first pass): FIX FIRST

The feature is functionally complete and every mechanical check passes. RLS, the bucket and the
cap trigger all hold up against a second user. One security defect blocks shipping (D1). A client
controls `item_reference_images.storage_path`, and the service-role code trusts it. In
`generate-image` that lets a user pull another user's `post-references` object into their own
render through a `../` path, which I reproduced locally. The same root cause lets
`generate-calendar` delete another user's objects (D2). Exploiting either one needs the victim's
user, item and object UUIDs, so the risk is low in practice. Still, it breaks the
"service-role reads must be ownership-checked" rule, and the fix is a one-line DB constraint.

## How this was verified

- Environment: the local stack, `supabase functions serve` and Vite were already running. I did
  not reset or push anything. Migration `20260709000001` is applied locally.
- No OpenAI call was made. The throwaway users had no key, so the AI paths were checked by code
  review, keyless 422 behaviour, and direct Deno runs of the shared helpers.
- Live data-layer test (`deno run`, supabase-js against the local API): two throwaway users A and
  B, each with a calendar, a single-graphic item and a wireframe row. Everything was deleted
  afterwards. I re-checked that `auth.users like 'qa-par-%'` = 0 and that `post-references`
  objects = 0. Existing users' data was not touched.
- I did not drive the UI in a browser, because that would have meant signing into the user's own
  Chrome session. The frontend criteria are verified by code review plus the data-layer tests of
  the exact calls the hooks make. They are marked "(code review)" below.

### Mechanical checks

| Check | Result |
|---|---|
| `npm run build` | PASS (exit 0; only the existing >500 kB chunk warning) |
| `npm run lint` | PASS (exit 0; 3 pre-existing `only-export-components` warnings, none in feature files) |
| `deno check --node-modules-dir=auto` `_shared/references.ts`, `generate-wireframe`, `generate-image`, `generate-calendar` (run from a scratch dir) | PASS, all exit 0. The TS2322 in `extract-website/brand.ts` mentioned in the plan's Deviations no longer reproduces. |
| Schema on local DB | `item_generations.asset_requests jsonb default '[]'`, `dismissed_asset_request_ids text[] default '{}'`. `item_reference_images` exists with policy `own item_reference_images` (ALL) and trigger `item_reference_images_caps`. Bucket `post-references`: `public=f`, `file_size_limit=5242880`, `allowed_mime_types={image/png,image/jpeg,image/webp}`. Storage policies: read, write and delete only (no update). |
| Em dashes in new UI copy or prompt text | PASS. `grep —` over `ReferenceImagesPanel.tsx`, `referenceImageValidation.ts`, `_shared/references.ts`, the migration, `generate-wireframe`, `generate-image` and the added lines in `queries.ts`/`GenerationPanel.tsx` returns nothing. |

### Live security and data-layer results (excerpt of 45 assertions; 44 PASS, 1 FAIL)

```
PASS | bucket rejects 6 MB PNG | The object exceeded the maximum allowed size
PASS | bucket rejects SVG | mime type image/svg+xml is not supported
PASS | bucket rejects GIF | mime type image/gif is not supported
PASS | B select item_reference_images sees 0 rows | rows=0
PASS | B insert with A's item_id (user_id=B) rejected | new row violates row-level security policy
PASS | B insert with A's item_id (user_id=A) rejected | new row violates row-level security policy
PASS | B update / delete of A's row affects 0 rows
PASS | B download / createSignedUrl of A's object fails | Object not found
PASS | B upload into A's prefix fails | new row violates row-level security policy
PASS | B remove of A's object has no effect
PASS | B cannot dismiss on A's wireframe (0 rows)
PASS | anon sees 0 rows
PASS | duplicate request_id rejected by unique index
PASS | 3rd user_added rejected by trigger | reference_image_cap: at most 2 added images per post
PASS | 6th row rejected by trigger | reference_image_cap: at most 5 reference images per post
PASS | multi-row single INSERT cannot exceed cap (statement rolled back, count stays 3)
PASS | A dismiss persists / A restore persists
PASS | no item_edits written by upload/dismiss/restore/remove | 0 -> 0
PASS | status/lifecycle unchanged | {"status":"wireframe_ready","lifecycle_stage":"draft"}
PASS | generate-image as B on A's item -> 404 {"error":"Item not found"}
PASS | generate-wireframe as B on A's item -> 404 {"error":"Item not found"}
PASS | generate-image as A without key -> 422 {"code":"no_openai_key"}
PASS | generate-wireframe as A without key -> 422 {"code":"no_openai_key"}
PASS | status not left at generating after keyless 422 | wireframe_ready
PASS | loadItemReferences loads A upload (filename sent as reference-1.png)
PASS | loadItemReferences(userB, itemA) returns nothing
PASS | missing object is skipped, others still load (warning logged)
PASS | loadItemReferences skips foreign-prefix path
FAIL | loadItemReferences does NOT load B's object via ../ traversal | LEAK: got 77 bytes (B object is 77)
PASS | item delete: rows cascade + object removed
```

A separate probe showed that storage-js refuses a `../` path that escapes the bucket ("Object path
escapes the intended bucket endpoint"). So the leak in D1 stays inside `post-references`. It does
not reach `post-media` or other buckets.

### Helper unit checks (Deno, `_shared/references.ts`)

All PASS:
- `normalizeAssetRequests` caps the list at `max`.
- It drops "Logo", "Our brand logo", "The company's logo" and "<Company> logo", and keeps "Client logo".
- It strips `[ ]` and a trailing `:` from zone.
- It replaces em and en dashes ("App screenshot — MCQ" becomes "App screenshot, MCQ").
- It dedupes case-insensitively, including against existing upload labels.
- It mints UUID ids, turns an empty detail into null, trims labels to 60 characters, and returns
  `[]` for `max=0` or non-array input.
- `referenceImagesPrompt` returns `''` with no refs. Numbering starts at 1 without a logo and at 2
  with one. The current wireframe's request zone wins over the stored zone, and the "where the
  layout calls for" fallback is used when there is no zone.

### Client validation (`validateReferenceImageFile`, run in Deno)

- Accepted: png, jpeg and webp; an empty MIME type with a .jpeg or .PNG extension; exactly 5 MB.
- Rejected, each with its specific message: SVG, HEIC (also with an empty type), GIF,
  ICO/PDF/no-extension (generic message), and 5 MB + 1 byte or 7 MB ("Files over 5 MB aren't
  supported. Try a smaller export.").
- A 0-byte PNG passes client validation (see D3).

## Acceptance criteria

### 1. Wireframe generation proposes asset requests

| Criterion | Result | Evidence |
|---|---|---|
| Returns 0-3 requests with label and optional detail alongside ascii/graphic_prompt/alt_text | NOT-VERIFIABLE (AI) / PASS by code review | The schema line and `asset_requests` rule are in the system prompt. `normalizeAssetRequests(..., maxRequests)` with `maxRequests = min(3, 5 - uploads)` runs on insert. The model was not called (BYOK, no key). |
| Tied to wireframe zones; zero is valid; never the brand logo | PASS (prompt + sanitizer) | The prompt requires a matching [BRACKETED] zone, says "Return [] ... common and fine", and forbids the brand logo. The sanitizer drops brand-logo labels (unit-tested). The model's actual adherence is NOT-VERIFIABLE locally. |
| No em dashes (prompt instructs; sanitized before storing) | PASS | `chatJSON` strips dashes deeply and `normalizeAssetRequests` runs `stripDashes` again (unit-tested). The new prompt text has no em dashes. Note: the prompt does not tell the model "no em dashes" in words, but output is sanitized either way. |
| Persisted with the wireframe attempt, survives reload, visible in history | PASS (data) | `item_generations.asset_requests` is set on insert, and a row round-trip as user A works. There is no wireframe-history UI in the app (pre-existing), so "visible in history" holds at data level only. |
| Pre-feature wireframes show no chips | PASS | Column default `'[]'`. The panel uses `wireframe?.asset_requests ?? []`. |
| Existing uploads are told to the wireframe prompt and not re-requested | PASS (code review + unit) | `uploadsBlock` is added after `FORMAT:`. Upload labels are passed as `existingLabels` to dedupe. |

### 2. Chips in the generation panel

| Criterion | Result | Evidence |
|---|---|---|
| single_graphic only; yellow "Needs: label" with detail in tooltip and second line | PASS (code review) | `ReferenceImagesPanel` uses amber classes, "Needs: {label}", a `Tooltip` and a 10px detail line. |
| Upload and Dismiss actions on unsatisfied chips | PASS (code review) | `FilePicker` (Upload) and the `X` "Dismiss request" button. |
| Visible during wireframe approval and after the graphic exists | PASS (code review) | Mounted in the Stage 1 block, which renders whenever `wireframes.length > 0`, independent of Stage 2. |
| No chips for carousel, video or items without a wireframe | PASS (code review) | Video and carousel return early before Stage 1. The panel is inside the `wireframes.length > 0` block. `generate-image` loads uploads only for `single_graphic`. |

### 3. Upload

| Criterion | Result | Evidence |
|---|---|---|
| PNG/JPEG/WebP only, specific client messages before any network call | PASS | Validation results above. `useUploadReferenceImage` validates before the count query and the upload. Replace validates inside `uploadReferenceObject` before the upload. |
| 5 MB cap client-side and enforced by the bucket | PASS | Client: 5 MB + 1 is rejected. Bucket: 6 MB rejected, SVG and GIF rejected (live). |
| Satisfied chip shows thumbnail and label | PASS (code review) | `SatisfiedChip` uses a signed URL from `post-references`. A live `createSignedUrl` by the owner works. |
| Replace and Remove; Remove brings the "Needs" chip back | PASS (code review + live data) | Replace uploads a new path, updates the row, then removes the old object. Remove deletes the object, then the row. The chip reappears because `satisfiedIds` no longer contains the request id. |
| No status change, no auto-generation | PASS | Live: status and lifecycle are unchanged after upload, dismiss, restore and remove. The hooks never invoke functions. |
| Private bucket, owner path-scoped RLS, signed URLs | PASS | Bucket `public=f`. All B-vs-A storage probes failed as expected. |

### 4. Dismiss

| Criterion | Result | Evidence |
|---|---|---|
| Dismiss hides the chip and persists across reload | PASS | `dismissed_asset_request_ids` update persisted (live). The panel filters dismissed ids out of `open`. |
| A dismissed request with no upload is ignored at generation | PASS (code review) | `generate-image` uses only uploads. Requests only supply zone names. |
| Restore available | PASS | "Show dismissed (n)" toggles the list, and Restore calls the update with `dismissed:false`. Live restore persisted. |
| Generate is never blocked or warned | PASS (code review) | The "Approve → Generate graphic" button has no dependency on requests. |

### 5. Uploads used as references

| Criterion | Result | Evidence |
|---|---|---|
| Logo plus all item uploads passed as `references`, first generation and regenerate | PASS (code review) | `references = [logo?, ...uploads]` and one code path serves both. The real OpenAI request is NOT-VERIFIABLE locally. |
| Prompt names each reference by label and zone; logo instructions unchanged | PASS | `refsBlock` goes into both `composedPrompt` and `imagePrompt`. `brandKitPrompt` is unchanged (unit-tested block text). |
| No uploads: identical to today | PASS (code review) | `referenceImagesPrompt` returns `''` when there are no refs, and the template emits `${refsBlock ? refsBlock + '\n' : ''}`, so no extra line. References are logo-only. Baseline: the uncommitted brand-kit version of these prompts. |
| Unloadable upload is skipped, never fails the render | PASS | Live: a missing object is skipped with a warning. A failing select returns `[]`. |
| Ownership: only the caller's item uploads are loaded | FAIL (D1) | The item ownership check, `user_id` filter and prefix check work for direct foreign paths (live PASS). A `../` path still bypasses the prefix check and loads another user's object (live FAIL). |
| BYOK unchanged; missing key gives 422 no_openai_key | PASS | Live 422 `{"code":"no_openai_key"}` for both functions. Status is not left at `generating`. |

### Other requirements (Data and AI impact)

| Item | Result | Evidence |
|---|---|---|
| Owner-scoped RLS through `calendar_items -> calendars.user_id` | PASS | Live B-vs-A results above. |
| Item delete leaves no orphans; storage cleanup best-effort | PASS | Live: rows cascade and the object is removed (`useDeleteItem` order). `generate-calendar` also cleans up (code review, but see D2). |
| Caps (5 total, 2 user-added) enforced client-side and by the DB | PASS | Trigger tested live, including the multi-row insert. Client pre-check and `friendlyCapError` mapping reviewed. |
| `item_edits` not written; `context_versions` untouched | PASS | Live 0 → 0. No hook calls `useUpdateItem`. |
| `types.ts` in sync | PASS | `AssetRequest`, `ItemReferenceImage` and the two `ItemGeneration` fields match the migration. |
| No new AI-calling function | PASS | None added. |

## Defects (by severity)

### D1 (High, security): path traversal in `loadItemReferences` lets a user render another user's reference image

`item_reference_images.storage_path` is written by the browser, and nothing in the DB constrains
it. RLS checks `user_id`/`item_id` but not the path. `loadItemReferences`
(`supabase/functions/_shared/references.ts`) protects the service-role download with:

```ts
if (!row.storage_path.startsWith(prefix) || ...) continue
...admin.storage.from('post-references').download(row.storage_path)
```

A path like `<A-uid>/<A-item>/../../<B-uid>/<B-item>/<uuid>.png` passes `startsWith`. fetch then
normalizes the dot segments, so the service role downloads B's object. B's image is sent to
OpenAI under A's key and rendered into A's graphic. This was reproduced locally: "LEAK: got 77
bytes (B object is 77)". storage-js blocks escaping the bucket, so only `post-references` is
exposed. Exploiting it needs B's user id, item id and object UUID.

Suggested fix (for the implementer): add a table CHECK constraint (new migration), e.g.
`check (storage_path like user_id::text || '/' || item_id::text || '/%' and storage_path !~ '(^|/)\.\.(/|$)' and position('/' in substr(storage_path, char_length(user_id::text || '/' || item_id::text || '/') + 1)) = 0)`.
A simpler alternative is a regex that pins the exact `<uuid>/<uuid>/<uuid>.(png|jpg|webp)` form.
Also reject `..` segments in `loadItemReferences` as a second guard.

### D2 (Medium, security): `generate-calendar` cleanup can delete another user's `post-references` objects

The best-effort cleanup in `supabase/functions/generate-calendar/index.ts` passes the
`storage_path` of every `item_reference_images` row for the calendar's items straight to
`admin.storage.from('post-references').remove(paths)`, using service role with no prefix check.
Because a user can insert a row with any `storage_path` (confirmed live: "A can insert row whose
storage_path is B's object path"), regenerating their own calendar deletes the object at that path
even if it belongs to someone else. This was verified by code review plus the live insert probe.
The function itself was not run, because the cleanup only runs after a real OpenAI call. Same root
cause and same fix as D1 (path CHECK constraint). Also filter `paths` by the
`${user.id}/${itemId}/` prefix before calling `remove`.

### D3 (Low): a 0-byte image produces a raw Postgres error

`validateReferenceImageFile` accepts a 0-byte PNG. The object uploads, then the row insert fails
the `byte_size > 0` CHECK. The object is cleaned up, but the user sees
`new row for relation "item_reference_images" violates check constraint ...` instead of a friendly
message. Replace has the same problem on update. Fix: reject `file.size === 0` in validation with
a specific message.

### D4 (Informational): AI request "immutability" is a convention, not enforced

The pre-existing `own item_generations` policy is `for all`, so a client can update
`asset_requests` (not only `dismissed_asset_request_ids`). That is harmless to other users. It is
listed only because the migration comment says the column is "never mutated after insert". Not a
blocker.

### Not verifiable locally

- Real model behaviour: request count and quality, the zone tie-in, no brand-logo requests, and
  whether the rendered PNG visibly uses the upload. That needs a real OpenAI key, and the
  instruction was not to bill a real user's key.
- Visual check of the chips, thumbnails and tooltips in a browser. The logic was reviewed and the
  data paths were exercised live, but the rendered UI was not.

## Re-verification: fix-first round (D1-D3), 2026-12-10

Scope: the "QA fix-first round (D1-D3)" subsection of `plans/post-asset-requests.md`. The services
were already running. No db reset, no remote push, no commits, no OpenAI calls. Throwaway users
`qa-par2-*` and their rows and objects were deleted afterwards. After cleanup: `auth.users like
'qa-par2-%'` = 0, `post-references` objects = 0, `item_reference_images` rows = 0, and the total
user count matched the baseline (3).

### Mechanical

| Check | Result |
|---|---|
| `npm run build` | PASS (exit 0; only the existing >500 kB chunk warning) |
| `npm run lint` | PASS (exit 0; the same 3 pre-existing `only-export-components` warnings) |
| `deno check --node-modules-dir=auto` (scratch dir): `_shared/references.ts`, `generate-calendar`, `generate-image`, `generate-wireframe` | PASS, all exit 0 |
| Migration `20260709000002` applied locally | PASS. `supabase migration list --local` shows it. Constraint `item_reference_images_storage_path_shape` exists: `CHECK (storage_path ~ ('^' \|\| user_id \|\| '/' \|\| item_id \|\| '/<uuid>\.(png\|jpg\|jpeg\|webp)$'))`. `20260709000001` was not replaced; a new file was added. |
| Edited functions boot under `functions serve` | PASS (`generate-calendar` and `generate-image` return 401 without auth) |

### D1: path traversal (FIXED)

Live, as user A through the anon key with A's JWT:

```
PASS | A conforming row inserts
PASS | A ../ traversal row rejected   | violates check constraint "item_reference_images_storage_path_shape"
PASS | A row pointing at B's object path rejected | (same constraint)
PASS | A extra path segment / uppercase uuid / trailing newline / .svg rejected
PASS | A .jpg and .webp conforming accepted (the client writes .jpg for image/jpeg)
PASS | A update storage_path to ../ rejected (constraint also covers UPDATE)
PASS | A replace-style update to a new conforming path works
PASS | changing user_id away from the path owner rejected
```

As superuser, in a rolled-back transaction with a fresh item, a `../` row is rejected by the same
constraint. This holds even for service-role/postgres writes. A `.jpeg` path is accepted.

Defense in depth: `loadItemReferences` now uses `isOwnReferencePath` (exact 3 segments, lowercase
UUIDs, allowlisted extension). Unit checks all PASS: the exact path is true; `../`, `./`, `%2e%2e`,
a leading slash, a backslash, a foreign path, the wrong item, an invalid userId and an uppercase
object name are all false. Live: `loadItemReferences` loads A's own upload (bytes match), and
`loadItemReferences(B, A's item)` returns nothing. The first round's leak reproduction can no
longer be set up, because the DB will not store the traversal row.

### D2: generate-calendar cleanup (FIXED)

The cleanup now selects `item_id, storage_path`, filtered by `user_id = user.id`, and passes only
paths that satisfy `isOwnReferencePath(user.id, item_id, path)` to the service-role `remove`. I ran
that exact filter over a mixed set (own path, `../` path, B's path). Only the own path survives.
The constraint also means such rows can no longer exist. B's object was still present at the end
of the run. The function's cleanup was not run end to end, because it runs only after a real
OpenAI call (BYOK). This was verified by code review plus the filter test.

### D3: 0-byte file (FIXED)

`validateReferenceImageFile` (run in Deno):
- A 0-byte PNG is rejected with "That file is empty. Choose a different image."
- A 0-byte file with an empty MIME type is also rejected.
- A 1-byte PNG and an exactly 5 MB file are accepted.
- A 5 MB + 1 file is rejected with the 5 MB message.
- A 0-byte SVG still gets the SVG message.

Upload (`queries.ts:325`) and replace (`queries.ts:357`) both call the validator before any network
call.

### Regression (RLS, storage, caps)

All PASS, live:
- B sees 0 of A's rows, and anon sees 0 rows.
- B's insert on A's item is rejected by RLS.
- B cannot download A's object ("Object not found").
- B cannot upload into A's prefix (RLS).
- The cap trigger still rejects a 3rd user_added image ("at most 2 added images per post") and a
  6th image ("at most 5 reference images per post").
- Deleting an item cascades its rows.

Totals: 43 live/unit assertions plus the superuser transaction probe, 0 FAIL.

### Remaining defects

- D4 (Informational, unchanged): AI request "immutability" is a convention only. Not a blocker.
- Still NOT-VERIFIABLE locally: real model behaviour and the visual UI check (same as the first
  round).

### Final verdict: SHIP
