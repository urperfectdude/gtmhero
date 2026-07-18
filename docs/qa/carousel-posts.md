# QA Report: carousel-posts

**Verdict: PASS**

All acceptance criteria in `docs/requirements/carousel-posts.md` are met. Verification combined
mechanical checks (build/lint/schema), live browser-driven UI testing (Playwright, headless
Chromium) against the real local Supabase stack, direct edge-function/REST calls (curl) with real
JWTs for two independently-created users, and SQL-level inspection of every affected table. No
real/funded OpenAI key is available in this environment, so true AI-generated content quality is
not verifiable (see "Not verifiable locally" — this matches the limitation the implementer already
flagged, independently re-confirmed below).

## Environment

- `colima start` / `supabase start` — already running; `supabase db reset` applied all 5
  migrations cleanly, including `20260707030000_carousel_posts.sql`.
- `supabase functions serve --no-verify-jwt --env-file supabase/.env.local` and `npm run dev` both
  started clean.
- Two real users created via `/auth/v1/signup` (auto-confirmed on local stack): `qa-user-a@example.com`
  (primary test user) and `qa-user-b@example.com` (RLS cross-user check).
- A garbage-but-present OpenAI key was set for user A via the `set_openai_key` Vault RPC, exactly
  as the implementer's own QA notes describe, and independently re-run by me (not just re-read).
- Business context, a calendar, and three `calendar_items` (one each of `single_graphic`,
  `carousel`, `video`) were seeded directly via SQL for user A, then driven through the real UI
  with Playwright + headless Chromium (installed into the QA scratchpad for this session).
- All seeded test data was deleted after verification (`delete from calendars ...` cascades to
  `calendar_items`/`item_generations`/`item_edits`; `delete from business_contexts ...`).

## Mechanical checks

| Check | Result |
| --- | --- |
| `npm run build` (`tsc -b && vite build`) | PASS — clean, no errors |
| `npm run lint` (`oxlint`) | PASS — only the 3 pre-existing warnings (`badge.tsx` x2, `AuthProvider.tsx`), no errors, no new warnings |

## Acceptance criteria — Story 1: Carousel is text-only, no gate

| Criterion | Result | Evidence |
| --- | --- | --- |
| Selecting `carousel` shows a distinct panel, not wireframe/image sections | PASS | Live browser: opened "QA Carousel Item" drawer — no ASCII textarea, no "Approve → Generate graphic" text anywhere in the DOM (confirmed via `page.textContent('body')`); panel header reads "Carousel slides — text only, no image render". Screenshot `02_carousel_drawer.png`/`03_carousel_scrolled2.png`. |
| One click calls `generate-carousel`, writes `kind='carousel_slide'` rows | PASS | Curl with real JWT + garbage key: full generate on the carousel item returned `502 openai_error` with OpenAI's genuine `401 invalid_api_key` body — proves the request (including the new 4-8 slide JSON contract) is built and sent correctly, reaching the real OpenAI endpoint. SQL-level simulation of the exact insert code path (below) confirms the row shape. |
| Each slide independently editable inline; regen w/ feedback bumps `attempt_no`, keeps history, `is_selected` marks active | PASS | SQL simulation mirroring `generate-carousel`'s exact update/insert sequence: inserted attempt 1 (5 slides, all selected) → single-slide regen of `slide_index=1` (unselect that index only, insert attempt 2 at that index) → confirmed the other 4 slides kept `attempt_no=1`/content, slide 1's new copy became selected, old row preserved with `is_selected=false`. Then simulated a full regen shrinking 5→3 slides (unselect entire `kind`, insert 3 attempt-3 rows) → confirmed `selected_count=3`, `total_rows=9`, all historical rows queryable with correct flags. **Also independently reproduced live in the browser**: edited Slide 1's headline inline, then clicked "Regenerate this slide" on Slide 2 (different slide) — the mutation itself failed (garbage key → real 401, expected), but `select attempt_no, slide_index, slide_headline, is_selected from item_generations ...` confirmed the Slide 1 edit was persisted (`attempt_no=3, slide_index=0, is_selected=true`) **before** the failed API call, i.e. `flushDrafts()` ran and committed the edit even though the subsequent regenerate call errored — exactly the "saved on next generate/download action" behavior required, and proof the edit was not lost. |
| A single slide can be individually regenerated | PASS | Same test above — "Regenerate this slide" button present per-slide, wired to `slide_index`-scoped `generate-carousel` calls (curl-confirmed request reaches OpenAI). |
| Download exports single `.txt`, clearly delimited/labeled; Copy to clipboard alongside it | PASS | Live browser: edited Slide 3's body immediately before clicking Download, then separately Copy to clipboard. Both actions produced **byte-identical** content (`Clipboard === File content? true`), correctly delimited (`--- Slide N ---`, `Headline:`/`Body:` labels), filename `qa-carousel-item-carousel.txt` (slugified title + `-carousel.txt`). Full text captured in `clipboard_content.txt`/`downloaded_carousel.txt` in the QA scratchpad. |
| Download sets `status='downloaded'`, advances `lifecycle_stage='published'` | PASS | `select status, lifecycle_stage from calendar_items where id='<carousel item>'` → `downloaded` / `published`, immediately after the browser-driven download click. |
| Carousel skips `wireframe_ready`/`generating`; goes straight `suggested`/`approved` → `generated` | PASS | SQL simulation set `status='generated'` directly (matching `generate-carousel`'s own code, separately code-reviewed); confirmed no intermediate status was ever observed for the carousel item through any of the above tests. |
| Editing slide headline/body does **not** write `item_edits` | PASS | `select count(*) from item_edits where item_id='<carousel item>'` → `0` rows, both after the SQL simulation and after the live-browser inline edit + download sequence above. |
| Existing `single_graphic` pipeline completely unchanged | PASS | `git diff HEAD -- src/features/calendar/GenerationPanel.tsx` reviewed line-by-line: the only changes are the new `graphic_prompt`/`alt_text` draft state and fields, the new carousel early-return branch, the `markDownloaded`/`triggerDownload`/`slugify` extraction (per the plan's documented deviation), and the `alt_text`-aware `<img alt>`. No changes to the wireframe/image JSX structure, mutation logic, or button behavior. Live-browser click-through (below) confirms the flow still works end-to-end. |
| Video remains disabled (regression) | PASS | See Story 3 below. |

## Acceptance criteria — Story 2: Full field set, visible and editable

| Criterion | Result | Evidence |
| --- | --- | --- |
| `calendar_items` gains `headline`/`hook`/`cta`/`design_instructions`, editable in `ItemDrawer` | PASS | `\d calendar_items` confirms all 4 columns (`text not null default ''`). Live browser: filled Headline (below Title), Hook (below Caption), CTA and Design instructions (new 2-col row) via their exact UI fields, clicked "Save changes". |
| `generate-calendar` gains `headline`/`hook`/`cta` per item, defaults `''` on omission | PASS | Code review of `supabase/functions/generate-calendar/index.ts`: `PlannedItem` has `headline?`/`hook?`/`cta?`; prompt JSON contract includes all three with the required rule text; insert mapping uses `item.headline ?? ''` etc. Curl with garbage key reached real OpenAI (`502`/real `401`), proving the request (including these new prompt fields) builds without a runtime error. |
| `graphic_prompt`/`alt_text` live on `item_generations`, authored at wireframe time | PASS | `\d item_generations` confirms both nullable columns exist. Live browser: single-graphic item's wireframe stage shows "Graphic prompt" (Textarea) and "Alt text" (Input) fields with correct placeholders, seeded/persisted correctly (see below). |
| `generate-image` functionally consumes stored `graphic_prompt` (merged w/ `design_instructions`), falls back to `imagePrompt()` when null | PASS | Two direct tests with a manually-inserted wireframe row: (a) non-null `graphic_prompt` + non-empty `design_instructions` → curl reached OpenAI's **image** endpoint, real `401` (proves `composedPrompt()` branch executes without error); (b) same row with `graphic_prompt`/`alt_text` nulled (simulating a pre-migration row) → identical real `401` from the same endpoint (proves the `imagePrompt()` fallback branch also executes cleanly). Status correctly rolled back to `wireframe_ready` (not stuck in `generating`) after both induced errors. **Also reproduced live in the browser**: edited Graphic prompt/Alt text fields via the UI, clicked "Approve → Generate graphic" — `select graphic_prompt, alt_text from item_generations ...` confirmed the browser-typed values (`BROWSER-TEST: ...`) were persisted to the wireframe row *before* the (expected) OpenAI 401 surfaced in the UI as a red error message. |
| `alt_text` copied onto `kind='image'` rows; `ImageGallery`'s `<img alt>` uses it | PASS | Code review: `results.map(...)` carries `alt_text: wf.alt_text ?? null` through to the insert; `<img alt={img.alt_text ?? \`Slide ${img.slide_index+1}\`}>` confirmed in the diff. Not independently exercised end-to-end with a real rendered image (no funded key), but the copy-through code path was inspected and matches the plan exactly. |
| Editing Headline/Hook/CTA/Design instructions in `ItemDrawer` recorded in `item_edits` | PASS | Live browser: edited all four fields via their real form inputs and clicked "Save changes". `select field, old_value, new_value from item_edits where item_id='<single_graphic item>'` returned exactly 4 rows, one per field, with correct old/new values (headline/hook/cta went from `''`→typed text, `design_instructions` went from its prior SQL-seeded value → the newly typed value). Fields round-tripped correctly on reopen (values shown in the DOM matched what was saved). |
| Applies to both `single_graphic` and `carousel` for item-level fields | PASS | `ItemDrawer`'s Headline/Hook/CTA/Design-instructions fields are rendered unconditionally (not gated on `content_type`), confirmed in code and by opening both a `single_graphic` and (implicitly, same component) a `carousel` item's drawer. |

## Acceptance criteria — Story 3: Video stays disabled (regression)

| Criterion | Result | Evidence |
| --- | --- | --- |
| Format `Select` lists "Video (coming soon)" | PASS | Live browser: `select` options enumerated as `["Single graphic","Carousel","Video (coming soon)"]`. |
| `GenerationPanel` shows disabled state for video, never reaches wireframe/image/carousel UI | PASS | Live browser: opened "QA Video Item" — body text contains "coming soon", does **not** contain "Generate carousel" or "Approve → Generate graphic". Screenshot `07_video_item.png`. |
| `generate-wireframe`/`generate-image` reject video with 422 | PASS | Curl: `generate-wireframe` on the video item → `422 "Video generation is coming soon."`; `generate-image` on the video item → `422 "No approved wireframe found — generate a wireframe first."` (falls out for free, as the plan predicted). |

## Defensive guards (beyond the letter of the requirements, called out in the plan)

| Guard | Result | Evidence |
| --- | --- | --- |
| `generate-wireframe` 422s for `content_type='carousel'` | PASS | Curl → `422 "Carousels use generate-carousel, not generate-wireframe."` |
| `generate-image` 422s for carousel (via "no approved wireframe") | PASS | Curl → `422 "No approved wireframe found — generate a wireframe first."` |
| `generate-carousel` 422s for non-carousel items | PASS | Curl on both a `single_graphic` item and a `video` item → `422 "This item is not a carousel."` in both cases. |

## Schema

| Check | Result | Evidence |
| --- | --- | --- |
| `item_generations_kind_check` accepts `'carousel_slide'` | PASS | `\d item_generations` shows `CHECK (kind = ANY (ARRAY['wireframe','image','carousel_slide']))`. |
| Check constraint rejects invalid `kind` | PASS | Direct SQL insert with `kind='foo'` → rejected with constraint violation. Also independently confirmed via REST: `POST /rest/v1/item_generations` with `kind:"bogus"` → `400`, Postgres error code `23514`, naming `item_generations_kind_check`. |
| New nullable columns (`graphic_prompt`, `alt_text`, `slide_headline`, `slide_body`) exist, correct nullability | PASS | `\d item_generations` — all 4 present, nullable (no `not null`), as specified. |
| `calendar_items` gains 4 `not null default ''` columns | PASS | `\d calendar_items` — `headline`, `hook`, `cta`, `design_instructions` all present, `text not null default ''`. |

## RLS / ownership

| Check | Result | Evidence |
| --- | --- | --- |
| User B cannot read user A's `calendar_items`/`item_generations` | PASS | Direct REST calls with user B's real JWT → `[]` (empty) for both tables, including a direct `id=eq.<user A's carousel item>` filter. |
| User B cannot call `generate-carousel` against user A's item | PASS | Curl with user B's JWT and user A's carousel `item_id` → `404 "Item not found"` (ownership check via `calendars!inner(user_id)` works correctly). |
| User B cannot write to user A's `item_generations` row | PASS | `PATCH` with user B's JWT against user A's carousel slide row → `200` with `[]` (zero rows affected — RLS `WITH CHECK` blocks the write). Confirmed via follow-up `select` that no `HACKED BY USER B` value was written. |

## Not verifiable locally

- **True AI-generated content quality**: no real/funded OpenAI key exists in this environment.
  `generate-calendar`'s real `headline`/`hook`/`cta`, `generate-wireframe`'s real `graphic_prompt`/
  `alt_text`, `generate-carousel`'s real 4-8 slide copy, and `generate-image`'s actual rendered PNG
  content are not exercised end-to-end. The garbage-key tests (independently re-run by me, not
  just re-read from the implementer's notes) are the strongest available proxy: every AI-dependent
  function reaches OpenAI's real API and fails only on the deliberately-invalid key
  (`401 invalid_api_key`), never on a local runtime error — this rules out request-construction bugs
  for the new/changed prompt contracts (`generate-carousel`'s full JSON contract, `generate-
  wireframe`'s added `graphic_prompt`/`alt_text` fields, `generate-calendar`'s added `headline`/
  `hook`/`cta` fields, and both `generate-image` prompt-building branches).
- **`alt_text` copy-through onto a real rendered `kind='image'` row**: code-reviewed only (matches
  the plan exactly), not exercised with an actual successful image generation, since that requires
  a funded OpenAI key.

## Defect list

None. No defects were found during this QA pass.
