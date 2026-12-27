import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import { LOGO_SOFT_CAP, type BrandLogo, type LogoCandidate } from './types'
import { validateLogoFile } from './validation'

export function useBrandLogos() {
  const { session } = useAuth()
  const userId = session?.user.id
  return useQuery({
    queryKey: ['brand-logos', userId],
    enabled: !!userId,
    queryFn: async (): Promise<BrandLogo[]> => {
      const { data, error } = await supabase
        .from('brand_logos')
        .select('*')
        .order('created_at', { ascending: false })
      if (error) throw error
      return data as BrandLogo[]
    },
  })
}

/** Best-effort client-side dimensions via createImageBitmap — works for
 * PNG/JPEG/WebP; many browsers can't decode .ico this way, so null/null on
 * failure is expected and fine (width/height are nullable in the schema). */
async function decodeDimensions(blob: Blob): Promise<{ width: number | null; height: number | null }> {
  try {
    const bitmap = await createImageBitmap(blob)
    const dims = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return dims
  } catch {
    return { width: null, height: null }
  }
}

/** Shared by useUploadBrandLogo/useKeepExtractedLogo: uploads the file to
 * Storage and inserts the brand_logos row. New variants never auto-activate
 * — the user explicitly marks one active. */
async function persistBrandLogo(
  userId: string,
  blob: Blob,
  filename: string,
  mimeType: string,
  source: 'extracted' | 'user_upload',
): Promise<BrandLogo> {
  const id = crypto.randomUUID()
  const storagePath = `${userId}/${id}/${filename}`
  const { width, height } = await decodeDimensions(blob)

  const { error: storageError } = await supabase.storage.from('brand-logos').upload(storagePath, blob, {
    contentType: mimeType,
  })
  if (storageError) throw storageError

  const { data: row, error: insertError } = await supabase
    .from('brand_logos')
    .insert({
      id,
      user_id: userId,
      filename,
      storage_path: storagePath,
      mime_type: mimeType,
      byte_size: blob.size,
      width,
      height,
      source,
      variant_label: '',
      is_active: false,
    })
    .select('*')
    .single()
  if (insertError) throw insertError
  return row as BrandLogo
}

export function useUploadBrandLogo() {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  return useMutation({
    mutationFn: async ({ file }: { file: File }): Promise<BrandLogo> => {
      const userId = session?.user.id
      if (!userId) throw new Error('Not signed in.')

      const validation = validateLogoFile(file)
      if (!validation.ok) throw new Error(validation.message)

      // Checked against fresh data, not stale cache.
      const { count, error: countError } = await supabase
        .from('brand_logos')
        .select('id', { count: 'exact', head: true })
      if (countError) throw countError
      if ((count ?? 0) >= LOGO_SOFT_CAP) {
        throw new Error(`You've reached the soft limit of ${LOGO_SOFT_CAP} logo variants. Delete one to add another.`)
      }

      return persistBrandLogo(userId, file, file.name, file.type || 'application/octet-stream', 'user_upload')
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['brand-logos'] })
    },
  })
}

const EXTENSION_FOR_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
}

/** Derives a filename from sourceUrl's path basename, falling back to
 * logo.<ext> derived from mimeType when the URL has no usable name. */
function filenameFromCandidate(candidate: LogoCandidate): string {
  try {
    const url = new URL(candidate.sourceUrl)
    const basename = url.pathname.split('/').filter(Boolean).pop()
    if (basename && /\.[a-z0-9]+$/i.test(basename)) return basename.replace(/\.svg$/i, '.png') // see svg.ts
  } catch {
    // fall through to the mimeType-derived name below
  }
  const ext = EXTENSION_FOR_MIME[candidate.mimeType.toLowerCase()] ?? 'png'
  return `logo.${ext}`
}

/** Keeps an extracted candidate: converts its data URL back to a Blob (no
 * network call — data: URLs resolve locally) and persists it exactly like a
 * direct upload. This is what makes "kept as soon as the user keeps it, not
 * deferred to Save & finish" true, and what makes "reload on return" work —
 * the row already exists in Postgres, independent of wizard-local state. */
export function useKeepExtractedLogo() {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  return useMutation({
    mutationFn: async ({ candidate }: { candidate: LogoCandidate }): Promise<BrandLogo> => {
      const userId = session?.user.id
      if (!userId) throw new Error('Not signed in.')

      const { count, error: countError } = await supabase
        .from('brand_logos')
        .select('id', { count: 'exact', head: true })
      if (countError) throw countError
      if ((count ?? 0) >= LOGO_SOFT_CAP) {
        throw new Error(`You've reached the soft limit of ${LOGO_SOFT_CAP} logo variants. Delete one to add another.`)
      }

      const blob = await (await fetch(candidate.previewDataUrl)).blob()
      const filename = filenameFromCandidate(candidate)
      return persistBrandLogo(userId, blob, filename, candidate.mimeType, 'extracted')
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['brand-logos'] })
    },
  })
}

export function useRenameBrandLogo() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, variant_label }: { id: string; variant_label: string }) => {
      const { error } = await supabase.from('brand_logos').update({ variant_label }).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['brand-logos'] })
    },
  })
}

/** Two sequential RLS-scoped updates, not one atomic RPC — a deliberate v1
 * choice (see plan's Approach section): item_generations.is_selected, the
 * acknowledged precedent for "exactly one active row," has no DB-level
 * enforcement either. The narrow race window here is cosmetic and
 * self-healing on the next toggle. */
export function useMarkBrandLogoActive() {
  const queryClient = useQueryClient()
  const { session } = useAuth()
  return useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      const userId = session?.user.id
      if (!userId) throw new Error('Not signed in.')
      const { error: unsetError } = await supabase
        .from('brand_logos')
        .update({ is_active: false })
        .eq('user_id', userId)
        .eq('is_active', true)
      if (unsetError) throw unsetError
      const { error: setError } = await supabase.from('brand_logos').update({ is_active: true }).eq('id', id)
      if (setError) throw setError
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['brand-logos'] })
    },
  })
}

/** Never touches context_versions — deleting a variant never rewrites
 * history. A since-deleted logo_asset_id becomes a dangling pointer by
 * design; readers must treat that as "no logo for this historical version." */
export function useDeleteBrandLogo() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (logo: BrandLogo) => {
      const { error: storageError } = await supabase.storage.from('brand-logos').remove([logo.storage_path])
      if (storageError) throw storageError
      const { error } = await supabase.from('brand_logos').delete().eq('id', logo.id)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['brand-logos'] })
    },
  })
}
