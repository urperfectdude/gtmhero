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
import { Input, Textarea } from '@/components/ui/field'
import { OpenAIKeyGateBanner } from '@/components/ui/openai-key-gate-banner'
import { isNoOpenAIKeyError } from '@/lib/aiGate'
import { cn, slugify, triggerDownload } from '@/lib/utils'
import { bumpLifecycleStage, markDownloaded, useGenerations, WIREFRAME_ADVANCE_FROM } from './queries'
import { CarouselPanel } from './CarouselPanel'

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
    onSuccess: async () => {
      setFeedback('')
      setWireframeDraft(null)
      await bumpLifecycleStage(item.id, 'generated', WIREFRAME_ADVANCE_FROM)
      invalidate()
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
          await supabase.from('item_generations').update(patch).eq('id', currentWireframe.id)
        }
      }
      return invokeFunction('generate-image', { item_id: item.id, ...body })
    },
    onSuccess: () => {
      setFeedback('')
      invalidate()
    },
  })

  if (item.content_type === 'video') {
    return (
      <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50 p-6 text-center">
        <Video className="mx-auto mb-2 size-8 text-zinc-300" />
        <p className="text-sm font-semibold text-zinc-500">Video generation is coming soon</p>
        <p className="mt-1 text-xs text-zinc-400">
          Switch this post to a graphic or carousel to generate media now.
        </p>
      </div>
    )
  }

  if (item.content_type === 'carousel') {
    return <CarouselPanel item={item} />
  }

  const busy = wireframeMutation.isPending || imageMutation.isPending
  const error = wireframeMutation.error ?? imageMutation.error

  return (
    <div className="space-y-5">
      {/* ── Stage 1: ASCII wireframe ─────────────────────────────── */}
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-700">
            1 · Layout wireframe{' '}
            <span className="font-normal text-zinc-400">— approve before image generation</span>
          </h3>
          {wireframes.length === 0 && (
            <Button size="sm" loading={wireframeMutation.isPending} onClick={() => wireframeMutation.mutate({})}>
              <Sparkles className="size-4" />
              Generate wireframe
            </Button>
          )}
        </div>

        {wireframes.length > 0 && (
          <>
            {wireframes.length > 1 && (
              <div className="mb-2 flex gap-1">
                {wireframes.map((w) => (
                  <button
                    key={w.id}
                    onClick={() => {
                      setSlide(w.slide_index)
                      setWireframeDraft(null)
                      setGraphicPromptDraft(null)
                      setAltTextDraft(null)
                    }}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-xs font-medium',
                      w.slide_index === (currentWireframe?.slide_index ?? 0)
                        ? 'bg-brand-600 text-white'
                        : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200',
                    )}
                  >
                    Slide {w.slide_index + 1}
                  </button>
                ))}
              </div>
            )}

            <textarea
              value={wireframeDraft ?? currentWireframe?.wireframe_text ?? ''}
              onChange={(e) => setWireframeDraft(e.target.value)}
              spellCheck={false}
              rows={Math.max(14, (currentWireframe?.wireframe_text ?? '').split('\n').length + 1)}
              className="w-full rounded-xl border border-zinc-300 bg-zinc-900 p-4 font-mono text-xs leading-relaxed text-emerald-300 focus:border-brand-500 focus:outline-2 focus:outline-brand-200"
            />
            <p className="mt-1 text-[11px] text-zinc-400">
              Edit the wireframe text directly, or regenerate it with feedback. Plain text becomes
              on-image copy; [BRACKETED] parts describe visuals.
            </p>

            <div className="mt-3 space-y-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-600">Graphic prompt</label>
                <Textarea
                  value={graphicPromptDraft ?? currentWireframe?.graphic_prompt ?? ''}
                  onChange={(e) => setGraphicPromptDraft(e.target.value)}
                  placeholder="Describes the final rendered graphic — sent to the image model."
                  className="min-h-16 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-600">Alt text</label>
                <Input
                  value={altTextDraft ?? currentWireframe?.alt_text ?? ''}
                  onChange={(e) => setAltTextDraft(e.target.value)}
                  placeholder="Accessibility description of the finished image"
                  className="text-xs"
                />
              </div>
            </div>

            <div className="mt-3 space-y-2">
              <Textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="Optional feedback for regeneration, e.g. 'bigger headline, move CTA to top'"
                className="min-h-14 text-xs"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={wireframeMutation.isPending}
                  onClick={() => wireframeMutation.mutate({ feedback: feedback || undefined })}
                >
                  <RefreshCw className="size-3.5" />
                  Regenerate wireframe
                </Button>
                <Button
                  size="sm"
                  loading={imageMutation.isPending && imageMutation.variables?.slide_index === undefined}
                  onClick={() => imageMutation.mutate({})}
                >
                  <Check className="size-3.5" />
                  Approve → Generate graphic{wireframes.length > 1 ? 's' : ''}
                </Button>
              </div>
            </div>
          </>
        )}
      </section>

      {/* ── Stage 2: generated graphics ──────────────────────────── */}
      {(images.length > 0 || imageMutation.isPending) && (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-zinc-700">2 · Generated graphics</h3>
          {imageMutation.isPending && (
            <p className="mb-2 animate-pulse text-xs text-purple-600">
              Generating {wireframes.length > 1 ? `${wireframes.length} slides` : 'graphic'}… this can
              take up to a minute.
            </p>
          )}
          <ImageGallery
            item={item}
            images={images}
            busy={busy}
            onRegenerate={(slideIndex) =>
              imageMutation.mutate({ slide_index: slideIndex, feedback: feedback || undefined })
            }
          />
        </section>
      )}

      {error &&
        (isNoOpenAIKeyError(error) ? (
          <OpenAIKeyGateBanner />
        ) : (
          <p className="text-sm text-red-600">{error.message}</p>
        ))}

      {/* ── Publishing (v2) ──────────────────────────────────────── */}
      <section className="border-t border-zinc-100 pt-4">
        <div className="flex items-center gap-3">
          <span className="text-xs font-medium text-zinc-400">Publish to</span>
          {SOCIALS.map(({ name, icon: Icon }) => (
            <Tooltip key={name} label={`${name} publishing — coming soon`}>
              <button
                disabled
                aria-disabled="true"
                className="flex size-8 cursor-not-allowed items-center justify-center rounded-full border border-zinc-200 bg-zinc-50 text-zinc-300"
              >
                <Icon className="size-4" />
              </button>
            </Tooltip>
          ))}
        </div>
      </section>
    </div>
  )
}

function ImageGallery({
  item,
  images,
  busy,
  onRegenerate,
}: {
  item: CalendarItem
  images: ItemGeneration[]
  busy: boolean
  onRegenerate: (slideIndex: number) => void
}) {
  const queryClient = useQueryClient()
  const [urls, setUrls] = useState<Record<string, string>>({})

  useEffect(() => {
    let cancelled = false
    Promise.all(
      images
        .filter((img) => img.storage_path)
        .map(async (img) => [img.id, await signedUrl(img.storage_path!)] as const),
    ).then((entries) => {
      if (!cancelled) setUrls(Object.fromEntries(entries))
    })
    return () => {
      cancelled = true
    }
  }, [images])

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
    <div className="space-y-3">
      <div className={cn('grid gap-3', images.length > 1 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-1')}>
        {images.map((img) => (
          <figure key={img.id} className="group relative overflow-hidden rounded-xl border border-zinc-200">
            {urls[img.id] ? (
              <img
                src={urls[img.id]}
                alt={img.alt_text ?? `Slide ${img.slide_index + 1}`}
                className="aspect-square w-full object-cover"
              />
            ) : (
              <div className="flex aspect-square w-full animate-pulse items-center justify-center bg-zinc-100 text-xs text-zinc-400">
                Loading…
              </div>
            )}
            <figcaption className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-zinc-950/70 px-2 py-1.5 opacity-0 transition-opacity group-hover:opacity-100">
              <span className="text-[11px] text-white">Slide {img.slide_index + 1}</span>
              <span className="flex gap-1">
                <button
                  onClick={() => onRegenerate(img.slide_index)}
                  disabled={busy}
                  title="Regenerate this slide (uses the feedback box above)"
                  className="rounded p-1 text-white hover:bg-white/20 disabled:opacity-50"
                >
                  <RefreshCw className="size-3.5" />
                </button>
                <button
                  onClick={() => downloadOne(img)}
                  title="Download PNG"
                  className="rounded p-1 text-white hover:bg-white/20"
                >
                  <Download className="size-3.5" />
                </button>
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
      <Button size="sm" variant="secondary" onClick={images.length > 1 ? downloadAll : () => downloadOne(images[0])}>
        <Download className="size-4" />
        {images.length > 1 ? `Download all ${images.length} slides (.zip)` : 'Download PNG'}
      </Button>
    </div>
  )
}

