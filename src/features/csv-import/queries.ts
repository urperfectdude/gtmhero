import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { ApiError, invokeFunction } from '@/lib/api'
import { useAuth } from '@/auth/AuthProvider'
import type { ContextContent } from '@/lib/types'
import { parseAndAggregate } from './csvParser'

export interface CsvDraft {
  new_fields: Pick<
    ContextContent,
    'posting_frequency' | 'historical_style_notes' | 'historical_topics' | 'historical_ctas' | 'seasonality_notes'
  >
  suggested_updates: Partial<Pick<ContextContent, 'tone' | 'content_pillars' | 'key_messaging'>>
}

export interface CsvUpload {
  id: string
  user_id: string
  filename: string
  storage_path: string
  row_count: number
  skipped_row_count: number
  analysis: CsvDraft | null
  applied_version_id: string | null
  uploaded_at: string
}

interface AnalyzeResponse {
  draft: CsvDraft
  row_count: number
  skipped_row_count: number
}

/** Thrown when a fresh upload's Storage/insert steps succeeded but the
 * analyze-csv-import call itself failed — carries the already-created row so
 * the caller can retry analysis in place (same code path as re-analyze)
 * instead of forcing a re-upload of a file that's already stored. Extends
 * ApiError so isNoOpenAIKeyError(...) still recognizes a wrapped 422. */
export class CsvUploadPartialError extends ApiError {
  upload: CsvUpload
  constructor(message: string, code: string | undefined, upload: CsvUpload) {
    super(message, code)
    this.name = 'CsvUploadPartialError'
    this.upload = upload
  }
}

export function useCsvUploads() {
  const { session } = useAuth()
  const userId = session?.user.id
  return useQuery({
    queryKey: ['csv-uploads', userId],
    enabled: !!userId,
    queryFn: async (): Promise<CsvUpload[]> => {
      const { data, error } = await supabase
        .from('csv_uploads')
        .select('*')
        .order('uploaded_at', { ascending: false })
      if (error) throw error
      return data as CsvUpload[]
    },
  })
}

export type UploadProgressStage = 'parsing' | 'uploading' | 'analyzing'

/** Full fresh-upload pipeline: parse+aggregate client-side (so size/encoding/
 * no-columns/too-many-rows errors surface before any network call), upload
 * the raw file to Storage, insert the csv_uploads row, then call
 * analyze-csv-import with the bounded aggregate. */
export function useCreateAndAnalyzeCsvUpload() {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  return useMutation({
    mutationFn: async ({
      file,
      onProgress,
    }: {
      file: File
      onProgress?: (stage: UploadProgressStage) => void
    }): Promise<{ upload: CsvUpload; draft: CsvDraft; encodingNote?: string }> => {
      const userId = session?.user.id
      if (!userId) throw new Error('Not signed in.')

      onProgress?.('parsing')
      const { aggregate, encodingNote } = await parseAndAggregate(file)

      const uploadId = crypto.randomUUID()
      const storagePath = `${userId}/${uploadId}/${file.name}`

      onProgress?.('uploading')
      const { error: storageError } = await supabase.storage.from('csv-uploads').upload(storagePath, file)
      if (storageError) throw storageError

      const { data: row, error: insertError } = await supabase
        .from('csv_uploads')
        .insert({
          id: uploadId,
          user_id: userId,
          filename: file.name,
          storage_path: storagePath,
          row_count: aggregate.row_count,
          skipped_row_count: aggregate.skipped_row_count,
        })
        .select('*')
        .single()
      if (insertError) throw insertError
      const createdUpload = row as CsvUpload

      onProgress?.('analyzing')
      let response: AnalyzeResponse
      try {
        response = await invokeFunction<AnalyzeResponse>('analyze-csv-import', {
          upload_id: uploadId,
          aggregate,
        })
      } catch (err) {
        // The row and raw file already exist — surface them so the UI can
        // retry analysis in place rather than forcing a re-upload.
        const message = err instanceof Error ? err.message : String(err)
        const code = err instanceof ApiError ? err.code : undefined
        throw new CsvUploadPartialError(message, code, createdUpload)
      }

      const upload: CsvUpload = {
        ...createdUpload,
        analysis: response.draft,
        row_count: response.row_count,
        skipped_row_count: response.skipped_row_count,
      }
      return { upload, draft: response.draft, encodingNote }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['csv-uploads'] })
    },
    onError: (err) => {
      // Even on a partial failure the row/file were already created — make
      // sure any mounted CsvUploadsList picks it up so it's not orphaned
      // (the Context page's list is a second recovery path alongside the
      // in-place "Try again" button CsvUploader offers for this error).
      if (err instanceof CsvUploadPartialError) {
        queryClient.invalidateQueries({ queryKey: ['csv-uploads'] })
      }
    },
  })
}

export type ReanalyzeProgressStage = 'downloading' | 'analyzing'

/** Re-runs analysis on an already-uploaded file: downloads the original blob
 * from Storage, re-parses/aggregates client-side, calls analyze-csv-import
 * again with the same upload_id (no re-upload, no new Storage object). */
export function useReanalyzeCsvUpload() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      upload,
      onProgress,
    }: {
      upload: CsvUpload
      onProgress?: (stage: ReanalyzeProgressStage) => void
    }): Promise<{ upload: CsvUpload; draft: CsvDraft }> => {
      onProgress?.('downloading')
      const { data: blob, error: downloadError } = await supabase.storage
        .from('csv-uploads')
        .download(upload.storage_path)
      if (downloadError || !blob) throw downloadError ?? new Error('Could not download the original file.')

      const { aggregate } = await parseAndAggregate(blob)

      onProgress?.('analyzing')
      const response = await invokeFunction<AnalyzeResponse>('analyze-csv-import', {
        upload_id: upload.id,
        aggregate,
      })

      const updated: CsvUpload = {
        ...upload,
        analysis: response.draft,
        row_count: response.row_count,
        skipped_row_count: response.skipped_row_count,
      }
      return { upload: updated, draft: response.draft }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['csv-uploads'] })
    },
  })
}

export function useDeleteCsvUpload() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (upload: CsvUpload) => {
      const { error: storageError } = await supabase.storage.from('csv-uploads').remove([upload.storage_path])
      if (storageError) throw storageError
      const { error } = await supabase.from('csv_uploads').delete().eq('id', upload.id)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['csv-uploads'] })
    },
  })
}

/** Records that a save incorporated a CSV draft, so the list's "Approved"
 * badge and story 5's audit trail reflect it. Glue lives here (called by the
 * host page after update-context succeeds) rather than inside update-context,
 * since that function has no reason to know about csv_uploads. */
export function useMarkCsvUploadApplied() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ uploadId, versionId }: { uploadId: string; versionId: string }) => {
      const { error } = await supabase
        .from('csv_uploads')
        .update({ applied_version_id: versionId })
        .eq('id', uploadId)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['csv-uploads'] })
    },
  })
}
