#!/bin/sh
# The owner's OpenAI key pays for the free strategy tool only (free-gtm-strategy). Fails when anything
# but worker/strategy/ownerKey.ts names it, when anything outside that service imports ownerKey.ts, or
# when the service touches members' keys. Runs as part of `npm run lint`.
set -eu
cd "$(dirname "$0")/.."
own=worker/strategy
code() { grep -rlE "$1" src supabase/functions worker deploy .github --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.yml' --include='*.yaml' --include='Dockerfile' --exclude-dir=node_modules 2>/dev/null || true; }

bad=$(code 'GTM_STRATEGY_OPENAI_KEY' | grep -v "^$own/ownerKey.ts$" || true)
bad="$bad$(code 'ownerKey' | grep -v "^$own/" || true)"
bad="$bad$(grep -rlE 'resolveOpenAIKey|_shared/keys|get_decrypted_openai_key' "$own" || true)"
if [ -n "$bad" ]; then
  echo "check-owner-key: the owner's OpenAI key must stay inside $own/ownerKey.ts:" >&2
  echo "$bad" >&2
  exit 1
fi
echo "check-owner-key: owner key isolated"
