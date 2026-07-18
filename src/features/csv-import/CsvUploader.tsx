import { useRef, useState } from 'react'
import { Loader2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { OpenAIKeyGateBanner } from '@/components/ui/openai-key-gate-banner'
import { isNoOpenAIKeyError } from '@/lib/aiGate'
import { CsvImportError } from './csvParser'
import {
  CsvUploadPartialError,
  useCreateAndAnalyzeCsvUpload,
  useReanalyzeCsvUpload,
  type CsvDraft,
  type CsvUpload,
} from './queries'

const STAGE_LABEL: Record<string, string> = {
  parsing: 'Reading your file…',
  uploading: 'Uploading…',
  downloading: 'Fetching the original file…',
  analyzing: 'Analyzing with AI…',
}

/** Shared upload/re-analyze pipeline + progress UI, used both by the
 * onboarding wizard's optional step and the Context page's "Import CSV"
 * action. Owns only the upload/analyze pipeline and its progress state —
 * never the ContextContent form itself (see CsvSuggestionReview). */
export function CsvUploader({
  existingUpload,
  onAnalyzed,
}: {
  existingUpload?: CsvUpload
  onAnalyzed: (upload: CsvUpload, draft: CsvDraft) => void
}) {
  const [stage, setStage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<{ rowCount: number; skippedCount: number } | null>(null)
  const [encodingNote, setEncodingNote] = useState<string | null>(null)
  // Set when a fresh upload's Storage/insert steps succeeded but the analyze
  // call itself failed — lets "Try again" retry analysis on that same row
  // instead of forcing a re-upload of a file that's already stored.
  const [createdUpload, setCreatedUpload] = useState<CsvUpload | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Bumped on cancel so a late-resolving mutation is discarded (same
  // technique as OnboardingWizard.startAnalyze).
  const runId = useRef(0)

  const create = useCreateAndAnalyzeCsvUpload()
  const reanalyze = useReanalyzeCsvUpload()
  const busy = create.isPending || reanalyze.isPending

  function cancel() {
    runId.current++
    setStage(null)
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-selecting the same file later
    if (!file) return
    setError(null)
    setSummary(null)
    setEncodingNote(null)
    setCreatedUpload(null)
    const id = ++runId.current
    setStage('parsing')
    create.mutate(
      { file, onProgress: (s) => id === runId.current && setStage(s) },
      {
        onSuccess: ({ upload, draft, encodingNote: note }) => {
          if (id !== runId.current) return
          setStage(null)
          setSummary({ rowCount: upload.row_count, skippedCount: upload.skipped_row_count })
          if (note) setEncodingNote(note)
          onAnalyzed(upload, draft)
        },
        onError: (err) => {
          if (id !== runId.current) return
          setStage(null)
          setError(errorMessage(err))
          // Storage upload + row insert already succeeded — keep the row so
          // "Try again" can retry analysis on it instead of re-uploading.
          if (err instanceof CsvUploadPartialError) setCreatedUpload(err.upload)
        },
      },
    )
  }

  function retryAnalysis() {
    const upload = existingUpload ?? createdUpload
    if (!upload) return
    setError(null)
    const id = ++runId.current
    setStage('downloading')
    reanalyze.mutate(
      { upload, onProgress: (s) => id === runId.current && setStage(s) },
      {
        onSuccess: ({ upload: updated, draft }) => {
          if (id !== runId.current) return
          setStage(null)
          setSummary({ rowCount: updated.row_count, skippedCount: updated.skipped_row_count })
          onAnalyzed(updated, draft)
        },
        onError: (err) => {
          if (id !== runId.current) return
          setStage(null)
          setError(errorMessage(err))
        },
      },
    )
  }

  const gateError = create.isError && isNoOpenAIKeyError(create.error) ? create.error
    : reanalyze.isError && isNoOpenAIKeyError(reanalyze.error) ? reanalyze.error
    : null

  return (
    <div className="space-y-3">
      {!existingUpload && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleFileChange}
            disabled={busy}
          />
          <Button type="button" variant="secondary" onClick={() => fileInputRef.current?.click()} disabled={busy}>
            <Upload className="size-4" />
            Choose CSV file
          </Button>
        </>
      )}

      {existingUpload && (
        <Button type="button" variant="secondary" onClick={retryAnalysis} loading={busy}>
          Re-analyze
        </Button>
      )}

      {stage && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-brand-50 p-3 text-sm text-brand-800">
          <span className="flex items-center gap-2">
            <Loader2 className="size-4 animate-spin" />
            {STAGE_LABEL[stage] ?? 'Working…'}
          </span>
          <button type="button" onClick={cancel} className="text-xs font-medium underline hover:no-underline">
            Cancel
          </button>
        </div>
      )}

      {gateError ? (
        <OpenAIKeyGateBanner />
      ) : (
        error && (
          <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
            <p>{error}</p>
            {existingUpload || createdUpload ? (
              <>
                <p className="mt-1 text-xs">You can try again without re-uploading.</p>
                <button
                  type="button"
                  onClick={retryAnalysis}
                  className="mt-1 text-xs font-medium underline hover:no-underline"
                >
                  Try again
                </button>
              </>
            ) : null}
          </div>
        )
      )}

      {summary && !stage && (
        <p className="text-sm text-emerald-700">
          {summary.rowCount} row{summary.rowCount === 1 ? '' : 's'} analyzed
          {summary.skippedCount > 0 && `, ${summary.skippedCount} skipped`} — see below.
        </p>
      )}

      {encodingNote && <p className="text-xs text-zinc-500">{encodingNote}</p>}
    </div>
  )
}

function errorMessage(err: unknown): string {
  if (isNoOpenAIKeyError(err)) return '' // handled by the gate banner instead
  if (err instanceof CsvImportError) return err.message
  // Anything past client-side parsing (Storage, insert, or the Edge Function
  // itself) is a network/backend failure — give a friendly message rather
  // than a raw error (client-parse messages above are already user-facing
  // and shown verbatim). Whether retry is actually possible in place is
  // rendered separately, since it depends on whether a row/file was already
  // created (see createdUpload / existingUpload).
  return 'Something went wrong analyzing this file.'
}
