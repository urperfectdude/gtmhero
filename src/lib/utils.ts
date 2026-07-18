import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Browser-side "save blob as file" helper, shared by every download button
 * (image PNG/ZIP downloads, carousel .txt download). */
export function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'post'
}

/** Prepends https:// when the scheme is missing, then validates shape. */
export function normalizeUrl(raw: string): string | null {
  let value = raw.trim()
  if (!value) return null
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!url.hostname.includes('.')) return null
    return url.href
  } catch {
    return null
  }
}

// The landing page stashes the visitor's website here so the onboarding wizard
// can prefill it after signup (localStorage because email confirmation happens
// in between, so router state wouldn't survive).
const LANDING_WEBSITE_KEY = 'gtmhero.landing_website'

export function stashLandingWebsite(url: string) {
  try {
    localStorage.setItem(LANDING_WEBSITE_KEY, url)
  } catch {
    // Storage unavailable (private mode); the wizard just starts blank.
  }
}

export function takeLandingWebsite(): string {
  try {
    const url = localStorage.getItem(LANDING_WEBSITE_KEY) ?? ''
    if (url) localStorage.removeItem(LANDING_WEBSITE_KEY)
    return url
  } catch {
    return ''
  }
}
