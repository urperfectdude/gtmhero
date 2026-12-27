// JSON-line logger. Never log keys, prompts or raw OpenAI bodies: only ids, kinds, outcomes, timings
// and short scrubbed messages.
type Fields = Record<string, unknown>

function emit(level: 'info' | 'warn' | 'error', msg: string, fields: Fields = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

export const log = {
  info: (msg: string, fields?: Fields) => emit('info', msg, fields),
  warn: (msg: string, fields?: Fields) => emit('warn', msg, fields),
  error: (msg: string, fields?: Fields) => emit('error', msg, fields),
}

/** Short description of an error for logs (message only, keys scrubbed, no stack). */
export function errText(err: unknown): string {
  const raw = err instanceof Error
    ? `${err.name}: ${err.message}`
    : typeof err === 'object' && err && 'message' in err
      ? String((err as { message: unknown }).message)
      : String(err)
  return raw.replace(/sk-[A-Za-z0-9_\-*]+/g, 'sk-***').slice(0, 500)
}
