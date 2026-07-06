---
name: run
description: Launch gtmhero locally — Docker (colima), local Supabase stack, Edge Functions, and the Vite dev server. Use when asked to run, start, demo, or verify the app locally.
---

# Run gtmhero locally

Start layers in this order; skip any that `colima status` / `supabase status` / an existing dev
server show as already running.

1. **Docker VM**: `colima status || colima start --cpu 4 --memory 6`
2. **Supabase stack**: `supabase start` (applies `supabase/migrations/` automatically; prints
   API URL, anon key, Studio URL). `supabase status` re-prints them.
3. **Frontend env**: ensure `.env.local` has the LOCAL values from step 2
   (`VITE_SUPABASE_URL=http://127.0.0.1:54321`, `VITE_SUPABASE_ANON_KEY=<local anon key>`).
   Never write production keys into `.env.local` while testing locally.
4. **Edge Functions**: `supabase functions serve --no-verify-jwt --env-file supabase/.env.local`
   (run in background). `--no-verify-jwt` is required locally: the CLI issues ES256 JWTs the local
   functions gateway rejects; the functions authenticate users themselves via `requireUser`.
   `supabase/.env.local` must contain `OPENAI_API_KEY=...` — if it's the placeholder, AI features
   will 500; ask the user for a key rather than inventing one.
5. **Web app**: `npm run dev` (background), then open the printed URL.

Useful while running:
- Studio (DB browser): URL from `supabase status` (default http://127.0.0.1:54323)
- Reset DB + re-apply migrations: `supabase db reset`
- Emails (signup confirmations) land in Inbucket: default http://127.0.0.1:54324 — signup
  confirmation is required by default before login works.
- Tear down: `supabase stop`, then `colima stop` if done for the day.
