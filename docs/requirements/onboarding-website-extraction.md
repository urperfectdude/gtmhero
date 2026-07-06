# Onboarding with AI Website Extraction

Feature slug: `onboarding-website-extraction` (PRD §2, delivery plan item 1)

## Problem / goal

New users currently land in the app with an empty business context and have to hand-type six
free-text fields on the Context page before the AI can generate anything on-brand. In the user's
words: "Users provide their business information and goals; GTM Hero learns about their company"
— the product should do the learning, not make the user write an essay.

Goal: a post-signup onboarding wizard that (a) collects the core business facts in a guided flow,
(b) after the user enters their website URL, crawls the important pages server-side and drafts a
business profile with AI, and (c) lets the user review and edit every extracted field before
anything is saved. Only explicit approval writes the Company Context — as version 1 in the
existing `business_contexts` / `context_versions` model. Existing users who already have a
context version never see the wizard.

## User stories

### 1. New users are routed into onboarding

As a new user, after signing up (or logging in) with no business context yet, I am taken to an
onboarding wizard instead of the calendar.

Acceptance criteria:
- A signed-in user whose `business_contexts` row has no `current_version_id` (or no
  `business_contexts` row at all) is redirected to the onboarding route on app entry.
- A user with any current context version goes straight to the app as today — no wizard, no
  flicker into it. Existing accounts are unaffected.
- The wizard is reachable only when signed in; deep-linking to it with a completed context
  redirects to the calendar.
- While the "has context?" check is loading, the user sees a loading state, not a wrong page.
- Works under HashRouter (GitHub Pages) — no server-side redirects assumed.

### 2. Wizard collects business basics

As a new user, I can enter my business basics in a short guided wizard.

Acceptance criteria:
- Fields collected: company name, website URL, industry, target audience, primary
  products/services, brand tone, competitors (optional), social media links (optional).
- Required vs optional: company name is required; competitors and social links are explicitly
  optional; website URL is optional (see story 5 — manual path). Other fields may arrive
  pre-filled from extraction (story 3) and must be non-empty before final save.
- Website URL is validated for shape (http/https, hostname) before the extraction step is
  offered; invalid input shows an inline error, not a failed crawl.
- Social media links are collected as plain profile URLs for context only — no OAuth, no
  publishing (v1 is download-only).
- The wizard matches the existing UI conventions (hand-rolled primitives in
  `src/components/ui/`, wizard pattern akin to the calendar wizard).

### 3. AI extracts a draft profile from the website

As a new user, after entering my website URL I can have AI read my site and pre-fill my business
profile so I don't type it all myself.

Acceptance criteria:
- Extraction is triggered explicitly by the user (a "Analyze my website" style action), not
  automatically on keystroke.
- Crawling happens server-side in a Supabase Edge Function (browser CORS forbids client-side
  crawling). The function follows the existing `_shared` pattern: CORS preflight, JWT via
  `requireUser`, JSON responses.
- The crawler fetches the homepage plus a small set of important same-domain pages (e.g. about,
  products/services, pricing, contact — discovered from homepage links), within a page cap and
  overall timeout (see open questions for defaults). Off-domain links are never followed.
- OpenAI extracts a draft covering: mission, products, services, target audience, brand voice,
  unique selling proposition, frequently used messaging, content pillars. Company name and
  industry are also inferred when possible to pre-fill story 2 fields.
- The draft is returned to the wizard and shown field-by-field; nothing is persisted to the
  context at this point.
- Clear progress state while crawling/extracting (this can take tens of seconds), and the user
  can cancel/skip while it runs.
- Failure handling: unreachable site, non-HTML content, timeouts, and JS-only sites that yield no
  meaningful text all produce a friendly error and drop the user into the manual path (story 5)
  with whatever they already typed preserved. A failed crawl never blocks onboarding.
- Re-running extraction (e.g. after fixing a typo in the URL) replaces the un-saved draft; the
  user is warned if they have edited fields that would be overwritten.

### 4. User reviews, edits, and approves before anything is saved

As a new user, I can edit every AI-extracted field and nothing becomes my Company Context until I
explicitly approve it.

Acceptance criteria:
- Every extracted field is editable inline in the wizard; edited values win over extracted ones.
- A single explicit approval action ("Save & finish" style) creates the context: one new
  `context_versions` row (v1 for the account) via the existing versioning path, and
  `business_contexts.current_version_id` points at it.
- Abandoning the wizard (close tab, log out, navigate away) saves nothing; on return the user is
  routed back into onboarding (draft persistence across sessions is not required — see scope).
- The saved version's `change_summary` reflects its origin (e.g. "Initial context created during
  onboarding from acme.com"), so version history on the Context page reads sensibly.
- After approval the user lands in the main app (calendar), and the Context page shows the new
  v1 with all fields populated.

### 5. Manual path without a website

As a new user without a (crawlable) website, I can complete onboarding by filling the fields
manually.

Acceptance criteria:
- The extraction step is skippable; skipping proceeds to the same review/edit form with empty
  AI fields.
- The same approval semantics apply (story 4).

### 6. Existing users and the Context page keep working

As an existing user, my context, version history, and Context page behave exactly as before.

Acceptance criteria:
- Old context versions (which lack any new fields) still load, render, and generate correctly —
  missing fields are treated as empty.
- Saving from the Context page still produces `user_edit` versions with AI change summaries;
  "Learn from my edits" (distill) is unaffected.
- Calendar/wireframe/image generation prompts keep working with both old-shape and new-shape
  context content.

## Scope

In scope (this iteration):
- Onboarding route + wizard UI, routed-to only when no current context version exists.
- One new Edge Function capability: server-side crawl of a user-supplied URL + OpenAI extraction
  returning a draft profile (not persisted).
- Extending the Company Context content shape to carry the new onboarding fields (company name,
  website URL, industry, competitors, social links, USP, messaging, content pillars) and
  surfacing them on the Context page and in generation prompts.
- Approval flow that writes version 1 through the existing context-versioning model.

Out of scope (this iteration):
- Social publishing, OAuth, or any use of social links beyond storing them (v1 is download-only;
  social icons stay disabled with "coming soon"). Video remains "coming soon".
- CSV import of past content (separate feature: `csv-import`).
- Re-crawling / scheduled refresh of the website, change detection, or competitor-site crawling.
- Persisting extraction drafts across sessions or an "extraction history" UI.
- JS rendering / headless-browser crawling; static HTML fetch only.
- SEO keyword research, brand positioning, marketing goals fields (PRD §3 full context shape) —
  only the fields this wizard collects/extracts are added now.
- Migrating or backfilling existing users' contexts to the new field set.

## Data & AI impact

- **Tables:** no new tables required if the extraction draft stays client-side until approval
  (recommended, see open questions). The approved profile lands in the existing
  `context_versions.content` jsonb — the `ContextContent` shape grows new optional fields
  (company name, website URL, industry, competitors, social links, USP, messaging, content
  pillars) alongside the current six. jsonb needs no migration, but the shape must stay in sync
  across `src/lib/types.ts`, `supabase/functions/_shared/context.ts` (`ContextContent`,
  `contextToPrompt`), and the Context page field list. All new fields must be optional so old
  versions remain valid.
- **RLS:** no change if no new tables. Should a draft-persistence table be added later, it needs
  a user-scoped RLS policy like every other table. The crawl function must only ever act for the
  authenticated user (JWT check); it uses the service-role key so it must not accept another
  user's context id.
- **Edge Functions:** one new function (crawl + extract) built on `_shared/` helpers
  (`requireUser`, `chatJSON`, `jsonResponse`/`errorResponse`, CORS). It performs outbound HTTP
  fetches — new behavior for this codebase — and must guard against abuse: same-domain only,
  page and byte caps, timeout, and rejection of private/internal addresses (SSRF), since the
  URL is user-supplied. Saving the approved context reuses the existing `update-context`
  function; if `update-context` needs to accept the new fields, that is a shape change, not a
  behavioral one. One new OpenAI prompt (extraction); `contextToPrompt` output grows, slightly
  enlarging every downstream generation prompt.
- **Context-versioning loop:** onboarding creates v1 through the normal append-only path;
  `change_summary` should identify onboarding as the origin. The `source` check constraint
  currently allows only `user_edit` / `ai_learning` — recommendation is to reuse `user_edit`
  (the user explicitly approved the content) and avoid a migration; adding an `onboarding`
  source value would require a new migration file (see open questions).
- **item_edits loop:** unaffected — it is scoped to calendar items. Edits the user makes to the
  extraction draft before approval are *not* recorded as learning events; the approved version
  itself is the learning artifact. No `item_edits` writes from onboarding.

## Resolved questions (user decisions, 2026-07-06)

1. **Can users skip onboarding entirely?** **No — onboarding is mandatory.** New users (no
   context version) are hard-gated: every route redirects into the wizard until they approve
   their business profile. No "Skip for now" exit, no reminder banner needed.
2. **Crawl limits:** homepage + up to 5 same-domain pages, ~2 MB total HTML, ~25 s overall
   budget, no robots.txt honoring in v1 (single user-initiated fetch of the user's own site),
   no JS rendering. (Default accepted.)
3. **Version `source` for the onboarding save:** reuse `user_edit` with an onboarding-flavored
   `change_summary` — no schema migration. (Default accepted.)
4. **Persist the extraction draft server-side?** No — draft lives in wizard state only;
   extraction is cheap to re-run. (Default accepted.)
5. **Do existing users get the extraction tool too?** Out of scope this iteration; wizard-only.
   The Edge Function must not preclude reuse from the Context page later. (Default accepted.)
