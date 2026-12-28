import { cn } from '@/lib/utils'
import { searchUrl } from '@/lib/links'
import { ActionList, ActionRow, OpenLink } from './ActionList'
import { CopyButton } from './CopyButton'
import type { Research } from './types'

/** Opens the confirmed address, or a search when we could not confirm one. */
export function Visit({ name, url, about }: { name: string; url: string | null; about?: string }) {
  return url ? <OpenLink url={url}>Open {name}</OpenLink> : <OpenLink url={searchUrl(`${name} ${about ?? ''}`.trim())}>Search {name}</OpenLink>
}

const when = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })

/** One tool per job, with the comparison behind it. */
export function ToolsSection({ research }: { research: Research }) {
  return (
    <ActionList title="Tools to use" note={`Checked ${when(research.checked_on)}`}>
      {research.tools.map((t) => {
        const picked = t.options[t.pick]
        return (
          <ActionRow
            key={t.job}
            text={
              <>
                {t.job}: <span className="font-medium">{picked.name}</span>
              </>
            }
            note={picked.free ? 'Free plan' : picked.price || undefined}
            actions={<Visit name={picked.name} url={picked.url} about={t.job} />}
            moreLabel="Compare"
            more={
              <>
                <p>
                  <span className="text-ink">Why {picked.name}:</span> {t.why}
                </p>
                <ul className="grid gap-3 sm:grid-cols-3">
                  {[picked, ...t.options.filter((o) => o !== picked)].map((o) => (
                    <li key={o.name} className={cn('flex flex-col rounded-lg border p-3', o === picked ? 'border-ink' : 'border-line')}>
                      <p className="font-medium text-ink">{o.name}</p>
                      <p className="text-muted">{o === picked ? 'Our pick' : 'Alternative'}</p>
                      <dl className="mt-2 mb-3 space-y-2">
                        {(
                          [
                            ['Best for', o.best_for],
                            ['Price', o.price || 'Not confirmed'],
                            ['Free plan', o.free === null ? 'Not confirmed' : o.free ? 'Yes' : 'No'],
                            ['Limit', o.limit],
                          ] as const
                        ).map(
                          ([label, value]) =>
                            value && (
                              <div key={label}>
                                <dt className="text-muted">{label}</dt>
                                <dd className="text-ink">{value}</dd>
                              </div>
                            ),
                        )}
                      </dl>
                      <div className="mt-auto print:hidden">
                        <Visit name={o.name} url={o.url} about={t.job} />
                      </div>
                    </li>
                  ))}
                </ul>
                <p>Prices change. Check them before you pay.</p>
              </>
            }
          />
        )
      })}
    </ActionList>
  )
}

/** Launch sites, review sites and directories that fit the business, with text to paste into them. */
export function ListingsSection({ research }: { research: Research }) {
  const { listings = [], listing_copy: copy } = research
  if (!listings.length) return null
  return (
    <ActionList title="Get listed" note={`Checked ${when(research.checked_on)}`} show={6}>
      {[
        copy && (
          <ActionRow
            key="copy"
            text="Use this text for every listing."
            actions={<CopyButton text={`${copy.tagline}\n\n${copy.description}`} label="Copy text" />}
            moreLabel="Read"
            more={
              <>
                <p className="font-medium text-ink">{copy.tagline}</p>
                <p>{copy.description}</p>
              </>
            }
          />
        ),
        ...listings.map((l) => (
          <ActionRow
            key={l.name}
            text={
              <>
                <span className="font-medium">{l.name}:</span> {l.how}
              </>
            }
            note={l.free === null ? undefined : l.free ? 'Free' : 'Paid'}
            actions={<Visit name={l.name} url={l.url} about="submit listing" />}
            more={
              <>
                <p>
                  {l.kind && <span className="text-ink">{l.kind}. </span>}
                  {l.why}
                </p>
                <p>Search for your company there first. You may already have a page to claim.</p>
              </>
            }
          />
        )),
      ]}
    </ActionList>
  )
}

export function RivalsSection({ research }: { research: Research }) {
  return (
    <ActionList title="Win against alternatives">
      {research.rivals.map((r) => (
        <ActionRow
          key={r.name}
          text={
            <>
              <span className="font-medium">{r.name}:</span> {r.angle}
            </>
          }
          actions={<Visit name={r.name} url={r.url} />}
          moreLabel="Compare"
          more={
            <>
              {r.strength && <p>Good at: {r.strength}</p>}
              <p>Price: {r.price || 'Not confirmed'}</p>
            </>
          }
        />
      ))}
    </ActionList>
  )
}
