import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import { isKnownStyle, VISUAL_STYLE_OPTIONS } from '@/lib/visualStyles'

/** Multi-select of the brand's visual styles (ContextContent.visual_styles). Emits known ids in
 * catalog order followed by any unknown ids preserved unchanged, or undefined when empty, so an
 * old-shape context never gains an empty key. */
export function BrandStylesField({
  value,
  onChange,
}: {
  value: string[] | undefined
  onChange: (next: string[] | undefined) => void
}) {
  const current = Array.isArray(value) ? value : []
  const selected = new Set(current)
  const unknown = current.filter((id) => !isKnownStyle(id))
  const hasKnown = current.some(isKnownStyle)

  function toggle(id: string) {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    const result = [...VISUAL_STYLE_OPTIONS.filter((o) => next.has(o.id)).map((o) => o.id), ...unknown]
    onChange(result.length ? result : undefined)
  }

  return (
    <div>
      <div className="grid gap-2 sm:grid-cols-2">
        {VISUAL_STYLE_OPTIONS.map((o) => {
          const on = selected.has(o.id)
          return (
            <button
              key={o.id}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(o.id)}
              className={cn(
                'flex items-start gap-2 rounded-md border p-3 text-left transition-colors',
                on ? 'border-ink bg-accent-50 ring-1 ring-ink ring-inset' : 'border-control bg-white hover:bg-canvas',
              )}
            >
              <span
                className={cn(
                  'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm border',
                  on ? 'border-ink bg-ink text-white' : 'border-control bg-white',
                )}
              >
                {on && <Check className="size-3" />}
              </span>
              <span>
                <span className="block text-sm font-medium text-ink">{o.name}</span>
                <span className="block text-xs leading-relaxed text-body">{o.description}</span>
              </span>
            </button>
          )
        })}
      </div>
      <p className="mt-2 text-xs text-body">
        {hasKnown
          ? 'The AI picks one of these per post. You can still choose any style on an individual post.'
          : 'No styles selected. Posts will use Modern SaaS hero.'}
      </p>
    </div>
  )
}
