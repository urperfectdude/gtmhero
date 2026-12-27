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
import { monthGoal } from '@/features/strategy/storage'
import { useGenerateCalendar } from './queries'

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
  const generate = useGenerateCalendar(month)

  useEffect(() => {
    if (!open) return
    setBrief(briefFromCalendar(calendar) || monthGoal.get())
    setFrequency(calendar?.frequency ?? 3)
  }, [open, calendar?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  function submit(e: React.FormEvent) {
    e.preventDefault()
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
        <FieldGroup
          label="What's happening this month?"
          optional
          hint="Leave it blank and we'll plan from your business context, plus seasonal moments for the month."
        >
          <Textarea
            data-autofocus
            rows={4}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="e.g. Launching v2 on the 15th, 20% off for Black Friday, want 50 demo signups. Avoid competitor names."
          />
        </FieldGroup>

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
        {generate.isError &&
          (isNoOpenAIKeyError(generate.error) ? (
            <OpenAIKeyGateBanner />
          ) : (
            <Notice tone="danger">{generate.error.message}</Notice>
          ))}

        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={generate.isPending}>
            <Sparkles className="size-4" />
            {generate.isPending ? 'Generating calendar…' : 'Generate month calendar'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
