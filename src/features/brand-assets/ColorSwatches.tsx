import { useState } from 'react'
import { Plus, X } from 'lucide-react'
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
            className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white py-0.5 pl-1.5 pr-2 text-xs font-medium text-zinc-600"
          >
            <span className="size-3.5 rounded-full border border-zinc-200" style={{ backgroundColor: hex }} />
            {hex}
            <button type="button" onClick={() => remove(hex)} className="text-zinc-400 hover:text-zinc-700">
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
            placeholder="#4C1D95"
            className="h-7 w-24 px-2 text-xs"
          />
          <button
            type="button"
            onClick={add}
            className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
          >
            <Plus className="size-3" />
            Add color
          </button>
        </span>
      </div>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  )
}
