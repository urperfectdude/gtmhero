import { useEffect, useRef, useState } from 'react'
import { ImageIcon, Trash2, Upload } from 'lucide-react'
import { signedUrl } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/field'
import {
  useBrandLogos,
  useDeleteBrandLogo,
  useMarkBrandLogoActive,
  useRenameBrandLogo,
  useUploadBrandLogo,
} from './queries'
import { validateLogoFile } from './validation'
import { LOGO_SOFT_CAP, type BrandLogo } from './types'

/** Shared list/upload/mark-active/delete UI — mounted, unmodified, from the
 * Context page, the Settings page, and the onboarding Review step. `compact`
 * only affects visual density; behavior is identical everywhere. */
export function BrandAssetsPanel({ compact }: { compact?: boolean }) {
  const logos = useBrandLogos()
  const upload = useUploadBrandLogo()
  const rename = useRenameBrandLogo()
  const markActive = useMarkBrandLogoActive()
  const del = useDeleteBrandLogo()

  const [urls, setUrls] = useState<Record<string, string>>({})
  const [uploadError, setUploadError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    const items = logos.data ?? []
    Promise.all(items.map(async (logo) => [logo.id, await signedUrl(logo.storage_path, 3600, 'brand-logos')] as const))
      .then((entries) => {
        if (!cancelled) setUrls(Object.fromEntries(entries))
      })
      .catch(() => {
        // Thumbnails are a nice-to-have — a signing failure shouldn't block the list.
      })
    return () => {
      cancelled = true
    }
  }, [logos.data])

  const atCap = (logos.data?.length ?? 0) >= LOGO_SOFT_CAP

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-selecting the same file later
    if (!file) return
    setUploadError(null)
    const validation = validateLogoFile(file)
    if (!validation.ok) {
      setUploadError(validation.message)
      return
    }
    if (atCap) {
      setUploadError(`You've reached the soft limit of ${LOGO_SOFT_CAP} logo variants — delete one to add another.`)
      return
    }
    upload.mutate({ file }, { onError: (err) => setUploadError(err.message) })
  }

  function handleDelete(logo: BrandLogo) {
    if (!window.confirm(`Delete "${logo.filename}"? This removes the file. Context versions already saved with it stay untouched.`)) {
      return
    }
    del.mutate(logo)
  }

  return (
    <div className={cn('rounded-2xl border border-zinc-200 bg-white shadow-sm', compact ? 'p-4' : 'p-5')}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-700">
          <ImageIcon className="size-4" />
          Brand assets
        </h2>
        <span className="text-xs text-zinc-400">
          {logos.data?.length ?? 0}/{LOGO_SOFT_CAP}
        </span>
      </div>

      {logos.isLoading ? (
        <p className="text-sm text-zinc-400">Loading…</p>
      ) : !logos.data?.length ? (
        <p className="mb-4 text-sm text-zinc-400">
          No logos yet — upload one or extract one from your website during onboarding.
        </p>
      ) : (
        <ul className="mb-4 space-y-3">
          {logos.data.map((logo) => (
            <li key={logo.id} className="flex items-center gap-3 rounded-xl border border-zinc-100 bg-zinc-50/50 p-3">
              <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-200 bg-white">
                {urls[logo.id] ? (
                  <img src={urls[logo.id]} alt={logo.variant_label || logo.filename} className="size-full object-contain" />
                ) : (
                  <ImageIcon className="size-4 text-zinc-300" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <Input
                  defaultValue={logo.variant_label}
                  placeholder="Logo / Light / Dark / Icon"
                  className="h-7 px-2 text-xs"
                  onBlur={(e) => {
                    const value = e.target.value.trim()
                    if (value !== logo.variant_label) rename.mutate({ id: logo.id, variant_label: value })
                  }}
                />
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Badge>{logo.source === 'extracted' ? 'Extracted' : 'Uploaded'}</Badge>
                  {logo.is_active && <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">Active</Badge>}
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                {!logo.is_active && (
                  <button
                    type="button"
                    onClick={() => markActive.mutate({ id: logo.id })}
                    className="text-xs font-medium text-brand-600 hover:underline"
                  >
                    Mark active
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDelete(logo)}
                  className="flex items-center gap-1 text-xs font-medium text-red-600 hover:underline"
                >
                  <Trash2 className="size-3" />
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/x-icon,.ico"
        className="hidden"
        onChange={handleFileChange}
        disabled={upload.isPending}
      />
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => fileInputRef.current?.click()}
        loading={upload.isPending}
        disabled={atCap}
      >
        <Upload className="size-4" />
        Upload logo
      </Button>
      {atCap && !uploadError && (
        <p className="mt-2 text-xs text-zinc-400">
          You've reached the soft limit of {LOGO_SOFT_CAP} — delete one to add another.
        </p>
      )}
      {uploadError && <p className="mt-2 text-xs text-red-600">{uploadError}</p>}
      {del.isError && <p className="mt-2 text-xs text-red-600">{del.error.message}</p>}
      {rename.isError && <p className="mt-2 text-xs text-red-600">{rename.error.message}</p>}
      {markActive.isError && <p className="mt-2 text-xs text-red-600">{markActive.error.message}</p>}
    </div>
  )
}
