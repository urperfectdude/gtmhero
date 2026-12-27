import type { ButtonHTMLAttributes } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

/** One option in a set. Selected is an ink border, a tint and aria-pressed, never colour alone. */
export function Choice({
  selected,
  shape = 'pill',
  className,
  children,
  ...props
}: { selected: boolean; shape?: 'pill' | 'square' } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        'inline-flex items-center justify-center gap-1 border font-medium transition-[color,background-color,border-color,scale] duration-150 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60 pointer-coarse:min-h-11',
        shape === 'pill' ? 'rounded-full px-3 py-1 text-xs' : 'h-9 min-w-9 rounded-lg px-2 text-sm',
        selected ? 'border-ink bg-accent-50 text-ink ring-1 ring-ink ring-inset' : 'border-control bg-white text-body hover:bg-sunk hover:text-ink',
        className,
      )}
      {...props}
    >
      {selected && shape === 'pill' && <Check className="size-3 animate-pop" aria-hidden="true" />}
      {children}
    </button>
  )
}
