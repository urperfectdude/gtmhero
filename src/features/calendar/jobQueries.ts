// generation-job-queue: the signed-in user's queued/running/failed generation jobs, kept live via
// Supabase Realtime (RLS-filtered to the owner) with a polling fallback while anything is active.
// Jobs, cancels and retries never write item_edits.
import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { callRpc } from '@/lib/api'
import { useAuth } from '@/auth/AuthProvider'
import type { GenerationJob, GenerationJobKind } from '@/lib/types'

export const JOBS_KEY = ['generation-jobs'] as const

export const isActiveJob = (j: GenerationJob) => j.status === 'queued' || j.status === 'running'
/** What the cache holds: active jobs plus failed ones nobody has retried or replaced yet. */
const isShownJob = (j: GenerationJob) => isActiveJob(j) || (j.status === 'failed' && !j.superseded_at)
const byCreated = (a: GenerationJob, b: GenerationJob) =>
  a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)

export function useGenerationJobs() {
  const { session } = useAuth()
  return useQuery({
    queryKey: JOBS_KEY,
    enabled: !!session,
    queryFn: async (): Promise<GenerationJob[]> => {
      const { data, error } = await supabase
        .from('generation_jobs')
        .select('*')
        .or('status.in.(queued,running),and(status.eq.failed,superseded_at.is.null)')
        .order('created_at')
        .limit(500)
      if (error) throw error
      return (data as GenerationJob[]).filter((j) => j.item_id)
    },
    // Fallback if a Realtime event is missed (or the socket is blocked): poll only while active.
    refetchInterval: (q) => ((q.state.data ?? []).some(isActiveJob) ? 15000 : false),
  })
}

function upsertJob(queryClient: ReturnType<typeof useQueryClient>, row: GenerationJob) {
  queryClient.setQueryData<GenerationJob[]>(JOBS_KEY, (prev) => {
    if (!prev) return prev
    const rest = prev.filter((j) => j.id !== row.id)
    return isShownJob(row) && row.item_id ? [...rest, row].sort(byCreated) : rest
  })
}

/** Mount once (CalendarPage). Applies Realtime changes to the cache, and refreshes the affected
 * items/generations (debounced, batched) whenever a job changes state or leaves the active set. */
export function useGenerationJobsSync() {
  const { session } = useAuth()
  const userId = session?.user.id
  const queryClient = useQueryClient()
  const jobs = useGenerationJobs().data

  useEffect(() => {
    if (!userId) return
    const channel = supabase
      .channel(`generation-jobs:${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'generation_jobs', filter: `user_id=eq.${userId}` },
        (payload) => {
          const row = payload.new as GenerationJob | undefined
          if (row?.id) upsertJob(queryClient, row)
        },
      )
      .subscribe()
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [userId, queryClient])

  const previous = useRef<Map<string, GenerationJob> | null>(null)
  const pending = useRef<{ calendars: Set<string>; items: Set<string>; wireframeItems: Set<string> }>({
    calendars: new Set(),
    items: new Set(),
    wireframeItems: new Set(),
  })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!jobs) return
    const next = new Map(jobs.map((j) => [j.id, j]))
    const prev = previous.current
    previous.current = next
    if (!prev) return
    let changed = false
    for (const [id, old] of prev) {
      const now = next.get(id)
      if (now && now.status === old.status) continue
      changed = true
      if (old.calendar_id) pending.current.calendars.add(old.calendar_id)
      if (old.item_id) {
        pending.current.items.add(old.item_id)
        if (old.kind === 'wireframe') pending.current.wireframeItems.add(old.item_id)
      }
    }
    if (!changed) return
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const { calendars, items, wireframeItems } = pending.current
      // invalidateQueries only refetches queries that are mounted; others are just marked stale.
      for (const id of calendars) queryClient.invalidateQueries({ queryKey: ['items', id] })
      for (const id of items) queryClient.invalidateQueries({ queryKey: ['generations', id] })
      for (const id of wireframeItems) queryClient.invalidateQueries({ queryKey: ['reference-images', id] })
      pending.current = { calendars: new Set(), items: new Set(), wireframeItems: new Set() }
    }, 750)
  }, [jobs, queryClient])

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
}

export interface ItemJobs {
  wireframe?: GenerationJob
  image?: GenerationJob
}

/** Per item and kind: the active job if any, else the newest unsuperseded failed one. */
export function latestJobsByItem(jobs: GenerationJob[] | undefined): Map<string, ItemJobs> {
  const map = new Map<string, ItemJobs>()
  for (const job of jobs ?? []) {
    if (!job.item_id) continue
    const entry = map.get(job.item_id) ?? {}
    const current = entry[job.kind]
    if (!current || isActiveJob(job) || (!isActiveJob(current) && job.created_at >= current.created_at)) {
      entry[job.kind] = job
    }
    map.set(job.item_id, entry)
  }
  return map
}

/** 1-based position among the user's own queued jobs of the same kind (never other users'). */
export function queuePosition(jobs: GenerationJob[], job: GenerationJob): number {
  return (
    1 +
    jobs.filter((j) => j.kind === job.kind && j.status === 'queued' && j.id !== job.id && byCreated(j, job) < 0).length
  )
}

function ordinal(n: number): string {
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

const RUNNING_LABEL: Record<GenerationJobKind, string> = {
  wireframe: 'Drafting wireframe',
  image: 'Rendering graphic',
}

export function jobStatusLabel(job: GenerationJob, jobs: GenerationJob[]): string {
  switch (job.status) {
    case 'queued':
      return job.attempts > 0
        ? `Retrying soon (attempt ${job.attempts + 1} of ${job.max_attempts})`
        : `Queued, ${ordinal(queuePosition(jobs, job))} in line`
    case 'running':
      return job.attempts > 1
        ? `${RUNNING_LABEL[job.kind]}, attempt ${job.attempts} of ${job.max_attempts}`
        : RUNNING_LABEL[job.kind]
    case 'failed':
      return job.error_message || 'Generation failed. Try again.'
    case 'canceled':
      return 'Canceled'
    default:
      return 'Done'
  }
}

export function useEnqueueImageJob(itemId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { slide_index?: number; feedback?: string }) =>
      callRpc<GenerationJob>('enqueue_image_job', {
        p_item_id: itemId,
        p_slide_index: body.slide_index ?? null,
        p_feedback: body.feedback ?? null,
      }),
    onSuccess: (job) => {
      upsertJob(queryClient, job)
      queryClient.invalidateQueries({ queryKey: JOBS_KEY })
    },
  })
}

export function useCancelJob() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (jobId: string) => callRpc<GenerationJob>('cancel_generation_job', { p_job_id: jobId }),
    onSuccess: (job) => upsertJob(queryClient, job),
    onSettled: () => queryClient.invalidateQueries({ queryKey: JOBS_KEY }),
  })
}

export function useRetryJob() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (jobId: string) => callRpc<GenerationJob>('retry_generation_job', { p_job_id: jobId }),
    onSuccess: (job) => {
      upsertJob(queryClient, job)
      queryClient.invalidateQueries({ queryKey: JOBS_KEY })
    },
  })
}
