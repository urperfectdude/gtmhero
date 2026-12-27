import { useEffect, useId, useLayoutEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from './button'

interface ModalSurfaceProps {
  open: boolean
  onClose: () => void
  /** Id of the element that titles the surface. */
  labelledBy: string
  className?: string
  children: React.ReactNode
}

/** Modal on the native <dialog>: focus trap, inert page, Escape and focus return come from the
 * browser. Mark the field to focus first with `data-autofocus`, not React's autoFocus, which runs
 * before showModal() and would become the element focus returns to. */
export function ModalSurface({ open, ...props }: ModalSurfaceProps) {
  // The body unmounts as a whole, so its cleanup can close() while the element is still in the
  // page. Closing after removal would not give focus back.
  return open ? <OpenModal {...props} /> : null
}

function OpenModal({ onClose, labelledBy, className, children }: Omit<ModalSurfaceProps, 'open'>) {
  const ref = useRef<HTMLDialogElement>(null)
  const pressedBackdrop = useRef(false)
  const latestOnClose = useRef(onClose)
  useEffect(() => {
    latestOnClose.current = onClose
  })

  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()

    // `cancel` also bubbles up from file inputs when their picker is dismissed.
    const onCancel = (e: Event) => {
      if (e.target !== dialog) return
      e.preventDefault()
      latestOnClose.current()
    }
    // Chrome can force a close on a second Escape. `open` is still true when React strict mode
    // closes and reopens the dialog.
    const onNativeClose = (e: Event) => {
      if (e.target === dialog && !dialog.open) latestOnClose.current()
    }
    dialog.addEventListener('cancel', onCancel)
    dialog.addEventListener('close', onNativeClose)
    return () => {
      dialog.removeEventListener('cancel', onCancel)
      dialog.removeEventListener('close', onNativeClose)
      dialog.close()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      // A press that starts inside and ends on the backdrop (selecting text) must not close it.
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === ref.current
      }}
      onClick={(e) => {
        if (e.target === ref.current && pressedBackdrop.current) onClose()
      }}
      className={cn('fixed overflow-visible bg-white p-0 text-ink backdrop:animate-fade backdrop:bg-ink/50', className)}
    >
      {children}
    </dialog>
  )
}

export function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="icon" onClick={onClick} aria-label="Close">
      <X className="size-5" />
    </Button>
  )
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: React.ReactNode
  wide?: boolean
}) {
  const titleId = useId()
  return (
    <ModalSurface
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className={cn('panel animate-rise inset-0 m-auto h-fit w-[calc(100%-2rem)] border border-line', wide ? 'max-w-3xl' : 'max-w-lg')}
    >
      <div className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-5 sm:p-6">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 id={titleId} className="type-h3 min-w-0 pt-1 break-words">
            {title}
          </h2>
          <CloseButton onClick={onClose} />
        </div>
        {children}
      </div>
    </ModalSurface>
  )
}
