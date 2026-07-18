import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { format } from 'date-fns'
import type { Calendar } from '@/lib/types'
import { Dialog } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { FieldGroup, Input, Select, Textarea } from '@/components/ui/field'
import { OpenAIKeyGateBanner } from '@/components/ui/openai-key-gate-banner'
import { isNoOpenAIKeyError } from '@/lib/aiGate'
import { useGenerateCalendar } from './queries'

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
  const [goal, setGoal] = useState('')
  const [frequency, setFrequency] = useState(3)
  const [themes, setThemes] = useState('')
  const [notes, setNotes] = useState('')
  const [productLaunches, setProductLaunches] = useState('')
  const [festivals, setFestivals] = useState('')
  const [offers, setOffers] = useState('')
  const [events, setEvents] = useState('')
  const [announcements, setAnnouncements] = useState('')
  const [topicsToAvoid, setTopicsToAvoid] = useState('')
  const generate = useGenerateCalendar(month)

  // Prefill from the existing calendar row whenever the dialog opens (covers both "Regenerate
  // month" and, harmlessly, first-time "Plan this month" when calendar is null → all fields stay
  // empty, same as before this feature).
  useEffect(() => {
    if (!open) return
    setGoal(calendar?.goal ?? '')
    setFrequency(calendar?.frequency ?? 3)
    setThemes(calendar?.themes?.join(', ') ?? '')
    setNotes(calendar?.notes ?? '')
    const pi = calendar?.planning_inputs ?? {}
    setProductLaunches(pi.product_launches ?? '')
    setFestivals(pi.festivals ?? '')
    setOffers(pi.offers ?? '')
    setEvents(pi.events ?? '')
    setAnnouncements(pi.announcements ?? '')
    setTopicsToAvoid(pi.topics_to_avoid ?? '')
  }, [open, calendar?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  function submit(e: React.FormEvent) {
    e.preventDefault()
    generate.mutate(
      {
        goal,
        frequency,
        themes: themes.split(',').map((t) => t.trim()).filter(Boolean),
        notes,
        planningInputs: {
          product_launches: productLaunches,
          festivals,
          offers,
          events,
          announcements,
          topics_to_avoid: topicsToAvoid,
        },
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

        <hr className="border-zinc-100" />
        <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
          Optional: launches, offers, events, announcements…
        </p>

        <FieldGroup label="Product launches">
          <Textarea
            value={productLaunches}
            onChange={(e) => setProductLaunches(e.target.value)}
            placeholder="What's launching this month?"
          />
        </FieldGroup>

        <FieldGroup label="Festivals / observances">
          <Input
            value={festivals}
            onChange={(e) => setFestivals(e.target.value)}
            placeholder="e.g. Diwali, Black Friday, Pride month"
          />
        </FieldGroup>

        <FieldGroup label="Offers / promotions">
          <Textarea
            value={offers}
            onChange={(e) => setOffers(e.target.value)}
            placeholder="Any discounts or promotions running this month?"
          />
        </FieldGroup>

        <FieldGroup label="Events">
          <Textarea
            value={events}
            onChange={(e) => setEvents(e.target.value)}
            placeholder="Webinars, conferences, meetups…"
          />
        </FieldGroup>

        <FieldGroup label="Important announcements">
          <Textarea
            value={announcements}
            onChange={(e) => setAnnouncements(e.target.value)}
            placeholder="Anything the audience needs to know?"
          />
        </FieldGroup>

        <FieldGroup label="Topics to avoid" hint="Treated as a hard constraint during generation">
          <Textarea
            value={topicsToAvoid}
            onChange={(e) => setTopicsToAvoid(e.target.value)}
            placeholder="e.g. competitor names, political topics"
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
