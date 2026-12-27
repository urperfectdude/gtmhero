import { FileSpreadsheet } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useCsvUploads, useDeleteCsvUpload, type CsvUpload } from './queries'

/** Story 5's management list: past uploads with their approval state and
 * per-row Review/Re-analyze/Delete actions. Works standalone (via
 * useCsvUploads/useDeleteCsvUpload) regardless of the upload dialog flow —
 * "Review" on a past row follows the identical apply-into-form path. */
export function CsvUploadsList({
  onReview,
  onReanalyze,
}: {
  onReview: (upload: CsvUpload) => void
  onReanalyze: (upload: CsvUpload) => void
}) {
  const uploads = useCsvUploads()
  const del = useDeleteCsvUpload()

  function handleDelete(upload: CsvUpload) {
    if (!window.confirm(`Delete "${upload.filename}"? This removes the file and its analysis, but any context version already saved from it stays untouched.`)) {
      return
    }
    del.mutate(upload)
  }

  return (
    <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
      <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-700">
        <FileSpreadsheet className="size-4" />
        Imported CSVs
      </h2>
      {uploads.isLoading ? (
        <p className="text-sm text-zinc-400">Loading…</p>
      ) : !uploads.data?.length ? (
        <p className="text-sm text-zinc-400">No CSVs imported yet.</p>
      ) : (
        <ol className="space-y-3">
          {uploads.data.map((upload) => (
            <li key={upload.id} className="rounded-xl border border-zinc-100 bg-zinc-50/50 p-3">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium">{upload.filename}</span>
                {upload.applied_version_id ? (
                  <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">Approved</Badge>
                ) : (
                  <Badge>Not yet approved</Badge>
                )}
              </div>
              <p className="text-xs text-zinc-500">
                {new Date(upload.uploaded_at).toLocaleDateString()} · {upload.row_count} row
                {upload.row_count === 1 ? '' : 's'} analyzed
                {upload.skipped_row_count > 0 && `, ${upload.skipped_row_count} skipped`}
              </p>
              <div className="mt-2 flex flex-wrap gap-3 text-xs font-medium">
                {upload.analysis && (
                  <button onClick={() => onReview(upload)} className="text-brand-600 hover:underline">
                    Review
                  </button>
                )}
                <button onClick={() => onReanalyze(upload)} className="text-brand-600 hover:underline">
                  Re-analyze
                </button>
                <button onClick={() => handleDelete(upload)} className="text-red-600 hover:underline">
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {del.isError && <p className="mt-2 text-xs text-red-600">{del.error.message}</p>}
    </div>
  )
}
