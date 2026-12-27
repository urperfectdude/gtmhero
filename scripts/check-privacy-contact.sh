#!/bin/sh
# The privacy page must name a contact address before the site is deployed. Empty is a warning
# locally and a failure in CI, where `npm run lint` runs before the deploy.
set -eu
cd "$(dirname "$0")/.."
if grep -qE "^export const PRIVACY_CONTACT_EMAIL = '[^' @]+@[^' @]+\.[^' @]+'" src/lib/links.ts; then
  echo "check-privacy-contact: set"
  exit 0
fi
echo "check-privacy-contact: PRIVACY_CONTACT_EMAIL in src/lib/links.ts is not set" >&2
[ -z "${CI:-}" ]
