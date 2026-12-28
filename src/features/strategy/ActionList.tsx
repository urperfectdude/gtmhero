import { useId, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { buttonClass } from '@/components/ui/button-styles'
import { cn } from '@/lib/utils'

/** One thing to do, on one line, with its buttons. The reasoning opens on request and is always printed. */
export function ActionRow({
  text,
  note,
  actions,
  more,
  moreLabel = 'Why',
  done,
  onDone,
}: {
  text: React.ReactNode
  note?: string
  actions?: React.ReactNode
  more?: React.ReactNode
  moreLabel?: string
  done?: boolean
  onDone?: () => void
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="px-4 py-3 transition-colors duration-200 hover:bg-canvas/70 sm:px-5 print:break-inside-avoid">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
          {onDone && (
            <button
              type="button"
              role="checkbox"
              aria-checked={!!done}
              aria-labelledby={`${id}-text`}
              onClick={onDone}
              className={cn(
                'relative mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border transition-[background-color,scale] duration-150 after:absolute after:-inset-3 active:scale-90',
                done ? 'border-ink bg-ink text-white' : 'border-control bg-white hover:bg-sunk',
              )}
            >
              {done && <Check className="size-3.5 animate-pop" aria-hidden="true" />}
            </button>
          )}
          <p id={`${id}-text`} className={cn('min-w-0 break-words', done ? 'text-muted' : 'text-ink')}>
            <span className={cn(done && 'line-through')}>{text}</span>
            {note && <span className="ml-2 text-sm whitespace-nowrap text-muted">{note}</span>}
          </p>
        </div>
        <div className={cn('flex flex-wrap items-center gap-2 print:hidden', onDone && 'max-sm:pl-8')}>
          {actions}
          {more && (
            <Button type="button" variant="ghost" size="sm" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
              {moreLabel}
              <ChevronDown className={cn('size-3.5 transition-transform duration-200', open && 'rotate-180')} aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
      {more && (
        <div id={id} className={cn('mt-3 space-y-3 text-sm text-body', onDone && 'pl-8', open ? 'animate-rise' : 'hidden print:block')}>
          {more}
        </div>
      )}
    </div>
  )
}

/** A titled list of rows. Shows the first few, so the page never looks like a wall. */
export function ActionList({ title, note, before, show = 4, children }: { /** Leave out when the page heading already names the list. */ title?: string; note?: string; /** Shown between the title and the rows. */ before?: React.ReactNode; show?: number; children: (React.ReactElement | null | false | undefined | '')[] }) {
  const [all, setAll] = useState(false)
  const rows = children.filter((c) => !!c)
  const hidden = rows.length - show
  const id = useId()
  if (!rows.length) return null
  return (
    <section aria-labelledby={title && id}>
      {title && <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} className="type-h2">
          {title}
        </h2>
        {note && <p className="shrink-0 text-sm text-muted">{note}</p>}
      </div>}
      {before}
      <ul className="divide-y divide-line overflow-clip rounded-xl border border-line bg-white">
        {rows.map((row, i) => (
          <li key={row.key ?? i} className={cn(!all && i >= show && 'hidden print:list-item')}>
            {row}
          </li>
        ))}
        {!all && hidden > 0 && (
          <li className="print:hidden">
            <button type="button" onClick={() => setAll(true)} className="w-full px-5 py-3 text-left text-sm font-medium text-body hover:bg-sunk hover:text-ink">
              Show {hidden} more
            </button>
          </li>
        )}
      </ul>
    </section>
  )
}

/** A small button that opens a page. Addresses come from the web, so only ordinary ones become links. */
export function OpenLink({ url, children }: { url: string; children: React.ReactNode }) {
  if (!/^https?:\/\//i.test(url)) return null
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className={buttonClass({ variant: 'secondary', size: 'sm' })}>
      {children}
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  )
}
