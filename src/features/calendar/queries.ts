import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { invokeFunction } from '@/lib/api'
import type { Calendar, CalendarItem, ItemGeneration } from '@/lib/types'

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
          return field !== 'status' && JSON.stringify(old) !== JSON.stringify(value)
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['items', calendarId] }),
  })
}

function stringify(value: unknown): string {
  if (value == null) return ''
  return Array.isArray(value) ? value.join(', ') : String(value)
}
