# Free GTM Strategy from a Website

Slug: `free-gtm-strategy`. Date: 2026-12-27. Status: scope confirmed by the user, no open questions.

## Problem / goal

In the user's words:

> "also the immediate free thing that my initial users can do is just put their website and get
> detailed gtm strategy planned with option to setupemail reminder as accountability partner at end,
> or upsell my services to take up on their execution by booking a call. go read good articles and
> reddit posts whatever comes to you and create this feature super helpfulfor people. and at end i
> think the link can help them to go specific execution pages and since i know most of them will need
> social media content creation lets keep it our part of our webste redirecting them to content
> creation tool that we have already built up just the user onboard makes more logical and
> digestible."

So: a visitor enters a website, answers a few questions and gets a strategy good enough to act on
this week, with no account. Then they choose: get weekly check-ins, book a call, or do it themselves.
Choosing the content tool should feel like continuing, not starting again.

## Decisions (user, 2026-12-27)

1. **The owner pays for this tool's AI**, with one OpenAI key used only here, per-visitor limits and a
   daily cap. This is a narrow exception to the BYOK rule. The key is never a fallback for any member
   feature.
2. **Resend sends the check-in emails.** It is an approved new service.
3. **What members' experts do**, verbatim: "its not only experts posting, expert analysing and
   reitareting on what strategy works and doublw downing on it ensuring goals to achieve". Recorded
   as: experts post, analyse what works, iterate and double down on it, working towards the member's
   goals. "Ensuring" must not become a public guarantee of results.
4. **Limits:** 30 strategies a day in total and 2 per visitor, changeable without a code change, and
   reviewed once QA has measured the cost.
5. **Leads only by opt-in.** The owner can follow up only with visitors who tick a separate box. For
   everyone else the owner sees daily totals only.
6. **Other channels** get steps, a checklist and drafts inside the strategy. The content tool is the
   only execution page at launch.

## What the research supports

| Source | How it was read | What we take from it |
|---|---|---|
| [Entrepreneur, contributed opinion by an agency CEO](https://www.entrepreneur.com/building-a-business/marketing/why-your-ai-generated-marketing-strategy-looks-great-on-paper-but-fails-in-practice) | Article | AI plans fail when they lack business context and recommend everything. Make choices, say what not to do, tie work to resources, an owner and 30/60/90-day metrics. Its better example uses two channels, not five |
| GTM template roundups | Search summaries only | Common parts: ideal customer, positioning, value proposition, channels, pricing, metrics. One segment and one main channel for 90 days. Test several messages |
| Founder accounts (Supademo, PostKing, Quo, Indie Hackers) | Search summaries only. Self-reported, partly promotional | Early customers came from manual founder-led work, helping in communities before pitching, and free hands-on offers |
| Gail Matthews, Dominican University summary | In full | 149 of 267 recruits finished. The group with written goals, action commitments and weekly reports to a friend rated its own achievement highest after 4 weeks (7.6, against 4.28 for unwritten goals) |
| Comparable free tools | Looked at | Several show a result without an email and ask only for more depth. No conversion data found |

**Limits.** Reddit and the Indie Hackers posts could not be opened, so nothing here is drawn from
reading Reddit. The Matthews figures are self-rated, from a small study reported elsewhere as not peer
reviewed. Reports went to a friend, not software, and were combined with other steps, so their own
effect is unknown. It supports asking for a progress reply instead of only sending a nudge. **It must
not be used for any claim in the product or marketing.**

## Flow

1. **Landing hero:** website field, "Get my free GTM strategy".
2. **Four quick questions**, answered while the site is being read.
3. **Visible progress**, then the **full strategy** on its own private page.
4. **Three next steps** at the end: weekly check-ins, book a call, or do it yourself.
5. **Do it yourself, social content:** sign up, confirm the carried-over business details, add an
   OpenAI key, approve, then plan the first month.

## User stories: first release

### 1. Start with only a website
As a founder I can enter my website and answer a few quick questions without an account.

- [ ] The hero accepts `example.com` or a full URL. Invalid input gets an inline message and nothing
      is submitted.
- [ ] There are at most four questions, only on things a website cannot answer:

| Question | Answer |
|---|---|
| What matters most in the next 90 days? | Choices, such as first customers, more leads, a launch |
| How many paying customers do you have today? | Ranges, including none |
| How much time and money can you put in? | Hours per week, monthly budget range, including zero |
| What have you tried, and what happened? | Optional short text |

- [ ] Each question can be skipped or answered "Not sure". The strategy then states the assumption
      it made.
- [ ] No account, email, card or API key is requested at any point before the full strategy is shown.
- [ ] Next to the final button, one line says the site text and answers are sent to OpenAI to write
      the strategy, with a link to the privacy page.

### 2. Know what is happening while I wait
As a visitor I can see honest progress and not lose my place.

- [ ] Progress shows real stages (reading your site, choosing your focus, writing your first week), not
      an invented percentage. Stage changes are announced to screen readers.
- [ ] Refreshing or returning in the same browser resumes the same run. It never starts a second
      paid run.
- [ ] If the site is unreachable, blocked, or needs JavaScript to show text (the current crawler reads
      static HTML only), the visitor is told so and can describe the business in 2 to 4 sentences
      instead. Their answers are kept, and the strategy is marked as based on that description.
- [ ] If the AI step fails, the page says so, keeps all input and offers Try again. No partial or
      placeholder strategy is ever shown as finished.

### 3. Get a strategy that is about my business
As a founder I get clear choices I can act on, not a list of everything marketing could be.

Every strategy contains, in this order:

- [ ] **The short version:** who to focus on, the main channel, and the one thing to do first.
- [ ] **What we understood:** company, offer, audience and tone, all editable. Anything taken from the
      site shows its source page. Anything else is labelled "Assumption".
- [ ] **One priority customer segment**, with why it comes first and where to look for them.
- [ ] **Positioning:** one statement, plus three message options to test, each with the reason
      someone would care.
- [ ] **One or two main channels**, never more, with reasons tied to the segment, the answers and the
      stated hours and budget.
- [ ] **Not now:** at least three tempting options to leave alone, each with a reason and what would
      make it worth revisiting.
- [ ] **30/60/90-day plan:** each phase has one goal, a few actions, who does them (default "You"),
      and what must be true to move on.
- [ ] **First week:** 3 to 7 tasks, each with a time estimate and a clear finish line. The total does
      not exceed the hours stated. If hours were skipped, the assumed number is shown.
- [ ] **At least two ready-to-use drafts** for the main channel, each with a Copy button. Unknown
      details appear as clear blanks such as `[customer name]`.
- [ ] **Metrics:** 3 to 5 numbers the founder can count themselves, with a target labelled as a
      starting guess, and a signal for when to change course, such as "after 30 conversations with no
      second call, change the message before the channel".
- [ ] Pricing advice appears only as a question to test, unless the site shows prices.

Advice quality:

- [ ] When there are few or no customers, the first 30 days favour direct, manual work over ads or
      volume publishing. Community advice says to follow the rules and help before pitching.
- [ ] Social content is recommended as a main channel only when it fits. The tool must not favour it,
      or the paid service, because gtmhero sells them.

**Truthfulness, testable:**

- [ ] No invented facts, customers, results, statistics, benchmarks or competitors. A competitor is
      named only if the site or the visitor named it.
- [ ] Every statement labelled as coming from the site can be found on the page it cites. The check
      runs on each strategy before it is shown. Statements that fail are removed or relabelled.
- [ ] The tool does no live research and does not imply that it did. A named community, publication or
      event is marked "check this exists and allows it".
- [ ] It never promises results.

**Specificity, testable:** QA runs 10 real sites across at least 5 business types, including two in
the same category, one with very little text and one not in English.

- [ ] The segment, the positioning, one draft and the first-week list each refer to something particular
      to that company's site or answers.
- [ ] With the company name hidden, a reviewer can match each strategy to its site in at least 9 of
      10 cases, and the two same-category strategies are not interchangeable.
- [ ] Changing only the stated hours, budget or customer count changes the plan in a sensible way.

### 4. Correct it, keep it, delete it
As a founder I can fix what the tool got wrong and come back later.

- [ ] Editing "What we understood" offers "Update my strategy". Up to two updates are allowed per
      strategy, and the remaining number is shown. The old version stays until the new one is ready.
- [ ] The strategy has a private, unguessable link (at least 128 bits of randomness), with Copy link.
      The page says that anyone with the link can view, change or delete it.
- [ ] The strategy can be printed or saved as PDF from the browser without losing content.
- [ ] The page shows its expiry date: 120 days after creation, extended if needed to 14 days after the
      last check-in.
- [ ] "Delete my strategy" asks once, then permanently removes the strategy, answers, edits, check-ins,
      any follow-up opt-in and email address. The link then shows the same "not available" page as an
      unknown or expired link, with a way to start again.

### 5. Choose what happens next
As a founder I finish with three clear ways forward.

- [ ] The three options appear after the strategy and are reachable from the top of the page. None
      blocks the strategy, opens as a pop-up or locks part of it.
- [ ] **Weekly check-ins:** see story 6.
- [ ] **Have experts do it:** explains the service using decision 3, says price is discussed on the
      call, and opens exactly
      `https://cal.com/prashantnayak/gtm-execution?overlayCalendar=true` in a new tab, through the
      same shared link as the landing page.
- [ ] It suggests having the strategy link ready for the call. Nothing is shared automatically.
- [ ] **Do it yourself:** links to execution help for the channels in this strategy.

**Execution pages at launch:**

| Channel | At launch |
|---|---|
| Social content | Links to the existing content tool, through signup |
| Any other channel | A "How to do this" section inside the strategy: steps, checklist and drafts. No separate page, no link to something unbuilt and no "coming soon" page |

- [ ] The content tool is always offered. If social is not a main channel, or is under "Not now", the
      page says so and presents it as support, not the priority.
- [ ] The content tool is described as it is: it plans and creates posts and graphics to download. It
      does not post them.

**Follow-up opt-in (leads):**

- [ ] Near the booking option, a visitor can enter an email and tick a box that starts **unticked**.
      Proposed wording: "Share my email and this strategy, including my answers, with gtmhero so
      someone can contact me about help with my go-to-market. I can stop this at any time."
- [ ] It is optional and separate from check-ins. Neither choice ticks, requires or implies the other,
      and ignoring it changes nothing in the strategy. Booking a call does not count as opting in.
- [ ] Without the tick and a button press, nothing is shared or stored, including a typed email.
- [ ] **Stored on opt-in:** email, website, the strategy and answers it refers to, the time, and the
      exact consent wording shown. Nothing else.
- [ ] The address is marked "unconfirmed" unless it was confirmed for check-ins on the same strategy, as
      someone may type another person's email. The form never reveals whether an address is known.
- [ ] **Withdrawal:** the strategy page shows that sharing is on, with "Stop sharing". That deletes the
      opt-in record and its email at once and keeps the strategy.
- [ ] Unsubscribing from check-ins does not stop sharing, or the reverse. When both are on, the
      unsubscribe page says so and offers to stop both.
- [ ] The opt-in is deleted with the strategy, whether the visitor deletes it or it expires.
- [ ] **How the owner sees leads:** one read-only list in the Supabase dashboard, holding opted-in
      visitors only: date, email, confirmed or not, website, and the strategy as readable text. There is
      no admin screen, export, notification email or CRM. The private link is not included, since it
      also allows changes and deletion.
- [ ] A withdrawn, deleted or expired lead disappears from that list. The owner checks it just before
      contacting anyone and does not keep a separate copy.
- [ ] Daily totals are in a separate list with no websites, emails or answers.

### 6. Weekly email check-ins
As a founder I can be asked each week whether I did the one thing I committed to.

- [ ] The visitor enters an email and picks a weekday. The page says what they will get, how often and
      when it ends. Consent covers check-ins only, not newsletters, sales email or the follow-up opt-in
      in story 5.
- [ ] **Double opt-in:** nothing but one confirmation email is sent until they confirm. Confirming needs
      a button press on the page, because mail scanners open links by themselves.
- [ ] The confirmation email uses fixed wording, with no text from the visitor, website or AI, so the
      form cannot be used to send a stranger someone else's message. An address can receive at most one
      confirmation per 24 hours, and the form never reveals whether an address is already registered.
- [ ] Each weekly email has exactly one commitment, taken from the strategy, and asks "Did you do it?"
      with **Done** and **Not yet**. Either opens a page where one button records the answer. No login.
- [ ] After "Done" the page shows the next commitment, and the visitor can swap it for another from the
      plan. After "Not yet" they can keep it or choose a smaller one. Wording is never shaming.
- [ ] The strategy page shows a simple history: done, not yet, no answer.
- [ ] Emails stop after 12 check-ins, or after 3 unanswered in a row, with the last email saying so. They
      also stop if the address bounces or reports spam.
- [ ] Every email has an unsubscribe link needing no login and supports the mail app's own one-click
      unsubscribe. No further check-in is sent after it.
- [ ] Unsubscribing deletes the check-in email address and keeps the strategy. Unconfirmed addresses are
      deleted after 7 days.
- [ ] Emails are readable as plain text, name the sender, and may contain one quiet booking link below
      the check-in. No open tracking.
- [ ] Check-ins do not call AI, so they add no AI cost.
- [ ] If email is not configured or is failing, the option is hidden or says so. The rest of the
      tool still works, so launch does not have to wait for Resend.

### 7. Continue into the content tool
As a founder I can carry my strategy into gtmhero without typing it again.

- [ ] "Create my social content" goes to signup, and the page explains the next steps: create an
      account, check your details, add an OpenAI key, approve.
- [ ] It says **before signup**, in plain words, that the strategy was free because gtmhero paid for the
      AI, while the content tool uses the visitor's own OpenAI account, which OpenAI bills directly.
- [ ] After signup, onboarding is prefilled from the strategy, including the visitor's corrections. This
      survives email confirmation in the same browser. On another device, opening the private link
      while signed in offers the same choice.
- [ ] With a carried strategy there are three steps instead of five:

| Step | Content |
|---|---|
| 1. Your business | "Continuing from your GTM strategy." Company and website, already filled |
| 2. OpenAI key | Still mandatory and still blocks Continue. Says why, what it is used for, who bills it and how to get one |
| 3. Review and approve | Prefilled fields. Required and assumed ones come first, optional ones are collapsed |

- [ ] Website analysis is not repeated, since that would charge the user for work already done.
      "Re-analyze website" stays available in Review, for example to find a logo. CSV import becomes an
      optional link there and remains in Business Context.
- [ ] Nothing is saved to the business context until the user approves. Assumptions stay labelled until
      then, and empty required fields still block approval.
- [ ] The onboarding gate is unchanged and never fails open. Users without a strategy keep the current
      five steps.
- [ ] If the strategy has expired or cannot be loaded, onboarding says so and continues with the normal
      steps.
- [ ] A signed-in user who already has a business context goes to the calendar. Their context is
      never overwritten or silently changed.

### 8. Usable by everyone
- [ ] All pages work at 375px, 768px and 1440px without sideways scrolling, and by keyboard and screen
      reader, meeting the redesign's WCAG AA and reduced-motion rules.
- [ ] On a phone the strategy has a section menu, and the first week is reachable in one tap.
- [ ] The strategy, emails and UI contain no em dashes.

## Abuse, cost and safety

- [ ] **Key isolation.** The key is a server-side secret with its own name, readable only by this
      tool. With the key set, a member without their own key still gets `no_openai_key` from every
      member feature. This needs an explicit test.
- [ ] **Limits, changeable without a code change:** 2 new strategies per visitor per 24 hours, 1 running
      at a time, 30 per day in total. Concurrent requests cannot exceed the cap. Updates and AI retries
      count towards the daily total. The numbers are reviewed once QA has measured the cost.
- [ ] **Limits are checked before** any crawl or AI call, and input length is capped.
- [ ] **Cap reached:** the page says today's free strategies are used up and when more open. It keeps
      the input in the browser, offers a booked call, and shows a fixed starter checklist clearly marked
      as not personalised. It never asks the visitor for an API key.
- [ ] **Caching.** The crawled public text of a site may be reused for 7 days. One visitor's answers,
      edits or strategy are **never** shown to another who enters the same site.
- [ ] **Bot protection** uses the existing stack: a hidden trap field, server-side timing checks and the
      limits above. This will not stop a determined attacker, so the daily cap is the real protection. A
      CAPTCHA service would need separate approval.
- [ ] **Spending backstop.** The owner's key belongs to its own OpenAI project with a spending limit or
      limited prepaid credit. Cost per strategy is measured on the 10 QA sites before launch.
- [ ] **SSRF.** The guard in `extract-website/crawl.ts` is reused, not copied or relaxed, for the input,
      every redirect and every discovered link.
- [ ] **Known gap for the architect:** the guard checks DNS, then `fetch` looks the name up again, so a
      hostile domain could change its answer in between. The function is about to become public, so this
      must be closed or explicitly assessed.
- [ ] **Prompt injection.** Website text and answers are treated as data, never instructions. No secret
      or other visitor's data is in the prompt. Output must match the expected structure and is shown
      as plain text. The only links allowed are to the submitted site and gtmhero's own. QA includes a
      page that tries to change the output, add a link and reveal the instructions.
- [ ] Businesses that are clearly illegal or harmful get a polite refusal.

## Privacy

| Data | Kept for |
|---|---|
| Answers, edits, strategy | 120 days, extended to 14 days after the last check-in, or until deleted |
| Crawled public site text | 7 days |
| Check-in email address, chosen day | Until unsubscribe, deletion, or 14 days after the last check-in |
| Unconfirmed check-in email address | 7 days |
| Follow-up opt-in: email, website, time, consent wording | Until "Stop sharing", deletion, or the strategy expires |
| Visitor identifier for limits (keyed hash, never a raw IP address) | 48 hours |
| Daily totals (started, finished, failed, check-ins confirmed, follow-up opt-ins, AI usage), no personal data | No limit |

- [ ] Expired data is actually deleted on a schedule, not only hidden.
- [ ] A short privacy page covers this table, OpenAI, Resend, Supabase, and how to ask for deletion. None
      exists today.
- [ ] The privacy page explains the follow-up opt-in: it is optional, what is shared, who sees it, what it
      is used for, how to stop, and that emails already exchanged sit in the owner's mailbox and are
      deleted on request through the contact address.
- [ ] The privacy page does not claim that nobody can access other strategies. The owner administers the
      database, so it says that only opted-in details are viewed or used for follow-up.
- [ ] Websites, answers, emails and private links are not written to logs.

## Scope

**First release**, in two parts that can ship separately:
1. Stories 1 to 5, 7 and 8, with the safeguards, the privacy page and the landing changes.
2. Story 6, once the Resend domain is verified.

The follow-up opt-in is in part 1, since it needs no email service.

**Later, if people use it:**
- Dedicated execution pages for other channels, starting with whichever is recommended most.
- Prefilling the first month's goal and themes from the strategy.
- Check-in progress feeding a revised strategy, calendar reminders, languages other than English.
- Saving strategies to an account, or updating an existing business context from one.

**Out of scope:** paid plans, live market or competitor research, embedding cal.com, sending outreach,
social publishing, video, a lead CRM or admin screen, newsletters, and changes to how member AI features
are billed.

## Changes to the redesign

These replace parts of `gojiberry-ui-redesign.md` (requirements and plan). The rest stands.

| Redesign item | Now |
|---|---|
| Hero's main action is "Book a call", website field removed (Q1) | Website field returns with "Get my free GTM strategy". "Book a call" is a clear second action in the hero |
| Booking is the primary CTA everywhere | Booking stays in the nav, membership section and closing. The closing also offers the free strategy |
| No "free" claim anywhere | "Free" may describe only the strategy. Membership price is still discussed on the call |
| Page explains the service only | The hero must make both clear without scrolling: a free strategy now, and experts who can execute it. One short section shows what the strategy contains, using a labelled example |
| "How it works" steps | They still describe membership. The free strategy is presented as an optional start |
| Plan item B, "Ideating, creating, posting..." | Resolved. Line stays. Add that experts post, analyse what works, then iterate and double down on it, working towards your goals |
| Plan item C, "outcome-based" undefined | There is now a basis. Proposed FAQ: "**What does outcome-based mean?** We organise the work around your goals, not a number of posts. Your experts look at what works, improve it and do more of it. We cannot guarantee specific results." The user should approve this wording |
| Onboarding always has five steps | Five without a strategy, three with one |
| No new routes, frontend only | Still true of the redesign. This feature owns the new pages and backend work |
| Landing build can follow copy approval | Should wait for this feature's plan. Other redesign steps are unaffected |

The hero form must no longer send visitors straight to signup, as the current one does. Strategy pages
must open for signed-out and signed-in visitors, outside the onboarding gate.

## Data & AI impact

- **New data:** strategies with answers and versions, check-in subscriptions and responses, follow-up
  opt-ins, cached site text, usage counters. The architect decides the tables.
- **RLS:** these rows have no owning user. RLS is enabled with **no** policies for `anon` or
  `authenticated`, and access goes only through server code that checks the private link. Lists can never
  be read from the browser, and that includes the owner's lead list and daily totals, which are
  dashboard only. This is a deliberate variation on "every table needs an RLS policy scoped to the owning
  user".
- **Edge Functions and prompts:** new public functions, a new strategy prompt and a scheduled email job.
  All AI calls still use the shared helpers, so the no-dash rule applies. Reading a site (60-second
  budget today) plus writing the strategy may outlast one request, so the architect must plan for that.
- **`extract-website`:** member behaviour stays the same. Only its crawler is shared.
- **Context versioning:** unchanged. Approval creates version 1 through `update-context` with
  `source: 'user_edit'`, and the change note says it came from the free strategy. Existing versions
  are never mutated. `ContextContent` already covers company, offerings, audience, tone,
  positioning, messages and pillars, so no new field is expected.
- **`item_edits`:** unchanged. Edits to a strategy are not item edits.
- **`CLAUDE.md` must be updated when this ships**, with the user's agreement: the owner-paid key
  exception and its boundary, Resend, the RLS variation, the public functions, the crawler no longer
  being used by one function only, and the onboarding steps (it says four, the code has five).

**What the user must set up:** a separate OpenAI project and key with a spending limit, a Resend
account, a verified sending domain, its secret, and a sender name and address. Also a contact address for
the privacy page and a postal address for the email footer, which rules such as the US CAN-SPAM Act
require in commercial email. Email and privacy rules vary by country, so check the ones that apply.
