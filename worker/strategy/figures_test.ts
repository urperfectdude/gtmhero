// Invented facts go, plan numbers stay. Run with: deno task --config worker/deno.json test
import { type FigureMode, knownFigures, removeFigures } from './figures.ts'

const known = knownFigures('Used by 120 salons since 2021. Plans start at $19 a month. 4 out of 5 groomers renew. Saves 30% of admin.\n11 to 100')
function all(mode: FigureMode, cases: (string | [string, string])[]) {
  const wrong = cases.flatMap((c) => {
    const [text, expected] = typeof c === 'string' ? [c, c] : c
    const got = removeFigures(text, known, mode)
    return got === expected ? [] : [`${mode}: ${text}\n  got      ${got}\n  expected ${expected}`]
  })
  if (wrong.length) throw new Error(wrong.join('\n'))
}

Deno.test('figures stated as facts become a blank, whatever the noun', () => {
  all('claim', [
    ['It is used by 10,000 groomers.', 'It is used by [your number] groomers.'],
    ['9 out of 10 groomers agree', '[your number] groomers agree'],
    ['1 in 3 owners quit', '[your number] owners quit'],
    ['Test a price of $500 a month', 'Test a price of [your number] a month'],
    ['Over 40,000 groomers work alone', 'Over [your number] groomers work alone'],
    ['10k+ vets switched last year', '[your number] vets switched last year'],
    ['Trusted by 45 studios', 'Trusted by [your number] studios'],
    ['One in three owners lose bookings', '[your number] owners lose bookings'],
    ['Two thirds of owners use paper', '[your number] of owners use paper'],
    ['Rated 4.8/5 by owners', 'Rated [your number] by owners'],
    ['Forty thousand groomers work alone', '[your number] groomers work alone'],
    ['We took 60 bookings a day', 'We took [your number] bookings a day'],
    ['They lose 35% of slots and work 3x faster', 'They lose [your number]% of slots and work [your number] faster'],
    ['Costs 900 dollars or USD 40', 'Costs [your number] or [your number]'],
    ['It earns $2 million a year', 'It earns [your number] a year'],
    ['In business for 12 years, founded in 2009', 'In business for [your number] years, founded in [your number]'],
    ['10,000 hours saved', '[your number] hours saved'],
    ['We helped 3 salons', 'We helped [your number] salons'],
    ['A 10,000-strong community', 'A [your number]-strong community'],
    ['Between 5,000 and 8,000 owners need this', 'Between [your number] owners need this'],
  ])
})

Deno.test('figures from the site or the answers stay', () => {
  all('claim', [
    'Used by 120 salons since 2021', 'From $19 a month', '4 out of 5 groomers renew', 'Four out of five groomers renew', '4 in 5 renew',
    'Saves 30% of admin', 'You have 11 to 100 customers',
  ])
  all('claim', [['It costs 120 dollars', 'It costs [your number]'], ['19% of owners', '[your number]% of owners']]) // same number, another claim
})

Deno.test('plan numbers in prose and drafts stay', () => {
  all('claim', [
    'Days 1 to 30', 'Days 1-30 and 31-60', 'Your 90-day plan', 'Message 10 groomers and ask how they handle no-shows. 60 minutes.',
    'Then ask your 5 best clients', 'Could I have 10 minutes this week?', 'Set it up in 15 minutes', 'Fits 5 hours a week',
    'Once 10 groomers use it every week', 'If 3 out of 10 reply, keep the message', 'Start with your first 10 groomers', 'Post 3 times a week',
    'Write 2 to 4 sentences', 'Keep it under 80 words', 'Three messages, 2 channels', 'A 3-step setup', 'Salons with 2 to 5 staff', 'Teams of 5 share one diary',
    '1. Write to one owner\n2. Follow up after 3 days', 'Open 24/7, B2B, 1:1 calls at 9am or 10 am', 'A 2 in 1 tool', 'In 2026, start small', 'The 80/20 rule',
    'Hi [customer name], see step 2', 'I am talking to 10 groomers this week', 'Reply with 1, 2 or 3', 'Would you pay for 1 seat?',
  ])
})

Deno.test('tasks and segments keep their counts, and still lose claims', () => {
  all('plan', [
    'Message 10 groomers', 'List 200 salons in one city', 'Ask 5 groomers who use paper what goes wrong', 'Solo groomers with 1 to 3 chairs',
    'Spend 30 minutes a day on 20 replies', 'Join 3 groups', 'Keep each post under 2,000 characters', 'Take 40 photos',
    ['Tell them it is used by 10,000 groomers', 'Tell them it is used by [your number] groomers'],
    ['Say it is trusted by 40 salons', 'Say it is trusted by [your number] salons'],
    ['Mention that 9 out of 10 groomers agree', 'Mention that [your number] groomers agree'],
    ['Say 500 groomers trust it', 'Say [your number] groomers trust it'],
    ['Reach the 40,000 groomers in the country', 'Reach the [your number] groomers in the country'],
    ['Spend $500 a month on ads', 'Spend [your number] a month on ads'],
  ])
})

Deno.test('targets and starting guesses stay as written', () => {
  all('target', [
    'Have 20 real conversations', '5 out of 10 say yes', '10 groomers use it every week', '1,000 visits a month', '$500 in sales', '20% reply',
    'Used by 5 salons every week', 'After 30 conversations with no second call',
    ['Become the tool used by 10,000 groomers', 'Become the tool used by [your number] groomers'],
  ])
})
