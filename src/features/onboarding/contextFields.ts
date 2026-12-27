import type { ContextContent } from '@/lib/types'

/** Text-valued ContextContent keys only. brand_colors_hex and visual_styles are string[] and are
 * edited via ColorSwatches / BrandStylesField instead, never through this generic field list. */
export type TextContextKey = Exclude<keyof ContextContent, 'brand_colors_hex' | 'visual_styles'>

export interface ContextField {
  key: TextContextKey
  label: string
  hint: string
  multiline?: boolean
  /** Needed before onboarding can finish. */
  required?: boolean
}

export const CONTEXT_FIELD_GROUPS: { title: string; fields: ContextField[] }[] = [
  {
    title: 'Company',
    fields: [
      { key: 'company_name', label: 'Company name', hint: 'Your brand or company name', required: true },
      { key: 'website_url', label: 'Website URL', hint: 'e.g. https://example.com' },
      { key: 'industry', label: 'Industry', hint: 'e.g. B2B SaaS, fitness coaching, specialty coffee', required: true },
      { key: 'business_description', label: 'Business description', hint: 'What do you do, for whom, and what makes you different?', multiline: true, required: true },
    ],
  },
  {
    title: 'Audience and offer',
    fields: [
      { key: 'audience', label: 'Target audience', hint: 'Who should these posts reach?', multiline: true, required: true },
      { key: 'offerings', label: 'Products / offerings', hint: 'What can posts promote?', multiline: true, required: true },
      { key: 'usp', label: 'Unique selling proposition', hint: 'The one thing that sets you apart' },
      { key: 'competitors', label: 'Competitors', hint: 'Who else is your audience comparing you to?', multiline: true },
    ],
  },
  {
    title: 'Voice and messaging',
    fields: [
      { key: 'tone', label: 'Tone of voice', hint: 'e.g. friendly expert, bold, playful, no corporate jargon', required: true },
      { key: 'key_messaging', label: 'Key messaging', hint: 'Recurring taglines or phrases, comma-separated', multiline: true },
      { key: 'content_pillars', label: 'Content pillars', hint: 'Topics to post about, comma-separated' },
      { key: 'dos_and_donts', label: "Do's and don'ts", hint: 'Anything the AI must always or never do', multiline: true },
    ],
  },
  {
    title: 'Brand look',
    fields: [
      { key: 'brand_colors', label: 'Brand colors & visual style', hint: 'e.g. deep violet + white, minimal, rounded shapes' },
    ],
  },
  {
    title: 'Channels and past content',
    fields: [
      { key: 'social_links', label: 'Social media links', hint: 'One profile URL per line, used as context only for now', multiline: true },
      { key: 'posting_frequency', label: 'Posting frequency', hint: 'Usually filled by CSV import: e.g. 3x/week, mostly Tue/Thu/Sat mornings' },
      { key: 'historical_style_notes', label: 'Historical style notes', hint: 'Usually filled by CSV import: voice/style observed in past captions', multiline: true },
      { key: 'historical_topics', label: 'Historical topics', hint: 'Usually filled by CSV import: recurring topic clusters/campaigns', multiline: true },
      { key: 'historical_ctas', label: 'Historical CTAs', hint: 'Usually filled by CSV import: common calls to action observed', multiline: true },
      { key: 'seasonality_notes', label: 'Seasonality notes', hint: 'Usually filled by CSV import: timing/seasonal patterns', multiline: true },
    ],
  },
]
