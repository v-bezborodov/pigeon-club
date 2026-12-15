#!/usr/bin/env bash
# End-to-end check: start db + api, send seeded races with known answers
# through POST /events (shuffled, with duplicates), compare GET results.
# Usage: VERIFY_SEED=7 VERIFY_RACES=20 ./scripts/verify.sh
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose up -d --build --wait db api
docker compose run --rm --no-deps \
  -e VERIFY_SEED="${VERIFY_SEED:-2026}" -e VERIFY_RACES="${VERIFY_RACES:-8}" \
  simulator node apps/simulator/dist/verify.js
