import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/notice'
import { strategyErrorText, useDeleteStrategy } from './queries'

/** Offered once a strategy is ready, or has failed or been refused, because the answers are stored either way. */
export function DeleteStrategy({ token, label = 'Delete my strategy' }: { token: string; label?: string }) {
  const [open, setOpen] = useState(false)
  const remove = useDeleteStrategy(token)
  return (
    <>
      <Button type="button" variant="secondary" size="sm" className="text-danger" onClick={() => setOpen(true)}>
        <Trash2 className="size-3.5" aria-hidden="true" />
        {label}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Delete this strategy?">
        <p className="text-sm text-body">
          This permanently deletes the strategy, your answers, your edits and any sharing. The link stops working. It cannot be undone.
        </p>
        {remove.isError && (
          <Notice tone="danger" className="mt-4">
            {strategyErrorText(remove.error)}
          </Notice>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Keep it
          </Button>
          <Button type="button" variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
            {label}
          </Button>
        </div>
      </Dialog>
    </>
  )
}
