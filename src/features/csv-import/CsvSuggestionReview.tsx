import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { FieldGroup, Textarea } from '@/components/ui/field'
import type { ContextContent } from '@/lib/types'
import type { CsvDraft } from './queries'

const NEW_FIELDS: { key: keyof CsvDraft['new_fields']; label: string }[] = [
  { key: 'posting_frequency', label: 'Posting frequency' },
  { key: 'historical_style_notes', label: 'Historical style notes' },
  { key: 'historical_topics', label: 'Historical topics' },
  { key: 'historical_ctas', label: 'Historical CTAs' },
  { key: 'seasonality_notes', label: 'Seasonality notes' },
]

const SUGGESTED_FIELDS: { key: keyof NonNullable<CsvDraft['suggested_updates']>; label: string }[] = [
  { key: 'tone', label: 'Tone of voice' },
  { key: 'content_pillars', label: 'Content pillars' },
  { key: 'key_messaging', label: 'Key messaging' },
]

/** Per-field accept/ignore review of an AI-drafted CSV analysis. Never calls
 * update-context itself — it only hands accepted fields back to the host
 * page's form, which the page's existing single Save button persists. */
export function CsvSuggestionReview({
  draft,
  current,
  onApply,
  filename,
  rowCount,
}: {
  draft: CsvDraft
  current: Pick<ContextContent, 'tone' | 'content_pillars' | 'key_messaging'>
  onApply: (accepted: Partial<ContextContent>, summaryNote: string) => void
  filename: string
  rowCount: number
}) {
  const [values, setValues] = useState<Record<string, string>>(() => ({
    ...draft.new_fields,
    ...draft.suggested_updates,
  }))
  // New fields default checked (purely additive); suggested edits to
  // existing fields default unchecked (never auto-overwrite user edits).
  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {}
    for (const { key } of NEW_FIELDS) initial[key] = true
    for (const { key } of SUGGESTED_FIELDS) {
      if (draft.suggested_updates[key]) initial[key] = false
    }
    return initial
  })

  const suggestedEntries = SUGGESTED_FIELDS.filter(({ key }) => draft.suggested_updates[key])

  function apply() {
    const accepted: Partial<ContextContent> = {}
    for (const { key } of NEW_FIELDS) {
      if (checked[key]) accepted[key] = values[key] ?? ''
    }
    for (const { key } of suggestedEntries) {
      if (checked[key]) accepted[key] = values[key] ?? ''
    }
    const summaryNote = `Updated context from imported CSV: ${filename} (${rowCount} rows analyzed)`
    onApply(accepted, summaryNote)
  }

  return (
    <div className="space-y-5">
      <div>
        <h3 className="mb-3 border-b border-line pb-2 text-sm font-medium">New fields from your CSV</h3>
        <div className="space-y-4">
          {NEW_FIELDS.map(({ key, label }) => (
            <div key={key} className="flex gap-3">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-ink pointer-coarse:size-6"
                aria-label={`Accept ${label.toLowerCase()}`}
                checked={checked[key] ?? false}
                onChange={(e) => setChecked((c) => ({ ...c, [key]: e.target.checked }))}
              />
              <div className="flex-1">
                <FieldGroup label={label}>
                  <Textarea
                    value={values[key] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
                  />
                </FieldGroup>
              </div>
            </div>
          ))}
        </div>
      </div>

      {suggestedEntries.length > 0 && (
        <div>
          <h3 className="mb-3 border-b border-line pb-2 text-sm font-medium">Suggested changes to your existing context</h3>
          <div className="space-y-4">
            {suggestedEntries.map(({ key, label }) => (
              <div key={key} className="flex gap-3">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-ink pointer-coarse:size-6"
                  aria-label={`Accept suggested ${label.toLowerCase()}`}
                  checked={checked[key] ?? false}
                  onChange={(e) => setChecked((c) => ({ ...c, [key]: e.target.checked }))}
                />
                <div className="flex-1 space-y-2">
                  <p className="text-sm font-medium">{label}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <FieldGroup label={`Current ${label.toLowerCase()}`}>
                      <Textarea value={current[key] ?? ''} disabled />
                    </FieldGroup>
                    <FieldGroup label={`Suggested ${label.toLowerCase()}`}>
                      <Textarea
                        value={values[key] ?? ''}
                        onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
                      />
                    </FieldGroup>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex justify-end pt-2">
        <Button type="button" onClick={apply}>
          Apply accepted fields
        </Button>
      </div>
    </div>
  )
}
