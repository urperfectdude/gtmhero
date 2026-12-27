import { useEffect, useRef, useState } from 'react'
import { ImageIcon, Trash2, Upload } from 'lucide-react'
import { signedUrl } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/field'
import { Notice } from '@/components/ui/notice'
import { ErrorState, LoadingState } from '@/components/ui/states'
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
      setUploadError(`You've reached the soft limit of ${LOGO_SOFT_CAP} logo variants. Delete one to add another.`)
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
    <Card
      title="Brand assets"
      icon={ImageIcon}
      className={compact ? 'p-4 sm:p-5' : undefined}
      actions={
        logos.data && (
          <span className="type-label text-muted">
            {logos.data.length}/{LOGO_SOFT_CAP}
          </span>
        )
      }
    >
      {!logos.data ? (
        logos.isError ? (
          <ErrorState title="We couldn't load your logos." onRetry={() => logos.refetch()} retrying={logos.isFetching} />
        ) : (
          <LoadingState />
        )
      ) : logos.data.length === 0 ? (
        <p className="mb-4 text-sm text-body">
          No logos yet. Upload one or extract one from your website during onboarding.
        </p>
      ) : (
        <ul className="mb-4 space-y-3">
          {logos.data.map((logo) => (
            <li key={logo.id} className="flex items-center gap-3 rounded-md border border-line p-3">
              <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-line bg-white">
                {urls[logo.id] ? (
                  <img src={urls[logo.id]} alt={logo.variant_label || logo.filename} className="size-full object-contain" />
                ) : (
                  <ImageIcon className="size-4 text-muted" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <Input
                  defaultValue={logo.variant_label}
                  aria-label={`Label for ${logo.filename}`}
                  placeholder="Logo / Light / Dark / Icon"
                  className="h-8 px-2"
                  onBlur={(e) => {
                    const value = e.target.value.trim()
                    if (value !== logo.variant_label) rename.mutate({ id: logo.id, variant_label: value })
                  }}
                />
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Badge>{logo.source === 'extracted' ? 'Extracted' : 'Uploaded'}</Badge>
                  {logo.is_active && <Badge tone="success">Active</Badge>}
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                {!logo.is_active && (
                  <Button type="button" size="sm" variant="link" onClick={() => markActive.mutate({ id: logo.id })}>
                    Mark active
                  </Button>
                )}
                <Button type="button" size="sm" variant="link" className="text-danger" onClick={() => handleDelete(logo)}>
                  <Trash2 className="size-3" />
                  Delete
                </Button>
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
        disabled={atCap || !logos.data}
      >
        <Upload className="size-4" />
        Upload logo
      </Button>
      {atCap && !uploadError && (
        <p className="mt-2 text-xs text-muted">
          You've reached the soft limit of {LOGO_SOFT_CAP}. Delete one to add another.
        </p>
      )}
      {[uploadError, del.error?.message, rename.error?.message, markActive.error?.message].map(
        (message, i) =>
          message && (
            <Notice key={i} tone="danger" className="mt-3">
              {message}
            </Notice>
          ),
      )}
      {logos.data && logos.isError && (
        <Notice
          tone="warning"
          className="mt-3"
          action={
            <Button type="button" size="sm" variant="secondary" onClick={() => logos.refetch()} loading={logos.isFetching}>
              Retry
            </Button>
          }
        >
          We couldn't refresh your logos.
        </Notice>
      )}
    </Card>
  )
}
