import { useState } from 'react'
import { KeyRound, ShieldCheck, Trash2 } from 'lucide-react'
import { keyErrorMessage } from '@/lib/aiGate'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { buttonClass } from '@/components/ui/button-styles'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { FieldGroup, Input } from '@/components/ui/field'
import { Notice } from '@/components/ui/notice'
import { PageHeader } from '@/components/ui/page-header'
import { ErrorState, LoadingState } from '@/components/ui/states'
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
      <PageHeader title="Settings" description="Manage your OpenAI API key and account." />

      <Card title="OpenAI API key" icon={KeyRound} framed>
        <p className="mb-4 text-sm text-body">
          gtmhero uses your own OpenAI account for every AI generation (calendar planning,
          wireframes, graphics, context summaries). Usage is billed directly to you. See{' '}
          <a
            href="https://platform.openai.com/usage"
            target="_blank"
            rel="noreferrer"
            className={buttonClass({ variant: 'link' })}
          >
            your usage dashboard
          </a>{' '}
          or{' '}
          <a
            href="https://openai.com/api/pricing/"
            target="_blank"
            rel="noreferrer"
            className={buttonClass({ variant: 'link' })}
          >
            OpenAI's pricing
          </a>
          .
        </p>

        {!status.data ? (
          status.isError ? (
            <ErrorState
              title="We couldn't check your key. It may still be saved."
              onRetry={() => status.refetch()}
              retrying={status.isFetching}
            />
          ) : (
            <LoadingState />
          )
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
            {save.isError && <Notice tone="danger">{keyErrorMessage(save.error)}</Notice>}
            <div className="flex flex-wrap gap-3">
              <Button type="submit" loading={save.isPending}>
                Save &amp; validate
              </Button>
              {status.data.hasKey && (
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
              <Badge tone="success">
                <ShieldCheck className="size-3" />
                Key saved, ending in ****{status.data.lastFour}
              </Badge>
              {status.data.validatedAt && (
                <span className="text-xs text-muted">
                  Validated {new Date(status.data.validatedAt).toLocaleString()}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-3">
              <Button
                variant="secondary"
                onClick={() => {
                  setApiKey('')
                  setEditing(true)
                }}
              >
                Replace key
              </Button>
              <Button variant="secondary" className="text-danger" onClick={() => setConfirmOpen(true)}>
                <Trash2 className="size-4" />
                Remove key
              </Button>
            </div>
          </div>
        )}
      </Card>

      <BrandAssetsPanel compact />

      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Remove your OpenAI key?">
        <div className="space-y-4">
          <p className="text-sm text-body">
            Removing your key means no AI generation will work until you add a new one. Your
            calendars, items, generations, and business context are not affected.
          </p>
          {remove.isError && (
            <Notice tone="danger">{keyErrorMessage(remove.error)}</Notice>
          )}
          <div className="flex flex-wrap justify-end gap-3">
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
