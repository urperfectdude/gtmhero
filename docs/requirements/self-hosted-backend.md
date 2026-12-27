# Self-Hosted Backend (replace Supabase, run on one droplet)

Feature slug: `self-hosted-backend`

Status: draft, waiting on the open questions at the end. Based on the working tree of 2026-12-26,
which contains uncommitted work (generation worker, visual styles, post asset requests).

## Problem / goal

The user wants to stop using Supabase completely, both Supabase Cloud and self-hosted Supabase
("i will not use supabase"), and put "all stuff" on one DigitalOcean droplet because "only 1
platform to manage would be better". They asked whether the $6 plan (1 GB RAM) can work, so running
cost matters; no size has been chosen.

The goal is that gtmhero behaves the same for its users, while the database, sign-in, file storage,
backend logic and generation worker all run in Docker on one droplet the user controls.

**Stack override.** The user has explicitly overridden the CLAUDE.md "fixed stack" rule for
Supabase. OpenAI with bring-your-own-key (BYOK) is unchanged. Updating CLAUDE.md is in scope.

**What Supabase does today that this project must take over:**

| Supabase piece | Used for |
| --- | --- |
| Postgres + RLS | All data. The browser queries tables directly; RLS is the only tenant boundary there |
| Auth | Email/password, Google sign-in, password reset, session refresh |
| Storage | 4 private buckets: `post-media`, `csv-uploads`, `brand-logos`, `post-references` |
| Vault | Encrypted OpenAI keys |
| Realtime | Live job status (`generation_jobs`), with 15 s polling as fallback |
| Edge Functions | 7 functions plus shared code that the worker also imports |
| Platform | HTTPS, email sending, any plan backups, database patching |

The last row is easy to miss: these become the user's responsibility.

## Current behavior that must be preserved

- **Every feature and screen** works as now: landing, login, onboarding gate, calendar, item drawer,
  wireframe approval, graphics, carousels, CSV import, brand assets, visual styles, context
  versions, settings. v1 stays download-only.
- **Onboarding gate never fails open:** loading and error states stay explicit.
- **Server responses** keep their data shapes, error messages and machine codes
  (`no_openai_key`, `openai_error`, `invalid_key`, `validation_failed`, `job_active`,
  `already_started`, `no_wireframe` and so on). The UI branches on these.
- **Date handling:** `scheduled_at` is wall-clock time and `calendars.month` is a plain date. Both
  reach the browser as the same strings as today, never shifted by a time zone or given a `Z`.
- **Database rules** (checks, unique constraints, cascades, reference-image caps and path-shape
  check, one active job per item and kind) stay enforced in the database.
- **Prompts and AI behavior** do not change, including the no-dash rule and image model ranking.

## User stories

### 1. The app works the same without Supabase

As a user, I can do everything I do today and not notice that the backend changed.

Acceptance criteria:
- A full run passes on the new stack: sign up, onboard (with and without a website), plan a month,
  auto wireframes appear, edit a post, approve and render a graphic, download PNG, generate a
  carousel and download it, import a CSV, manage logos and reference images, save a context version,
  learn from edits, change and remove the OpenAI key.
- The browser makes no request to any Supabase host, and the built frontend contains no Supabase
  URL or key.
- `@supabase/supabase-js` is gone from the frontend, backend and worker. No running container is a
  Supabase component.
- Long AI calls are not cut off by the proxy or server. A request lasting 5 minutes completes.
  (`extract-website` alone may spend about 80 s fetching before its AI call.)
- Existing links to `#/...` routes still work.

### 2. My data and files are private to me

As a user, no other user can read, change or delete anything of mine.

Acceptance criteria:
- Every endpoint except sign-in, sign-up, reset, email confirmation, OAuth callback and health check
  rejects requests without a valid session (401).
- The owner is always taken from the session, never from the request. Any `user_id` sent by the
  client is ignored or rejected.
- Every row reached by id has its ownership checked on the server, including parent ids in the
  request body (`calendar_id`, `item_id`, `generation_id`, `context_id`, `versionId`, `job_id`,
  `upload_id`, logo id). Another user's id gets the same 404 as an id that does not exist.
- Updates accept only an explicit list of user-editable fields. Clients cannot set owner ids,
  `storage_path`, `current_version_id`, job states or generation attempt numbers.
- An automated test signs in as users A and B and proves, **for every endpoint and file route**,
  that B cannot list, read, change or delete A's data. A new endpoint without a case in this test
  fails CI. This replaces the safety net RLS gives today.
- Postgres is reachable only inside the droplet, never from the internet.

Two existing gaps must be closed, not carried over. Both need the attacker to know another user's
random ids, so the practical risk today is low:
- `business_contexts.current_version_id` is client-writable and `getCurrentContext` then loads that
  version without checking its owner.
- `brand_logos.storage_path` is client-writable with no shape check, and `loadBrandKit` downloads it
  with service-role access.

### 3. Files stay private

As a user, my graphics, logos, CSVs and reference images are visible only to me.

Acceptance criteria:
- No file is served from a public path. Access needs the owner's session or an unguessable link that
  expires within 1 hour (today's limit).
- File names from users (CSV and logo names are used in paths today) cannot escape the user's
  folder. Names containing `../`, slashes, null bytes or very long text are rejected or made safe.
- Size and type limits are enforced on the server for every upload: 5 MB for logos, CSVs and
  reference images, with the types allowed today. (Today only `post-references` has a server-side
  limit; the others are checked only in the browser.)
- Uploaded files are served with their recorded type and cannot run as a page on the app's domain.
- Uploading a file and recording its row leaves no broken row if either step fails.
- Files are removed when their post, logo or CSV is deleted. Regenerating a month also removes the
  replaced posts' rendered graphics. (Today `generate-calendar` cleans up only `post-references`, so
  old graphics in `post-media` pile up. On a small disk this matters.)

### 4. I can sign up, sign in and reset my password safely

As a user, I can manage access to my account, and my account is hard to break into.

Acceptance criteria:
- **Passwords** are stored only as salted hashes from a current password-hashing algorithm. New
  passwords need at least 8 characters (today 6); existing shorter ones keep working.
- **Sign-up** sends a confirmation email, and login is refused until the address is confirmed. This
  matches what the UI already says.
- **Sessions** survive a page reload and expire after a set period of inactivity. Signing out ends
  the session on the server, so a copied session credential stops working. Page JavaScript cannot
  read the session credential.
- Requests that change data are protected against cross-site request forgery, and only the app's own
  origin is allowed (today CORS is `*`).
- **Reset links** work once, expire within 1 hour, and are not stored in readable form. A used or
  expired link shows the existing "invalid or has expired" message. A successful reset ends the
  user's other sessions.
- Login, sign-up and reset responses do not reveal whether an email is registered.
- **Rate limits** apply per IP and per account to login, sign-up, reset and confirmation emails.
  Repeated failures return 429. Limits use the real client IP, not the proxy's.
- **Google sign-in** works as today if it is kept (open question 3). An account is matched to an
  existing one only when Google reports the email as verified.
- Auth events are logged without passwords, tokens or reset links.

### 5. My OpenAI key stays secret

As a user, my OpenAI key cannot be read by anyone who gets hold of the database.

Acceptance criteria:
- Keys are encrypted before being written to the database, with authenticated encryption. A database
  dump alone does not reveal any key.
- The encryption key lives outside the database, outside git and outside the database backup. It is
  given to the backend and worker as a secret file or environment value on the droplet.
- The user keeps a second copy of the encryption key off the droplet (for example in a password
  manager). The runbook says so, and says what happens if it is lost: users must re-enter their
  OpenAI keys; nothing else is lost.
- The encryption key can be replaced without users re-entering keys.
- No endpoint returns the full key. The browser only sees "has key", last four characters and
  validation date. Keys never appear in logs, errors or job rows.
- Saving still checks the key with OpenAI first, with today's messages. Removing it deletes the
  encrypted value.
- Every AI call still resolves the caller's (or job owner's) key per call. There is no shared key,
  and `OPENAI_BASE_URL` still works only for local addresses.

### 6. Website analysis cannot be used to attack the server

As the operator, I know the website crawler cannot reach anything private.

This matters more than before: the crawler now runs next to the database and API.

Acceptance criteria:
- All existing guards remain on the input URL, every redirect, every discovered link and every logo
  URL: http/https only, ports 80 and 443 only, blocked private and reserved addresses, and the byte,
  time and redirect limits.
- The address that was checked is the address that is connected to. Today the name is looked up once
  for the check and again for the request, so a hostile DNS server can swap in a private address.
- Requests to the droplet's metadata address (169.254.169.254), localhost, Docker service names,
  Docker networks and the droplet's own public IP are refused.
- Tests cover each blocked case, including a redirect and a DNS answer that changes between lookups.
- Website analysis is rate limited per user.

### 7. Generation jobs keep their guarantees

As a user, queued wireframes and graphics behave exactly as they do now.

Acceptance criteria:
- All rules from `docs/requirements/generation-job-queue.md` still hold: atomic claims, strict order
  per user and kind, one image at a time per user, exact global limits, one active job per item and
  kind, lease tokens on every worker transition, heartbeats, stale-job recovery, retries with
  backoff, release on shutdown, and item status restored on failure.
- The queue's SQL functions keep their logic. Only the parts tied to Supabase change (`auth.uid()`,
  the Supabase roles, the Realtime publication).
- Users can only queue, cancel and retry their own jobs. The browser cannot call worker-only
  operations.
- A status change appears in an open browser within 5 seconds, for the owner only. The method (live
  push or polling) is a design choice. If a live connection drops, the page still catches up.
- `worker/dev/smoke.ts` is ported to the new stack with all its current checks and passes.
- The worker still re-checks at run time that the job's owner owns the item.

### 8. The learning loops keep working

As a user, the AI keeps learning from my edits.

Acceptance criteria:
- Every manual field change to an item writes an `item_edits` row, including visual style overrides.
  Changes to `status` and `lifecycle_stage`, job actions, reference images and deletions do not.
- The item change and its `item_edits` rows are saved together or not at all, and the old value comes
  from the database. (Today these are two separate browser calls.)
- Context versions are append-only. No endpoint edits or deletes one, and only the server moves the
  "current" pointer.

### 9. I can recover from losing the droplet

As the operator, I can get gtmhero back if the droplet, its disk or its data is lost.

Acceptance criteria:
- An automatic backup runs at least daily, covers the database **and** the files, and is stored off
  the droplet. At least 14 days are kept.
- Backups are encrypted, and the droplet's own credentials cannot delete every past backup.
- The operator is notified if a backup fails or none has succeeded in 48 hours.
- **A restore is tested before launch** onto a clean machine using only the backup, the repository
  and the off-droplet secrets. After it, a user can log in, see a graphic and run an AI call. The
  date and duration are recorded, and the steps are in the runbook.
- Targets: at most 24 hours of data lost, and service back within 4 hours.

### 10. I can deploy, roll back and see when something is wrong

As the operator, I can release safely without being a server expert.

Acceptance criteria:
- One documented command or a push to `main` deploys frontend, backend, worker and migrations.
  `deploy-supabase.yml` is removed and `deploy-web.yml` is replaced or adjusted.
- Images are built off the droplet, because building on 1 GB of RAM is likely to run out of memory.
- Lint, build and the isolation tests must pass before a deploy.
- A failed deploy leaves the previous version running. Rolling back the app takes one command and
  under 5 minutes. A backup is taken before each migration, and migrations stay compatible with the
  previous app version.
- All traffic is HTTPS with automatically renewed certificates. HTTP redirects to HTTPS.
- Only ports 22, 80 and 443 are open. SSH is key-only, and OS security updates install themselves.
- Services restart after a crash or reboot. Logs are size-limited so they cannot fill the disk.
- An outside check alerts the operator when the app is down. Disk use above 80% also alerts.
- Secrets are never in git, images or CI logs.

### 11. It runs on a small droplet

As the operator, I pay for the smallest droplet that is actually reliable.

Acceptance criteria:
- Every container has a memory limit, and swap is enabled.
- Worker concurrency is set for the droplet size (today's defaults are 2 images and 4 wireframes at
  once). A single render can hold a logo and five reference images, up to about 30 MB before
  encoding overhead.
- A load test on the chosen size runs for 30 minutes with 5 active users, one month generation, one
  website analysis and a queue of 10 graphics. Nothing is killed for lack of memory, average memory
  use stays under 85%, and ordinary pages respond within 1 second.
- If the test fails, the droplet moves up one size. No code change is needed for this.

### 12. I can develop locally without Supabase

As a developer, I can run everything on my machine without the Supabase CLI.

Acceptance criteria:
- One documented command starts the database, backend and worker, and migrations apply by
  themselves. `npm run dev` starts the frontend.
- Emails are caught locally and can be opened in a browser. Nothing is sent.
- The OpenAI stub still allows testing without a real key.
- README, `.claude/skills/run/SKILL.md`, `worker/.env.example` and `.env.example` describe the new
  setup, with no leftover Supabase steps.

### 13. Existing data moves across (only if open question 1 says yes)

As an existing user, my account and content are still there after the switch.

Acceptance criteria:
- Users keep their ids, so all rows and file paths stay valid. Passwords keep working without a
  reset, and Google users can still sign in.
- All tables and files are copied. Row counts match per table, and every referenced file exists with
  the right size.
- OpenAI keys are either re-encrypted in one step that never writes them to disk in readable form,
  or users are asked to enter them again.
- The move is rehearsed on a copy first. During the real one, the old app is read-only.
- Supabase stays untouched for 30 days as a fallback. Deleting it is a separate step the user takes.

## Scope

In scope:
- Backend API replacing all direct table access, RPCs and the 7 Edge Functions.
- Auth, private file storage, key encryption, live job status, and email sending.
- Moving the shared code and worker off the Supabase client.
- A clean Postgres schema with the same tables and rules, without Supabase schemas or roles.
- Docker setup for local and production, HTTPS, deploys, rollback, backups, monitoring, runbook.
- Isolation, SSRF and auth tests, and the ported smoke test.
- Data move, if needed.
- **Documentation:** CLAUDE.md (stack rule, commands, architecture, RLS and Vault sections,
  conventions, CI), README, the run skill, and the project agents where they mention Supabase.
- Removing leftovers: `supabase/config.toml`, the Supabase MCP entry in `.mcp.json`, the Supabase
  agent skills, and `deploy/oracle/bootstrap.sh`. Its OS hardening steps can be reused; its Oracle
  firewall steps do not apply.

Out of scope:
- New product features, UI redesign, prompt changes, social publishing, video.
- Moving carousel, month generation or other synchronous AI calls into the queue.
- Running on more than one server, zero-downtime deploys, automatic failover.
- Magic links, multi-factor sign-in, teams, sign-in providers other than Google.
- Changing email address or deleting an account in the app (neither exists today).
- An admin screen to replace Supabase Studio. Direct database access over SSH is enough.
- Replacing HashRouter. The new host could allow clean URLs later.

## Data & AI impact

- **Tables:** all 10 app tables keep their names, columns and rules: `business_contexts`,
  `context_versions`, `calendars`, `calendar_items`, `item_generations`, `item_edits`,
  `openai_keys`, `csv_uploads`, `brand_logos`, `item_reference_images`, plus `generation_jobs`.
- **New data:** users, sessions, one-time tokens (reset, confirmation), linked Google identities, and
  whatever rate limiting needs. Foreign keys to `auth.users` point to the new users table.
- **`openai_keys`:** `vault_secret_id` is replaced by the encrypted value and an id for the
  encryption key that was used.
- **Migrations:** the 10 existing files depend on Supabase and will not run on plain Postgres. The
  design phase decides how to start a clean migration history. From then on, applied migrations are
  never edited.
- **RLS:** it stops being the main boundary, because the browser no longer reaches Postgres. Server
  checks take over. Whether to keep RLS as a second layer is a design choice, but the backend should
  not connect as a database superuser.
- **Edge Functions:** all 7 are replaced by backend endpoints with the same behavior.
- **Shared code and worker:** the shared modules take a Supabase client for reads, files and key
  lookup, so data access must be reworked across all of them. The worker needs no internal web calls
  to Supabase afterward. There must still be one copy of the shared code.
- **Learning loops:** same data and prompts. The only change is that edits are saved atomically.
- **OpenAI cost:** unchanged.

## Risks

1. **Tenant isolation (highest).** One missed check exposes customer data. RLS currently catches such
   mistakes. Mitigation: story 2's test for every endpoint, and optionally RLS as a second layer.
2. **Home-built auth.** Supabase's sign-in is mature. Mitigation: use an established library, not
   hand-written password or token code.
3. **One server means one point of failure.** An outage, full disk or bad update stops everything.
   Mitigation: stories 9 and 10. Some downtime is accepted.
4. **Ongoing work moves to the user.** Updates, backups, certificates and incidents become theirs.
   "One platform" removes a vendor but not the work that vendor did. An email service and OpenAI
   remain outside the droplet in any case.
5. **Memory on 1 GB.** Plausible, because full Supabase is far heavier than this stack, but
   unproven. Story 11 settles it by measurement.
6. **Disk.** Every graphic attempt is kept, so files grow steadily. Mitigation: story 3's cleanup and
   the disk alert.
7. **Email from the droplet.** DigitalOcean blocks SMTP ports 25, 465 and 587 on droplets by default.
   The chosen provider must be used over HTTPS or another open port.
8. **Size of the change.** Every data call in the frontend, all functions and the worker change
   together, with little automated test coverage today. Mitigation: build in stages, keep the current
   setup until the new one passes, then switch.
9. **Uncommitted work.** The worker and several finished features exist only in the working tree.
   They should be committed before this starts, so there is a known point to return to.

## Assumptions

- GitHub stays for code and CI. Only hosting moves.
- There is one production environment and no staging server. Rehearsals use a local or temporary one.
- A short maintenance window for the switch is acceptable.
- Backups in a separate DigitalOcean storage service count as "one platform". This protects against
  losing the droplet, not against losing the DigitalOcean account.

## Open questions

In priority order. Each has a default that applies if the user has no preference.

1. **Are there real users or content in Supabase worth keeping?** The code cannot show this. A cloud
   project is configured, but its contents were not checked. **Default: start fresh** if it holds only
   the user's own test accounts. This removes story 13. If there are real users, move everything.
2. **What domain will the app use, and should the frontend move to the droplet too?** A domain is
   needed for HTTPS, email and Google sign-in. "Everything on the droplet" suggests the frontend
   moves, but this is not confirmed. **Default: yes, move it**, with app and API on one domain and
   GitHub Pages turned off. This is simpler and makes secure sessions easier.
3. **Keep "Continue with Google"?** The button is on the login page today, but Google is optional in
   the setup and may not be enabled in production. **Default: keep it** if it works today. Otherwise
   launch with email and password only and hide the button.
4. **Which email service should send confirmation and reset emails?** One is unavoidable, since the
   droplet should not send mail itself. **Default: a transactional email service with a free tier and
   an HTTPS API** (for example Resend), sending from the domain in question 2.
5. **What is the monthly budget, and which droplet size?** **Default: start on the $6 droplet (1 GB),
   tuned for one render at a time, and move to the 2 GB size if the story 11 test fails.** Allow a few
   dollars more for off-droplet backups. DigitalOcean's own backups add 20% (weekly) or 30% (daily) of
   the droplet price, but weekly would miss the 24-hour target. Confirm current prices before buying.
