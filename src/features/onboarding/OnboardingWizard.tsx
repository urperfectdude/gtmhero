import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, KeyRound, LogOut, Sparkles, Upload } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { cn, normalizeUrl } from '@/lib/utils'
import { keyErrorMessage } from '@/lib/aiGate'
import { EMPTY_CONTEXT, type ContextContent } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { FieldGroup, Input, Textarea } from '@/components/ui/field'
import { Logo } from '@/components/ui/logo'
import { Notice } from '@/components/ui/notice'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { StepChip } from '@/components/ui/step-chip'
import { useOpenAIKeyStatus, useSaveOpenAIKey } from '@/features/settings/queries'
import { CsvUploader } from '@/features/csv-import/CsvUploader'
import { useMarkCsvUploadApplied, type CsvDraft, type CsvUpload } from '@/features/csv-import/queries'
import { BrandAssetsPanel } from '@/features/brand-assets/BrandAssetsPanel'
import { ColorSwatches } from '@/features/brand-assets/ColorSwatches'
import { LogoCandidateCard } from '@/features/brand-assets/LogoCandidateCard'
import { useBrandLogos, useKeepExtractedLogo } from '@/features/brand-assets/queries'
import type { LogoCandidate } from '@/features/brand-assets/types'
import { CONTEXT_FIELD_GROUPS, type ContextField, type TextContextKey } from './contextFields'
import { useExtractWebsite, useSaveOnboardingContext, type ExtractResponse } from './queries'

type Step = 'basics' | 'key' | 'website' | 'csv' | 'review'

const STEP_NAMES: Record<Step, string> = {
  basics: 'Basics',
  key: 'OpenAI key',
  website: 'Website',
  csv: 'Import CSV',
  review: 'Review and approve',
}
const ALL_STEPS: Step[] = ['basics', 'key', 'website', 'csv', 'review']
/** With a carried strategy the website has been read already. Analyzing it again and importing a CSV
 * stay available from Review. */
const STRATEGY_STEPS: Step[] = ['basics', 'key', 'review']

const FIELDS = CONTEXT_FIELD_GROUPS.flatMap((g) => g.fields)

/** Business details carried over from a free GTM strategy (features/strategy/toContext.ts). */
export interface CarriedStrategy {
  content: ContextContent
  assumed: Set<TextContextKey>
}

export function OnboardingWizard({
  email,
  website,
  strategy,
  notice,
  onStartWithout,
  onDone,
}: {
  email: string
  /** Entered on the public page. Skips Basics, and is read as soon as there is a key. */
  website?: string
  strategy?: CarriedStrategy
  /** Shown above the first step, for example when a carried strategy has expired. */
  notice?: string
  onStartWithout?: () => void
  onDone: () => void
}) {
  const steps = strategy ? STRATEGY_STEPS : ALL_STEPS
  const [step, setStep] = useState<Step>(website && !strategy ? 'key' : 'basics')
  // Website and CSV opened from Review go back to Review.
  const [fromReview, setFromReview] = useState(false)
  const [form, setForm] = useState<ContextContent>(() => strategy?.content ?? { ...EMPTY_CONTEXT, ...(website ? { website_url: website } : {}) })
  const [assumed, setAssumed] = useState<Set<TextContextKey>>(() => strategy?.assumed ?? new Set())
  const [urlError, setUrlError] = useState<string | null>(null)
  const [extractError, setExtractError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [pagesCrawled, setPagesCrawled] = useState<{ url: string; title: string }[] | null>(null)
  const [hasDraft, setHasDraft] = useState(false)
  const [dirtySinceDraft, setDirtySinceDraft] = useState(false)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [csvUpload, setCsvUpload] = useState<{ id: string; filename: string; rowCount: number } | null>(null)
  // The single best-guess logo candidate found by the most recent analyze
  // call, cleared once kept or discarded this session. Not persisted itself
  // (see useKeepExtractedLogo for the actual Storage/table write).
  const [logoCandidate, setLogoCandidate] = useState<LogoCandidate | null>(null)
  // Bumped on cancel/skip so a late-resolving extraction is discarded
  // (supabase-js invoke has no abort signal: the request just completes unused).
  const runId = useRef(0)
  const headingRef = useRef<HTMLHeadingElement>(null)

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
  const missing = FIELDS.filter((f) => f.required && !(form[f.key] ?? '').trim())
  // Decided once, so a field does not jump when its tag disappears.
  const [firstKeys] = useState(() => new Set([...FIELDS.filter((f) => f.required).map((f) => f.key), ...(strategy?.assumed ?? [])]))

  function goTo(next: Step, options: { fromReview?: boolean } = {}) {
    setFromReview(!!options.fromReview)
    setStep(next)
  }

  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    window.scrollTo(0, 0)
    headingRef.current?.focus({ preventScroll: true })
  }, [step])

  function setField(key: TextContextKey, value: string) {
    setForm((f) => ({ ...f, [key]: value }))
    if (assumed.has(key)) setAssumed((a) => new Set([...a].filter((k) => k !== key)))
    if (key === 'website_url') setUrlError(null)
    if (step === 'review' && hasDraft) setDirtySinceDraft(true)
  }

  function focusField(key: TextContextKey) {
    if (!firstKeys.has(key)) setDetailsOpen(true)
    // After React has opened the group.
    setTimeout(() => {
      const box = document.getElementById(`field-${key}`)
      box?.scrollIntoView({ block: 'center' })
      box?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true })
    })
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
    goTo('key') // mandatory for every path
  }

  function submitKey(e: React.FormEvent) {
    e.preventDefault()
    saveKey.mutate(apiKeyInput, { onSuccess: () => setApiKeyInput('') })
  }

  function continueFromKeyStep() {
    if (strategy) goTo('review')
    else goTo(websiteUrl ? 'website' : 'csv') // no website: nothing to analyze
    if (!strategy && website && websiteUrl && !hasDraft && !analyzing) startAnalyze()
  }

  function applyDraft(data: ExtractResponse) {
    setPagesCrawled(data.pages)
    setHasDraft(true)
    setDirtySinceDraft(false)
    setAssumed(new Set())
    // Replaces any previous candidate exactly like the rest of data.draft. It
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

  function startAnalyze() {
    const warning =
      strategy && !hasDraft
        ? 'Analyzing again will replace the details from your strategy. Continue?'
        : hasDraft && dirtySinceDraft
          ? 'Analyzing again will replace the fields you have edited. Continue?'
          : null
    if (warning && !window.confirm(warning)) return
    setExtractError(null)
    const id = ++runId.current
    extract.mutate(websiteUrl, {
      onSuccess: (data) => {
        if (id !== runId.current) return // cancelled/skipped: discard the late result
        applyDraft(data)
        leaveWebsite()
      },
      onError: (err) => {
        if (id !== runId.current) return
        setExtractError(err.message)
      },
    })
  }

  function leaveWebsite() {
    goTo(fromReview ? 'review' : 'csv')
  }

  function cancelAnalyze() {
    runId.current++
    extract.reset()
    setExtractError(null)
  }

  // Optional CSV import. Onboarding has no pre-existing context to
  // protect, so a suggested tone/content_pillars/key_messaging is accepted
  // only if the website draft, the strategy or the user hasn't already
  // filled that field.
  function applyCsvDraft(upload: CsvUpload, draft: CsvDraft) {
    setCsvUpload({ id: upload.id, filename: upload.filename, rowCount: upload.row_count })
    setForm((f) => {
      const next: ContextContent = { ...f, ...draft.new_fields }
      for (const [key, value] of Object.entries(draft.suggested_updates) as [TextContextKey, string | undefined][]) {
        if (value && !(f[key] ?? '').trim()) next[key] = value
      }
      return next
    })
    goTo('review')
  }

  function finish() {
    setSaveError(null)
    if (!hasOpenAIKey) {
      // Belt-and-braces: the key step already prevents reaching Review
      // without a validated key.
      goTo('key')
      return
    }
    let url: string | null = null
    if (websiteUrl) {
      url = normalizeUrl(websiteUrl)
      if (!url) {
        setUrlError('The website URL doesn’t look valid. Fix it or clear the field.')
        focusField('website_url')
        return
      }
    }
    const rows = csvUpload && `${csvUpload.rowCount} rows imported from ${csvUpload.filename}`
    let note: string
    if (strategy) {
      note = `Initial context created from the free GTM strategy${url ? ` for ${new URL(url).hostname}` : ''}.${rows ? ` Also ${rows}.` : ''}`
    } else {
      const parts = [url && `from ${new URL(url).hostname}`, rows && `and ${rows}`].filter(Boolean)
      note = parts.length
        ? `Initial context created during onboarding ${parts.join(' ')}.`
        : 'Initial context created during onboarding (entered manually).'
    }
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

  const titles: Record<Step, { title: string; intro: string }> = {
    basics: strategy
      ? { title: 'Continuing from your GTM strategy.', intro: 'Check these two details. You can edit the rest before you approve.' }
      : { title: "Let's set up your brand.", intro: 'gtmhero learns about your company once, then uses it for every calendar and graphic.' },
    key: {
      title: 'Connect your OpenAI account.',
      intro: `gtmhero uses it to plan your month and create your posts and graphics. OpenAI bills you directly.${strategy ? ' Your free strategy did not use it.' : ''}`,
    },
    website: {
      title: 'Let AI read your website.',
      intro:
        'AI reads your homepage plus a few key pages like about, products, and pricing, and drafts your business profile. You review and edit everything before anything is saved.',
    },
    csv: {
      title: 'Import your past content (optional).',
      intro: "Have a spreadsheet of what you've already posted? Upload it and we'll learn your cadence and voice from it.",
    },
    review: { title: 'Is this right?', intro: 'Nothing is saved until you approve.' },
  }

  function renderField({ key, label, hint, multiline, required }: ContextField) {
    const Control = multiline ? Textarea : Input
    return (
      <div key={key} id={`field-${key}`}>
        <FieldGroup
          label={label}
          hint={hint}
          required={required}
          tag={assumed.has(key) ? 'Assumption' : undefined}
          error={key === 'website_url' ? urlError : null}
        >
          <Control
            value={form[key] ?? ''}
            onChange={(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setField(key, e.target.value)}
          />
        </FieldGroup>
      </div>
    )
  }

  return (
    <div className="min-h-dvh">
      <header>
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4">
          <Logo />
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-xs text-muted" title={email}>
              {email}
            </span>
            <Button variant="ghost" size="icon" onClick={() => supabase.auth.signOut()} aria-label="Sign out" className="md:w-auto md:px-3">
              <LogOut className="size-4" />
              <span className="hidden md:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl px-4 pt-8 pb-16 md:pt-12">
        {notice && (
          <Notice tone="info" className="mb-6">
            {notice}
          </Notice>
        )}
        <StepIndicator steps={steps} step={steps.includes(step) ? step : 'review'} firstName={strategy ? 'Your business' : undefined} />

        <div className="panel overflow-clip border border-line bg-white">
          <div className="space-y-6 p-5 sm:p-8">
            <div>
              <h1 ref={headingRef} tabIndex={-1} className="type-h1 text-balance outline-none">
                {titles[step].title}
              </h1>
              <p className="mt-2 text-body">{titles[step].intro}</p>
            </div>

            {step === 'basics' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  continueFromBasics()
                }}
                className="space-y-5"
              >
                <FieldGroup label="Company name" tag={assumed.has('company_name') ? 'Assumption' : undefined}>
                  <Input
                    required
                    value={form.company_name ?? ''}
                    onChange={(e) => setField('company_name', e.target.value)}
                    placeholder="e.g. Acme Analytics"
                  />
                </FieldGroup>
                <FieldGroup
                  label="Website URL"
                  optional
                  hint={strategy ? undefined : 'If you have a website, AI can read it and pre-fill your business profile.'}
                  error={urlError}
                >
                  <Input
                    inputMode="url"
                    value={form.website_url ?? ''}
                    onChange={(e) => setField('website_url', e.target.value)}
                    placeholder="example.com"
                  />
                </FieldGroup>
                <div className="flex flex-wrap-reverse items-center justify-end gap-x-6 gap-y-3 pt-2">
                  {strategy && onStartWithout && (
                    <Button type="button" variant="link" onClick={onStartWithout} className="mr-auto">
                      Start without it
                    </Button>
                  )}
                  <Button type="submit" size="lg">
                    Continue
                  </Button>
                </div>
              </form>
            )}

            {step === 'key' && (
              <div className="space-y-5">
                {openaiKeyStatus.data === undefined ? (
                  // Unknown is not "no key": never show the form, or let anyone continue, on a failed check.
                  openaiKeyStatus.isError ? (
                    <ErrorState
                      title="We couldn't check your OpenAI key."
                      onRetry={() => openaiKeyStatus.refetch()}
                      retrying={openaiKeyStatus.isFetching}
                    />
                  ) : (
                    <LoadingState />
                  )
                ) : hasOpenAIKey ? (
                  <Notice tone="success">Key saved, ending in ****{openaiKeyStatus.data.lastFour}</Notice>
                ) : (
                  <form onSubmit={submitKey} className="space-y-5">
                    <ol className="space-y-2 border-y border-line py-4 text-sm text-body">
                      {[
                        <>
                          Sign in at{' '}
                          <a
                            href="https://platform.openai.com/api-keys"
                            target="_blank"
                            rel="noreferrer"
                            className="text-ink underline decoration-control underline-offset-4 hover:decoration-ink"
                          >
                            platform.openai.com
                          </a>
                          .
                        </>,
                        'Add billing.',
                        'Create an API key.',
                        'Paste it here.',
                      ].map((text, i) => (
                        <li key={i} className="flex gap-3">
                          <span className="type-label pt-0.5 text-accent-ink">{i + 1}</span>
                          <span>{text}</span>
                        </li>
                      ))}
                    </ol>
                    <FieldGroup
                      label="OpenAI API key"
                      hint="Starts with sk-"
                      error={saveKey.isError ? keyErrorMessage(saveKey.error) : null}
                    >
                      <Input
                        required
                        type="password"
                        autoComplete="off"
                        value={apiKeyInput}
                        onChange={(e) => setApiKeyInput(e.target.value)}
                        placeholder="sk-..."
                      />
                    </FieldGroup>
                    <Button type="submit" size="lg" loading={saveKey.isPending}>
                      <KeyRound className="size-4" />
                      Save and validate
                    </Button>
                  </form>
                )}
                <div className="flex justify-between gap-3 border-t border-line pt-5">
                  <Button type="button" variant="ghost" onClick={() => goTo('basics')}>
                    Back
                  </Button>
                  <Button type="button" variant={hasOpenAIKey ? 'primary' : 'secondary'} onClick={continueFromKeyStep} disabled={!hasOpenAIKey}>
                    Continue
                  </Button>
                </div>
              </div>
            )}

            {step === 'website' && (
              <div className="space-y-5">
                <p className="border-y border-line py-3 font-medium break-all">{websiteUrl}</p>
                {analyzing && (
                  <Notice tone="busy" title="Reading your website…">
                    <p>
                      We crawl your homepage plus up to 5 key pages and draft your profile, including a logo and brand colors when we can
                      find them. This can take up to ~40 seconds.
                    </p>
                  </Notice>
                )}
                {extractError && !analyzing && (
                  <Notice tone="warning" title="We couldn’t analyze that website.">
                    <p>{extractError}</p>
                    <p className="mt-1">
                      You can go back to fix the address and try again, or fill in your profile manually. Nothing you typed is lost.
                    </p>
                  </Notice>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      cancelAnalyze()
                      goTo(fromReview ? 'review' : 'key')
                    }}
                    disabled={analyzing}
                  >
                    Back
                  </Button>
                  <div className="flex flex-wrap items-center gap-3">
                    {analyzing ? (
                      <Button type="button" variant="secondary" onClick={cancelAnalyze}>
                        Cancel
                      </Button>
                    ) : (
                      !fromReview && (
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            cancelAnalyze()
                            leaveWebsite()
                          }}
                        >
                          Skip and fill in manually
                        </Button>
                      )
                    )}
                    <Button type="button" onClick={startAnalyze} loading={analyzing}>
                      {!analyzing && <Sparkles className="size-4" />}
                      {analyzing ? 'Analyzing…' : extractError ? 'Try again' : 'Analyze my website'}
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {step === 'csv' && (
              <div className="space-y-5">
                <CsvUploader onAnalyzed={applyCsvDraft} />
                <div className="flex justify-between gap-3 border-t border-line pt-5">
                  <Button type="button" variant="ghost" onClick={() => goTo(fromReview ? 'review' : websiteUrl ? 'website' : 'key')}>
                    Back
                  </Button>
                  {!fromReview && (
                    <Button type="button" variant="secondary" onClick={() => goTo('review')}>
                      Skip, I don't have one
                    </Button>
                  )}
                </div>
              </div>
            )}

            {step === 'review' && (
              <div className="space-y-6">
                {hasDraft && pagesCrawled && (
                  <Notice tone="success">
                    AI drafted this profile from {pagesCrawled.length} page{pagesCrawled.length === 1 ? '' : 's'} on your website. Review and
                    edit anything.
                  </Notice>
                )}
                {csvUpload && (
                  <Notice tone="success">
                    AI drafted historical fields from {csvUpload.rowCount} rows in {csvUpload.filename}. You find them under More details.
                  </Notice>
                )}
                {logoCandidate && (
                  <div>
                    <LogoCandidateCard
                      candidate={logoCandidate}
                      onKeep={keepLogoCandidate}
                      onDiscard={() => setLogoCandidate(null)}
                      keeping={keepLogo.isPending}
                    />
                    {keepLogo.isError && (
                      <Notice tone="danger" className="mt-2">
                        {keepLogo.error.message}
                      </Notice>
                    )}
                  </div>
                )}

                <div className="space-y-5">{FIELDS.filter((f) => firstKeys.has(f.key)).map(renderField)}</div>

                <details
                  open={detailsOpen}
                  onToggle={(e) => setDetailsOpen(e.currentTarget.open)}
                  className="border-y border-line"
                >
                  <summary className="type-h3 cursor-pointer py-4">More details (optional)</summary>
                  <div className="space-y-8 pt-2 pb-6">
                    {CONTEXT_FIELD_GROUPS.map((group) => {
                      const fields = group.fields.filter((f) => !firstKeys.has(f.key))
                      return (
                        fields.length > 0 && (
                          <section key={group.title} className="space-y-5">
                            <h2 className="type-label text-accent-ink">{group.title}</h2>
                            {fields.map(renderField)}
                            {group.title === 'Brand look' && (
                              <>
                                <FieldGroup label="Color swatches" group>
                                  <ColorSwatches
                                    colors={form.brand_colors_hex ?? []}
                                    onChange={(next) => setForm((f) => ({ ...f, brand_colors_hex: next }))}
                                  />
                                </FieldGroup>
                                <FieldGroup label="Logo" optional group>
                                  <BrandAssetsPanel compact />
                                </FieldGroup>
                              </>
                            )}
                          </section>
                        )
                      )
                    })}
                  </div>
                </details>

                <div className="flex flex-col items-start gap-3">
                  {websiteUrl && (
                    <Button
                      type="button"
                      variant="link"
                      className="text-left"
                      onClick={() => {
                        if (normalizeUrl(websiteUrl)) goTo('website', { fromReview: true })
                        else finish() // shows the address error
                      }}
                      disabled={save.isPending}
                    >
                      <Sparkles className="size-3.5" />
                      Re-analyze website (uses your OpenAI account)
                    </Button>
                  )}
                  <Button type="button" variant="link" onClick={() => goTo('csv', { fromReview: true })} disabled={save.isPending}>
                    <Upload className="size-3.5" />
                    Import past posts from a CSV
                  </Button>
                </div>
              </div>
            )}
          </div>

          {step === 'review' && (
            <div className="sticky bottom-0 z-10 space-y-3 border-t border-line bg-white p-4 sm:px-8">
              {saveError && <Notice tone="danger">{saveError}</Notice>}
              {missing.length > 0 && (
                <p className="text-sm text-body">
                  Still needed:{' '}
                  {missing.map((f, i) => (
                    <span key={f.key}>
                      {i > 0 && ', '}
                      <Button type="button" variant="link" onClick={() => focusField(f.key)}>
                        {f.label}
                      </Button>
                    </span>
                  ))}
                </p>
              )}
              <div className="flex items-center justify-between gap-3">
                <Button type="button" variant="ghost" onClick={() => goTo(strategy ? 'key' : 'csv')} disabled={save.isPending}>
                  Back
                </Button>
                <Button type="button" size="lg" onClick={finish} loading={save.isPending} disabled={missing.length > 0}>
                  {!save.isPending && <Check className="size-4" />}
                  Approve and finish
                </Button>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}

function StepIndicator({ steps, step, firstName }: { steps: Step[]; step: Step; firstName?: string }) {
  const current = steps.indexOf(step)
  const name = (s: Step) => (s === 'basics' && firstName ? firstName : STEP_NAMES[s])
  return (
    <div className="mb-5">
      <StepChip icon={ArrowRight}>
        {current + 1}/{steps.length} {name(step)}
      </StepChip>
      <ol className="mt-3 flex gap-1.5" aria-label="Steps">
        {steps.map((s, i) => (
          <li key={s} aria-current={i === current ? 'step' : undefined} className="flex-1">
            <span className={cn('block h-1', i <= current ? 'bg-accent' : 'bg-line')} />
            <span className={cn('mt-1.5 block text-xs max-md:sr-only', i === current ? 'font-medium text-ink' : 'text-muted')}>
              {name(s)}
              {i < current && <span className="sr-only"> (done)</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}
