import { useState } from 'react'
import { createPortal } from 'react-dom'
import { KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { FieldGroup, Input } from '@/components/ui/field'
import { keyErrorMessage } from '@/lib/aiGate'
import { useSaveOpenAIKey } from './queries'

const STEPS = [
  <>
    Sign in at{' '}
    <a
      href="https://platform.openai.com/api-keys"
      target="_blank"
      rel="noreferrer"
      className="text-ink underline decoration-control underline-offset-4 hover:decoration-ink"
    >
      platform.openai.com
    </a>
    .
  </>,
  'Add billing.',
  'Create an API key.',
  'Paste it here.',
]

/** Asks for the user's OpenAI key where they first need it, so they can go on without leaving the page. */
export function OpenAIKeyDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  // In a portal, because it can open from inside another form.
  return createPortal(
    <Dialog open={open} onClose={onClose} title="Connect your OpenAI account">
      <KeyForm onClose={onClose} onSaved={onSaved} />
    </Dialog>,
    document.body,
  )
}

function KeyForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const save = useSaveOpenAIKey()
  const [key, setKey] = useState('')

  function submit(e: React.FormEvent) {
    e.preventDefault()
    e.stopPropagation() // React sends it on to a form around the portal
    save.mutate(key, { onSuccess: onSaved })
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <p className="text-body">
        gtmhero uses it to plan your month and create your posts and graphics. OpenAI bills you directly. You only do this once.
      </p>
      <ol className="space-y-2 border-y border-line py-4 text-sm text-body">
        {STEPS.map((text, i) => (
          <li key={i} className="flex gap-3">
            <span className="type-label pt-0.5 text-accent-ink">{i + 1}</span>
            <span>{text}</span>
          </li>
        ))}
      </ol>
      <FieldGroup label="OpenAI API key" hint="Starts with sk-" error={save.isError ? keyErrorMessage(save.error) : null}>
        <Input
          required
          type="password"
          autoComplete="off"
          data-autofocus
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="sk-..."
        />
      </FieldGroup>
      <div className="flex flex-wrap justify-end gap-3">
        <Button type="button" variant="ghost" onClick={onClose}>
          Not now
        </Button>
        <Button type="submit" loading={save.isPending}>
          <KeyRound className="size-4" />
          Save and continue
        </Button>
      </div>
    </form>
  )
}
