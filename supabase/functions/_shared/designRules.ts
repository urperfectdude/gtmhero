// visual-style-presets: design-quality rules shared by generate-wireframe and the image job (_shared/imageCore.ts),
// plus a deterministic (no API call) copy-budget checker. Over-budget copy is never silent:
// generate-wireframe stores the violations in item_generations.copy_warnings.
import type { VisualStyle } from './visualStyles.ts'

export const COPY_BUDGET = { headline: 8, subline: 14, cta: 5 }
const WORDMARK_ALLOWANCE = 3 // company name as plain text when no logo exists

const WORD = /[\p{L}\p{N}]/u

/** Whitespace-separated tokens that contain at least one letter or digit. */
export function countWords(text: string): number {
  return text.split(/\s+/).filter((t) => WORD.test(t)).length
}

/** Words of literal on-image copy in an ASCII wireframe: borders and [BRACKETED] zones excluded. */
export function literalWordCount(ascii: string): number {
  let depth = 0
  let words = 0
  for (const raw of ascii.split('\n')) {
    if (/^\s*[+|][-+=|\s]*$/.test(raw)) continue
    const line = raw.replace(/^\s*\|/, '').replace(/\|\s*$/, '')
    let kept = ''
    for (const ch of line) {
      if (ch === '[') depth++
      else if (ch === ']') depth = Math.max(0, depth - 1)
      else if (depth === 0) kept += ch
    }
    words += countWords(kept)
  }
  return words
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/** Human-readable copy-budget violations for one wireframe slide ([] = within budget). */
export function checkCopyBudget(copy: unknown, ascii: string, style: VisualStyle): string[] {
  const warnings: string[] = []
  if (copy && typeof copy === 'object' && !Array.isArray(copy)) {
    const c = copy as Record<string, unknown>
    const fields: [string, string, number][] = [
      ['Headline', str(c.headline), COPY_BUDGET.headline],
      ['Subline', str(c.subline), COPY_BUDGET.subline],
      ['CTA', str(c.cta), COPY_BUDGET.cta],
    ]
    for (const [label, text, max] of fields) {
      const n = countWords(text)
      if (n > max) warnings.push(`${label} is ${n} words (max ${max}).`)
    }
    const highlights = Array.isArray(c.highlight_words)
      ? c.highlight_words.filter((w) => typeof w === 'string' && w.trim())
      : []
    if (!style.usesHighlight && highlights.length > 0) {
      warnings.push('Highlighting is not used in this style.')
    } else if (highlights.length > 2) {
      warnings.push(`${highlights.length} highlighted words (max 2).`)
    }
  } else {
    warnings.push('On-image copy was not reported; check it manually.')
  }
  const limit =
    COPY_BUDGET.headline + COPY_BUDGET.subline + COPY_BUDGET.cta + WORDMARK_ALLOWANCE + style.extraLiteralWords
  const literal = literalWordCount(ascii)
  if (literal > limit) {
    warnings.push(`Wireframe has ${literal} words of on-image text (max ${limit} for ${style.name}).`)
  }
  return warnings
}

const STOPWORDS = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'for', 'in', 'on', 'at', 'by', 'with'])

/** Deterministic trim of AI-suggested headline/cta to the word budget (generate-calendar fallback). */
export function fitToBudget(text: string, max: number): string {
  if (countWords(text) <= max) return text
  const tokens = text.trim().split(/\s+/)
  // Index (exclusive) just past the max-th counted word.
  let counted = 0
  let end = tokens.length
  for (let i = 0; i < tokens.length; i++) {
    if (WORD.test(tokens[i])) counted++
    if (counted === max) {
      end = i + 1
      break
    }
  }
  const head = tokens.slice(0, end)
  let cut = -1
  for (let i = head.length - 1; i >= 0; i--) {
    if (/[:,.?!]$/.test(head[i])) {
      cut = i + 1
      break
    }
  }
  let kept = cut > 0 ? head.slice(0, cut) : head
  if (cut <= 0) {
    while (kept.length > 1 && STOPWORDS.has(kept[kept.length - 1].toLowerCase().replace(/[^\p{L}]/gu, ''))) {
      kept = kept.slice(0, -1)
    }
  }
  return kept.join(' ').replace(/[^\p{L}\p{N}?!]+$/u, '')
}

export const DESIGN_RULES_WIREFRAME = (style: VisualStyle): string => `DESIGN QUALITY RULES (mandatory for every style):
1. Copy budget for on-image text: headline at most 8 words; optional subline at most 14 words; optional CTA at most 5 words. No other marketing copy: no feature lists, no descriptions, no extra taglines, no website, no handle, no hashtags. The caption carries the detail, not the image.
2. No bullet points, checklists or numbered lists on the image.
3. The logo appears exactly once, as [LOGO], small, at this position: ${style.logoPlacement}. No header bar, no footer bar, no repeated logo, handle or URL.
4. Exactly one focal visual. Everything else supports it or is empty space.
5. Generous whitespace: at least a third of the canvas stays empty or quiet background. Show it with empty rows.
6. Clear hierarchy: headline dominant, subline clearly secondary, CTA smallest.
7. ${
  style.usesHighlight
    ? 'Highlight 1 or 2 headline words in a brand color (list them in copy.highlight_words). Never more than 2.'
    : 'This style does not highlight headline words: copy.highlight_words must be [].'
}
8. ${
  style.extraLiteralWords > 0
    ? `Decorative text allowed by this style (labels, handwritten notes): at most ${style.extraLiteralWords} words in total, never marketing copy.`
    : 'No decorative text beyond the headline, subline and CTA.'
}
Before answering, count the words in your headline, subline and CTA and shorten anything over budget.`

export const DESIGN_RULES_IMAGE = `DESIGN QUALITY (mandatory):
- Render only the on-image text given above: the headline, the optional subline, the optional CTA, and any tiny decorative labels the style allows. Add no other words: no extra taglines, feature lists, bullet points, checklists, body paragraphs, URLs, handles or hashtags. Text in UI cards, stamps or labels is 1 to 4 words.
- The logo appears exactly once, small, where the wireframe or style places it. No header bar, no footer bar, no second logo, no repeated brand name.
- Exactly one focal visual. Everything else is quiet background or empty space; keep at least a third of the canvas calm and uncluttered.
- Strong hierarchy: headline dominant, subline clearly smaller, CTA smallest. All text perfectly legible, correctly spelled, with comfortable margins from every edge.
- Professional, design-led finish: consistent alignment and spacing, no clip art, no placeholder or lorem ipsum text, no watermarks.`
