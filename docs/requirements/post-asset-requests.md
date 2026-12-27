# Post Asset Requests

Feature slug: `post-asset-requests`

## Problem / goal

In the founder's words: when the AI generates a post's ASCII wireframe, it should also return "a
short list (0-3) of additional images that would make the final graphic more authentic/better"
(e.g. "App screenshot: daily MCQ screen", "Photo of the trainer", "Client logo: Version 1"). The
user sees each as a small yellow "Needs: ..." chip in the item drawer's generation panel, can
upload a matching image, and that upload is passed to gpt-image as a reference image (alongside the
brand logo) when the graphic is rendered. Requests are optional; the user can dismiss them and still
generate.

Today `generate-image` already sends references through `/v1/images/edits` (`generateImage(apiKey,
prompt, size, references)`), but the only reference is the brand logo from `loadBrandKit`. Every
other visual (product UI, people, client logos) is invented by the model, which makes graphics look
generic. This feature lets the user supply real imagery per post, guided by what the wireframe
actually calls for.

## User stories

### 1. Wireframe generation proposes asset requests

As a user, when I generate (or regenerate) a single-graphic wireframe, I can see which real images
would improve this specific graphic.

Acceptance criteria:
- `generate-wireframe` returns 0 to 3 asset requests per wireframe attempt, alongside the existing
  `ascii` / `graphic_prompt` / `alt_text`. Each request has a short label (a few words, e.g.
  "App screenshot") and an optional one-line detail (e.g. "daily MCQ screen").
- Requests are tied to the wireframe content: each one corresponds to a visual zone in the
  wireframe that real imagery would make more authentic. Zero requests is a valid, common result
  (e.g. pure typographic posts). The model never requests the brand logo (it is already supplied
  from the brand kit).
- Request text follows the project copy rule: no em dashes (prompt instructs it; output is also
  sanitized server-side before storing).
- Requests are persisted with the wireframe attempt so they survive reload and are visible in
  history alongside that attempt.
- Wireframes created before this feature have no requests; the panel simply shows no chips (no
  backfill, no error).
- If the user already has uploads on this item when regenerating the wireframe, the wireframe
  prompt is told which reference images exist (by label) so it designs around them and does not
  re-request them.

### 2. Requests show as chips in the generation panel

As a user, I can see outstanding requests at a glance in the item drawer.

Acceptance criteria:
- In `GenerationPanel` (inside `ItemDrawer`), for `content_type = 'single_graphic'` items only,
  each request for the currently selected wireframe attempt renders as a small yellow chip, e.g.
  "Needs: App screenshot", with the detail available (tooltip or second line).
- Each unsatisfied chip has an Upload action and a Dismiss action.
- Chips appear in the wireframe-approval stage and remain visible after the graphic is generated
  (so the user can add an image and regenerate).
- No chips render for carousels, videos, or items without a wireframe.

### 3. Upload an image to satisfy a request

As a user, I can upload a real image for a request so it is used when the graphic is rendered.

Acceptance criteria:
- Accepted types: PNG, JPEG, WebP only (the formats gpt-image edits accepts). SVG, ICO, HEIC, GIF
  etc. are rejected client-side with a specific message before any network call, following the
  `validateLogoFile` UX pattern in `src/features/brand-assets/validation.ts`.
- Size cap: 5 MB per file (matches the brand-logo cap); larger files are rejected client-side with
  a clear message. The bucket enforces the same type/size limits server-side.
- A satisfied chip changes to a "done" state showing a small thumbnail and the request label.
- The user can Replace (new upload overwrites the request's image) or Remove (deletes the upload;
  chip returns to the unsatisfied "Needs: ..." state).
- Uploading, replacing or removing does not change `calendar_items.status` and does not trigger
  generation automatically.
- Uploads are stored in a private Supabase Storage bucket, path-scoped to the owning user, with
  storage RLS allowing only the owner to read/write/delete. Thumbnails display via signed URLs.

### 4. Dismiss a request

As a user, I can dismiss requests I do not want to fulfil and still generate.

Acceptance criteria:
- Dismissing hides the chip for that wireframe attempt; the dismissal persists across reload.
- A dismissed request with no upload is simply ignored at generation time.
- Dismissed requests can be restored (e.g. a "Show dismissed" link or undo) so a misclick is
  recoverable.
- "Generate graphic" is never blocked or warned by unsatisfied or dismissed requests.

### 5. Uploads are used as references when generating the graphic

As a user, my uploaded images actually appear in (or shape) the rendered graphic.

Acceptance criteria:
- `generate-image` passes the brand logo (if any) plus every upload attached to the item's selected
  wireframe requests as `references` to `generateImage`, for both first generation and
  regenerate-with-feedback.
- The image prompt names each reference by its label (e.g. "Reference image 2 is the App
  screenshot: daily MCQ screen; place it in the [VISUAL] zone") so the model knows what each image
  is and where it goes. The logo instructions stay as they are today.
- With no uploads, behavior is identical to today (logo-only references, or text-only if no logo).
- If an upload cannot be loaded at generation time (deleted object, read error), it is skipped and
  generation proceeds with the remaining references; it never fails the whole render.
- Ownership: `generate-image` only ever loads uploads belonging to the calling user's item
  (service-role reads must be ownership-checked, per the existing function pattern).
- BYOK unchanged: the call bills against the user's own key; missing key still maps to
  `422 no_openai_key` and the shared gate banner.

## Scope

In scope:
- Asset requests on single-graphic wireframes (`content_type = 'single_graphic'`).
- Per-request upload / replace / remove / dismiss, with thumbnails.
- Passing uploads to gpt-image as labelled reference images alongside the brand logo.

Out of scope (non-goals) for this iteration:
- Carousels (`generate-carousel`) and video. Carousels may reuse this later.
- Social publishing (v1 remains download-only).
- Any AI editing, cropping, background removal or upscaling of uploads.
- A shared, cross-post asset library (uploads are per item; reusing a "trainer photo" across posts
  means uploading again).
- Auto-fulfilling requests from the website crawl or brand kit (other than the logo already used).
- Blocking generation on unsatisfied requests.

## Data & AI impact

- **Requests storage:** asset requests must be persisted per wireframe attempt (new column(s) on
  `item_generations` or a new table; architect decides). Dismissal state must be persisted.
- **Uploads:** new per-item upload records (label/request linkage, storage path, mime type, size,
  owner) plus a new private Storage bucket (or a dedicated prefix in an existing private bucket;
  architect decides) with `allowed_mime_types` png/jpeg/webp and a 5 MB `file_size_limit`.
- **RLS:** any new table gets owner-scoped RLS (ownership via `calendar_items -> calendars.user_id`).
  Storage policies must restrict objects to the owner's path prefix. Deleting an item must not leave
  orphan rows readable by anyone; storage object cleanup on item delete should be handled
  (best-effort is acceptable).
- **Migrations:** new append-only migration; `src/lib/types.ts` kept in sync.
- **Edge Functions / prompts:**
  - `generate-wireframe`: prompt and JSON schema extended to return 0-3 requests; prompt receives
    labels of existing uploads on regeneration; no em dashes in output.
  - `generate-image`: loads item uploads, appends them to `references` after the logo, and adds a
    labelled reference section to both `composedPrompt` and the legacy `imagePrompt` fallback.
  - No new AI-calling function is required by these requirements. If the architect adds one, it must
    follow the BYOK pattern (`resolveOpenAIKey`, `aiErrorResponse`).
- **Learning loops:** uploads, replacements, removals and dismissals are **not** `item_edits` (they
  are not edits to AI-generated text fields) and are not recorded there. No effect on
  `context_versions`. Existing `item_edits` recording is unchanged.
- **Privacy:** uploaded images are sent to OpenAI under the user's own key at generation time, same
  as the logo today.

## Decisions (open questions resolved by the user, 2026-12-10)

1. **Uploads belong to the item, not the wireframe attempt.** They survive wireframe regeneration,
   stay attached as satisfied chips with their original label, keep being used as references, and
   are removable. The new wireframe prompt is told which uploads exist so it does not re-request them.
2. **User-initiated references are in scope for v1.** An "Add image" chip lets the user attach a
   reference image the AI did not request (with a short optional label), up to a small cap. Total
   references per graphic stay capped (logo + at most 3 AI-requested + a small user-added cap; the
   architect picks the exact cap, keeping the total within what gpt-image edits accepts).
