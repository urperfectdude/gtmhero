import { FileSpreadsheet, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Notice } from '@/components/ui/notice'
import { ErrorState, LoadingState } from '@/components/ui/states'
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
    <Card title="Imported CSVs" icon={FileSpreadsheet}>
      {!uploads.data ? (
        uploads.isError ? (
          <ErrorState
            title="We couldn't load your imported CSVs."
            onRetry={() => uploads.refetch()}
            retrying={uploads.isFetching}
          />
        ) : (
          <LoadingState />
        )
      ) : uploads.data.length === 0 ? (
        <p className="text-sm text-body">No CSVs imported yet. Upload one above to learn from past posts.</p>
      ) : (
        <ol className="space-y-3">
          {uploads.data.map((upload) => (
            <li key={upload.id} className="rounded-md border border-line p-3">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium">{upload.filename}</span>
                {upload.applied_version_id ? (
                  <Badge tone="success">Approved</Badge>
                ) : (
                  <Badge>Not yet approved</Badge>
                )}
              </div>
              <p className="text-xs text-body">
                {new Date(upload.uploaded_at).toLocaleDateString()} · {upload.row_count} row
                {upload.row_count === 1 ? '' : 's'} analyzed
                {upload.skipped_row_count > 0 && `, ${upload.skipped_row_count} skipped`}
              </p>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                {upload.analysis && (
                  <Button size="sm" variant="link" onClick={() => onReview(upload)}>
                    Review
                  </Button>
                )}
                <Button size="sm" variant="link" onClick={() => onReanalyze(upload)}>
                  Re-analyze
                </Button>
                <Button size="sm" variant="link" className="text-danger" onClick={() => handleDelete(upload)}>
                  <Trash2 className="size-3" />
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {uploads.data && uploads.isError && (
        <Notice
          tone="warning"
          className="mt-3"
          action={
            <Button size="sm" variant="secondary" onClick={() => uploads.refetch()} loading={uploads.isFetching}>
              Retry
            </Button>
          }
        >
          We couldn't refresh this list.
        </Notice>
      )}
      {del.isError && (
        <Notice tone="danger" className="mt-3">
          {del.error.message}
        </Notice>
      )}
    </Card>
  )
}
