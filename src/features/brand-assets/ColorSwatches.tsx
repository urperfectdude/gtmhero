import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/field'

const HEX_RE = /^#[0-9a-f]{6}$/i

/** Editable hex-swatch chips, sitting directly beside the existing
 * brand_colors free-text field (never replacing it) on the Context page and
 * onboarding review. Mounted nowhere else — see the plan's placement
 * clarification for why Settings doesn't get this editor. */
export function ColorSwatches({ colors, onChange }: { colors: string[]; onChange: (colors: string[]) => void }) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  function remove(hex: string) {
    onChange(colors.filter((c) => c !== hex))
  }

  function add() {
    const value = draft.trim()
    if (!value) return
    if (!HEX_RE.test(value)) {
      setError('Enter a hex color like #4C1D95.')
      return
    }
    const normalized = value.toLowerCase()
    setError(null)
    setDraft('')
    if (colors.some((c) => c.toLowerCase() === normalized)) return
    onChange([...colors, normalized])
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {colors.map((hex) => (
          <span
            key={hex}
            className="inline-flex items-center gap-1.5 rounded-full border border-control bg-white py-0.5 pr-0.5 pl-1.5 font-mono text-xs text-ink"
          >
            <span className="size-3.5 rounded-full border border-line" style={{ backgroundColor: hex }} />
            {hex}
            <button
              type="button"
              onClick={() => remove(hex)}
              aria-label={`Remove color ${hex}`}
              className="flex size-6 items-center justify-center rounded-full text-muted hover:bg-sunk hover:text-ink pointer-coarse:size-9"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <span className="inline-flex items-center gap-1">
          <Input
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              setError(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                add()
              }
            }}
            aria-label="New hex color"
            aria-invalid={!!error || undefined}
            placeholder="#4C1D95"
            className="h-8 w-28 px-2"
          />
          <Button type="button" size="sm" variant="secondary" onClick={add}>
            <Plus className="size-3" />
            Add color
          </Button>
        </span>
      </div>
      {error && <p role="alert" className="mt-1 text-sm text-danger">{error}</p>}
    </div>
  )
}
