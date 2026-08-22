# Theogony — implementation specification

An operator console for a multi-agent simulation in which LLM "gods" compete for mortal worship. This document is the complete build spec: Part A covers the engine, Part B the console. Read Part A first — several console requirements depend on engine concepts defined there.

Accompanying this spec is a visual design produced in Claude Design, imported at `design/` in this repo (`design/Olympus Console.dc.html`, design-system CSS under `design/_ds/`). Where the design and this document disagree on visual detail, the design wins. Where they disagree on behaviour, this document wins.

**Three governing constraints:**

1. **Subscription-backed.** Model calls run against a Claude subscription via the Agent SDK, not API billing.
2. **Self-contained.** One process, one SQLite file, no external services to provision. Properly structured TypeScript monorepo.
3. **Extensible where it matters.** Gods, tools, locations, and scenarios are addable without touching the engine.

**The central design problem, restated for both halves:** agent reasoning is invisible. The engine exists to make it *reproducible*; the console exists to make it *legible*.

---

# Part A — Engine

## 1. Runtime shape

A single long-lived Node/TypeScript process containing:

| Module | Responsibility | Deterministic |
|---|---|---|
| Engine | Tick loop, phase transitions, log writes | Yes |
| Assembler | Builds per-agent context for a tick | Yes |
| Runner | Executes model calls, parses responses | No |
| Resolver | Turns declared actions into events | Yes |
| Mortal sim | Population model, no model calls | Yes |
| Projections | Folds the log into read models | Yes |
| Narrator | Prose rendering, async, off critical path | No |
| API | HTTP + WebSocket, serves the static frontend | — |

The console builds to static files served by this same process. There is no second service.

**Nondeterminism is confined to the Runner and the Narrator.** Everything else must replay exactly.

---

## 2. Model access

### 2.1 Auth

Model calls go through the Claude Agent SDK, authenticating against the user's subscription via the bundled Claude Code CLI.

```
npm install -g @anthropic-ai/claude-code
claude setup-token
```

**Startup assertion (required):** if `ANTHROPIC_API_KEY` is present in the environment, the process must refuse to start with an explicit error. A set API key silently shadows subscription auth and produces API charges. This must fail loudly, not silently.

Agent SDK usage draws from subscription usage limits.

### 2.2 Provider adapter

All model access goes through one interface:

```ts
interface ModelProvider {
  complete(req: ModelRequest): Promise<ModelResponse>;
  readonly kind: 'subscription' | 'apikey' | 'stub';
}
```

Three implementations required:

- **subscription** — Agent SDK via CLI OAuth. The default.
- **apikey** — direct Messages API. Present so a long unattended run or a public deployment can switch without touching the engine.
- **stub** — scripted or seeded-random responses. Required for tests. The engine must be fully exercisable with zero model calls.

Selected by config, never by import site.

### 2.3 Concurrency and failure handling

Agents within a tick are independent and run in parallel through a **bounded concurrency pool** — `p-limit` or equivalent, sized by `maxConcurrentAgents` (default 8, enough for a full pantheon in flight).

The pool is not a rate-limit workaround; it is the standard way to run a fan-out you don't want unbounded. It gives one place to throttle a long unattended run, keeps a large scenario from opening fifty sockets at once, and makes the think phase behave identically whether the pantheon has 6 agents or 40. Tasks complete out of order — see §3.2.

Model calls fail for ordinary reasons: timeouts, malformed responses, transient network errors, cumulative quota over a long run. The think phase handles all of them the same way.

- **Retry with backoff.** A failed call retries before the tick fails. The phase is already persisted, so a paused tick is a resumable tick.
- **Partial progress is a first-class state.** A tick takes as long as its slowest agent, and extended thinking makes that non-trivial. The API must expose which agents have declared and which are still thinking; the console renders that rather than a spinner (Part B §4).
- **Stalled is distinct from thinking.** Auth failure, quota exhaustion, and model error are separate states with separate UI treatment.
- **Ticks advance on demand by default.** No wall-clock timer. The operator steps, or enables continuous mode with a configurable inter-tick delay.

### 2.4 Cost and budget

- Every model call is logged with model, token counts, and latency.
- A run carries an optional token ceiling; hitting it pauses the run rather than continuing.
- Model tier is per-agent config, resolved at assembly time.

---

## 3. The tick

### 3.1 Phases

A tick is a persisted state machine. The phase transition is written to the database at every step.

```
assembling → thinking → declared → resolving → resolved → mortals → narrated
```

| Phase | What happens |
|---|---|
| assembling | Build each active agent's context |
| thinking | Model calls through the concurrency pool |
| declared | All proposed actions collected; nothing has happened yet |
| resolving | Conflicts settled, costs deducted, events emitted |
| resolved | Events appended to the log |
| mortals | Population model advances, no model calls |
| narrated | Async; may lag or fail without affecting the tick |

The `declared` phase is what the console's intent overlay renders (Part B §3.2). It exists as a distinct persisted phase specifically so intent is observable before outcome.

**Crash safety:** the process resumes from the persisted phase on restart. A crash mid-tick never leaves half-applied state.

**Not all agents act every tick.** Attention is a resource; the engine selects which agents run. This is both a cost control and a source of information asymmetry.

### 3.2 Resolution order

Deterministic and documented. Actions are sorted by a stable key (priority, then agent id), never by response arrival order. With a concurrency pool, arrival order is arbitrary and must not influence outcomes.

---

## 4. Persistence

SQLite, single file, `better-sqlite3` (synchronous — the engine is single-threaded anyway).

Required pragmas:
```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
```

### 4.1 Tables

**`events`** — append-only, never updated. Typed columns: `run_id, branch_id, tick, seq, actor, target, location, type, visibility`. Payload as JSON. Promote any frequently-queried field into a real column rather than relying on `json_extract`.

**`branches`** — `id, parent_branch_id, fork_tick`. A fork writes one row. Reading branch B at tick N means parent events up to `fork_tick`, then B's events. No copying.

**`snapshots`** — materialized projections every N ticks, so reads don't fold the whole log.

**`model_calls`** — model, tokens, latency, cost, keyed to tick and agent. **Prompt and response bodies are written to disk as files with the path stored here**, not inlined. Keeps the hot table small and makes prompts greppable.

**`runs`** — includes the fully resolved config snapshot (§6.3).

### 4.2 Projections

Every projection is a pure fold over `(branch, tick)`. World state, beliefs, trust matrix, worship shares, agent inventories.

**No projection may hold mutable state outside the log.** If it does, scrubbing backward silently returns wrong answers — and scrubbing is a core console feature.

New projections must be backfillable over existing runs.

### 4.3 Repository interface

All persistence behind a thin interface — `appendEvents`, `readBranch`, `getSnapshot`, `createFork`. Not because Postgres is likely, but because it enables in-memory test databases and keeps a future migration to one module.

One database file per run.

---

## 5. Extension model

### 5.1 The split

| Layer | Change frequency | Mechanism |
|---|---|---|
| Personas, locations, fate cards, scenarios | Constantly | Declarative config files |
| Tools | Occasionally | Code module, registered |
| Tick machine, event schema, resolution order, RNG | Never | Frozen |

**The resolver must import no specific tool and no specific god.** If adding Poseidon requires an engine change, the seam is wrong.

### 5.2 Tool interface

```ts
interface Tool {
  id: string;
  schema: JSONSchema;                       // becomes the tool definition in the prompt
  icon: string;
  cost(state: State, args: Args): number;
  precondition(state: State, actor: AgentId, args: Args): Result;
  resolve(state: State, actor: AgentId, args: Args, rng: RNG): Event[];
  visibility(state: State, actor: AgentId, args: Args, events: Event[]): VisibilitySpec;
}
```

- `resolve` is pure and returns events. It never mutates state.
- `visibility` may differ from what actually happened. **This is how deception is structural rather than special-cased** — a tool can emit a true event with a false observation. It is also what makes the console's belief-divergence display possible.
- Tools never mutate beliefs directly. They emit `belief.set` events which a projection folds. This keeps cross-tool interaction (Hermes' messages, Apollo's prophecy) from becoming tool-specific special cases.

Adding a tool is one file plus a registry entry. Zero engine changes.

### 5.3 Config schemas

**Persona:** name, domain, voice/disposition prompt, tool grants (references), model tier, icon, starting power, starting trust vector.

**Location:** name, connections with travel cost, capacity, and a property bag read generically by tools — e.g. `{ isolated, outboundRequiresCarrier, travelCostMultiplier, worshipMultiplier, domainAffinity, publicSpeech }`.

Imprisonment, sanctuary, and domain advantage are all expressible as properties. **No location-specific code.**

**Fate card:** trigger condition, affected regions, state deltas.

**Scenario:** the whole starting configuration — roster, locations, initial power, initial trust matrix, prophecies in flight, mortal population. A scenario is the unit of experiment and the unit of test. A three-god scenario with the stub provider is the base test fixture.

### 5.4 Forged tools

Hephaestus composes from a fixed primitive vocabulary; he does not emit code.

Primitives: conditional effect, persistent trigger, binding to target, delegation of another tool, cost transformation, visibility manipulation.

A forged tool is a validated schema object with model-authored flavour (name, description, myth of its making). It serializes into the event log and survives replay. Arbitrary code generation is out of scope: it breaks determinism, escapes the log, can't be reasoned about by other agents, and is ungoverned by the cost model.

If the composition space proves too thin, the escalation is a **restricted expression language** — conditions and formulas parsed to an AST and evaluated in a sandbox with no I/O and bounded steps. Not codegen.

---

## 6. Determinism

Fork-and-diff is the analytical core of the project. It only works if a replay is trustworthy.

### 6.1 Invariants

- **One seeded RNG, injected.** No module creates its own. Seed logged with the run.
- **No wall-clock time in the resolver.** Simulation time is the tick number.
- **No dependence on response arrival order.** Resolution order is a stable sort.
- **No agent state outside the log.** No memory files, no side stores. Everything an agent knows is a projection.
- **Config snapshotted at run start.** Personas and tool schemas change constantly; a run must replay against the config it actually used.
- **Every model call logged with full prompt, model, and seed.** Without this you cannot distinguish a mechanical divergence from sampling noise.

### 6.2 The test

Delete an agent's in-memory state and rebuild it purely from `(branch, tick)` plus the log. It must behave identically. If it doesn't, state is living somewhere it shouldn't.

### 6.3 Config versioning

`runs` stores the fully resolved scenario — personas, tool schemas, location properties — as they existed at run start. A run from six weeks ago replays with its own Hermes, not the drifted one.

---

## 7. Context assembly

Three layers, ordered by cache stability.

| Layer | Contents | Caching |
|---|---|---|
| System | Persona, world rules, tool definitions, location topology | Stable, cached |
| Derived | Beliefs, trust vector, active oaths, self-narrative, rolled-up history | Partially stable |
| Volatile | Visible events this tick, inbox, current power, available actions | Never cached |

Structure prompts so the stable prefix is byte-identical across ticks. Anything tick-varying in the system layer invalidates the cache on every call.

**Beliefs are structured, not prose:** `{ subject, claim, confidence, source, tick_learned }`. Rendered to prose for the prompt, but stored structured so they can be diffed against ground truth — this is what makes the console's divergence column possible (Part B §3.3).

**Self-narrative:** each agent maintains a short first-person summary, rewritten every N ticks by a cheap model call, seeded by its prior version plus intervening events. Stored as an `agent.reflected` event, not a file, so it forks and replays with everything else.

Target 4–8k tokens of volatile content per agent.

The exact assembled prompt must be retrievable per `(agent, tick)` — the console displays it verbatim (Part B §3.4) and it is the primary debugging artifact.

---

## 8. Interventions

Human levers enter through the API and are appended to the event log as first-class events tagged as divine interference.

The operator must always be able to distinguish emergent agent behaviour from their own perturbations. An intervention that isn't logged corrupts every conclusion drawn from the run.

The lever set is specified in Part B §3.7.

---

## 9. Project structure

pnpm workspaces. Four packages plus content directories.

```
theogony/
  packages/
    core/        @theogony/core     — event schema, Tool interface, shared types
    engine/      @theogony/engine   — tick machine, resolver, assembler,
                                      projections, persistence, providers
    console/     @theogony/console  — React frontend
    server/      @theogony/server   — HTTP + WS wiring, serves console build
  scenarios/                        — declarative scenario configs
  tools/                            — tool modules
  runs/                             — SQLite files, one per run (gitignored)
```

**`core` depends on nothing.** It is the contract between every other package. Keeping it dependency-free stops engine concerns from leaking into shared types.

**Tool modules import only from `core`.** The `Tool` interface lives in `core`; the registry's loading logic lives in `engine`. This keeps the extension surface narrow.

**`server` is thin.** Wiring and static file serving. If something non-trivial lands here, it belongs in `engine`.

### 9.1 Tooling

| Concern | Choice | Notes |
|---|---|---|
| Language | TypeScript | Strict, see §9.2 |
| Runtime | Node 22+ | Pinned via `.nvmrc` and `engines` |
| Package manager | pnpm workspaces | Version pinned via `packageManager` |
| Schema/validation | Zod | One definition → TS type, runtime validation, JSON Schema for tool defs |
| Concurrency | p-limit | The think phase pool |
| Test runner | Vitest | |
| Property testing | fast-check | |
| Lint + format | Biome | Single tool, single config, no ESLint/Prettier conflict |
| Git hooks | husky + lint-staged | Format and lint only changed files |
| Commits | commitlint, conventional | Enables changelog generation later |
| Dev execution | tsx | |
| Database | better-sqlite3 | Synchronous; the engine is single-threaded |

Zod earns its place at the model-output boundary — agents will return malformed actions and that needs runtime validation, not a cast. The same schema generates the tool definition sent in the prompt, so there is one source of truth per tool.

Biome over ESLint + Prettier: one binary, one config file, substantially faster, and no formatter/linter rule conflicts to arbitrate.

### 9.2 TypeScript configuration

A base `tsconfig.json` at the root, extended per package. Non-negotiable compiler options:

```jsonc
{
  "strict": true,
  "noUncheckedIndexedAccess": true,   // array access returns T | undefined
  "exactOptionalPropertyTypes": true,
  "noImplicitOverride": true,
  "noFallthroughCasesInSwitch": true,
  "verbatimModuleSyntax": true,
  "isolatedModules": true,
  "moduleResolution": "bundler",
  "target": "ES2023"
}
```

`noUncheckedIndexedAccess` matters more here than in most projects: the resolver indexes into agent maps, location tables, and event arrays constantly, and a silent `undefined` corrupts a run in ways that surface ticks later.

**Project references** between workspace packages so `tsc --build` gives incremental typechecking and enforces the dependency graph — `core` cannot import from `engine`, and the compiler says so rather than a lint rule.

### 9.3 Lint rules worth enforcing

Beyond Biome's recommended set:

- **`noExplicitAny`** — error, not warning. Model output is the one place `unknown` plus a Zod parse is correct.
- **`useExhaustiveSwitch`** — event type and tick phase are discriminated unions; a missing case must fail the build.
- **`noFloatingPromises`** — the narrator and provider are async; a dropped promise silently swallows errors.
- **Import boundaries** — tool modules may import only from `@theogony/core`. Enforce with Biome's `noRestrictedImports` so the extension surface can't quietly widen.
- **No `console.*` in `engine`** — structured logging only, so run output stays parseable.

### 9.4 Scripts

```
pnpm dev            engine + console, watch mode
pnpm typecheck      tsc --build, no emit
pnpm lint           biome check
pnpm format         biome format --write
pnpm check          typecheck + lint + test    (the gate)
pnpm test           full suite, no model calls
pnpm test:live      provider smoke test, manual only
pnpm build          typecheck + bundle
pnpm start          production server
pnpm sim <name>     headless run of a named scenario
```

`pnpm check` is what CI runs and what a pre-push hook runs. One command, one answer.

### 9.5 CI

GitHub Actions on push and PR: install with a frozen lockfile, then `pnpm check`. Matrix unnecessary — one Node version, the one in `.nvmrc`.

CI must never make a real model call. `test:live` is excluded by name.

---

## 10. Testing

The stub provider makes the entire engine deterministically testable with zero tokens. This is the project's main testing advantage and the suite should exploit it fully.

| Level | Target | Approach |
|---|---|---|
| Unit | Tools | `resolve` is pure — assert on returned events directly |
| Property | Invariants | fast-check over arbitrary action sequences |
| Golden replay | Determinism | Snapshot a seeded run's event log; assert byte-match |
| Fork equivalence | Hidden state | Fork with no changes, assert branches produce identical logs |
| Integration | Whole scenarios | Assert on projections, not internals |

**Invariants worth property-testing:** power never goes negative, the event log is strictly ordered by `(tick, seq)`, projections are idempotent under replay, no agent observes an event its visibility spec excludes.

**Golden replay is the highest-value test in the suite.** A fixed seed plus scripted stub responses must produce a byte-identical event log on every run. When it drifts, something has violated a determinism invariant — and it catches that far earlier than noticing a fork diff looks wrong.

**Fork equivalence catches state living outside the log**, which is the §6.2 failure mode and the hardest one to find by inspection.

Scenarios are the test fixture format. A three-god, two-location scenario with the stub provider should be the base case most integration tests build on.

---

# Part B — Console

## 1. Product framing

**What it is:** an observation and intervention console for a running multi-agent simulation. Closer to a mission control display or a trading terminal than to a game.

**Primary user:** the developer, watching a tick-based simulation unfold, trying to understand *why* agents did what they did, and occasionally perturbing the system.

**Secondary user:** a spectator watching a replay, who wants narrative rather than telemetry.

### Design principles

1. **Instrument, not game.** Dense, calm, information-first. The myth is carried by content, not chrome. No marble textures, no gold filigree, no parchment.
2. **Intent before outcome.** Show what agents *tried* to do, then what actually happened. Failed intent is where the meaning is.
3. **One entity, one identity.** A god looks identical everywhere it appears.
4. **Color is a data channel.** Every hue carries meaning. Nothing is colored for decoration.
5. **Progressive disclosure.** Glanceable at the top level, deep on click. Never both at once.
6. **Two clocks.** The simulation clock (ticks) and the reading clock (the user's attention) are different. The UI must support both scrubbing and pausing.

### Technical shape

React + TypeScript + Vite, building to static files served by `@theogony/server`.

- **Canvas for the map and relationship graph** — `react-konva` or `pixi.js` for the map, `d3-force` for graph layout. Dozens of tokens animating per tick plus an intent overlay will thrash DOM layout.
- **DOM for everything else.** Roster, inspector, feed, controls — text and tables, where DOM gives selectable text (which matters in the inspector).
- **TanStack Table** for the roster; virtualize the event log, which will run to thousands of rows.
- **State:** Zustand or similar, kept small. Client state is essentially `{ branch, tick, selection }` plus a projection cache. The server owns truth.
- **Transport:** WebSocket streaming appended events, folded into projections client-side — the console is just another projection consumer. Scrub-to-arbitrary-tick fetches a snapshot over HTTP and replays forward.
- **No component library with strong opinions.** Radix primitives plus the design system tokens below.

---

## 2. Design system

Build this before screens. Tokens plus roughly six components.

### 2.1 Tokens

**Color — semantic channels.** Each channel is reserved. Do not reuse a channel for decoration.

| Channel | Encodes | Notes |
|---|---|---|
| Hue | Allegiance / faction / location | ~6 distinguishable hues max |
| Saturation or fill weight | Power level | Same hue, lighter = weaker |
| Red | Belief divergence, conflict, violation | Reserved. Never decorative. |
| Amber | Warning, pending, unresolved | Declared-but-unexecuted intent |
| Green | Confirmed, upheld, resolved | Oath upheld, prophecy fulfilled |
| Neutral gray | Structure, chrome, inactive agents | Default for everything unencoded |

Dark mode is primary; light mode must also work. Every color is a token, never a literal.

**Typography**

- **Sans** — all telemetry, labels, controls, numbers. The default.
- **Mono** — event IDs, tick numbers, raw log lines, tool names, JSON.
- **Serif** — the myth feed only. The one place the fiction speaks.

Three sizes for data (11/13/15) and three for headings. Two weights only.

**Density.** A compact and a comfortable setting as a single switch. Map and inspector want compact; myth feed and replay want comfortable.

**Motion.** Motion communicates state transition, not delight. One duration for state changes, one for token movement. Everything must be instant-able — a reduce-motion setting that makes transitions immediate, because during debugging animation is friction.

**Touch targets.** 44pt minimums throughout. Costs nothing on desktop and keeps a future tablet spectator view viable (§6).

### 2.2 Components

| Component | Purpose | Requirements |
|---|---|---|
| `AgentBadge` | The identity primitive | Glyph + name + faction hue + power indicator. Three sizes: inline (in log text), row (roster), token (map). Identical colors in all three. |
| `EventRow` | One entry in the log | Tick, actor badge, verb, target, outcome state. Color-coded by outcome, not by actor. |
| `LocationNode` | A place on the map | Name, occupant stack, count badge, expand affordance. |
| `StatDelta` | A number that changed | Value plus signed delta since last tick. Used for power, worship, trust. |
| `TrustEdge` | Relationship between two agents | Thickness = strength, sign = trust vs. debt vs. enmity. |
| `InterventionControl` | A human lever | Consistent shape for all levers, with consequence shown before commit. |

`AgentBadge` is the load-bearing one. It appears in five surfaces and divergent styling across them is what makes these dashboards unreadable.

### 2.3 Iconography

- **Attributes, not portraits.** Trident, owl, thunderbolt, caduceus, anvil. Greek iconography was attribute-based; symbols also read at 24px where faces do not.
- Source: game-icons.net (CC BY 3.0, ~4,180 monochrome SVGs, inherits `currentColor`). Attribution required. Available via `@iconify/react`.
- Portrait art permitted in the agent inspector only, where there is room.
- Forged tools (Part A §5.4) need generated glyphs matching the same constraints: monochrome, bold silhouette, transparent background, no fine detail. Cache by tool ID.

### 2.4 Labeling rule

Icon plus name everywhere, with one exception: on the map, drop to icon-only when a location holds more than ~5 agents and surface the roster in a tooltip. Labels anchor *below* tokens, never beside — beside means the label flips direction as tokens cross and the layout jitters every tick.

Include the domain alongside the name in roster and inspector contexts ("Hermes · messenger"). Do not assume the viewer knows which god does what.

---

## 3. Surfaces

### 3.1 Global chrome (persistent)

- Tick counter and current phase, mapped from the engine's phase machine (Part A §3.1)
- Run state: playing, paused, stepping, stalled
- Transport controls: play, pause, step one tick, speed
- Cost meter (tokens per tick, running total)
- Divergence alarm — a single indicator that lights when the pantheon's collective false-belief count crosses a threshold. The "something interesting is happening" signal.

### 3.2 World map — primary view

The default surface. Shows *where* things are and *what is being attempted*.

- Locations as nodes: Olympus, Parthenon, Tartarus, mortal regions. Not a literal geographic map — a graph layout is fine and probably better.
- Agents as tokens within locations, clustered with a count when crowded.
- **Intent overlay:** during the engine's `declared` phase, render proposed actions as dashed, ghosted arrows. On resolution, successful ones become solid; failed ones fade with a brief failure marker. **This is the single most important feature of this screen** — the `declared` phase exists in the engine specifically to make it possible.
- Travel: tokens animate between locations on resolution, duration proportional to travel cost.
- Mortal population as a background density layer per region — heat or dot density, not individual entities.
- Click a location → location detail. Click an agent → inspector.

### 3.3 Roster

A compact sortable table of all live agents.

Columns: badge, domain, location, power (with delta), worship share, false-belief count, active oaths, model tier.

The false-belief count comes from diffing an agent's structured beliefs (Part A §7) against ground truth. **It is the emotional center of this screen** — how the user spots that someone has been successfully deceived. Red on nonzero.

### 3.4 Agent inspector

The deep-dive surface. A panel, not a modal — the user needs the map visible alongside.

For the selected agent at the selected tick:

- Identity: portrait, name, domain, faction, tier
- **Exact assembled context** — the literal prompt the agent received, verbatim, not a summary. Non-negotiable. This is the primary debugging artifact and the thing that makes the console a tool rather than a demo.
- Reasoning trace for this tick (extended thinking, where enabled)
- Declared intent vs. resolved outcome
- Tool calls made, with arguments and results
- Belief state, with divergences from ground truth flagged
- Inbox, with a provenance marker on any message that was injected or falsified
- Trust vector: how this agent rates every other agent
- Oaths sworn, with conditions and penalty
- Resource ledger: power in, power spent

Tabs acceptable here. This is the one screen permitted to be dense to the point of overwhelming.

### 3.5 Relationship graph

Force-directed graph, agents as nodes, trust as edges.

- Edge thickness = strength, color = valence (trust / debt / enmity)
- Edges that flipped in the last N ticks get emphasis
- A time slider that morphs the graph beats a static snapshot — coalition formation is only visible as motion

### 3.6 Myth feed

The narrative surface. Serif, comfortable density, generous line height.

- Model-generated prose rendering of each tick's events, from the engine's narrator
- Each paragraph links back to the underlying events
- A toggle to interleave the raw event log alongside, mono, dimmed
- Must read as a standalone artifact — this is what gets screenshotted and shared

### 3.7 Intervention panel

Each control shows its consequence before commit. All interventions are logged as divine-interference events (Part A §8).

| Lever | Interaction |
|---|---|
| Oracle / omen | Free-text prophecy composer, previewing which agents will receive it |
| Whisper | Compose a private message; select recipient and the agent it will appear to be from |
| Reveal truth | Pick a private event, publish it to the public log |
| Fate card | Choose a global event (famine, war, plague, hero born); shows affected regions before commit |
| Possession | Take direct control of one agent for one tick; the UI becomes that agent's action composer |
| Nerf / buff | Adjust power budget, revoke a tool, change model tier |
| Mortal petition | Write a prayer as a mortal; choose which god receives it |

Divine-interference events must be visually distinct from agent actions everywhere they appear. The user must always be able to tell which emergent behaviour was theirs.

### 3.8 Timeline & fork

A persistent scrubber across the bottom of the app.

- Scrub to any tick; all surfaces reflect the selected tick
- Event density markers along the track so significant moments are findable
- **Fork from here** — branch at the selected tick (Part A §4.1: one row, no copying)
- Branch selector when more than one timeline exists
- **Diff view:** two branches side by side, showing where they diverged and what differed. This is the analytical payoff of the whole event-sourced design.

---

## 4. States to design

Often skipped, and each will occur:

- **Empty** — no simulation running; a run configurator
- **Thinking** — a tick in flight. Must show *which agents have declared and which are still working* (Part A §2.3), not a spinner.
- **Stalled** — auth failure, quota exhaustion, or model error. Clearly distinguishable from thinking, with the specific cause named.
- **Equilibrium** — nothing has changed for N ticks; surface this and offer the fate-card lever
- **Agent death** — a god fades; roster and map need graceful removal, and the vacancy must read as contested
- **Cost ceiling** — the run is paused because a budget was hit

---

## 5. Explicit non-goals

- No fantasy game skin: no marble, no laurel borders, no gold gradients
- No real-time animation loop; this is tick-based and animation is transitional only
- No direct commanding of agents outside possession mode — the user perturbs, they do not puppet
- No decorative color
- No Electron; no mobile framework

---

## 6. Tablet spectator view (later)

Not in initial scope, but two decisions now keep it cheap: 44pt touch targets, and every hover-revealed affordance having a tap equivalent.

The eventual tablet target is a *spectator* subset — myth feed, map, roster, scrubber, and a few levers — as a responsive breakpoint on the same app, installable as a PWA. Not the full instrument, which is mouse-and-keyboard work.

---

## 7. Build order

Engine and console interleave. The engine must reach step A5 before the console starts.

**Engine**

| # | Step |
|---|---|
| A1 | `core` — event schema and `Tool` interface as TypeScript types. The contract everything depends on. |
| A2 | Persistence: SQLite layer, repository interface, branch reads |
| A3 | Tick machine with the stub provider — a full simulation, zero model calls |
| A4 | Resolver, two or three tools, three-god scenario |
| A5 | Golden replay and fork equivalence tests — lock determinism in before it can drift |
| A6 | Context assembler |
| A7 | Subscription provider, retry and backoff |
| A8 | Mortal sim |
| A9 | Projections: beliefs, trust, worship |
| A10 | API and WebSocket |
| A11 | Forged tools |

**Console** (begins after A10)

| # | Step |
|---|---|
| B1 | Tokens and `AgentBadge` |
| B2 | Roster + agent inspector — a simulation is debuggable with only these two |
| B3 | World map with intent overlay |
| B4 | Timeline scrubber |
| B5 | Myth feed |
| B6 | Intervention panel |
| B7 | Relationship graph and branch diff |

A1–A5 give a working deterministic simulation, exhaustively tested, that has never spent a token. Reach that before anything else. B1–B3 are the working product; everything after is amplification.
