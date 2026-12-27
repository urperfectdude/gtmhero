import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { format } from 'date-fns'
import type { Calendar } from '@/lib/types'
import { Dialog } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { FieldGroup, Textarea } from '@/components/ui/field'
import { OpenAIKeyGateBanner } from '@/components/ui/openai-key-gate-banner'
import { isNoOpenAIKeyError } from '@/lib/aiGate'
import { cn } from '@/lib/utils'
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
    setBrief(briefFromCalendar(calendar))
    setFrequency(calendar?.frequency ?? 3)
  }, [open, calendar?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  function submit(e: React.FormEvent) {
    e.preventDefault()
    generate.mutate(
      { goal: brief.trim(), frequency, themes: [], notes: '', planningInputs: {} },
      { onSuccess: onClose },
    )
  }

  const monthLabel = format(new Date(month + 'T00:00:00'), 'MMMM yyyy')

  return (
    <Dialog open={open} onClose={onClose} title={`Plan ${monthLabel}`}>
      <form onSubmit={submit} className="space-y-4">
        <FieldGroup
          label="What's happening this month? (optional)"
          hint="Leave it blank and we'll plan from your business context, plus seasonal moments for the month."
        >
          <Textarea
            autoFocus
            rows={4}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="e.g. Launching v2 on the 15th, 20% off for Black Friday, want 50 demo signups. Avoid competitor names."
          />
        </FieldGroup>

        <FieldGroup label="Posts per week">
          <div className="flex gap-1.5">
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setFrequency(n)}
                className={cn(
                  'h-9 flex-1 rounded-lg border text-sm font-medium transition-colors',
                  n === frequency
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50',
                )}
              >
                {n}
              </button>
            ))}
          </div>
        </FieldGroup>

        {generate.isError &&
          (isNoOpenAIKeyError(generate.error) ? (
            <OpenAIKeyGateBanner />
          ) : (
            <p className="text-sm text-red-600">{generate.error.message}</p>
          ))}
        {isRegenerate && (
          <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
            Regenerating replaces all existing items for this month, including their generated media
            links. Queued wireframe drafts and graphics for the current posts will be canceled.
          </p>
        )}

        <div className="flex justify-end gap-3">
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
