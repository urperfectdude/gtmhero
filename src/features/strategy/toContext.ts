import { EMPTY_CONTEXT, type ContextContent } from '@/lib/types'
import type { TextContextKey } from '@/features/onboarding/contextFields'
import { UNDERSTOOD_FIELDS, type StrategyResult, type StrategyView } from './types'

/** Business details for onboarding, from a finished strategy. The visitor's corrections win. Colours,
 * logo and do's and don'ts stay empty: the strategy knows nothing about them. */
export function toContext(view: StrategyView & { result: StrategyResult }): { content: ContextContent; assumed: Set<TextContextKey> } {
  const { result, corrections } = view
  const content: ContextContent = {
    ...EMPTY_CONTEXT,
    website_url: view.website,
    social_links: view.social_links.join('\n'),
    key_messaging: result.positioning.messages.map((m) => m.message).join('; '),
    content_pillars: result.content_pillars.join(', '),
    competitors: corrections.competitors ?? result.understood.competitors.map((c) => c.text).join(', '),
  }
  const assumed = new Set<TextContextKey>()
  for (const field of UNDERSTOOD_FIELDS) {
    const fact = result.understood[field]
    content[field] = corrections[field] ?? fact.text
    if (corrections[field] === undefined && fact.source === 'assumption' && fact.text) assumed.add(field)
  }
  return { content, assumed }
}
