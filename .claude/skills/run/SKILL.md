---
name: run
description: Launch gtmhero locally — Docker (colima), local Supabase stack, Edge Functions, the generation worker, and the Vite dev server. Use when asked to run, start, demo, or verify the app locally.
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
   OpenAI is bring-your-own-key: there is no `OPENAI_API_KEY` in `supabase/.env.local` (or
   anywhere). Each user adds their own key on the Settings page (or when the app asks for it) to
   use AI features; never invent one or put one in an env file.
5. **Generation worker** (needs Deno 2): processes the job queue (auto wireframes after month
   generation and every graphic render; without it those jobs stay "Queued"). Once:
   `cp worker/.env.example worker/.env.local` and paste the `service_role` key from
   `supabase status`. Then `npm run worker` (background). Stop it with Ctrl-C / SIGTERM (it
   releases in-flight jobs back to the queue).
   Keyless testing: `npm run worker:stub` (background) starts a fake OpenAI API on
   `127.0.0.1:8787` that accepts any `sk-...` key. Set `OPENAI_BASE_URL=http://127.0.0.1:8787/v1`
   in `worker/.env.local` and `OPENAI_BASE_URL=http://host.docker.internal:8787/v1` in
   `supabase/.env.local` (restart `functions serve` to pick it up). Only localhost-style hosts
   are honored. Remove both lines to go back to real OpenAI.
6. **Free strategy service** (homepage form): `npm run strategy` (background), port 8790. Needs
   `GTM_STRATEGY_OPENAI_KEY` (the owner's key, or any `sk-...` with the stub) and `GTM_HASH_SECRET`
   in `worker/.env.local`. End-to-end checks: `deno task --config worker/deno.json gtm-smoke`.
7. **Web app**: `npm run dev` (background), then open the printed URL.

Useful while running:
- Studio (DB browser): URL from `supabase status` (default http://127.0.0.1:54323)
- Reset DB + re-apply migrations: `supabase db reset` (or `supabase migration up --local` to apply
  only new migrations without wiping data)
- Queue state: `select kind, status, count(*) from generation_jobs group by 1, 2;` in Studio/psql;
  worker logs are JSON lines on stdout.
- Emails (signup confirmations) land in Inbucket: default http://127.0.0.1:54324 — signup
  confirmation is required by default before login works.
- Tear down: `supabase stop`, then `colima stop` if done for the day.
