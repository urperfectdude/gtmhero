// Client-side CSV parsing/aggregation for the "import past content" feature.
// Pure functions only — no React/Supabase imports — so this can be exercised
// from a scratch script. The Edge Function (analyze-csv-import) never sees
// raw rows, only the bounded CsvAggregate this module produces.
import Papa from 'papaparse'
import { parse as parseDateFns, isValid, getISOWeek, getISOWeekYear, format } from 'date-fns'

export const MAX_FILE_BYTES = 5 * 1024 * 1024
export const MAX_ROWS = 20_000

export type CsvImportErrorKind = 'size' | 'encoding' | 'no-columns' | 'too-many-rows'

export class CsvImportError extends Error {
  kind: CsvImportErrorKind
  constructor(kind: CsvImportErrorKind, message: string) {
    super(message)
    this.name = 'CsvImportError'
    this.kind = kind
  }
}

export type CanonicalColumn =
  | 'date'
  | 'platform'
  | 'title'
  | 'caption'
  | 'cta'
  | 'topic'
  | 'hashtags'
  | 'performance'

// Normalized (lowercase, non-alnum stripped) alias lists per canonical column.
const ALIASES: Record<CanonicalColumn, string[]> = {
  date: ['date', 'postedon', 'publishdate', 'posteddate', 'datetime'],
  platform: ['platform', 'channel'],
  title: ['contenttitle', 'title', 'postname', 'headline'],
  caption: ['caption', 'copy', 'posttext', 'content', 'description'],
  cta: ['cta', 'calltoaction'],
  topic: ['topic', 'theme', 'category'],
  hashtags: ['hashtags', 'tags'],
  performance: ['performance', 'engagement', 'likes', 'views', 'clicks'],
}

export interface NormalizedRow {
  date: Date | null
  rawDate: string
  platform: string
  title: string
  caption: string
  cta: string
  topic: string
  hashtags: string[]
  performance: number | null
}

export interface CsvAggregate {
  total_rows: number
  row_count: number // usable rows (rows.length)
  skipped_row_count: number
  date_range: { earliest: string; latest: string } | null
  weekday_histogram: Record<string, number> // 'Mon'..'Sun', only over rows with a date
  posts_per_week_estimate: number | null // rows-with-date / distinct ISO weeks spanned
  platform_counts: Record<string, number>
  topic_counts: Record<string, number> // top 20 by frequency
  hashtag_counts: Record<string, number> // top 30 by frequency
  cta_samples: string[] // up to 20 distinct, most frequent first
  caption_samples: string[] // up to 25, stratified across date range (or random), truncated
  month_histogram: Record<string, number> // 'Jan'..'Dec', only over rows with a date
  performance_present: boolean
  top_topics_by_performance: { topic: string; avg_performance: number }[] | null
}

/** Reads a File/Blob as text: strips a UTF-8 BOM if present, decodes UTF-8,
 * falling back to Windows-1252 (common for Excel exports) on invalid UTF-8. */
export async function readFileText(file: Blob): Promise<{ text: string; encodingNote?: string }> {
  const buf = await file.arrayBuffer()
  let bytes = new Uint8Array(buf)
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    bytes = bytes.slice(3)
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (!text) throw new CsvImportError('encoding', "This file appears to be empty or couldn't be read.")
    return { text }
  } catch (err) {
    if (err instanceof CsvImportError) throw err
    try {
      const text = new TextDecoder('windows-1252').decode(bytes)
      if (!text) throw new Error('empty')
      return {
        text,
        encodingNote:
          "This file wasn't UTF-8 — we decoded it as Windows-1252, common for Excel exports. Check special characters below.",
      }
    } catch {
      throw new CsvImportError('encoding', "We couldn't read this file's encoding.")
    }
  }
}

/** Delimiter-tolerant row splitting (comma/semicolon/tab auto-detected). */
export function sniffAndParse(text: string): Papa.ParseResult<Record<string, string>> {
  return Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: true,
    delimitersToGuess: [',', ';', '\t'],
  })
}

function normalizeHeader(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** Matches normalized headers against ALIASES; first field to match a
 * canonical column wins. Unmatched headers are simply absent from the map. */
export function mapHeaders(fields: string[]): Partial<Record<CanonicalColumn, string>> {
  const map: Partial<Record<CanonicalColumn, string>> = {}
  const normalized = fields.map((field) => ({ field, norm: normalizeHeader(field) }))
  for (const column of Object.keys(ALIASES) as CanonicalColumn[]) {
    const aliases = ALIASES[column]
    const match = normalized.find((f) => aliases.includes(f.norm))
    if (match) map[column] = match.field
  }
  return map
}

const DATE_FORMATS = ['M/d/yy', 'M/d/yyyy', 'd/M/yyyy', 'MMMM d, yyyy', 'MMM d, yyyy', 'yyyy/MM/dd']
const ISO_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?/

function plausibleYear(d: Date): boolean {
  return isValid(d) && d.getFullYear() >= 2000 && d.getFullYear() <= 2100
}

/** Tries ISO first, then a fixed list of common formats. Returns null (not a
 * throw) for unparseable dates — those rows are kept, just excluded from
 * date-dependent aggregates. */
export function parseDate(raw: string): Date | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (ISO_RE.test(trimmed)) {
    const d = new Date(trimmed)
    if (plausibleYear(d)) return d
  }
  for (const fmt of DATE_FORMATS) {
    const d = parseDateFns(trimmed, fmt, new Date())
    if (plausibleYear(d)) return d
  }
  return null
}

function parseNumber(raw: string): number | null {
  const cleaned = raw.replace(/[^0-9.-]/g, '')
  if (!cleaned) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

export function normalizeRows(
  result: Papa.ParseResult<Record<string, string>>,
  headerMap: Partial<Record<CanonicalColumn, string>>,
): { rows: NormalizedRow[]; skippedCount: number; totalCount: number } {
  const rows: NormalizedRow[] = []
  let skippedCount = 0
  const totalCount = result.data.length

  const get = (raw: Record<string, string>, column: CanonicalColumn): string => {
    const field = headerMap[column]
    return field ? (raw[field] ?? '').trim() : ''
  }

  for (const raw of result.data) {
    const rawDate = get(raw, 'date')
    const platform = get(raw, 'platform')
    const title = get(raw, 'title')
    const caption = get(raw, 'caption')
    const cta = get(raw, 'cta')
    const topic = get(raw, 'topic')
    const hashtagsRaw = get(raw, 'hashtags')
    const performanceRaw = get(raw, 'performance')

    const allEmpty =
      !rawDate && !platform && !title && !caption && !cta && !topic && !hashtagsRaw && !performanceRaw
    if (allEmpty) {
      skippedCount++
      continue
    }

    const date = rawDate ? parseDate(rawDate) : null
    const hashtags = hashtagsRaw
      ? hashtagsRaw
          .split(/[\s,]+/)
          .map((h) => h.replace(/^#/, '').trim())
          .filter(Boolean)
      : []
    const performance = performanceRaw ? parseNumber(performanceRaw) : null

    rows.push({ date, rawDate, platform, title, caption, cta, topic, hashtags, performance })
  }

  return { rows, skippedCount, totalCount }
}

function countBy(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const v of values) {
    if (!v) continue
    counts[v] = (counts[v] ?? 0) + 1
  }
  return counts
}

function topNRecord(counts: Record<string, number>, n: number): Record<string, number> {
  return Object.fromEntries(
    Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, n),
  )
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) + '…' : value
}

function evenlySpaced<T>(arr: T[], n: number): T[] {
  if (arr.length <= n) return arr
  const result: T[] = []
  const step = arr.length / n
  for (let i = 0; i < n; i++) {
    result.push(arr[Math.floor(i * step)])
  }
  return result
}

function randomSample<T>(arr: T[], n: number): T[] {
  if (arr.length <= n) return arr
  const copy = [...arr]
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(Math.random() * (copy.length - i))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy.slice(0, n)
}

function sampleCaptions(rows: NormalizedRow[], max = 25): string[] {
  const withCaption = rows.filter((r) => r.caption)
  if (withCaption.length === 0) return []
  const withDates = withCaption.filter((r) => r.date)
  let selected: NormalizedRow[]
  if (withDates.length === 0) {
    selected = randomSample(withCaption, max)
  } else if (withDates.length >= max) {
    const sorted = [...withDates].sort((a, b) => a.date!.getTime() - b.date!.getTime())
    selected = evenlySpaced(sorted, max)
  } else {
    const sorted = [...withDates].sort((a, b) => a.date!.getTime() - b.date!.getTime())
    const rest = withCaption.filter((r) => !r.date)
    selected = [...sorted, ...randomSample(rest, max - sorted.length)]
  }
  return selected.map((r) => truncate(r.caption, 300))
}

function ctaSamples(rows: NormalizedRow[], max = 20): string[] {
  const counts = countBy(rows.map((r) => r.cta))
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([cta]) => cta)
}

function topTopicsByPerformance(rows: NormalizedRow[]): { topic: string; avg_performance: number }[] {
  const sums: Record<string, { sum: number; count: number }> = {}
  for (const r of rows) {
    if (!r.topic || r.performance == null) continue
    const s = sums[r.topic] ?? { sum: 0, count: 0 }
    s.sum += r.performance
    s.count += 1
    sums[r.topic] = s
  }
  return Object.entries(sums)
    .map(([topic, { sum, count }]) => ({ topic, avg_performance: Math.round((sum / count) * 100) / 100 }))
    .sort((a, b) => b.avg_performance - a.avg_performance)
    .slice(0, 10)
}

/** Builds the bounded structured summary sent to the Edge Function — capped
 * regardless of whether the file has 50 or 20,000 rows. */
export function buildAggregate(
  rows: NormalizedRow[],
  totalCount: number,
  skippedCount: number,
): CsvAggregate {
  const dated = rows.filter((r): r is NormalizedRow & { date: Date } => r.date !== null)

  let dateRange: { earliest: string; latest: string } | null = null
  const weekdayHistogram: Record<string, number> = {}
  const monthHistogram: Record<string, number> = {}
  const weekKeys = new Set<string>()

  if (dated.length > 0) {
    let earliest = dated[0].date
    let latest = dated[0].date
    for (const r of dated) {
      if (r.date < earliest) earliest = r.date
      if (r.date > latest) latest = r.date
      const weekday = format(r.date, 'EEE')
      weekdayHistogram[weekday] = (weekdayHistogram[weekday] ?? 0) + 1
      const month = format(r.date, 'MMM')
      monthHistogram[month] = (monthHistogram[month] ?? 0) + 1
      weekKeys.add(`${getISOWeekYear(r.date)}-${getISOWeek(r.date)}`)
    }
    dateRange = { earliest: earliest.toISOString(), latest: latest.toISOString() }
  }

  const postsPerWeekEstimate = weekKeys.size > 0 ? dated.length / weekKeys.size : null

  const performancePresent = rows.some((r) => r.performance !== null)

  return {
    total_rows: totalCount,
    row_count: rows.length,
    skipped_row_count: skippedCount,
    date_range: dateRange,
    weekday_histogram: weekdayHistogram,
    posts_per_week_estimate: postsPerWeekEstimate,
    platform_counts: countBy(rows.map((r) => r.platform)),
    topic_counts: topNRecord(countBy(rows.map((r) => r.topic)), 20),
    hashtag_counts: topNRecord(countBy(rows.flatMap((r) => r.hashtags)), 30),
    cta_samples: ctaSamples(rows),
    caption_samples: sampleCaptions(rows),
    month_histogram: monthHistogram,
    performance_present: performancePresent,
    top_topics_by_performance: performancePresent ? topTopicsByPerformance(rows) : null,
  }
}

const NO_COLUMNS_MESSAGE =
  "We couldn't find recognizable content-calendar columns in this file. Expected at least one of: date, platform, title, caption, CTA, topic, or hashtags."

/** Orchestrates the full client-side pipeline: size cap -> read -> parse ->
 * header mapping -> row-count cap -> normalize -> aggregate. Throws
 * CsvImportError with a user-facing message for every failure mode. */
export async function parseAndAggregate(
  file: Blob | File,
): Promise<{ aggregate: CsvAggregate; encodingNote?: string }> {
  if (file.size > MAX_FILE_BYTES) {
    throw new CsvImportError(
      'size',
      'Files over 5 MB aren’t supported yet — try exporting a smaller date range.',
    )
  }

  const { text, encodingNote } = await readFileText(file)
  const result = sniffAndParse(text)
  const headerMap = mapHeaders(result.meta.fields ?? [])
  if (Object.keys(headerMap).length === 0) {
    throw new CsvImportError('no-columns', NO_COLUMNS_MESSAGE)
  }

  const { rows, skippedCount, totalCount } = normalizeRows(result, headerMap)
  if (totalCount > MAX_ROWS) {
    throw new CsvImportError(
      'too-many-rows',
      'This file has more than 20,000 rows — trim it to a smaller date range and try again.',
    )
  }
  if (rows.length === 0) {
    throw new CsvImportError('no-columns', NO_COLUMNS_MESSAGE)
  }

  const aggregate = buildAggregate(rows, totalCount, skippedCount)
  return { aggregate, encodingNote }
}
