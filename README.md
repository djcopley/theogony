# Theogony

Theogony runs a small pantheon of LLM-driven gods against a shared, deterministic world: each
tick, a budget of agents wake up, are assembled a first-person context of what their god can
currently see, and declare one action each (`speak`, `travel`, `smite`, `bless`, `swear-oath`,
`send-message`, or a forged tool). Declarations resolve against each other and the world,
mortals react (worship drifts, populations grow), and everything — every belief, oath, trust
delta, and divine intervention — is recorded as an immutable event log that any tick can be
forked from. The "Pantheon" console (this repo's `packages/console`) is the operator's window
into a run: a live map, an agent roster, a relationship graph, a myth feed rendered in prose, and
a levers panel for playing god directly.

## Prerequisites

- **Node 22+** and **pnpm** (`packageManager` is pinned in `package.json`; `corepack enable` will
  pick up the right pnpm version automatically).
- To run agents against real models via your Claude subscription rather than the deterministic
  stub provider:
  ```sh
  npm install -g @anthropic-ai/claude-code
  claude setup-token
  ```
  This mints a long-lived OAuth token the engine's subscription provider uses transparently — no
  API key involved, and no cost beyond your existing subscription.
- **`ANTHROPIC_API_KEY` must be unset.** The engine refuses to boot with it present: the Claude
  Agent SDK silently prefers an API key over subscription auth, which would silently switch
  billing/auth behavior out from under you (Spec §A2.1). Unset it before running in subscription
  mode; the stub provider (used by every test and by `pnpm dev`'s default scenario runs) never
  looks at it either way.

## Quickstart

```sh
pnpm install
pnpm dev          # server on :8080 (stub provider) + console dev server on :5173
```

Open `http://localhost:5173` — the console talks to the dev server over HTTP/WebSocket. For a
production-shaped run:

```sh
pnpm build         # console -> packages/console/dist, then tsc --build every package
pnpm start         # serves the built console AND the API from a single process on :8080
```

## Scripts

| script | what it does |
| --- | --- |
| `pnpm dev` | Runs the server (`tsx watch`) and the console (`vite`) as two watched processes. |
| `pnpm build` | Builds the console (Vite) then type-builds every package (`tsc --build`). |
| `pnpm start` | Runs the built server, which also serves the built console at `/`. |
| `pnpm check` | `typecheck` + `lint` + `test` — the full gate. |
| `pnpm typecheck` | `tsc --build` across the workspace. |
| `pnpm lint` | Biome, via `biome check .`. |
| `pnpm test` | The stub-provider + console unit/component suites (fast, deterministic, CI-safe). |
| `pnpm test:live` | Manual-only: exercises the real subscription provider against live models. Never run in CI. |
| `pnpm sim` | Headless CLI runner for a scenario, no server/console involved. |

## Scenario format

A scenario is one JSON file under `scenarios/` (`ScenarioSchema` in `packages/core/src/config.ts`
is the source of truth; every scenario is validated against it on load). Top-level shape:

- `agents`: an array of `Persona`s — `name`, `domain`, `faction`, `prompt` (first-person
  characterization), `tools` (which tool ids this god may call), `modelTier` (`'standard'` /
  `'best'`, or any string your provider's tier map understands), `icon` (a glyph *name*, not an
  emoji — see below), `startingPower`, `startingTrust`, `startingLocation`.

  **Two different power scales, don't confuse them.** `startingPower` (and the engine's running
  `agent.power`) is an unbounded currency — `scenarios/triad.json` runs it around 85-100,
  `scenarios/olympus.json` around 8-16, and it only ever grows or shrinks by whatever deltas your
  scenario's events apply. The console's `AgentBadge` power meter, by contrast, is a fixed 0-5
  fill level (five pips, full stop) — every view converts the currency down to that level through
  one shared helper, `powerLevel()` in `packages/console/src/ds/agent-badge.tsx`
  (`clamp(round(power / 4), 0, 5)`), rather than each view inventing its own math. When authoring
  a scenario, pick a `modelTier` of `'best'` for the gods whose `startingPower` clears
  `powerLevel(startingPower) >= 4` (i.e. `startingPower >= 14` under the current mapping) and
  `'standard'` for the rest — `packages/console/test/ds.test.tsx` asserts `olympus.json` actually
  satisfies this so a future power tweak can't silently break the tier split.
- `locations`: a record of location id -> `{ name, connections (id -> travel cost), capacity,
  properties, population, x, y }`. `x`/`y` (0-100) place the location on the console's map; a
  location can omit them and the console falls back to an even circular layout.
- `trust`: the seed trust matrix, `observer -> subject -> value in [-1, 1]`.
- `agentsPerTick`, `maxConcurrentAgents`, `tokenCeiling`, `reflectEveryNTicks`,
  `propheciesInFlight`, `seed`: run-shape and determinism knobs.

Two bundled scenarios: `scenarios/triad.json` (a minimal 3-god fixture, also the base for the
engine's golden-replay determinism test) and `scenarios/olympus.json` (the full 9-god, 7-location
design world).

### Adding a god

Add a `Persona` to `agents` in your scenario JSON. If the god should appear with a proper icon in
the console, add an entry to `DEITY_GLYPHS` in `packages/console/src/ds/glyph.tsx` (`{ glyph,
faction, domain }`); an unlisted god still renders (via a text badge fallback) but without a
custom glyph. Give the persona a `startingTrust` entry for anyone it should already have an
opinion of, and a `startingLocation` that exists in the scenario's `locations`.

### Adding a location

Add an entry to `locations`. Set `x`/`y` if you want a specific spot on the map; add a
`properties.isolated: true` if it should read as cut off (Tartarus-style) even while still
`connections`-reachable. To give it a custom map glyph, add an entry to `LOC_GLYPH` in
`packages/console/src/views/map/location-glyph.ts` — otherwise it falls back to a generic temple
icon.

### Adding a tool

Tools live in `packages/core`'s tool registry (`src/tool.ts` and friends) and are loaded via
`loadTools()` in `@theogony/engine`. The console never imports a tool implementation directly —
it only imports `@theogony/core` types (agent/world/event shapes), so a new tool's resolution
logic stays entirely in the engine while the console picks it up for free through the event log
it produces.

### Fate cards

`scenarios/fate-cards.json` holds operator-triggerable world events (population/worship/power
deltas targeted at one or more locations) — the cheapest way to break a stalled equilibrium from
the console's Levers panel. Loaded via `GET /api/fate-cards`; add a card by appending an entry
matching `FateCardSchema` (`packages/core/src/config.ts`).

### Forged tools

An agent with the `forge` tool (granted to Hephaestus in `olympus.json`) can synthesize a brand
new tool at runtime from a small primitive vocabulary, which is then usable by whichever agent it
was forged for — replay-safe, since the forged tool's definition is itself written to the event
log rather than held in memory.

## Testing philosophy

- **Stub provider by default.** Every engine/server/console test runs against a deterministic
  stub `ModelProvider` (scripted or seeded-random tool calls) — no network calls, no API cost, no
  flakiness from a real model's nondeterminism.
- **Golden replay.** `packages/engine/test/golden-replay.test.ts` replays a scripted 10-tick run
  of `triad.json` against a committed event-log fixture (`fixtures/golden-triad.jsonl`) — any
  drift there is a determinism bug to fix, never a fixture to regenerate casually (regenerations
  are deliberate, reviewed changes, called out in their task's history).
- **`pnpm test:live` is manual only.** It exercises the real Claude Agent SDK subscription
  provider end-to-end and is never run in CI — run it locally (after `claude setup-token`) when
  you need to sanity-check real-model behavior.

## Icon attribution

The console's glyph set (`packages/console/src/ds/glyph.tsx`) is inlined path data from
[game-icons.net](https://game-icons.net) (via `github.com/game-icons/icons`, `master`), authors
lorc, delapouite, sbed, guard13007, and badges, licensed
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The console surfaces this attribution
in-app as a muted footer line on the Empty state.
