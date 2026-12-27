# QA report: free-gtm-strategy (Part 1)

- Requirements: `docs/requirements/free-gtm-strategy.md`. Plan: `plans/free-gtm-strategy.md` (including Deviations)
- Date: 2026-12-27
- **Verdict: FIX FIRST.** D1, D2 and D3 are small fixes. Key isolation, limits, SSRF, access control, deletion and carry-over passed.
- Story 6 (emails) is Part 2. It is not built and was not tested.
- Launch also depends on the real-key checks under "Not verifiable locally".

## How this was verified

- `npm run build`, `npm run lint` (one existing fast-refresh warning), `npm run worker:check`, and 12 Deno unit tests: all pass.
- `gtm-smoke` against the local stack and the fake OpenAI API: 44 of 44 pass.
- The builder's browser scripts (visitor, onboarding, gate, print), read first, then run from a copy: all pass. Email confirmation used a temporary second auth container, since removed.
- My own checks: parallel requests, hostile addresses, answers that try to get past the checks, refused requests in the browser, 55 s and 90 s AI calls, axe WCAG A/AA scans, logs and request headers.
- No real OpenAI call, booking, deploy or commit. "AI output" below always means canned stub answers.

## Acceptance criteria

### 1. Start with only a website

| Criterion | Result | Evidence |
|---|---|---|
| Accepts a domain or URL, inline error otherwise | PASS | `nonsense` shows an alert and sends nothing |
| At most four questions | PASS | Browser and code |
| Skip or "Not sure", assumption stated | PASS | With hours skipped, the page says it assumes 5 hours |
| No account, email, card or key requested | PASS | Full run as a signed-out visitor |
| OpenAI line and privacy link by the button | PASS | Screenshot |

### 2. Know what is happening

| Criterion | Result | Evidence |
|---|---|---|
| Real stages, announced | PASS | Four labels in a `role="status"` region |
| Resume, never a second paid run | PASS | Closed tab and return: 4 AI calls. 8 parallel answers: 4 calls. 12 parallel polls: 4 calls |
| Unreadable site: describe instead, answers kept | PASS | `example.com` and a failed DNS lookup |
| AI failure: says so, keeps input, Try again | PASS | HTTP 500, broken JSON, empty output, interrupted stage. A 90 s call ended as `timeout` at 60 s and the retry finished. A 55 s call succeeded |
| Reason shown when writing cannot start | **FAIL** | D1 |

### 3. A strategy about my business

| Criterion | Result | Evidence |
|---|---|---|
| All sections, limits and order | PASS | Structure checks and screenshots. An over-long week was cut to fit 120 minutes |
| Site statements found on the cited page | PARTIAL | The quote is always checked. The statement can still say more than its quote (D4) |
| No invented statistics or customer numbers | **FAIL** | D3 |
| No links | PARTIAL | Common links are removed. Some addresses remain as plain text (D5) |
| Good, specific advice on 10 real sites | NOT VERIFIABLE | Needs the real key |

### 4. Correct, keep, delete

| Criterion | Result | Evidence |
|---|---|---|
| Up to two updates, old version stays | **FAIL** | Passes for normal and failed updates. 8 parallel clicks used one update. Fails when an update is refused (D2) |
| Private 256-bit link, Copy link, warning | PASS | Only the hash is stored |
| Print or PDF | PASS | 6-page PDF read in full, nothing missing |
| Expiry shown and enforced | PASS | Expired, deleted and unknown links give the same answer |
| Delete removes everything | PASS | Also during a run. The late answer is dropped. No Delete button on some states (D2, D6) |

### 5. Next steps and sharing

| Criterion | Result | Evidence |
|---|---|---|
| Booking link exact, new tab | PASS | All links on both pages, `rel="noopener"` |
| Content tool described honestly | PASS | Copy matches the plan |
| Opt-in unticked, nothing stored before the press | PASS | 0 rows after typing an email. Server refuses without consent |
| Withdrawal and deletion | PASS | Row gone from `owner_reports.leads`. Not reachable after a refused update (D2) |
| Owner lists are read-only and hold no link | PASS | Edits refused |

### 7. Into the content tool

| Criterion | Result | Evidence |
|---|---|---|
| Cost and next steps explained before signup | PASS | Browser |
| Prefill survives email confirmation | PASS | The link opened prefilled onboarding in a new tab |
| Three steps with a strategy, five without | PASS | Both completed |
| Key step blocks | PASS | Both paths, and when the key check fails |
| Nothing saved before approval | PASS | No context version until Approve |
| Expired or unloadable strategy handled | PASS | Five steps with a notice, or Retry and Continue without it |
| Existing context never changed | PASS | Still one version. Stale token cleared |

### 8. Usable by everyone

| Criterion | Result | Evidence |
|---|---|---|
| 375, 768, 1440 | PASS | No sideways scroll. First week in one tap on a phone |
| WCAG AA, keyboard, reduced motion | PASS | No axe A/AA violations on the pages scanned. A real screen reader was not used |
| No em dashes | PASS | UI and output |

### Abuse, cost, safety, privacy

| Criterion | Result | Evidence |
|---|---|---|
| Owner key isolation | PASS | Six member functions and a worker job return `no_openai_key`, with 0 AI calls |
| Limits under concurrency | PASS | 40 starts against 30 slots: exactly 30. 12 from one visitor: exactly 2. Deleting does not reset the limit |
| Limits editable without code | PASS | One message still says "2" (D7) |
| SSRF, DNS rebinding, redirects | PASS | 25 hostile addresses and 5 DNS answers refused, plus 7 through the running function |
| Prompt injection | PARTIAL | Page text cannot close its marker, and only stage 1 sees it. Real model behaviour is untested |
| Browser roles | PASS | No access to 6 tables, 11 functions or `owner_reports` |
| Logs and referrers | PASS | No website, email, key or link in function logs. Token never in a request URL or referrer |
| Retention | PASS | `gtm_purge()` removed back-dated rows. The hourly job is scheduled |
| Privacy page | PASS | Covers the table, OpenAI, Supabase and the contact address |

## Defects

### Medium

**D1. When writing cannot start, the page hides the reason.**
`src/pages/StrategyPage.tsx:82`, `src/features/strategy/Questions.tsx:96`, `supabase/functions/gtm-strategy/index.ts:310`.
1. Start two strategies from one connection. While the first is being written, answer the second and press "Write my strategy". Or let the daily limit run out after a visitor has left the questions open for over an hour.
2. The questions disappear. The page says "Tell us about your business." with nothing to fill in and only "Continue".

Expected: the "being prepared" message, or the limit page. The server saves the answers before refusing, so the page remounts and loses the error. From the code, a second press should show the reason. I did not test that press.

**D2. A refused update hides the finished strategy and locks the visitor out of it.**
`src/pages/StrategyPage.tsx:72` runs before line 79. State is set in `supabase/migrations/20261228000001_gtm_strategy.sql:339`.
1. Finish a strategy, edit a detail, press "Update my strategy", and have the AI return a refusal (stub mode `refuse`).
2. The page shows only "We cannot write a strategy for this business." and "Start a new one".

The old strategy is still stored, but it cannot be read, retried, corrected or deleted from the page. If it was shared, "Stop sharing" is out of reach too, which breaks the privacy promise. A model can refuse by mistake.

**D3. Invented customer counts and ratios pass the truth check.**
`supabase/functions/gtm-strategy/check.ts:49-52`. These come through unchanged when the site never says them: "used by 10,000 groomers", "9 out of 10 groomers agree", "1 in 3 owners quit". Only a fixed list of nouns (customers, clients, users and so on) is checked, so a business's own customer type is missed. The prompt forbids this, but the code check is meant to be the backstop.

### Low

- **D4.** A "From your site" statement can go beyond its quote. "The market leader, used by every vet" passes with the quote "PawBook is an online booking tool" (`check.ts:146`). The plan accepts this risk and the quote is shown. Number words such as "forty thousand" also pass.
- **D5.** Some addresses survive as plain, unclickable text: `t.me/evilgroup`, `evil.me/x`, `evil.example/login`, `evil[.]com` (`check.ts:55-56`). Phone numbers survive too.
- **D6.** Questions, failed and refused pages have no Delete button, though answers are already stored. The privacy page and FAQ say you can delete at any time.
- **D7.** The visitor limit message always says "2", even if the setting is changed (`index.ts:46`, `src/features/strategy/CapReached.tsx:19`).
- **D8.** "$500 a month" becomes "[your number]a month", with the space missing (`check.ts:50`).

## Not verifiable locally

- Advice quality and specificity on 10 real sites, real prompt-injection resistance, stage timings and cost.
- Whether the first `x-forwarded-for` entry can be faked on the live project (`identity.ts:20`). If it can, the per-visitor limit is easy to avoid and only the daily cap protects spending.
- Free plan time limits, the OpenAI project's spending limit, Google login carry-over, and the live address in Auth redirect URLs.
- A hard kill of the runtime mid-stage. I tested an expired lease instead.
