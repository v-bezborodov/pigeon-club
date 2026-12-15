#!/usr/bin/env bash
# End-to-end check: start db + api, send seeded races with known answers
# through POST /events (shuffled, with duplicates), compare GET results.
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose up -d --build --wait db api
docker compose run --rm --no-deps simulator node apps/simulator/dist/verify.js
