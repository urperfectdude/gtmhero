import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { invokeFunction } from '@/lib/api'
import type { Calendar, CalendarItem, ItemGeneration, LifecycleStage, PlanningInputs } from '@/lib/types'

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

      const { error } = await supabase.from('calendar_items').delete().eq('id', item.id)
      if (error) throw error
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['items', calendarId] }),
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

function stringify(value: unknown): string {
  if (value == null) return ''
  return Array.isArray(value) ? value.join(', ') : String(value)
}
