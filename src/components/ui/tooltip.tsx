import { cn } from '@/lib/utils'

const positions = {
  start: { box: 'left-0', arrow: 'left-4' },
  center: { box: 'left-1/2 -translate-x-1/2', arrow: 'left-1/2 -translate-x-1/2' },
  end: { box: 'right-0', arrow: 'right-4' },
}

/** Pure-CSS tooltip shown on hover/focus of the wrapped element. */
export function Tooltip({
  label,
  children,
  align = 'center',
  className,
}: {
  label: string
  children: React.ReactNode
  align?: keyof typeof positions
  className?: string
}) {
  return (
    <span className={cn('group/tip relative inline-flex', className)}>
      {children}
      <span
        role="tooltip"
        className={cn(
          'pointer-events-none invisible absolute bottom-full z-50 mb-2 w-max max-w-56 rounded-md bg-ink px-2.5 py-1.5 text-xs text-white opacity-0 shadow-lg transition-opacity duration-150 group-focus-within/tip:visible group-focus-within/tip:opacity-100 group-hover/tip:visible group-hover/tip:opacity-100',
          positions[align].box,
        )}
      >
        {label}
        <span className={cn('absolute top-full border-4 border-transparent border-t-ink', positions[align].arrow)} />
      </span>
    </span>
  )
}
