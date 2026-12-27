import { useMemo, useState } from 'react'
import { addMonths, format, startOfMonth } from 'date-fns'
import { CalendarPlus, ChevronLeft, ChevronRight, Plus, RefreshCw } from 'lucide-react'
import type { CalendarItem } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Notice } from '@/components/ui/notice'
import { PageHeader } from '@/components/ui/page-header'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states'
import { useCalendar, useItems, useScheduledAtEditedIds } from '@/features/calendar/queries'
import { MonthWizard } from '@/features/calendar/MonthWizard'
import { MonthAgenda } from '@/features/calendar/MonthAgenda'
import { MonthGrid } from '@/features/calendar/MonthGrid'
import { TrackingHeader } from '@/features/calendar/TrackingHeader'
import { ItemDrawer } from '@/features/calendar/ItemDrawer'
import { OpenAIKeyDialog } from '@/features/settings/OpenAIKeyDialog'
import { useOpenAIKeyStatus } from '@/features/settings/queries'
import { latestJobsByItem, useGenerationJobs, useGenerationJobsSync } from '@/features/calendar/jobQueries'

const NO_EDITED_IDS = new Set<string>()

export function CalendarPage() {
  const [monthDate, setMonthDate] = useState(() => startOfMonth(new Date()))
  const [wizardOpen, setWizardOpen] = useState(false)
  const [keyOpen, setKeyOpen] = useState(false)
  const [selected, setSelected] = useState<CalendarItem | null>(null)
  const [creating, setCreating] = useState<{ date: string } | null>(null)

  const month = format(monthDate, 'yyyy-MM-dd')
  const calendar = useCalendar(month)
  const items = useItems(calendar.data?.id)
  const editedTimeIds = useScheduledAtEditedIds(items.data?.map((i) => i.id) ?? [])
  // generation-job-queue: live job status (Realtime + polling fallback) for the grid and drawer.
  useGenerationJobsSync()
  const jobs = useGenerationJobs()
  const jobsByItem = useMemo(() => latestJobsByItem(jobs.data), [jobs.data])

  const selectedItem = selected ? (items.data?.find((i) => i.id === selected.id) ?? selected) : null
  const hasPlan = !!calendar.data && calendar.data.status !== 'draft'
  const hasItems = !!items.data && items.data.length > 0

  // A month with no calendar row has no items to load. Until we know what the month holds, nothing
  // that could write over it is offered.
  const loaded = calendar.data === null || (!!calendar.data && items.data !== undefined)
  const failed = !loaded && (calendar.isError || items.isError)
  const refreshFailed = loaded && (calendar.isError || items.isError)

  function reload() {
    if (calendar.isError) void calendar.refetch()
    if (items.isError) void items.refetch()
  }

  const openaiKeyStatus = useOpenAIKeyStatus()
  const noKey = openaiKeyStatus.data?.hasKey === false

  const showMonth = hasPlan || hasItems
  const planButton = (
    <Button onClick={() => (noKey ? setKeyOpen(true) : setWizardOpen(true))} variant={hasPlan ? 'secondary' : 'primary'}>
      {hasPlan ? <RefreshCw className="size-4" /> : <CalendarPlus className="size-4" />}
      {hasPlan ? 'Regenerate month' : 'Plan this month'}
    </Button>
  )

  const monthProps = {
    month,
    items: items.data ?? [],
    editedTimeIds: editedTimeIds.data ?? NO_EDITED_IDS,
    jobsByItem,
    onSelect: setSelected,
    onAddItem: (date: Date) => setCreating({ date: format(date, 'yyyy-MM-dd') }),
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <div className="-ml-2 flex items-center gap-1">
            <Button variant="ghost" size="icon" onClick={() => setMonthDate((d) => addMonths(d, -1))} aria-label="Previous month">
              <ChevronLeft className="size-5" />
            </Button>
            <h1 className="type-h2 min-w-44 text-center" aria-live="polite">
              {format(monthDate, 'MMMM yyyy')}
            </h1>
            <Button variant="ghost" size="icon" onClick={() => setMonthDate((d) => addMonths(d, 1))} aria-label="Next month">
              <ChevronRight className="size-5" />
            </Button>
          </div>
        }
        actions={
          loaded && (
            <>
              <Button variant="secondary" onClick={() => setCreating({ date: format(new Date(), 'yyyy-MM-dd') })}>
                <Plus className="size-4" />
                Add item
              </Button>
              {/* The empty month below has its own, single, plan button. */}
              {showMonth && planButton}
            </>
          )
        }
      />

      {refreshFailed && (
        <Notice
          tone="warning"
          action={
            <Button size="sm" variant="secondary" onClick={reload} loading={calendar.isFetching || items.isFetching}>
              Retry
            </Button>
          }
        >
          We couldn't refresh this month. You may be seeing an older version.
        </Notice>
      )}
      {jobs.isError && (
        <Notice
          tone="warning"
          action={
            <Button size="sm" variant="secondary" onClick={() => jobs.refetch()} loading={jobs.isFetching}>
              Retry
            </Button>
          }
        >
          We couldn't load live generation status. Queued, running or failed work may not show here.
        </Notice>
      )}
      {calendar.data?.status === 'generating' && <Notice tone="busy">Generating your month calendar…</Notice>}
      {calendar.data?.status === 'failed' && (
        <Notice tone="danger">Calendar generation failed. Try “Regenerate month”.</Notice>
      )}

      {failed ? (
        <Card>
          <ErrorState
            title={`We couldn't load ${format(monthDate, 'MMMM')}. Your plan is not affected.`}
            onRetry={reload}
            className="py-12"
          />
        </Card>
      ) : !loaded ? (
        <Card>
          <LoadingState label={`Loading ${format(monthDate, 'MMMM')}…`} className="py-12" />
        </Card>
      ) : showMonth ? (
        <>
          <TrackingHeader items={items.data ?? []} goal={calendar.data?.goal} />
          <div className="hidden md:block">
            <MonthGrid {...monthProps} calendarId={calendar.data?.id} />
          </div>
          <div className="md:hidden">
            <MonthAgenda {...monthProps} />
          </div>
        </>
      ) : (
        <EmptyState
          icon={CalendarPlus}
          title={`No plan for ${format(monthDate, 'MMMM')} yet`}
          action={
            <>
              {planButton}
              {noKey && <p className="text-sm text-body">You will connect your own OpenAI account first. OpenAI bills you directly.</p>}
            </>
          }
        >
          Set your posting frequency, monthly goal, and themes, and the AI will lay out the whole
          month with suggested dates and times.
        </EmptyState>
      )}

      <OpenAIKeyDialog
        open={keyOpen}
        onClose={() => setKeyOpen(false)}
        onSaved={() => {
          setKeyOpen(false)
          setWizardOpen(true)
        }}
      />
      <MonthWizard
        month={month}
        calendar={calendar.data ?? null}
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        isRegenerate={hasPlan}
      />
      <ItemDrawer
        item={selectedItem}
        createDefaults={creating ? { month, date: creating.date } : null}
        onClose={() => {
          setSelected(null)
          setCreating(null)
        }}
        onCreated={(item) => {
          setCreating(null)
          setSelected(item)
        }}
      />
    </div>
  )
}
