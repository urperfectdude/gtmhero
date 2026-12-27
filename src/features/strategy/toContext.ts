import { EMPTY_CONTEXT, type ContextContent } from '@/lib/types'
import type { TextContextKey } from '@/features/onboarding/contextFields'
import { UNDERSTOOD_FIELDS, type StrategyResult, type StrategyView } from './types'

/** Business details for onboarding, from a finished strategy. The visitor's corrections win. Colours,
 * logo and do's and don'ts stay empty: the strategy knows nothing about them. */
export function toContext(view: StrategyView & { result: StrategyResult }): { content: ContextContent; assumed: Set<TextContextKey> } {
  const { result } = view
  const { content, assumed } = draftContext(view, result.understood)
  content.key_messaging = result.positioning.messages.map((m) => m.message).join('; ')
  content.content_pillars = result.content_pillars.join(', ')
  return { content, assumed }
}

/** The same before the strategy is written, from what was read on the website. */
export function draftContext(view: StrategyView, understood: StrategyResult['understood']): { content: ContextContent; assumed: Set<TextContextKey> } {
  const { corrections } = view
  const content: ContextContent = {
    ...EMPTY_CONTEXT,
    website_url: view.website,
    social_links: view.social_links.join('\n'),
    competitors: corrections.competitors ?? understood.competitors.map((c) => c.text).join(', '),
  }
  const assumed = new Set<TextContextKey>()
  for (const field of UNDERSTOOD_FIELDS) {
    const fact = understood[field]
    content[field] = corrections[field] ?? fact.text
    if (corrections[field] === undefined && fact.source === 'assumption' && fact.text) assumed.add(field)
  }
  return { content, assumed }
}
