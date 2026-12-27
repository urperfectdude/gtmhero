import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Download, RefreshCw, Sparkles, Video } from 'lucide-react'
import { FacebookIcon, InstagramIcon, LinkedInIcon, XIcon } from '@/components/ui/social-icons'
import JSZip from 'jszip'
import { supabase } from '@/lib/supabase'
import { invokeFunction, signedUrl } from '@/lib/api'
import type { CalendarItem, ItemGeneration } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { Choice } from '@/components/ui/choice'
import { FieldGroup, Input, Textarea } from '@/components/ui/field'
import { Notice } from '@/components/ui/notice'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { StepChip } from '@/components/ui/step-chip'
import { OpenAIKeyGateBanner } from '@/components/ui/openai-key-gate-banner'
import { isNoOpenAIKeyError } from '@/lib/aiGate'
import { cn, slugify, triggerDownload } from '@/lib/utils'
import { markDownloaded, useGenerations } from './queries'
import {
  isActiveJob,
  JOBS_KEY,
  latestJobsByItem,
  useCancelJob,
  useEnqueueImageJob,
  useGenerationJobs,
  useRetryJob,
} from './jobQueries'
import { JobStatusCard } from './JobStatus'
import { CarouselPanel } from './CarouselPanel'
import { ReferenceImagesPanel } from './ReferenceImagesPanel'
import { ItemStylePicker } from '@/features/visual-styles/ItemStylePicker'

const SOCIALS = [
  { name: 'LinkedIn', icon: LinkedInIcon },
  { name: 'Instagram', icon: InstagramIcon },
  { name: 'X', icon: XIcon },
  { name: 'Facebook', icon: FacebookIcon },
]

export function GenerationPanel({ item }: { item: CalendarItem }) {
  const queryClient = useQueryClient()
  const generations = useGenerations(item.id)
  const [slide, setSlide] = useState(0)
  const [feedback, setFeedback] = useState('')
  const [wireframeDraft, setWireframeDraft] = useState<string | null>(null)
  const [graphicPromptDraft, setGraphicPromptDraft] = useState<string | null>(null)
  const [altTextDraft, setAltTextDraft] = useState<string | null>(null)

  const wireframes = useMemo(
    () => (generations.data ?? []).filter((g) => g.kind === 'wireframe' && g.is_selected),
    [generations.data],
  )
  const images = useMemo(
    () => (generations.data ?? []).filter((g) => g.kind === 'image' && g.is_selected),
    [generations.data],
  )
  const currentWireframe = wireframes.find((w) => w.slide_index === slide) ?? wireframes[0]

  // generation-job-queue: auto wireframes and graphic renders run in the worker; this panel shows
  // the item's live job and locks the layout while a graphic is queued or rendering.
  const jobs = useGenerationJobs()
  const itemJobs = useMemo(() => latestJobsByItem(jobs.data).get(item.id) ?? {}, [jobs.data, item.id])
  const wireframeJob = itemJobs.wireframe
  const imageJob = itemJobs.image
  const imageActive = !!imageJob && isActiveJob(imageJob)
  const wireframeRunning = wireframeJob?.status === 'running'
  const enqueueImage = useEnqueueImageJob(item.id)
  const cancelJob = useCancelJob()
  const retryJob = useRetryJob()

  useEffect(() => {
    setWireframeDraft(null)
    setGraphicPromptDraft(null)
    setAltTextDraft(null)
    setSlide(0)
  }, [item.id])

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ['generations', item.id] })
    queryClient.invalidateQueries({ queryKey: ['items', item.calendar_id] })
  }

  const wireframeMutation = useMutation({
    mutationFn: (body: { feedback?: string }) =>
      invokeFunction('generate-wireframe', { item_id: item.id, ...body }),
    onSuccess: () => {
      setFeedback('')
      setWireframeDraft(null)
      // Lifecycle advancement happens server-side (persist_wireframe), same as queued wireframes.
      invalidate()
      queryClient.invalidateQueries({ queryKey: ['reference-images', item.id] })
      // The function cancels a queued auto wireframe job for this item (manual jumps the queue).
      queryClient.invalidateQueries({ queryKey: JOBS_KEY })
    },
  })

  const imageMutation = useMutation({
    mutationFn: async (body: { slide_index?: number; feedback?: string }) => {
      // Persist any manual wireframe/graphic-prompt/alt-text edits before generating from it.
      if (currentWireframe) {
        const patch: Partial<Pick<ItemGeneration, 'wireframe_text' | 'graphic_prompt' | 'alt_text'>> = {}
        if (wireframeDraft != null && wireframeDraft !== currentWireframe.wireframe_text) {
          patch.wireframe_text = wireframeDraft
        }
        if (graphicPromptDraft != null && graphicPromptDraft !== (currentWireframe.graphic_prompt ?? '')) {
          patch.graphic_prompt = graphicPromptDraft
        }
        if (altTextDraft != null && altTextDraft !== (currentWireframe.alt_text ?? '')) {
          patch.alt_text = altTextDraft
        }
        if (Object.keys(patch).length > 0) {
          const { error } = await supabase.from('item_generations').update(patch).eq('id', currentWireframe.id)
          if (error) throw error
        }
      }
      // Queued, not rendered here: the worker renders it, even if this tab is closed.
      return enqueueImage.mutateAsync(body)
    },
    onSuccess: () => {
      setFeedback('')
      setWireframeDraft(null)
      setGraphicPromptDraft(null)
      setAltTextDraft(null)
      invalidate()
    },
  })

  if (item.content_type === 'video') {
    return (
      <div className="border border-dashed border-control p-6 text-center">
        <Video className="mx-auto mb-2 size-8" strokeWidth={1.5} aria-hidden="true" />
        <p className="type-h3">Video generation is coming soon</p>
        <p className="mt-1 text-sm text-body">
          Switch this post to a graphic or carousel to generate media now.
        </p>
      </div>
    )
  }

  if (item.content_type === 'carousel') {
    return <CarouselPanel item={item} />
  }

  // Never offer a paid generation while we do not know what already exists.
  if (!generations.data) {
    return generations.isError ? (
      <ErrorState
        title="We couldn't load this post's wireframe and graphics. They are not affected."
        onRetry={() => generations.refetch()}
        retrying={generations.isFetching}
      />
    ) : (
      <LoadingState label="Loading wireframe and graphics…" />
    )
  }

  const busy = wireframeMutation.isPending || imageMutation.isPending
  const error = wireframeMutation.error ?? imageMutation.error
  const copyWarnings = currentWireframe?.copy_warnings ?? []
  // While a graphic is queued or rendering it renders the selected wireframe as it is when it
  // starts, so the layout, its inputs and the style are locked until it finishes or is canceled.
  const layoutLocked = imageActive
  const lockNote =
    imageJob?.status === 'running'
      ? 'Wait for the graphic to finish rendering to edit the layout.'
      : 'Wait for the queued graphic to finish or cancel it to edit the layout.'
  const jobActionError = cancelJob.error ?? retryJob.error
  // A retry rejected for a missing key shows the shared gate banner below, not a raw error.
  const showKeyGate = isNoOpenAIKeyError(error) || isNoOpenAIKeyError(jobActionError)

  // The one next step, shown as the only primary button.
  const next =
    imageActive || (!!wireframeJob && isActiveJob(wireframeJob))
      ? 'wait'
      : imageJob
        ? 'retry-image'
        : wireframes.length === 0
          ? wireframeJob
            ? 'retry-wireframe'
            : 'wireframe'
          : images.length > 0
            ? 'download'
            : 'approve'
  const primaryIf = (step: typeof next) => (next === step ? 'primary' : 'secondary')

  function jobCard(job: NonNullable<typeof imageJob>) {
    return (
      <JobStatusCard
        job={job}
        jobs={jobs.data ?? []}
        onCancel={() => cancelJob.mutate(job.id)}
        onRetry={() => retryJob.mutate(job.id)}
        cancelPending={cancelJob.isPending && cancelJob.variables === job.id}
        retryIsPrimary={next === (job.kind === 'image' ? 'retry-image' : 'retry-wireframe')}
        retryPending={retryJob.isPending && retryJob.variables === job.id}
        error={
          jobActionError && !isNoOpenAIKeyError(jobActionError) &&
          (cancelJob.variables === job.id || retryJob.variables === job.id)
            ? jobActionError.message
            : null
        }
      />
    )
  }

  return (
    <div className="space-y-8">
      {/* ── Stage 1: ASCII wireframe ─────────────────────────────── */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="type-h3 flex items-center gap-2">
            <StepChip>1/2</StepChip>
            Layout wireframe
          </h3>
          {wireframes.length === 0 && !wireframeRunning && (
            <Button
              variant={primaryIf('wireframe')}
              loading={wireframeMutation.isPending}
              onClick={() => wireframeMutation.mutate({})}
            >
              <Sparkles className="size-4" />
              Generate wireframe
            </Button>
          )}
        </div>

        {wireframeJob && jobCard(wireframeJob)}

        <ItemStylePicker
          item={item}
          disabled={busy || layoutLocked || wireframeRunning}
          wireframeStyleId={wireframes.find((w) => w.slide_index === 0)?.visual_style}
        />

        <ReferenceImagesPanel
          item={item}
          wireframe={wireframes.find((w) => w.slide_index === 0)}
          disabled={busy || layoutLocked}
        />

        {wireframes.length > 0 && (
          <>
            {wireframes.length > 1 && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Slide">
                {wireframes.map((w) => (
                  <Choice
                    key={w.id}
                    selected={w.slide_index === (currentWireframe?.slide_index ?? 0)}
                    onClick={() => {
                      setSlide(w.slide_index)
                      setWireframeDraft(null)
                      setGraphicPromptDraft(null)
                      setAltTextDraft(null)
                    }}
                  >
                    Slide {w.slide_index + 1}
                  </Choice>
                ))}
              </div>
            )}

            {layoutLocked && <Notice tone="neutral">{lockNote}</Notice>}

            <FieldGroup
              label="Wireframe text"
              hint="Edit it directly, or regenerate it with feedback. Plain text becomes on-image copy; [BRACKETED] parts describe visuals."
            >
              {/* Not wrapped, and in a system monospace: the box drawing must stay aligned. */}
              <Textarea
                value={wireframeDraft ?? currentWireframe?.wireframe_text ?? ''}
                onChange={(e) => setWireframeDraft(e.target.value)}
                readOnly={layoutLocked}
                spellCheck={false}
                wrap="off"
                rows={Math.max(14, (currentWireframe?.wireframe_text ?? '').split('\n').length + 1)}
                className="overflow-x-auto bg-canvas p-4 font-wire text-xs leading-[1.6] sm:text-xs"
              />
            </FieldGroup>

            {copyWarnings.length > 0 && (
              <Notice
                tone="warning"
                title="On-image copy is over budget"
                action={
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || layoutLocked || wireframeRunning}
                    loading={wireframeMutation.isPending}
                    onClick={() =>
                      wireframeMutation.mutate({
                        feedback: 'Shorten the on-image copy to fit the copy budget: ' + copyWarnings.join(' '),
                      })
                    }
                  >
                    Tighten copy
                  </Button>
                }
              >
                <ul className="list-disc pl-4">
                  {copyWarnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </Notice>
            )}

            <FieldGroup label="Graphic prompt">
              <Textarea
                value={graphicPromptDraft ?? currentWireframe?.graphic_prompt ?? ''}
                onChange={(e) => setGraphicPromptDraft(e.target.value)}
                readOnly={layoutLocked}
                placeholder="Describes the final rendered graphic. Sent to the image model."
                className="min-h-16"
              />
            </FieldGroup>
            <FieldGroup label="Alt text">
              <Input
                value={altTextDraft ?? currentWireframe?.alt_text ?? ''}
                onChange={(e) => setAltTextDraft(e.target.value)}
                readOnly={layoutLocked}
                placeholder="Accessibility description of the finished image"
              />
            </FieldGroup>
            <FieldGroup label="Feedback for regeneration" optional>
              <Textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="e.g. 'bigger headline, move CTA to top'"
                className="min-h-14"
              />
            </FieldGroup>

            <div className="flex flex-wrap gap-2">
              {!imageActive && (
                <Button
                  variant={primaryIf('approve')}
                  disabled={wireframeMutation.isPending}
                  loading={imageMutation.isPending && imageMutation.variables?.slide_index === undefined}
                  onClick={() => imageMutation.mutate({})}
                >
                  <Check className="size-4" />
                  Approve and generate graphic{wireframes.length > 1 ? 's' : ''}
                </Button>
              )}
              <Button
                variant="secondary"
                disabled={layoutLocked || wireframeRunning}
                loading={wireframeMutation.isPending}
                onClick={() => wireframeMutation.mutate({ feedback: feedback || undefined })}
              >
                <RefreshCw className="size-4" />
                Regenerate wireframe
              </Button>
            </div>
          </>
        )}

        {showKeyGate ? <OpenAIKeyGateBanner /> : error && <Notice tone="danger">{error.message}</Notice>}
      </section>

      {/* ── Stage 2: generated graphics ──────────────────────────── */}
      <section className="space-y-4 border-t border-line pt-8">
        <h3 className="type-h3 flex items-center gap-2">
          <StepChip>2/2</StepChip>
          Generated graphics
        </h3>
        {imageJob && jobCard(imageJob)}
        {images.length > 0 ? (
          <ImageGallery
            item={item}
            images={images}
            busy={busy || imageActive}
            downloadVariant={primaryIf('download')}
            onRegenerate={(slideIndex) =>
              imageMutation.mutate({ slide_index: slideIndex, feedback: feedback || undefined })
            }
          />
        ) : (
          !imageJob && <p className="text-sm text-body">Approve the wireframe to render the graphic.</p>
        )}
      </section>

      {generations.isError && (
        <Notice
          tone="warning"
          action={
            <Button size="sm" variant="secondary" onClick={() => generations.refetch()} loading={generations.isFetching}>
              Retry
            </Button>
          }
        >
          We couldn't refresh this post. You may be seeing an older version.
        </Notice>
      )}

      {/* ── Publishing (v2) ──────────────────────────────────────── */}
      <section className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <span className="mr-1 text-sm text-body">Publish to</span>
        {SOCIALS.map(({ name, icon: Icon }, i) => (
          // aria-disabled, not disabled, so the tooltip also works from the keyboard.
          <Tooltip key={name} label={`${name} publishing: coming soon`} align={i > 1 ? 'end' : 'center'}>
            <button
              type="button"
              aria-disabled="true"
              aria-label={`${name} publishing: coming soon`}
              className="flex size-9 cursor-not-allowed items-center justify-center rounded-full border border-line bg-canvas text-muted pointer-coarse:size-11"
            >
              <Icon className="size-4" />
            </button>
          </Tooltip>
        ))}
      </section>
    </div>
  )
}

function ImageGallery({
  item,
  images,
  busy,
  downloadVariant,
  onRegenerate,
}: {
  item: CalendarItem
  images: ItemGeneration[]
  busy: boolean
  downloadVariant: 'primary' | 'secondary'
  onRegenerate: (slideIndex: number) => void
}) {
  const queryClient = useQueryClient()
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(new Set())
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setFailedIds(new Set())
    for (const img of images) {
      if (!img.storage_path) continue
      signedUrl(img.storage_path).then(
        (url) => !cancelled && setUrls((prev) => ({ ...prev, [img.id]: url })),
        () => !cancelled && markFailed(img.id),
      )
    }
    return () => {
      cancelled = true
    }
  }, [images, attempt])

  function markFailed(id: string) {
    setFailedIds((prev) => new Set(prev).add(id))
  }

  async function downloadOne(img: ItemGeneration) {
    const url = urls[img.id]
    if (!url) return
    const blob = await (await fetch(url)).blob()
    triggerDownload(blob, `${slugify(item.title)}-slide-${img.slide_index + 1}.png`)
    await markDownloaded(item)
    queryClient.invalidateQueries({ queryKey: ['items', item.calendar_id] })
  }

  async function downloadAll() {
    const zip = new JSZip()
    await Promise.all(
      images.map(async (img) => {
        const url = urls[img.id]
        if (!url) return
        const blob = await (await fetch(url)).blob()
        zip.file(`slide-${img.slide_index + 1}.png`, blob)
      }),
    )
    const blob = await zip.generateAsync({ type: 'blob' })
    triggerDownload(blob, `${slugify(item.title)}.zip`)
    await markDownloaded(item)
    queryClient.invalidateQueries({ queryKey: ['items', item.calendar_id] })
  }

  if (images.length === 0) return null

  return (
    <div className="space-y-4">
      <div className={cn('grid gap-3', images.length > 1 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-1')}>
        {images.map((img) => (
          <figure key={img.id} className="border border-line">
            {failedIds.has(img.id) ? (
              <ErrorState
                title="We couldn't load this image."
                onRetry={() => setAttempt((n) => n + 1)}
                className="aspect-square justify-center px-2"
              />
            ) : urls[img.id] ? (
              <img
                src={urls[img.id]}
                alt={img.alt_text ?? `Slide ${img.slide_index + 1}`}
                onError={() => markFailed(img.id)}
                className="aspect-square w-full object-cover"
              />
            ) : (
              <LoadingState className="aspect-square bg-canvas" />
            )}
            <figcaption className="flex items-center justify-between gap-2 border-t border-line px-2 py-1">
              <span className="type-label">Slide {img.slide_index + 1}</span>
              <span className="flex">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => onRegenerate(img.slide_index)}
                  disabled={busy}
                  aria-label={`Regenerate slide ${img.slide_index + 1}`}
                  title="Regenerate this slide (uses the feedback box above)"
                >
                  <RefreshCw className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => downloadOne(img)}
                  disabled={!urls[img.id]}
                  aria-label={`Download slide ${img.slide_index + 1} as PNG`}
                  title="Download PNG"
                >
                  <Download className="size-4" />
                </Button>
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
      <Button
        variant={downloadVariant}
        disabled={!images.some((img) => urls[img.id])}
        onClick={images.length > 1 ? downloadAll : () => downloadOne(images[0])}
      >
        <Download className="size-4" />
        {images.length > 1 ? `Download all ${images.length} slides (.zip)` : 'Download PNG'}
      </Button>
    </div>
  )
}
