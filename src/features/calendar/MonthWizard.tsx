import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { format } from 'date-fns'
import { Dialog } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { FieldGroup, Input, Select, Textarea } from '@/components/ui/field'
import { OpenAIKeyGateBanner } from '@/components/ui/openai-key-gate-banner'
import { isNoOpenAIKeyError } from '@/lib/aiGate'
import { useGenerateCalendar } from './queries'

export function MonthWizard({
  month,
  open,
  onClose,
  isRegenerate,
}: {
  month: string
  open: boolean
  onClose: () => void
  isRegenerate: boolean
}) {
  const [goal, setGoal] = useState('')
  const [frequency, setFrequency] = useState(3)
  const [themes, setThemes] = useState('')
  const [notes, setNotes] = useState('')
  const generate = useGenerateCalendar(month)

  function submit(e: React.FormEvent) {
    e.preventDefault()
    generate.mutate(
      {
        goal,
        frequency,
        themes: themes.split(',').map((t) => t.trim()).filter(Boolean),
        notes,
      },
      { onSuccess: onClose },
    )
  }

  const monthLabel = format(new Date(month + 'T00:00:00'), 'MMMM yyyy')

  return (
    <Dialog open={open} onClose={onClose} title={`Plan ${monthLabel}`}>
      <form onSubmit={submit} className="space-y-4">
        <FieldGroup label="Goal of the month" hint="What should this month's content achieve?">
          <Textarea
            required
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="e.g. Build awareness for our new onboarding feature and drive 50 demo signups"
          />
        </FieldGroup>

        <FieldGroup label="Posting frequency">
          <Select value={frequency} onChange={(e) => setFrequency(Number(e.target.value))}>
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>
                {n} post{n > 1 ? 's' : ''} per week
              </option>
            ))}
          </Select>
        </FieldGroup>

        <FieldGroup
          label="Themes / things to put in public"
          hint="Comma-separated: launches, tips, behind-the-scenes, customer stories…"
        >
          <Input
            value={themes}
            onChange={(e) => setThemes(e.target.value)}
            placeholder="product launch, founder story, how-to tips"
          />
        </FieldGroup>

        <FieldGroup label="Anything else? (optional)">
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Key dates, events, promos to plan around…"
          />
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
            links.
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
