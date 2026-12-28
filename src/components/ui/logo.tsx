import { cn } from '@/lib/utils'

/** Six calendar cells climbing to a marigold one. Same drawing as public/favicon.svg. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-7 shrink-0', className)} aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#1B1A17" />
      {/* The steps hop in turn when the logo is hovered. */}
      {['M5 21h6v6H5z', 'M13 13h6v6h-6zM13 21h6v6h-6z', 'M21 13h6v6h-6zM21 21h6v6h-6z', 'M21 5h6v6h-6z'].map((d, i) => (
        <path key={d} d={d} fill={i === 3 ? '#F0B429' : '#fff'} className="group-hover/logo:animate-[hop_0.4s_ease-out]" style={{ animationDelay: `${i * 70}ms` }} />
      ))}
    </svg>
  )
}

export function Logo({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  return (
    <span className={cn('group/logo inline-flex items-center gap-2 font-heading font-medium tracking-tight text-ink', size === 'lg' ? 'text-2xl' : 'text-lg')}>
      <LogoMark className={size === 'lg' ? 'size-9' : undefined} />
      gtmhero
    </span>
  )
}
