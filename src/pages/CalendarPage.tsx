import { useState } from 'react'
import { addMonths, format, startOfMonth } from 'date-fns'
import { CalendarPlus, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import type { CalendarItem } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { useCalendar, useItems } from '@/features/calendar/queries'
import { MonthWizard } from '@/features/calendar/MonthWizard'
import { MonthGrid } from '@/features/calendar/MonthGrid'
import { TrackingHeader } from '@/features/calendar/TrackingHeader'
import { ItemDrawer } from '@/features/calendar/ItemDrawer'
import { useOpenAIKeyStatus } from '@/features/settings/queries'

export function CalendarPage() {
  const [monthDate, setMonthDate] = useState(() => startOfMonth(new Date()))
  const [wizardOpen, setWizardOpen] = useState(false)
  const [selected, setSelected] = useState<CalendarItem | null>(null)

  const month = format(monthDate, 'yyyy-MM-dd')
  const calendar = useCalendar(month)
  const items = useItems(calendar.data?.id)

  const selectedItem = selected ? (items.data?.find((i) => i.id === selected.id) ?? selected) : null
  const hasPlan = !!calendar.data && calendar.data.status !== 'draft'

  const openaiKeyStatus = useOpenAIKeyStatus()
  const noKey = openaiKeyStatus.isSuccess && openaiKeyStatus.data.hasKey === false

  const planButton = (
    <Button
      onClick={() => setWizardOpen(true)}
      variant={hasPlan ? 'secondary' : 'primary'}
      disabled={noKey}
    >
      {hasPlan ? (
        <>
          <RefreshCw className="size-4" />
          Regenerate month
        </>
      ) : (
        <>
          <CalendarPlus className="size-4" />
          Plan this month
        </>
      )}
    </Button>
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setMonthDate((d) => addMonths(d, -1))} aria-label="Previous month">
            <ChevronLeft className="size-4" />
          </Button>
          <h1 className="w-44 text-center text-xl font-bold tracking-tight">
            {format(monthDate, 'MMMM yyyy')}
          </h1>
          <Button variant="ghost" size="sm" onClick={() => setMonthDate((d) => addMonths(d, 1))} aria-label="Next month">
            <ChevronRight className="size-4" />
          </Button>
        </div>

        {noKey ? <Tooltip label="Add your OpenAI API key in Settings first">{planButton}</Tooltip> : planButton}
      </div>

      {calendar.data?.status === 'generating' && (
        <div className="animate-pulse rounded-2xl border border-purple-200 bg-purple-50 p-4 text-sm text-purple-700">
          Generating your month calendar…
        </div>
      )}
      {calendar.data?.status === 'failed' && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Calendar generation failed — try “Regenerate month”.
        </div>
      )}

      {items.data && items.data.length > 0 && <TrackingHeader items={items.data} />}

      {hasPlan || (items.data && items.data.length > 0) ? (
        <>
          {calendar.data?.goal && (
            <p className="text-sm text-zinc-500">
              <span className="font-semibold text-zinc-700">Monthly goal:</span> {calendar.data.goal}
            </p>
          )}
          <MonthGrid month={month} items={items.data ?? []} onSelect={setSelected} />
        </>
      ) : calendar.isLoading ? (
        <div className="rounded-2xl border border-zinc-200 bg-white p-16 text-center text-sm text-zinc-400">
          Loading…
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-16 text-center">
          <CalendarPlus className="mx-auto mb-3 size-10 text-zinc-300" />
          <h2 className="text-lg font-semibold text-zinc-700">No plan for {format(monthDate, 'MMMM')} yet</h2>
          <p className="mx-auto mt-1 mb-5 max-w-md text-sm text-zinc-500">
            Set your posting frequency, monthly goal, and themes — the AI will lay out the whole
            month with suggested dates and times.
          </p>
          {noKey ? (
            <Tooltip label="Add your OpenAI API key in Settings first">
              <Button disabled>
                <CalendarPlus className="size-4" />
                Plan this month
              </Button>
            </Tooltip>
          ) : (
            <Button onClick={() => setWizardOpen(true)}>
              <CalendarPlus className="size-4" />
              Plan this month
            </Button>
          )}
        </div>
      )}

      <MonthWizard
        month={month}
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        isRegenerate={hasPlan}
      />
      <ItemDrawer item={selectedItem} onClose={() => setSelected(null)} />
    </div>
  )
}
