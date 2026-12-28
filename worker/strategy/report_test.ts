import { allows, names } from './report.ts'
import { type SearchReport, visibilityScore } from './shape.ts'

const same = (got: unknown, want: unknown, what: string) => {
  if (got !== want) throw new Error(`${what}: got ${got}, want ${want}`)
}

Deno.test('names: finds a company, not a common word or a link', () => {
  same(names('Try **PawBook** first.', 'PawBook'), true, 'plain')
  same(names('Try Paw Book first.', 'Paw-Book'), true, 'punctuation')
  same(names('try pawbook', 'PawBook'), true, 'inner capital ignores case')
  same(names('Sit on a bench.', 'Bench'), false, 'common word')
  same(names('Bench does your books.', 'bench'), true, 'written as a name')
  same(names('Benchmark tools', 'Bench'), false, 'part of a word')
  same(names('See [this](https://pawbook.com/x).', 'PawBook'), false, 'only in a link')
  same(names('PawBook is good', 'pawbook.com'), true, 'site address as the name')
  same(names('Acme Tools is good', 'Acme Tools Inc.'), true, 'legal form')
  same(names('anything', ''), false, 'empty')
})

Deno.test('robots.txt: own group first, then everyone', () => {
  same(allows('', 'OAI-SearchBot'), true, 'empty')
  same(allows('User-agent: *\nDisallow: /', 'OAI-SearchBot'), false, 'all blocked')
  same(allows('User-agent: *\nDisallow: /admin', 'OAI-SearchBot'), true, 'only a folder')
  same(allows('User-agent: *\nDisallow:', 'OAI-SearchBot'), true, 'empty rule allows')
  same(allows('User-agent: *\nDisallow: /\n\nUser-agent: oai-searchbot\nAllow: /', 'OAI-SearchBot'), true, 'own group wins')
  same(allows('User-agent: GPTBot\nUser-agent: OAI-SearchBot\nDisallow: / # no', 'OAI-SearchBot'), false, 'shared group and comment')
  same(allows('User-agent: GPTBot\nDisallow: /', 'OAI-SearchBot'), true, 'training bot is separate')
  same(allows('User-agent: *\r\nDisallow: /\r\nAllow: /', 'Googlebot'), true, 'allow wins a tie')
})

Deno.test('visibility score: adds up, and leaves out what was not checked', () => {
  const report = (named: number, answered: number, allowed: (boolean | null)[], own: boolean, reviewed = true) => ({
    recommend: { questions: [0, 1, 2, 3, 4].map((i) => ({ named: i < named, on_site: i < answered ? 'x' : null })) },
    site: { bots: allowed.map((a) => ({ allowed: a })), fixes: reviewed ? [{}] : [] },
    trust: { sources: [{ own }] },
  }) as unknown as SearchReport
  const yes = [true, true, true, true]
  same(visibilityScore(report(5, 5, yes, true))?.score, 100, 'everything')
  same(visibilityScore(report(0, 0, [false, false, false, false], false))?.score, 0, 'nothing')
  same(visibilityScore(report(1, 1, yes, false))?.score, 33, '8 + 5 + 20')
  same(visibilityScore(report(5, 0, [null, null, null, null], true, false))?.score, 100, 'unknown parts do not count against it')
  same(visibilityScore({ ...report(0, 0, yes, false), recommend: null })?.score, undefined, 'no score when AI was not asked')
})
