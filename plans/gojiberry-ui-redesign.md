# Plan: Gojiberry-Style UI Redesign and Services Landing Page

Requirements: `docs/requirements/gojiberry-ui-redesign.md`. Date: 2026-12-27.
Frontend only: `src/`, `index.html`, `public/favicon.svg`. No migration, `types.ts`, Edge Function,
worker, prompt, route or dependency change.

## Needs your approval

| # | Point | Built this way unless you object |
|---|---|---|
| **Q1, unconfirmed** | Landing page stops promoting self-serve signup | Every main button is "Book a call". The website field goes. Signup still works from `/login`. To reverse: restore the form in the hero. The website pre-fill code is kept. |
| **Q2, unconfirmed** | Members still bring their own OpenAI key | No change to the product, and the landing page does not mention it. Prospects hear it on the call. |
| A | Landing copy | The exact wording is in "Landing page" below |
| B | "Ideating, creating, posting. One motion across every platform..." | Kept word for word, as you asked, now describing the experts' execution step. The software only downloads graphics, so this is true only if your experts do the posting. Please confirm that they do. |
| C | "Outcome-based" is used but not defined on the page | We have no agreed definition, so the page does not make one up. Send one sentence and it becomes a fifth FAQ answer. |
| D | The mock's sample post, "We killed our roadmap. Revenue doubled." | Shortened to "We killed our roadmap." so it cannot be read as a client result |

## Approach

Put the look into Tailwind tokens and a few shared primitives, then restyle one screen at a time on
top of them. Tokens have semantic names (`ink`, `line`, `coral`), not a new `brand` ramp, because
today's `brand-600` means both "press this" and "this is selected", and the new style separates those.
The old `brand-*` tokens stay until the last step, so half-migrated screens still render. All query
hooks, mutations and handlers stay where they are. Only markup, classes and the load-state branches
listed below change.

Dialogs and the drawer move to the native `<dialog>` element. It gives a focus trap, an inert
background, Escape and focus return without a dependency.

## Design tokens

Defined in `@theme` in `src/index.css`. Ratios computed with the WCAG 2 formula.

### Colour

| Token | Hex | Use |
|---|---|---|
| `ink` | `#161616` | Headings, main text, primary buttons, focus ring, brackets |
| `ink-hover` | `#333336` | Primary button hover |
| `body` | `#5C5C61` | Body text |
| `muted` | `#6B6B70` | Helper text, placeholders, timestamps (replaces `zinc-400`) |
| `line` | `#E6E6E8` | Decorative hairlines only (1.25:1) |
| `control` | `#8A8A90` | Borders of inputs, checkboxes, secondary buttons |
| `canvas` | `#FAFAFA` | Out-of-month days, code, table headers. The page itself is white |
| `sunk` | `#F4F4F5` | Hover fill, neutral pills |
| `coral` | `#FF5A54` | Arrow tile, today, progress arc, active tab bar, decoration |
| `coral-ink` | `#C2321F` | Text and icons in step chips |
| `coral-100` / `coral-50` | `#FFE9E5` / `#FFF5F2` | Step chip fill / selected and drop-target fill |
| `peach`, `apricot`, `blush` | `#FFC9A3`, `#FF9D85`, `#FFE4D6` | Gradient stops only |
| `danger`, `danger-hover`, `danger-bg` | `#B4123A`, `#8F0E2E`, `#FFF0F3` | Destructive actions, errors |
| `warn`, `warn-bg` | `#8A4B00`, `#FFF6DB` | Warnings, wireframe ready |
| `ok`, `ok-bg` | `#0B6B45`, `#EAF8F1` | Success, generated |
| `info`, `info-bg` | `#1D5FA8`, `#EDF5FD` | Approved |
| `busy`, `busy-bg` | `#0F6674`, `#E8F6F8` | Generating, running job (replaces purple) |

| Text or icon | Background: ratio |
|---|---|
| ink | white 18.10, canvas 17.34, sunk 16.46, coral-50 16.89, coral-100 15.54, blush 14.93, peach 12.18, apricot 8.97, coral 5.90 |
| body | white 6.65, canvas 6.37, sunk 6.05, coral-50 6.20, coral-100 5.71, blush 5.48, **peach 4.48 (fails)** |
| muted | white 5.30, canvas 5.08, sunk 4.82, coral-50 4.95, coral-100 4.55, **peach 3.57 (fails)** |
| coral-ink | white 5.57, canvas 5.34, sunk 5.07, coral-50 5.20, coral-100 4.79 |
| white | ink 18.10, ink-hover 12.59, danger 6.80, danger-hover 9.25, ok 6.56, **coral 3.07 (never use for text)** |
| danger / warn / ok / info / busy on white | 6.80 / 6.80 / 6.56 / 6.45 / 6.62 |
| danger / warn / ok / info / busy on own `-bg` | 6.16 / 6.30 / 5.99 / 5.86 / 5.98 |
| control (needs 3) | white 3.43, canvas 3.29, sunk 3.12, coral-50 3.20 |
| coral as a graphic (needs 3) | white 3.07, ink 5.90, **canvas 2.94, coral-50 2.86, coral-100 2.64 (decoration only)** |

Rules that follow:
- Only `ink` text sits on the gradient.
- Selected means an ink border, a `coral-50` fill and a check or `aria-pressed`. Never a coral border alone.
- Text links are ink with an underline, not coral. Destructive actions are crimson with a trash icon and
  a verb, so they cannot be confused with an accent.
- Focus is `outline-2 outline-offset-2 outline-ink`, set once on `:focus-visible` (white on dark surfaces).

### Type

| Utility | Font | Size / line height / tracking / weight |
|---|---|---|
| `type-display` | Fustat | 40px, 52px from `sm`, 68px from `lg` / 1.04 / -0.045em / 400 |
| `type-h1` (landing section, auth) | Fustat | 28px, 36px from `sm` / 1.12 / -0.035em / 400 |
| `type-h2` (app page title) | Fustat | 24px / 1.2 / -0.03em / 500 |
| `type-h3` (card, dialog, drawer title) | Fustat | 18px / 1.3 / -0.02em / 500 |
| `type-label` (chips, eyebrows, numerals) | DM Mono | 12px / 1.4 / 0 / 400 |
| Body: `text-base`, `text-sm`, `text-xs` | Inter | Tailwind defaults. Nothing below 12px except grid job tags at 11px |
| `font-wire` (ASCII wireframe) | System monospace | 12px / 1.6 |

- Define these with `@utility type-*`, not `--text-*` theme tokens. `tailwind-merge` reads an unknown
  `text-h1` as a colour and silently drops it next to `text-ink`.
- **DM Mono must not be used for wireframes.** Its Google Fonts subsets have no box-drawing characters,
  so borders would fall back to another font and misalign.
  `--font-wire: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`.
- Loading: keep the two existing `preconnect` tags in `index.html` and replace the stylesheet URL with
  `https://fonts.googleapis.com/css2?family=Fustat:wght@400..600&family=Inter:opsz,wght@14..32,400..600&family=DM+Mono:wght@400;500&display=swap`.
  `--font-display: "Fustat", ui-sans-serif, system-ui, sans-serif`;
  `--font-mono: "DM Mono", ui-monospace, monospace`; `--font-sans` stays Inter.

### Shape, spacing, motion

- Radii: framed cards and dialogs 0, controls 10px (`--radius-lg: 0.625rem`), notices and inner panels
  6px (`rounded-md`), status pills full. No shadows except the tooltip.
- Spacing on Tailwind's 4px grid. Cards 20px, 24px from `sm`. App sections 24px apart, landing
  sections 80px, 128px from `lg`. App width `max-w-6xl`.
- Controls: 36px default, 32px small, 44px large. Small and icon controls get
  `pointer-coarse:min-h-11`. Inputs are `text-base sm:text-sm`, which stops iOS zooming on focus.
- Under `prefers-reduced-motion: reduce`, a global rule stops animations and transitions, including
  `animate-pulse`. Progress is always also stated in words.
- Brackets are one utility: a single `::before`, no extra DOM.

```css
@utility brackets {
  position: relative;
  &::before {
    content: ""; position: absolute; inset: -1px; pointer-events: none;
    --b: var(--color-ink); --l: 9px; --t: 1.5px;
    background:
      linear-gradient(var(--b) 0 0) 0 0, linear-gradient(var(--b) 0 0) 0 0,
      linear-gradient(var(--b) 0 0) 100% 0, linear-gradient(var(--b) 0 0) 100% 0,
      linear-gradient(var(--b) 0 0) 0 100%, linear-gradient(var(--b) 0 0) 0 100%,
      linear-gradient(var(--b) 0 0) 100% 100%, linear-gradient(var(--b) 0 0) 100% 100%;
    background-size: var(--l) var(--t), var(--t) var(--l);
    background-repeat: no-repeat;
  }
}
```

A bracketed element cannot also be `overflow-hidden`. Put the clip on an inner element.
Brackets go on: hero CTA, landing cards and section headings, auth card, onboarding card, dialogs, the
calendar frame, empty states. Not on: nested cards, notices, list rows, or cards in the context sidebar.

## Shared primitives (`src/components/ui/`)

### Changed

| File | Change |
|---|---|
| `button.tsx` | Variants `primary` (ink), `secondary` (white, `control` border), `ghost`, `danger`, `link` (underlined). Add size `icon`. Classes move to new `button-styles.ts` as `buttonClass({variant, size})`, so `<a>` and `<Link>` can match |
| `field.tsx` | `FieldGroup` creates ids and passes them through context, and `Input`/`Textarea`/`Select` pick up `id` and `aria-describedby`. Existing calls then get tied labels unchanged. New props: `optional`, `required`, `error`, and `group` for non-input children |
| `badge.tsx` | Single source for status, lifecycle and job looks (below). `Badge` gets `tone` |
| `dialog.tsx` | New `ModalSurface({open, onClose, labelledBy, className})` on native `<dialog>`. `Dialog` keeps its props and adds brackets |
| `tooltip.tsx` | Ink, wraps at `max-w-56`, `align?: 'start' \| 'center' \| 'end'`. Today's `nowrap` can push a phone sideways |
| `openai-key-gate-banner.tsx` | Same text and link, built on `Notice tone="warning"` |

`FieldGroup group` renders `role="group"` with `aria-labelledby` and **clears** the id context.
Without that, every input inside `BrandAssetsPanel`, `ColorSwatches` or the "Posts per week" buttons
would get the same id. Those nested inputs need their own `aria-label`.

`ModalSurface` details that are easy to miss:
- Call `showModal()` in `useLayoutEffect` and `close()` in its cleanup, or focus does not return when
  the component unmounts.
- Replace `autoFocus` inside dialogs with `data-autofocus` and focus it after `showModal()`. React's
  `autoFocus` runs first and would become the element that focus returns to.
- Handle `cancel` with `preventDefault()` then `onClose()`, and also listen for `close`, since Chrome
  can force a close on a second Escape.
- Tailwind's reset removes the default centring, so set position and size explicitly.
- Remove the old `window` Escape listeners. Lock page scroll with `html:has(dialog[open])`.

### New

| File | Props | Used by |
|---|---|---|
| `card.tsx` | `title?, icon?, actions?, framed?, className, children` | Context, settings, brand assets, CSV list, tracking header, auth, onboarding |
| `page-header.tsx` | `title: ReactNode, description?, actions?` | Calendar, context, settings |
| `notice.tsx` | `tone: 'info' \| 'success' \| 'warning' \| 'danger' \| 'busy', title?, action?, children` | Key banner, all errors, warnings, progress. Danger uses `role="alert"`, busy and success `role="status"` |
| `states.tsx` | `LoadingState({label?, fullScreen?})`, `EmptyState({icon, title, children, action?})`, `ErrorState({title, onRetry, retrying?, fullScreen?})` | Every screen. `fullScreen` replaces the duplicate gate screens in `AppLayout` and `OnboardingPage` |
| `step-chip.tsx` | `children, icon?` | Landing, onboarding, drawer stages |
| `choice.tsx` | `selected, shape?: 'pill' \| 'square'`, button props. Sets `aria-pressed` | Posts per week, slide tabs, item style picker |
| `logo.tsx` | `Logo({size?: 'sm' \| 'lg'})`, `LogoMark` | Landing nav and footer, app shell, auth, onboarding |

Outside `ui/`:
- `src/components/AuthShell.tsx`, used by login and reset.
- `src/features/onboarding/contextFields.ts`: one grouped field list for onboarding review and the
  context page, replacing two copies.
- `src/lib/links.ts`: `BOOK_CALL_URL`.

**Logo:** original, no berry, chevron or arrow. An ink tile holds a staircase of six square calendar
cells, the top one coral: a plan that climbs. Use the same drawing for `public/favicon.svg`.

```svg
<svg viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#161616"/>
<path fill="#fff" d="M5 21h6v6H5zM13 21h6v6h-6zM21 21h6v6h-6zM13 13h6v6h-6zM21 13h6v6h-6z"/>
<path fill="#FF5A54" d="M21 5h6v6h-6z"/></svg>
```

### Status looks (all in `badge.tsx`; the maps in `MonthGrid` and `JobStatus` are removed)

The four systems differ by shape, not only by colour.

| System | Shape | Values |
|---|---|---|
| Pipeline status | Tinted round pill; the same tint fills the grid chip | Suggested neutral, Approved info, Wireframe ready warn, Generating busy, Generated ok-bg, Downloaded solid ok with white text, Skipped muted with strikethrough |
| Lifecycle | White square tag, `control` border, ink text, coloured dot | Idea hollow ink ring, Draft `#6B6B70`, Generated `#0E7490`, Reviewed `#C2410C`, Approved `#1D5FA8`, Published `#0B6B45`, Archived hollow grey ring with muted text. Solid dots are at least 5:1 on white |
| Job | Icon plus DM Mono tag | Queued neutral with clock, Drafting or Rendering busy with spinner, Failed danger with alert icon |
| Priority | Left bar on the chip, plus words in its accessible name | High 3px ink, Medium 2px `control`, Low none |

The compact grid dot gets a white ring so it reads on any tint, and the stage goes in the chip's
accessible name.

## Where each `brand-*` goes

| File | Current use | Becomes |
|---|---|---|
| `ui/button.tsx` | Primary fill, focus | Ink |
| `ui/field.tsx` | Focus border and ring | Ink outline, `control` border |
| `AppLayout.tsx` | Retry button / logo tile / active nav | `ErrorState` / `Logo` / ink text with coral bar |
| `OnboardingPage.tsx` | Retry | `ErrorState` |
| `OnboardingWizard.tsx` | Logo; links; Globe and sheet icons; analyzing panel; done and current step | `Logo`; ink underline; ink icons; `Notice busy`; coral step bar and `StepChip` |
| `LoginPage.tsx`, `ResetPasswordPage.tsx` | Logo; text links | `AuthShell`; `link` variant |
| `CalendarPage.tsx` | None (uses purple and red) | `Notice busy` and `danger` |
| `MonthGrid.tsx` | Today circle; drop ring | Ink on coral circle; dashed ink outline on `coral-50` |
| `MonthWizard.tsx` | Selected frequency | `Choice` |
| `TrackingHeader.tsx` | Progress arc | Coral on white, with the number always shown |
| `GenerationPanel.tsx` | Slide tabs; wireframe focus | `Choice`; shared focus ring |
| `ItemStylePicker.tsx` | Selected chip; "More styles" | `Choice`; `link` variant |
| `BrandStylesField.tsx` | Selected card; checkbox | Ink border on `coral-50`; ink checkbox |
| `BrandAssetsPanel.tsx` | "Mark active" | `link` variant |
| `CsvUploader.tsx` | Progress panel | `Notice busy` |
| `CsvUploadsList.tsx` | Review, Re-analyze | `link` variant |
| `ContextPage.tsx` | Save feedback; current badge; "Load into editor" | `Notice` success or danger; `Badge` coral tone; `link` variant |
| `SettingsPage.tsx` | Icon tile; links | Neutral icon; ink underline |
| `LandingPage.tsx` | About 25 uses | Rewritten |
| `index.css` | Token definitions | Deleted in the last step |

In all of these, `zinc-400` text becomes `muted`, `zinc-500/600` becomes `body`, `zinc-700+` becomes
`ink`, `zinc-100/200` borders become `line`, and hand-rolled red and amber text becomes `Notice` or
the `FieldGroup` error.

## Landing page (`/welcome`)

`src/pages/LandingPage.tsx` holds composition and copy. `src/features/landing/` holds
`BookCallLink.tsx`, `HeroBackdrop.tsx`, `ProductMock.tsx` and `Artwork.tsx`. Artwork is inline SVG or CSS.

**Bold is proposed page copy.** (kept) means existing wording.

### 1. Nav
- Logo. Links from `md` up: **Membership**, **How it works**, **FAQ**. Right: **Log in** (kept),
  **Book a call** with a coral arrow tile (ink arrow, 5.90:1).
- Clear over the hero, white with a hairline after scrolling. At 375px: logo, Log in, Book a call.
- Section links must be buttons that scroll and move focus. A plain `href="#faq"` changes the
  HashRouter route and shows a blank page.

### 2. Hero
- Peach to apricot to white gradient, translucent squares echoing the logo's cells, two thin curved lines.
- Eyebrow, mono, bracketed: **AI-enabled, outcome-based GTM service**
- H1: **Great products don't win. Distributed ones do.** (kept)
- Sub, in ink: **Assigned experts take ownership of your GTM strategy end to end. The gtmhero platform is how the work gets done, while you get back to building.**
- Bracketed CTA: **Book a call**. Under it: **A paid membership. We discuss pricing on the call.**
- All of this fits without scrolling at 1440x900 and 375x812.

### 3. Product mock
- Browser frame, address bar **gtmhero**, caption **How the work gets done, inside the gtmhero platform**
- Title **Example month · Launch waitlist campaign**. Columns **Idea**, **Wireframe**, **Graphic**. The
  sample graphic says **We killed our roadmap.** Tags: **From your context**, **Wireframe approved**, **Ready to download**.
- Columns stack at 375px. "22 posts drafted" is removed because it reads as a claim.

### 4. Membership
- Heading: **One membership. Experts who own your GTM.**
- Sub: **You are not buying another tool to run. You get people who own the work, and the platform it runs on.**
- Three bracketed two-column cards:

| Chip | Title | Body | Artwork |
|---|---|---|---|
| **1/3** | **Assigned experts** | **Membership gives your company access to assigned experts for your go-to-market.** | Plain figures linked to one company tile. No names, faces or counts |
| **2/3** | **Ownership, end to end** | **Your experts take ownership of your GTM strategy from start to finish, while you keep building.** | One line through strategy, plan and execution |
| **3/3** | **The platform behind the work** | **gtmhero learns your business, plans the month, and turns ideas into wireframes and graphics.** | Small month grid with coral cells |

- CTA on the third card: **Book a call**

### 5. How it works
- Heading: **From first call to execution.** Dashed vertical timeline:
  - **01 Book a call.** **Tell us about your business and what you want from your go-to-market. We discuss the membership and its price on the call.**
  - **02 Get assigned experts.** **Once your company joins, you get access to assigned experts who take ownership of your GTM strategy.**
  - **03 Execution.** **Ideating, creating, posting. One motion across every platform, so marketing keeps happening while you keep building.** (kept, see B)
- CTA: **Book a call**

### 6. Inside the platform
- Heading: **Marketing, reduced to approve.** (kept)
- **Understand** (kept): **AI reads your website and turns it into a living business context: positioning, messaging, pillars. You approve it, and it keeps learning from you.**
- **Plan** (kept): **Set a monthly goal and cadence. Your whole month of content gets drafted at once: ideas, captions, and visuals you approve before anything ships.**
- **Create** (new): **Each graphic starts as a simple wireframe. Once it is approved, gtmhero renders the finished graphic.**

### 7. FAQ
Native `<details>`. Heading: **Before you book.**
- **Is gtmhero software or a service?** **A service, delivered as a paid membership. Assigned experts take ownership of your GTM strategy, and the gtmhero platform is how the work gets done.**
- **How much does it cost?** **We discuss pricing on the call.**
- **How do I get started?** **Book a call. If your company joins as a member, you get access to assigned experts.**
- **I am already a member. Where do I log in?** **Use Log in at the top of this page.**

### 8. Closing
- Bracketed gradient panel, ink text: **Build in public, without doing the publicity.** (kept). CTA: **Book a call**

### 9. Footer
- Logo, Log in, **© {year} gtmhero · Ship the product. We'll ship the story.** (kept)

### Behaviour
- `BookCallLink` is the only consumer of `BOOK_CALL_URL`:
  `https://cal.com/prashantnayak/gtm-execution?overlayCalendar=true`, `target="_blank"`, `rel="noopener"`,
  with screen-reader text "(opens in a new tab)".
- Keep `<Navigate to="/">` for signed-in visitors.
- Delete the typing placeholder and form. Keep `stashLandingWebsite` and `takeLandingWebsite` in
  `utils.ts`, and `LoginPage`'s `mode: 'signup'` state, with a comment that no page sets them for now.
- `Reveal` gets `motion-reduce:opacity-100 motion-reduce:translate-y-0`, so content is never hidden.
- `index.html`: title **gtmhero | AI-enabled GTM service with assigned experts**, plus a meta description
  using the hero sub.

## App screens

### Shell (`AppLayout.tsx`)
- From `md`: one sticky row with logo, tabs, email, Sign out. Active tab: ink medium text and a 2px coral
  bar. `NavLink` already sets `aria-current`.
- Below `md`: two rows, not sticky. Row 1 is logo, truncated email, Sign out icon button with a name.
  Row 2 is Calendar, Business Context, Settings as text, which fits 375px. No hamburger.
- White background. The only gradient is a thin line under the header.

### Auth (`/login`, `/reset-password`)
- `AuthShell`: soft gradient at the top, logo linking to `/welcome`, one bracketed card. H1 follows the
  mode: "Log in to gtmhero", "Create your account", "Set a new password".
- One primary button. Google is secondary. Mode switch and forgot password are links. All messages and the
  four reset states keep their wording, in `Notice`. Add `autoComplete` to email and password fields.

### Onboarding (`OnboardingWizard.tsx`)
- One bracketed card. Above it, `StepChip` "2/5", the step title and a five-part bar, as an `<ol>` with
  `aria-current="step"`. Step names show from `md`. Scroll to the top on step change.

| Step | Dominant action |
|---|---|
| 1 Basics | Continue |
| 2 OpenAI key | Save and validate until a key exists, then Continue. Continue stays disabled before that |
| 3 Website | Analyze my website, or Try again. Skip, Cancel and Back stay secondary. Never automatic |
| 4 Import CSV | Choose CSV file. Skip is secondary |
| 5 Review & approve | Save & finish, in a sticky bar with the missing-field list |

- Review uses `contextFields.ts`. Required fields get a "Required" tag, and missing ones are links that
  focus the field. "Keep this logo" becomes secondary so it does not compete.
- Write the product name as "gtmhero" everywhere. Screens currently mix in "GTM Hero".

Field groups, 19 in total:

| Group | Fields |
|---|---|
| Company | Company name, Website URL, Industry, Business description |
| Audience and offer | Target audience, Products / offerings, USP, Competitors |
| Voice and messaging | Tone, Key messaging, Content pillars, Do's and don'ts |
| Brand look | Brand colors & visual style, with swatches, plus logo (onboarding) or visual styles (context) |
| Channels and past content | Social links, Posting frequency, Historical style notes, topics, CTAs, Seasonality |

### Calendar (`/`)
- `PageHeader`: month name with previous and next, then Add item and Plan or Regenerate. Then
  `TrackingHeader`: ring, status counts, lifecycle counts, month goal.
- **From `md`:** the seven-column grid, bracketed. Chips show format icon, title, job tag and lifecycle
  dot. The add button on each day is always visible. Out-of-month days use `canvas` and `muted` numbers.
- **Below `md`:** new `MonthAgenda.tsx`, a vertical list. Each day of the month has a heading (today
  marked) and a 44px Add button. Empty days are one slim row. Each post is a full-width button: two-line
  title, time, format, priority, status pill, lifecycle tag, job tag. It opens the drawer. Rescheduling is
  through the drawer's date field. Out-of-month days that hold posts are included, so the list never hides
  a post the grid shows.
- Both views are rendered and switched with `hidden md:block` and `md:hidden`. `MonthGrid` keeps its props,
  its `handleDrop` and the shared `relevantJob`; day bucketing moves to a small shared helper.
- Empty month: `EmptyState` with "Plan this month". Without a key the button stays disabled and the key
  banner shows below it, because tooltips are unreachable on touch and disabled buttons.
- `MonthWizard`: content unchanged, `Choice` buttons in a grid that fits 375px.

### Item drawer (`ItemDrawer.tsx`, `GenerationPanel.tsx`, `CarouselPanel.tsx`, `ReferenceImagesPanel.tsx`)
- `ModalSurface`, full width on phones, `max-w-2xl` above. Header: status, lifecycle, theme, title,
  scheduled date and time.
- `StepChip` **1/2 Layout wireframe**: style picker, job card, reference images, wireframe, copy warnings,
  graphic prompt, alt text, feedback. **2/2 Generated graphics** is always shown; before any render it says
  "Approve the wireframe to render the graphic."
- One primary button at a time:

| State | Primary |
|---|---|
| No wireframe, no active job | Generate wireframe |
| Job queued or running | None. The job card leads |
| Job failed | Retry |
| Wireframe, no graphic | Approve and generate graphic |
| Graphic exists | Download. Approving again becomes secondary |

- Wireframe textarea: `font-wire`, `wrap="off"`, sideways scroll inside its box, ink on `canvas`.
- Gallery buttons move from a hover overlay to a visible row under each image, with accessible names.
- Publishing icons: replace `disabled` with `aria-disabled="true"` and no click handler, so the "coming
  soon" tooltip works from the keyboard. Each gets a name.
- Post details keeps its toggle and all controls. Three-column rows stack on phones. When there are unsaved
  edits, a sticky footer shows Save changes. Still `useUpdateItem` with the same payload.
- Carousel, video, create mode and two-step delete keep their behaviour.

### Business context (`/context`) and CSV
- Two columns from `lg`: grouped form, then version history, brand assets, CSV import, imported CSVs. Below
  `lg` the sidebar follows the form.
- Sticky bar at the bottom of the form: note field, Save new version, Learn from my edits, result message.
- CSV review stays per field, suggested changes still unticked. Checkboxes get names and `accent-ink`.

### Settings (`/settings`)
- Single column: API key card, then brand assets. Status, replace, remove with confirmation and billing text
  are kept.

## Failed-load fixes

Rule for every query: no data and an error shows `ErrorState` with Retry. **Data plus a failed refresh
keeps the data** and adds a small notice, because TanStack Query reports both as `isError`.

| Where | Today | Fix |
|---|---|---|
| Calendar | "No plan yet". Planning from there could overwrite an existing month | `ErrorState`; hide Plan, Regenerate and Add item until the calendar loads |
| Items | Empty grid while loading or after failure | Loading and error states |
| Live jobs | Silent | Notice with Retry; the grid stays |
| Drawer generations, both panels | Looks like nothing was generated, and offers a paid regenerate | Loading, then `ErrorState`; generation hidden until loaded |
| Reference images | Looks empty | Error with Retry; uploads disabled |
| Generated image links | "Loading…" forever | Per-image error with Retry |
| Brand styles in the picker | Locked with no reason | Reason with Retry |
| Context versions | "No versions yet", and a blank form that can be saved over the real context | `ErrorState`; form and Save unavailable until loaded |
| Logos | "No logos yet". Saving context then also **clears the saved logo** | Error with Retry. While logos are not loaded, save the loaded version's own `logo_asset_id` |
| CSV uploads | "No CSVs imported yet" | Error with Retry |
| Settings key check | "Key saved" | `ErrorState`; no status claimed |
| Onboarding key check | Shows the key form | Error with Retry; Continue still blocked |
| Onboarding gate, offline | A paused query is neither loading nor failed, so the app or wizard shows | In `AppLayout` and `OnboardingPage`, use `session && contextVersion.isPending` instead of `isLoading`. Redirect order unchanged |

The last row was found while planning: TanStack Query v5 pauses fetches when offline, and `isLoading` is
false while paused. It breaks the "never fail open" rule in `CLAUDE.md`, so it is included.

## Implementation order

Every step ends with `npm run build` and `npm run lint` passing. Steps 1 to 3 land in order. After that,
4, 5, 6, 7, 8 and 9 touch separate files and can be done in any order or in parallel.

0. **Baseline.** Screenshot every screen at 375, 768 and 1440. Today's lint has 3 fast-refresh warnings
   and no errors.
1. **Tokens.** `index.css`, `index.html` fonts, favicon. Keep `brand-*` and drop only Instrument Serif's
   font link; its token goes in step 10.
2. **Primitives.** Changed and new `ui/` files, `contextFields.ts`, `links.ts`. Point `MonthGrid` and
   `JobStatus` at the shared status looks. Check every existing dialog still opens, closes and returns focus.
3. **Shared panels.** `BrandAssetsPanel`, `ColorSwatches`, `LogoCandidateCard`, `CsvUploader`,
   `CsvUploadsList`, with their load fixes. Several screens use these.
4. **Shell and gate.** `AppLayout`, `OnboardingPage`, offline fix.
5. **Auth.** `AuthShell`, `LoginPage`, `ResetPasswordPage`.
6. **Landing.** `LandingPage`, `features/landing/*`. Start only once the copy is approved.
7. **Calendar and drawer.** (a) `CalendarPage`, `MonthGrid`, `MonthAgenda`, `TrackingHeader`,
   `MonthWizard`. (b) `ItemDrawer`, `GenerationPanel`, `CarouselPanel`, `ReferenceImagesPanel`,
   `ItemStylePicker`, `JobStatus`.
8. **Onboarding wizard.**
9. **Context and settings.** `ContextPage`, `SettingsPage`, `BrandStylesField`, `CsvSuggestionReview`.
10. **Cleanup.** Delete `brand-*` tokens and unused keyframes. Run the greps below.
11. **QA** at all three widths, report in `docs/qa/gojiberry-ui-redesign.md`.

Docs to update separately, with your agreement: `CLAUDE.md` says onboarding has four steps (it has five),
and `docs/PRD.md` still names the old visual direction.

## Verification

**Commands**
```sh
npm run build && npm run lint
grep -rnE 'brand-[0-9]+|Instrument|(violet|purple)-[0-9]' src index.html   # nothing
grep -rnE 'text-zinc-(300|400)|slate-' src                                  # nothing
grep -rn 'cal.com' src index.html                                           # one line, links.ts
git diff -U0 -- src index.html | grep '^+' | grep '—'                       # no new em dashes
git diff --stat -- supabase worker package.json package-lock.json           # empty
```
Tailwind does not fail the build on unknown classes, so the greps and screenshots matter.

**Screenshots.** Run the local stack as in the `run` skill, with `npm run worker:stub` so no real key is
used. Drive Chrome from a throwaway script outside the repo, adding no dependency. At 375x812, 768x1024
and 1440x900 capture landing, login (both modes, forgot dialog), reset (four states), onboarding (five
steps), calendar (loading, empty, planned, failed), month wizard, drawer (each state in its table,
carousel, video, create), context, CSV review, settings (key, no key, failed). Use reduced motion for
full-page landing shots. On each page assert
`document.documentElement.scrollWidth <= window.innerWidth`.

**Failed loads.** Block each REST request in DevTools (`calendars`, `calendar_items`, `item_generations`,
`generation_jobs`, `context_versions`, `brand_logos`, `csv_uploads`, `openai_keys`, `business_contexts`),
check the error, then unblock and Retry. Repeat the gate check with the network offline.

**Regression checks**

| Behaviour | Pass |
|---|---|
| Drag and drop | Post moves day, time unchanged, one `scheduled_at` row in `item_edits` |
| `item_edits` | Title, caption, date and style edits write rows. Status and lifecycle changes write none |
| Onboarding gate | New user reaches only `/onboarding`; no context never shows the app; recovery goes to `/reset-password` first; finished users bounce to `/` |
| Job status | Queued, running, done and failed update live in grid, agenda and drawer. Cancel, retry, position and layout lock work |
| Key gating | No key: Plan disabled with a reason, same banner everywhere, onboarding Continue blocked |
| Context save | New version created, "No changes to save" still appears, logo and visual styles survive |
| Landing | Every booking link opens the exact URL in a new tab; Log in works; signed-in visitors go to `/`; section buttons do not change the route |
| Dialogs | Tab stays inside, Escape closes, focus returns to the opener, screen reader reads the title |
| Downloads | PNG, ZIP and carousel text still download and mark the post downloaded |

## Risks

- **Focus and Escape** change with native `<dialog>`. Tested in step 2, before any screen depends on it.
- **Drawer size.** It is the densest screen. Handlers are not edited, so logic problems show up as a diff
  outside markup.
- **Claims.** The page now sells a service, so B, C and all the copy need the owner's eye before launch.
- **Similarity.** Layout motifs follow Gojiberry as asked. Logo, artwork and words are original.
- **Existing gap, not fixed:** a post whose date is moved well outside the month disappears from the grid,
  and will from the agenda too.

## Deviations

Built on 2026-12-27: steps 0 to 5, 7 and 9. **Held on purpose:** step 6 (landing), step 8 (onboarding
wizard) and step 10 (cleanup), because the free strategy flow will change both screens.

- **Old tokens and fonts stay for now.** `brand-*`, `--font-display` (Instrument Serif) and its font link
  are still loaded, because the landing page uses them. The new heading font is `--font-heading`, not
  `--font-display`. Step 10 removes the old ones.
- **Two one-word edits outside scope.** `LandingPage`: the wireframe sample uses `font-wire`, since DM Mono
  has no box-drawing characters. `OnboardingWizard`: the logo `FieldGroup` has `group`, or its nested
  inputs would share one id.
- **Not done, belongs to step 8:** the onboarding key check still shows the key form when its load fails,
  the wizard still overflows at 375px, still says "GTM Hero", and does not use `contextFields.ts` yet.
- **`badge-styles.ts` is new.** The status maps moved out of `badge.tsx`, like `button-styles.ts`. This
  also clears two of the three fast-refresh lint warnings. `JobChip` became `JobTag` in `badge.tsx`.
- **`links.ts` is unused** until the landing page is built.
- **`Notice` has an extra `neutral` tone** for queued jobs and the layout lock.
- **The image job card sits in stage 2**, beside the graphic it is about, not in stage 1.
- **A failed wireframe job on a post that already has a wireframe** keeps a secondary Retry. "Approve" stays
  the primary button.
- **Failed refresh of the onboarding gate** keeps the last confirmed answer. Before, it replaced the whole
  app with the error screen. An unknown answer still blocks.
- **The empty month shows one "Plan this month" button**, not a second one in the header.
- **Headings have 0.08em word spacing.** Fustat's spaces nearly close up at the planned tracking.
- **"Remove key" on the Settings page is a white button with crimson text.** The confirmation button is solid
  crimson.
- **Create mode says that only date, time and title are saved**, because that is what the existing code does
  with the other fields. That gap is not fixed here.

## Visual direction change (2026-12-27)

The user said the result looked like an exact copy of Gojiberry and pointed again to gatherhq.com. The look was replaced;
structure, behaviour and copy stay. This section overrides the colour, type and shape sections above.

- Warm paper page, white sheets, ink actions and one marigold accent. No gradients, corner brackets, coral or arrow tiles.
- Inter Tight for headings, Inter for the rest, small uppercase labels. Fustat and DM Mono are gone.
- Tokens are in `src/index.css`: `accent*` replaces `coral*`, `paper` and `band` are new, and `panel` replaces `brackets`.
  Marigold is a fill only, with ink on top. Text uses `accent-ink`.
- Landing page, simplified after the user called the first version clumsy: a plain hero, then one interactive showcase
  (`Showcase`) for strategy, execution and improvement in place of three long sections. One paper background and one dark closing.
- Motion: shared `animate-*` and `nudge`, `draw`, `smooth` utilities in `src/index.css`. Entrances run once. The showcase moves on by
  itself only on wide screens, holds on hover or focus, stops when a part is picked and has a Pause button. All of it is off for
  people who prefer reduced motion.
