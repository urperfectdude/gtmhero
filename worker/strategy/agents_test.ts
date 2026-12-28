import { checkProblems, checkProposal, proposalsBlock, scoutQuestions } from './agents.ts'
import type { Sources, UnderstandPart } from './check.ts'

const assert = (ok: unknown, what: string) => {
  if (!ok) throw new Error(what)
}
const fact = (text: string) => ({ text, source: 'site' as const })
const understand = {
  understood: {
    company_name: fact('PawBook'), industry: fact('Pet care'), business_description: fact('x'), offerings: fact('PawBook booking by text for groomers'),
    audience: fact('Dog groomers'), tone: fact('x'), usp: fact('x'), competitors: [],
  },
  specifics: [],
} as UnderstandPart
const sources: Sources = { website: 'https://pawbook.test', pages: [], visitorText: '', corrections: {} }

Deno.test('scouts: three different questions, never with the company name', () => {
  const questions = scoutQuestions(understand)
  assert(new Set(questions.map((q) => q.topic)).size === 3, 'three topics')
  assert(!questions.some((q) => /pawbook/i.test(q.question)), 'no company name')
})
Deno.test('proposal: links and invented figures are taken out, fit stays within 1 to 5', () => {
  const p = checkProposal({ customer: 'Mobile groomers', channel: 'Calls', why: 'They need it. See https://evil.test/x', first_move: 'Call one', risk: 'x', fit: 99 }, 'Direct', sources)
  assert(p?.fit === 5 && !JSON.stringify(p).includes('evil'), JSON.stringify(p))
})
Deno.test('proposal: half an answer is no proposal', () => {
  assert(checkProposal({ customer: 'Mobile groomers' }, 'Direct', sources) === null, 'null')
  assert(checkProposal('nonsense', 'Direct', sources) === null, 'null')
})
Deno.test('without proposals the lead gets the same prompt as before', () => {
  assert(proposalsBlock(undefined) === '' && proposalsBlock({ proposals: [] }) === '', 'empty')
})
Deno.test('problems: at most three, each with a fix', () => {
  const one = { problem: 'Too much work', fix: 'Do less' }
  assert(checkProblems({ problems: [one, { problem: 'x' }, one, one, one] }, sources).length === 3, 'three')
  assert(checkProblems({}, sources).length === 0, 'none')
})
