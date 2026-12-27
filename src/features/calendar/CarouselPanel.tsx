import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Copy, Download, RefreshCw, Sparkles } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { invokeFunction } from '@/lib/api'
import type { CalendarItem } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { FieldGroup, Input, Textarea } from '@/components/ui/field'
import { Notice } from '@/components/ui/notice'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { OpenAIKeyGateBanner } from '@/components/ui/openai-key-gate-banner'
import { isNoOpenAIKeyError } from '@/lib/aiGate'
import { slugify, triggerDownload } from '@/lib/utils'
import { markDownloaded, useGenerations } from './queries'

interface SlideDraft {
  headline: string
  body: string
}

/** Text-only carousel generate/edit/download panel — structurally parallel to
 * GenerationPanel's wireframe stage, but with no approval gate and no image
 * stage: one call produces the full slide set, each slide is independently
 * editable/regenerable, and the whole set downloads as a single .txt (or is
 * copied to the clipboard) rather than rendering any graphics. */
export function CarouselPanel({ item }: { item: CalendarItem }) {
  const queryClient = useQueryClient()
  const generations = useGenerations(item.id)
  const [feedback, setFeedback] = useState('')
  const [drafts, setDrafts] = useState<Record<string, SlideDraft>>({})
  const [copied, setCopied] = useState(false)

  const slides = useMemo(
    () =>
      (generations.data ?? [])
        .filter((g) => g.kind === 'carousel_slide' && g.is_selected)
        .sort((a, b) => a.slide_index - b.slide_index),
    [generations.data],
  )

  useEffect(() => {
    setFeedback('')
    setDrafts({})
  }, [item.id])

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ['generations', item.id] })
    queryClient.invalidateQueries({ queryKey: ['items', item.calendar_id] })
  }

  const carouselMutation = useMutation({
    mutationFn: (body: { feedback?: string; slide_index?: number }) =>
      invokeFunction('generate-carousel', { item_id: item.id, ...body }),
    onSuccess: () => {
      setFeedback('')
      setDrafts({})
      invalidate()
    },
  })

  /** Persists any in-progress inline edits before a generate/download action —
   * same "saved on next generate/download action" pattern as GenerationPanel's
   * wireframeDraft. Does not write item_edits: slide edits live entirely on
   * item_generations, matching the wireframe-edit precedent. */
  async function flushDrafts() {
    const dirty = Object.entries(drafts).filter(([id, draft]) => {
      const slide = slides.find((s) => s.id === id)
      if (!slide) return false
      return draft.headline !== (slide.slide_headline ?? '') || draft.body !== (slide.slide_body ?? '')
    })
    if (dirty.length === 0) return
    await Promise.all(
      dirty.map(([id, draft]) =>
        supabase
          .from('item_generations')
          .update({ slide_headline: draft.headline, slide_body: draft.body })
          .eq('id', id),
      ),
    )
  }

  function combinedText(): string {
    const lines = [item.title, '']
    slides.forEach((slide, i) => {
      const draft = drafts[slide.id]
      const headline = draft?.headline ?? slide.slide_headline ?? ''
      const body = draft?.body ?? slide.slide_body ?? ''
      lines.push(`--- Slide ${i + 1} ---`, `Headline: ${headline}`, `Body: ${body}`, '')
    })
    return lines.join('\n').trimEnd() + '\n'
  }

  async function handleDownload() {
    await flushDrafts()
    triggerDownload(new Blob([combinedText()], { type: 'text/plain' }), `${slugify(item.title)}-carousel.txt`)
    await markDownloaded(item)
    invalidate()
  }

  async function handleCopy() {
    await flushDrafts()
    await navigator.clipboard.writeText(combinedText())
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  async function regenerateAll() {
    await flushDrafts()
    carouselMutation.mutate({ feedback: feedback || undefined })
  }

  async function regenerateSlide(slideIndex: number) {
    await flushDrafts()
    carouselMutation.mutate({ slide_index: slideIndex, feedback: feedback || undefined })
  }

  const error = carouselMutation.error

  // Never offer a paid generation while we do not know what already exists.
  if (!generations.data) {
    return generations.isError ? (
      <ErrorState
        title="We couldn't load this carousel. Your slides are not affected."
        onRetry={() => generations.refetch()}
        retrying={generations.isFetching}
      />
    ) : (
      <LoadingState label="Loading carousel…" />
    )
  }

  return (
    <div className="space-y-5">
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="type-h3">
            Carousel slides{' '}
            <span className="font-sans text-sm font-normal tracking-normal text-muted">(text only, no image render)</span>
          </h3>
          {slides.length === 0 && (
            <Button size="sm" loading={carouselMutation.isPending} onClick={() => carouselMutation.mutate({})}>
              <Sparkles className="size-4" />
              Generate carousel
            </Button>
          )}
        </div>

        {slides.length > 0 && (
          <div className="space-y-4">
            {slides.map((slide, i) => {
              const draft = drafts[slide.id]
              const headline = draft?.headline ?? slide.slide_headline ?? ''
              const body = draft?.body ?? slide.slide_body ?? ''
              return (
                <div key={slide.id} className="rounded-md border border-line p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="type-label">Slide {i + 1}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => regenerateSlide(slide.slide_index)}
                      disabled={carouselMutation.isPending}
                      title="Regenerate this slide (uses the feedback box below)"
                    >
                      <RefreshCw className="size-3.5" />
                      Regenerate this slide
                    </Button>
                  </div>
                  <div className="space-y-2">
                    <Input
                      value={headline}
                      onChange={(e) =>
                        setDrafts((d) => ({ ...d, [slide.id]: { headline: e.target.value, body } }))
                      }
                      aria-label={`Slide ${i + 1} headline`}
                      placeholder="Headline"
                      className="font-medium"
                    />
                    <Textarea
                      value={body}
                      onChange={(e) =>
                        setDrafts((d) => ({ ...d, [slide.id]: { headline, body: e.target.value } }))
                      }
                      aria-label={`Slide ${i + 1} body`}
                      placeholder="Body"
                      className="min-h-16"
                    />
                  </div>
                </div>
              )
            })}

            <div className="space-y-2">
              <FieldGroup label="Feedback for regeneration" optional>
                <Textarea
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  placeholder="e.g. 'make the hook punchier'"
                  className="min-h-14"
                />
              </FieldGroup>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" loading={carouselMutation.isPending} onClick={regenerateAll}>
                  <RefreshCw className="size-3.5" />
                  Regenerate all
                </Button>
                <Button size="sm" variant="secondary" onClick={handleCopy}>
                  <Copy className="size-3.5" />
                  {copied ? 'Copied!' : 'Copy to clipboard'}
                </Button>
                <Button size="sm" onClick={handleDownload}>
                  <Download className="size-3.5" />
                  Download (.txt)
                </Button>
              </div>
            </div>
          </div>
        )}
      </section>

      {error &&
        (isNoOpenAIKeyError(error) ? (
          <OpenAIKeyGateBanner />
        ) : (
          <Notice tone="danger">{error.message}</Notice>
        ))}
    </div>
  )
}
