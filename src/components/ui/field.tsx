import {
  createContext,
  forwardRef,
  useContext,
  useId,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { cn } from '@/lib/utils'

const baseField =
  'w-full rounded-lg border border-control bg-white px-3 py-2 text-base text-ink placeholder:text-muted read-only:bg-canvas focus-visible:outline-offset-0 disabled:bg-sunk disabled:text-body aria-invalid:border-danger sm:text-sm'

/** Set by FieldGroup, so the control inside it is tied to its label, hint and error. */
const FieldContext = createContext<{ id: string; describedBy?: string; invalid?: boolean; required?: boolean } | null>(null)

function useFieldProps(id: string | undefined, describedBy: string | undefined) {
  const field = useContext(FieldContext)
  return {
    id: id ?? field?.id,
    'aria-describedby': describedBy ?? field?.describedBy,
    'aria-invalid': field?.invalid || undefined,
    'aria-required': field?.required || undefined,
  }
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, id, 'aria-describedby': describedBy, ...props }, ref) => (
    <input ref={ref} {...useFieldProps(id, describedBy)} className={cn(baseField, 'h-9 pointer-coarse:min-h-11', className)} {...props} />
  ),
)
Input.displayName = 'Input'

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, id, 'aria-describedby': describedBy, ...props }, ref) => (
    <textarea ref={ref} {...useFieldProps(id, describedBy)} className={cn(baseField, 'min-h-20', className)} {...props} />
  ),
)
Textarea.displayName = 'Textarea'

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, id, 'aria-describedby': describedBy, ...props }, ref) => (
    // read-only:bg-canvas matches every select, so put the white fill back.
    <select ref={ref} {...useFieldProps(id, describedBy)} className={cn(baseField, 'h-9 py-0 read-only:bg-white pointer-coarse:min-h-11', className)} {...props} />
  ),
)
Select.displayName = 'Select'

/** One frame around a field and its button. The control inside uses `bareField`, and the frame shows its focus. */
export const fieldFrame =
  'rounded-xl border border-control bg-white p-1.5 transition-[border-color,box-shadow] duration-300 focus-within:border-ink focus-within:shadow-[0_0_0_4px_var(--color-accent-100)] has-aria-invalid:border-danger'
export const bareField = 'border-0 bg-transparent focus-visible:outline-none sm:text-base'

const labelClass = 'mb-1.5 flex flex-wrap items-center gap-x-2 text-sm font-medium text-ink'

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn(labelClass, className)} {...props} />
}

/** Label, control, hint and error. With `group`, for anything that is not one single control
 * (button rows, panels): the ids are not passed down, or every nested input would share one. */
export function FieldGroup({
  label,
  labelHidden,
  hint,
  error,
  optional,
  required,
  tag,
  group,
  children,
}: {
  label: string
  /** Only for screen readers, where the text around the field already says it. */
  labelHidden?: boolean
  hint?: string
  error?: string | null
  optional?: boolean
  required?: boolean
  /** A word beside the label, such as "Assumption". */
  tag?: string
  group?: boolean
  children: React.ReactNode
}) {
  const base = useId()
  const id = `${base}-control`
  const labelId = `${base}-label`
  const hintId = `${base}-hint`
  const errorId = `${base}-error`
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined

  const labelText = (
    <>
      {label}
      {optional && <span className="font-normal text-muted">Optional</span>}
      {required && <span aria-hidden="true" className="-ml-1.5 text-danger">*</span>}
      {tag && <span className="rounded-full bg-accent-100 px-2.5 py-0.5 text-xs text-accent-ink">{tag}</span>}
    </>
  )

  return (
    <div role={group ? 'group' : undefined} aria-labelledby={group ? labelId : undefined} aria-describedby={group ? describedBy : undefined}>
      {group ? (
        <p id={labelId} className={labelClass}>
          {labelText}
        </p>
      ) : (
        <Label htmlFor={id} className={labelHidden ? 'sr-only' : undefined}>{labelText}</Label>
      )}
      <FieldContext.Provider value={group ? null : { id, describedBy, invalid: !!error, required }}>{children}</FieldContext.Provider>
      {hint && (
        <p id={hintId} className="mt-1 text-xs text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
