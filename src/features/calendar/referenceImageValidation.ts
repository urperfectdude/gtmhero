// Client-side validation for post reference images (post-asset-requests). Same UX shape as
// brand-assets/validation.ts: checked before any network call. The post-references bucket enforces
// the same type/size limits server-side.

export const ACCEPTED_REFERENCE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export type ReferenceMimeType = (typeof ACCEPTED_REFERENCE_MIME_TYPES)[number]

export const MAX_REFERENCE_BYTES = 5 * 1024 * 1024

const MIME_FOR_EXTENSION: Record<string, ReferenceMimeType> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

export const EXTENSION_FOR_REFERENCE_MIME: Record<ReferenceMimeType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.')
  return dot === -1 ? '' : filename.slice(dot + 1).toLowerCase()
}

export type ReferenceValidationResult = { ok: true; mimeType: ReferenceMimeType } | { ok: false; message: string }

/** Allowlists PNG/JPEG/WebP (what gpt-image edits accepts) with specific messages for common
 * near-misses, enforces the 5 MB cap, and resolves a MIME type even when the browser reports an
 * empty `file.type`, so the upload can always set contentType. */
export function validateReferenceImageFile(file: File): ReferenceValidationResult {
  const type = file.type.toLowerCase()
  const ext = extensionOf(file.name)

  if (type === 'image/svg+xml' || ext === 'svg') {
    return { ok: false, message: "SVG isn't supported. Upload a PNG, JPEG or WebP instead." }
  }
  if (type === 'image/heic' || type === 'image/heif' || ext === 'heic' || ext === 'heif') {
    return { ok: false, message: "HEIC photos aren't supported. Export it as JPEG or PNG first." }
  }
  if (type === 'image/gif' || ext === 'gif') {
    return { ok: false, message: "GIFs aren't supported. Upload a PNG, JPEG or WebP instead." }
  }

  const mimeType = type
    ? (ACCEPTED_REFERENCE_MIME_TYPES as readonly string[]).includes(type)
      ? (type as ReferenceMimeType)
      : undefined
    : MIME_FOR_EXTENSION[ext]
  if (!mimeType) {
    return { ok: false, message: "That file type isn't supported. Upload a PNG, JPEG or WebP instead." }
  }

  if (file.size === 0) {
    return { ok: false, message: 'That file is empty. Choose a different image.' }
  }
  if (file.size > MAX_REFERENCE_BYTES) {
    return { ok: false, message: "Files over 5 MB aren't supported. Try a smaller export." }
  }

  return { ok: true, mimeType }
}
