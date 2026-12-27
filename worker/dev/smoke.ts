// End-to-end checks for the generation job queue against the LOCAL stack, a running worker and the
// fake OpenAI API (worker/dev/openai-stub.ts). Creates two throwaway users, runs the scenarios and
// deletes everything it created. Exits non-zero on any failed assertion.
//
// Needs (env, e.g. worker/.env.local): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY.
// Optional: STUB_URL (default http://127.0.0.1:8787), FUNCTIONS_URL (default <SUPABASE_URL>/functions/v1;
// the functions it calls must have OPENAI_BASE_URL pointing at the stub).
// Run the worker with WORKER_RETRY_BASE_SECONDS=1 so retry scenarios finish in seconds.
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const STUB = Deno.env.get('STUB_URL') ?? 'http://127.0.0.1:8787'
const FUNCTIONS = Deno.env.get('FUNCTIONS_URL') ?? `${SUPABASE_URL}/functions/v1`
if (!SUPABASE_URL || !SERVICE_KEY || !ANON_KEY) throw new Error('SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_ANON_KEY are required')
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(SUPABASE_URL)) throw new Error('smoke.ts only runs against a local stack')

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })
let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${!ok && detail !== undefined ? ` | ${JSON.stringify(detail)}` : ''}`)
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 30000, stepMs = 300): Promise<T | null> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const v = await fn()
    if (v) return v
    await sleep(stepMs)
  }
  return null
}
const stub = (path: string, body?: unknown) =>
  fetch(`${STUB}${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json())

interface TestUser { id: string; client: SupabaseClient; token: string; key: string }
const created: TestUser[] = []

async function makeUser(tag: string, key: string): Promise<TestUser> {
  const email = `smoke-${tag}-${crypto.randomUUID().slice(0, 8)}@example.test`
  const password = crypto.randomUUID()
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (error) throw error
  const id = data.user.id
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } })
  const { data: session, error: signInError } = await client.auth.signInWithPassword({ email, password })
  if (signInError) throw signInError
  const user = { id, client, token: session.session!.access_token, key }
  created.push(user)
  await setKey(user)
  const { data: ctx } = await admin.from('business_contexts').insert({ user_id: id }).select('id').single()
  const { data: ver } = await admin
    .from('context_versions')
    .insert({
      context_id: ctx!.id,
      version_no: 1,
      source: 'user_edit',
      content: {
        business_description: 'Smoke test bakery', audience: 'Locals', tone: 'Warm', brand_colors: 'Indigo',
        offerings: 'Bread', dos_and_donts: '', company_name: 'Smoke Bakery',
      },
    })
    .select('id')
    .single()
  await admin.from('business_contexts').update({ current_version_id: ver!.id }).eq('id', ctx!.id)
  return user
}
async function setKey(u: TestUser) {
  const { error } = await admin.rpc('set_openai_key', { p_user_id: u.id, p_api_key: u.key, p_last_four: u.key.slice(-4) })
  if (error) throw error
}
async function callFn(u: TestUser, name: string, body: unknown) {
  const res = await fetch(`${FUNCTIONS}/${name}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${u.token}`, apikey: ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}
async function jobsFor(itemId: string) {
  const { data } = await admin.from('generation_jobs').select('*').eq('item_id', itemId).order('created_at')
  return data ?? []
}
async function job(id: string) {
  const { data } = await admin.from('generation_jobs').select('*').eq('id', id).single()
  return data
}
const terminal = (s: string) => ['succeeded', 'failed', 'canceled'].includes(s)
async function waitJob(id: string, timeoutMs = 30000) {
  return await waitFor(async () => {
    const j = await job(id)
    return j && terminal(j.status) ? j : null
  }, timeoutMs)
}
async function addItem(u: TestUser, calendarId: string, title: string, type = 'single_graphic') {
  const { data, error } = await admin
    .from('calendar_items')
    .insert({ calendar_id: calendarId, scheduled_at: '2031-03-10T09:00:00', title, content_type: type, status: 'suggested' })
    .select('*')
    .single()
  if (error) throw error
  return data
}
async function addWireframe(itemId: string) {
  const { data: owner } = await admin.from('calendar_items').select('calendars!inner(user_id)').eq('id', itemId).single()
  const { error } = await admin.rpc('persist_wireframe', {
    p_user_id: (owner as unknown as { calendars: { user_id: string } }).calendars.user_id,
    p_item_id: itemId,
    p_rows: [{ slide_index: 0, wireframe_text: '+--+\n|Hi|\n+--+', graphic_prompt: 'Stub prompt', alt_text: 'Alt',
      visual_style: 'modern_saas_hero', copy_warnings: ['warn one'], asset_requests: [] }],
    p_feedback: null,
  })
  if (error) throw error
}
const enqueue = (u: TestUser, itemId: string, extra: Record<string, unknown> = {}) =>
  u.client.rpc('enqueue_image_job', { p_item_id: itemId, ...extra })

async function cleanup() {
  for (const u of created) {
    try {
      const { data: objs } = await admin.storage.from('post-media').list(u.id, { limit: 1000 })
      for (const folder of objs ?? []) {
        const { data: files } = await admin.storage.from('post-media').list(`${u.id}/${folder.name}`, { limit: 1000 })
        const paths = (files ?? []).map((f) => `${u.id}/${folder.name}/${f.name}`)
        if (paths.length) await admin.storage.from('post-media').remove(paths)
      }
      await admin.rpc('remove_openai_key', { p_user_id: u.id })
      await admin.from('calendars').delete().eq('user_id', u.id)
      await admin.from('generation_jobs').delete().eq('user_id', u.id)
      await admin.from('business_contexts').update({ current_version_id: null }).eq('user_id', u.id)
      await admin.auth.admin.deleteUser(u.id)
    } catch (e) {
      console.error('cleanup failed for', u.id, e)
    }
  }
}

try {
  await stub('/__reset', {})
  await stub('/__delay', { ms: 1500, chat_ms: 200 })
  const A = await makeUser('a', 'sk-test-aaaa')
  const B = await makeUser('b', 'sk-test-bbbb')

  // ── Story 1: auto wireframes from generate-calendar ─────────────────────────
  const { data: cal } = await admin
    .from('calendars')
    .insert({ user_id: A.id, month: '2031-03-01', goal: 'Smoke', frequency: 3, status: 'draft' })
    .select('*')
    .single()
  const gen = await callFn(A, 'generate-calendar', { calendar_id: cal!.id })
  check('generate-calendar succeeds', gen.status === 200, gen)
  const { data: items } = await admin.from('calendar_items').select('*').eq('calendar_id', cal!.id)
  const singles = (items ?? []).filter((i) => i.content_type === 'single_graphic')
  const others = (items ?? []).filter((i) => i.content_type !== 'single_graphic')
  check('response reports queued wireframes', gen.body?.wireframes_queued === singles.length, gen.body)
  const { data: autoJobs } = await admin.from('generation_jobs').select('*').eq('calendar_id', cal!.id)
  check('one auto wireframe job per single graphic', (autoJobs ?? []).length === singles.length &&
    autoJobs!.every((j) => j.kind === 'wireframe' && j.source === 'auto'), { jobs: autoJobs?.length, singles: singles.length })
  check('no jobs for carousel/video', others.length > 0 && !(autoJobs ?? []).some((j) => others.some((o) => o.id === j.item_id)))
  const allDone = await waitFor(async () => {
    const { data } = await admin.from('generation_jobs').select('status').eq('calendar_id', cal!.id)
    return (data ?? []).every((j) => terminal(j.status)) ? data : null
  }, 60000)
  check('auto wireframe jobs all succeed', !!allDone && allDone.every((j) => j.status === 'succeeded'), allDone)
  const { data: wfRows } = await admin
    .from('item_generations')
    .select('item_id, attempt_no, is_selected, graphic_prompt, alt_text, visual_style, copy_warnings, asset_requests')
    .in('item_id', singles.map((s) => s.id))
    .eq('kind', 'wireframe')
  check('each single graphic has exactly one selected wireframe with full row shape',
    singles.every((s) => (wfRows ?? []).filter((r) => r.item_id === s.id && r.is_selected).length === 1) &&
      (wfRows ?? []).every((r) => r.attempt_no === 1 && r.graphic_prompt && r.alt_text && r.visual_style &&
        Array.isArray(r.copy_warnings) && Array.isArray(r.asset_requests)), wfRows)
  const { data: after } = await admin.from('calendar_items').select('id, status, lifecycle_stage').in('id', singles.map((s) => s.id))
  check('items wireframe_ready + lifecycle generated', (after ?? []).every((i) => i.status === 'wireframe_ready' && i.lifecycle_stage === 'generated'), after)

  // ── Story 8: regeneration while wireframe jobs are queued ───────────────────
  await stub('/__delay', { chat_ms: 4000 })
  const gen2 = await callFn(A, 'generate-calendar', { calendar_id: cal!.id })
  check('regenerate succeeds', gen2.status === 200, gen2)
  const { data: newItems } = await admin.from('calendar_items').select('id, content_type').eq('calendar_id', cal!.id)
  const gen3 = await callFn(A, 'generate-calendar', { calendar_id: cal!.id }) // while gen2's jobs are queued/running
  check('regenerate again while jobs pending succeeds', gen3.status === 200, gen3)
  const { data: gen2Jobs } = await admin.from('generation_jobs').select('status, error_code, item_id')
    .in('item_id', (newItems ?? []).map((i) => i.id))
  const { data: orphanJobs } = await admin.from('generation_jobs').select('status, error_code, error_message')
    .eq('user_id', A.id).eq('kind', 'wireframe').is('item_id', null)
  check('jobs of replaced items are canceled or end without writing (no queued orphans)',
    (gen2Jobs ?? []).length === 0 && (orphanJobs ?? []).every((j) => j.status !== 'queued'), { gen2Jobs, orphanJobs })
  check('queued jobs canceled with "Month was regenerated." or "Post was removed."',
    (orphanJobs ?? []).some((j) => j.error_code === 'month_regenerated' || j.error_code === 'item_removed'), orphanJobs)
  await stub('/__delay', { chat_ms: 200 })
  await waitFor(async () => {
    const { data } = await admin.from('generation_jobs').select('status').eq('user_id', A.id).in('status', ['queued', 'running'])
    return (data ?? []).length === 0
  }, 60000)
  const { data: finalItems } = await admin.from('calendar_items').select('id, content_type').eq('calendar_id', cal!.id)
  const finalSingles = (finalItems ?? []).filter((i) => i.content_type === 'single_graphic')
  const { data: finalWf } = await admin.from('item_generations').select('item_id').eq('kind', 'wireframe')
    .in('item_id', finalSingles.map((i) => i.id))
  check('after regeneration only the new items get wireframes (one each)',
    finalSingles.every((s) => (finalWf ?? []).filter((w) => w.item_id === s.id).length === 1), finalWf?.length)
  const { count: orphanGens } = await admin.from('generation_jobs').select('id', { count: 'exact', head: true })
    .eq('user_id', A.id).eq('status', 'running')
  check('no jobs left running', orphanGens === 0)

  // ── Manual wireframe vs queue ───────────────────────────────────────────────
  const manualCal = (await admin.from('calendars').insert({ user_id: A.id, month: '2031-04-01', goal: 'm', frequency: 1, status: 'ready' }).select('*').single()).data!
  const mItem = await addItem(A, manualCal.id, 'Manual item')
  await stub('/__delay', { chat_ms: 3000 })
  // Block A's wireframe lane: per-user cap 2, so queue 3 and the 3rd stays queued for a while.
  const blockers = [await addItem(A, manualCal.id, 'Blocker 1'), await addItem(A, manualCal.id, 'Blocker 2')]
  // Separate inserts: rows inserted in one statement share created_at, so FIFO order among them is by id.
  for (const i of [...blockers, mItem]) {
    await admin.from('generation_jobs').insert({ user_id: A.id, calendar_id: manualCal.id, item_id: i.id, kind: 'wireframe', source: 'auto' })
  }
  await sleep(300)
  await stub('/__delay', { chat_ms: 200 })
  const manual = await callFn(A, 'generate-wireframe', { item_id: mItem.id })
  check('manual wireframe succeeds while an auto job is queued', manual.status === 200, manual)
  const mJobs = await jobsFor(mItem.id)
  check('queued auto job canceled as replaced_by_manual', mJobs[0]?.status === 'canceled' && mJobs[0]?.error_code === 'replaced_by_manual', mJobs)
  const mItemAfter = (await admin.from('calendar_items').select('status, lifecycle_stage').eq('id', mItem.id).single()).data
  check('manual wireframe sets status + lifecycle server-side', mItemAfter?.status === 'wireframe_ready' && mItemAfter?.lifecycle_stage === 'generated', mItemAfter)
  await waitFor(async () => (await jobsFor(blockers[1].id)).every((j) => terminal(j.status)), 20000)

  // ── DB / RLS ────────────────────────────────────────────────────────────────
  const aJob = (await jobsFor(blockers[0].id))[0]
  const ins = await A.client.from('generation_jobs').insert({ user_id: A.id, item_id: mItem.id, kind: 'image' })
  check('client insert into generation_jobs denied', !!ins.error, ins.error)
  const upd = await A.client.from('generation_jobs').update({ status: 'succeeded' }).eq('id', aJob.id).select('id')
  check('client update denied', !!upd.error || (upd.data ?? []).length === 0, upd)
  const del = await A.client.from('generation_jobs').delete().eq('id', aJob.id).select('id')
  check('client delete denied', !!del.error || (del.data ?? []).length === 0, del)
  for (const [fn, args] of [
    ['claim_generation_job', { p_kind: 'image', p_worker: 'x', p_per_user: 1, p_global: 1, p_lease_seconds: 60 }],
    ['finish_generation_job', { p_job_id: aJob.id, p_token: aJob.id, p_outcome: 'failed', p_code: null, p_message: null }],
    ['persist_wireframe', { p_user_id: A.id, p_item_id: mItem.id, p_rows: [], p_feedback: null }],
    ['reap_stale_generation_jobs', {}],
  ] as const) {
    const r = await A.client.rpc(fn, args)
    check(`authenticated cannot call ${fn}`, !!r.error && /permission denied/i.test(r.error.message), r.error)
  }
  const bSees = await B.client.from('generation_jobs').select('id').eq('user_id', A.id)
  check("B sees none of A's jobs", (bSees.data ?? []).length === 0, bSees)
  const bCancel = await B.client.rpc('cancel_generation_job', { p_job_id: aJob.id })
  check("B cannot cancel A's job", bCancel.error?.hint === 'not_found', bCancel.error)
  const bEnq = await enqueue(B, mItem.id)
  check("B cannot enqueue on A's item", bEnq.error?.hint === 'not_found', bEnq.error)
  const carousel = await addItem(A, manualCal.id, 'Carousel', 'carousel')
  check('enqueue on carousel -> invalid_item', (await enqueue(A, carousel.id)).error?.hint === 'invalid_item')
  const noWf = await addItem(A, manualCal.id, 'No wireframe')
  check('enqueue without wireframe -> no_wireframe', (await enqueue(A, noWf.id)).error?.hint === 'no_wireframe')

  // ── Story 2/6: queued graphics, FIFO per user, idempotent enqueue ───────────
  await stub('/__reset', {})
  await stub('/__delay', { ms: 2500 })
  const gItems: { id: string }[] = []
  for (let i = 0; i < 3; i++) {
    const it = await addItem(A, manualCal.id, `Graphic ${i}`)
    await addWireframe(it.id)
    gItems.push(it)
  }
  const bCal = (await admin.from('calendars').insert({ user_id: B.id, month: '2031-04-01', goal: 'b', frequency: 1, status: 'ready' }).select('*').single()).data!
  const bItem = await addItem(B, bCal.id, 'B graphic')
  await addWireframe(bItem.id)
  const [e1, e1dup] = await Promise.all([enqueue(A, gItems[0].id), enqueue(A, gItems[0].id)])
  check('double enqueue returns the same job', !!e1.data && e1.data.id === e1dup.data?.id, { e1, e1dup })
  const e2 = await enqueue(A, gItems[1].id, { p_feedback: 'Bigger headline' })
  const e3 = await enqueue(A, gItems[2].id)
  const eB = await enqueue(B, bItem.id)
  const activeCount = (await jobsFor(gItems[0].id)).filter((j) => ['queued', 'running'].includes(j.status)).length
  check('one active image job per item', activeCount === 1)
  const wireLocked = await callFn(A, 'generate-wireframe', { item_id: gItems[2].id })
  check('generate-wireframe 409 job_active while a graphic is queued', wireLocked.status === 409 && wireLocked.body?.code === 'job_active', wireLocked)
  const results = await Promise.all([e1, e2, e3, eB].map((e) => waitJob(e.data!.id, 60000)))
  check('all image jobs succeed', results.every((r) => r?.status === 'succeeded'), results.map((r) => r?.status))
  const log: { key_last_four: string; started_at: number; ended_at: number; path: string }[] = await stub('/__log')
  const aCalls = log.filter((l) => l.key_last_four === 'aaaa' && l.path.startsWith('/v1/images'))
  const bCalls = log.filter((l) => l.key_last_four === 'bbbb' && l.path.startsWith('/v1/images'))
  check("A's renders strictly sequential", aCalls.length === 3 && aCalls.every((c, i) => i === 0 || c.started_at >= aCalls[i - 1].ended_at), aCalls)
  const startedOrder = results.slice(0, 3).map((r) => r!.started_at)
  check("A's jobs started in enqueue order", startedOrder.every((s, i) => i === 0 || s >= startedOrder[i - 1]), startedOrder)
  check("B's render overlapped A's (global cap 2)", bCalls.length === 1 && aCalls.some((a) => a.started_at < bCalls[0].ended_at && bCalls[0].started_at < a.ended_at), { aCalls, bCalls })
  const { data: imgRows } = await admin.from('item_generations').select('item_id, attempt_no, is_selected, storage_path, user_feedback, visual_style')
    .eq('kind', 'image').in('item_id', gItems.map((g) => g.id))
  check('image rows: attempt 1, selected, path, style, feedback stored',
    (imgRows ?? []).length === 3 && imgRows!.every((r) => r.attempt_no === 1 && r.is_selected && r.storage_path?.startsWith(`${A.id}/${r.item_id}/attempt-1-slide-0.png`) && r.visual_style === 'modern_saas_hero') &&
      imgRows!.find((r) => r.item_id === gItems[1].id)?.user_feedback === 'Bigger headline', imgRows)
  const { data: file } = await admin.storage.from('post-media').download(`${A.id}/${gItems[0].id}/attempt-1-slide-0.png`)
  const sig = file ? new Uint8Array(await file.slice(0, 4).arrayBuffer()) : null
  check('PNG uploaded to post-media', !!sig && sig[0] === 0x89 && sig[1] === 0x50, sig)
  check('item status generated after render', (await admin.from('calendar_items').select('status').eq('id', gItems[0].id).single()).data?.status === 'generated')

  // ── Story 4: cancel ─────────────────────────────────────────────────────────
  await stub('/__reset', {})
  await stub('/__delay', { ms: 3000 })
  const r1 = await enqueue(A, gItems[0].id)
  const r2 = await enqueue(A, gItems[1].id)
  await waitFor(async () => (await job(r1.data!.id))?.status === 'running', 10000, 100)
  const c2 = await A.client.rpc('cancel_generation_job', { p_job_id: r2.data!.id })
  check('cancel queued job -> canceled', c2.data?.status === 'canceled', c2)
  const c1 = await A.client.rpc('cancel_generation_job', { p_job_id: r1.data!.id })
  check('cancel running job -> Already started.', c1.error?.hint === 'already_started' && c1.error.message === 'Already started.', c1.error)
  await waitJob(r1.data!.id)
  await sleep(1000)
  const imageCalls = ((await stub('/__log')) as { path: string }[]).filter((l) => l.path.startsWith('/v1/images'))
  check('canceled job made no OpenAI call', imageCalls.length === 1, imageCalls)
  check('cancel left item status untouched', (await admin.from('calendar_items').select('status').eq('id', gItems[1].id).single()).data?.status === 'generated')

  // ── Story 5: failures and retries ───────────────────────────────────────────
  await stub('/__reset', {})
  await stub('/__delay', { ms: 200 })
  await stub('/__fail', { status: 500, count: 1 })
  const f1 = await enqueue(A, gItems[0].id)
  const f1done = await waitJob(f1.data!.id, 30000)
  check('transient 500 retried then succeeded (attempts 2)', f1done?.status === 'succeeded' && f1done?.attempts === 2, f1done)
  const attemptsBefore = (await admin.from('item_generations').select('attempt_no').eq('item_id', gItems[0].id).eq('kind', 'image')).data!.map((r) => r.attempt_no)
  check('one logical job bumps attempt_no once', Math.max(...attemptsBefore) === 3 && attemptsBefore.filter((n) => n === 3).length === 1, attemptsBefore)
  const { data: selCount } = await admin.from('item_generations').select('id').eq('item_id', gItems[0].id).eq('kind', 'image').eq('is_selected', true)
  check('exactly one selected image per slide', (selCount ?? []).length === 1)

  await stub('/__fail', { status: 500, count: 5 })
  const f2 = await enqueue(A, gItems[2].id) // gItems[2] status 'generated' (regenerate)
  const f2done = await waitJob(f2.data!.id, 40000)
  check('persistent 500 fails after 3 attempts', f2done?.status === 'failed' && f2done?.attempts === 3 && f2done?.error_code === 'openai_error', f2done)
  check('failure message is final (no "Retrying.")', !!f2done?.error_message && !/Retrying/.test(f2done.error_message), f2done?.error_message)
  check('regenerate failure restores status generated', (await admin.from('calendar_items').select('status').eq('id', gItems[2].id).single()).data?.status === 'generated')
  await stub('/__reset', {})
  await stub('/__delay', { ms: 200 })
  const retry = await A.client.rpc('retry_generation_job', { p_job_id: f2.data!.id })
  const retryDone = retry.data ? await waitJob(retry.data.id) : null
  check('retry of failed job succeeds', retryDone?.status === 'succeeded', { retry, retryDone })
  check('failed job superseded after retry', !!(await job(f2.data!.id))?.superseded_at)

  const first = await addItem(A, manualCal.id, 'First render')
  await addWireframe(first.id)
  await stub('/__fail', { status: 401, count: 1, body: '{"error":{"message":"Incorrect API key provided: sk-test-aaaa"}}' })
  const f3 = await enqueue(A, first.id)
  const f3done = await waitJob(f3.data!.id)
  check('401 fails immediately', f3done?.status === 'failed' && f3done?.attempts === 1 && f3done?.error_code === 'openai_error', f3done)
  check('error message has no key text', !/sk-/.test(f3done?.error_message ?? ''), f3done?.error_message)
  check('first-render failure restores wireframe_ready', (await admin.from('calendar_items').select('status').eq('id', first.id).single()).data?.status === 'wireframe_ready')
  await stub('/__fail', { status: 429, count: 1, body: '{"error":{"code":"insufficient_quota"}}' })
  const f4done = await waitJob((await enqueue(A, first.id)).data!.id)
  check('429 insufficient_quota fails immediately', f4done?.status === 'failed' && f4done?.attempts === 1, f4done)

  // No key: enqueue rejected up front; queued job fails at run time with no_openai_key.
  await stub('/__delay', { ms: 2500 })
  const slow = await enqueue(A, gItems[0].id)
  const queuedBehind = await enqueue(A, first.id)
  await waitFor(async () => (await job(slow.data!.id))?.status === 'running', 10000, 100)
  await sleep(500) // let the running job resolve its key first
  await admin.rpc('remove_openai_key', { p_user_id: A.id })
  const noKeyEnq = await enqueue(A, gItems[1].id)
  check('enqueue without key -> no_openai_key, no row', noKeyEnq.error?.hint === 'no_openai_key' && (await jobsFor(gItems[1].id)).every((j) => j.status !== 'queued'), noKeyEnq.error)
  const nk = await waitJob(queuedBehind.data!.id, 20000)
  check('queued job fails at run time with no_openai_key', nk?.status === 'failed' && nk?.error_code === 'no_openai_key' &&
    nk?.error_message === 'Add your OpenAI API key in Settings to generate content.', nk)
  await setKey(A)
  await stub('/__delay', { ms: 200 })
  const nkRetry = await A.client.rpc('retry_generation_job', { p_job_id: queuedBehind.data!.id })
  check('retry after adding the key succeeds', (await waitJob(nkRetry.data!.id))?.status === 'succeeded', nkRetry)
  await waitJob(slow.data!.id)

  // ── Story 8: deleting an item with a running / queued job ──────────────────
  await stub('/__delay', { ms: 4000 })
  const delItem = await addItem(A, manualCal.id, 'To delete')
  await addWireframe(delItem.id)
  const delQueuedItem = await addItem(A, manualCal.id, 'To delete queued')
  await addWireframe(delQueuedItem.id)
  const dj = await enqueue(A, delItem.id)
  const dq = await enqueue(A, delQueuedItem.id)
  await waitFor(async () => (await job(dj.data!.id))?.status === 'running', 10000, 100)
  await A.client.from('calendar_items').delete().eq('id', delQueuedItem.id)
  const dqAfter = await job(dq.data!.id)
  check('deleting an item cancels its queued job (trigger)', dqAfter?.status === 'canceled' && dqAfter?.error_code === 'item_removed', dqAfter)
  const delRes = await A.client.from('calendar_items').delete().eq('id', delItem.id)
  check('item with running job deletes fine', !delRes.error, delRes.error)
  const djDone = await waitJob(dj.data!.id, 20000)
  check('running job for deleted item ends canceled "Post was removed."', djDone?.status === 'canceled' && djDone?.error_message === 'Post was removed.', djDone)
  const { data: leftovers } = await admin.storage.from('post-media').list(`${A.id}/${delItem.id}`)
  check('no files left for deleted item', (leftovers ?? []).length === 0, leftovers)
  const { count: delGens } = await admin.from('item_generations').select('id', { count: 'exact', head: true }).eq('item_id', delItem.id)
  check('no generation rows for deleted item', delGens === 0)
  const calDelB = await B.client.from('calendars').delete().eq('id', bCal.id)
  check('B deletes own calendar with job history', !calDelB.error, calDelB.error)

  // ── Learning loops ──────────────────────────────────────────────────────────
  const { count: edits } = await admin.from('item_edits').select('id', { count: 'exact', head: true })
    .in('item_id', [...gItems, first, mItem].map((i) => i.id))
  check('no item_edits written by jobs', edits === 0, edits)
} catch (e) {
  failures++
  console.error('smoke aborted', e)
} finally {
  await stub('/__reset', {})
  await cleanup()
}
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`)
Deno.exit(failures === 0 ? 0 : 1)
