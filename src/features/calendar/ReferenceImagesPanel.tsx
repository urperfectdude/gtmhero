import { useEffect, useRef, useState } from 'react'
import { ImagePlus, RefreshCw, Trash2, Upload, X } from 'lucide-react'
import { signedUrl } from '@/lib/api'
import type { AssetRequest, CalendarItem, ItemGeneration, ItemReferenceImage } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { buttonClass } from '@/components/ui/button-styles'
import { Input } from '@/components/ui/field'
import { Notice } from '@/components/ui/notice'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { Tooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import {
  MAX_ITEM_REFERENCES,
  MAX_USER_ADDED_REFERENCES,
  useReferenceImages,
  useRemoveReferenceImage,
  useReplaceReferenceImage,
  useSetAssetRequestDismissed,
  useUploadReferenceImage,
} from './queries'
import { ACCEPTED_REFERENCE_MIME_TYPES } from './referenceImageValidation'

const ACCEPT = ACCEPTED_REFERENCE_MIME_TYPES.join(',')
const CAP_TOOLTIP = `Limit of ${MAX_ITEM_REFERENCES} reference images per post. Remove one to add another.`

const iconButton =
  'flex size-7 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:size-11'

/** Hidden file input + trigger. Resets its value so picking the same file twice still fires. */
function FilePicker({
  onFile,
  disabled,
  children,
  className,
  ariaLabel,
}: {
  onFile: (file: File) => void
  disabled?: boolean
  children: React.ReactNode
  className?: string
  ariaLabel: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) onFile(file)
        }}
      />
      <button
        type="button"
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => ref.current?.click()}
        className={cn(iconButton, className)}
      >
        {children}
      </button>
    </>
  )
}

export function ReferenceImagesPanel({
  item,
  wireframe,
  disabled,
}: {
  item: CalendarItem
  wireframe: ItemGeneration | undefined
  disabled: boolean
}) {
  const refs = useReferenceImages(item.id)
  const upload = useUploadReferenceImage(item)
  const replace = useReplaceReferenceImage(item)
  const remove = useRemoveReferenceImage(item)
  const setDismissed = useSetAssetRequestDismissed(item)
  const [showDismissed, setShowDismissed] = useState(false)
  const [adding, setAdding] = useState(false)
  const [addLabel, setAddLabel] = useState('')
  const [urls, setUrls] = useState<Record<string, string>>({})

  const uploads = refs.data ?? []
  const requests: AssetRequest[] = wireframe?.asset_requests ?? []
  const dismissedIds = new Set(wireframe?.dismissed_asset_request_ids ?? [])
  const satisfiedIds = new Set(uploads.map((u) => u.request_id).filter(Boolean))
  const open = requests.filter((r) => !satisfiedIds.has(r.id) && !dismissedIds.has(r.id))
  const dismissed = requests.filter((r) => !satisfiedIds.has(r.id) && dismissedIds.has(r.id))
  const atCap = uploads.length >= MAX_ITEM_REFERENCES
  const userAddedCount = uploads.filter((u) => u.source === 'user_added').length
  const canAdd = !atCap && userAddedCount < MAX_USER_ADDED_REFERENCES // allowed before a wireframe exists too
  const busy = disabled || upload.isPending || replace.isPending || remove.isPending || setDismissed.isPending

  useEffect(() => {
    let cancelled = false
    Promise.all(
      (refs.data ?? []).map(async (u) => {
        try {
          return [u.id, await signedUrl(u.storage_path, 3600, 'post-references')] as const
        } catch {
          return [u.id, ''] as const
        }
      }),
    ).then((entries) => {
      if (!cancelled) setUrls(Object.fromEntries(entries))
    })
    return () => {
      cancelled = true
    }
  }, [refs.data])

  function resetMutations() {
    upload.reset()
    replace.reset()
    remove.reset()
    setDismissed.reset()
  }

  function uploadForRequest(r: AssetRequest, file: File) {
    resetMutations()
    upload.mutate({
      file,
      source: 'requested',
      requestId: r.id,
      generationId: wireframe?.id ?? null,
      label: r.label,
      detail: r.detail,
      zone: r.zone,
    })
  }

  function uploadUserAdded(file: File) {
    resetMutations()
    upload.mutate(
      { file, source: 'user_added', label: addLabel.trim() || 'Reference image' },
      {
        onSuccess: () => {
          setAdding(false)
          setAddLabel('')
        },
      },
    )
  }

  const error = upload.error ?? replace.error ?? remove.error ?? setDismissed.error

  return (
    <div className="rounded-md border border-line p-3">
      <h4 className="mb-2 text-sm font-medium">
        Reference images <span className="font-normal text-muted">Optional</span>
      </h4>

      {!refs.data ? (
        // Uploads stay unavailable: we cannot tell which requests are already filled.
        refs.isError ? (
          <ErrorState
            title="We couldn't load your reference images."
            onRetry={() => refs.refetch()}
            retrying={refs.isFetching}
          />
        ) : (
          <LoadingState />
        )
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {uploads.map((u) => (
            <SatisfiedChip
              key={u.id}
              upload={u}
              url={urls[u.id]}
              busy={busy}
              onReplace={(file) => {
                resetMutations()
                replace.mutate({ ref: u, file })
              }}
              onRemove={() => {
                resetMutations()
                remove.mutate(u)
              }}
            />
          ))}

          {open.map((r) => (
            <span
              key={r.id}
              className="inline-flex items-center gap-1 rounded-full max-w-full border border-warn/40 bg-warn-bg py-1 pr-1 pl-3 text-xs text-warn"
            >
              <Tooltip label={r.detail ? `${r.label}: ${r.detail}` : r.label}>
                <span className="flex flex-col leading-tight">
                  <span className="font-medium">Needs: {r.label}</span>
                  {r.detail && <span className="text-xs">{r.detail}</span>}
                </span>
              </Tooltip>
              {atCap ? (
                <Tooltip label={CAP_TOOLTIP}>
                  <button type="button" disabled aria-label="Upload image" className={iconButton}>
                    <Upload className="size-3.5" />
                  </button>
                </Tooltip>
              ) : (
                <FilePicker
                  ariaLabel="Upload image"
                  disabled={busy}
                  onFile={(file) => uploadForRequest(r, file)}
                  className="hover:bg-white"
                >
                  <Upload className="size-3.5" />
                </FilePicker>
              )}
              <button
                type="button"
                aria-label="Dismiss request"
                disabled={busy}
                onClick={() => {
                  resetMutations()
                  setDismissed.mutate({ generation: wireframe!, requestId: r.id, dismissed: true })
                }}
                className={cn(iconButton, 'hover:bg-white')}
              >
                <X className="size-3.5" />
              </button>
            </span>
          ))}

          {canAdd &&
            (adding ? (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-dashed border-control py-0.5 pr-1 pl-2">
                <Input
                  autoFocus
                  aria-label="What is in this image?"
                  value={addLabel}
                  maxLength={60}
                  onChange={(e) => setAddLabel(e.target.value)}
                  placeholder="What is it? e.g. Product photo"
                  className="h-8 w-52 min-w-0 border-0 px-1"
                />
                <FilePickerButton disabled={busy} onFile={uploadUserAdded} />
                <button
                  type="button"
                  aria-label="Cancel"
                  onClick={() => {
                    setAdding(false)
                    setAddLabel('')
                  }}
                  className={cn(iconButton, 'text-muted hover:bg-sunk')}
                >
                  <X className="size-3.5" />
                </button>
              </span>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => setAdding(true)}
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-control px-3 py-1 text-xs font-medium text-ink hover:bg-sunk disabled:opacity-50 pointer-coarse:min-h-11"
              >
                <ImagePlus className="size-3.5" />
                Add image
              </button>
            ))}
        </div>
      )}

      {upload.isPending && <p role="status" className="mt-2 text-xs text-body">Uploading…</p>}
      {error && (
        <Notice tone="danger" className="mt-2">
          {error.message}
        </Notice>
      )}

      {refs.data && dismissed.length > 0 && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setShowDismissed((v) => !v)}
            className={buttonClass({ variant: 'link', size: 'sm' })}
          >
            {showDismissed ? 'Hide dismissed' : `Show dismissed (${dismissed.length})`}
          </button>
          {showDismissed && (
            <div className="mt-1.5 flex flex-wrap gap-2">
              {dismissed.map((r) => (
                <span
                  key={r.id}
                  className="inline-flex items-center gap-2 rounded-full border border-line bg-canvas px-3 py-1 text-xs text-muted"
                >
                  {r.label}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      resetMutations()
                      setDismissed.mutate({ generation: wireframe!, requestId: r.id, dismissed: false })
                    }}
                    className={buttonClass({ variant: 'link', size: 'sm' })}
                  >
                    Restore
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <p className="mt-2 text-xs text-muted">
        Uploaded images are sent to OpenAI with your key when the graphic is generated. Adding or
        removing one doesn't regenerate automatically.
      </p>
    </div>
  )
}

function FilePickerButton({ onFile, disabled }: { onFile: (file: File) => void; disabled: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) onFile(file)
        }}
      />
      <Button size="sm" variant="secondary" disabled={disabled} onClick={() => ref.current?.click()}>
        Choose file
      </Button>
    </>
  )
}

function SatisfiedChip({
  upload,
  url,
  busy,
  onReplace,
  onRemove,
}: {
  upload: ItemReferenceImage
  url: string | undefined
  busy: boolean
  onReplace: (file: File) => void
  onRemove: () => void
}) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full max-w-full border border-ok/30 bg-ok-bg py-0.5 pr-1 pl-0.5 text-xs text-ok">
      {url ? (
        <img src={url} alt={upload.label} className="size-8 rounded-full object-cover" />
      ) : (
        <span className="size-8 rounded-full bg-white" />
      )}
      <Tooltip label={upload.detail ? `${upload.label}: ${upload.detail}` : upload.label}>
        <span className="font-medium">
          {upload.label}
          {upload.source === 'user_added' && <span className="ml-1 font-normal">Added</span>}
        </span>
      </Tooltip>
      <FilePicker ariaLabel="Replace image" disabled={busy} onFile={onReplace} className="hover:bg-white">
        <RefreshCw className="size-3.5" />
      </FilePicker>
      <button
        type="button"
        aria-label="Remove image"
        disabled={busy}
        onClick={onRemove}
        className={cn(iconButton, 'hover:bg-white')}
      >
        <Trash2 className="size-3.5" />
      </button>
    </span>
  )
}
