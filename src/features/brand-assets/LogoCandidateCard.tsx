import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { LogoCandidate } from './types'

const SOURCE_LABEL: Record<string, string> = {
  link_icon: "Found via your site's icon",
  og_image: 'Found via a page image',
  img_logo: 'Found via a logo image on your site',
}

/** Onboarding-only: preview of the single best-guess logo candidate
 * extract-website found, with keep/discard actions. Discard is purely
 * local — no re-fetch, no model call. */
export function LogoCandidateCard({
  candidate,
  onKeep,
  onDiscard,
  keeping,
}: {
  candidate: LogoCandidate
  onKeep: () => void
  onDiscard: () => void
  keeping: boolean
}) {
  return (
    <div className="flex items-center gap-4 rounded-md border border-line bg-canvas p-4">
      <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-line bg-white">
        <img src={candidate.previewDataUrl} alt="Extracted logo candidate" className="size-full object-contain" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">
          {SOURCE_LABEL[candidate.source] ?? 'Found on your site'}
        </p>
        <p className="mt-0.5 truncate text-xs text-muted">{candidate.sourceUrl}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={onKeep} loading={keeping} disabled={keeping}>
            <Check className="size-3.5" />
            Keep this logo
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDiscard} disabled={keeping}>
            <X className="size-3.5" />
            Discard
          </Button>
        </div>
      </div>
    </div>
  )
}
