import { useEffect, useRef, useState } from 'react'
import { ImageIcon, Upload } from 'lucide-react'
import { signedUrl } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import type { BrandLogo, LogoCandidate } from '@/features/brand-assets/types'
import { validateLogoFile } from '@/features/brand-assets/validation'

/** A logo picked here or found on the website. Stored when the user approves. */
export type NewLogo = { file: File; preview: string } | { candidate: LogoCandidate; preview: string }

export function LogoField({
  chosen,
  saved,
  searching,
  onChange,
}: {
  chosen: NewLogo | null
  /** One stored earlier, for example before a reload. */
  saved: BrandLogo | undefined
  searching: boolean
  onChange: (logo: NewLogo | null) => void
}) {
  const [error, setError] = useState<string | null>(null)
  const [savedUrl, setSavedUrl] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const path = saved?.storage_path

  useEffect(() => {
    if (!path) return
    let current = true
    signedUrl(path, 3600, 'brand-logos')
      .then((url) => current && setSavedUrl(url))
      .catch(() => undefined) // only the preview is missing
    return () => {
      current = false
    }
  }, [path])

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const check = validateLogoFile(file)
    setError(check.ok ? null : check.message)
    if (check.ok) onChange({ file, preview: URL.createObjectURL(file) })
  }

  const src = chosen?.preview ?? (saved ? savedUrl : null)
  const has = !!chosen || !!saved
  return (
    <FieldGroup label="Company logo" group error={error}>
      <div className="flex items-center gap-4">
        <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-control bg-white p-1.5">
          {src ? <img src={src} alt="Your logo" className="size-full object-contain" /> : <ImageIcon className="size-5 text-muted" aria-hidden="true" />}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/x-icon,.ico"
            className="hidden"
            aria-label="Logo file"
            onChange={pick}
          />
          <Button type="button" variant="secondary" size="sm" onClick={() => input.current?.click()}>
            <Upload className="size-4" />
            {has ? 'Use another' : 'Upload logo'}
          </Button>
          {chosen && (
            <Button type="button" variant="link" size="sm" onClick={() => onChange(null)}>
              Remove
            </Button>
          )}
          {!has && searching && (
            <span role="status" className="text-sm text-body">
              Looking for it on your website…
            </span>
          )}
        </div>
      </div>
    </FieldGroup>
  )
}
