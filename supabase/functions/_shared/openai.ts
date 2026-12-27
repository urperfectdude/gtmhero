// Thin OpenAI REST helpers. Model IDs are overridable via env so they can be
// bumped without a code change. The API key itself is per-user (BYOK) and is
// always passed in by the caller (resolved via `_shared/keys.ts`), never
// read from a project-wide secret here.
export const CHAT_MODEL = Deno.env.get('OPENAI_CHAT_MODEL') || 'gpt-6.2-sol' // || so an empty env var (e.g. compose `${VAR:-}`) still defaults

const DEFAULT_OPENAI_API_BASE = 'https://api.openai.com/v1'
const LOCAL_STUB_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', 'host.docker.internal'])

/** OPENAI_BASE_URL is a local-testing hook (the worker/dev/openai-stub.ts fake API). It is only
 * honored when it points at a loopback/Docker-host address, so a misconfigured value can never
 * send users' keys to another host; anything else is ignored with a warning. */
export function resolveOpenAIBase(raw: string | undefined): string {
  if (!raw) return DEFAULT_OPENAI_API_BASE
  try {
    const url = new URL(raw)
    if ((url.protocol === 'http:' || url.protocol === 'https:') && LOCAL_STUB_HOSTS.has(url.hostname)) {
      return url.href.replace(/\/+$/, '')
    }
  } catch {
    // fall through to the warning
  }
  console.warn('OPENAI_BASE_URL ignored: only localhost, 127.0.0.1, ::1 or host.docker.internal are allowed.')
  return DEFAULT_OPENAI_API_BASE
}

export const OPENAI_API_BASE = resolveOpenAIBase(Deno.env.get('OPENAI_BASE_URL'))
// Unset by default: the best image model each user's key can access is picked automatically
// (see pickBestImageModel). Set OPENAI_IMAGE_MODEL only to pin a specific model.
const IMAGE_MODEL_OVERRIDE = Deno.env.get('OPENAI_IMAGE_MODEL') || null

// House style, enforced for every AI output: no em dashes (or en dashes used as dashes).
const NO_DASH_RULE =
  'Style rule (mandatory): never use em dashes or en dashes in any text you write. Use commas, periods, colons or parentheses instead.'

/** Replaces em/en dashes with plain punctuation. Belt-and-braces for when the model ignores the rule. */
export function stripDashes(text: string): string {
  return text
    .replace(/^[ \t]*[—–][ \t]*/gm, '- ') // dash used as a list bullet
    .replace(/(\d)\s*–\s*(\d)/g, '$1-$2') // numeric range: 9–5
    .replace(/\s*[—–]\s*/g, ', ')
}

function stripDashesDeep(value: unknown): unknown {
  if (typeof value === 'string') return stripDashes(value)
  if (Array.isArray(value)) return value.map(stripDashesDeep)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripDashesDeep(v)]))
  }
  return value
}

export interface ChatOptions {
  signal?: AbortSignal
  maxOutputTokens?: number // reasoning tokens count towards it
  reasoningEffort?: string | null
  /** Called for every answered call, before the answer is parsed, so failed output is counted too. */
  onUsage?: (usage: { model: string; input_tokens: number; output_tokens: number }) => void
}

export interface SearchAnswer {
  text: string
  /** Pages the answer cites, in order, each once. */
  sources: { url: string; title: string }[]
}

/** Asks one question with OpenAI's web search. `system` must never say who is asking. */
export async function searchAnswer(
  apiKey: string,
  system: string,
  question: string,
  options: { signal?: AbortSignal; maxOutputTokens?: number; maxSearches?: number; onUsage?: (usage: { model: string; input_tokens: number; output_tokens: number; searches: number }) => void } = {},
): Promise<SearchAnswer> {
  const res = await fetch(`${OPENAI_API_BASE}/responses`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: CHAT_MODEL,
      instructions: `${system}\n\n${NO_DASH_RULE}`,
      input: question,
      tools: [{ type: 'web_search', search_context_size: 'low' }],
      tool_choice: 'required',
      max_tool_calls: options.maxSearches ?? 2,
      reasoning: { effort: 'low' }, // web search does not accept 'minimal'
      ...(options.maxOutputTokens ? { max_output_tokens: options.maxOutputTokens } : {}),
      store: false,
    }),
    signal: options.signal,
  })
  if (!res.ok) throw new Error(`OpenAI search failed (${res.status}): ${await res.text()}`)
  const data = await res.json()
  // deno-lint-ignore no-explicit-any
  const output: any[] = Array.isArray(data.output) ? data.output : []
  options.onUsage?.({
    model: data.model ?? CHAT_MODEL,
    input_tokens: data.usage?.input_tokens ?? 0,
    output_tokens: data.usage?.output_tokens ?? 0,
    searches: output.filter((o) => o.type === 'web_search_call').length,
  })
  const parts = output.filter((o) => o.type === 'message').flatMap((o) => o.content ?? []).filter((c) => c.type === 'output_text')
  const text = stripDashes(parts.map((c) => c.text ?? '').join('\n')).trim()
  if (!text) throw new Error('OpenAI returned an empty response')
  const sources = new Map<string, { url: string; title: string }>()
  for (const a of parts.flatMap((c) => c.annotations ?? [])) {
    if (a.type !== 'url_citation' || typeof a.url !== 'string') continue
    try {
      const url = new URL(a.url)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') continue
      url.searchParams.delete('utm_source')
      url.hash = ''
      if (!sources.has(url.href)) sources.set(url.href, { url: url.href, title: stripDashes(String(a.title ?? '')).trim() })
    } catch {
      // not an address
    }
  }
  return { text, sources: [...sources.values()] }
}

/** Without `options` the request is the same as it has always been. */
export async function chatJSON<T>(
  apiKey: string,
  system: string,
  user: string,
  options: ChatOptions = {},
): Promise<T> {
  const res = await fetch(`${OPENAI_API_BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: CHAT_MODEL,
      messages: [
        { role: 'system', content: `${system}\n\n${NO_DASH_RULE}` },
        { role: 'user', content: user },
      ],
      response_format: { type: 'json_object' },
      ...(options.maxOutputTokens ? { max_completion_tokens: options.maxOutputTokens } : {}),
      ...(options.reasoningEffort ? { reasoning_effort: options.reasoningEffort } : {}),
    }),
    signal: options.signal,
  })
  if (!res.ok) {
    throw new Error(`OpenAI chat failed (${res.status}): ${await res.text()}`)
  }
  const data = await res.json()
  options.onUsage?.({
    model: data.model ?? CHAT_MODEL,
    input_tokens: data.usage?.prompt_tokens ?? 0,
    output_tokens: data.usage?.completion_tokens ?? 0,
  })
  const content = data.choices?.[0]?.message?.content
  if (!content) throw new Error('OpenAI returned an empty response')
  return stripDashesDeep(JSON.parse(content)) as T
}

// Variant preference within a version: Sunburst (precise editing, best for composing the logo and
// reference images) > base > Flare (fast) > mini.
function variantRank(id: string): number {
  if (id.includes('sunburst')) return 0
  if (id.includes('mini')) return 3
  if (id.includes('flare')) return 2
  return 1
}

/** Ranks the key's available gpt-image models: newest version first, then variantRank. */
export function rankImageModels(ids: string[]): string[] {
  const version = (id: string) => parseFloat(id.match(/gpt-image-(\d+(?:\.\d+)?)/)?.[1] ?? '0')
  return ids
    .filter((id) => id.startsWith('gpt-image') && !/\d{4}-\d{2}-\d{2}$/.test(id)) // skip dated snapshots
    .sort((a, b) => version(b) - version(a) || variantRank(a) - variantRank(b))
}

const BEST_MODEL_TTL_MS = 60 * 60 * 1000
// Keyed by a SHA-256 of the key (never the raw key: the worker is long-lived), bounded in size.
const bestModelCache = new Map<string, { model: string; at: number }>()
const BEST_MODEL_CACHE_MAX = 500

async function keyFingerprint(apiKey: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(apiKey))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

async function pickBestImageModel(apiKey: string, refresh = false): Promise<string> {
  const cacheKey = await keyFingerprint(apiKey)
  const cached = bestModelCache.get(cacheKey)
  if (!refresh && cached && Date.now() - cached.at < BEST_MODEL_TTL_MS) return cached.model
  const res = await fetch(`${OPENAI_API_BASE}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  if (!res.ok) throw new Error(`OpenAI model list failed (${res.status}): ${await res.text()}`)
  const ids: string[] = ((await res.json()).data ?? []).map((m: { id: string }) => m.id)
  const best = rankImageModels(ids)[0]
  if (!best) throw new Error('Your OpenAI account has no image generation model available (no gpt-image model found).')
  bestModelCache.delete(cacheKey)
  bestModelCache.set(cacheKey, { model: best, at: Date.now() })
  while (bestModelCache.size > BEST_MODEL_CACHE_MAX) {
    bestModelCache.delete(bestModelCache.keys().next().value!) // oldest insertion first
  }
  return best
}

export interface ReferenceImage {
  bytes: Uint8Array
  mimeType: string
  filename: string
}

const DASH_FREE_IMAGE_TEXT = 'Never use em dashes or en dashes in any text shown in the image.'

async function requestImage(
  apiKey: string,
  model: string,
  prompt: string,
  size: string,
  references: ReferenceImage[],
  highFidelity: boolean,
  quality: string | null,
) {
  const fullPrompt = `${prompt}\n\n${DASH_FREE_IMAGE_TEXT}`
  if (references.length === 0) {
    return await fetch(`${OPENAI_API_BASE}/images/generations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: fullPrompt, size, n: 1, ...(quality ? { quality } : {}) }),
    })
  }
  // Reference images (e.g. the brand logo) go through the edits endpoint, which composes them in.
  const form = new FormData()
  form.append('model', model)
  form.append('prompt', fullPrompt)
  form.append('size', size)
  if (quality) form.append('quality', quality)
  form.append('n', '1')
  if (highFidelity) form.append('input_fidelity', 'high') // keeps logos/faces pixel-faithful
  for (const ref of references) {
    form.append('image[]', new Blob([new Uint8Array(ref.bytes)], { type: ref.mimeType }), ref.filename)
  }
  return await fetch(`${OPENAI_API_BASE}/images/edits`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  })
}

/** Generates one image, returns raw PNG bytes. `references` (e.g. the brand logo) are passed to
 * the model as input images to reproduce faithfully. */
export async function generateImage(
  apiKey: string,
  prompt: string,
  size: '1024x1024' | '1024x1536' | '1536x1024' = '1024x1024',
  references: ReferenceImage[] = [],
): Promise<Uint8Array> {
  let model = IMAGE_MODEL_OVERRIDE ?? (await pickBestImageModel(apiKey))
  let highFidelity = references.length > 0
  let quality: string | null = Deno.env.get('OPENAI_IMAGE_QUALITY') || 'high'
  let refreshedModel = false
  let res: Response | null = null
  // Each recoverable 400 is retried once: stale/unknown model, unsupported input_fidelity or quality.
  for (let attempt = 0; attempt < 4; attempt++) {
    res = await requestImage(apiKey, model, prompt, size, references, highFidelity, quality)
    if (res.ok || (res.status !== 400 && res.status !== 404)) break
    const body = await res.text()
    if (/does not exist|model_not_found/.test(body) && !refreshedModel) {
      refreshedModel = true
      const best = await pickBestImageModel(apiKey, true)
      if (best === model) throw new Error(`OpenAI image generation failed (${res.status}): ${body}`)
      model = best
    } else if (highFidelity && body.includes('input_fidelity')) {
      highFidelity = false
    } else if (quality && body.includes('quality')) {
      quality = null // let the model use its default
    } else {
      throw new Error(`OpenAI image generation failed (${res.status}): ${body}`)
    }
  }
  if (!res || !res.ok) {
    throw new Error(`OpenAI image generation failed (${res?.status}): ${await res?.text()}`)
  }
  const data = await res.json()
  const b64 = data.data?.[0]?.b64_json
  if (!b64) throw new Error('OpenAI returned no image data')
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}
