import { useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { CalendarItem } from '@/lib/types'
import { cn } from '@/lib/utils'
import { DEFAULT_VISUAL_STYLE_ID, isKnownStyle, styleName, VISUAL_STYLE_OPTIONS } from '@/lib/visualStyles'
import { useUpdateItem } from '@/features/calendar/queries'
import { useBrandVisualStyles } from './queries'

/** Per-post visual style chips (single_graphic only). Brand styles first, the rest of the catalog
 * under "More styles". A change goes through useUpdateItem, so it is recorded as an item_edit
 * (old '' = brand default); it never touches status and never calls a function. */
export function ItemStylePicker({
  item,
  disabled,
  wireframeStyleId,
}: {
  item: CalendarItem
  disabled: boolean
  /** visual_style of the selected slide-0 wireframe; undefined when there is no wireframe. */
  wireframeStyleId: string | null | undefined
}) {
  const brand = useBrandVisualStyles()
  const update = useUpdateItem(item.calendar_id)
  const brandIds: string[] = brand.data?.brandIds ?? [DEFAULT_VISUAL_STYLE_ID]
  const defaultId = brand.data?.defaultId ?? DEFAULT_VISUAL_STYLE_ID
  const effective = isKnownStyle(item.visual_style) ? item.visual_style : defaultId
  const others = VISUAL_STYLE_OPTIONS.filter((o) => !brandIds.includes(o.id))
  const [showMore, setShowMore] = useState(false)
  const expanded = showMore || !brandIds.includes(effective)
  const locked = disabled || !brand.data || update.isPending

  function pick(id: string) {
    if (locked || id === effective) return
    update.mutate({ item, changes: { visual_style: id } })
  }

  // Pre-feature wireframes (null) were rendered with the brand default.
  const wireframeStyle = wireframeStyleId === undefined ? undefined : isKnownStyle(wireframeStyleId) ? wireframeStyleId : defaultId
  const mismatch = wireframeStyle !== undefined && wireframeStyle !== effective

  function chip(id: string) {
    const active = id === effective
    return (
      <button
        key={id}
        type="button"
        aria-pressed={active}
        disabled={locked}
        title={VISUAL_STYLE_OPTIONS.find((o) => o.id === id)?.description}
        onClick={() => pick(id)}
        className={cn(
          'rounded-full border px-2.5 py-1 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-60',
          active
            ? 'border-brand-600 bg-brand-600 text-white'
            : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50',
        )}
      >
        {styleName(id)}
        {active && item.visual_style == null && id === defaultId && <span className="ml-1 opacity-75">(default)</span>}
      </button>
    )
  }

  return (
    <div className="mb-4">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-xs font-semibold text-zinc-600">Visual style</span>
        {others.length > 0 && (
          <button
            type="button"
            onClick={() => setShowMore((v) => !v)}
            className="flex items-center gap-0.5 text-xs font-medium text-brand-600 hover:underline"
          >
            More styles
            {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">{brandIds.map(chip)}</div>
      {expanded && others.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5 border-t border-dashed border-zinc-200 pt-2">{others.map((o) => chip(o.id))}</div>
      )}
      {mismatch && (
        <p className="mt-1.5 text-xs text-amber-600">
          Wireframe uses {styleName(wireframeStyle)}. Regenerate to apply {styleName(effective)}.
        </p>
      )}
      {update.isError && <p className="mt-1.5 text-xs text-red-600">{update.error.message}</p>}
    </div>
  )
}
