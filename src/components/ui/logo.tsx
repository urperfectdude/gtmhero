import { cn } from '@/lib/utils'

/** Six calendar cells climbing to a marigold one. Same drawing as public/favicon.svg. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-7 shrink-0', className)} aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#1B1A17" />
      <path fill="#fff" d="M5 21h6v6H5zM13 21h6v6h-6zM21 21h6v6h-6zM13 13h6v6h-6zM21 13h6v6h-6z" />
      <path fill="#F0B429" d="M21 5h6v6h-6z" />
    </svg>
  )
}

export function Logo({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  return (
    <span className={cn('inline-flex items-center gap-2 font-heading font-medium tracking-tight text-ink', size === 'lg' ? 'text-2xl' : 'text-lg')}>
      <LogoMark className={size === 'lg' ? 'size-9' : undefined} />
      gtmhero
    </span>
  )
}
