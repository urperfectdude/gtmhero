// Worker configuration from the environment. Fails fast on missing or unsafe values.
import { log } from './log.ts'

function required(name: string): string {
  const value = Deno.env.get(name)?.trim()
  if (!value) {
    log.error(`Missing required env var ${name}. See worker/.env.example.`)
    Deno.exit(1)
  }
  return value
}

function int(name: string, fallback: number, min = 1): number {
  const raw = Deno.env.get(name)?.trim()
  if (!raw) return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < min) {
    log.error(`${name} must be an integer >= ${min} (got "${raw}").`)
    Deno.exit(1)
  }
  return n
}

const databaseUrl = required('DATABASE_URL')
try {
  const url = new URL(databaseUrl)
  if (url.port === '6543') {
    log.error(
      'DATABASE_URL points at the transaction-mode pooler (port 6543), which does not support LISTEN. ' +
        'Use the direct connection (db.<ref>.supabase.co:5432) or the session-mode pooler (port 5432).',
    )
    Deno.exit(1)
  }
} catch {
  log.error('DATABASE_URL is not a valid postgres:// URL.')
  Deno.exit(1)
}
// Read by _shared/supabase.ts adminClient(); validated here so the worker fails at boot, not per job.
required('SUPABASE_URL')
required('SUPABASE_SERVICE_ROLE_KEY')

if (Deno.env.get('OPENAI_API_KEY')) {
  log.warn('OPENAI_API_KEY is set but ignored: OpenAI is bring-your-own-key, every job uses its owner\'s key.')
}
if (Deno.env.get('OPENAI_BASE_URL')) {
  log.warn('OPENAI_BASE_URL is set (local testing only). Non-local hosts are ignored by _shared/openai.ts.')
}

export const config = {
  databaseUrl,
  workerId: `${Deno.env.get('HOSTNAME') || 'worker'}:${Deno.pid}:${crypto.randomUUID().slice(0, 8)}`,
  imageConcurrency: int('WORKER_IMAGE_CONCURRENCY', 2),
  wireframeConcurrency: int('WORKER_WIREFRAME_CONCURRENCY', 4),
  wireframePerUser: int('WORKER_WIREFRAME_PER_USER', 2),
  leaseSeconds: int('WORKER_LEASE_SECONDS', 120, 10),
  heartbeatSeconds: int('WORKER_HEARTBEAT_SECONDS', 20),
  pollSeconds: int('WORKER_POLL_SECONDS', 5),
  reapSeconds: int('WORKER_REAP_SECONDS', 30),
  shutdownGraceSeconds: int('WORKER_SHUTDOWN_GRACE_SECONDS', 45, 0),
  retryBaseSeconds: int('WORKER_RETRY_BASE_SECONDS', 30),
}

if (config.heartbeatSeconds * 2 > config.leaseSeconds) {
  log.warn('WORKER_HEARTBEAT_SECONDS should be well under half of WORKER_LEASE_SECONDS.', {
    heartbeatSeconds: config.heartbeatSeconds,
    leaseSeconds: config.leaseSeconds,
  })
}
