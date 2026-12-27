import { useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { CalendarItem } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/choice'
import { Notice } from '@/components/ui/notice'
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
      <Choice
        key={id}
        selected={active}
        disabled={locked}
        title={VISUAL_STYLE_OPTIONS.find((o) => o.id === id)?.description}
        onClick={() => pick(id)}
      >
        {styleName(id)}
        {active && item.visual_style == null && id === defaultId && <span className="font-normal">(default)</span>}
      </Choice>
    )
  }

  return (
    <div role="group" aria-label="Visual style">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-sm font-medium">Visual style</span>
        {others.length > 0 && (
          <Button type="button" size="sm" variant="link" aria-expanded={expanded} onClick={() => setShowMore((v) => !v)}>
            More styles
            {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">{brandIds.map(chip)}</div>
      {expanded && others.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5 border-t border-dashed border-line pt-2">{others.map((o) => chip(o.id))}</div>
      )}
      {mismatch && (
        <p className="mt-1.5 text-xs text-warn">
          Wireframe uses {styleName(wireframeStyle)}. Regenerate to apply {styleName(effective)}.
        </p>
      )}
      {brand.isError && !brand.data && (
        <Notice
          tone="danger"
          className="mt-2"
          action={
            <Button type="button" size="sm" variant="secondary" onClick={() => brand.refetch()} loading={brand.isFetching}>
              Retry
            </Button>
          }
        >
          Styles are locked because we couldn't load your brand styles.
        </Notice>
      )}
      {update.isError && (
        <Notice tone="danger" className="mt-2">
          {update.error.message}
        </Notice>
      )}
    </div>
  )
}
