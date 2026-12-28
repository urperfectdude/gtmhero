import { CalendarDays, type LucideIcon, Mail, MessageCircle, Phone, Search, Users } from 'lucide-react'
import { cn } from '@/lib/utils'

// The logo's climbing calendar cells, at both edges of the hero and of the closing banner. They light
// up in a wave when someone reaches for the form or button (data-glow in index.css), and ripple when clicked.

const LIGHT = {
  cell: 'border-line bg-white/60',
  lit: 'border-accent-100 bg-accent-100',
  size: 'size-11 rounded-lg xl:size-12',
  gap: 'gap-2.5',
}
const DARK = {
  cell: 'border-white/12 bg-white/4',
  lit: 'border-accent bg-accent text-ink',
  size: 'size-5 rounded sm:size-9 sm:rounded-lg lg:size-11',
  gap: 'gap-1.5 sm:gap-2 lg:gap-2.5',
}

/** Sends a ripple out from the clicked cell. */
function ripple(e: React.MouseEvent<HTMLDivElement>) {
  const from = (e.target as HTMLElement).closest('[data-cell]')?.getBoundingClientRect()
  if (!from || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  for (const cell of e.currentTarget.querySelectorAll<HTMLElement>('[data-cell]')) {
    const to = cell.getBoundingClientRect()
    cell.animate([{}, { scale: 0.82, backgroundColor: 'var(--color-accent)', borderColor: 'var(--color-accent)', offset: 0.35 }, {}], {
      duration: 520,
      delay: Math.hypot(to.x - from.x, to.y - from.y) * 0.9,
      easing: 'ease-out',
    })
  }
}

/** heights: cells per column, outermost first. lit: "column-row" of the coloured ones, with an icon or null. */
function Side({ side, heights, lit, dark }: { side: 'left' | 'right'; heights: number[]; lit: Record<string, LucideIcon | null>; dark?: boolean }) {
  const look = dark ? DARK : LIGHT
  return (
    <div
      onClick={ripple}
      className={cn('flex items-end', look.gap, side === 'left' ? 'flex-row' : 'flex-row-reverse')}
    >
      {heights.map((height, column) => (
        <div key={column} className={cn('flex flex-col-reverse', look.gap)}>
          {Array.from({ length: height }, (_, row) => {
            const id = `${column}-${row}`
            const Icon = lit[id]
            return (
              <span
                key={row}
                className="animate-pop"
                style={{ animationDelay: `${300 + (heights.length - column) * 90 + row * 70}ms`, opacity: 1 - column * 0.2 }}
              >
                <span
                  data-cell
                  // The wave climbs: from the bottom inner corner to the top of the outer column.
                  style={{ '--glow-delay': `${(heights.length - 1 - column + row) * 70}ms` } as React.CSSProperties}
                  className={cn(
                    'glow flex items-center justify-center border transition-[background-color,border-color,scale] duration-1000 hover:scale-110 hover:border-accent hover:bg-accent hover:duration-150 active:scale-90',
                    look.size,
                    id in lit ? look.lit : look.cell,
                  )}
                >
                  {Icon && <Icon className="size-4 max-sm:hidden lg:size-5" strokeWidth={1.75} />}
                </span>
              </span>
            )
          })}
        </div>
      ))}
    </div>
  )
}

const DOTS = 'absolute inset-0 bg-size-[22px_22px]'

/** Decoration behind the hero. The side cells need room, so small screens get only the dots. */
export function HeroCells() {
  const heights = [6, 5, 3, 2]
  return (
    <div aria-hidden="true" className="absolute inset-0 -z-10 overflow-hidden">
      <div className={cn(DOTS, 'animate-fade bg-[radial-gradient(var(--color-line)_1px,transparent_1px)] mask-[radial-gradient(60%_60%_at_50%_45%,transparent_35%,black)]')} />
      <div className="absolute inset-x-0 bottom-0 h-24 bg-linear-to-t from-paper to-transparent" />
      <div className="max-xl:hidden">
        <div className="absolute bottom-6 left-[max(1.5rem,calc(50%-44rem))]">
          <Side side="left" heights={heights} lit={{ '1-2': null, '2-1': null }} />
        </div>
        <div className="absolute right-[max(1.5rem,calc(50%-44rem))] bottom-6">
          <Side side="right" heights={heights} lit={{ '0-5': null, '1-2': null, '2-1': null }} />
        </div>
      </div>
    </div>
  )
}

/** The same cells on ink, behind the closing banner. The lit ones show the ways to reach a customer. */
export function BannerCells() {
  return (
    <div aria-hidden="true" className="absolute inset-0 -z-10 overflow-hidden rounded-2xl">
      <div className={cn(DOTS, 'bg-[radial-gradient(rgb(255_255_255/0.14)_1px,transparent_1px)] mask-[radial-gradient(60%_80%_at_50%_45%,transparent_40%,black)]')} />
      <div className="absolute bottom-3 left-3 sm:bottom-5 sm:left-5">
        <Side dark side="left" heights={[5, 3, 2]} lit={{ '0-3': Search, '1-1': Mail, '2-0': CalendarDays }} />
      </div>
      <div className="absolute right-3 bottom-3 sm:right-5 sm:bottom-5">
        <Side dark side="right" heights={[6, 4, 2]} lit={{ '0-5': Users, '1-2': MessageCircle, '2-1': Phone }} />
      </div>
    </div>
  )
}
