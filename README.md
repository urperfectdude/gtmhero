# gtmhero

AI content calendar: set a monthly goal, posting frequency, and themes — the AI plans the whole
month with suggested post dates/times, you refine each post, approve an ASCII wireframe of the
graphic, and generate downloadable graphics (single or carousel). Social publishing is coming soon;
v1 is download-only.

**Stack:** Vite + React + TypeScript + Tailwind · Supabase (Postgres, Auth, Storage, Edge Functions) · OpenAI (chat + `gpt-image-1`) · GitHub Pages + Actions.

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
4. **Generate the post** — the AI first proposes an **ASCII wireframe** of the graphic layout.
   Edit it inline or regenerate with feedback, then approve → `gpt-image-1` renders the final
   graphic(s). Regenerate any slide with feedback; download PNG or a zip of all carousel slides.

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
   `OPENAI_CHAT_MODEL` (default `gpt-5`), `OPENAI_IMAGE_MODEL` (default `gpt-image-1`),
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
3. Add **repository secrets**:
   - `SUPABASE_ACCESS_TOKEN` — personal access token
   - `SUPABASE_PROJECT_ID` — project ref
   - `SUPABASE_DB_PASSWORD` — database password
4. Push to `main` — `deploy-web.yml` publishes the app to Pages, `deploy-supabase.yml`
   pushes migrations and Edge Functions.

## Local development

```sh
cp .env.example .env.local   # fill in your Supabase URL + anon key
npm install
npm run dev
```

Edge Functions can run locally against your project with
`supabase functions serve --env-file supabase/.env.local` (no `OPENAI_API_KEY` needed there
anymore — add a real key through the running app's Settings page to exercise AI features).

## Repo map

- `src/pages` — Calendar (grid, wizard, drawer), Business Context, Settings, and Onboarding pages
- `src/features/calendar` — month grid, tracking header, item drawer, generation panel, queries
- `src/features/onboarding` — onboarding wizard, gate query, website-extraction invocation
- `src/features/settings` — OpenAI key status/save/remove queries (BYOK)
- `supabase/migrations` — schema + RLS + `post-media` storage bucket + Vault-backed `openai_keys`
- `supabase/functions` — `generate-calendar`, `generate-wireframe`, `generate-image`,
  `update-context`, `extract-website`, `save-openai-key`
