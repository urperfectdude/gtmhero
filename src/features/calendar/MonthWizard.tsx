import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { format } from 'date-fns'
import type { Calendar } from '@/lib/types'
import { Dialog } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { FieldGroup, Textarea } from '@/components/ui/field'
import { OpenAIKeyGateBanner } from '@/components/ui/openai-key-gate-banner'
import { isNoOpenAIKeyError } from '@/lib/aiGate'
import { Choice } from '@/components/ui/choice'
import { Notice } from '@/components/ui/notice'
import { cn } from '@/lib/utils'
import { monthGoal } from '@/features/strategy/storage'
import { useGenerateCalendar, useSuggestBrief } from './queries'

const PLANNING_LABELS: Record<string, string> = {
  product_launches: 'Launches',
  festivals: 'Festivals',
  offers: 'Offers',
  events: 'Events',
  announcements: 'Announcements',
  topics_to_avoid: 'Avoid',
}

/** Folds a calendar planned with the old multi-field form into one brief, so regenerating
 * doesn't silently drop what the user previously entered. */
function briefFromCalendar(calendar: Calendar | null): string {
  if (!calendar) return ''
  const lines = [calendar.goal]
  if (calendar.themes?.length) lines.push(`Themes: ${calendar.themes.join(', ')}`)
  if (calendar.notes) lines.push(calendar.notes)
  for (const [key, value] of Object.entries(calendar.planning_inputs ?? {})) {
    if (value) lines.push(`${PLANNING_LABELS[key] ?? key}: ${value}`)
  }
  return lines.filter(Boolean).join('\n')
}

export function MonthWizard({
  month,
  calendar,
  open,
  onClose,
  isRegenerate,
}: {
  month: string
  calendar: Calendar | null
  open: boolean
  onClose: () => void
  isRegenerate: boolean
}) {
  const [brief, setBrief] = useState('')
  const [frequency, setFrequency] = useState(3)
  const [before, setBefore] = useState<{ brief: string; frequency: number } | null>(null)
  const generate = useGenerateCalendar(month)
  const suggest = useSuggestBrief(month)
  const error = generate.error ?? suggest.error

  useEffect(() => {
    if (!open) return
    setBrief(briefFromCalendar(calendar) || monthGoal.get())
    setFrequency(calendar?.frequency ?? 3)
    setBefore(null)
    suggest.reset() // an answer still on its way must not land in a reopened form
  }, [open, calendar?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  function fill() {
    generate.reset()
    suggest.mutate(brief, {
      onSuccess: (s) => {
        setBefore({ brief, frequency })
        setBrief(s.brief)
        if (s.frequency) setFrequency(s.frequency)
      },
    })
  }

  function undo() {
    if (!before) return
    setBrief(before.brief)
    setFrequency(before.frequency)
    setBefore(null)
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    suggest.reset()
    generate.mutate(
      { goal: brief.trim(), frequency, themes: [], notes: '', planningInputs: {} },
      {
        onSuccess: () => {
          monthGoal.set(null)
          onClose()
        },
      },
    )
  }

  const monthLabel = format(new Date(month + 'T00:00:00'), 'MMMM yyyy')

  return (
    <Dialog open={open} onClose={onClose} title={`Plan ${monthLabel}`}>
      <form onSubmit={submit} className="space-y-4">
        <div>
        <FieldGroup
          label="What's happening this month?"
          optional
          hint="Leave it blank and we'll plan from your business context, plus seasonal moments for the month."
        >
          <Textarea
            data-autofocus
            rows={4}
            value={brief}
            readOnly={suggest.isPending}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="e.g. Launching v2 on the 15th, 20% off for Black Friday, want 50 demo signups. Avoid competitor names."
          />
        </FieldGroup>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={fill}
            disabled={suggest.isPending || generate.isPending}
            className="inline-flex items-center gap-1.5 rounded-full border border-accent bg-accent-50 px-3 py-1 text-xs font-medium text-ink transition-[background-color,scale] duration-150 hover:bg-accent-100 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60 pointer-coarse:min-h-11"
          >
            <Sparkles className={cn('size-3.5 text-accent-ink', suggest.isPending && 'animate-pulse')} aria-hidden="true" />
            {suggest.isPending ? 'Analysing your business…' : brief.trim() ? 'Improve with AI' : 'Fill with AI'}
          </button>
          {before && !suggest.isPending && (
            <Button type="button" variant="link" size="sm" onClick={undo}>
              Undo
            </Button>
          )}
          <span role="status" className="sr-only">
            {before && !suggest.isPending ? 'Filled in from your business context. Check it before you continue.' : ''}
          </span>
        </div>
        </div>

        <FieldGroup label="Posts per week" group>
          <div className="grid grid-cols-7 gap-1.5">
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <Choice key={n} shape="square" selected={n === frequency} onClick={() => setFrequency(n)} className="min-w-0">
                {n}
              </Choice>
            ))}
          </div>
        </FieldGroup>

        {isRegenerate && (
          <Notice tone="warning">
            Regenerating replaces all existing items for this month, including their generated media
            links. Queued wireframe drafts and graphics for the current posts will be canceled.
          </Notice>
        )}
        {error &&
          (isNoOpenAIKeyError(error) ? (
            <OpenAIKeyGateBanner />
          ) : (
            <Notice tone="danger">{error.message}</Notice>
          ))}

        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={generate.isPending} disabled={suggest.isPending}>
            <Sparkles className="size-4" />
            {generate.isPending ? 'Generating calendar…' : 'Generate month calendar'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
