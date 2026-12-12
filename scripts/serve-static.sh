#!/usr/bin/env bash
# Serves the production build without the RECAP proxy, so CourtListener
# search and PDF import are unavailable. Use `npm start` for those.

set -euo pipefail

PORT="${PORT:-4173}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="${ROOT_DIR}/dist"

if [[ ! -f "${DIST_DIR}/index.html" ]]; then
  echo "No build found in ${DIST_DIR}. Run 'npm run build' first." >&2
  exit 1
fi

echo "Serving ${DIST_DIR} on http://localhost:${PORT}"
python3 -m http.server "${PORT}" --directory "${DIST_DIR}"
