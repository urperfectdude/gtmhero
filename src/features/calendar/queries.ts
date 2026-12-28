import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { invokeFunction } from '@/lib/api'
import { useAuth } from '@/auth/AuthProvider'
import type {
  Calendar,
  CalendarItem,
  ItemGeneration,
  ItemReferenceImage,
  LifecycleStage,
  PlanningInputs,
} from '@/lib/types'
import { EXTENSION_FOR_REFERENCE_MIME, validateReferenceImageFile } from './referenceImageValidation'

export function useCalendar(month: string) {
  return useQuery({
    queryKey: ['calendar', month],
    queryFn: async (): Promise<Calendar | null> => {
      const { data, error } = await supabase
        .from('calendars')
        .select('*')
        .eq('month', month)
        .maybeSingle()
      if (error) throw error
      return data as Calendar | null
    },
  })
}

export function useItems(calendarId: string | undefined) {
  return useQuery({
    queryKey: ['items', calendarId],
    enabled: !!calendarId,
    queryFn: async (): Promise<CalendarItem[]> => {
      const { data, error } = await supabase
        .from('calendar_items')
        .select('*')
        .eq('calendar_id', calendarId!)
        .order('scheduled_at')
      if (error) throw error
      return data as CalendarItem[]
    },
  })
}

export function useGenerations(itemId: string | undefined) {
  return useQuery({
    queryKey: ['generations', itemId],
    enabled: !!itemId,
    queryFn: async (): Promise<ItemGeneration[]> => {
      const { data, error } = await supabase
        .from('item_generations')
        .select('*')
        .eq('item_id', itemId!)
        .order('attempt_no', { ascending: false })
        .order('slide_index')
      if (error) throw error
      return data as ItemGeneration[]
    },
  })
}

/** Drafts the month brief from the business context. Saves nothing. */
export function useSuggestBrief(month: string) {
  return useMutation({
    mutationFn: (notes: string) =>
      invokeFunction<{ brief: string; frequency: number | null }>('suggest-brief', { month, notes }),
  })
}

export function useGenerateCalendar(month: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      goal: string
      frequency: number
      themes: string[]
      notes: string
      planningInputs: PlanningInputs
    }) => {
      // Upsert the calendar row, then let the edge function fill it.
      const { data: userData } = await supabase.auth.getUser()
      const { data: calendar, error } = await supabase
        .from('calendars')
        .upsert(
          {
            user_id: userData.user!.id,
            month,
            goal: input.goal,
            frequency: input.frequency,
            themes: input.themes,
            notes: input.notes || null,
            status: 'draft',
            planning_inputs: input.planningInputs,
          },
          { onConflict: 'user_id,month' },
        )
        .select('*')
        .single()
      if (error) throw error
      await invokeFunction('generate-calendar', { calendar_id: calendar.id })
      return calendar as Calendar
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['calendar', month] })
      queryClient.invalidateQueries({ queryKey: ['items'] })
      // generate-calendar queues an auto wireframe job per single graphic (generation-job-queue).
      queryClient.invalidateQueries({ queryKey: ['generation-jobs'] })
    },
  })
}

/** Updates item fields and records each change in item_edits for AI learning. */
export function useUpdateItem(calendarId: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ item, changes }: { item: CalendarItem; changes: Partial<CalendarItem> }) => {
      const { error } = await supabase.from('calendar_items').update(changes).eq('id', item.id)
      if (error) throw error

      const editRows = Object.entries(changes)
        .filter(([field, value]) => {
          const old = item[field as keyof CalendarItem]
          return field !== 'status' && field !== 'lifecycle_stage' && JSON.stringify(old) !== JSON.stringify(value)
        })
        .map(([field, value]) => ({
          item_id: item.id,
          field,
          old_value: stringify(item[field as keyof CalendarItem]),
          new_value: stringify(value),
        }))
      if (editRows.length > 0) {
        const { error: editError } = await supabase.from('item_edits').insert(editRows)
        if (editError) throw editError
      }
    },
    onSuccess: (_data, { item }) => {
      queryClient.invalidateQueries({ queryKey: ['items', calendarId] })
      queryClient.invalidateQueries({ queryKey: ['scheduled-at-edit', item.id] })
      queryClient.invalidateQueries({ queryKey: ['scheduled-at-edits'] })
    },
  })
}

/** Finds the calendar row for a month, creating an empty one if it doesn't
 * exist yet. Deliberately not an upsert (unlike useGenerateCalendar): a quick
 * manual "+ Add item" must never overwrite an already-planned month's
 * goal/frequency/themes/notes/planning_inputs. */
export async function getOrCreateCalendar(month: string): Promise<Calendar> {
  const { data: existing, error: selectError } = await supabase
    .from('calendars')
    .select('*')
    .eq('month', month)
    .maybeSingle()
  if (selectError) throw selectError
  if (existing) return existing as Calendar

  const { data: userData } = await supabase.auth.getUser()
  const { data: created, error: insertError } = await supabase
    .from('calendars')
    .insert({
      user_id: userData.user!.id,
      month,
      goal: '',
      frequency: 3,
      status: 'draft',
    })
    .select('*')
    .single()
  if (insertError) throw insertError
  return created as Calendar
}

/** Creates a manually-added item (not AI-generated). No item_edits row is
 * written — there is no "AI original" to diff against yet. */
export function useCreateItem(month: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { date: string; time: string; title: string }): Promise<CalendarItem> => {
      const calendar = await getOrCreateCalendar(month)
      const { data, error } = await supabase
        .from('calendar_items')
        .insert({
          calendar_id: calendar.id,
          scheduled_at: `${input.date}T${input.time}:00`,
          title: input.title,
          caption: '',
          hashtags: [],
          content_type: 'single_graphic',
          theme: null,
          status: 'suggested',
          priority: 'medium',
          lifecycle_stage: 'idea',
          position: 0,
        })
        .select('*')
        .single()
      if (error) throw error
      return data as CalendarItem
    },
    onSuccess: (item) => {
      queryClient.invalidateQueries({ queryKey: ['calendar', month] })
      queryClient.invalidateQueries({ queryKey: ['items', item.calendar_id] })
    },
  })
}

/** Deletes an item permanently: removes any generated media from Storage,
 * then the row itself (item_generations/item_edits cascade via existing FKs).
 * No item_edits row is written — deletion is not a field edit. */
export function useDeleteItem(calendarId: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (item: CalendarItem) => {
      const { data: generations, error: genError } = await supabase
        .from('item_generations')
        .select('storage_path')
        .eq('item_id', item.id)
        .not('storage_path', 'is', null)
      if (genError) throw genError

      const paths = (generations ?? [])
        .map((g) => g.storage_path)
        .filter((p): p is string => !!p)
      if (paths.length > 0) {
        const { error: storageError } = await supabase.storage.from('post-media').remove(paths)
        if (storageError) throw storageError
      }

      // Best-effort: reference-image uploads (rows cascade with the item). Never blocks deletion.
      try {
        const { data: refs } = await supabase
          .from('item_reference_images')
          .select('storage_path')
          .eq('item_id', item.id)
        const refPaths = (refs ?? []).map((r) => r.storage_path as string)
        if (refPaths.length > 0) await supabase.storage.from('post-references').remove(refPaths)
      } catch {
        // ignore
      }

      const { error } = await supabase.from('calendar_items').delete().eq('id', item.id)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['items', calendarId] })
      // The delete trigger cancels the item's queued jobs.
      queryClient.invalidateQueries({ queryKey: ['generation-jobs'] })
    },
  })
}

/** Batched read for MonthGrid: which of these items have ever had their
 * scheduled_at edited (drives "Suggested time" vs "Time" labeling). */
export function useScheduledAtEditedIds(itemIds: string[]) {
  const key = itemIds.slice().sort().join(',')
  return useQuery({
    queryKey: ['scheduled-at-edits', key],
    enabled: itemIds.length > 0,
    queryFn: async (): Promise<Set<string>> => {
      const { data, error } = await supabase
        .from('item_edits')
        .select('item_id')
        .eq('field', 'scheduled_at')
        .in('item_id', itemIds)
      if (error) throw error
      return new Set((data ?? []).map((row) => row.item_id))
    },
  })
}

/** Single-item variant for ItemDrawer's Time field label. */
export function useHasScheduledAtEdit(itemId: string | undefined) {
  return useQuery({
    queryKey: ['scheduled-at-edit', itemId],
    enabled: !!itemId,
    queryFn: async (): Promise<boolean> => {
      const { data, error } = await supabase
        .from('item_edits')
        .select('id')
        .eq('item_id', itemId!)
        .eq('field', 'scheduled_at')
        .limit(1)
      if (error) throw error
      return (data ?? []).length > 0
    },
  })
}

// lifecycle_stage auto-advancement: conditional client-side updates fired
// right after the existing status-changing call sites (GenerationPanel's
// wireframe-generate success and markDownloaded()). The `in(allowedFrom)`
// clause is the whole "never regress a stage the user already advanced"
// guarantee — a single atomic conditional write, no read-then-write race.
// Wireframe advancement itself now happens server-side in the persist_wireframe SQL function
// (migration 20260711000001), which mirrors WIREFRAME_ADVANCE_FROM for both manual and queued
// wireframes; keep the two in sync.
export const WIREFRAME_ADVANCE_FROM: LifecycleStage[] = ['idea', 'draft']
export const PUBLISH_ADVANCE_FROM: LifecycleStage[] = ['idea', 'draft', 'generated', 'reviewed', 'approved']

export async function bumpLifecycleStage(itemId: string, target: LifecycleStage, allowedFrom: LifecycleStage[]) {
  await supabase.from('calendar_items').update({ lifecycle_stage: target }).eq('id', itemId).in('lifecycle_stage', allowedFrom)
}

/** Shared download-completion sequence: flips status/lifecycle exactly like
 * ImageGallery's PNG/ZIP downloads did originally, reused verbatim by
 * CarouselPanel's .txt download so both content types reach
 * status='downloaded'/lifecycle_stage='published' identically. Caller is
 * responsible for invalidating ['items', item.calendar_id] afterwards. */
export async function markDownloaded(item: CalendarItem) {
  await supabase.from('calendar_items').update({ status: 'downloaded' }).eq('id', item.id)
  await bumpLifecycleStage(item.id, 'published', PUBLISH_ADVANCE_FROM)
}

// ── Reference images (post-asset-requests) ─────────────────────────────────
// Uploads belong to the item (not a wireframe attempt). None of these write item_edits or touch
// calendar_items.status/lifecycle_stage, and none trigger generation.

export const MAX_ITEM_REFERENCES = 5
export const MAX_USER_ADDED_REFERENCES = 2
const REFERENCE_BUCKET = 'post-references'
const CAP_TOTAL_MESSAGE = `This post already has ${MAX_ITEM_REFERENCES} reference images. Remove one to add another.`
const CAP_USER_ADDED_MESSAGE = `You can add up to ${MAX_USER_ADDED_REFERENCES} extra images per post.`

export function useReferenceImages(itemId: string | undefined) {
  return useQuery({
    queryKey: ['reference-images', itemId],
    enabled: !!itemId,
    queryFn: async (): Promise<ItemReferenceImage[]> => {
      const { data, error } = await supabase
        .from('item_reference_images')
        .select('*')
        .eq('item_id', itemId!)
        .order('created_at')
      if (error) throw error
      return data as ItemReferenceImage[]
    },
  })
}

async function uploadReferenceObject(userId: string, itemId: string, file: File) {
  const validation = validateReferenceImageFile(file)
  if (!validation.ok) throw new Error(validation.message)
  const path = `${userId}/${itemId}/${crypto.randomUUID()}.${EXTENSION_FOR_REFERENCE_MIME[validation.mimeType]}`
  const { error } = await supabase.storage
    .from(REFERENCE_BUCKET)
    .upload(path, file, { contentType: validation.mimeType })
  if (error) throw error
  return { path, mimeType: validation.mimeType }
}

function friendlyCapError(err: unknown): unknown {
  const message = err && typeof err === 'object' && 'message' in err ? String(err.message) : ''
  if (!message.includes('reference_image_cap')) return err
  return new Error(message.includes('added') ? CAP_USER_ADDED_MESSAGE : CAP_TOTAL_MESSAGE)
}

export function useUploadReferenceImage(item: CalendarItem) {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  return useMutation({
    mutationFn: async (input: {
      file: File
      source: 'requested' | 'user_added'
      label: string
      detail?: string | null
      zone?: string | null
      requestId?: string | null
      generationId?: string | null
    }) => {
      const userId = session?.user.id
      if (!userId) throw new Error('Not signed in.')

      const validation = validateReferenceImageFile(input.file)
      if (!validation.ok) throw new Error(validation.message)

      // Checked against fresh rows, not stale cache. The DB trigger is the final guard.
      const { data: existing, error: countError } = await supabase
        .from('item_reference_images')
        .select('source')
        .eq('item_id', item.id)
      if (countError) throw countError
      if ((existing ?? []).length >= MAX_ITEM_REFERENCES) throw new Error(CAP_TOTAL_MESSAGE)
      if (
        input.source === 'user_added' &&
        (existing ?? []).filter((r) => r.source === 'user_added').length >= MAX_USER_ADDED_REFERENCES
      ) {
        throw new Error(CAP_USER_ADDED_MESSAGE)
      }

      const { path, mimeType } = await uploadReferenceObject(userId, item.id, input.file)
      const { error: insertError } = await supabase.from('item_reference_images').insert({
        item_id: item.id,
        user_id: userId,
        source: input.source,
        request_id: input.source === 'requested' ? input.requestId : null,
        generation_id: input.generationId ?? null,
        label: input.label.trim().slice(0, 60) || 'Reference image',
        detail: input.detail?.trim().slice(0, 140) || null,
        zone: input.zone?.trim().slice(0, 60) || null,
        storage_path: path,
        filename: input.file.name.slice(0, 200),
        mime_type: mimeType,
        byte_size: input.file.size,
      })
      if (insertError) {
        await supabase.storage.from(REFERENCE_BUCKET).remove([path]).catch(() => undefined)
        throw friendlyCapError(insertError)
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['reference-images', item.id] }),
  })
}

/** Writes a new object (the extension may change), repoints the row, then removes the old object. */
export function useReplaceReferenceImage(item: CalendarItem) {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  return useMutation({
    mutationFn: async ({ ref, file }: { ref: ItemReferenceImage; file: File }) => {
      const userId = session?.user.id
      if (!userId) throw new Error('Not signed in.')
      const { path, mimeType } = await uploadReferenceObject(userId, item.id, file)
      const { error } = await supabase
        .from('item_reference_images')
        .update({
          storage_path: path,
          filename: file.name.slice(0, 200),
          mime_type: mimeType,
          byte_size: file.size,
          updated_at: new Date().toISOString(),
        })
        .eq('id', ref.id)
      if (error) {
        await supabase.storage.from(REFERENCE_BUCKET).remove([path]).catch(() => undefined)
        throw error
      }
      await supabase.storage.from(REFERENCE_BUCKET).remove([ref.storage_path]).catch(() => undefined)
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['reference-images', item.id] }),
  })
}

export function useRemoveReferenceImage(item: CalendarItem) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (ref: ItemReferenceImage) => {
      const { error: storageError } = await supabase.storage.from(REFERENCE_BUCKET).remove([ref.storage_path])
      if (storageError) throw storageError
      const { error } = await supabase.from('item_reference_images').delete().eq('id', ref.id)
      if (error) throw error
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['reference-images', item.id] }),
  })
}

/** Dismiss/restore an AI request on a wireframe attempt. Not an item_edit. */
export function useSetAssetRequestDismissed(item: CalendarItem) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      generation,
      requestId,
      dismissed,
    }: {
      generation: ItemGeneration
      requestId: string
      dismissed: boolean
    }) => {
      const current = (generation.dismissed_asset_request_ids ?? []).filter((id) => id !== requestId)
      const next = dismissed ? [...current, requestId] : current
      const { error } = await supabase
        .from('item_generations')
        .update({ dismissed_asset_request_ids: next })
        .eq('id', generation.id)
      if (error) throw error
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['generations', item.id] }),
  })
}

function stringify(value: unknown): string {
  if (value == null) return ''
  return Array.isArray(value) ? value.join(', ') : String(value)
}
