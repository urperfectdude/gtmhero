import { useEffect, useState } from 'react'
import { format } from 'date-fns'
import { X } from 'lucide-react'
import type { CalendarItem, ContentType } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/ui/badge'
import { FieldGroup, Input, Select, Textarea } from '@/components/ui/field'
import { useUpdateItem } from './queries'
import { GenerationPanel } from './GenerationPanel'

interface Draft {
  title: string
  caption: string
  hashtags: string
  date: string
  time: string
  content_type: ContentType
}

function toDraft(item: CalendarItem): Draft {
  const scheduled = new Date(item.scheduled_at)
  return {
    title: item.title,
    caption: item.caption,
    hashtags: item.hashtags.join(', '),
    date: format(scheduled, 'yyyy-MM-dd'),
    time: format(scheduled, 'HH:mm'),
    content_type: item.content_type,
  }
}

export function ItemDrawer({ item, onClose }: { item: CalendarItem | null; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const update = useUpdateItem(item?.calendar_id)

  useEffect(() => {
    setDraft(item ? toDraft(item) : null)
  }, [item?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!item) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [item, onClose])

  if (!item || !draft) return null

  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(item))

  function saveChanges() {
    if (!item || !draft) return
    update.mutate({
      item,
      changes: {
        title: draft.title,
        caption: draft.caption,
        hashtags: draft.hashtags.split(',').map((h) => h.trim()).filter(Boolean),
        scheduled_at: `${draft.date}T${draft.time}:00`,
        content_type: draft.content_type,
      },
    })
  }

  function setStatus(status: CalendarItem['status']) {
    if (!item) return
    update.mutate({ item, changes: { status } })
  }

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-zinc-950/40" onClick={onClose} />
      <aside className="absolute inset-y-0 right-0 flex w-full max-w-xl flex-col bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-zinc-100 p-5">
          <div>
            <div className="mb-1 flex items-center gap-2">
              <StatusBadge status={item.status} />
              {item.theme && <span className="text-xs text-zinc-400">{item.theme}</span>}
            </div>
            <h2 className="text-lg font-bold leading-tight">{item.title}</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            aria-label="Close"
          >
            <X className="size-5" />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <div className="grid grid-cols-2 gap-3">
            <FieldGroup label="Date">
              <Input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
            </FieldGroup>
            <FieldGroup label="Time">
              <Input type="time" value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} />
            </FieldGroup>
          </div>

          <FieldGroup label="Title">
            <Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </FieldGroup>

          <FieldGroup label="Caption">
            <Textarea
              className="min-h-32"
              value={draft.caption}
              onChange={(e) => setDraft({ ...draft, caption: e.target.value })}
            />
          </FieldGroup>

          <div className="grid grid-cols-2 gap-3">
            <FieldGroup label="Hashtags" hint="Comma-separated">
              <Input value={draft.hashtags} onChange={(e) => setDraft({ ...draft, hashtags: e.target.value })} />
            </FieldGroup>
            <FieldGroup label="Format">
              <Select
                value={draft.content_type}
                onChange={(e) => setDraft({ ...draft, content_type: e.target.value as ContentType })}
              >
                <option value="single_graphic">Single graphic</option>
                <option value="carousel">Carousel</option>
                <option value="video">Video (coming soon)</option>
              </Select>
            </FieldGroup>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dirty && (
              <Button size="sm" loading={update.isPending} onClick={saveChanges}>
                Save changes
              </Button>
            )}
            {item.status === 'suggested' && (
              <Button size="sm" variant="secondary" onClick={() => setStatus('approved')}>
                Approve
              </Button>
            )}
            {item.status !== 'skipped' ? (
              <Button size="sm" variant="ghost" onClick={() => setStatus('skipped')}>
                Skip this post
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setStatus('suggested')}>
                Un-skip
              </Button>
            )}
          </div>
          {update.isError && <p className="text-sm text-red-600">{update.error.message}</p>}

          <hr className="border-zinc-100" />

          <GenerationPanel item={item} />
        </div>
      </aside>
    </div>
  )
}
