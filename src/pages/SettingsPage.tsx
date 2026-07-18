import { useState } from 'react'
import { KeyRound, ShieldCheck, Trash2 } from 'lucide-react'
import { keyErrorMessage } from '@/lib/aiGate'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog } from '@/components/ui/dialog'
import { FieldGroup, Input } from '@/components/ui/field'
import { useOpenAIKeyStatus, useRemoveOpenAIKey, useSaveOpenAIKey } from '@/features/settings/queries'
import { BrandAssetsPanel } from '@/features/brand-assets/BrandAssetsPanel'

export function SettingsPage() {
  const status = useOpenAIKeyStatus()
  const save = useSaveOpenAIKey()
  const remove = useRemoveOpenAIKey()
  const [editing, setEditing] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)

  const showForm = status.data ? status.data.hasKey === false || editing : false

  function submit(e: React.FormEvent) {
    e.preventDefault()
    save.mutate(apiKey, {
      onSuccess: () => {
        setApiKey('')
        setEditing(false)
      },
    })
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-zinc-500">Manage your OpenAI API key and account.</p>
      </div>

      <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
            <KeyRound className="size-4" />
          </span>
          <h2 className="text-sm font-semibold text-zinc-700">OpenAI API key</h2>
        </div>

        <div className="mb-4 rounded-xl bg-zinc-50 p-3 text-xs leading-relaxed text-zinc-600">
          GTM Hero uses your own OpenAI account for every AI generation (calendar planning,
          wireframes, graphics, context summaries) — usage is billed directly to you. See{' '}
          <a
            href="https://platform.openai.com/usage"
            target="_blank"
            rel="noreferrer"
            className="font-medium text-brand-700 underline hover:no-underline"
          >
            your usage dashboard
          </a>{' '}
          or{' '}
          <a
            href="https://openai.com/api/pricing/"
            target="_blank"
            rel="noreferrer"
            className="font-medium text-brand-700 underline hover:no-underline"
          >
            OpenAI's pricing
          </a>
          .
        </div>

        {status.isLoading ? (
          <p className="text-sm text-zinc-400">Loading…</p>
        ) : showForm ? (
          <form onSubmit={submit} className="space-y-3">
            <FieldGroup label="OpenAI API key" hint="Starts with sk-… Never shown again once saved.">
              <Input
                required
                type="password"
                autoFocus
                autoComplete="off"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-..."
              />
            </FieldGroup>
            {save.isError && <p className="text-sm text-red-600">{keyErrorMessage(save.error)}</p>}
            <div className="flex gap-3">
              <Button type="submit" loading={save.isPending}>
                Save &amp; validate
              </Button>
              {status.data?.hasKey && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setEditing(false)
                    setApiKey('')
                  }}
                  disabled={save.isPending}
                >
                  Cancel
                </Button>
              )}
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">
                <ShieldCheck className="mr-1 size-3" />
                Key saved, ending in ****{status.data?.lastFour}
              </Badge>
              {status.data?.validatedAt && (
                <span className="text-xs text-zinc-400">
                  Validated {new Date(status.data.validatedAt).toLocaleString()}
                </span>
              )}
            </div>
            <div className="flex gap-3">
              <Button
                variant="secondary"
                onClick={() => {
                  setApiKey('')
                  setEditing(true)
                }}
              >
                Replace key
              </Button>
              <Button variant="danger" onClick={() => setConfirmOpen(true)}>
                <Trash2 className="size-4" />
                Remove key
              </Button>
            </div>
          </div>
        )}
      </section>

      <BrandAssetsPanel compact />

      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Remove your OpenAI key?">
        <div className="space-y-4">
          <p className="text-sm text-zinc-600">
            Removing your key means no AI generation will work until you add a new one. Your
            calendars, items, generations, and business context are not affected.
          </p>
          {remove.isError && (
            <p className="text-sm text-red-600">{keyErrorMessage(remove.error)}</p>
          )}
          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={() => setConfirmOpen(false)} disabled={remove.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={() => remove.mutate(undefined, { onSuccess: () => setConfirmOpen(false) })}
            >
              <Trash2 className="size-4" />
              Remove key
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}
