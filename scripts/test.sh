#!/usr/bin/env bash
# Unit + API tests inside the app image: needs only Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose build api
docker compose run --rm --no-deps api pnpm -r test
