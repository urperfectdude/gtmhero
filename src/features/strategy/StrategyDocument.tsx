import { useState } from 'react'
import { CalendarPlus, Link2, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/notice'
import { BookCallLink } from '@/features/landing/BookCallLink'
import { searchUrl } from '@/lib/links'
import { ActionList, ActionRow, OpenLink } from './ActionList'
import { CopyButton } from './CopyButton'
import { DeleteStrategy } from './DeleteStrategy'
import { Progress } from './Progress'
import { isOwnId, strategyErrorText, useStrategyAction } from './queries'
import { downloadReminder, googleWeekly } from './reminder'
import { ListingsSection, RivalsSection, ToolsSection, Visit } from './ResearchSections'
import { SearchReportSection } from './SearchReportSection'
import { PlanChat } from './PlanChat'
import { ShareWithExperts } from './ShareWithExperts'
import { doneTasks } from './storage'
import { type StrategyResult, type StrategyView, visibilityScore } from './types'
import { Understood } from './Understood'
import { useCreateContent } from './useCreateContent'

const quote = 'border-l-2 border-line pl-3 break-words whitespace-pre-wrap'

/** A finished strategy as a list of things to do: one line each, with its button. Reasons open on
 * request, and printing shows everything. All text is shown as text. */
export function StrategyDocument({ token, view, result }: { token: string; view: StrategyView; result: StrategyResult }) {
  const retry = useStrategyAction(token)
  const createContent = useCreateContent(token, view.answers?.goal)
  const [done, setDone] = useState(() => doneTasks.get(token))
  const [sharing, setSharing] = useState(false)
  const expires = new Date(view.expires_at).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })
  const company = view.corrections.company_name || result.understood.company_name.text
  const { tasks } = result.week
  const minutes = tasks.reduce((sum, t) => sum + t.minutes, 0)
  const finished = tasks.filter((t) => done.includes(t.task)).length

  const visibility = view.search_report && visibilityScore(view.search_report)

  const checkIn = `Check your ${company} plan`
  const checkInNotes = `Tick off what is done and pick the next step.\n${window.location.href}`

  function toggle(task: string) {
    const next = done.includes(task) ? done.filter((t) => t !== task) : [...done, task]
    setDone(next)
    doneTasks.set(token, next)
  }

  return (
    <div className="mx-auto max-w-3xl space-y-10 print:max-w-none print:space-y-6">
      <header>
        <p className="type-label text-accent-ink">Your free GTM strategy</p>
        <h1 className="type-h1 mt-2 break-words text-balance">{company}</h1>
        <dl className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-[1fr_1fr_auto]">
          <div>
            <dt className="text-sm text-muted">Focus on</dt>
            <dd className="mt-0.5 font-medium">{result.segment.name}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted">Reach them by</dt>
            <dd className="mt-0.5 font-medium">{result.channels.map((c) => c.name).join(', ')}</dd>
          </div>
          {visibility && (
            <div>
              <dt className="text-sm text-muted">AI visibility</dt>
              <dd className="mt-0.5 font-medium">{visibility.score} out of 100</dd>
            </div>
          )}
        </dl>
        <div className="mt-5 flex flex-wrap gap-2 print:hidden">
          {!isOwnId(token) && <CopyButton text={window.location.href} label="Copy link" icon={Link2} />}
          <Button type="button" variant="secondary" size="sm" onClick={() => window.print()}>
            <Printer className="size-3.5" aria-hidden="true" />
            Print or save as PDF
          </Button>
        </div>
      </header>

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

      <ActionList title="Do this week" note={finished ? `${finished} of ${tasks.length} done` : minutes < 90 ? `About ${minutes} minutes` : `About ${Math.round(minutes / 30) / 2} hours`} show={12}>
        {[...tasks.map((t) => {
          const draft = typeof t.draft === 'number' ? result.drafts[t.draft] : undefined
          return (
            <ActionRow
              key={t.task}
              text={t.task}
              note={`${t.minutes} min`}
              done={done.includes(t.task)}
              onDone={() => toggle(t.task)}
              actions={
                draft ? (
                  <CopyButton text={draft.body} label="Copy text" />
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => downloadReminder(t.task, `Done when: ${t.done_when}\n${window.location.href}`, 1)}
                  >
                    <CalendarPlus className="size-3.5" aria-hidden="true" />
                    Remind me
                  </Button>
                )
              }
              moreLabel="Done when"
              more={
                <>
                  <p>{t.done_when}</p>
                  {draft && <p className={quote}>{draft.body}</p>}
                </>
              }
            />
          )
        }),
          <ActionRow
            key="weekly"
            text="Get a reminder every week."
            actions={
              <>
                <OpenLink url={googleWeekly(checkIn, checkInNotes)}>Google Calendar</OpenLink>
                <Button type="button" size="sm" variant="ghost" onClick={() => downloadReminder(checkIn, checkInNotes, 7, true)}>
                  Other calendar
                </Button>
              </>
            }
          />,
        ]}
      </ActionList>

      {/* Most important first: being recommended, then reaching customers, then the plan and its background. */}
      {view.search_report && <SearchReportSection report={view.search_report} onCreate={createContent} />}

      {view.research && <ListingsSection research={view.research} />}

      <ActionList title="Find customers here">
        {[
          ...(view.research?.places ?? []).map((p) => (
            <ActionRow key={p.name} text={<><span className="font-medium">{p.name}:</span> {p.how}</>} actions={<Visit name={p.name} url={p.url} />} />
          )),
          ...result.segment.where.map((w) => (
          <ActionRow
            key={w.place}
            text={w.place}
            note={w.check ? 'Check it exists' : undefined}
            actions={<OpenLink url={searchUrl(w.place)}>Search</OpenLink>}
          />
          )),
        ]}
      </ActionList>

      <ActionList title="Say this">
        {[
          ...result.drafts.map((d) => (
            <ActionRow key={d.title} text={d.title} actions={<CopyButton text={d.body} label="Copy text" />} moreLabel="Read" more={<p className={quote}>{d.body}</p>} />
          )),
          <ActionRow
            key="posts"
            text="Turn this strategy into a month of posts."
            actions={
              <Button type="button" size="sm" onClick={() => createContent(result.content_pillars.join(', '))}>
                Create my posts
              </Button>
            }
          />,
          ...result.positioning.messages.map((m) => (
            <ActionRow key={m.message} text={`Test this line: “${m.message}”`} actions={<CopyButton text={m.message} />} more={<p>{m.why_care}</p>} />
          )),
          result.pricing_test ? (
            <ActionRow key="pricing" text={`Ask about price: “${result.pricing_test}”`} actions={<CopyButton text={result.pricing_test} />} />
          ) : null,
        ]}
      </ActionList>

      <ActionList title="Your next 90 days">
        {result.phases.map((p, i) => (
          <ActionRow
            key={p.days}
            text={p.goal}
            note={`Days ${p.days.replace('-', ' to ')}`}
            actions={
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => downloadReminder(p.goal, `${p.actions.map((a) => a.text).join('\n')}\n${window.location.href}`, i ? i * 30 : 1)}
              >
                <CalendarPlus className="size-3.5" aria-hidden="true" />
                Remind me
              </Button>
            }
            moreLabel="Steps"
            more={
              <>
                <ul className="list-disc space-y-1 pl-5">
                  {p.actions.map((a) => (
                    <li key={a.text}>{a.text}</li>
                  ))}
                </ul>
                <p>Move on when: {p.move_on_when}</p>
              </>
            }
          />
        ))}
      </ActionList>

      {view.research && <ToolsSection research={view.research} />}

      {view.research && <RivalsSection research={view.research} />}

      <ActionList title="Behind the plan" show={9}>
        {[
          <ActionRow
            key="understood"
            text="What we understood about you."
            moreLabel="Check or fix"
            more={<Understood token={token} view={view} result={result} />}
          />,
          <ActionRow
            key="why"
            text="Why this customer and channel."
            more={
              <>
                <p>{result.segment.why_first}</p>
                {result.channels.map((c) => (
                  <p key={c.name}>
                    {c.name}: {c.why}
                  </p>
                ))}
                <p>Your positioning: {result.positioning.statement}</p>
              </>
            }
          />,
          ...result.how_to.map((h) => (
            <ActionRow
              key={h.channel}
              text={`How to: ${h.channel}`}
              moreLabel="Steps"
              more={
                <>
                  <ol className="list-decimal space-y-1 pl-5">
                    {h.steps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                  {h.checklist.length > 0 && <p>Before you send: {h.checklist.join(' ')}</p>}
                </>
              }
            />
          )),
          <ActionRow
            key="not-now"
            text="What to leave for later."
            moreLabel="See list"
            more={result.not_now.map((n) => (
              <p key={n.option}>
                <span className="text-ink">{n.option}.</span> {n.why} Revisit when: {n.revisit_when}
              </p>
            ))}
          />,
          <ActionRow
            key="metrics"
            text="Numbers to watch."
            moreLabel="See list"
            more={
              <>
                {result.metrics.map((m) => (
                  <p key={m.name}>
                    <span className="text-ink">{m.name}:</span> {m.starting_guess} (a starting guess). {m.how_to_count}
                  </p>
                ))}
                <p>Change course when: {result.change_course_when}</p>
              </>
            }
          />,
        ]}
      </ActionList>

      <div className="print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-accent-50 p-5 sm:p-6">
          <p className="type-h3">Want experts to do all this for you?</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="lg" variant="secondary" onClick={() => setSharing(true)}>
              {view.sharing ? 'Sharing' : 'Share my strategy'}
            </Button>
            <BookCallLink />
          </div>
        </div>
        <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
          <p className="max-w-lg text-sm text-body">
            Written by AI from your {view.site_state === 'unreadable' ? 'description' : 'site'} and answers. Kept until {expires}.{' '}
            {isOwnId(token) ? 'This address only works for you.' : 'Anyone with this link can view, change or delete it.'}
          </p>
          <DeleteStrategy token={token} />
        </div>
      </div>
      {view.state === 'ready' && <PlanChat token={token} view={view} />}
      <Dialog open={sharing} onClose={() => setSharing(false)} title="Share with our experts">
        <ShareWithExperts token={token} sharing={view.sharing} />
      </Dialog>
    </div>
  )
}
