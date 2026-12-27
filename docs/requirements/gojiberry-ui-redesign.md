# Gojiberry-Style UI Redesign and Services Landing Page

Slug: `gojiberry-ui-redesign`. Date: 2026-12-27. Status: scope confirmed by the user, two questions
left for the plan gate.

## Problem / goal

Two requests, in the user's words:

1. "i want complete ui and ux like https://gojiberry.ai/ platform"
2. "also need to update few things on our page that is i want to sell the platform as AI enbaled
   Outcome based Services and not necessarily the SAAS so here companies taking up paid membership of
   the price is dicussed after call booking https://cal.com/prashantnayak/gtm-execution?overlayCalendar=true
   gets acess to assigned experts to take ownership of their GTM strategy end to end."

So: restyle every gtmhero screen in Gojiberry's design language, and reposition the landing page from
self-serve software to a paid membership with assigned experts, sold through a booked call. The
platform is how the work gets done.

**Limit of the evidence:** only Gojiberry's public marketing site was seen (captured 2026-12-27 at
1440px). Its logged-in app is behind a login, and a web search found no description of its layout.
Everything below about in-app screens extends the public style. It is not a copy of, or a claim
about, Gojiberry's app.

This replaces the "Linear / Notion / Vercel" visual direction in `docs/PRD.md`. The PRD's design
principles (user control, never overwrite edits, everything editable) still apply.

## Decisions (user, 2026-12-27)

1. **Restyle every screen.** gtmhero stays a content calendar with its current features.
2. **Extend the public style in the app.** Keep the top navigation and page structure. No screenshots
   of Gojiberry's app are coming.
3. **Landing copy.** The user first chose to keep the existing copy, then asked for the services
   positioning. The new positioning wins where it needs different words. Existing wording stays where
   it still fits, including the headline "Great products don't win. Distributed ones do."

## Reference design language

| Element | Observed on the public site |
|---|---|
| Canvas | White. Hero washed in peach, coral and orange, with faint translucent blocks and thin curved lines |
| Type | Fustat for headings and UI, regular weight, very tight tracking. Inter for grey body text. DM Mono for small labels. All on Google Fonts |
| Primary action | Near-black (`#161616`) button, white text, about 10px radius. Nav CTA has a coral square tile with an arrow |
| Accent | Coral, about `#FF5A54` to `#FF6A3D` (estimated from screenshots) |
| Signature motif | Light grey hairline boxes with small dark L-shaped corner brackets. Little or no shadow |
| Supporting | Pale coral step chips ("1/4", "01"), black ring bullet before section headings, dashed vertical timeline, browser-framed product mock, oversized mono numerals, coral and yellow pills |
| UX | Short plain copy, one obvious action per screen |

## User stories

### 1. Consistent design system
As a user I can move between any two screens and see one coherent product.

- [ ] Headings and UI use Fustat, body uses Inter, small labels and numerals use DM Mono, with
      system fallbacks. Instrument Serif is no longer loaded or used.
- [ ] No violet `brand` colour remains in the interface. (User content is exempt: generated images,
      brand swatches, visual style previews.)
- [ ] Primary buttons are near-black. Coral is reserved for accents, selection and highlights.
- [ ] Cards, panels and dialogs use hairline borders with little or no shadow. Corner brackets mark
      main containers and key callouts, not every nested element, so dense screens stay readable.
- [ ] Buttons, fields, badges, tooltips and dialogs look the same everywhere, including the places
      that currently hand-roll them.
- [ ] Pipeline status, lifecycle stage, priority and job state remain distinguishable from each
      other, and destructive actions remain distinguishable from coral accents.

### 2. Landing page (`/welcome`)
As a company evaluating gtmhero I can understand that a membership gives me assigned experts who own
my GTM strategy end to end, and book a call.

**Positioning and content**
- [ ] The headline is kept. The hero makes clear, without scrolling, that this is an AI-enabled,
      outcome-based GTM service with assigned experts, not only software.
- [ ] A membership section says what is covered: assigned experts, end-to-end ownership of GTM
      strategy, and the gtmhero platform the work runs on.
- [ ] "How it works" shows three steps: book a call, get assigned experts, execution.
- [ ] A browser-framed mock still shows gtmhero's own idea, wireframe and graphic flow, presented as
      how the work gets done.
- [ ] No price, price range or "free" claim appears. The page says pricing is discussed on the call.
- [ ] A short FAQ is included only if every answer uses facts in this document.
- [ ] Nothing is invented: no expert names, headcounts, client logos, testimonials, results,
      guarantees, response times or contract terms. "Outcome-based" is never worded as a promise of a
      specific result.

**Booking a call**
- [ ] The primary CTA everywhere on the page (nav, hero, closing section and any others) books a call
      at exactly `https://cal.com/prashantnayak/gtm-execution?overlayCalendar=true`.
- [ ] It is a plain link that opens a new tab with `rel="noopener"`. There is no embed, script or new
      dependency, and the URL is defined once.
- [ ] The website field, "Draft my GTM plan", "Get started" and "Get started free" are replaced by
      the booking CTA (unconfirmed assumption, see Q1).

**Kept**
- [ ] "Log in" stays in the nav for members, and signed-in visitors still go straight to the app.
- [ ] Style: warm gradient hero, tight headline, bracketed frame around the hero CTA, two-column
      framed cards with step chips, numbered timeline.

### 3. Login, signup and password reset (`/login`, `/reset-password`)
As a user I can sign in, sign up or recover access.

- [ ] Both pages and the forgot-password dialog use the new style, with one primary action each.
- [ ] Email login, signup, Google, mode switch and forgot password still work. Signup is not gated by
      payment.
- [ ] All existing messages and reset states (form, success, invalid or expired link, opened
      without a link) are kept and styled. The reset confirmation still does not reveal whether an
      account exists.

### 4. Onboarding wizard (`/onboarding`)
As a new user I can finish setup one clear step at a time.

- [ ] All five current steps are kept in order: Basics, OpenAI key, Website, Import CSV, Review &
      approve. Each shows its position with a step chip and has one visually dominant action.
      (`CLAUDE.md` says four steps. The code has five.)
- [ ] The code that pre-fills a website saved by the landing page is kept, although under the Q1
      assumption nothing on the landing page saves one any more. Users type it in Basics.
- [ ] Continue stays blocked until an OpenAI key is saved. Skip, back, cancel, re-analyze and the
      overwrite warning behave as today. Analysis never starts without a click, since it spends the
      user's OpenAI credit.
- [ ] The Review step groups its 19 fields under headings. Required fields, and what is still
      missing, are obvious.
- [ ] The gate never fails open: loading and error states never show the app or the wrong page, and
      sign out remains the only way to leave.

### 5. App shell
As a signed-in user I can always see where I am and reach every section.

- [ ] The top navigation is kept and restyled. Calendar, Business Context, Settings, account email
      and Sign out are reachable at every supported width. The active section is marked by more than
      colour.
- [ ] Routes are unchanged and HashRouter is kept.
- [ ] Redirect order is unchanged: signed out, password recovery, status error with Retry,
      onboarding.
- [ ] The gradient appears at most as a subtle accent in the app, never behind dense content.

### 6. Calendar and month wizard (`/`)
As a user I can plan a month and see its progress at a glance.

- [ ] Month navigation, Add item, Plan or Regenerate month, the month goal, progress and all status
      and lifecycle counts are kept.
- [ ] Each post still shows format, title, status, priority, lifecycle and live job state. Today,
      days outside the month and the drop target are clearly marked.
- [ ] Dragging a post to another day keeps its time and records the edit as today.
- [ ] The empty month has one dominant action, "Plan this month". Without a key it stays disabled
      with the current explanation.
- [ ] The month wizard keeps the brief, 1 to 7 posts per week, the regenerate warning, the key
      banner and errors.

### 7. Item drawer
As a user I can take one post from idea to downloaded graphic without losing my place.

- [ ] Layout wireframe and Generated graphics read as numbered stages. The next step is visually
      dominant.
- [ ] All existing controls are kept: visual style picker, reference images, wireframe editing,
      copy warnings with Tighten copy, graphic prompt, alt text, feedback, regenerate, approve,
      gallery and downloads.
- [ ] Job cards keep live status, queue position, cancel, retry and the layout lock with its reason.
- [ ] The carousel panel, video "coming soon" state, post details, create mode, lifecycle controls
      and two-step delete are kept.
- [ ] Publishing icons stay disabled with their "coming soon" tooltips.
- [ ] The ASCII wireframe stays monospaced and aligned, scrolling sideways if needed.

### 8. Business context, CSV import, brand assets and settings (`/context`, `/settings`)
As a user I can review and change what the AI knows about my business.

- [ ] Context fields are grouped under headings, and saving is reachable without scrolling the whole
      form.
- [ ] Every field, colour swatch, visual style, change note, "Learn from my edits", version history
      and "Load into editor" is kept.
- [ ] CSV upload, progress, cancel, retry, per-field review and the import list are kept. Suggested
      changes to existing fields stay unticked by default.
- [ ] Logo upload, rename, mark active, delete, limit and errors work in all three places the panel
      appears.
- [ ] Settings keeps key status, replace, remove with confirmation, and the billing explanation.

### 9. Loading, empty and error states
As a user I always know whether something is loading, empty or broken.

- [ ] Every screen has a styled loading, empty and error state. Empty states say what to do next.
- [ ] A failed load is never shown as empty or successful, and offers Retry. Known cases today: a
      failed calendar load shows "No plan yet", failed version, logo and CSV loads show their empty
      messages, and a failed key check in Settings shows "Key saved".
- [ ] The missing-key banner looks and reads the same everywhere and links to Settings.

### 10. Accessible and usable on a phone
As a user I can use gtmhero with a keyboard, a screen reader, or on a phone.

- [ ] Text meets WCAG AA (4.5:1, or 3:1 for large text), as do meaningful icons and control borders
      (3:1). The observed coral is only about 2.9:1 to 3.1:1 against white, so it cannot be used for
      small text on white or behind small white text. The current light grey helper text (`zinc-400`)
      also fails and must be darkened.
- [ ] Every interactive element has a visible keyboard focus indicator, and icon-only buttons have
      accessible names.
- [ ] Fields are programmatically tied to their labels.
- [ ] Dialogs and the drawer are announced with a title, take and keep focus, close on Escape and
      return focus.
- [ ] With reduced motion on, decorative animation stops and no content stays hidden.
- [ ] At 375px, 768px and 1440px no page scrolls sideways and every action is reachable.
- [ ] At 375px each post's title is readable and opens the drawer. Rescheduling works through the
      date field, since the current drag and drop does not work on touch.
- [ ] Actions that currently appear only on hover (add item on a day, image regenerate and
      download) are available on touch.

## How far a token change carries

Findings for the architect, from the current code:

- **Carries well:** fonts, page background and the accent hue. `brand` classes have about 80 uses
  across 19 files and follow the tokens in `src/index.css`.
- **Does not carry:** `brand-600` is used for primary buttons, links, selected chips, today and
  progress alike. The target splits these into near-black actions and coral accents, so a palette
  swap would give coral buttons with failing contrast. Each use needs a decision.
- **Partly shared:** `Button`, `Field`, `Badge`, `Dialog` and `Tooltip` cover much of the app, but
  there is no shared card, page header, chip, notice, logo or empty state. Those are repeated by
  hand, and neutral `zinc` or `slate` classes and `bg-white` appear in 31 files.
- **Per-screen work regardless:** landing page (largest, new content as well as style), onboarding
  wizard, app shell, month grid, item drawer with its panels, and context page.
- **Status colours** are separate hardcoded maps in `badge.tsx`, `MonthGrid.tsx` and
  `JobStatus.tsx`, and must be kept consistent with each other.

## Scope

**In scope:** all screens and states above, the landing page repositioning, UI copy edits for clarity
in the app, fonts and design tokens, an original gtmhero logo treatment and favicon to match, and
original illustrations built in code.

**Out of scope:**
- Membership billing, payment or access control, and assigning or showing experts inside the app.
- A cal.com embed, or tracking bookings inside gtmhero.
- Leads, outreach, inbox, CRM or any other sales-agent feature.
- Social publishing, video generation, dark mode, and new pages such as pricing or blog.
- Changes to database, Edge Functions, worker, prompts, routes or business rules.
- New services, UI component libraries or animation libraries.
- Changes to AI-generated graphics or the visual style catalog. The redesign is the app's look, not
  the user's brand.

**Constraints:**
- Match the style, not the assets. Do not copy Gojiberry's logo, illustrations, 3D renders, copy,
  customer logos, ratings or testimonials.
- No em dashes in UI copy.
- `npm run lint` and `npm run build` pass. There are no automated UI tests, so QA must walk through
  every existing flow by hand at all three widths, and confirm the booking link opens the right page.

## Data & AI impact

- **Tables, migrations, RLS:** none.
- **Edge Functions, worker, prompts:** none.
- **Context versioning:** unchanged. Saves still go through `update-context`, and versions are never
  mutated.
- **`item_edits` learning loop:** unchanged. Item field edits, drag rescheduling and style picks must
  still go through `useUpdateItem`. Status and job changes are still not recorded as edits.
- **BYOK:** unchanged. The key is never displayed, and missing-key errors still show the banner.

## Open questions

1. **Should the landing page stop promoting self-serve signup?** The new request does not say so
   directly.
   Recommended default (assumed above, unconfirmed): yes. Every main button becomes "Book a call" and
   the website field goes. Anyone can still create an account from the login page, without paying, so
   that is also how new members would get access for now.
2. **Should members still bring their own OpenAI key?** Onboarding requires one and OpenAI bills them
   directly, which may feel odd on top of a paid membership.
   Recommended default: leave it unchanged in this work, and tell prospects on the call. Changing it
   would be a separate feature, since the product deliberately holds no shared key.
