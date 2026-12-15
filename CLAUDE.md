# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Pigeon-race results service (take-home task, spec in Ukrainian: REQUIREMENTS.md). Timers POST events; the app returns race results. Graded on correctness against a hidden scenario full of failures (duplicates, out-of-order delivery, clock resets, lost rings), and on how easy the repo is to run and understand in 30 minutes with only Docker.

## Commands

```bash
pnpm install                # Node 22+, pnpm 10
pnpm build                  # tsc for all workspaces (domain first)
pnpm test                   # all vitest suites; no DB needed
pnpm --filter @pigeon/domain test                          # one package
pnpm --filter @pigeon/domain exec vitest run -t "rounds"   # one test by name
docker compose up --build   # db + api (:3000) + simulator
./scripts/test.sh           # tests inside Docker
./scripts/verify.sh         # e2e: seeded races with known answers vs running API
```

## Architecture

Event log + compute on read. `POST /events` validates (Zod), computes a dedup key, inserts with `ON CONFLICT DO NOTHING`; no computation. `GET /races/:id/results` loads the race's events and calls `computeResults`, a pure function. Never move computation to ingest time: late `power_on` / `clock_check` / `ring_replaced` must change results without rewriting anything.

- `packages/domain`: all business logic, no I/O. Event schemas and types (`events.ts`), `computeResults` and its pipeline (`results.ts`), decimal rounding (`speed.ts`). Shared by API and simulator.
- `apps/api`: Fastify routes (`app.ts`) over an `EventStore` interface; `PgEventStore` (Kysely) in production, `MemoryEventStore` in tests. Migrations are in code (`db/migrations.ts`) and run on startup.
- `apps/simulator`: seeded generator that also produces expected results (ground truth). `main.ts` runs continuously in compose; `verify.ts` is the e2e oracle.

Tests import `@pigeon/domain` from source via a vitest alias; the compiled apps import it from `packages/domain/dist`, so run `pnpm build` before `node apps/*/dist/...`.

## Rules

- Protocol behaviour is fixed by REQUIREMENTS.md. Any interpretation of a gap goes in ASSUMPTIONS.md; any design choice with a trade-off goes in DECISIONS.md.
- Results must not depend on event arrival order. When adding domain logic, extend the generator in `apps/simulator/src/generator.ts` to produce that failure and its ground truth, so the oracle test covers it.
- Order a timer's events by `seq`, never by `clock` (clocks reset after a power cut). A timer's clock error persists across races, so its `power_on` / `clock_check` are loaded from all races, not just the requested one.
- Prefer omitting a bird to returning a possibly wrong speed (see DECISIONS.md D8, D9). Never guess a bird from an unreported ring.
- Results always use the ring from `entries`; arrival rings are mapped to it through `ring_replaced` (`rings.ts`).
- The clock audit (`audit.ts`, `GET /audit/timers`) only reports; it must never change results.
- Simulated clubs must not share ring numbers or timer ids with earlier runs: replacements and timer clock state are global in the event log.
- Speeds go through `speedMPerMin` (decimal.js, half-up); no float rounding.
- Timer ids and loft ids are different things; nothing in the protocol maps one to the other.
- Human-facing docs are in Ukrainian; code, comments and this file in English.
