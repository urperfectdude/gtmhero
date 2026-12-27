import { useEffect, useState } from 'react'
import { format } from 'date-fns'
import { ChevronDown, X } from 'lucide-react'
import type { CalendarItem, ContentType, LifecycleStage, Priority } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { LifecycleBadge, StatusBadge } from '@/components/ui/badge'
import { FieldGroup, Input, Select, Textarea } from '@/components/ui/field'
import { useDeleteItem, useCreateItem, useHasScheduledAtEdit, useUpdateItem } from './queries'
import { GenerationPanel } from './GenerationPanel'

interface Draft {
  title: string
  caption: string
  hashtags: string
  date: string
  time: string
  content_type: ContentType
  priority: Priority
  headline: string
  hook: string
  cta: string
  design_instructions: string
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
    priority: item.priority,
    headline: item.headline,
    hook: item.hook,
    cta: item.cta,
    design_instructions: item.design_instructions,
  }
}

function toCreateDraft(date: string): Draft {
  return {
    title: '',
    caption: '',
    hashtags: '',
    date,
    time: '09:00',
    content_type: 'single_graphic',
    priority: 'medium',
    headline: '',
    hook: '',
    cta: '',
    design_instructions: '',
  }
}

const LIFECYCLE_ORDER: LifecycleStage[] = [
  'idea',
  'draft',
  'generated',
  'reviewed',
  'approved',
  'published',
  'archived',
]

export function ItemDrawer({
  item,
  createDefaults,
  onClose,
  onCreated,
}: {
  item: CalendarItem | null
  createDefaults: { month: string; date: string } | null
  onClose: () => void
  onCreated: (item: CalendarItem) => void
}) {
  const isCreate = item == null && createDefaults != null
  const open = item != null || createDefaults != null

  const [draft, setDraft] = useState<Draft | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const update = useUpdateItem(item?.calendar_id)
  const createItem = useCreateItem(createDefaults?.month ?? '')
  const deleteItem = useDeleteItem(item?.calendar_id)
  const hasScheduledAtEdit = useHasScheduledAtEdit(item?.id)

  useEffect(() => {
    if (item) {
      setDraft(toDraft(item))
    } else if (createDefaults) {
      setDraft(toCreateDraft(createDefaults.date))
    } else {
      setDraft(null)
    }
    setConfirmingDelete(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, createDefaults?.date, createDefaults?.month])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open || !draft) return null

  const dirty = item != null && JSON.stringify(draft) !== JSON.stringify(toDraft(item))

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
        priority: draft.priority,
        headline: draft.headline,
        hook: draft.hook,
        cta: draft.cta,
        design_instructions: draft.design_instructions,
      },
    })
  }

  function setStatus(status: CalendarItem['status']) {
    if (!item) return
    update.mutate({ item, changes: { status } })
  }

  function setLifecycleStage(lifecycle_stage: LifecycleStage) {
    if (!item) return
    update.mutate({ item, changes: { lifecycle_stage } })
  }

  function createPost() {
    if (!draft) return
    createItem.mutate(
      { date: draft.date, time: draft.time, title: draft.title },
      { onSuccess: (created) => onCreated(created) },
    )
  }

  const timeLabel = isCreate ? 'Time' : hasScheduledAtEdit.data ? 'Time' : 'Suggested time'

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-zinc-950/40" onClick={onClose} />
      <aside className="absolute inset-y-0 right-0 flex w-full max-w-xl flex-col bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-zinc-100 p-5">
          <div>
            <div className="mb-1 flex items-center gap-2">
              {item ? (
                <>
                  <StatusBadge status={item.status} />
                  <LifecycleBadge stage={item.lifecycle_stage} />
                  {item.theme && <span className="text-xs text-zinc-400">{item.theme}</span>}
                </>
              ) : (
                <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">New post</span>
              )}
            </div>
            <h2 className="text-lg font-bold leading-tight">{item ? item.title : 'Add a post'}</h2>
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
          {/* Design first: style, wireframe, reference images and graphics are the main job here. */}
          {!isCreate && item && (
            <>
              <GenerationPanel item={item} />
              <button
                type="button"
                onClick={() => setDetailsOpen((open) => !open)}
                aria-expanded={detailsOpen}
                className="flex w-full items-center justify-between rounded-lg border border-zinc-200 px-3 py-2.5 text-left text-sm font-semibold text-zinc-700 hover:bg-zinc-50"
              >
                <span>
                  Post details{' '}
                  <span className="font-normal text-zinc-400">(date, copy, caption, status)</span>
                </span>
                <ChevronDown className={`size-4 text-zinc-400 transition-transform ${detailsOpen ? 'rotate-180' : ''}`} />
              </button>
            </>
          )}

          {(isCreate || detailsOpen) && (
          <>
          <div className="grid grid-cols-2 gap-3">
            <FieldGroup label="Date">
              <Input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
            </FieldGroup>
            <FieldGroup label={timeLabel}>
              <Input type="time" value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} />
            </FieldGroup>
          </div>

          <FieldGroup label="Title">
            <Input
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              placeholder={isCreate ? 'Required' : undefined}
            />
          </FieldGroup>

          <FieldGroup label="Headline" hint="On-image copy, at most 8 words">
            <Input value={draft.headline} onChange={(e) => setDraft({ ...draft, headline: e.target.value })} />
          </FieldGroup>

          <FieldGroup label="Caption">
            <Textarea
              className="min-h-32"
              value={draft.caption}
              onChange={(e) => setDraft({ ...draft, caption: e.target.value })}
            />
          </FieldGroup>

          <FieldGroup label="Hook" hint="Attention-grabbing opening line the caption builds on">
            <Textarea
              className="min-h-16"
              value={draft.hook}
              onChange={(e) => setDraft({ ...draft, hook: e.target.value })}
            />
          </FieldGroup>

          <div className="grid grid-cols-3 gap-3">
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
            <FieldGroup label="Priority">
              <Select
                value={draft.priority}
                onChange={(e) => setDraft({ ...draft, priority: e.target.value as Priority })}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </Select>
            </FieldGroup>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <FieldGroup label="CTA" hint="At most 5 words">
              <Input value={draft.cta} onChange={(e) => setDraft({ ...draft, cta: e.target.value })} />
            </FieldGroup>
            <FieldGroup
              label="Design instructions"
              hint="Fonts, colors, layout notes. Feeds into graphic generation"
            >
              <Textarea
                value={draft.design_instructions}
                onChange={(e) => setDraft({ ...draft, design_instructions: e.target.value })}
              />
            </FieldGroup>
          </div>

          {isCreate ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                loading={createItem.isPending}
                disabled={!draft.title.trim()}
                onClick={createPost}
              >
                Create post
              </Button>
              {createItem.isError && <p className="text-sm text-red-600">{createItem.error.message}</p>}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {dirty && (
                  <Button size="sm" loading={update.isPending} onClick={saveChanges}>
                    Save changes
                  </Button>
                )}
                {item!.status === 'suggested' && (
                  <Button size="sm" variant="secondary" onClick={() => setStatus('approved')}>
                    Approve
                  </Button>
                )}
                {item!.status !== 'skipped' ? (
                  <Button size="sm" variant="ghost" onClick={() => setStatus('skipped')}>
                    Skip this post
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setStatus('suggested')}>
                    Un-skip
                  </Button>
                )}
                {!confirmingDelete && (
                  <Button size="sm" variant="ghost" onClick={() => setConfirmingDelete(true)}>
                    Delete
                  </Button>
                )}
              </div>
              {confirmingDelete && (
                <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3">
                  <p className="flex-1 text-xs text-red-700">This can't be undone.</p>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmingDelete(false)}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    loading={deleteItem.isPending}
                    onClick={() => deleteItem.mutate(item!, { onSuccess: onClose })}
                  >
                    Delete permanently
                  </Button>
                </div>
              )}
              {update.isError && <p className="text-sm text-red-600">{update.error.message}</p>}
              {deleteItem.isError && <p className="text-sm text-red-600">{deleteItem.error.message}</p>}

              <hr className="border-zinc-100" />

              <div>
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-600">
                  Lifecycle stage
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={item!.lifecycle_stage}
                    onChange={(e) => setLifecycleStage(e.target.value as LifecycleStage)}
                    className="w-auto"
                  >
                    {LIFECYCLE_ORDER.map((stage) => (
                      <option key={stage} value={stage}>
                        {stage[0].toUpperCase() + stage.slice(1)}
                      </option>
                    ))}
                  </Select>
                  {!['reviewed', 'approved', 'published', 'archived'].includes(item!.lifecycle_stage) && (
                    <Button size="sm" variant="secondary" onClick={() => setLifecycleStage('reviewed')}>
                      Mark reviewed
                    </Button>
                  )}
                  {!['approved', 'published', 'archived'].includes(item!.lifecycle_stage) && (
                    <Button size="sm" variant="secondary" onClick={() => setLifecycleStage('approved')}>
                      Approve for publish
                    </Button>
                  )}
                </div>
              </div>

            </>
          )}
          </>
          )}
        </div>
      </aside>
    </div>
  )
}
