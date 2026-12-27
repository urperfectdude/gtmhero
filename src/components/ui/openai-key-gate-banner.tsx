import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { OpenAIKeyDialog } from '@/features/settings/OpenAIKeyDialog'
import { Button } from './button'
import { Notice } from './notice'

/** Shared "add your key" gate shown at every AI entry point when the caller
 * has no OpenAI key on file. Adding it happens right here, in a dialog. */
export function OpenAIKeyGateBanner({ className }: { className?: string }) {
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(false)
  if (saved) {
    return (
      <Notice tone="success" className={className}>
        Your OpenAI key is saved. Try again.
      </Notice>
    )
  }
  return (
    <Notice
      tone="warning"
      icon={KeyRound}
      className={className}
      action={
        <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Add key
        </Button>
      }
    >
      This needs your own OpenAI key.
      <OpenAIKeyDialog
        open={open}
        onClose={() => setOpen(false)}
        onSaved={() => {
          setOpen(false)
          setSaved(true)
        }}
      />
    </Notice>
  )
}
