import { cn } from '@/lib/utils'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link'
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon'

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-ink text-white hover:bg-ink-hover',
  secondary: 'border border-control bg-white text-ink hover:bg-sunk',
  ghost: 'text-body hover:bg-sunk hover:text-ink',
  danger: 'bg-danger text-white hover:bg-danger-hover',
  link: 'gap-1 rounded-sm text-ink underline decoration-control underline-offset-4 hover:decoration-ink',
}

const sizes: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs pointer-coarse:min-h-11',
  md: 'h-9 px-4 text-sm pointer-coarse:min-h-11',
  lg: 'h-11 px-5 text-sm',
  icon: 'size-8 shrink-0 text-sm pointer-coarse:min-h-11 pointer-coarse:min-w-11',
}

// Links sit in running text, so they take a text size but no box.
const linkSizes: Record<ButtonSize, string> = { sm: 'text-xs', md: 'text-sm', lg: 'text-base', icon: 'text-sm' }

/** Button look for <button>, <a> and <Link> alike. */
export function buttonClass({
  variant = 'primary',
  size = 'md',
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cn(
    'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-[color,background-color,border-color,scale] duration-150 active:scale-[0.97]',
    'disabled:pointer-events-none disabled:opacity-50',
    variants[variant],
    variant === 'link' ? linkSizes[size] : sizes[size],
    className,
  )
}
