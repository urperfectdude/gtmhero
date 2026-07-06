// Thin OpenAI REST helpers. Model IDs are overridable via env so they can be
// bumped without a code change. The API key itself is per-user (BYOK) and is
// always passed in by the caller (resolved via `_shared/keys.ts`) — never
// read from a project-wide secret here.
export const CHAT_MODEL = Deno.env.get('OPENAI_CHAT_MODEL') ?? 'gpt-5'
export const IMAGE_MODEL = Deno.env.get('OPENAI_IMAGE_MODEL') ?? 'gpt-image-1'

export async function chatJSON<T>(apiKey: string, system: string, user: string): Promise<T> {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: CHAT_MODEL,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      response_format: { type: 'json_object' },
    }),
  })
  if (!res.ok) {
    throw new Error(`OpenAI chat failed (${res.status}): ${await res.text()}`)
  }
  const data = await res.json()
  const content = data.choices?.[0]?.message?.content
  if (!content) throw new Error('OpenAI returned an empty response')
  return JSON.parse(content) as T
}

/** Generates one image, returns raw PNG bytes. */
export async function generateImage(
  apiKey: string,
  prompt: string,
  size: '1024x1024' | '1024x1536' | '1536x1024' = '1024x1024',
): Promise<Uint8Array> {
  const res = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: IMAGE_MODEL,
      prompt,
      size,
      quality: Deno.env.get('OPENAI_IMAGE_QUALITY') ?? 'medium',
      n: 1,
    }),
  })
  if (!res.ok) {
    throw new Error(`OpenAI image generation failed (${res.status}): ${await res.text()}`)
  }
  const data = await res.json()
  const b64 = data.data?.[0]?.b64_json
  if (!b64) throw new Error('OpenAI returned no image data')
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}
