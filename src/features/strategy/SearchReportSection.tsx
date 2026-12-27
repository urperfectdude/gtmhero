import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { hostOf } from '@/lib/utils'
import { ActionList, ActionRow, OpenLink } from './ActionList'
import { CopyButton } from './CopyButton'
import type { SearchReport } from './types'

function TextLink({ url, children }: { url: string; children?: React.ReactNode }) {
  if (!/^https?:\/\//i.test(url)) return <>{children ?? url}</>
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="break-words text-ink underline decoration-control underline-offset-4 hover:decoration-ink">
      {children ?? hostOf(url) + new URL(url).pathname.replace(/\/$/, '')}
    </a>
  )
}

const quote = 'border-l-2 border-line pl-3 whitespace-pre-wrap'

/** What to do about AI search, one line each. The findings behind it open from the first and last row. */
export function SearchReportSection({ report, onCreate }: { report: SearchReport; onCreate: (about?: string) => void }) {
  const { recommend, site, trust } = report
  const named = recommend?.questions.filter((q) => q.named).length ?? 0
  const total = recommend?.questions.length ?? 0
  const blocked = site?.bots.filter((b) => b.allowed === false) ?? []
  const date = new Date(`${report.checked_on}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })

  return (
    <ActionList title="Get recommended by AI">
      {[
        recommend && (
          <ActionRow
            key="answers"
            text={named ? `AI named you in ${named} of ${total} buyer questions.` : `AI did not name you in any of ${total} buyer questions.`}
            moreLabel="See answers"
            more={
              <ul className="space-y-3">
                {recommend.questions.map((q) => (
                  <li key={q.question}>
                    <p className="text-ink">{q.question}</p>
                    <p>
                      {q.named ? 'You were named' : 'You were not named'}
                      {q.instead.length > 0 && `${q.named ? ', next to' : '. AI named'} ${q.instead.join(', ')}`}.
                      {q.on_site && (
                        <>
                          {' '}
                          Your answer: <TextLink url={q.on_site} />
                        </>
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            }
          />
        ),
        site?.robots_fix && (
          <ActionRow
            key="robots"
            text={`Let ${blocked.map((b) => b.used_by.split(',')[0]).join(', ')} read your site.`}
            actions={<CopyButton text={site.robots_fix} label="Copy fix" />}
            moreLabel="How"
            more={
              <>
                <p>Add this to your robots.txt file. Repeat any Disallow lines you want to keep under each bot.</p>
                <pre className="overflow-x-auto rounded-md bg-sunk p-3">{site.robots_fix}</pre>
              </>
            }
          />
        ),
        recommend?.win_first && (
          <ActionRow
            key="win"
            text={`Answer “${recommend.win_first.question}”`}
            actions={
              <Button type="button" size="sm" variant="secondary" onClick={() => onCreate(recommend.win_first!.question)}>
                Create posts
              </Button>
            }
            moreLabel="How"
            more={<p>{recommend.win_first.how}</p>}
          />
        ),
        ...(site?.fixes ?? []).map((f, i) => (
          <ActionRow
            key={`fix-${i}`}
            text={f.change}
            actions={
              <>
                {f.wording && <CopyButton text={f.wording} label="Copy wording" />}
                <OpenLink url={f.page_url}>Open page</OpenLink>
              </>
            }
            more={
              <>
                <p>{f.problem}</p>
                {f.wording && <p className={quote}>{f.wording}</p>}
              </>
            }
          />
        )),
        ...(trust?.outreach ?? []).map((o) => (
          <ActionRow
            key={o.url}
            text={`Ask ${o.host} to add you.`}
            actions={
              <>
                <CopyButton text={o.message} label="Copy message" />
                <OpenLink url={o.url}>Open page</OpenLink>
              </>
            }
            more={
              <>
                <p>
                  {o.why} {o.checked ? 'We read the page and did not find you.' : 'We could not open the page. Check that it does not name you already.'}
                </p>
                <p className={quote}>{o.message}</p>
              </>
            }
          />
        )),
        recommend && recommend.topics.length > 0 && (
          <ActionRow
            key="topics"
            text={`Write about ${recommend.topics.join(', ')}.`}
            actions={
              <Button type="button" size="sm" variant="secondary" onClick={() => onCreate(recommend.topics.join(', '))}>
                Create posts
              </Button>
            }
          />
        ),
        trust?.improve && (
          <ActionRow
            key="improve"
            text={trust.improve.how}
            actions={<OpenLink url={trust.improve.page_url}>Open page</OpenLink>}
          />
        ),
        <ActionRow
          key="checked"
          text="How we checked, and the pages AI used."
          moreLabel="See details"
          more={
            <>
              {(!recommend || !trust) && <p>We could not ask AI about your market this time.</p>}
              {site && site.fixes.length === 0 && <p>We could not review the text of your pages this time.</p>}
              {trust && trust.sources.length > 0 && (
                <ul className="space-y-1">
                  {trust.sources.map((s) => (
                    <li key={s.url}>
                      <TextLink url={s.url}>{s.title}</TextLink> {s.host} {s.own && <Badge tone="success">Your site</Badge>}
                    </li>
                  ))}
                </ul>
              )}
              {site && (
                <p>
                  Your robots.txt: {site.bots.map((b) => `${b.used_by.split(',')[0]} ${b.allowed ? 'allowed' : b.allowed === null ? 'not known' : 'blocked'}`).join(', ')}.
                </p>
              )}
              <p>
                These are OpenAI's answers with web search on {date}, looking for {report.name}. Answers change, and other AIs can differ. Nobody can promise that AI will
                recommend you.
              </p>
            </>
          }
        />,
      ]}
    </ActionList>
  )
}
