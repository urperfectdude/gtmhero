import type { LucideIcon } from 'lucide-react'

export function StepChip({ icon: Icon, children }: { icon?: LucideIcon; children: React.ReactNode }) {
  return (
    <span className="type-label inline-flex shrink-0 items-center gap-1.5 rounded-sm bg-accent-100 px-2 py-0.5 text-accent-ink">
      {Icon && <Icon className="size-3.5" aria-hidden="true" />}
      {children}
    </span>
  )
}
