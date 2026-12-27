import type { FocusPart, UnderstandPart } from './check.ts'
import { confirmUrl, researchQuestions } from './research.ts'

const assertEquals = (got: unknown, want: unknown) => {
  if (got !== want) throw new Error(`got ${got}, want ${want}`)
}
const answer = { text: 'Apollo (apollo.io) and Cal.com are popular. Notion works too.', sources: [{ url: 'https://www.notion.com/pricing?x=1', title: '' }] }
const closed = () => Promise.resolve(null)
const says = (text: string) => () => Promise.resolve(text)

Deno.test('confirmUrl: a named address in the answer needs no visit', async () => {
  assertEquals(await confirmUrl('Apollo', 'apollo.io', answer, closed), 'https://apollo.io/')
  assertEquals(await confirmUrl('Cal.com', 'http://cal.com', answer, closed), 'https://cal.com/')
})
Deno.test('confirmUrl: an address the answer never gave is refused, even if it would open', async () => {
  assertEquals(await confirmUrl('Apollo', 'apollo.dev', answer, says('Apollo')), null)
})
Deno.test('confirmUrl: another name is only linked when its page shows it', async () => {
  assertEquals(await confirmUrl('Startup Forum', 'https://www.notion.com/pricing', answer, says('Welcome to Startup Forum')), 'https://www.notion.com/pricing')
  assertEquals(await confirmUrl('Startup Forum', 'https://www.notion.com/pricing', answer, closed), null)
})
Deno.test('confirmUrl: odd addresses are refused', async () => {
  for (const bad of ['', 'javascript:alert(1)', 'https://a:b@apollo.io', 'https://apollo.io:8443', 'localhost']) {
    assertEquals(await confirmUrl('Apollo', bad, answer, says('Apollo')), null)
  }
})

Deno.test('research questions never carry the company name', () => {
  const understand = { understood: { company_name: { text: 'PawBook (UK)' }, offerings: { text: 'pawbook (uk) reminders' }, competitors: [] } } as unknown as UnderstandPart
  const asked = researchQuestions(understand, { segment: { name: 'groomers' } } as FocusPart)
  assertEquals(asked.length, 4)
  assertEquals(asked.some((q) => /pawbook/i.test(q.question)), false)
})
