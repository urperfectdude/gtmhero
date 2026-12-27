import { useRef, useState } from 'react'
import { CalendarRange, Check, FileSpreadsheet, Globe, KeyRound, Loader2, LogOut, ShieldCheck, Sparkles } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { cn, normalizeUrl, takeLandingWebsite } from '@/lib/utils'
import { keyErrorMessage } from '@/lib/aiGate'
import { EMPTY_CONTEXT, type ContextContent } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { FieldGroup, Input, Textarea } from '@/components/ui/field'
import { useOpenAIKeyStatus, useSaveOpenAIKey } from '@/features/settings/queries'
import { CsvUploader } from '@/features/csv-import/CsvUploader'
import { useMarkCsvUploadApplied, type CsvDraft, type CsvUpload } from '@/features/csv-import/queries'
import { BrandAssetsPanel } from '@/features/brand-assets/BrandAssetsPanel'
import { ColorSwatches } from '@/features/brand-assets/ColorSwatches'
import { LogoCandidateCard } from '@/features/brand-assets/LogoCandidateCard'
import { useBrandLogos, useKeepExtractedLogo } from '@/features/brand-assets/queries'
import type { LogoCandidate } from '@/features/brand-assets/types'
import { useExtractWebsite, useSaveOnboardingContext, type ExtractResponse } from './queries'

// Text-valued ContextContent keys only — brand_colors_hex is a string[] and
// is edited via ColorSwatches instead, never through this generic field list.
type TextContextKey = Exclude<keyof ContextContent, 'brand_colors_hex' | 'visual_styles'>

// Same field list/order as ContextPage, plus wizard-specific required flags.
const REVIEW_FIELDS: {
  key: TextContextKey
  label: string
  hint?: string
  multiline: boolean
  required: boolean
}[] = [
  { key: 'company_name', label: 'Company name', multiline: false, required: true },
  { key: 'website_url', label: 'Website URL', multiline: false, required: false },
  { key: 'industry', label: 'Industry', hint: 'e.g. B2B SaaS, fitness coaching, specialty coffee', multiline: false, required: true },
  { key: 'business_description', label: 'Business description', hint: 'What do you do, for whom, and what makes you different?', multiline: true, required: true },
  { key: 'audience', label: 'Target audience', hint: 'Who should these posts reach?', multiline: true, required: true },
  { key: 'tone', label: 'Tone of voice', hint: 'e.g. friendly expert, bold, playful, no corporate jargon', multiline: false, required: true },
  { key: 'brand_colors', label: 'Brand colors & visual style', hint: 'e.g. deep violet + white, minimal, rounded shapes', multiline: false, required: false },
  { key: 'offerings', label: 'Products / offerings', hint: 'What can posts promote?', multiline: true, required: true },
  { key: 'usp', label: 'Unique selling proposition', hint: 'The one thing that sets you apart', multiline: false, required: false },
  { key: 'key_messaging', label: 'Key messaging', hint: 'Recurring taglines or phrases, comma-separated', multiline: true, required: false },
  { key: 'content_pillars', label: 'Content pillars', hint: 'Topics to post about, comma-separated', multiline: false, required: false },
  { key: 'posting_frequency', label: 'Posting frequency', hint: 'Usually filled by CSV import', multiline: false, required: false },
  { key: 'historical_style_notes', label: 'Historical style notes', hint: 'Usually filled by CSV import', multiline: true, required: false },
  { key: 'historical_topics', label: 'Historical topics', hint: 'Usually filled by CSV import', multiline: true, required: false },
  { key: 'historical_ctas', label: 'Historical CTAs', hint: 'Usually filled by CSV import', multiline: true, required: false },
  { key: 'seasonality_notes', label: 'Seasonality notes', hint: 'Usually filled by CSV import', multiline: true, required: false },
  { key: 'competitors', label: 'Competitors', hint: 'Who else is your audience comparing you to?', multiline: true, required: false },
  { key: 'social_links', label: 'Social media links', hint: 'One profile URL per line, used as context only for now', multiline: true, required: false },
  { key: 'dos_and_donts', label: "Do's and don'ts", hint: 'Anything the AI must always or never do', multiline: true, required: false },
]

type Step = 1 | 2 | 3 | 4 | 5

export function OnboardingWizard({ email, onDone }: { email: string; onDone: () => void }) {
  const [step, setStep] = useState<Step>(1)
  const [form, setForm] = useState<ContextContent>(() => {
    const landingWebsite = takeLandingWebsite()
    return landingWebsite ? { ...EMPTY_CONTEXT, website_url: landingWebsite } : { ...EMPTY_CONTEXT }
  })
  const [urlError, setUrlError] = useState<string | null>(null)
  const [extractError, setExtractError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [pagesCrawled, setPagesCrawled] = useState<{ url: string; title: string }[] | null>(null)
  const [hasDraft, setHasDraft] = useState(false)
  const [dirtySinceDraft, setDirtySinceDraft] = useState(false)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [csvUpload, setCsvUpload] = useState<{ id: string; filename: string; rowCount: number } | null>(null)
  // The single best-guess logo candidate found by the most recent analyze
  // call, cleared once kept or discarded this session. Not persisted itself
  // — see useKeepExtractedLogo for the actual Storage/table write.
  const [logoCandidate, setLogoCandidate] = useState<LogoCandidate | null>(null)
  // Bumped on cancel/skip so a late-resolving extraction is discarded
  // (supabase-js invoke has no abort signal — the request just completes unused).
  const runId = useRef(0)

  const extract = useExtractWebsite()
  const save = useSaveOnboardingContext()
  const openaiKeyStatus = useOpenAIKeyStatus()
  const saveKey = useSaveOpenAIKey()
  const markCsvApplied = useMarkCsvUploadApplied()
  const brandLogos = useBrandLogos()
  const keepLogo = useKeepExtractedLogo()

  const websiteUrl = (form.website_url ?? '').trim()
  const analyzing = extract.isPending
  const hasOpenAIKey = openaiKeyStatus.data?.hasKey === true
  const missing = REVIEW_FIELDS.filter((f) => f.required && !(form[f.key] ?? '').trim())

  function setField(key: TextContextKey, value: string) {
    setForm((f) => ({ ...f, [key]: value }))
    if (step === 4 && hasDraft) setDirtySinceDraft(true)
  }

  function continueFromBasics() {
    setUrlError(null)
    if (websiteUrl) {
      const normalized = normalizeUrl(websiteUrl)
      if (!normalized) {
        setUrlError('That doesn’t look like a valid website address. Try something like example.com.')
        return
      }
      setForm((f) => ({ ...f, website_url: normalized }))
    }
    setStep(2) // OpenAI key step — mandatory for both the extraction and manual paths
  }

  function submitKey(e: React.FormEvent) {
    e.preventDefault()
    saveKey.mutate(apiKeyInput, { onSuccess: () => setApiKeyInput('') })
  }

  function continueFromKeyStep() {
    setStep(websiteUrl ? 3 : 4) // no website — website-analyze step is skipped, straight to CSV import
  }

  function applyDraft(data: ExtractResponse) {
    setPagesCrawled(data.pages)
    setHasDraft(true)
    setDirtySinceDraft(false)
    // Replaces any previous candidate exactly like the rest of data.draft —
    // never touches already-kept/uploaded brand_logos rows (those persist
    // independently, read live by BrandAssetsPanel).
    setLogoCandidate(data.logoCandidate)
    setForm((f) => ({
      ...EMPTY_CONTEXT,
      ...data.draft,
      // What the user already typed wins over the extraction.
      company_name: f.company_name?.trim() ? f.company_name : (data.draft.company_name ?? ''),
      website_url: f.website_url?.trim() ? f.website_url : (data.draft.website_url ?? ''),
    }))
  }

  function keepLogoCandidate() {
    if (!logoCandidate) return
    keepLogo.mutate({ candidate: logoCandidate }, { onSuccess: () => setLogoCandidate(null) })
  }

  function discardLogoCandidate() {
    // Purely local — no re-fetch, no model call.
    setLogoCandidate(null)
  }

  function startAnalyze() {
    if (hasDraft && dirtySinceDraft) {
      const ok = window.confirm('Analyzing again will replace the fields you have edited. Continue?')
      if (!ok) return
    }
    setExtractError(null)
    const id = ++runId.current
    extract.mutate(websiteUrl, {
      onSuccess: (data) => {
        if (id !== runId.current) return // cancelled/skipped — discard late result
        applyDraft(data)
        setStep(4)
      },
      onError: (err) => {
        if (id !== runId.current) return
        setExtractError(err.message)
      },
    })
  }

  function skipAnalyze() {
    runId.current++
    extract.reset()
    setExtractError(null)
    setStep(4)
  }

  function backFromAnalyze() {
    runId.current++
    extract.reset()
    setExtractError(null)
    setStep(2) // the key step, not all the way back to Basics
  }

  // Step 4 — optional CSV import. Onboarding has no pre-existing context to
  // protect, so a suggested tone/content_pillars/key_messaging is accepted
  // only if the just-crawled website draft (or the user) hasn't already
  // filled that field — avoids clobbering the website draft.
  function applyCsvDraft(upload: CsvUpload, draft: CsvDraft) {
    setCsvUpload({ id: upload.id, filename: upload.filename, rowCount: upload.row_count })
    setForm((f) => {
      const next: ContextContent = { ...f, ...draft.new_fields }
      for (const [key, value] of Object.entries(draft.suggested_updates) as [TextContextKey, string | undefined][]) {
        if (value && !(f[key] ?? '').trim()) next[key] = value
      }
      return next
    })
    setStep(5)
  }

  function skipCsvStep() {
    setStep(5)
  }

  function backFromCsvStep() {
    setStep(websiteUrl ? 3 : 2)
  }

  function finish() {
    setSaveError(null)
    if (!hasOpenAIKey) {
      // Belt-and-braces: the Continue-button gate on step 2 already prevents
      // reaching Review without a validated key.
      setStep(2)
      return
    }
    let url: string | null = null
    if (websiteUrl) {
      url = normalizeUrl(websiteUrl)
      if (!url) {
        setSaveError('The website URL doesn’t look valid. Fix it or clear the field.')
        return
      }
    }
    const noteParts = [
      url && `from ${new URL(url).hostname}`,
      csvUpload && `and ${csvUpload.rowCount} rows imported from ${csvUpload.filename}`,
    ].filter(Boolean)
    const note = noteParts.length
      ? `Initial context created during onboarding ${noteParts.join(' ')}.`
      : 'Initial context created during onboarding (entered manually).'
    const activeLogoId = brandLogos.data?.find((l) => l.is_active)?.id ?? ''
    save.mutate(
      { content: { ...form, website_url: url ?? '', logo_asset_id: activeLogoId }, note },
      {
        onSuccess: (data) => {
          if (csvUpload) markCsvApplied.mutate({ uploadId: csvUpload.id, versionId: data.version.id })
          onDone()
        },
        onError: (err) => setSaveError(err.message),
      },
    )
  }

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
        <div className="flex items-center gap-2 font-bold tracking-tight">
          <span className="flex size-7 items-center justify-center rounded-lg bg-brand-600 text-white">
            <CalendarRange className="size-4" />
          </span>
          gtmhero
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-zinc-400 sm:block">{email}</span>
          <button
            onClick={() => supabase.auth.signOut()}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
          >
            <LogOut className="size-4" />
            Sign out
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl px-4 pb-16 pt-8">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold tracking-tight">Let’s set up your brand</h1>
          <p className="mt-1 text-sm text-zinc-500">
            GTM Hero learns about your company once, then uses it for every calendar and graphic it
            creates.
          </p>
        </div>

        <StepIndicator step={step} />

        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
          {step === 1 && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                continueFromBasics()
              }}
              className="space-y-4"
            >
              <FieldGroup label="Company name">
                <Input
                  required
                  autoFocus
                  value={form.company_name ?? ''}
                  onChange={(e) => setField('company_name', e.target.value)}
                  placeholder="e.g. Acme Analytics"
                />
              </FieldGroup>
              <FieldGroup
                label="Website URL (optional)"
                hint="If you have a website, AI can read it and pre-fill your business profile."
              >
                <Input
                  value={form.website_url ?? ''}
                  onChange={(e) => setField('website_url', e.target.value)}
                  placeholder="example.com"
                />
              </FieldGroup>
              {urlError && <p className="text-sm text-red-600">{urlError}</p>}
              <div className="flex justify-end pt-2">
                <Button type="submit">Continue</Button>
              </div>
            </form>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="rounded-xl bg-zinc-50 p-3 text-xs leading-relaxed text-zinc-600">
                GTM Hero uses your own OpenAI account for every AI generation. Usage is billed
                directly to you. See{' '}
                <a
                  href="https://platform.openai.com/usage"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-brand-700 underline hover:no-underline"
                >
                  your usage dashboard
                </a>
                .
              </div>

              {openaiKeyStatus.isLoading ? (
                <p className="text-sm text-zinc-400">Loading…</p>
              ) : hasOpenAIKey ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">
                    <ShieldCheck className="mr-1 size-3" />
                    Key saved, ending in ****{openaiKeyStatus.data?.lastFour}
                  </Badge>
                </div>
              ) : (
                <form onSubmit={submitKey} className="space-y-3">
                  <FieldGroup
                    label="OpenAI API key"
                    hint="Starts with sk-… Needed to generate calendars, wireframes, and graphics."
                  >
                    <Input
                      required
                      autoFocus
                      type="password"
                      autoComplete="off"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder="sk-..."
                    />
                  </FieldGroup>
                  {saveKey.isError && (
                    <p className="text-sm text-red-600">{keyErrorMessage(saveKey.error)}</p>
                  )}
                  <Button type="submit" loading={saveKey.isPending}>
                    <KeyRound className="size-4" />
                    Save &amp; validate
                  </Button>
                </form>
              )}

              <div className="flex justify-between pt-2">
                <Button type="button" variant="ghost" onClick={() => setStep(1)}>
                  Back
                </Button>
                <Button type="button" onClick={continueFromKeyStep} disabled={!hasOpenAIKey}>
                  Continue
                </Button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm text-zinc-700">
                <Globe className="size-4 shrink-0 text-brand-600" />
                <span className="truncate font-medium">{websiteUrl}</span>
              </div>

              {analyzing ? (
                <div className="rounded-xl bg-brand-50 p-4 text-sm text-brand-800">
                  <p className="flex items-center gap-2 font-medium">
                    <Loader2 className="size-4 animate-spin" />
                    Reading your website…
                  </p>
                  <p className="mt-1.5 text-xs text-brand-700">
                    We crawl your homepage plus up to 5 key pages and draft your profile, including a
                    logo and brand colors when we can find them. This can take up to ~40 seconds.
                  </p>
                </div>
              ) : (
                <p className="text-sm text-zinc-500">
                  Let AI read your website (homepage plus a few key pages like about, products, and
                  pricing) and draft your business profile. You review and edit everything before
                  anything is saved.
                </p>
              )}

              {extractError && !analyzing && (
                <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">
                  <p className="font-medium">We couldn’t analyze that website.</p>
                  <p className="mt-1 text-xs">{extractError}</p>
                  <p className="mt-1 text-xs">
                    You can go back to fix the address and try again, or fill in your profile
                    manually. Nothing you typed is lost.
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <Button type="button" variant="ghost" onClick={backFromAnalyze} disabled={analyzing}>
                  Back
                </Button>
                <div className="flex flex-wrap items-center gap-3">
                  {analyzing ? (
                    <Button type="button" variant="secondary" onClick={skipAnalyze}>
                      Cancel
                    </Button>
                  ) : (
                    <Button type="button" variant="secondary" onClick={skipAnalyze}>
                      Skip and fill in manually
                    </Button>
                  )}
                  <Button type="button" onClick={startAnalyze} loading={analyzing}>
                    <Sparkles className="size-4" />
                    {analyzing ? 'Analyzing…' : extractError ? 'Try again' : 'Analyze my website'}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm text-zinc-700">
                <FileSpreadsheet className="size-4 shrink-0 text-brand-600" />
                <span className="font-medium">Import your past content (optional)</span>
              </div>
              <p className="text-sm text-zinc-500">
                Have a spreadsheet of what you've already posted? Upload it and we'll learn your
                cadence and voice from it.
              </p>

              <CsvUploader onAnalyzed={applyCsvDraft} />

              <div className="flex justify-between pt-2">
                <Button type="button" variant="ghost" onClick={backFromCsvStep}>
                  Back
                </Button>
                <Button type="button" variant="secondary" onClick={skipCsvStep}>
                  Skip, I don't have one
                </Button>
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              {hasDraft && pagesCrawled && (
                <div className="rounded-xl bg-emerald-50 p-3 text-xs leading-relaxed text-emerald-800">
                  AI drafted this profile from {pagesCrawled.length} page
                  {pagesCrawled.length === 1 ? '' : 's'} on your website. Review and edit anything.
                  Nothing is saved until you finish.
                </div>
              )}

              {csvUpload && (
                <div className="rounded-xl bg-emerald-50 p-3 text-xs leading-relaxed text-emerald-800">
                  AI drafted historical fields from {csvUpload.rowCount} rows in {csvUpload.filename}.
                  Review and edit anything. Nothing is saved until you finish.
                </div>
              )}

              {REVIEW_FIELDS.map(({ key, label, hint, multiline, required }) => (
                <div key={key}>
                  <FieldGroup label={required ? label : `${label} (optional)`} hint={hint}>
                    {multiline ? (
                      <Textarea
                        value={form[key] ?? ''}
                        onChange={(e) => setField(key, e.target.value)}
                      />
                    ) : (
                      <Input value={form[key] ?? ''} onChange={(e) => setField(key, e.target.value)} />
                    )}
                  </FieldGroup>
                  {key === 'brand_colors' && (
                    <>
                      <div className="mt-2">
                        <ColorSwatches
                          colors={form.brand_colors_hex ?? []}
                          onChange={(next) => setForm((f) => ({ ...f, brand_colors_hex: next }))}
                        />
                      </div>
                      {/* Logo — shown unconditionally, regardless of whether website
                          analysis ran or found anything (an empty state with only
                          "upload your own" is a normal outcome). */}
                      <div className="mt-4 space-y-3">
                        <FieldGroup label="Logo (optional)">
                          {logoCandidate && (
                            <div className="mb-3">
                              <LogoCandidateCard
                                candidate={logoCandidate}
                                onKeep={keepLogoCandidate}
                                onDiscard={discardLogoCandidate}
                                keeping={keepLogo.isPending}
                              />
                              {keepLogo.isError && (
                                <p className="mt-1 text-xs text-red-600">{keepLogo.error.message}</p>
                              )}
                            </div>
                          )}
                          <BrandAssetsPanel compact />
                        </FieldGroup>
                      </div>
                    </>
                  )}
                </div>
              ))}

              {saveError && <p className="text-sm text-red-600">{saveError}</p>}
              {missing.length > 0 && (
                <p className="text-xs text-zinc-400">
                  Required before saving: {missing.map((f) => f.label).join(', ')}.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setStep(4)}
                    disabled={save.isPending}
                  >
                    Back
                  </Button>
                  {websiteUrl && (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setStep(3)}
                      disabled={save.isPending}
                    >
                      <Sparkles className="size-4" />
                      Re-analyze website
                    </Button>
                  )}
                </div>
                <Button
                  type="button"
                  onClick={finish}
                  loading={save.isPending}
                  disabled={missing.length > 0}
                >
                  <Check className="size-4" />
                  Save & finish
                </Button>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}

function StepIndicator({ step }: { step: Step }) {
  const steps = ['Basics', 'OpenAI key', 'Website', 'Import CSV', 'Review & approve']
  return (
    <ol className="mb-5 flex items-center justify-center">
      {steps.map((label, i) => {
        const n = (i + 1) as Step
        return (
          <li key={label} className="flex items-center">
            {i > 0 && <span className="mx-2 h-px w-8 bg-zinc-200" />}
            <span
              className={cn(
                'flex size-6 items-center justify-center rounded-full text-xs font-semibold',
                n < step
                  ? 'bg-brand-600 text-white'
                  : n === step
                    ? 'border border-brand-200 bg-brand-50 text-brand-700'
                    : 'bg-zinc-100 text-zinc-400',
              )}
            >
              {n < step ? <Check className="size-3.5" /> : n}
            </span>
            <span
              className={cn(
                'ml-1.5 text-xs font-medium',
                n === step ? 'text-zinc-900' : 'text-zinc-400',
              )}
            >
              {label}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
