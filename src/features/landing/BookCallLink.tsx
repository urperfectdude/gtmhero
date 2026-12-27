import { ArrowUpRight } from 'lucide-react'
import { buttonClass } from '@/components/ui/button-styles'
import { BOOK_CALL_URL } from '@/lib/links'

/** The only place that opens the booking page. */
export function BookCallLink({
  variant = 'primary',
  size = 'lg',
  className,
}: {
  variant?: 'primary' | 'secondary' | 'ghost' | 'link'
  size?: 'md' | 'lg'
  className?: string
}) {
  return (
    <a href={BOOK_CALL_URL} target="_blank" rel="noopener" className={buttonClass({ variant, size, className })}>
      Book a call
      <ArrowUpRight className="nudge-up size-4" aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  )
}
