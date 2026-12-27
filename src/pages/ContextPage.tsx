import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { History, Sparkles, Upload } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { invokeFunction } from '@/lib/api'
import { useCurrentContextVersionId } from '@/features/onboarding/queries'
import { EMPTY_CONTEXT, type ContextContent, type ContextVersion } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog } from '@/components/ui/dialog'
import { FieldGroup, Input, Textarea } from '@/components/ui/field'
import { OpenAIKeyGateBanner } from '@/components/ui/openai-key-gate-banner'
import { isNoOpenAIKeyError } from '@/lib/aiGate'
import { CsvUploader } from '@/features/csv-import/CsvUploader'
import { CsvSuggestionReview } from '@/features/csv-import/CsvSuggestionReview'
import { CsvUploadsList } from '@/features/csv-import/CsvUploadsList'
import { useMarkCsvUploadApplied, type CsvDraft, type CsvUpload } from '@/features/csv-import/queries'
import { BrandAssetsPanel } from '@/features/brand-assets/BrandAssetsPanel'
import { ColorSwatches } from '@/features/brand-assets/ColorSwatches'
import { useBrandLogos } from '@/features/brand-assets/queries'
import { BrandStylesField } from '@/features/visual-styles/BrandStylesField'

// Text-valued ContextContent keys only. brand_colors_hex and visual_styles are string[] and are
// edited via ColorSwatches / BrandStylesField instead, never through this generic field list.
type TextContextKey = Exclude<keyof ContextContent, 'brand_colors_hex' | 'visual_styles'>

const FIELDS: { key: TextContextKey; label: string; hint: string; multiline: boolean }[] = [
  { key: 'company_name', label: 'Company name', hint: 'Your brand or company name', multiline: false },
  { key: 'website_url', label: 'Website URL', hint: 'e.g. https://example.com', multiline: false },
  { key: 'industry', label: 'Industry', hint: 'e.g. B2B SaaS, fitness coaching, specialty coffee', multiline: false },
  { key: 'business_description', label: 'Business description', hint: 'What do you do, for whom, and what makes you different?', multiline: true },
  { key: 'audience', label: 'Target audience', hint: 'Who should these posts reach?', multiline: true },
  { key: 'tone', label: 'Tone of voice', hint: 'e.g. friendly expert, bold, playful, no corporate jargon', multiline: false },
  { key: 'brand_colors', label: 'Brand colors & visual style', hint: 'e.g. deep violet + white, minimal, rounded shapes', multiline: false },
  { key: 'offerings', label: 'Products / offerings', hint: 'What can posts promote?', multiline: true },
  { key: 'usp', label: 'Unique selling proposition', hint: 'The one thing that sets you apart', multiline: false },
  { key: 'key_messaging', label: 'Key messaging', hint: 'Recurring taglines or phrases, comma-separated', multiline: true },
  { key: 'content_pillars', label: 'Content pillars', hint: 'Topics to post about, comma-separated', multiline: false },
  { key: 'posting_frequency', label: 'Posting frequency', hint: 'Usually filled by CSV import: e.g. 3x/week, mostly Tue/Thu/Sat mornings', multiline: false },
  { key: 'historical_style_notes', label: 'Historical style notes', hint: 'Usually filled by CSV import: voice/style observed in past captions', multiline: true },
  { key: 'historical_topics', label: 'Historical topics', hint: 'Usually filled by CSV import: recurring topic clusters/campaigns', multiline: true },
  { key: 'historical_ctas', label: 'Historical CTAs', hint: 'Usually filled by CSV import: common calls to action observed', multiline: true },
  { key: 'seasonality_notes', label: 'Seasonality notes', hint: 'Usually filled by CSV import: timing/seasonal patterns', multiline: true },
  { key: 'competitors', label: 'Competitors', hint: 'Who else is your audience comparing you to?', multiline: true },
  { key: 'social_links', label: 'Social media links', hint: 'One profile URL per line, used as context only for now', multiline: true },
  { key: 'dos_and_donts', label: "Do's and don'ts", hint: 'Anything the AI must always or never do', multiline: true },
]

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
  const [feedback, setFeedback] = useState<string | null>(null)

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
      setFeedback(data.unchanged ? 'No changes to save.' : 'Saved as a new version.')
      queryClient.invalidateQueries({ queryKey: ['context-versions'] })
      queryClient.invalidateQueries({ queryKey: ['context-current'] })
      if (pendingCsvUploadId && data.version) {
        markCsvApplied.mutate({ uploadId: pendingCsvUploadId, versionId: data.version.id })
        setPendingCsvUploadId(null)
      }
    },
    onError: (err) => {
      if (!isNoOpenAIKeyError(err)) setFeedback(err.message)
    },
  })

  function restore(version: ContextVersion) {
    setForm({ ...EMPTY_CONTEXT, ...version.content })
    setFeedback(`Loaded v${version.version_no} into the editor. Save to make it current.`)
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

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
        <div className="mb-5">
          <h1 className="text-xl font-bold tracking-tight">Business context</h1>
          <p className="mt-1 text-sm text-zinc-500">
            This powers every calendar and graphic the AI creates. Each save is stored as a new
            version with a summary of what changed.
          </p>
        </div>

        <div className="space-y-4">
          {FIELDS.map(({ key, label, hint, multiline }) => (
            <div key={key}>
              <FieldGroup label={label} hint={hint}>
                {multiline ? (
                  <Textarea
                    value={form[key] ?? ''}
                    onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  />
                ) : (
                  <Input
                    value={form[key] ?? ''}
                    onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  />
                )}
              </FieldGroup>
              {key === 'brand_colors' && (
                <div className="mt-2">
                  <ColorSwatches
                    colors={form.brand_colors_hex ?? []}
                    onChange={(next) => setForm((f) => ({ ...f, brand_colors_hex: next }))}
                  />
                </div>
              )}
              {key === 'brand_colors' && (
                <div className="mt-4">
                  <FieldGroup label="Visual styles">
                    <BrandStylesField
                      value={form.visual_styles}
                      onChange={(next) => setForm((f) => ({ ...f, visual_styles: next }))}
                    />
                  </FieldGroup>
                </div>
              )}
            </div>
          ))}

          <FieldGroup label="Why this change? (optional)" hint="Stored with the version history">
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. New product launch, repositioning to SMBs"
            />
          </FieldGroup>

          {save.isError && isNoOpenAIKeyError(save.error) ? (
            <OpenAIKeyGateBanner />
          ) : (
            feedback && <p className="text-sm text-brand-700">{feedback}</p>
          )}

          <div className="flex flex-wrap gap-3 pt-2">
            <Button
              loading={save.isPending && !save.variables?.distill}
              onClick={() => {
                const activeLogoId = brandLogos.data?.find((l) => l.is_active)?.id ?? ''
                // Omit visual_styles when empty so an old-shape context is not seen as changed.
                const { visual_styles, ...rest } = form
                const content: ContextContent = {
                  ...rest,
                  ...(visual_styles?.length ? { visual_styles } : {}),
                  logo_asset_id: activeLogoId,
                }
                save.mutate({ content, note: note || undefined })
              }}
            >
              Save new version
            </Button>
            <Button
              variant="secondary"
              loading={save.isPending && !!save.variables?.distill}
              onClick={() => save.mutate({ distill: true })}
              title="Analyze your manual edits to AI content and fold the learnings into the context"
            >
              <Sparkles className="size-4" />
              Learn from my edits
            </Button>
          </div>
        </div>
      </section>

      <div className="space-y-6">
        <aside className="h-fit rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-700">
            <History className="size-4" />
            Version history
          </h2>
          {versions.isLoading ? (
            <p className="text-sm text-zinc-400">Loading…</p>
          ) : !versions.data?.length ? (
            <p className="text-sm text-zinc-400">No versions yet. Save your context to create v1.</p>
          ) : (
            <ol className="space-y-3">
              {versions.data.map((v) => (
                <li key={v.id} className="rounded-xl border border-zinc-100 bg-zinc-50/50 p-3">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">v{v.version_no}</span>
                      {v.id === currentId.data && <Badge className="border-brand-200 bg-brand-50 text-brand-700">current</Badge>}
                      {v.source === 'ai_learning' && (
                        <Badge className="border-purple-200 bg-purple-50 text-purple-700">AI learning</Badge>
                      )}
                    </div>
                    <span className="text-[11px] text-zinc-400">
                      {new Date(v.created_at).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-600">{v.change_summary}</p>
                  {v.id !== currentId.data && (
                    <button
                      onClick={() => restore(v)}
                      className="mt-2 text-xs font-medium text-brand-600 hover:underline"
                    >
                      Load into editor
                    </button>
                  )}
                </li>
              ))}
            </ol>
          )}
        </aside>

        <BrandAssetsPanel />

        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <h2 className="mb-2 text-sm font-semibold text-zinc-700">Import past content (CSV)</h2>
          <p className="mb-3 text-xs text-zinc-500">
            Upload a CSV export of what you've already posted. AI drafts posting frequency, style,
            topics, CTAs, and seasonality. You review before anything is saved.
          </p>
          <Button variant="secondary" onClick={() => setUploadDialogOpen(true)}>
            <Upload className="size-4" />
            Upload CSV
          </Button>
        </div>

        <CsvUploadsList
          onReview={(upload) => upload.analysis && setReviewState({ upload, draft: upload.analysis })}
          onReanalyze={(upload) => setReanalyzeUpload(upload)}
        />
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
