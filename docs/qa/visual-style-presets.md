# QA report: visual-style-presets

- Requirements: `docs/requirements/visual-style-presets.md` (including Decisions 1 and 2)
- Plan: `plans/visual-style-presets.md` (including Deviations)
- Date: 2026-12-11
- **Verdict: SHIP.** No blocking or medium defects. Six low or informational items are listed below.

## How this was verified

- **Mechanical checks.**
  - `npm run build` exited 0. The only warning is the existing chunk-size warning.
  - `npm run lint` exited 0. oxlint reports only 3 existing `only-export-components` warnings, and `check-shared-sync: VISUAL_STYLE_OPTIONS in sync` passes.
  - `deno check --node-modules-dir=auto`, run from the scratchpad on `generate-calendar`, `generate-wireframe`, `generate-image`, `update-context`, `generate-carousel`, `extract-website`, `analyze-csv-import` and `save-openai-key`, passes for all 8.
- **Sync script negative test.** I copied the files to the scratchpad and changed `Swiss grid` to `Swiss Grid` in the server copy. The script printed the diff and exited 1.
- **DB checks.** These ran on the local stack inside a transaction that was rolled back. They covered the format constraints and cross-user RLS with two temporary `auth.users` rows.
- **Pure-helper tests.** I ran a Deno script that imports `_shared/context.ts`, `visualStyles.ts`, `designRules.ts` and `brandKit.ts`. I also extracted `mergeDistilledStyles`, `normalizeStyles` and `limitStyleRuns` from the function files. Result: 60 assertions, all pass. Old-shape `contextToPrompt` output was compared byte for byte with `git show HEAD:` of `context.ts`.
- **Keyless end to end through the running `supabase functions serve`.** I used one throwaway user with no OpenAI key.
- **Stubbed-OpenAI end to end.**
  - The harness imports the real handlers of `update-context`, `generate-calendar`, `generate-wireframe` and `generate-image`, and talks to the local stack as the throwaway user.
  - That user had a fake Vault key, `sk-qa-fake...`. Only `api.openai.com` was intercepted, so no real OpenAI call was made and no real user's key was used.
- **Cleanup.** I removed the throwaway user's 2 `post-media` objects, its Vault key and the user itself. Afterwards it had 0 auth users, calendars, contexts, keys, storage objects and Vault secrets, and the database had 0 orphan items.
- **Not done.** No browser click-through: I was told not to drive the user's Chrome session, so the frontend criteria are checked by code review only. No `db reset`, no push, no commit.

## Acceptance criteria

### Catalog

| Criterion | Result | Evidence |
|---|---|---|
| 7 styles, each with id, name, description and a text-only spec | PASS | `VISUAL_STYLES.length === 7`. Each style has `SPECS` entries for bestFor, logoPlacement, layout, artDirection, assetGuidance and exampleAscii. No images are bundled or sent. |
| Catalog kept in sync between client and server | PASS | The sentinel blocks in `src/lib/visualStyles.ts` and `supabase/functions/_shared/visualStyles.ts` are byte-identical. `scripts/check-shared-sync.sh` runs inside `npm run lint`, and the negative test failed with exit 1 as intended. |
| No em or en dashes in names, descriptions, specs, rules or prompts | PASS | A regex over the serialized `VISUAL_STYLES`, all 7 `DESIGN_RULES_WIREFRAME(style)`, `DESIGN_RULES_IMAGE`, `brandKitPrompt` output and checker warnings found none. A grep of the new and changed feature files finds dashes only in old comments, and `git diff` adds no dash lines. The new UI copy ("Visual style", "More styles", "(default)", "Wireframe uses X. Regenerate to apply Y.", "On-image copy is over budget", "Tighten copy", the drawer hints and the BrandStylesField helper text) has no dashes. |

### Story 1: brand-level selection

| Criterion | Result | Evidence |
|---|---|---|
| ContextPage shows all 7 styles as a multi-select with name and description | PASS (code review) | `BrandStylesField` renders a 2-column grid of toggle cards with `aria-pressed`, inside `<FieldGroup label="Visual styles">`. |
| Saving creates a new version through `update-context` with an AI `change_summary` | PASS | With the stubbed model, saving `[swiss_grid, duotone_photo, collage_editorial, BAD]` created a new `user_edit` version. The summary prompt's NEW block contained `Brand visual styles for graphics: Duotone photography [duotone_photo], Swiss grid [swiss_grid], Collage editorial [collage_editorial]`, and PREVIOUS did not. |
| Unchanged content creates no version | PASS | Live, keyless: saving the same content with `visual_styles: []` returned `{"unchanged":true}`, and so did saving it with `["BAD",5]`. Only 1 version remained. |
| Optional `ContextContent.visual_styles` is identical in both type files; old versions stay valid | PASS | Diffing the two `interface ContextContent` blocks shows them identical. The field is optional. `EMPTY_CONTEXT` is untouched. |
| Empty selection means `["Modern SaaS hero"]`, and the UI says so | PASS | `effectiveBrandStyleIds(null)` returns `["modern_saas_hero"]`. The helper text reads "No styles selected. Posts will use Modern SaaS hero." |
| `contextToPrompt` is byte-identical for old-shape contexts | PASS | The old-shape object, plus `visual_styles: []` and `["future_style"]`, all produce output identical to HEAD's `contextToPrompt`. `null` is identical too. |
| Unknown ids are ignored, never an error | PASS | `effectiveBrandStyleIds` skips unknown ids and non-strings and tolerates a non-array. `sanitizeStyleIds` keeps well-formed unknown ids for round trips. |

### Story 2: AI assignment on month generation

| Criterion | Result | Evidence |
|---|---|---|
| Every `single_graphic` item gets exactly one style from the brand set | PASS | The stub returned 10 items, including a non-brand `surrealist` and a `null`. Every single_graphic row ended up with an id from {swiss_grid, duotone_photo, collage_editorial}. The system prompt listed only the brand styles. |
| Varied sensibly; no long runs | PASS | The prompt carries the content-to-style guidance. The server run-length pass turned 5 consecutive `swiss_grid` into `swiss, swiss, swiss, collage, swiss`, so the longest run is 3. With only one brand style, nothing is changed. |
| Out-of-set or missing style becomes the brand default | PASS | Both `surrealist` and `null` became `duotone_photo`, the first brand style in catalog order. |
| Carousel and video get no style | PASS | Their `visual_style` is null even though the model sent ids. |
| AI assignments are not `item_edits` | PASS | `item_edits` had 0 rows after generation. |
| Headline and CTA stay within budget | PASS | "This headline is definitely far too long for the on image budget" was trimmed to "This headline is definitely far too long", and the CTA to "Click here to book your". `console.warn` was logged. See defect 1 for trim quality. |

### Story 3: per-post override

| Criterion | Result | Evidence |
|---|---|---|
| A chip row in GenerationPanel for single_graphic items; one click changes the style | PASS (code review) | `ItemStylePicker` sits at the top of Stage 1. GenerationPanel already skips carousel and video. |
| Brand styles first, the rest under "More styles" (Decision 1) | PASS (code review) | `brandIds.map(chip)` comes first, then the `others` list behind the "More styles" toggle. That row is forced open when the effective style is not a brand style. |
| Items with no stored style show and use the brand default, labeled "(default)" | PASS | UI by code review. Server side, `resolveItemStyle(null, …)` returns the brand default, and a stored unknown id also falls back to it. |
| Changing the style does not change `status` or start a generation | PASS | The click calls only `useUpdateItem.mutate({visual_style})`, and clicking the current chip does nothing. In the harness, the PATCH changed only `visual_style`. (One harness assertion expected `suggested`; the status was `wireframe_ready` from the earlier wireframe step, not from the override.) |
| The next wireframe uses the new style; a feedback regenerate keeps the item's current style | PASS | After changing swiss to surrealist, the feedback regenerate prompt said `VISUAL STYLE: Surrealist composition` plus "The previous wireframe used the Swiss grid style. Redo it in the Surrealist composition style…". The new row's `visual_style` was `surrealist`. |
| Mismatch hint | PASS (code review) | It shows when the selected slide-0 wireframe's style differs from the effective style. A null wireframe style counts as the brand default, so pre-feature data gets no false hint. The text is "Wireframe uses {A}. Regenerate to apply {B}." |
| The override is an `item_edit`, and the digest shows readable names | PASS | `useUpdateItem` records every changed field except `status` and `lifecycle_stage`, with null recorded as `''`. ItemDrawer's Draft leaves `visual_style` out, so there are no spurious edits. The digest line read `changed post visual style: "Swiss grid [swiss_grid]" -> "Surrealist composition [surrealist]"`, and `''` renders as `"brand default"`. |

### Story 4: style-driven wireframe

| Criterion | Result | Evidence |
|---|---|---|
| Uses the item's style spec; the hardcoded header and footer template is gone | PASS | The system prompt contains `VISUAL STYLE: Swiss grid` and the Swiss art direction. It no longer contains `@handle` or `brand footer bar`. The per-style `exampleAscii` replaces the fixed template. |
| Style saved on each attempt | PASS | `item_generations.visual_style` was `swiss_grid`, then `surrealist`. |
| `graphic_prompt` spec includes style, focal visual, typography and color, and still names reference images | PASS (code review) | The prompt text requires all of these. The uploads block and the reference-image naming from post-asset-requests are kept. |
| `asset_requests` still works and is style-aware | PASS (code review) | The same `normalizeAssetRequests` is used, plus `Style guidance for requests: ${style.assetGuidance}`. |
| No em dashes in output | PASS | `chatJSON` applies `stripDashesDeep`, which does not touch `-` borders. |

### Story 5: design-quality rules

| Criterion | Result | Evidence |
|---|---|---|
| Copy budget, no bullets, a single logo, one focal visual, whitespace, at most 2 highlight words, in both the wireframe and image prompts | PASS | `DESIGN_RULES_WIREFRAME(style)` is in the wireframe system prompt. `DESIGN_RULES_IMAGE` replaces the old "Flat modern design…" line in both image paths. |
| Copy budget checked on output; over-budget copy never passes silently | PASS | The user's bad example (header, footer, 3-item checklist) produced `Headline is 9 words (max 8).` and `Wireframe has 47 words of on-image text (max 30 for Modern SaaS hero).`. All 7 example skeletons, with matching copy, produce `[]`. A missing `copy` is flagged, as are highlights in a style that doesn't use them and 3 highlight words. An unclosed bracket hides continuation lines. In the live harness, `copy_warnings` was stored as `["Headline is 11 words (max 8).","Highlighting is not used in this style."]`. The panel shows an amber box and a **Tighten copy** button that regenerates with the warnings as feedback (code review). |
| generate-calendar keeps headline and CTA within budget | PASS | See story 2. |

### Story 6: image rendering

| Criterion | Result | Evidence |
|---|---|---|
| Uses the style on the selected wireframe, not the item; pre-feature attempts use the brand default | PASS | The wireframe was surrealist and the item was changed to brutalist afterwards. The image prompt had `VISUAL STYLE: Surrealist composition` and no Brutalist text, and the image row's `visual_style` was `surrealist`. A legacy wireframe with null style and null `graphic_prompt` rendered as Duotone photography, the brand default. |
| Style spec and design rules in both `composedPrompt` and the legacy `imagePrompt` | PASS | Both paths were exercised. Both contain the `VISUAL STYLE`/`ART DIRECTION` block and `DESIGN QUALITY (mandatory):`. The legacy path also adds "Follow the wireframe's placement…". |
| Brand kit: logo is the first reference, palette pinned, `brandKitPrompt` no longer forces a header | PASS | References are built as `[kit.logo, ...uploads]`. The LOGO line now reads "where the wireframe places [LOGO] (this style puts it: …). Never place it in a header bar or footer bar…". The "top-left header" text is gone. The no-logo prompt adds "Show the company name at most once, small." |
| Duotone colors | PASS | Two colors put the darker one in the shadows. One light color pairs with `#141414`, one dark color with `#F4F1EA`. No colors gives the textual fallback, with no `{DUOTONE` placeholders left. |
| Reference uploads unchanged | PASS (code review) | `loadItemReferences` and `referenceImagesPrompt` are unchanged and placed after the logo. |
| BYOK unchanged | PASS | Live, keyless: `generate-wireframe`, `generate-image` (with a wireframe present), `generate-calendar` and a style-changing `update-context` all returned `422 {"code":"no_openai_key"}`. The item status stayed `suggested`. |

### Data and security

| Criterion | Result | Evidence |
|---|---|---|
| New nullable columns, format check, not an enumeration | PASS | `calendar_items.visual_style` and `item_generations.visual_style` are nullable text with the CHECK `^[a-z][a-z0-9_]{1,39}$`. `copy_warnings` is `text[] not null default '{}'`. `'Bad Id'` and `'swiss-grid'` are rejected with 23514. `future_style` and `null` are accepted. A client PATCH with a bad value got HTTP 400. |
| RLS: a second user cannot read or modify the first user's rows | PASS | User B saw 0 of A's calendar_items, item_generations and item_edits. B's UPDATEs on `visual_style` and `copy_warnings` affected 0 rows, and A's values stayed unchanged. User A could read and update its own rows. |
| `src/lib/types.ts` in sync | PASS | `CalendarItem.visual_style`, `ItemGeneration.visual_style` and `ItemGeneration.copy_warnings` are present. |

### Decisions

| Decision | Result | Evidence |
|---|---|---|
| 1. Overrides may use any of the 7 styles | PASS | The picker offers the whole catalog. `resolveItemStyle` accepts any known id. |
| 2. AI learning may only add styles, as a reviewable `update-context` proposal | PASS | **Distill guard** (helper test plus live harness): it cannot remove styles, because a proposal without them restores the current list exactly. An absent key stays absent. Garbage is dropped. An unknown proposed id is rejected. Adding to an empty set also keeps `modern_saas_hero`. Live: `[swiss, duotone, collage]` plus a proposed `surrealist` gave `["surrealist","duotone_photo","swiss_grid","collage_editorial"]` as an `ai_learning` version. **Prompt:** the distill prompt shows the digest with readable style labels. |

## Defects (by severity)

No critical, high or medium defects.

1. **Low: `fitToBudget` can cut a headline down to a fragment.** The punctuation-boundary rule can keep almost nothing. "Launch day: meet the new dashboard that saves you hours" becomes "Launch day", and "Ready to grow? Start your free trial and see results" becomes "Ready to grow?". The word-cut fallback can also end on a weak word: "…compliance paperwork every single week" becomes "…compliance paperwork every". This follows the plan, and it is only a fallback when the model ignores the 8/5-word rule, but the stored on-image headline gets worse. Suggestion: use the punctuation cut only when it keeps at least about half of `max`. (`supabase/functions/_shared/designRules.ts`, `fitToBudget`)
2. **Low: reordering the same styles creates a new context version.** On the `update-context` user_edit path, `normalizeStyles` sanitizes but does not put ids in catalog order. Sending the same style set in a different order therefore creates a new version and makes a billed AI summary call; the harness confirmed this with a reorder-only save, which created v3. The UI can't trigger it because `BrandStylesField` always sends catalog order, so only direct API calls are affected. Suggestion: put known ids in catalog order, then append the unknown ones, in `normalizeStyles`. (`supabase/functions/update-context/index.ts`)
3. **Low: copy-budget warnings go stale after a hand edit.** `copy_warnings` is computed only when the wireframe is inserted. If the user fixes the ASCII by hand, the patch saved on approve does not recompute the warnings, so the amber box keeps showing outdated warnings. The box is advisory and does not block. (`GenerationPanel.tsx`)
4. **Low (UX): the style picker can stay disabled with no explanation.** `ItemStylePicker` is locked while `!brand.data`. If `useBrandVisualStyles` errors, the chips stay disabled and no error or retry is shown. (`src/features/visual-styles/ItemStylePicker.tsx`)
5. **Info: adding a style can change the brand default.** The brand default is the first selected style in catalog order. Adding a style that comes earlier in the catalog, by hand or through AI distillation (Decision 2), changes the default for every null-style item. Such items that already have a wireframe then show the mismatch hint. This is consistent with the plan; it is noted so the product owner knows.
6. **Info: catalog display names are shorter than in the requirements table.** For example "Swiss grid" instead of "Swiss / International Typographic Style", and "Brutalist typography", "3D objects + illustration", "Collage editorial". This was settled in the plan, and the ids are stable.

## Not verified

- **Browser click-through of ContextPage, ItemStylePicker, the mismatch hint and Tighten copy.** These are verified by code review plus the server and DB behavior they depend on. I did not drive a browser, as instructed.
- **Real OpenAI output quality** (how well the rendered images follow each style). Only the stubbed path was run, by instruction.
