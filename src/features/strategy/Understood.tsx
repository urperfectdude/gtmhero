import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FieldGroup, Textarea } from '@/components/ui/field'
import { Notice } from '@/components/ui/notice'
import { strategyErrorText, useStrategyAction } from './queries'
import { CORRECTION_MAX, UNDERSTOOD_FIELDS, type Corrections, type Fact, type StrategyResult, type StrategyView } from './types'

const LABELS: Record<keyof Corrections, string> = {
  company_name: 'Company',
  industry: 'Industry',
  business_description: 'What you do',
  offerings: 'What you sell',
  audience: 'Who you serve',
  tone: 'Tone',
  usp: 'What sets you apart',
  competitors: 'Competitors',
}
const FIELDS = [...UNDERSTOOD_FIELDS, 'competitors'] as const

/** Our own crawl's page addresses, the only links a strategy may hold. */
function SourceLink({ fact }: { fact: Fact }) {
  if (!fact.page_url || !/^https?:\/\//.test(fact.page_url)) return null
  const url = new URL(fact.page_url)
  return (
    <a
      href={fact.page_url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="break-all underline decoration-control underline-offset-4 hover:decoration-ink"
    >
      {url.hostname.replace(/^www\./, '')}
      {url.pathname === '/' ? '' : url.pathname}
    </a>
  )
}

function Source({ fact }: { fact: Fact }) {
  if (fact.source === 'assumption') return <Badge tone="accent">Assumption</Badge>
  if (fact.source === 'you') return <Badge>You told us</Badge>
  return (
    <p className="text-sm text-body">
      From <SourceLink fact={fact} />
      {fact.quote && <>: “{fact.quote}”</>}
    </p>
  )
}

function shownFacts(field: keyof Corrections, result: StrategyResult, corrections: Corrections): Fact[] {
  const corrected = corrections[field]
  if (corrected !== undefined) return corrected ? [{ text: corrected, source: 'you' }] : []
  const value = result.understood[field]
  return (Array.isArray(value) ? value : [value]).filter((f) => f.text)
}
const plain = (facts: Fact[]) => facts.map((f) => f.text).join(', ')

export function Understood({ token, view, result }: { token: string; view: StrategyView; result: StrategyResult }) {
  const [form, setForm] = useState<Record<string, string> | null>(null)
  const save = useStrategyAction(token)
  const update = useStrategyAction(token)
  const { corrections } = view
  const busy = save.isPending || update.isPending
  const canUpdate = view.updates_left > 0 && view.state !== 'writing'

  // Edits the current strategy was not written from yet.
  const waiting = FIELDS.some((f) => {
    const value = result.understood[f]
    return corrections[f] !== undefined && corrections[f] !== plain(Array.isArray(value) ? value : [value])
  })

  function edits(): Corrections {
    const changed: Corrections = {}
    for (const f of FIELDS) {
      const next = form?.[f]?.trim()
      if (next !== undefined && next !== plain(shownFacts(f, result, corrections))) changed[f] = next
    }
    return changed
  }
  const submit = (action: typeof save, withUpdate: boolean) =>
    action.mutate({ action: 'correct', corrections: edits(), update: withUpdate }, { onSuccess: () => setForm(null) })
  const updateButton = (
    <Button type="button" onClick={() => submit(update, true)} loading={update.isPending} disabled={!canUpdate || busy}>
      Update my strategy
    </Button>
  )
  const updatesLeft = (
    <p className="text-sm text-body">
      {view.updates_left > 0
        ? `${view.updates_left} of 2 updates left. Your current strategy stays until the new one is ready. An update writes the plan again, without changes made in the chat.`
        : 'Both updates are used. You can still save edits, and they carry over to the content tool.'}
    </p>
  )

  return (
    <div className="space-y-5">
      {form ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submit(save, false)
          }}
          className="space-y-4 print:hidden"
        >
          {FIELDS.map((f) => (
            <FieldGroup key={f} label={LABELS[f]} hint={f === 'competitors' ? 'Separated by commas' : undefined}>
              <Textarea
                rows={2}
                maxLength={CORRECTION_MAX}
                value={form[f]}
                onChange={(e) => setForm({ ...form, [f]: e.target.value })}
                className="min-h-0"
              />
            </FieldGroup>
          ))}
          <div className="flex flex-wrap gap-3">
            {updateButton}
            <Button type="submit" variant="secondary" loading={save.isPending} disabled={busy}>
              Save edits
            </Button>
            <Button type="button" variant="ghost" onClick={() => setForm(null)} disabled={busy}>
              Cancel
            </Button>
          </div>
          {updatesLeft}
        </form>
      ) : (
        <>
          <dl className="divide-y divide-line border-y border-line">
            {FIELDS.map((f) => {
              const facts = shownFacts(f, result, corrections)
              return (
                <div key={f} className="grid gap-x-6 gap-y-1 py-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
                  <dt className="text-sm font-medium text-ink">{LABELS[f]}</dt>
                  <dd className="space-y-1.5">
                    {facts.length === 0 && (
                      <p className="text-body">{f === 'competitors' ? 'None named on your site or by you.' : 'Not found. Add it if it matters.'}</p>
                    )}
                    {facts.map((fact) => (
                      <div key={fact.text} className="space-y-1">
                        <p className="break-words text-ink">{fact.text}</p>
                        <Source fact={fact} />
                      </div>
                    ))}
                  </dd>
                </div>
              )
            })}
          </dl>
          <div className="space-y-3 print:hidden">
            {waiting && <Notice tone="neutral">Your edits are saved. This strategy was written before them.</Notice>}
            <div className="flex flex-wrap items-center gap-3">
              {waiting && updateButton}
              <Button
                type="button"
                variant="secondary"
                disabled={view.state === 'writing' || busy}
                onClick={() => setForm(Object.fromEntries(FIELDS.map((f) => [f, plain(shownFacts(f, result, corrections))])))}
              >
                <Pencil className="size-3.5" />
                Edit these details
              </Button>
            </div>
            {updatesLeft}
          </div>
        </>
      )}
      {(save.isError || update.isError) && <Notice tone="danger">{strategyErrorText(update.error ?? save.error)}</Notice>}
    </div>
  )
}
