import { useEffect, useId, useState } from 'react'
import { format } from 'date-fns'
import { ChevronDown, Trash2 } from 'lucide-react'
import type { CalendarItem, ContentType, LifecycleStage, Priority } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { LifecycleBadge, StatusBadge } from '@/components/ui/badge'
import { LIFECYCLE_STYLES } from '@/components/ui/badge-styles'
import { CloseButton, ModalSurface } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/notice'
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
  const titleId = useId()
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
    <ModalSurface
      open
      onClose={onClose}
      labelledBy={titleId}
      className="animate-slide inset-y-0 right-0 left-auto h-dvh max-h-none w-full max-w-full sm:max-w-2xl sm:border-l sm:border-line"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-line p-4 sm:p-6">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {item ? (
                <>
                  <StatusBadge status={item.status} />
                  <LifecycleBadge stage={item.lifecycle_stage} />
                  {item.theme && <span className="text-xs text-muted">{item.theme}</span>}
                </>
              ) : (
                <span className="type-label text-muted">New post</span>
              )}
            </div>
            <h2 id={titleId} className="type-h3 break-words">
              {item ? item.title : 'Add a post'}
            </h2>
            {item && (
              <p className="mt-1 text-sm text-body">
                {format(new Date(item.scheduled_at), 'EEE d MMMM')} at {format(new Date(item.scheduled_at), 'HH:mm')}
              </p>
            )}
          </div>
          <CloseButton onClick={onClose} />
        </header>

        <div className="flex-1 space-y-6 overflow-x-hidden overflow-y-auto p-4 sm:p-6">
          {/* Design first: style, wireframe, reference images and graphics are the main job here. */}
          {!isCreate && item && (
            <>
              <GenerationPanel item={item} />
              <button
                type="button"
                onClick={() => setDetailsOpen((open) => !open)}
                aria-expanded={detailsOpen}
                className="flex w-full items-center justify-between rounded-lg border border-control px-3 py-2.5 text-left text-sm font-medium hover:bg-sunk"
              >
                <span>
                  Post details{' '}
                  <span className="font-normal text-muted">(date, copy, caption, status)</span>
                </span>
                <ChevronDown className={`size-4 shrink-0 transition-transform ${detailsOpen ? 'rotate-180' : ''}`} />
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

          <FieldGroup label="Title" required={isCreate}>
            <Input
              value={draft.title}
              data-autofocus={isCreate || undefined}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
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

          <div className="grid gap-4 sm:grid-cols-3">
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

          <div className="grid gap-4 sm:grid-cols-2">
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

          {!isCreate && (
            <>
              <div className="flex flex-wrap items-center gap-2">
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
                  <Button size="sm" variant="ghost" className="text-danger" onClick={() => setConfirmingDelete(true)}>
                    <Trash2 className="size-3.5" />
                    Delete
                  </Button>
                )}
              </div>
              {confirmingDelete && (
                <div className="flex flex-wrap items-center gap-2 rounded-md bg-danger-bg p-3 ring-1 ring-danger/20 ring-inset">
                  <p className="flex-1 text-sm text-danger">This can't be undone.</p>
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
              {update.isError && !dirty && <Notice tone="danger">{update.error.message}</Notice>}
              {deleteItem.isError && <Notice tone="danger">{deleteItem.error.message}</Notice>}

              <hr className="border-line" />

              <FieldGroup label="Lifecycle stage">
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={item!.lifecycle_stage}
                    onChange={(e) => setLifecycleStage(e.target.value as LifecycleStage)}
                    className="w-auto"
                  >
                    {LIFECYCLE_ORDER.map((stage) => (
                      <option key={stage} value={stage}>
                        {LIFECYCLE_STYLES[stage].label}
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
              </FieldGroup>
            </>
          )}
          </>
          )}
        </div>

        {(isCreate || dirty) && (
          <footer className="space-y-3 border-t border-line bg-white p-4 sm:px-6">
            {isCreate
              ? createItem.isError && <Notice tone="danger">{createItem.error.message}</Notice>
              : update.isError && <Notice tone="danger">{update.error.message}</Notice>}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm text-body">{isCreate ? 'Creates the post with its date, time and title. Fill in the rest next.' : 'You have unsaved changes.'}</span>
              {isCreate ? (
                <Button loading={createItem.isPending} disabled={!draft.title.trim()} onClick={createPost}>
                  Create post
                </Button>
              ) : (
                <Button loading={update.isPending} onClick={saveChanges}>
                  Save changes
                </Button>
              )}
            </div>
          </footer>
        )}
      </div>
    </ModalSurface>
  )
}
