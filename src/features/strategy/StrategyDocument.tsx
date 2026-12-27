import { useState } from 'react'
import { ArrowDown, Check, Copy, Link2, Printer } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { goToSection } from '@/lib/utils'
import { DeleteStrategy } from './DeleteStrategy'
import { NextSteps } from './NextSteps'
import { Progress } from './Progress'
import { strategyErrorText, useStrategyAction } from './queries'
import type { StrategyResult, StrategyView } from './types'
import { Understood } from './Understood'

const SECTIONS = [
  { id: 'short-version', label: 'Short version' },
  { id: 'understood', label: 'What we understood' },
  { id: 'segment', label: 'Priority customer' },
  { id: 'positioning', label: 'Positioning' },
  { id: 'channels', label: 'Main channels' },
  { id: 'not-now', label: 'Not now' },
  { id: 'ninety-days', label: '90-day plan' },
  { id: 'first-week', label: 'First week' },
  { id: 'drafts', label: 'Drafts to use' },
  { id: 'how-to', label: 'How to do this' },
  { id: 'metrics', label: 'Numbers to watch' },
  { id: 'next-steps', label: 'Next steps' },
]
const FIRST_WEEK = SECTIONS.find((s) => s.id === 'first-week')!
const PHONE_SECTIONS = [FIRST_WEEK, ...SECTIONS.filter((s) => s !== FIRST_WEEK)]

function Section({ id, title, intro, children }: { id: string; title: string; intro?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="border-t border-line pt-8 print:pt-5">
      <h2 id={id} tabIndex={-1} className="type-h1 scroll-mt-20 text-balance outline-none print:break-after-avoid">
        {title}
      </h2>
      {intro && <p className="mt-2 max-w-2xl text-body">{intro}</p>}
      <div className="mt-6 print:mt-3">{children}</div>
    </section>
  )
}

const panel = 'rounded-lg border border-line bg-white p-5 print:break-inside-avoid'

function CopyButton({ text, label = 'Copy', icon: Icon = Copy, variant = 'secondary' }: { text: string; label?: string; icon?: typeof Copy; variant?: 'secondary' | 'ghost' }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  async function copy() {
    const ok = await navigator.clipboard.writeText(text).then(() => true, () => false)
    setState(ok ? 'done' : 'failed')
    setTimeout(() => setState('idle'), 2500)
  }
  return (
    <Button type="button" variant={variant} size="sm" onClick={copy} className="print:hidden">
      {state === 'done' ? <Check className="size-3.5" aria-hidden="true" /> : <Icon className="size-3.5" aria-hidden="true" />}
      <span aria-live="polite">{state === 'done' ? 'Copied' : state === 'failed' ? 'Copy did not work' : label}</span>
    </Button>
  )
}

/** A finished strategy. Everything is open, so printing it loses nothing. All text is shown as text. */
export function StrategyDocument({ token, view, result }: { token: string; view: StrategyView; result: StrategyResult }) {
  const retry = useStrategyAction(token)
  const hoursAssumed = result.week.hours_assumed
  const total = result.week.tasks.reduce((sum, t) => sum + t.minutes, 0)
  const expires = new Date(view.expires_at).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })
  const company = view.corrections.company_name || result.understood.company_name.text

  return (
    <div className="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-12">
      <nav aria-label="Sections" className="max-lg:hidden print:hidden">
        <ul className="sticky top-8 space-y-1 border-l border-line">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => goToSection(s.id)}
                className="-ml-px border-l border-transparent py-1 pl-4 text-left text-sm text-body transition-colors hover:border-accent hover:text-ink"
              >
                {s.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <div className="min-w-0 max-w-3xl space-y-12 print:max-w-none print:space-y-6">
        <header>
          <p className="type-label text-accent-ink">Your free GTM strategy</p>
          <h1 className="type-h1 mt-2 break-words text-balance">{company}</h1>
          <div className="mt-5 flex flex-wrap gap-2 print:hidden">
            <CopyButton text={window.location.href} label="Copy link" icon={Link2} />
            <Button type="button" variant="secondary" size="sm" onClick={() => window.print()}>
              <Printer className="size-3.5" aria-hidden="true" />
              Print or save as PDF
            </Button>
            <Button type="button" size="sm" onClick={() => goToSection('next-steps')}>
              Next steps
              <ArrowDown className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
          <p className="mt-4 text-sm text-body print:hidden">
            Available until {expires}. Anyone with this link can view, change or delete this strategy.
          </p>
          {view.site_state === 'unreadable' && (
            <p className="mt-2 text-sm text-body">Based on your description, because we could not read the website.</p>
          )}
        </header>

        {/* Phones: one tap to any section, first week first. */}
        <nav aria-label="Jump to" className="sticky top-0 z-30 -mx-4 border-y border-line bg-paper lg:hidden print:hidden">
          <div className="flex items-center gap-2 overflow-x-auto px-4 py-2">
            <span className="shrink-0 text-xs text-muted">Jump to</span>
            {PHONE_SECTIONS.map((s) => (
              <Button key={s.id} type="button" size="sm" variant={s === FIRST_WEEK ? 'primary' : 'secondary'} className="shrink-0" onClick={() => goToSection(s.id)}>
                {s.label}
              </Button>
            ))}
          </div>
        </nav>

        {view.state === 'writing' && view.stage && (
          <div className="border border-line bg-canvas p-5 print:hidden">
            <p className="mb-4 font-medium">Updating your strategy. This one stays until the new one is ready.</p>
            <Progress stage={view.stage} fromDescription={view.site_state === 'unreadable'} />
          </div>
        )}
        {view.state === 'failed' && (
          <div className="space-y-3 print:hidden">
            <Notice
              tone="danger"
              title={
                view.error_code === 'refused'
                  ? 'The update was not made, because the AI declined to write it. This is your earlier strategy, and your edits are saved.'
                  : 'We could not finish the update. This is your earlier strategy, and your edits are saved.'
              }
              action={
                view.retries_left > 0 && (
                  <Button type="button" size="sm" variant="secondary" loading={retry.isPending} onClick={() => retry.mutate({ action: 'retry' })}>
                    Try again
                  </Button>
                )
              }
            />
            {retry.isError && <Notice tone="danger">{strategyErrorText(retry.error)}</Notice>}
          </div>
        )}

        <section aria-labelledby="short-version" className="panel border border-line bg-accent-50 p-5 sm:p-8 print:bg-none">
          <h2 id="short-version" tabIndex={-1} className="type-h3 scroll-mt-20 outline-none">
            The short version
          </h2>
          <dl className="mt-5 space-y-5">
            {(
              [
                ['Focus on', result.short_version.focus_on],
                ['Main channel', result.short_version.main_channel],
                ['Do this first', result.short_version.do_first],
              ] as const
            ).map(([term, text]) => (
              <div key={term}>
                <dt className="type-label text-accent-ink">{term}</dt>
                <dd className="type-h2 mt-1 text-balance">{text}</dd>
              </div>
            ))}
          </dl>
        </section>

        <Section id="understood" title="What we understood" intro="Fix anything that is wrong. The advice below builds on this.">
          <Understood token={token} view={view} result={result} />
        </Section>

        <Section id="segment" title="Your priority customer">
          <p className="type-h2">{result.segment.name}</p>
          <p className="mt-3 text-body">{result.segment.why_first}</p>
          <h3 className="type-h3 mt-6">Where to look for them</h3>
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {result.segment.where.map((w) => (
              <li key={w.place} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                {w.place}
                {w.check && <Badge tone="accent">Check this exists and allows it</Badge>}
              </li>
            ))}
          </ul>
        </Section>

        <Section id="positioning" title="Your positioning">
          <p className="type-h2 text-balance">{result.positioning.statement}</p>
          <h3 className="type-h3 mt-8">Three messages to test</h3>
          <ol className="mt-3 grid gap-4">
            {result.positioning.messages.map((m, i) => (
              <li key={m.message} className={panel}>
                <p className="type-label text-accent-ink">{i + 1}</p>
                <p className="mt-1 font-medium">{m.message}</p>
                <p className="mt-1 text-body">{m.why_care}</p>
              </li>
            ))}
          </ol>
          {result.pricing_test && (
            <div className="mt-6">
              <h3 className="type-h3">A pricing question to test</h3>
              <p className="mt-2 text-body">{result.pricing_test}</p>
            </div>
          )}
        </Section>

        <Section id="channels" title={result.channels.length > 1 ? 'Your main channels' : 'Your main channel'}>
          <div className="grid gap-4">
            {result.channels.map((c) => (
              <div key={c.name} className={panel}>
                <h3 className="type-h3">{c.name}</h3>
                <p className="mt-2 text-body">{c.why}</p>
              </div>
            ))}
          </div>
        </Section>

        <Section id="not-now" title="Not now" intro="Good ideas for later. Leaving them alone is what makes the rest possible.">
          <ul className="divide-y divide-line border-y border-line">
            {result.not_now.map((n) => (
              <li key={n.option} className="py-4 print:break-inside-avoid">
                <h3 className="type-h3">{n.option}</h3>
                <p className="mt-1 text-body">{n.why}</p>
                <p className="mt-1 text-sm">
                  <span className="font-medium">Revisit when:</span> {n.revisit_when}
                </p>
              </li>
            ))}
          </ul>
        </Section>

        <Section id="ninety-days" title="Your 90-day plan">
          <ol className="space-y-4">
            {result.phases.map((p) => (
              <li key={p.days} className={panel}>
                <p className="type-label text-accent-ink">Days {p.days.replace('-', ' to ')}</p>
                <h3 className="type-h3 mt-1">{p.goal}</h3>
                <ul className="mt-3 space-y-2">
                  {p.actions.map((a) => (
                    <li key={a.text} className="flex items-baseline justify-between gap-4 text-body">
                      <span>{a.text}</span>
                      <span className="type-label shrink-0 text-muted">{a.owner}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-4 border-t border-line pt-3 text-sm">
                  <span className="font-medium">Move on when:</span> {p.move_on_when}
                </p>
              </li>
            ))}
          </ol>
        </Section>

        <Section
          id="first-week"
          title="Your first week"
          intro={
            hoursAssumed
              ? `You did not say how much time you have, so this assumes ${result.week.minutes_available / 60} hours. It adds up to ${total} minutes.`
              : `Fits the ${result.week.minutes_available / 60} hours you have. It adds up to ${total} minutes.`
          }
        >
          <ol className="divide-y divide-line border-y border-line">
            {result.week.tasks.map((t, i) => (
              <li key={t.task} className="flex gap-4 py-4 print:break-inside-avoid">
                <span className="type-label pt-1 text-accent-ink">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{t.task}</p>
                  <p className="mt-1 text-sm text-body">Done when: {t.done_when}</p>
                </div>
                <span className="type-label shrink-0 pt-1 text-body">{t.minutes} min</span>
              </li>
            ))}
          </ol>
        </Section>

        <Section id="drafts" title="Drafts to use" intro="Fill in the blanks in square brackets, and make them sound like you.">
          <div className="grid gap-4">
            {result.drafts.map((d) => (
              <article key={d.title} className={panel}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="type-label text-accent-ink">{d.channel}</p>
                    <h3 className="type-h3 mt-1">{d.title}</h3>
                  </div>
                  <CopyButton text={d.body} />
                </div>
                <p className="mt-4 border-l-2 border-line pl-4 break-words whitespace-pre-wrap text-body">{d.body}</p>
              </article>
            ))}
          </div>
        </Section>

        <Section id="how-to" title="How to do this">
          <div className="space-y-8">
            {result.how_to.map((h, i) => (
              <div key={h.channel}>
                <h3 id={`how-to-${i}`} tabIndex={-1} className="type-h3 scroll-mt-20 outline-none">
                  {h.channel}
                </h3>
                <ol className="mt-3 list-decimal space-y-2 pl-5 text-body marker:text-accent-ink">
                  {h.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
                {h.checklist.length > 0 && (
                  <>
                    <h4 className="mt-5 text-sm font-medium">Before you send or publish</h4>
                    <ul className="mt-2 space-y-2 text-body">
                      {h.checklist.map((c) => (
                        <li key={c} className="flex items-start gap-2">
                          <Check className="mt-1 size-4 shrink-0 text-ink" aria-hidden="true" />
                          {c}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            ))}
          </div>
        </Section>

        <Section id="metrics" title="Numbers to watch" intro="Count these yourself. The targets are starting guesses. Change them once you know more.">
          <dl className="divide-y divide-line border-y border-line">
            {result.metrics.map((m) => (
              <div key={m.name} className="grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[minmax(0,1fr)_12rem] print:break-inside-avoid">
                <dt>
                  <span className="font-medium">{m.name}</span>
                  <span className="mt-1 block text-sm text-body">{m.how_to_count}</span>
                </dt>
                <dd>
                  <span className="type-label block text-muted">Starting guess</span>
                  {m.starting_guess}
                </dd>
              </div>
            ))}
          </dl>
          <div className={`${panel} mt-6`}>
            <h3 className="type-h3">When to change course</h3>
            <p className="mt-2 text-body">{result.change_course_when}</p>
          </div>
        </Section>

        <div className="print:hidden">
          <Section id="next-steps" title="Two ways to go from here.">
            <NextSteps token={token} sharing={view.sharing} result={result} />
          </Section>
          <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6">
            <p className="text-sm text-body">This strategy was written by AI from your site and answers. It did no live research.</p>
            <DeleteStrategy token={token} />
          </div>
        </div>
      </div>
    </div>
  )
}
