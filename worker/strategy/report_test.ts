import { allows, names } from './report.ts'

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
