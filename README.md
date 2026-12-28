# gtmhero

AI content calendar: set a monthly goal, posting frequency, and themes — the AI plans the whole
month with suggested post dates/times, you refine each post, approve an ASCII wireframe of the
graphic, and generate downloadable graphics (single or carousel). Social publishing is coming soon;
v1 is download-only.

**Stack:** Vite + React + TypeScript + Tailwind · Supabase (Postgres, Auth, Storage, Realtime, Edge Functions) · OpenAI (chat + best available `gpt-image` model) · GitHub Pages + Actions · one standalone Deno **generation worker** (`worker/`, see below).

## How it works

0. **Onboarding** (`/onboarding`) — every new user is routed here until they approve a business
   context; there's no skip. Enter your company basics and, optionally, your website URL — an
   Edge Function crawls the homepage plus a few important same-domain pages and drafts your
   profile (mission, audience, tone, USP, messaging, content pillars) with AI. Review, edit, and
   approve; without a URL you fill the same form manually. Approval creates business context v1.
1. **Business context** (`/context`) — describe your business, audience, tone, brand colors.
   Every save is an append-only version with an AI-written summary of what changed and why.
   "Learn from my edits" distills your manual corrections to AI content into the context.
2. **Plan a month** — pick frequency, goal, themes → `generate-calendar` fills the month grid
   with posts (date, time, title, caption, hashtags, format). Status chips + a progress ring track
   every item from *suggested* to *downloaded*.
3. **Edit anything** — click an item to edit all fields; edits are recorded (`item_edits`) and fed
   back into future generations.
4. **Generate the post** — right after a month is generated, the worker drafts an **ASCII
   wireframe** of the graphic layout for every single-graphic post in the background. Edit it
   inline or regenerate it with feedback (manual wireframes stay synchronous), then approve →
   the graphic is **queued** and the worker renders it with OpenAI's best available image model,
   one graphic at a time per user, even if you close the tab. The grid and drawer show live
   status (queued position, drafting/rendering, failed with Retry, Cancel while queued).
   Regenerate any slide with feedback; download PNG or a zip of all carousel slides.

## One-time setup

### 1. Supabase

1. Create a project at [supabase.com](https://supabase.com) and note the **Project ref**,
   **Project URL**, **anon key**, **database password**, and a **personal access token**.
2. Nothing to set for OpenAI — gtmhero is bring-your-own-key (BYOK): each user adds and
   validates their own OpenAI API key from the in-app Settings page (stored in Supabase Vault,
   never read from a project-wide secret). Link the project so migrations/functions can deploy:
   ```sh
   supabase login
   supabase link --project-ref <PROJECT_REF>
   ```
   Optional model-choice overrides (not credentials, still project-level secrets):
   `OPENAI_CHAT_MODEL` (default `gpt-6.2-sol`), `OPENAI_IMAGE_MODEL` (unset by default: the newest `gpt-image` model each user's key can access is picked automatically; set it only to pin one),
   `OPENAI_IMAGE_QUALITY` (default `medium`).
3. First deploy (afterwards CI does this on every push touching `supabase/`):
   ```sh
   supabase db push
   supabase functions deploy
   ```
4. (Optional) Enable the Google provider under **Auth → Providers** for Google login.
5. Password reset requires your deployed GitHub Pages origin to be allow-listed under
   **Auth → URL Configuration → Redirect URLs** (e.g. `https://<user>.github.io/<repo>/**`) —
   without it, `resetPasswordForEmail`'s redirect silently fails. Locally, `supabase/config.toml`
   already allow-lists `http://localhost:5173/**` for `supabase start`'s local GoTrue.

### 2. GitHub

1. Push this repo to GitHub, then in **Settings → Pages** set *Source* to **GitHub Actions**.
2. Add **repository variables** (Settings → Secrets and variables → Actions → *Variables*):
   - `VITE_SUPABASE_URL` — your project URL
   - `VITE_SUPABASE_ANON_KEY` — the anon key (public by design; RLS is the security boundary)
   - `VITE_STRATEGY_URL` — the free strategy service, e.g. `https://api.example.com/strategy` (see 4)
3. Add **repository secrets**:
   - `SUPABASE_ACCESS_TOKEN` — personal access token
   - `SUPABASE_PROJECT_ID` — project ref
   - `SUPABASE_DB_PASSWORD` — database password
4. Push to `main` — `deploy-web.yml` publishes the app to Pages, `deploy-supabase.yml`
   pushes migrations and Edge Functions.
5. One-time, after the first deploy that includes the job queue: the old synchronous render
   function no longer exists in the repo, and CI deploys but never deletes functions, so remove it
   by hand: `supabase functions delete generate-image --project-ref <PROJECT_REF>`.

### 3. Generation worker (required in production)

Auto wireframes and every graphic render are jobs in the `public.generation_jobs` table, processed
by the Deno worker in `worker/`. Without a running worker, jobs stay **queued** forever. This is an
approved exception to the "Supabase only" hosting rule: Supabase is still the only database, auth,
storage and Realtime provider, and OpenAI the only AI provider (BYOK: every job uses its owner's
own key; the worker has no OpenAI key).

The worker needs three env vars (see `worker/.env.example`):

- `DATABASE_URL` — a **direct** Postgres connection (`db.<ref>.supabase.co:5432`) or the Supavisor
  **session-mode** pooler (port 5432). Never the transaction pooler on port 6543: it does not
  support `LISTEN`, and the worker refuses to start with it.
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` — for Storage, Vault key lookup and shared reads.

Optional tuning: `WORKER_IMAGE_CONCURRENCY` (global renders at once, default 2; per user it is
always 1), `WORKER_WIREFRAME_CONCURRENCY` (4), `WORKER_WIREFRAME_PER_USER` (2),
`WORKER_LEASE_SECONDS` (120), `WORKER_HEARTBEAT_SECONDS` (20), `WORKER_POLL_SECONDS` (5),
`WORKER_REAP_SECONDS` (30), `WORKER_RETRY_BASE_SECONDS` (30), `WORKER_SHUTDOWN_GRACE_SECONDS`
(45), plus the same `OPENAI_CHAT_MODEL` / `OPENAI_IMAGE_MODEL` / `OPENAI_IMAGE_QUALITY` overrides
as the Edge Functions.

Behavior: picks jobs up instantly via `LISTEN generation_jobs` and also polls; transient OpenAI or
network errors retry with backoff (3 attempts max); a crashed worker's jobs are re-queued after
their lease expires; `SIGTERM` stops claiming, waits for in-flight jobs, then releases the rest
back to the queue.

Packaging (deployment itself is not automated yet):

```sh
docker build -f worker/Dockerfile -t gtmhero-worker .        # from the repo root
# or add it to a self-hosted Supabase docker-compose:
GTMHERO_REPO_DIR=/path/to/gtmhero docker compose -f docker-compose.yml \
  -f /path/to/gtmhero/worker/docker-compose.worker.yml up -d
```

### 4. Free strategy service (on the same droplet)

`worker/strategy/` serves the free strategy tool on the homepage. It uses the worker's image but runs as its
own process with its own env file, because it holds **your** OpenAI key, which pays for free strategies only.

1. Run `deploy/digitalocean/deploy.sh root@DROPLET_IP`. The first time, it copies the files and stops at the
   missing `strategy.env`.
2. On the droplet, in `/opt/gtmhero/deploy/digitalocean`, copy `strategy.env.example` to `strategy.env`, fill it
   in, then run the script again. It starts both services.
3. Point a hostname at the droplet and have its reverse proxy (Caddy or nginx) add HTTPS and pass requests to
   `127.0.0.1:8790`. With Cloudflare, keep the record "DNS only", or the per-visitor limit counts Cloudflare.
4. Set the repo variable `VITE_STRATEGY_URL` and redeploy the site.

Locally: put `GTM_STRATEGY_OPENAI_KEY` and `GTM_HASH_SECRET` in `worker/.env.local`, then `npm run strategy`.
Limits and an off switch are in the `gtm_settings` table. `search_report` there switches off only the AI search report, which
adds about five paid web searches to each strategy (`gtm_daily.searches` counts them).
`research` switches off the live comparison of tools, alternatives and places, which asks six more questions with web search.
`agents` switches off the teams of agents (researchers, strategists, reviewers and an editor), which add three questions with web
search and six other AI calls to each strategy. One agent then makes each decision.
`chat_limit` is the number of plan chat messages per strategy (20, one AI call each, 0 switches the chat off).

## Local development

```sh
cp .env.example .env.local   # fill in your Supabase URL + anon key
npm install
npm run dev
```

Edge Functions can run locally against your project with
`supabase functions serve --env-file supabase/.env.local` (no `OPENAI_API_KEY` needed there
anymore — add a real key through the running app's Settings page to exercise AI features).

The generation worker (needs [Deno 2](https://deno.com)) runs next to `supabase start`:

```sh
cp worker/.env.example worker/.env.local   # paste the service_role key from `supabase status`
npm run worker
```

Keyless local testing: `npm run worker:stub` starts a fake OpenAI API on `127.0.0.1:8787` (any
`sk-...` key validates). Point the worker at it with `OPENAI_BASE_URL=http://127.0.0.1:8787/v1` in
`worker/.env.local`, and the Edge Functions with
`OPENAI_BASE_URL=http://host.docker.internal:8787/v1` in `supabase/.env.local`.
`OPENAI_BASE_URL` is only honored for localhost, 127.0.0.1, ::1 and host.docker.internal; any other
host is ignored with a warning, so it can never send users' keys elsewhere. Never set it in
production. `deno task --config worker/deno.json smoke` runs scripted end-to-end checks against
the local stack (see the header of `worker/dev/smoke.ts`).

## Repo map

- `src/pages` — Calendar (grid, wizard, drawer), Business Context, Settings, and Onboarding pages
- `src/features/calendar` — month grid, tracking header, item drawer, generation panel, queries
- `src/features/onboarding` — onboarding wizard, gate query, website-extraction invocation
- `src/features/settings` — OpenAI key status/save/remove queries (BYOK)
- `supabase/migrations` — schema + RLS + `post-media` storage bucket + Vault-backed `openai_keys`
- `supabase/functions` — `generate-calendar`, `suggest-brief`, `generate-wireframe`, `generate-carousel`,
  `update-context`, `extract-website`, `analyze-csv-import`, `save-openai-key`; shared code in
  `_shared/` (including `wireframeCore.ts` / `imageCore.ts`, also used by the worker)
- `worker` — the Deno generation worker (job queue processing, Dockerfile, compose service,
  local OpenAI stub and smoke script)
