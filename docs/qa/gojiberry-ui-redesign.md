# QA report: gojiberry-ui-redesign

- Requirements: `docs/requirements/gojiberry-ui-redesign.md`. Plan: `plans/gojiberry-ui-redesign.md` (including Deviations)
- The landing page and onboarding were judged against `plans/free-gtm-strategy.md`, which replaces those parts.
- Date: 2026-12-27
- **Verdict: SHIP.** No defects found in the redesign itself. The landing page starts the free strategy, so release it with or after the fixes in `docs/qa/free-gtm-strategy.md`.

## How this was verified

- `npm run build` and `npm run lint` pass, with one existing fast-refresh warning.
- Chrome, driven by scripts against the running app with throwaway users, at 375, 768 and 1440.
- Rows were checked in the local database after each action. Failed loads were made by returning HTTP 500 for one table at a time.
- axe WCAG A/AA scans, focus-ring checks and overflow checks on public pages, onboarding steps 1 and 2, calendar, five drawer states, month wizard, context and settings.

## Acceptance criteria

| Story | Result | Evidence |
|---|---|---|
| 1. Design system | PASS | No old brand, violet, purple, slate or Instrument classes left. Colours meet AA where used. Status, lifecycle, priority and job marks stay distinct |
| 2. Landing | PASS | Copy matches the plan. H1 is the user's wording. No invented clients, results or prices, and samples are labelled made-up. 4 booking links, all exact. Section buttons keep the route. Signed-in visitors go to the app |
| 3. Login and reset | PASS | Login, signup, wrong password, forgot dialog, and reset form, mismatch, success, expired and no-link states. Google login not tested |
| 4. Onboarding | PASS | Five steps completed, with a real site read and stub AI. Continue blocked without a key. Re-analysis asks first. Missing required fields block approval (from the code) |
| 4. Gate never opens by mistake | PASS | New user on `/`, `/context`, `/settings` always returns to onboarding. Offline shows loading. A failed check shows Retry |
| 5. App shell | PASS | All sections reachable at each width. Active tab has a bar and heavier text |
| 6. Calendar | PASS | Drag kept 09:30 and wrote one `scheduled_at` edit. Phone list opens the eight posts tried. Plan disabled with a reason when there is no key |
| 7. Item drawer | PASS | Correct main action in each state tested. Wireframe generated and stored. Live job failure, queue position and cancel work. PNG and carousel text download |
| 8. Context, CSV, logos, settings | PASS | Save made version 4 and kept styles and logo. Suggested CSV changes start unticked. Logo upload, rename and delete were not exercised |
| 9. Failed loads | PASS | See below |
| 10. Accessibility and phones | PASS | No axe A/AA violations or sideways scroll. Focus stays in dialogs, Escape closes, focus returns. A real screen reader was not used |

### Failed loads

| Table | Shown | Overwrite prevented |
|---|---|---|
| `calendars`, `calendar_items` | Error and Retry | Plan, Regenerate and Add item hidden |
| `context_versions` | Error and Retry | Save hidden |
| `brand_logos` | Error and Retry | Saving keeps the stored logo |
| `item_generations` | Error and Retry | No paid action offered |
| `generation_jobs`, `csv_uploads`, `openai_keys`, `item_reference_images`, image links, `business_contexts` | Error and Retry | No false status claimed |

### Learning loop and access

- Title, caption, date, drag and style changes go through `useUpdateItem`. Caption, date, drag and style each wrote `item_edits` rows. Status, lifecycle, downloads and AI drafts wrote none.
- A second user saw 0 of the first user's calendars, items, generations, edits, jobs, logos, CSVs and files, and could not update an item.

## Defects

None found.

## Not verified

- Planning a month and rendering a real graphic end to end. The running worker points at the real OpenAI, so I stopped at the queue request.
- ZIP download, job retry, Google login and touch on a real device.
