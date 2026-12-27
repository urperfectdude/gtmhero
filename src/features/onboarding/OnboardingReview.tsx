import { useEffect, useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Check, RefreshCw } from 'lucide-react'
import { hostOf, normalizeUrl } from '@/lib/utils'
import { EMPTY_CONTEXT, type ContextContent } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { FieldGroup, Input, Textarea } from '@/components/ui/field'
import { Notice } from '@/components/ui/notice'
import {
  useBrandLogos,
  useKeepExtractedLogo,
  useMarkBrandLogoActive,
  useUploadBrandLogo,
} from '@/features/brand-assets/queries'
import { GoalField } from '@/features/strategy/GoalField'
import { goalText } from '@/features/strategy/types'
import { CONTEXT_FIELD_GROUPS, type ContextField, type TextContextKey } from './contextFields'
import { LogoField, type NewLogo } from './LogoField'
import { extractWebsite, useSaveOnboardingContext } from './queries'

const ALL = CONTEXT_FIELD_GROUPS.flatMap((g) => g.fields)
const pick = (keys: TextContextKey[]) => keys.map((key) => ALL.find((f) => f.key === key)!)
/** Shown at the top, under the website and the logo. */
const MAIN: TextContextKey[] = ['company_name', 'business_description']
/** Under "More details": only what shapes a strategy or a post. The rest is on the Business context page. */
const DETAILS: TextContextKey[] = ['audience', 'offerings', 'usp', 'competitors', 'industry', 'tone']
const FIELDS = pick([...MAIN, 'website_url', ...DETAILS])
const BAD_URL = 'That does not look like a website. Try something like yourcompany.com.'

/** Business details carried over from a free GTM strategy (features/strategy/toContext.ts). */
export interface CarriedStrategy {
  content: ContextContent
  assumed: Set<TextContextKey>
}

/** Set when the strategy is still to be written: approving starts it. */
export interface StrategyStart {
  /** How often the website can be read again. */
  readsLeft: number
  read: (url: string) => Promise<unknown>
  approve: (content: ContextContent, goal: string) => Promise<unknown>
  /** False for members who have a business profile already. It then stays as it is. */
  saveProfile: boolean
}

export function Reading({ what, children }: { what: string; children?: React.ReactNode }) {
  return (
    <div className="py-16 text-center">
      <h1 className="type-h1 text-balance">Reading {what}</h1>
      <p role="status" className="mx-auto mt-3 max-w-md text-body">
        We are filling in your business details. This can take up to a minute.
      </p>
      <div className="mx-auto mt-8 h-1 max-w-xs overflow-hidden rounded-full bg-line" aria-hidden="true">
        <div className="h-full w-1/2 animate-pulse bg-accent" />
      </div>
      {children}
    </div>
  )
}

/** The one page between the website and everything else. It is filled in, the user checks it and
 * approves. Never asks for an OpenAI key: that happens when they first create content. */
export function OnboardingReview({
  website,
  strategy,
  start,
  goal: firstGoal = '',
  onDone,
}: {
  website?: string
  strategy?: CarriedStrategy
  start?: StrategyStart
  goal?: string
  onDone: (goal: string) => void
}) {
  const [form, setForm] = useState<ContextContent>(() => strategy?.content ?? { ...EMPTY_CONTEXT, website_url: website ?? '' })
  const [assumed, setAssumed] = useState<Set<TextContextKey>>(() => strategy?.assumed ?? new Set())
  const [urlError, setUrlError] = useState<string | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [edited, setEdited] = useState(false)
  /** The address the details below come from. */
  const [readUrl, setReadUrl] = useState(strategy?.content.website_url ?? '')
  const [byAI, setByAI] = useState(!!strategy)
  const [goal, setGoal] = useState(firstGoal)
  const [logo, setLogo] = useState<NewLogo | null>(null)
  const [searching, setSearching] = useState(false)
  const [editingUrl, setEditingUrl] = useState(false)
  // Raised on "Fill it in myself", so a late answer is dropped (the request cannot be aborted).
  const runId = useRef(0)

  const save = useSaveOnboardingContext()
  const brandLogos = useBrandLogos()
  const keepLogo = useKeepExtractedLogo()
  const uploadLogo = useUploadBrandLogo()
  const activateLogo = useMarkBrandLogoActive()
  const savedLogo = brandLogos.data?.find((l) => l.is_active) ?? brandLogos.data?.[0]

  const websiteUrl = (form.website_url ?? '').trim()
  const [reading, setReading] = useState(!strategy)
  const missing = FIELDS.filter((f) => f.required && !(form[f.key] ?? '').trim())
  const assumedInDetails = [...assumed].filter((k) => DETAILS.includes(k)).length
  const changedSite = !!normalizeUrl(websiteUrl) && hostOf(normalizeUrl(websiteUrl)!) !== (readUrl && hostOf(readUrl))

  function setField(key: TextContextKey, value: string) {
    setForm((f) => ({ ...f, [key]: value }))
    if (assumed.has(key)) setAssumed((a) => new Set([...a].filter((k) => k !== key)))
    if (key === 'website_url') setUrlError(null)
    else setEdited(true)
  }

  function focusField(key: TextContextKey) {
    if (!MAIN.includes(key) && key !== 'website_url') setDetailsOpen(true)
    // After React has opened the group.
    setTimeout(() => {
      const box = document.getElementById(`field-${key}`)
      box?.scrollIntoView({ block: 'center' })
      box?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true })
    })
  }

  function read() {
    const url = normalizeUrl(websiteUrl)
    if (!url) {
      setUrlError(BAD_URL)
      return
    }
    if (edited && !window.confirm('Reading the website again replaces what you typed. Continue?')) return
    setReadError(null)
    setReading(true)
    const id = ++runId.current
    if (start) {
      // The page above shows the progress, and comes back here with the new details.
      start.read(url).catch((err: Error) => {
        setReading(false)
        setReadError(err.message)
      })
      return
    }
    extractWebsite({ url }).then(
      (data) => {
        if (id !== runId.current) return
        setReading(false)
        // Without AI only the name, description and look come back. The same site then keeps the rest.
        const found = Object.fromEntries(Object.entries(data.draft).filter(([, value]) => value?.length))
        const keep = !data.by_ai && !!readUrl && hostOf(readUrl) === hostOf(url)
        setForm((f) => ({ ...(keep ? f : EMPTY_CONTEXT), ...found, website_url: url }))
        if (!keep) setAssumed(new Set())
        const candidate = data.logoCandidate
        if (candidate || !keep) setLogo(candidate && { candidate, preview: candidate.previewDataUrl })
        setEditingUrl(false)
        setByAI(data.by_ai || keep)
        setReadUrl(url)
        setEdited(false)
      },
      (err: Error) => {
        if (id !== runId.current) return
        setReading(false)
        setReadError(err.message)
        setEditingUrl(true)
      },
    )
  }

  // Once, on arrival. Later reads are the user's choice.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    if (!strategy) return read()
    // The strategy knows the business, not its look. The logo and colours arrive while they read.
    const url = strategy.content.website_url
    if (!url || start?.saveProfile === false) return
    const id = runId.current
    setSearching(true)
    extractWebsite({ url, brandOnly: true })
      .then(({ logoCandidate, colorCandidates }) => {
        if (id !== runId.current) return
        if (logoCandidate) setLogo((l) => l ?? { candidate: logoCandidate, preview: logoCandidate.previewDataUrl })
        setForm((f) => (f.brand_colors_hex?.length ? f : { ...f, brand_colors_hex: colorCandidates }))
      })
      .catch(() => undefined) // they can upload one
      .finally(() => setSearching(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function stopReading() {
    runId.current++
    setReading(false)
    setEditingUrl(true)
  }

  /** Stores a new logo once, even when a later step fails and the user tries again. */
  async function storeLogo(): Promise<string> {
    if (!logo) return savedLogo?.id ?? ''
    const row = await ('file' in logo ? uploadLogo.mutateAsync({ file: logo.file }) : keepLogo.mutateAsync({ candidate: logo.candidate }))
    await activateLogo.mutateAsync({ id: row.id })
    setLogo(null)
    return row.id
  }

  // A saved profile is not saved again when only starting the strategy failed.
  const savedAs = useRef<string | null>(null)
  const approve = useMutation({
    mutationFn: async (url: string) => {
      const content = { ...form, website_url: url }
      if (start?.saveProfile !== false) {
        const key = JSON.stringify(content)
        if (savedAs.current !== key || logo) {
          const note = `Initial context created ${strategy && !start ? 'from the free GTM strategy for' : 'during onboarding from'} ${hostOf(url)}.`
          const logo_asset_id = await storeLogo()
          await save.mutateAsync({ content: { ...content, logo_asset_id }, note })
          savedAs.current = key
        }
      }
      await start?.approve(content, goalText(goal))
    },
    onSuccess: () => onDone(goalText(goal)),
  })

  function finish() {
    const url = normalizeUrl(websiteUrl)
    if (url) approve.mutate(url)
    else {
      setUrlError(BAD_URL)
      focusField('website_url')
    }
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
        >
          <Control
            value={form[key] ?? ''}
            onChange={(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setField(key, e.target.value)}
          />
        </FieldGroup>
      </div>
    )
  }

  if (reading) {
    return (
      <Reading what={hostOf(websiteUrl)}>
        {!start && (
          <Button type="button" variant="link" className="mt-8" onClick={stopReading}>
            Fill it in myself
          </Button>
        )}
      </Reading>
    )
  }

  const filled = !!readUrl
  const canRead = !start || start.readsLeft > 0
  return (
    <>
      <h1 className="type-h1 text-balance">{filled ? 'Is this right?' : 'Tell us about your business.'}</h1>
      <p className="mt-2 mb-6 text-body">
        {!filled
          ? 'A sentence or two is enough. You can change it any time.'
          : byAI
            ? `We filled this in from ${strategy && !start ? 'your GTM strategy' : hostOf(readUrl)}. Change anything that is off, then ${start ? 'we write your strategy from it' : 'approve'}.`
            : `We filled in what ${hostOf(readUrl)} says about itself. Add the rest if you like, then approve.`}
      </p>

      <div className="panel overflow-clip border border-line bg-white">
        <div className="space-y-6 p-5 sm:p-8">
          {readError && (
            <Notice tone="warning" title="We could not read that website.">
              {readError} Check the address, or fill in the details yourself.
            </Notice>
          )}
          {editingUrl || urlError || !filled ? (
            <div id="field-website_url">
              <FieldGroup label="Your website" required error={urlError}>
                <div className="flex flex-wrap gap-2">
                  <Input
                    inputMode="url"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={300}
                    value={form.website_url ?? ''}
                    onChange={(e) => setField('website_url', e.target.value)}
                    placeholder="yourcompany.com"
                    className="w-auto min-w-0 flex-1 basis-48"
                  />
                  {(changedSite || readError) && (
                    <Button type="button" variant="secondary" onClick={read} disabled={approve.isPending}>
                      <RefreshCw className="size-4" />
                      Read this website
                    </Button>
                  )}
                </div>
              </FieldGroup>
            </div>
          ) : (
            <p className="flex flex-wrap items-center gap-x-3 text-body">
              <span className="min-w-0 break-all">{hostOf(readUrl)}</span>
              {canRead ? (
                <>
                  <Button type="button" variant="link" onClick={() => setEditingUrl(true)} disabled={approve.isPending}>
                    Change website
                  </Button>
                  <Button type="button" variant="secondary" size="sm" onClick={read} disabled={approve.isPending} className="ml-auto">
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    Refetch data
                  </Button>
                </>
              ) : (
                <span className="text-sm text-muted">No refetches left. You can still edit everything below.</span>
              )}
            </p>
          )}
          {start?.saveProfile !== false && <LogoField chosen={logo} saved={savedLogo} searching={searching} onChange={setLogo} />}
          <div className="space-y-5">
            {pick(MAIN).map(renderField)}
          </div>
          <GoalField
            label={strategy || start ? 'Goal of your strategy' : 'Your goal'}
            value={goal}
            onChange={setGoal}
            hint="What should this achieve in the next 90 days? Leave it empty if you are not sure."
          />

          <details
            open={detailsOpen}
            onToggle={(e) => setDetailsOpen(e.currentTarget.open)}
            className="border-y border-line"
          >
            <summary className="type-h3 cursor-pointer py-4">More details{' '}
              <span className="font-normal text-muted">
                {assumedInDetails ? `(${assumedInDetails} to check: we assumed ${assumedInDetails === 1 ? 'it' : 'them'})` : '(optional)'}
              </span>
            </summary>
            <div className="space-y-5 pt-2 pb-6">{pick(DETAILS).map(renderField)}</div>
          </details>
        </div>

        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-x-4 gap-y-3 border-t border-line bg-white p-4 sm:px-8">
          {approve.isError && (
            <Notice tone="danger" className="w-full">
              {approve.error.message}
            </Notice>
          )}
          {missing.length > 0 && (
            <p className="mr-auto text-sm text-body">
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
          <Button type="button" size="lg" onClick={finish} loading={approve.isPending} disabled={missing.length > 0} className="max-sm:w-full">
            {!approve.isPending && <Check className="size-4" />}
            {start ? 'Approve and write my strategy' : 'Approve and finish'}
          </Button>
        </div>
      </div>
    </>
  )
}
