# Plan: onboarding-website-extraction

Requirements: `docs/requirements/onboarding-website-extraction.md` (all open questions resolved
2026-07-06 — mandatory onboarding, crawl limits fixed, reuse `user_edit`, client-side draft only,
wizard-only this cycle).

## Approach

Add one new Edge Function, `extract-website`, that takes a user-supplied URL, crawls the homepage
plus up to 5 important same-domain pages (static HTML only, SSRF-guarded), and returns an
AI-drafted `ContextContent` — persisting nothing. The onboarding wizard is a new full-screen route
(`#/onboarding`) that holds the draft entirely in React state; the final "Save & finish" calls the
**existing** `update-context` function with the reviewed content and an onboarding-flavored `note`,
which the function already uses verbatim as the v1 `change_summary` (its initial-save branch does
`changeSummary = body.note || 'Initial business context.'`). Gating is done client-side (HashRouter,
no server redirects): `AppLayout` redirects any signed-in user whose `business_contexts.current_version_id`
is null to `/onboarding`, and `/onboarding` redirects users who *have* a version back to `/`.

Rationale: this touches the versioning loop only through its existing front door (`update-context`),
so append-only semantics, AI change summaries, and the distill loop stay untouched; no migration is
needed because the new profile fields ride in the existing `context_versions.content` jsonb as
optional keys, and the `source` check constraint already allows `user_edit`. The extraction function
is deliberately wizard-agnostic — `{ url } → { draft, pages, social_links }` — so the Context page
can invoke it later without change. Discarded alternative: a dedicated `create-onboarding-context`
function or an `onboarding` source value — both add surface area/migrations for zero behavioral gain.

## Schema changes

**None.** No new tables, no migration, no RLS changes.

- The `context_versions.source` check constraint (`user_edit` | `ai_learning`, in
  `20260706000001_init.sql`) is reused as-is: onboarding saves are `user_edit`.
- The `ContextContent` **shape** grows optional fields; jsonb needs no migration but the type must
  change in lockstep in both places it is declared:

`src/lib/types.ts` and `supabase/functions/_shared/context.ts` (keep the two literally identical):

```ts
export interface ContextContent {
  business_description: string
  audience: string
  tone: string
  brand_colors: string
  offerings: string
  dos_and_donts: string
  // onboarding-website-extraction — optional so pre-existing versions stay valid
  company_name?: string
  website_url?: string
  industry?: string
  competitors?: string      // free text, optional field in the wizard
  social_links?: string     // one profile URL per line — context only, no OAuth (v1 download-only)
  usp?: string
  key_messaging?: string    // frequently used messaging / taglines
  content_pillars?: string  // comma-separated pillar names
}
```

All new fields are flat strings (matching the existing six) so the Context page `FIELDS` map,
`contextToPrompt`, and the wizard form stay uniform. `EMPTY_CONTEXT` in `src/lib/types.ts` gains
all eight keys as `''`, which keeps the existing `{ ...EMPTY_CONTEXT, ...version.content }` spread
back-compatible for old versions.

`contextToPrompt` in `supabase/functions/_shared/context.ts` appends the new fields **only when
non-empty**, so old-shape contexts produce the exact same prompt text as today:

```ts
const extras: [string, string | undefined][] = [
  ['Company name', content.company_name],
  ['Website', content.website_url],
  ['Industry', content.industry],
  ['Unique selling proposition', content.usp],
  ['Key messaging', content.key_messaging],
  ['Content pillars', content.content_pillars],
  ['Competitors', content.competitors],
  ['Social profiles', content.social_links],
]
// push `${label}: ${value}` for each non-empty value after the existing six lines
```

This is the single point through which generate-calendar / generate-wireframe / generate-image and
update-context (diff + distill prompts) all consume the context, so every generation prompt picks
up the new fields with no changes to those four functions.

## Edge Functions

### New: `supabase/functions/extract-website/`

Follows the `_shared` pattern exactly: CORS preflight, `adminClient()` + `requireUser`,
`jsonResponse`/`errorResponse`. Stateless — reads nothing user-owned, writes nothing, so the JWT
check is the whole ownership story. Reusable later from the Context page unchanged.

**Request:** `{ url: string }` · **Response:**
`{ draft: ContextContent, pages: { url: string; title: string }[] }` — `draft.social_links` and
`draft.website_url` are filled deterministically (see below), the rest by the model.
Errors: `400` bad/unsafe URL, `422` "could not extract meaningful text" (unreachable, non-HTML,
JS-only site — wizard drops to manual path), `401` unauthorized, `500` other.

**`extract-website/crawl.ts`** (co-located module; helpers stay function-local, the *function* is
the reuse unit):

- `validateTarget(url)` — SSRF guard, applied to the input URL **and every redirect hop and
  discovered link** before fetching:
  - protocol must be `http:`/`https:`; strip credentials; reject non-default ports other than 80/443.
  - hostname must not be `localhost`, `*.local`, `*.internal`, or empty.
  - `Deno.resolveDns(host, 'A')` (+ `'AAAA'`, tolerate failures of one family) — reject if **any**
    resolved address is private/reserved: `0.0.0.0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`,
    `172.16/12`, `192.168/16`, `::1`, `fc00::/7`, `fe80::/10`, IPv4-mapped IPv6 of the same. Also
    reject IP-literal hostnames in those ranges.
- `fetchPage(url, remainingBytes)` — `fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8_000), headers: { 'User-Agent': 'gtmhero-bot/1.0 (+onboarding profile extraction)', Accept: 'text/html' } })`;
  follow up to 3 redirects manually, re-running `validateTarget` on each hop; require a
  `text/html` content-type; read the body via streaming reader, aborting past the per-page
  (512 KB) or remaining-total (2 MB) byte budget.
- `pickImportantLinks(homepageHtml, baseUrl)` — regex `href` extraction, resolve with `new URL()`,
  keep same hostname (plus/minus `www.`), drop fragments/duplicates/file extensions
  (`.pdf`, `.jpg`, …), score by path keywords (`about`, `product`, `service`, `pricing`, `solution`,
  `feature`, `company`, `mission`, `team`, `story`, `contact`, `faq`, `customers`, `case`), return
  top 5.
- `htmlToText(html)` — drop `<script>/<style>/<noscript>/<svg>/<template>` blocks, keep `<title>`,
  meta description, and og:title/og:description as labeled lines, strip remaining tags, decode
  common entities, collapse whitespace; cap ~8,000 chars per page.
- `extractSocialLinks(html, baseUrl)` — deterministic regex over hrefs for
  instagram/facebook/linkedin/x/twitter/youtube/tiktok profile URLs; dedupe; returned joined
  one-per-line (better than asking the model to find footer links).
- Overall budget: homepage first, then up to 5 sub-pages fetched with `Promise.allSettled`
  (failures skipped silently), everything raced against a ~25 s overall deadline
  (`AbortSignal.timeout(25_000)` shared deadline check between fetches); stop early when the byte
  budget is exhausted. If combined text < ~300 chars → `422`.

**`extract-website/index.ts`** — validates, crawls, then one `chatJSON` call. Prompt sketch:

- system:
  > You analyze a company's website text and draft the business profile used to generate their
  > social media content. Return JSON:
  > `{"company_name": "...", "industry": "...", "business_description": "...", "audience": "...",
  > "tone": "...", "brand_colors": "...", "offerings": "...", "usp": "...", "key_messaging": "...",
  > "content_pillars": "..."}`.
  > business_description covers mission and what the company does (2–4 sentences). offerings lists
  > primary products AND services. tone describes the brand voice in a short phrase. brand_colors
  > only if clearly evident from the text, else "". key_messaging: 2–4 recurring taglines or
  > phrases, comma-separated. content_pillars: 3–5 comma-separated topic pillars this brand should
  > post about. Use only facts supported by the text; use "" when unknown. Never invent
  > competitors or contact details.
- user: `WEBSITE: <url>` + per-page blocks `--- PAGE: <url> (<title>) ---\n<text>` (total capped
  ~30k chars).

The function merges model output into a full `ContextContent` (missing keys → `''`,
`dos_and_donts`/`competitors` always `''` — user-authored fields), sets
`website_url` to the normalized input URL and `social_links` from the deterministic harvest,
and returns `{ draft, pages }`.

### Changed: `supabase/functions/update-context/index.ts`

**No behavioral change.** It already stores whatever `ContextContent` it receives and already uses
`body.note` as the v1 change summary. Only the imported `ContextContent` type widens via
`_shared/context.ts`. (Its distill prompt keeps listing the original six fields to refine — that
instruction already says "Keep every other field intact"; optionally extend the JSON key list in
that prompt to name the new fields so the model echoes them — one-line prompt tweak, include it.)

## Frontend changes

- **`src/lib/types.ts`** — extend `ContextContent` + `EMPTY_CONTEXT` (above).
- **`src/features/onboarding/queries.ts`** (new) —
  `useCurrentContextVersionId()`: TanStack Query, `queryKey: ['context-current', userId]`,
  `enabled: !!session`, fetches `business_contexts.current_version_id` via `maybeSingle()`
  (RLS-scoped). Keying by user id prevents a stale gate after switching accounts. Also
  `useExtractWebsite()` mutation wrapping `invokeFunction<ExtractResponse>('extract-website', { url })`
  and `useSaveOnboardingContext()` mutation wrapping `invokeFunction('update-context',
  { content, note })`, invalidating `['context-current']` and `['context-versions']` on success.
- **`src/pages/ContextPage.tsx`** —
  - replace its local `fetchCurrentVersionId` + `['context-current']` query with the shared
    `useCurrentContextVersionId()` hook (same data, keeps one source of truth for the gate key).
  - extend `FIELDS` with the eight new entries (Company name, Website URL, Industry, USP,
    Key messaging, Content pillars, Competitors, Social links) with hints; read values as
    `form[key] ?? ''` since new keys are optional.
- **`src/components/AppLayout.tsx`** — the hard gate. After the existing session check:
  call `useCurrentContextVersionId()`; while it loads render the existing "Loading…" screen (no
  flicker); if it resolves to `null` → `<Navigate to="/onboarding" replace />`. Covers every
  in-app route including `/context`.
- **`src/pages/OnboardingPage.tsx`** (new) — standalone full-screen route (not under `AppLayout`,
  so it isn't gated by itself): `useAuth()` — loading → spinner, no session → `/login`;
  `useCurrentContextVersionId()` — loading → spinner, non-null → `<Navigate to="/" replace />`
  (deep-link with completed context bounces to calendar). Renders `OnboardingWizard`; on wizard
  completion `navigate('/')` (query invalidation flips the gate).
- **`src/features/onboarding/OnboardingWizard.tsx`** (new) — one component, three steps in local
  state (draft is never persisted; abandoning loses it by design):
  1. **Basics** — company name (`Input`, required), website URL (`Input`, optional). URL shape
     validation before offering step 2: prepend `https://` if scheme missing, then `new URL()` +
     http/https + hostname contains a dot; inline error otherwise. "Continue".
  2. **Analyze** (skipped entirely when no URL) — explicit "Analyze my website" `Button`
     triggering `useExtractWebsite`; progress state with a "this can take up to ~30 seconds"
     message and the crawled-pages hint; **Cancel** and **Skip — fill in manually** actions.
     Cancel/skip bump a local `runId` ref and advance to step 3 immediately; a late-resolving
     mutation whose `runId` is stale is discarded (supabase-js `invoke` has no abort signal — the
     server request just completes unused). Failure (422/timeout/network) → friendly inline error
     + auto-offer of the manual path; typed values from step 1 are preserved. Success → merge
     draft into form state (company name from step 1 wins if the user typed one) → step 3.
     Re-running after the user has edited step-3 fields shows a confirm ("replace your edits?")
     before overwriting.
  3. **Review & approve** — full editable form reusing `FieldGroup`/`Input`/`Textarea` from
     `src/components/ui/field.tsx`, same field list/order as ContextPage. Required before save:
     company name, business description, audience, tone, offerings, industry; explicitly optional:
     competitors, social links, brand colors, dos & don'ts, USP, messaging, pillars, website URL.
     "Save & finish" calls `useSaveOnboardingContext` with
     `note: website ? \`Initial context created during onboarding from ${hostname}.\`
     : 'Initial context created during onboarding (entered manually).'`.
  Visual shell: centered card layout echoing `LoginPage`/`Dialog` styling, step indicator, gtmhero
  wordmark — no app nav (mandatory flow, no escape hatch other than sign out, which is offered).
- **`src/App.tsx`** — add `<Route path="/onboarding" element={<OnboardingPage />} />` as a
  top-level sibling of `/login` (outside the `AppLayout` route). HashRouter unchanged.

Not touched: `src/features/calendar/**` (no `item_edits` writes from onboarding — draft edits are
not learning events), social icons stay disabled, `generate-*` functions untouched.

## File-by-file change list

| File | Change |
| --- | --- |
| `supabase/functions/extract-website/index.ts` | **new** — auth, validate, crawl, chatJSON extraction, respond |
| `supabase/functions/extract-website/crawl.ts` | **new** — SSRF guard, budgeted fetch, link picking, html→text, social-link harvest |
| `supabase/functions/_shared/context.ts` | widen `ContextContent`; `contextToPrompt` appends non-empty new fields |
| `supabase/functions/update-context/index.ts` | prompt-only tweak: distill JSON key list names the new fields |
| `src/lib/types.ts` | widen `ContextContent`, extend `EMPTY_CONTEXT` |
| `src/features/onboarding/queries.ts` | **new** — `useCurrentContextVersionId`, `useExtractWebsite`, `useSaveOnboardingContext` |
| `src/features/onboarding/OnboardingWizard.tsx` | **new** — 3-step wizard |
| `src/pages/OnboardingPage.tsx` | **new** — route guard shell around the wizard |
| `src/App.tsx` | add `/onboarding` route |
| `src/components/AppLayout.tsx` | no-context hard gate → redirect to `/onboarding` |
| `src/pages/ContextPage.tsx` | use shared version-id hook; add 8 new `FIELDS` entries |

No migration files. No CI changes (`deploy-supabase.yml` already deploys all functions on
`supabase/**` changes).

## Step-by-step implementation order

Each step leaves the app buildable (`npm run build`) and verifiable on its own.

1. **Types + prompt plumbing** — widen `ContextContent`/`EMPTY_CONTEXT` in `src/lib/types.ts` and
   `_shared/context.ts`; extend `contextToPrompt` (non-empty-only); distill-prompt key-list tweak.
   Verify: build passes; existing context save/load unchanged (fields optional).
2. **ContextPage new fields** — extend `FIELDS`, switch to `form[key] ?? ''`. Verify: old version
   loads with blanks in new fields; saving still creates a `user_edit` version with an AI summary.
3. **`extract-website` function** — crawl.ts then index.ts. Verify with curl against
   `supabase functions serve` (real public site + failure cases + SSRF probes) before any UI.
4. **Gate + route scaffolding** — `queries.ts` hook, `OnboardingPage` shell, `/onboarding` route,
   `AppLayout` redirect, ContextPage refactor onto the shared hook. Verify redirect behavior for
   new vs existing users.
5. **Wizard** — steps 1–3, extraction wiring, cancel/skip/re-run semantics, approval save + query
   invalidation + navigate.
6. **Full pass** — `npm run lint`, `npm run build`, end-to-end verification below.

## Verification (local Supabase)

Setup: `colima start && supabase start`, apply schema (`supabase db reset` on a fresh stack),
`supabase functions serve --env-file supabase/.env.local`, `npm run dev`.

**Function in isolation (step 3):**

```sh
# get a JWT: sign in via the app and copy the access token from
# localStorage (sb-<ref>-auth-token), or use the auth REST endpoint:
curl -s http://127.0.0.1:54321/auth/v1/token?grant_type=password \
  -H "apikey: $ANON_KEY" -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"..."}' | jq -r .access_token

curl -s http://127.0.0.1:54321/functions/v1/extract-website \
  -H "Authorization: Bearer $JWT" -H "Content-Type: application/json" \
  -d '{"url":"https://supabase.com"}' | jq .
```

- Real marketing site → `draft` with non-empty description/audience/tone/offerings/pillars,
  `pages` lists homepage + up to 5 same-domain URLs, `social_links` harvested.
- SSRF probes → all `400`: `{"url":"http://localhost:54321"}`, `{"url":"http://169.254.169.254/"}`,
  `{"url":"http://10.0.0.1"}`, `{"url":"ftp://example.com"}`, and a hostname that resolves privately.
- Failure paths → `422` with a friendly message: unreachable domain, a URL serving a PDF/JSON,
  a JS-only page with no text.
- No `Authorization` header → `401`. Confirm no rows were written to any table during all of the above.

**End-to-end flows (browser):**

1. **New user, extraction path** — sign up fresh → land on `#/onboarding` (verify `#/`, `#/context`
   deep-links also bounce there; no calendar flicker). Enter company + URL → Analyze → progress
   state → review step pre-filled → edit a field → Save & finish → land on calendar. On
   `#/context`: all fields populated; history shows v1, current, `change_summary` mentions
   onboarding + hostname; in SQL: `select version_no, source, change_summary from context_versions;`
   → one row, `1`, `user_edit`.
2. **Generation pickup** — plan a month; in the `generate-calendar` logs (or by temporarily logging
   the prompt) confirm the BUSINESS CONTEXT block includes USP/pillars/messaging lines; items
   reflect the pillars.
3. **New user, manual path** — fresh user, leave URL empty (and once: enter a bad URL → inline
   validation error) → step 2 skipped / Skip clicked → fill required fields manually → save →
   v1 created, summary says "entered manually".
4. **Failure + cancel path** — enter an unreachable URL → friendly error → typed values preserved
   → manual path completes. Start an analyze and hit Cancel → immediately at review, late result
   discarded. Re-run extraction after editing a field → overwrite confirm appears.
5. **Abandon = nothing saved** — quit the wizard mid-review (close tab / sign out); sign back in →
   routed to onboarding again, `context_versions` still empty.
6. **Existing-user regression** — user with pre-existing old-shape context: no onboarding redirect
   anywhere; Context page renders old fields, new ones blank; "Save new version" and "Learn from my
   edits" (after making an item edit) still work; wireframe → image generation still succeeds.
7. **Hygiene** — `npm run lint`, `npm run build` clean.

## Deviations

Recorded during implementation (2026-07-06):

1. **Re-run overwrite confirm fires at click time, not result time.** The wizard shows the
   "replace your edits?" confirm when the user clicks "Analyze my website" while holding edited
   draft fields, instead of when the late result arrives. Same protection, simpler state.
2. **SSRF guard is slightly stricter than the plan's list.** `validateTarget` additionally
   rejects single-label hostnames (no dot — intranet-ish names), `*.localhost`, and the whole
   IPv4 range `224.0.0.0`+ (multicast/reserved/broadcast). A `ftp://example.com` probe returns
   400 via the hostname check (scheme-less normalization prepends `https://` first), not a
   protocol message — still the planned status code.
3. **Overall crawl deadline is a shared timestamp, not one shared AbortSignal.** Each fetch gets
   `AbortSignal.timeout(min(8s, time-remaining))` against a `Date.now() + 25s` deadline checked
   between fetches/redirect hops — equivalent budget semantics, per the plan's "shared deadline
   check between fetches" note.
4. **ContextPage/wizard field order.** The eight new FIELDS entries were not appended at the end:
   company name / website URL / industry lead, then the original six, then USP / key messaging /
   content pillars / competitors / social links (do's & don'ts last) for a sensible reading
   order. Both forms use the same order.
5. **Small UI additions beyond the plan's sketch:** a "Back" button on wizard steps 2 and 3, and
   a "Re-analyze website" shortcut on step 3 (routes back to step 2; the confirm in item 1 still
   guards overwrites).
6. **Verification gap (not a code deviation):** the local `supabase/.env.local` carries a
   placeholder `OPENAI_API_KEY`, so the extraction happy path was verified up to the OpenAI call
   (crawl, budget, SSRF probes, 422 paths, 401, and the `update-context` onboarding save were all
   exercised against the running local stack); the model-drafting step and the browser E2E flows
   need a real key / manual pass.
7. **QA defect D1 fix.** QA found that `AppLayout` and `OnboardingPage` failed open (rendered the
   normal app / wizard) if the `useCurrentContextVersionId` query errored, instead of the loading
   state. Both now check `contextVersion.isError` and render a "Couldn't check your business
   profile status" message with a Retry button (calls `contextVersion.refetch()`) before falling
   through to the loading/success branches.
