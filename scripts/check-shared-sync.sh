#!/bin/sh
# Fails when the shared VISUAL_STYLE_OPTIONS block drifts between the frontend and Edge Functions
# (visual-style-presets). Runs as part of `npm run lint`.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
sed -n '/BEGIN VISUAL_STYLE_OPTIONS/,/END VISUAL_STYLE_OPTIONS/p' src/lib/visualStyles.ts > "$tmp/web"
sed -n '/BEGIN VISUAL_STYLE_OPTIONS/,/END VISUAL_STYLE_OPTIONS/p' supabase/functions/_shared/visualStyles.ts > "$tmp/fn"
if [ ! -s "$tmp/web" ] || ! diff "$tmp/web" "$tmp/fn" >&2; then
  echo "VISUAL_STYLE_OPTIONS differs between src/lib/visualStyles.ts and supabase/functions/_shared/visualStyles.ts" >&2
  exit 1
fi
echo "check-shared-sync: VISUAL_STYLE_OPTIONS in sync"
