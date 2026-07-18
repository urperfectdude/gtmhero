// Client-side upload validation for the brand-logo library — same UX shape
// as csv-import/csvParser.ts's validation: checked before any network call.

export const ACCEPTED_LOGO_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]

export const MAX_LOGO_BYTES = 5 * 1024 * 1024

const ACCEPTED_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'ico']

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.')
  return dot === -1 ? '' : filename.slice(dot + 1).toLowerCase()
}

export type LogoValidationResult = { ok: true } | { ok: false; message: string }

/** Rejects SVG explicitly (with a specific message), enforces the 5 MB cap,
 * and allowlists PNG/JPEG/WebP/ICO — falling back to extension sniffing for
 * browsers that report an empty `file.type`. */
export function validateLogoFile(file: File): LogoValidationResult {
  const type = file.type.toLowerCase()
  const ext = extensionOf(file.name)

  if (type === 'image/svg+xml' || ext === 'svg') {
    return { ok: false, message: "SVG isn't supported yet — upload a PNG, JPEG, WebP, or ICO instead." }
  }

  const typeOk = type ? ACCEPTED_LOGO_MIME_TYPES.includes(type) : ACCEPTED_EXTENSIONS.includes(ext)
  if (!typeOk) {
    return { ok: false, message: "That file type isn't supported — upload a PNG, JPEG, WebP, or ICO instead." }
  }

  if (file.size > MAX_LOGO_BYTES) {
    return { ok: false, message: "Files over 5 MB aren't supported — try a smaller export of your logo." }
  }

  return { ok: true }
}
