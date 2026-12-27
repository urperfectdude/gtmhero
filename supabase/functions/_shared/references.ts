// post-asset-requests: AI-proposed "real image" requests on single-graphic wireframes, and the
// item-scoped uploads (item_reference_images + private post-references bucket) that satisfy them
// and are passed to gpt-image as reference images after the brand logo.
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { type ReferenceImage, stripDashes } from './openai.ts'

export const MAX_AI_REQUESTS = 3
export const MAX_USER_ADDED = 2
export const MAX_ITEM_REFERENCES = 5
export const REFERENCE_TYPES = ['image/png', 'image/jpeg', 'image/webp']

// Keep identical to AssetRequest in src/lib/types.ts.
export interface AssetRequest {
  id: string
  label: string
  detail: string | null
  zone: string | null // bracket-zone name in the wireframe, e.g. "VISUAL"
}

export interface LoadedReference {
  image: ReferenceImage
  label: string
  detail: string | null
  zone: string | null
  requestId: string | null
}

function clean(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = stripDashes(value).replace(/\s+/g, ' ').trim().slice(0, max).trim()
  return text || null
}

// Any run of qualifiers, e.g. "Logo", "Our brand logo", "The company's logo". Third-party logos stay.
const BRAND_LOGO_LABEL = /^\s*(the\s+)?((brand|company|our|brand's|company's)\s+)*logo\s*$/i

/** Validates and sanitizes the model's asset_requests: drops malformed entries, brand-logo
 * requests (the logo is supplied automatically) and duplicates (including labels of uploads the
 * item already has), mints server-side ids, and caps the list at `max`. */
export function normalizeAssetRequests(
  raw: unknown,
  existingLabels: string[],
  max: number,
  companyName?: string | null,
): AssetRequest[] {
  if (!Array.isArray(raw) || max <= 0) return []
  const company = companyName?.trim().toLowerCase() ?? ''
  const seen = new Set(existingLabels.map((l) => l.trim().toLowerCase()))
  const out: AssetRequest[] = []
  for (const entry of raw) {
    if (out.length >= max) break
    if (!entry || typeof entry !== 'object') continue
    const r = entry as Record<string, unknown>
    const label = clean(r.label, 60)
    if (!label) continue
    const lower = label.toLowerCase()
    if (BRAND_LOGO_LABEL.test(label)) continue
    if (company && lower.includes('logo') && lower.includes(company)) continue
    if (seen.has(lower)) continue
    seen.add(lower)
    const zoneRaw = clean(r.zone, 80)
    const zone = zoneRaw
      ? zoneRaw.replace(/^\[\s*/, '').replace(/\s*\]$/, '').replace(/\s*:\s*$/, '').trim().slice(0, 60) || null
      : null
    out.push({ id: crypto.randomUUID(), label, detail: clean(r.detail, 140), zone })
  }
  return out
}

const EXTENSION: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const OBJECT_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|webp)$/

/** True only for the exact `<userId>/<itemId>/<uuid>.<png|jpg|jpeg|webp>` shape the app writes
 * (mirrors the item_reference_images_storage_path_shape CHECK). Every service-role read or delete
 * of a post-references path must pass this first: a prefix check alone is bypassable with `../`. */
export function isOwnReferencePath(userId: string, itemId: string, path: string): boolean {
  if (!UUID.test(userId) || !UUID.test(itemId)) return false
  const parts = path.split('/')
  return parts.length === 3 && parts[0] === userId && parts[1] === itemId && OBJECT_NAME.test(parts[2])
}

/** Loads the item's uploads as reference images. The caller must already have ownership-checked
 * the item; the user_id filter and exact path-shape check are a second guard. A missing object or read
 * error skips that upload (with a warning) and never fails the render. */
export async function loadItemReferences(
  admin: SupabaseClient,
  userId: string,
  itemId: string,
): Promise<LoadedReference[]> {
  const { data: rows, error } = await admin
    .from('item_reference_images')
    .select('storage_path, mime_type, label, detail, zone, request_id')
    .eq('item_id', itemId)
    .eq('user_id', userId)
    .order('created_at')
    .limit(MAX_ITEM_REFERENCES)
  if (error) {
    console.warn('item_reference_images read failed, continuing without uploads', error.message)
    return []
  }

  const out: LoadedReference[] = []
  for (const row of rows ?? []) {
    if (!isOwnReferencePath(userId, itemId, row.storage_path) || !REFERENCE_TYPES.includes(row.mime_type)) {
      console.warn('Skipping reference image with unexpected storage path or type')
      continue
    }
    try {
      const { data: blob, error: dlError } = await admin.storage.from('post-references').download(row.storage_path)
      if (dlError || !blob) throw dlError ?? new Error('empty download')
      out.push({
        image: {
          bytes: new Uint8Array(await blob.arrayBuffer()),
          mimeType: row.mime_type,
          // Never send the user's original filename to OpenAI.
          filename: `reference-${out.length + 1}.${EXTENSION[row.mime_type]}`,
        },
        label: row.label,
        detail: row.detail,
        zone: row.zone,
        requestId: row.request_id,
      })
    } catch (e) {
      console.warn(`Skipping reference image ${row.storage_path}:`, e instanceof Error ? e.message : e)
    }
  }
  return out
}

/** Labelled reference block for the image prompt. Empty string when there are no uploads, so
 * prompts stay byte-identical to the pre-feature ones. */
export function referenceImagesPrompt(
  hasLogo: boolean,
  refs: LoadedReference[],
  currentRequests: AssetRequest[],
): string {
  if (refs.length === 0) return ''
  const lines = ['REFERENCE IMAGES (attached in this order):']
  let n = 1
  if (hasLogo) lines.push(`- Image ${n++}: the official brand logo (see LOGO below).`)
  for (const ref of refs) {
    const zone = currentRequests.find((r) => r.id === ref.requestId)?.zone ?? ref.zone
    const name = ref.detail ? `${ref.label} (${ref.detail})` : ref.label
    const where = zone
      ? `Place it in the [${zone}] zone.`
      : `Place it where the layout calls for "${ref.label}", or wherever supporting imagery fits best.`
    lines.push(`- Image ${n++}: ${name}. Real image supplied by the brand. ${where}`)
  }
  lines.push(
    'Use every supplied reference image as real imagery: keep its content recognizable and faithful (you may scale it, crop it to fit its zone, or frame it, e.g. a screenshot inside a phone mockup). Do not redraw it, do not invent a substitute for it, and do not render its label as text.',
  )
  return lines.join('\n')
}
