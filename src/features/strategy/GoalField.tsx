import { Choice } from '@/components/ui/choice'
import { bareField, fieldFrame, FieldGroup, Textarea } from '@/components/ui/field'
import { cn } from '@/lib/utils'
import { GOAL_IDEAS, GOAL_MAX } from './types'

/** The goal in the visitor's own words. A suggestion fills the field, and can be edited there. */
export function GoalField({
  label = 'Your goal',
  value,
  onChange,
  hint,
  error,
  action,
  centered,
}: {
  label?: string
  value: string
  onChange: (goal: string) => void
  hint?: string
  error?: string | null
  /** Buttons inside the field. The question above it then serves as the visible label. */
  action?: React.ReactNode
  centered?: boolean
}) {
  return (
    <div>
      <FieldGroup label={label} labelHidden={!!action} hint={hint} error={error}>
        <div className={fieldFrame}>
        <Textarea
          rows={2}
          maxLength={GOAL_MAX}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }}
          placeholder="e.g. Get 20 paying customers for our new plan by March"
          className={cn(bareField, 'block resize-none', action ? 'min-h-16' : '')}
        />
        {action && <div className="flex justify-end gap-2">{action}</div>}
        </div>
      </FieldGroup>
      <div role="group" aria-label="Suggestions" className={cn('mt-3 flex flex-wrap gap-2', centered && 'justify-center')}>
        {GOAL_IDEAS.map((idea) => (
          <Choice key={idea} selected={value === idea} onClick={() => onChange(idea)} className="px-4 py-1.5 text-sm">
            {idea}
          </Choice>
        ))}
      </div>
    </div>
  )
}
