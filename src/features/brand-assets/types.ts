// Domain types for the brand-logo library, mirroring
// supabase/migrations/20260708000001_brand_logos.sql 1:1.

export const LOGO_SOFT_CAP = 6

export type BrandLogoSource = 'extracted' | 'user_upload'

export interface BrandLogo {
  id: string
  user_id: string
  filename: string
  storage_path: string
  mime_type: string
  byte_size: number
  width: number | null
  height: number | null
  source: BrandLogoSource
  variant_label: string
  is_active: boolean
  created_at: string
}

/** Preview-only shape returned by extract-website's `logoCandidate` field —
 * nothing persisted until the user keeps it (see useKeepExtractedLogo). */
export interface LogoCandidate {
  previewDataUrl: string
  sourceUrl: string
  mimeType: string
  source: string
}
