import { cn } from '@/lib/utils'

// The logo's climbing calendar cells, faint, at both edges of the hero. Heights per column, outermost first.
const HEIGHTS = [6, 5, 3, 2]
const LIT = new Set(['0-5', '1-2', '2-1'])

function Side({ side }: { side: 'left' | 'right' }) {
  return (
    <div className={cn('absolute bottom-6 flex items-end gap-2.5', side === 'left' ? 'left-[max(1.5rem,calc(50%-44rem))] flex-row' : 'right-[max(1.5rem,calc(50%-44rem))] flex-row-reverse')}>
      {HEIGHTS.map((height, column) => (
        <div key={column} className="flex flex-col-reverse gap-2.5">
          {Array.from({ length: height }, (_, row) => {
            // One lit cell per side less on the left, so the two edges are not a mirror image.
            const lit = LIT.has(`${column}-${row}`) && !(side === 'left' && column === 0)
            return (
              <span
                key={row}
                style={{ animationDelay: `${300 + (HEIGHTS.length - column) * 90 + row * 70}ms`, opacity: 1 - column * 0.2 }}
                className={cn(
                  'size-11 animate-pop rounded-lg border transition-colors duration-1000 hover:border-accent hover:bg-accent hover:duration-100 xl:size-12',
                  lit ? 'border-accent-100 bg-accent-100' : 'border-line bg-white/60',
                )}
              />
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** Decoration behind the hero. The side cells need room, so small screens get only the dots. */
export function HeroCells() {
  return (
    <div aria-hidden="true" className="absolute inset-0 -z-10 overflow-hidden">
      <div className="absolute inset-0 animate-fade bg-[radial-gradient(var(--color-line)_1px,transparent_1px)] mask-[radial-gradient(60%_60%_at_50%_45%,transparent_35%,black)] bg-size-[22px_22px]" />
      <div className="absolute inset-x-0 bottom-0 h-24 bg-linear-to-t from-paper to-transparent" />
      <div className="max-xl:hidden">
        <Side side="left" />
        <Side side="right" />
      </div>
    </div>
  )
}
