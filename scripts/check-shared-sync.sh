#!/bin/sh
# Fails when a block shared by the frontend and the Edge Functions drifts between its two copies.
# Runs as part of `npm run lint`.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

check() { # name, frontend file, function file
  sed -n "/BEGIN $1/,/END $1/p" "$2" > "$tmp/web"
  sed -n "/BEGIN $1/,/END $1/p" "$3" > "$tmp/fn"
  if [ ! -s "$tmp/web" ] || ! diff "$tmp/web" "$tmp/fn" >&2; then
    echo "$1 differs between $2 and $3" >&2
    exit 1
  fi
  echo "check-shared-sync: $1 in sync"
}
check VISUAL_STYLE_OPTIONS src/lib/visualStyles.ts supabase/functions/_shared/visualStyles.ts
check GTM_SHARED src/features/strategy/types.ts worker/strategy/shape.ts
