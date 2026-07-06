# GTM Hero — Product Requirements Document

> Source of truth for product scope. Supersedes the earlier incomplete prompt.
> **Stack decision (confirmed 2026-07-06):** keep the existing Vite React SPA + Supabase +
> GitHub Pages stack. The PRD's original Next.js/shadcn stack section is intentionally NOT
> adopted — everything else below is in scope.

## Overview

GTM Hero helps businesses automate their entire monthly content marketing workflow. Users
provide their business information and goals; GTM Hero learns about their company and
generates an intelligent monthly content strategy that continuously improves over time.

AI-first architecture: every user edit becomes learning data for future generations.

## Tech stack (as adopted)

- Frontend: Vite + React + TypeScript, TanStack Query, hand-rolled UI primitives
- Backend: Supabase (Postgres + Auth + Storage + Edge Functions), OpenAI API
- Hosting/CI: GitHub Pages + Actions
- Dev DB: local Supabase in Docker (colima); hosted Supabase via env-var switch only

## MVP features

### 1. Authentication
Sign up, login, logout, reset password. Each account represents one company/workspace.

### 2. Business onboarding
Post-signup wizard collecting: company name, website URL, industry, target audience,
primary products/services, brand tone, competitors (optional), social media links (optional).

**Website AI extraction:** after the user enters a website URL, AI crawls important pages and
extracts a draft business profile — mission, products, services, target audience, brand voice,
USP, frequently used messaging, content pillars. The user can edit everything before saving.
Only after user approval is the Company Context stored.

### 3. Company Context
Single source of truth used by every AI workflow: business info, brand voice, target
audience, messaging, products, services, SEO keywords, content pillars, brand positioning,
marketing goals. Every AI generation references this context.

### 4. Import existing content (CSV)
Users upload CSVs of previous content calendars (columns may include: date, platform,
content title, caption, CTA, topic, hashtags, performance). AI analyzes posting frequency,
writing style, campaign patterns, topic clusters, seasonality, common CTAs, audience
preferences — and folds the findings into Company Context.

### 5. Monthly planning
Inputs: month, number of posts, posting frequency, campaign goals, business goals, product
launches, festivals, offers, events, important announcements, topics to avoid, custom notes.

### 6. AI content calendar generation
One click generates the month. Each item: posting date, suggested time, content type, topic,
objective, hook, caption summary, CTA, status, platform (future), priority.

Intelligently distribute educational / promotional / authority / community / engagement /
seasonal / festival / trend posts. Avoid repetitive content.

**Calendar view:** view month, edit any item, drag & drop, change dates/topics/captions,
delete, add manually.

**Status tracking:** Idea → Draft → Generated → Reviewed → Approved → Published → Archived,
with visual indicators.

### 7. AI content generation
Per item: Generate Content. Content types in MVP: single graphic post, carousel (text only
initially). Video UI exists but disabled ("Coming Soon").

Generated output: headline, hook, caption, hashtags, graphic prompt, design instructions,
CTA, alt text.

**Graphic generation:** downloadable graphics with preview / regenerate / download. No
publishing. (Existing wireframe-approval gate before image render stays.)

**Disabled future buttons:** Instagram, LinkedIn, Facebook, X, YouTube, Schedule, Publish —
tooltip "Coming Soon".

### 8. AI memory system
When users modify AI-generated content, capture: original version, edited version, diff,
AI-generated reason-for-change summary, timestamp, user, affected company context. Future
generations consider these edits.

### 9. Context versioning
Every significant Company Context update creates a new version: version number, created at,
who changed it, AI summary, fields changed, previous snapshot. Enables rollback and
historical learning.

### 10. AI context engine
Every generation combines: current Company Context, historical context, previous content
calendars, user editing patterns, current month goals, uploaded CSV knowledge, recent
generated content. Avoid repeating ideas; maintain consistent brand voice.

## Non-functional requirements
Feel like Linear / Notion / Vercel dashboard: clean, minimal, fast, professional.

## Design principles
- AI-first UX; every edit improves future generations
- Minimize manual work; keep users in control
- Never overwrite user edits automatically
- Every AI output editable; every AI action traceable

## Future roadmap (not in MVP)
Multi-platform publishing, social integrations, analytics, competitor analysis, trend
detection, AI video, team collaboration, approval workflows, brand asset management,
multi-brand workspaces, RAG, LangGraph orchestration, MCP integrations, agentic planning,
A/B testing, auto-repurpose long-form, campaign planning, CRM/Slack integrations.

## Delivery plan (gap closure on existing build, 2026-07-06)

Already shipped in the initial build: auth (login/signup), company context with append-only
versioning + AI change summaries, monthly wizard → one-click calendar generation, per-item
editing with `item_edits` learning loop, wireframe-gated graphic generation with
preview/regenerate/download, disabled social buttons.

Remaining features, in build order (one SDLC cycle each):
1. **onboarding-website-extraction** — post-signup wizard + AI website crawl/extract/approve
2. **csv-import** — upload + AI analysis into Company Context
3. **calendar-upgrades** — drag & drop, manual add, priority, suggested time, full status
   lifecycle, richer monthly planning inputs, password reset
4. **carousel-posts** — carousel content type + richer generated output fields
