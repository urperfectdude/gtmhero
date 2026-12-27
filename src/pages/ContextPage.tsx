import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Globe, History, Sparkles, Upload } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { invokeFunction } from '@/lib/api'
import { useCurrentContextVersionId, useExtractWebsite } from '@/features/onboarding/queries'
import { CONTEXT_FIELD_GROUPS } from '@/features/onboarding/contextFields'
import { normalizeUrl } from '@/lib/utils'
import { EMPTY_CONTEXT, type ContextContent, type ContextVersion } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { FieldGroup, Input, Textarea } from '@/components/ui/field'
import { Notice, type NoticeTone } from '@/components/ui/notice'
import { PageHeader } from '@/components/ui/page-header'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { OpenAIKeyGateBanner } from '@/components/ui/openai-key-gate-banner'
import { isNoOpenAIKeyError } from '@/lib/aiGate'
import { useOpenAIKeyStatus } from '@/features/settings/queries'
import { CsvUploader } from '@/features/csv-import/CsvUploader'
import { CsvSuggestionReview } from '@/features/csv-import/CsvSuggestionReview'
import { CsvUploadsList } from '@/features/csv-import/CsvUploadsList'
import { useMarkCsvUploadApplied, type CsvDraft, type CsvUpload } from '@/features/csv-import/queries'
import { BrandAssetsPanel } from '@/features/brand-assets/BrandAssetsPanel'
import { ColorSwatches } from '@/features/brand-assets/ColorSwatches'
import { useBrandLogos } from '@/features/brand-assets/queries'
import { BrandStylesField } from '@/features/visual-styles/BrandStylesField'

async function fetchVersions(): Promise<ContextVersion[]> {
  const { data, error } = await supabase
    .from('context_versions')
    .select('*')
    .order('version_no', { ascending: false })
  if (error) throw error
  return data as ContextVersion[]
}

export function ContextPage() {
  const queryClient = useQueryClient()
  const [form, setForm] = useState<ContextContent>(EMPTY_CONTEXT)
  const [note, setNote] = useState('')
  const [feedback, setFeedback] = useState<{ tone: NoticeTone; text: string } | null>(null)

  const versions = useQuery({ queryKey: ['context-versions'], queryFn: fetchVersions })
  const currentId = useCurrentContextVersionId()
  const brandLogos = useBrandLogos()

  const currentVersion = versions.data?.find((v) => v.id === currentId.data) ?? versions.data?.[0]

  useEffect(() => {
    if (currentVersion) setForm({ ...EMPTY_CONTEXT, ...currentVersion.content })
  }, [currentVersion?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // CSV import: upload dialog (fresh upload) -> review dialog (per-field
  // accept/ignore) -> merged into `form` -> the page's existing Save button.
  const [uploadDialogOpen, setUploadDialogOpen] = useState(false)
  const [reanalyzeUpload, setReanalyzeUpload] = useState<CsvUpload | null>(null)
  const [reviewState, setReviewState] = useState<{ upload: CsvUpload; draft: CsvDraft } | null>(null)
  const [pendingCsvUploadId, setPendingCsvUploadId] = useState<string | null>(null)
  const markCsvApplied = useMarkCsvUploadApplied()

  const save = useMutation({
    mutationFn: (body: { content?: ContextContent; note?: string; distill?: boolean }) =>
      invokeFunction<{ version?: ContextVersion; unchanged?: boolean }>('update-context', body),
    onSuccess: (data) => {
      setNote('')
      setFeedback(
        data.unchanged
          ? { tone: 'neutral', text: 'No changes to save.' }
          : { tone: 'success', text: 'Saved as a new version.' },
      )
      queryClient.invalidateQueries({ queryKey: ['context-versions'] })
      queryClient.invalidateQueries({ queryKey: ['context-current'] })
      if (pendingCsvUploadId && data.version) {
        markCsvApplied.mutate({ uploadId: pendingCsvUploadId, versionId: data.version.id })
        setPendingCsvUploadId(null)
      }
    },
    onError: (err) => {
      if (!isNoOpenAIKeyError(err)) setFeedback({ tone: 'danger', text: err.message })
    },
  })

  const extract = useExtractWebsite()
  // Without a key the site is read without AI, which is not what this button offers.
  const noKey = useOpenAIKeyStatus().data?.hasKey === false
  const [askKey, setAskKey] = useState(false)
  const websiteUrl = normalizeUrl(form.website_url ?? '')

  /** Fills only what is still empty when the answer arrives. Nothing is saved until the user saves. */
  function readWebsite() {
    if (!websiteUrl) return
    setAskKey(noKey)
    if (noKey) return
    extract.mutate({ url: websiteUrl }, {
      onSuccess: ({ draft }) => {
        setForm((f) => {
          const isEmpty = (v: unknown) => !v || (typeof v === 'string' ? !v.trim() : Array.isArray(v) && !v.length)
          const found = Object.entries(draft).filter(([k, v]) => !isEmpty(v) && isEmpty(f[k as keyof ContextContent]))
          return { ...f, ...Object.fromEntries(found) }
        })
        setFeedback({ tone: 'success', text: 'We filled in your empty fields from your website. Check them, then save.' })
      },
    })
  }

  function restore(version: ContextVersion) {
    setForm({ ...EMPTY_CONTEXT, ...version.content })
    setFeedback({ tone: 'neutral', text: `Loaded v${version.version_no} into the editor. Save to make it current.` })
  }

  function handleAnalyzed(upload: CsvUpload, draft: CsvDraft) {
    setUploadDialogOpen(false)
    setReanalyzeUpload(null)
    setReviewState({ upload, draft })
  }

  function handleApplyCsv(accepted: Partial<ContextContent>, summaryNote: string) {
    setForm((f) => ({ ...f, ...accepted }))
    setNote(summaryNote)
    if (reviewState) setPendingCsvUploadId(reviewState.upload.id)
    setReviewState(null)
  }

  function saveVersion() {
    // Until the logos have loaded we cannot tell which one is active, so keep the one already in
    // the loaded version instead of clearing it.
    const activeLogoId = brandLogos.data
      ? (brandLogos.data.find((l) => l.is_active)?.id ?? '')
      : (form.logo_asset_id ?? '')
    // Omit visual_styles when empty so an old-shape context is not seen as changed.
    const { visual_styles, ...rest } = form
    const content: ContextContent = {
      ...rest,
      ...(visual_styles?.length ? { visual_styles } : {}),
      logo_asset_id: activeLogoId,
    }
    save.mutate({ content, note: note || undefined })
  }

  const versionsError = (
    <ErrorState
      title="We couldn't load your business context. Nothing has been changed."
      onRetry={() => versions.refetch()}
      retrying={versions.isFetching}
    />
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="Business context"
        description="This powers every calendar and graphic the AI creates. Each save is stored as a new version with a summary of what changed."
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="panel overflow-clip border border-line bg-white">
          {!versions.data ? (
            // No form until the saved context is here: saving a blank one would replace it.
            <div className="p-6">{versions.isError ? versionsError : <LoadingState label="Loading your context…" />}</div>
          ) : (
            <>
              <div className="space-y-10 p-5 sm:p-6">
                {CONTEXT_FIELD_GROUPS.map((group) => (
                  <section key={group.title} className="space-y-4">
                    <h2 className="type-h3 border-b border-line pb-2">{group.title}</h2>
                    {group.fields.map(({ key, label, hint, multiline }) => {
                      const Control = multiline ? Textarea : Input
                      return (
                        <FieldGroup key={key} label={label} hint={hint}>
                          <Control
                            value={form[key] ?? ''}
                            onChange={(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                              setForm((f) => ({ ...f, [key]: e.target.value }))
                            }
                          />
                        </FieldGroup>
                      )
                    })}
                    {group.title === 'Brand look' && (
                      <>
                        <FieldGroup label="Color swatches" group>
                          <ColorSwatches
                            colors={form.brand_colors_hex ?? []}
                            onChange={(next) => setForm((f) => ({ ...f, brand_colors_hex: next }))}
                          />
                        </FieldGroup>
                        <FieldGroup label="Visual styles" group>
                          <BrandStylesField
                            value={form.visual_styles}
                            onChange={(next) => setForm((f) => ({ ...f, visual_styles: next }))}
                          />
                        </FieldGroup>
                      </>
                    )}
                  </section>
                ))}
              </div>

              <div className="sticky bottom-0 z-10 space-y-3 border-t border-line bg-white p-4 sm:px-6">
                {versions.isError && (
                  <Notice
                    tone="warning"
                    action={
                      <Button size="sm" variant="secondary" onClick={() => versions.refetch()} loading={versions.isFetching}>
                        Retry
                      </Button>
                    }
                  >
                    We couldn't refresh your versions. You may be editing an older one.
                  </Notice>
                )}
                {save.isError && isNoOpenAIKeyError(save.error) ? (
                  <OpenAIKeyGateBanner />
                ) : (
                  feedback && <Notice tone={feedback.tone}>{feedback.text}</Notice>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label="Why this change? Optional, stored with the version history"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Why this change? (optional)"
                    className="min-w-0 flex-1 basis-full sm:basis-52"
                  />
                  <Button
                    loading={save.isPending && !save.variables?.distill}
                    onClick={saveVersion}
                    className="max-sm:flex-auto max-sm:gap-1 max-sm:px-2 max-sm:text-xs"
                  >
                    Save new version
                  </Button>
                  <Button
                    variant="secondary"
                    className="max-sm:flex-auto max-sm:gap-1 max-sm:px-2 max-sm:text-xs"
                    loading={save.isPending && !!save.variables?.distill}
                    onClick={() => save.mutate({ distill: true })}
                    title="Analyze your manual edits to AI content and fold the learnings into the context"
                  >
                    <Sparkles className="size-4" />
                    Learn from my edits
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="min-w-0 space-y-6">
          <Card title="Version history" icon={History}>
            {!versions.data ? (
              versions.isError ? (
                versionsError
              ) : (
                <LoadingState />
              )
            ) : versions.data.length === 0 ? (
              <p className="text-sm text-body">No versions yet. Save your context to create v1.</p>
            ) : (
              <ol className="divide-y divide-line">
                {versions.data.map((v) => (
                  <li key={v.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm">v{v.version_no}</span>
                        {v.id === currentId.data && <Badge tone="accent">current</Badge>}
                        {v.source === 'ai_learning' && <Badge tone="info">AI learning</Badge>}
                      </div>
                      <span className="text-xs text-muted">{new Date(v.created_at).toLocaleDateString()}</span>
                    </div>
                    <p className="text-sm text-body">{v.change_summary}</p>
                    {v.id !== currentId.data && (
                      <Button size="sm" variant="link" className="mt-2" onClick={() => restore(v)}>
                        Load into editor
                      </Button>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <BrandAssetsPanel />

          <Card title="Read my website" icon={Globe}>
            <p className="mb-4 text-sm text-body">
              AI reads your website and fills in the empty fields. What you wrote stays. It uses your OpenAI account and can take 40
              seconds.
            </p>
            <Button variant="secondary" onClick={readWebsite} loading={extract.isPending} disabled={!versions.data || !websiteUrl}>
              {extract.isPending ? 'Reading…' : 'Read my website'}
            </Button>
            {versions.data && !websiteUrl && <p className="mt-2 text-sm text-body">Add your website address to the form first.</p>}
            {askKey && <OpenAIKeyGateBanner className="mt-3" />}
            {extract.isError && (
              <Notice tone="danger" className="mt-3">
                {extract.error.message}
              </Notice>
            )}
          </Card>

          <Card title="Import past content (CSV)">
            <p className="mb-4 text-sm text-body">
              Upload a CSV export of what you've already posted. AI drafts posting frequency, style,
              topics, CTAs, and seasonality. You review before anything is saved.
            </p>
            {/* Applying a CSV fills the form, so it needs the form to be loaded. */}
            <Button variant="secondary" onClick={() => setUploadDialogOpen(true)} disabled={!versions.data}>
              <Upload className="size-4" />
              Upload CSV
            </Button>
          </Card>

          <CsvUploadsList
            onReview={(upload) => upload.analysis && setReviewState({ upload, draft: upload.analysis })}
            onReanalyze={(upload) => setReanalyzeUpload(upload)}
          />
        </div>
      </div>

      <Dialog open={uploadDialogOpen} onClose={() => setUploadDialogOpen(false)} title="Upload CSV">
        <CsvUploader onAnalyzed={handleAnalyzed} />
      </Dialog>

      <Dialog
        open={!!reanalyzeUpload}
        onClose={() => setReanalyzeUpload(null)}
        title={`Re-analyze ${reanalyzeUpload?.filename ?? ''}`}
      >
        {reanalyzeUpload && <CsvUploader existingUpload={reanalyzeUpload} onAnalyzed={handleAnalyzed} />}
      </Dialog>

      <Dialog open={!!reviewState} onClose={() => setReviewState(null)} title="Review CSV analysis" wide>
        {reviewState && (
          <CsvSuggestionReview
            draft={reviewState.draft}
            current={{ tone: form.tone, content_pillars: form.content_pillars, key_messaging: form.key_messaging }}
            filename={reviewState.upload.filename}
            rowCount={reviewState.upload.row_count}
            onApply={handleApplyCsv}
          />
        )}
      </Dialog>
    </div>
  )
}
