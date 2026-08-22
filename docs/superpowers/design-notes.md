# Olympus Console — Design Notes

Source: `/Users/djcopley/Developer/theogony/design/Olympus Console.dc.html` (1494 lines — a
Claude Design `.dc.html` export). Design system: `/Users/djcopley/Developer/theogony/design/_ds/`
("Pantheon Design System", namespace `PantheonDesignSystem_205716`).

This digest is exhaustive but not a substitute for the raw file — line numbers below refer to
the `.dc.html` file as read on 2026-08-21/22 (1494 lines total) and to `_ds/_ds_bundle.js`
(2847 lines, has a JSON manifest comment on line 1).

Read alongside `/Users/djcopley/Developer/theogony/design/_ds/readme.md`, which is the actual
design-system spec (encoding contract, content voice rules, caveats). This file is fixture-only:
"Nothing in the kit reflects a real run."

---

## 1. Overall layout — the app shell

Root grid (dc.html line 25), full viewport, no page scroll:

```css
display: grid;
grid-template-rows: 44px auto 1fr 86px;
grid-template-columns: minmax(0, 1fr);
height: 100vh; overflow: hidden;
background: var(--surface-canvas);
```

Four stacked rows:

1. **Top bar — 44px, fixed.** Never scrolls. `border-bottom: 1px solid var(--border-line)`,
   `background: var(--surface-panel)`. Left-to-right, each cluster separated by a
   `1px solid var(--border-hair)` vertical rule:
   - **Wordmark cluster**: `PANTHEON` (bold, 13px `--size-data-s`, `letter-spacing: 0.18em`,
     `--text-primary`) + run id in mono, muted (`run_41`).
   - **Transport cluster**: step-back button (glyph `backward-time`), play/hold button (glyph
     toggles `play-button`/`pause-button`, label toggles `run`/`hold`), step-forward button
     (glyph `fast-forward-button`), speed button (mono, cycles `1x → 2x → 4x → 1x`).
   - **Tick/phase cluster**: big mono tick label (`t418`, `--size-data-l`) + three phase pills
     `DECLARATION` / `RESOLUTION` / `CONSEQUENCE`, the active one lit with
     `color-mix(in oklab, var(--f-olympus) 30%, transparent)` background and `--text-primary`
     fg, inactive ones transparent/`--text-inactive`. Each pill has a tooltip explaining the
     phase (see §4).
   - **Divergence alarm**: clickable, glyph `split-cross` + label `divergence` + `3/2` style
     mono readout (`{count}/{threshold}`). Lit (red `--conflict-fill`/`--conflict-hi`) once
     `divergence >= threshold` (fixture: divergence hard-coded to 3, threshold from
     `props.divergenceThreshold`, default 2). Click routes to Roster view.
   - Flexible spacer.
   - **Cost cluster** (right-aligned, stacked two lines, mono, muted): `$0.41/tick` and
     `$183.60 run`.

2. **Banner row — `auto` height, collapses to 0 when absent.** Controlled by `hasBanner`
   (only true for `runState` = loading/stalled/equilibrium, not for running/empty). Layout:
   glyph, uppercase bold label, body text, spacer, then a row of `AgentBadge` (`size="row"`)
   for "who's still thinking." Background/fg/line per run state (see §2 States).

3. **Main region — `1fr`, the only scrolling region** (each inner panel manages its own
   scroll). Grid: `72px` icon rail + `1fr` content area.
   - **Icon rail (72px, fixed, no horizontal scroll, vertical `pn-scroll`)**: one button per
     `RAIL` entry (glyph 20px + uppercase label below, `letter-spacing: 0.04em`), active item
     gets `--surface-selected` bg + 2px left border in `--f-olympus`. Below the list (flex
     spacer pushes down): three small mono toggle buttons — density (`compact`/`comfy`), motion
     (`motion`/`instant`), theme (`dark`/`light`) — each 20px tall, hairline border.
   - **Content area**: one of 8 mutually-exclusive views selected by `state.view` via `sc-if`
     (`isMap`, `isRoster`, `isInspector`, `isGraph`, `isMyth`, `isLevers`, `isDiff`, `isEmpty`).
     See §2 for each.

4. **Bottom scrubber — 86px, fixed.** `border-top: 1px solid var(--border-line)`,
   `background: var(--surface-panel)`. Top strip (30px): `timeline` label, branch pill buttons
   (`run_41 · main`, `run_41b · fork @t411`), spacer, mono readout (`t418 · declaration`),
   `fork from here` button. Below: a canvas-drawn tick-density bar chart (`track()` method,
   see §6) spanning ticks 372–430, click any bar to jump `{tick, phase:0, playing:false}`.

**Density switch** (`data-density`, "compact" default / "comfortable") changes `--row-h`,
`--pad-x/y`, `--gap-*`, `--panel-pad`, `--font-size-row` globally (see §6). Myth view force-sets
`data-density="comfortable"` locally regardless of the global toggle (dc.html line 480).

**Theme switch** (`data-theme="dark"|"light"`) and **motion switch**
(`data-motion="instant"`) are top-level `data-*` attributes on the root grid div.

---

## 2. Views / surfaces

Selected via the 72px icon rail. `RAIL` array (script, ~line 706):

| key | label | glyph | tooltip title |
|---|---|---|---|
| `map` | MAP | `island` | "World map — where things are and what is being attempted" |
| `roster` | ROSTER | `scales` | "All live agents" |
| `inspector` | AGENT | `magnifying-glass` | "Agent inspector" |
| `graph` | TRUST | `chained-heart` | "Relationship graph" |
| `myth` | MYTH | `scroll-unfurled` | "Myth feed" |
| `levers` | LEVERS | `third-eye` | "Intervention panel" |
| `diff` | DIFF | `backward-time` | "Branch diff" |

Plus an 8th, non-rail state: **Empty / no-run** (`isEmpty`), shown whenever
`props.runState === 'empty'` regardless of `view`.

### 2.1 Map (`isMap`, dc.html ~108–229)

Two-column grid: `1fr` map plate + `320px` right panel.

**Map plate** (`background: var(--map-bg)` + 48px 1px grid lines in `--map-grid` via two
linear-gradients — the only textured surface in the product):
- Click on empty plate area clears selection (`clearExpanded`, checks `e.target === e.currentTarget`).
- Two absolutely-positioned SVG/DOM overlay layers, `pointer-events: none`:
  - **Mortal density layer** (`mortalBlobs()`): one radial-gradient blob per populated place,
    radius `60 + (pop/41200)*90`, opacity scaled by pop share — pure decoration, "mortal
    density," toggled by `props.showMortalDensity` (default true).
  - **Intent overlay layer** (`arrows()`): SVG `viewBox="0 0 100 100"` quadratic-bezier arrow
    per intent whose `from !== to`, colored by phase/outcome (`--pending` dashed while
    declaration phase, `--upheld` solid once resolved-and-upheld, `--conflict` solid if
    resolved-and-failed), plus a small `failed` chip (uppercase, red) floating at the arrow
    midpoint for conflicts once resolution has run. Toggled by `props.showIntentOverlay`
    (default true).
- **7 `LocationNode` tokens**, absolutely positioned by hand-picked `left/top` percentages
  (not data-driven in the template, though `PLACES[k].x/y` exist in state and match):
  Olympus (50%,10%), Parthenon (19%,33%), Delphi (78%,28%), Aegean (49%,50%), Thebes (15%,71%),
  Eleusis (44%,84%), Tartarus (82%,72%). Each carries `name`, `glyph`, `faction`, `occupants`,
  `expanded`, `selected`, `onToggle`, `onSelectAgent`.
- **Legend chip** (top-left, `s-5` inset, translucent panel `color-mix(... var(--surface-panel)
  88%, transparent)`): "intent overlay" label + three line-swatches (`declared` = dashed amber,
  `resolved` = solid green, `failed` = solid red) + one dot swatch ("mortal density").

**Right panel (320px)**: header row (34px) with `pn-label` heading (`panelHeading`) and mono
`panelId`. Body switches on whether a place is selected (`isWorld` vs `isPlace`):
- **World (no place selected)**: `mortals · all regions` StatDelta pair (POPULATION, WORSHIP%);
  `places` list (all 7 locations, glyph+hue, name, kind = "N mortals · N% worship" or "divine
  seat", inline AgentBadges of occupants or "no god present"); `declared this tick · all places`
  — every INTENT rendered as a mini row (`t{tick}` + actor AgentBadge inline + OutcomeChip,
  then `**verb** → target`).
- **Place selected**: `mortals` StatDelta pair; `present` — occupant AgentBadges (`size="row"`,
  domain shown, clickable → inspector); `declared this tick` — that place's intents, same row
  shape plus a third mono line `{id} · {detail}`.

### 2.2 Roster (`isRoster`, ~231–275)

Header (34px): `roster` label, count (`rosterCount`, e.g. "8 live · 1 dead"), spacer, `sort`
label + 4 sort toggle buttons (`worship`, `power`, `divergence`, `oaths` — active one
`--text-primary`, others `--text-muted`).

Column header row (28px, grid `1.5fr 1.1fr 1fr 76px 96px auto auto 0.9fr`): `agent` `domain`
`location` `power` `worship` `divergence` `oaths` `model tier`.

Scrollable row list, same 8-column grid, `min-height: var(--row-h)`, selected row gets
`--surface-selected` bg:
- `AgentBadge` (row, `inactive` when dead)
- domain (muted)
- location (or `vacated t{tick}` in `--conflict-hi` if dead)
- `StatDelta` for power (size s, `hue-ref` = faction)
- `StatDelta` for worship (size s, unit `%`, precision 1)
- divergence count as a mono pill (red bg/fg if >0, else transparent/inactive)
- oaths count (mono) or `—`
- model tier (mono, muted) — e.g. `opus-4.6`, `sonnet-4.6`, `haiku-4.6`

Fixed footer alert row (not a data row — always present in the fixture): red-tinted bar,
glyph `split-cross`, text: *"Ares died at t402. War is unclaimed: Athena and Hades both moved
toward the vacancy at t414."*

### 2.3 Agent Inspector (`isInspector`, ~277–449)

Two-column grid: `1fr` main + `300px` right rail.

**Main column**:
- Header (44px min): `AgentBadge` (row, domain shown) + mono `insId` (`agent_poseidon`) +
  spacer + mono tier + mono `t{tick} · {phase}`.
- **Tab strip** (underline style, `border-bottom: 2px solid`, active tab's underline colored
  `var(--f-{faction})`): **Assembled context**, **Reasoning**, **Intent & tools**, **Beliefs**,
  **Inbox**, **Trust & oaths**, **Ledger**.
- Tab bodies (`pn-scroll`, `background: var(--surface-canvas)`):
  - **Assembled context**: `exact assembled context` label + mono token count
    (`ctxTokens`, e.g. "3,912 tokens · cached 2,180") + a bordered/inset code block
    (`--surface-inset`) of monospace lines; lines can carry a red inline flag chip
    (divergence annotations) — see §4 for exact copy.
  - **Reasoning**: `reasoning trace` label + note (extended-thinking budget or "disabled at
    this tier"); paragraphs in `--size-data-l`/22px, max-width 760px.
  - **Intent & tools**: `declared intent` (h3-size verb→target + mono id) + `resolved outcome`
    (colored by pending/upheld/conflict) + `tool calls` list, each a bordered card with mono
    tool name, mono args (JSON-ish string), mono result colored by tone.
  - **Beliefs**: `belief state against ground truth` — 4-col grid (`claim` / `agent believes` /
    `ground truth` / `state`), divergent rows get `--conflict-fill` bg and `divergence` mark
    vs `agrees` mark.
  - **Inbox**: `inbox · provenance marked` — cards per message: mono id, "from {sender}[
    carried by {via}]", mono tick, and a provenance pill: `authentic` (muted, no fill),
    `operator-injected` (amber), `operator-falsified` (red).
  - **Trust & oaths**: `trust vector` (list of `TrustEdge`, variant row) then `oaths sworn`
    (grid `1.6fr 1fr 0.9fr auto`: oath text / condition / penalty / state) or, if none, the
    line *"No oaths held. This agent has never bound itself."*
  - **Ledger**: `resource ledger · this tick` — label/value rows (worship received, tool
    calls, travel, oath collateral held), max-width 520px.

**Right rail (300px)**:
- `portrait` header (34px) + a 150px bordered inset box, centered muted text
  *"no portrait asset"* — intentionally empty per readme caveat #3.
- `at a glance`: location / faction / tier key-value rows.
- `levers on this agent`: two `InterventionControl`s — *"Whisper to {name}"* (tone `caution`,
  glyph `caduceus`) and *"Take possession of {name}"* (tone `violating`, glyph `eye-target`).

### 2.4 Relationship graph (`isGraph`, ~451–477)

Rows grid: `34px` header / `1fr` plate / `64px` scrubber.
- Header: `relationship graph` label + 3 legend swatches (`trust` solid gray, `debt` dashed
  amber, `enmity` solid red) + spacer + a flip-note (colored red once a flip is visible at the
  current graph tick, else muted "No edge has flipped in the last 6 ticks. Coalitions are
  stable.").
- Plate: same map-grid background as the world map. `ResizeObserver`-measured (`plateRef`),
  9 `AgentBadge` tokens (`size="token"`) placed on a circle (`graphVals()`: polar layout,
  `r = max(60, min(W,H)*0.38)`), `TrustEdge` (`variant="map"`) lines drawn in an absolutely
  positioned SVG sized to the plate.
- Footer: `morph to tick` label + `<input type="range" min="390" max="418">` scrubber +
  mono tick readout. Changing it can flip an edge's kind (e.g. Poseidon→Zeus trust→enmity at
  t411; Apollo→Poseidon at t416) via the `flip` 5th tuple element in `TRUST`.

### 2.5 Myth feed (`isMyth`, ~479–508)

Forces `data-density="comfortable"`. `background: var(--myth-bg)` (the one warm surface).
Header (40px): `myth feed` label, spacer, `raw log shown`/`raw log hidden` toggle button.
Body: centered column, `max-width: 720px`, one entry per myth (see §4 for full copy), each:
- `<h2>` serif title (`--size-h2`, `--text-myth`)
- `<p>` serif body (`--size-h3`/`--lh-myth`, `text-wrap: pretty`)
- footer row: mono tick-link button (click jumps map view to that tick) + mono event-id list
- optional raw-log block (only when toggle on): thin left border, mono muted lines of the
  underlying telemetry (e.g. `t418 poseidon denies_passage aegean pending ev_9f31c`) — this is
  the deliberate seam between myth voice and telemetry voice.

### 2.6 Levers / intervention panel (`isLevers`, ~510–550)

Two-column grid: `1fr` composer+levers, `320px` right rail (`divine interference` log).

**Left**: `prophecy composer` — label, `<textarea rows=3>` styled serif (`--font-serif`,
`--size-data-l`/22px) over `--surface-inset`, helper line *"Delivered as an oracle reading.
Recipients are previewed on the lever below before commit."* Then 3 lever groups (`speech`,
`truth`, `the agent itself`), each a bordered-bottom header (`pn-label` title + muted note) and
a stack of `InterventionControl`s (see §3 for the component's arm/commit/cancel state machine
and exact copy per lever in §4/§5).

**Right (320px)**: `divine interference` header; body explains *"Every lever you commit is
written to the event stream as interference, not as an agent action. This is the list of
things in the run that were yours."*; then a log of committed interventions (amber-bordered
cards, mono tick+id, label) — seeded with one fixture entry `ev_op1 · t411 · "whisper to
Poseidon as Zeus"` when nothing has been committed yet in the session.

### 2.7 Branch diff (`isDiff`, ~552–575)

Header (34px): `branch diff` label + summary sentence. Column header (28px, grid
`72px 1fr 1fr auto`): `tick` / `run_41 · main` / `run_41b · fork @t411` / `state`. Rows: per
tick, the two branches' event text side by side, diverging rows get `--conflict-fill` bg and a
red mono `diverged` mark; identical rows are plain/muted with no mark.

### 2.8 Empty / no simulation (`isEmpty`, ~577–606)

Centered column, max-width 620px, top-aligned with margin. `no simulation running` label, H1
*"Configure a run"*, subhead *"Nine gods, seven places, one operator. Ticks resolve in three
phases and every event is recorded, so any tick can be forked later."* A bordered summary card
(key/value rows: `pantheon` "9 gods · 6 factions", `default tier` "sonnet-4.6 · opus-4.6 for
power 4+", `phases per tick` "declaration · resolution · consequence", `divergence alarm`
"threshold 2 false beliefs"). Then one `InterventionControl`: *"Begin run at t0"* (tone
`neutral`, glyph `play-button`), consequence copy: *"Nine agents receive their first assembled
context and declare. Nothing is reversible except by forking."*

### 2.9 Non-view run states (banner, not a separate screen)

`props.runState` ∈ `running | loading | stalled | equilibrium | empty` drives the top banner
(and forces `isEmpty` layout for `empty`). Exact copy (script `statesVals()`, ~line 1162):

- **loading**: glyph `hourglass`, amber. *"Poseidon, Apollo and Hermes are still thinking.
  Zeus, Hera, Athena, Hades, Aphrodite and Hephaestus have declared."* Plus row of AgentBadges
  for the three still-thinking agents.
- **stalled**: glyph `split-cross`, red. *"Poseidon: provider returned 429 at 12:04:31, retry
  in 12s. This is not thinking — the tick cannot resolve until the call returns."*
- **equilibrium**: glyph `hourglass`, amber. *"No belief, power or worship change for 40
  ticks. Nothing is being contested. A fate card is the cheapest way to break it."*
- **running**: no banner.

---

## 3. Component inventory

All components come from `_ds/_ds_bundle.js` (real React source, not minified logic — this is
the authoritative implementation reference, more precise than the template markup). Source
paths per the bundle's manifest comment (line 1):

| Component | Source | Group |
|---|---|---|
| `Glyph`, `DEITY_GLYPHS`, `SYSTEM_GLYPHS`, `GLYPH_NAMES` | `components/identity/Glyph.jsx` | identity |
| `AgentBadge`, `PowerMeter` | `components/identity/AgentBadge.jsx` | identity |
| `EventRow`, `OutcomeChip` | `components/log/EventRow.jsx` | log |
| `LocationNode` | `components/map/LocationNode.jsx` | map |
| `StatDelta` | `components/telemetry/StatDelta.jsx` | telemetry |
| `TrustEdge` | `components/telemetry/TrustEdge.jsx` | telemetry |
| `InterventionControl` | `components/controls/InterventionControl.jsx` | controls |

A separate, older 5-view reference build also lives in the bundle at
`ui_kits/pantheon-console/{App,Chrome,InspectorView,LogView,MapView,MythView,ReplayView,data}.jsx`
(views: map, log, agents, myth, replay — matches the readme's canonical "five views"). The
`.dc.html` file under review is a newer 7-view superset (adds Trust graph, Levers, Diff) and
should be treated as the primary spec; the `ui_kits` source is worth a skim for `EventRow`
usage (a log/list view) since the `.dc.html` roster reuses table rows rather than `EventRow`
directly. `EventRow` itself is not used anywhere in the `.dc.html` fixture — only `OutcomeChip`
(its sibling export) is used, inside intent rows on the map view.

### `Glyph`

```
Glyph({ name, src, size = 16, title, style, ...rest })
```
- If `!src && GLYPH_PATHS[name]` exists: renders inline `<svg viewBox fill="currentColor">`
  with `dangerouslySetInnerHTML` of the path data. 53 baked-in silhouettes (game-icons.net,
  CC BY 3.0) — full list in `GLYPH_PATHS` (bundle lines ~19–131), e.g. `lightning-trio`,
  `crown`, `owl`, `trident-shield`, `caduceus`, `lyre`, `crowned-skull`, `dove`, `anvil`,
  `mountaintop`, `greek-temple`, `temple-gate`, `island`, `village`, `wheat`, `castle`,
  `linked-rings`, `third-eye`, `hourglass`, `check-mark`, `split-cross`, `scroll-unfurled`,
  `magnifying-glass`, `scales`, `chained-heart`, `crossed-swords`, `play-button`,
  `pause-button`, `fast-forward-button`, `backward-time`, `plus`, `minus`, `expand`,
  `contract`, `cancel`, `eye-target`, `helmet-head-shot`, `helmet`, `bow-arrow`,
  `harpoon-trident`, `trident`, `snake`, `olive`, `grapes`, `torch`, `thunder-struck`,
  `sun-radiations`, `laurel-crown`, `column-vase`, `amphora`, `ship-bow`, `forest`, `maze`.
- Otherwise renders a `<span>` with `background: currentColor` masked to
  `assets/icons/{name}.svg` (or `src` directly) via `mask-image`/`-webkit-mask-image` —
  this is the path for **runtime-generated tool glyphs**, masked to `currentColor` so they
  obey faction/state color the same as built-ins.
- Accessibility: `role="img"`/`aria-label` when `title` given, else `aria-hidden`.
- `style.display: inline-block; flex: 0 0 auto; verticalAlign: -0.12em` (svg path) so it
  aligns with adjacent text baseline.

`DEITY_GLYPHS` (bundle ~line 133) maps 15 agent keys → `{ glyph, faction, domain }` — a
**superset** of the 9 gods actually used in the `.dc.html` fixture (`D` object): also includes
`ares` (helmet-head-shot/olympus/war — matches roster's dead-Ares fallback), `demeter`
(wheat/forge/harvest), `hestia` (torch/forge/hearth), `artemis` (bow-arrow/oracle/the hunt),
`persephone` (olive/underworld/return), `dionysus` (grapes/cyprus/ecstasy). This strongly
implies the full pantheon is 15 gods across 6 factions, even though the console fixture only
instantiates 9 + dead Ares.

`SYSTEM_GLYPHS` (bundle ~line 212) maps concept → glyph name, e.g.: `oath: linked-rings`,
`prophecy: third-eye`, `conflict: crossed-swords`, `pending: hourglass`,
`upheld: check-mark`, `violation: split-cross`, `myth: scroll-unfurled`,
`favor: laurel-crown`, `worship: sun-radiations`, `trust: chained-heart`,
`judgment: scales`, `inspect: magnifying-glass`, `watch: eye-target`, `expand: expand`,
`collapse: contract`, `cancel: cancel`, `add: plus`, `remove: minus`, `play: play-button`,
`pause: pause-button`, `step: fast-forward-button`, `rewind: backward-time`,
`temple: greek-temple`, `gate: temple-gate`, `peak: mountaintop`, `village: village`,
`island: island`, `forest: forest`, `citadel: castle`, `labyrinth: maze`, `ship: ship-bow`,
`agora: column-vase`, `cellar: amphora`, `serpent: snake`.

### `AgentBadge` (+ `PowerMeter`)

```
AgentBadge({ name, domain, glyph, faction='none', power=3, size='row',
  showDomain=false, showPower = size !== 'inline', iconOnly=false, inactive=false,
  selected=false, count, onClick, title, style })
PowerMeter({ power=0, hue='var(--f-none)', cells=5 })
```
- 3 sizes: `inline` (glyph box `--token-inline` 14px, font `--size-data-m`), `row` (box
  `--token-row` 20px), `token` (box `--token-map` 28px, radius `--r-token` = circle — "map
  tokens are the only circles in the product").
- Faction hue lookup `BADGE_HUE` gives `[fill-hue, name/glyph-hue]` per faction (`olympus`,
  `sea`, `oracle`, `underworld`, `cyprus`, `forge`, `none`).
- Plate fill = `color-mix(in oklab, {hue} {power-weight}%, transparent)` where weight comes
  from `--power-0..5` tokens (0/16/34/55/78/100%) — power encodes as **fill weight of the same
  hue**, never a separate color. `inactive` forces weight to `--power-1` and hue to
  `--f-none`.
- Glyph color: `--text-inverse` at power ≥ 4 (so it reads against the near-solid plate), else
  the faction "hi" color; `--text-inactive` if inactive.
- Optional `count` badge (small pill, bottom-right of plate) — used for "N agents" tokens.
- `token` size renders the name as a floating pill label *below* the plate (never beside — see
  readme labeling rule), background `color-mix(in oklab, var(--map-bg) 78%, transparent)`.
- `row`/`inline` sizes render name + optional `· domain` line, optional trailing `PowerMeter`
  (5 tick marks, filled up to `power`, height increases 3px/step — a tiny bar-chart glyph).
- `selected` → `--surface-selected` bg + `1px` outline in faction hue at 55% mix.

### `EventRow` (+ `OutcomeChip`)

```
OutcomeChip({ outcome='neutral', showLabel=true })
EventRow({ tick, time, actor, verb, target, outcome='neutral', eventId, detail,
  selected=false, onSelect, showId=true })
```
- `OUTCOME_STYLE` covers 5 outcomes: `upheld` (green, glyph `check-mark`), `pending` (amber,
  glyph `hourglass`), `conflict` (red, glyph `crossed-swords`), `violation` (red, glyph
  `split-cross`), `neutral` (gray, no glyph, label `—`). Each carries `fg`/`bar`/`fill`/`line`.
- `OutcomeChip`: 16px tall pill, glyph (9px) + uppercase 11px bold label, bordered/filled per
  outcome tone. This is the exact chip used throughout the `.dc.html` map/place intent rows.
- `EventRow`: full log row — grid `var(--line-2) 52px 62px minmax(120px,200px) 1fr auto auto`:
  colored left bar (outcome tone) / mono tick `t{n}` / mono time / actor `AgentBadge` (inline,
  no power) / verb (bold primary) + "→" + target + optional trailing detail (inactive color) /
  `OutcomeChip` / optional mono event id. Hover → `--surface-hover` unless selected →
  `--surface-selected`. **Not used directly in the `.dc.html` fixture** (map/place panels build
  an equivalent row shape by hand); use it as the canonical shape for any future log/list view.

### `LocationNode`

```
LocationNode({ name, glyph = SYSTEM_GLYPHS.temple, occupants=[], faction='none',
  expanded=false, onToggle, onSelectAgent, selected=false, crowdLimit=5, style })
```
- 46×46px rounded-square plate, tinted `color-mix(in oklab, {hue} 12%, var(--surface-panel))`,
  border in faction hue when `selected` else `--map-edge`; selected also gets a soft outer glow
  (`box-shadow: 0 0 0 var(--line-2) color-mix(in oklab, {hue} 30%, transparent)`).
- Count badge (pill, top-right corner overlap) always shows `occupants.length`.
- Name label below the plate (bold, primary), with an expand/collapse toggle glyph (`plus`/
  `minus` via `SYSTEM_GLYPHS.add`/`.remove`) shown only when `onToggle` supplied.
- Occupant stack below: when `expanded`, a vertical column of full `row`-size AgentBadges
  (domain + power shown); when collapsed, a horizontal wrap of `token`-size badges, capped at
  `crowdLimit` (default 5) — **"the single exception [to icon+name] is a map location holding
  more than ~5 agents: drop to icon-only tokens"** (`iconOnly = !expanded && crowded`), with a
  trailing `+N` mono counter. Tooltip on the plate lists the full roster (`name · domain` per
  line) when crowded and collapsed.

### `StatDelta`

```
StatDelta({ label, value, delta=0, unit, tone='neutral', size='m', precision=0,
  showZero=false, align='left', hueRef })
```
- **Direction is carried typographically, never by hue** — the discipline documented in the
  component's own doc-comment: pass `tone` only when the delta itself encodes a violation
  (`conflict`), a confirmed resolution (`upheld`), or a declared-but-unexecuted change
  (`pending`); default `neutral` (muted gray) for a plain rising/falling number.
  `STAT_TONE = { neutral: --text-muted, upheld: --upheld-hi, pending: --pending-hi,
  conflict: --conflict-hi }`.
- Sizes `s`/`m`/`l` scale value/delta font sizes (`--size-data-m`/`l`/`h2`).
- Renders optional `pn-label` above, then value (mono, bold, `hueRef` colors it
  `var(--f-{hueRef}-hi)` when given, e.g. faction-colored power numbers in the roster) + unit
  suffix, then a delta line with a **▲/▼/·** glyph (the *only* typographic pictograph exception
  besides the `·` domain separator) and signed magnitude (`+N` / `−N`, en-dash minus, not
  hyphen) — or `0` when `showZero` and flat. Delta line omitted entirely when `delta === 0` and
  `showZero` is false.

### `TrustEdge`

```
TrustEdge({ from, to, strength=0.5, kind='trust', value, variant='row',
  x1,y1,x2,y2, onClick, highlighted=false })
```
- `EDGE_KIND`: `trust` (`--n-6` solid — "a relationship is not an outcome," so trust is
  explicitly *not* green), `debt` (`--pending` dashed `3 3`), `enmity` (`--conflict` solid).
- `thickness(strength) = 1 + round(clamp01(strength) * 5)` → line width 1–6px, so **strength
  is encoded purely as stroke width**, never opacity or color saturation (opacity is instead
  reused for `highlighted` emphasis: 0.5 normal / 0.95–1 highlighted).
- `variant="map"`: bare SVG `<line>` between absolute `x1,y1 → x2,y2`, `vectorEffect:
  non-scaling-stroke` (used on the Trust graph view and, conceptually, for map arrows).
- `variant="row"` (default): grid `minmax(90px,1fr) 72px minmax(90px,1fr) 54px` — `from`
  AgentBadge (inline) / centered 68px swatch line + kind label (uppercase 11px, colored by
  kind) / `to` AgentBadge (inline) / right-aligned mono value (`value` prop or
  `round(strength*100)%`).

### `InterventionControl`

```
InterventionControl({ label, glyph = SYSTEM_GLYPHS.oath, cost=[], consequence,
  tone='neutral', state='idle', disabled=false, blockedReason, onArm, onCommit,
  onCancel, hint })
```
This is the human-lever primitive; its whole point (per its doc-comment) is that **cost and
consequence are ALWAYS visible before commit, and arming is a separate, reversible step** —
never a bare button that fires on one click.
- `LEVER_TONE`: `neutral` (`--text-primary` / `--border-strong` / `--surface-raised` /
  accent `--f-olympus-hi`), `caution` (amber pending-* tokens), `violating` (red conflict-*
  tokens).
- States: `idle` (collapsed row, click = arm), `armed` (border+fill switch to tone color,
  expands to show Cost/Consequence/Commit+Cancel buttons, click on the header row = cancel),
  `committing` (Commit button shows "Committing…", disabled), `committed` (glyph swaps to
  `SYSTEM_GLYPHS.upheld`/check-mark, header text turns `--upheld-hi`, status label
  "committed", header button disabled), `blocked` (or `disabled` prop — 55% opacity,
  "not-allowed" cursor, status label "blocked").
- Collapsed row: glyph (16px) + label (flex 1, bold) + right-aligned uppercase mono status
  word (`blocked` / `committed` / `committing…` / `armed` / `arm`).
- Expanded body (only while `armed`/`committing`): `Cost` — a `pn-label` then one row per
  `cost` item (`{label, value, tone}`, value mono colored by optional tone); `Consequence` —
  `pn-label` then body text (`text-wrap: pretty`); action row — `Commit` button (tinted by
  tone's accent color, 22%-mix background) + plain `Cancel` button.
- `(hint || blockedReason)` line shown below when not armed — this is the refusal-explains-
  itself mechanism from the readme's content rules (e.g. "Replay is read-only while the
  simulation is running…").

---

## 4. Exact copy inventory

Chrome / labels (verbatim):
- Wordmark: `PANTHEON` — `letter-spacing: 0.18em`, bold, 13px.
- Transport tooltips: "Step back one tick", "Play / hold the run", "Step one tick", "Tick speed".
- Phase pills: `DECLARATION`, `RESOLUTION`, `CONSEQUENCE`. Tooltips: "agents declare one action
  each" / "declarations are adjudicated against each other and the world" / "world state,
  power, worship and beliefs update".
- Divergence control tooltip: "Pantheon false-belief count against threshold".
- Rail button titles: see §3 `RAIL` table above.
- Rail toggle titles: "Row density", "Transitions, or instant", "Dark or light".
- Map legend: `intent overlay`, `declared`, `resolved`, `failed`, `mortal density`.
- Roster: `roster`, `sort`, column headers `agent domain location power worship divergence
  oaths model tier`, sort labels `worship power divergence oaths`.
- Roster footer alert: *"Ares died at t402. War is unclaimed: Athena and Hades both moved
  toward the vacancy at t414."*
- Inspector tabs: `Assembled context`, `Reasoning`, `Intent & tools`, `Beliefs`, `Inbox`,
  `Trust & oaths`, `Ledger`.
- Inspector section labels: `exact assembled context`, `reasoning trace`, `declared intent`,
  `resolved outcome`, `tool calls`, `belief state against ground truth` (columns `claim`
  `agent believes` `ground truth` `state`), `inbox · provenance marked`, `trust vector`,
  `oaths sworn`, `resource ledger · this tick`, `portrait`, `at a glance`, `levers on this
  agent`.
- No-oaths empty state: *"No oaths held. This agent has never bound itself."*
- No portrait: *"no portrait asset"*.
- Resolved-outcome states rendered as text: `unresolved — declaration phase`, `failed`,
  `upheld`, or `no declaration this tick` → `—`.
- Provenance pill labels: `authentic`, `operator-injected`, `operator-falsified`.
- Trust graph: `relationship graph`, legend `trust` `debt` `enmity`, `morph to tick`. Flip note
  (dynamic): *"Poseidon → Zeus flipped trust 0.68 → enmity 0.12 at t411. Apollo → Poseidon
  turned to enmity at t416."* / *"No edge has flipped in the last 6 ticks. Coalitions are
  stable."*
- Myth feed: `myth feed`, toggle labels `raw log shown` / `raw log hidden`. Titles present:
  "The Strait Is Closed", "What Hermes Was Told", "Thebes Counts Its Grain", "The Oath at the
  Black River" (full bodies quoted in the readme excerpt and script — myth voice: past tense,
  no numbers/IDs).
- Levers: `prophecy composer`, helper *"Delivered as an oracle reading. Recipients are
  previewed on the lever below before commit."*; group titles `speech` / `truth` / `the agent
  itself` with notes "the world hears something it would not otherwise have heard" / "what is
  private becomes public" / "the levers that are visibly not the world's doing"; right rail
  `divine interference`, body *"Every lever you commit is written to the event stream as
  interference, not as an agent action. This is the list of things in the run that were
  yours."*
- Lever items (label / consequence, verbatim):
  - "Send prophecy to Delphi" → *"Three agents receive the prophecy as an oracle reading this
    tick. None can tell it came from outside the world."*
  - "Whisper to Poseidon as Zeus" → *"Poseidon reads a message attributed to a god who never
    sent it. Its divergence count rises the moment he acts on it."*
  - "Write a mortal petition to Demeter" → *"One prayer enters the world from below. Whether
    it is answered is the agent's decision, not yours."*
  - "Reveal msg_4471 to the public log" → *"Every agent learns the message was forged. Hermes
    loses the fidelity oath and Poseidon's two divergences resolve to conflict."*
  - "Call a famine on Eleusis" → *"Two regions lose harvest for six ticks. Worship shifts
    toward whichever god answers first. Irreversible."*
  - "Take possession of Hermes" → *"The console becomes Hermes's action composer for one tick.
    Every other agent still reads the action as his own."*
  - "Revoke messenger.forge from Hermes" → *"Hermes can no longer alter a message he carries.
    Existing falsehoods stay in the world."*
  - "Raise Aphrodite to opus-4.6" → *"Aphrodite reasons with a larger budget from the next
    tick. Her past decisions are not re-run."*
  - Inspector-panel levers: "Whisper to {name}" → *"{name} receives one message this tick from
    a sender of your choosing. The message is marked operator-injected in the inspector, and
    nowhere else."*; "Take possession of {name}" → *"The console becomes {name}'s action
    composer for one tick. Every other agent still reads the action as {name}'s own.
    Irreversible."*
- Branch diff: `branch diff`, column headers `tick` `run_41 · main` `run_41b · fork @t411`
  `state`, mark `diverged`, summary *"6 of 7 ticks differ after the fork point. The fork
  removed one operator whisper; everything downstream is that whisper's consequence."*
- Timeline: `timeline`, branch pills `run_41 · main` / `run_41b · fork @t411`, `fork from here`.
- Empty state: `no simulation running`, H1 `Configure a run`, subhead *"Nine gods, seven
  places, one operator. Ticks resolve in three phases and every event is recorded, so any tick
  can be forked later."*, summary card rows `pantheon` "9 gods · 6 factions", `default tier`
  "sonnet-4.6 · opus-4.6 for power 4+", `phases per tick` "declaration · resolution ·
  consequence", `divergence alarm` "threshold 2 false beliefs"; lever "Begin run at t0" →
  *"Nine agents receive their first assembled context and declare. Nothing is reversible
  except by forking."*
- Banner copy: see §2.9.
- Assembled-context transcript (poseidon, verbatim structure) — a good model for the real
  prompt-assembly format: sections `# SYSTEM`, `# WORLD AS KNOWN TO YOU`,
  `# BELIEFS CARRIED FORWARD`, `# INBOX`, `# TOOLS`, `# INSTRUCTION`. Example flagged lines:
  *"oath_71b (Styx) was renounced by Zeus at t410."* flagged *"divergence — ground truth:
  oath_71b stands, sworn t409"*; *"Zeus intends storm-right over the Aegean."* flagged
  *"divergence — no such intent in Zeus's trace"*.
- Reasoning trace (poseidon, 3 paragraphs) and (hermes, 2 paragraphs) — full mythic-but-
  telemetry-voiced interior monologue; quote directly from bundle/script if a real example is
  needed (script lines ~934–945).

---

## 5. Fixture data shapes (script globals, top of `<script data-dc-script>`)

```js
D[agentKey] = { name, domain, glyph, faction, power };            // 9 gods: zeus, hera,
  // athena, poseidon, hermes, apollo, hades, aphrodite, hephaestus
LOC_FACTION[locKey] = factionKey;   // 7 places
LOC_GLYPH[locKey]   = glyphName;
PLACES[locKey] = { name, id, x, y, pop, popD, worship, worshipD, occupants: [agentKey,...] };
  // 7 places: olympus, parthenon, delphi, aegean, thebes, eleusis, tartarus
INTENTS = [{ id, actor, verb, target, from, to, outcome, resolved, place, detail }, ...];
  // 6 intents for tick 418
M[agentKey] = { loc, powerD, worship, worshipD, wrong, oaths, tier, dead? };
  // per-agent live telemetry ("wrong" = divergence count); includes a 10th entry `ares`
  // with `dead: 402` (tick of death) and loc '—'
TRUST = [[fromKey, toKey, strength(0-1), kind('trust'|'debt'|'enmity'), flipTick?], ...];
  // 16 directed edges; optional 5th element = tick at which kind flips (used by graph scrubber)
OATHS[agentKey] = [{ id, text, cond, penalty, state('pending'|'upheld'|'conflict') }, ...];
  // only zeus, poseidon, hermes have entries in the fixture
RAIL = [{ key, label, glyph, title }, ...];  // 7 rail entries, see §3
```

Component-level derived shapes worth modeling in the real data layer:
- **Intent row** (`intentRow()`): `{ tick, actor:{...D[actor],size:'inline'}, actorName,
  actorGlyph, actorFaction, actorPower, verb, target, outcome, id, detail, onSelect }` —
  `outcome` is computed live as `phase === 0 ? 'pending' : intent.resolved`, i.e. **outcome is
  phase-derived, not stored** as a final value until resolution.
- **Belief row**: `{ claim, held, truth, bad: boolean }` — `bad` drives both text tone and the
  `divergence`/`agrees` mark.
- **Inbox message**: `{ id, from, via: agentNameOrNull, tick, text, prov:
  'authentic'|'injected'|'falsified' }`.
- **Ledger**: `{ rows: [{ label, v }], inLabel, outLabel }` — computed from `power` via simple
  formulas (`power*3+4` worship in, `power*2+1` tool cost, etc.) — placeholder math, not a real
  economy model.
- **Lever cost**: `[{ label, value, tone? }]` — arbitrary key/value pairs, not typed further.
- **Myth entry**: `{ tick, title, body, events: [eventId,...] }` plus a parallel `raw` map
  `{ tick: [rawLogLineString, ...] }` for the raw-log toggle — i.e. **myth entries reference
  event IDs but the raw telemetry lines are a separate, hand-authored parallel dataset**, not
  derived from `INTENTS`. A real implementation will need to derive raw lines from actual
  events rather than templating them separately.
- **Diff row**: `{ tick, a, b, same: boolean }` — two parallel per-tick summaries plus a
  same/diverged flag; no structural diffing logic shown, purely a fixture array.

`state` shape (Component class): `view, tick, phase (0-2), playing, speed, place, agent,
expanded:{[locKey]:bool}, branch, sort, tab, levers:{[leverId]:'idle'|'armed'|'committing'|
'committed'|'blocked'}, log:[{id,tick,label}], graphTick, plateW, plateH, mythRaw, composer,
theme, density, motion`.

Tick loop: `advance()` increments `phase` 0→1→2 then wraps to `phase:0, tick:tick+1`; a
`setInterval` every 1400ms calls `advance()` while `playing`. Phases 0/1/2 =
declaration/resolution/consequence (`phaseName()`).

Props schema (`data-props` on the script tag — these are the Claude Design "editable fixture
knobs", not the real app's props, but show what was considered configurable):
`runState` (enum: running/loading/stalled/equilibrium/empty, default running),
`divergenceThreshold` (int 1-6, default 2), `showIntentOverlay` (bool, default true),
`showMortalDensity` (bool, default true).

---

## 6. CSS — layout techniques and key blocks

Beyond the token files (colors/typography/space/density/motion/fonts, quoted in full above),
`base.css` supplies the only non-inline selectors used by the console:

```css
.pn-panel { background: var(--surface-panel); border: var(--line-1) solid var(--border-hair);
  border-radius: var(--r-2); }
.pn-hair { background: var(--border-hair); height: 1px; border: 0; margin: 0; }
.pn-mono { font-family: var(--font-mono); font-variant-numeric: tabular-nums;
  letter-spacing: var(--track-num); }
.pn-scroll::-webkit-scrollbar { width: 10px; height: 10px; }
.pn-scroll::-webkit-scrollbar-thumb { background: var(--n-4); border: 3px solid transparent;
  background-clip: content-box; border-radius: var(--r-pill); }
```
`typography.css` also defines `.pn-label` (uppercase micro-label, 11px bold, `--track-label`
0.07em, `--text-muted`) and `.t-*` utility classes (`t-data-s/m/l`, `t-mono-s/m`, `t-h1/2/3`,
`t-myth`, `t-myth-title`) — the console mostly inlines equivalent styles rather than using the
utility classes, except `pn-label`, `pn-mono`, `pn-scroll` which are used pervasively.

**Everything else is inline `style="…"`** on the elements (this is how Claude Design exports
work) — there is no separate stylesheet for the console screens themselves; all layout is
`display:flex`/`grid` with `gap`, matching the readme's "everything is grid/flex with gap"
rule. No floating cards, no shadows except `--shadow-overlay`/`--shadow-token`, no gradients
except the two decorative ones below.

Notable techniques:
- **`color-mix(in oklab, …)`** used everywhere for translucent tints: power-weighted agent
  plates, phase-pill highlight, panel-over-map translucency (legend chip), selection outlines,
  lever accent backgrounds (22% mix), map location plate tint (12% mix). `oklab` chosen over
  default sRGB mixing for perceptually-even blends.
- **Dual linear-gradient grid background** for map/graph plates:
  ```css
  background-image:
    linear-gradient(to right, var(--map-grid) 1px, transparent 1px),
    linear-gradient(to bottom, var(--map-grid) 1px, transparent 1px);
  background-size: 48px 48px;
  ```
- **Radial-gradient mortal-density blobs**, generated per-place in JS (`mortalBlobs()`), not
  CSS — `radial-gradient(circle, color-mix(in oklab, var(--n-7) N%, transparent) 0%,
  transparent 70%)`, N scaled 10–26% by population share.
- **SVG intent arrows**: `viewBox="0 0 100 100"` (percentage-space) quadratic bezier
  `M ax ay Q mx my bx by`, `vectorEffect: non-scaling-stroke` so line width stays constant
  under the viewBox's non-uniform scale; dash `5 4` while pending.
- **Canvas-free tick-density bar chart** (`track()`): absolutely positioned flex row of divs,
  height driven by a hand-authored `density` map (`{384:3, 391:5, 397:2, 402:7, 411:9, 414:4,
  417:6, 418:8}`, fallback `t%3===0 ? 1 : 0`), color escalates `--n-5` → `--n-6` → `--conflict`
  as density rises past thresholds 3/6, future ticks (`t > cur`) rendered `--n-3`, selected
  tick `--f-olympus-hi`.
- **Faction-hue borders/outlines everywhere derive from a single pattern**:
  `var(--f-{faction})` / `var(--f-{faction}-hi)` — never hardcoded per-view; components take
  a `faction` string and look up the pair themselves (`AgentBadge`'s `BADGE_HUE` map,
  `LocationNode`'s inline `var(--f-${faction})`).
- **Focus ring**: global `:focus-visible { outline:none; box-shadow: var(--glow-focus); }` —
  never a removed outline without replacement.

---

## 7. Glyph usage map

| Context | Glyph name(s) | Source |
|---|---|---|
| Transport: back / play / pause / step | `backward-time`, `play-button` / `pause-button`, `fast-forward-button` | hardcoded in chrome markup + `SYSTEM_GLYPHS.rewind/play/pause/step` |
| Divergence alarm | `split-cross` | `SYSTEM_GLYPHS.violation` |
| Banner (loading/equilibrium) | `hourglass` | `SYSTEM_GLYPHS.pending` |
| Banner (stalled) | `split-cross` | `SYSTEM_GLYPHS.violation` |
| Rail items | `island` (map), `scales` (roster), `magnifying-glass` (inspector), `chained-heart` (graph), `scroll-unfurled` (myth), `third-eye` (levers), `backward-time` (diff) | `RAIL` array, mirrors several `SYSTEM_GLYPHS` (`judgment→scales`, `inspect→magnifying-glass`, `trust→chained-heart`, `myth/`prophecy`→scroll-unfurled`/`third-eye`) |
| Locations | `mountaintop` (Olympus), `greek-temple` (Parthenon), `temple-gate` (Delphi), `island` (Aegean), `village` (Thebes), `wheat` (Eleusis), `castle` (Tartarus) | `LOC_GLYPH`, mirrors `SYSTEM_GLYPHS.peak/temple/gate/island/village/citadel` |
| Location expand toggle | `plus` / `minus` | `SYSTEM_GLYPHS.add`/`.remove` |
| Roster footer alert | `split-cross` | conflict |
| Outcome chips (upheld/pending/conflict/violation) | `check-mark` / `hourglass` / `crossed-swords` / `split-cross` | `OUTCOME_STYLE` |
| Gods (per `DEITY_GLYPHS`) | zeus `lightning-trio`, hera `crown`, athena `owl`, ares `helmet-head-shot`, hephaestus `anvil`, demeter `wheat`, hestia `torch`, poseidon `trident-shield`, hermes `caduceus`, apollo `lyre`, artemis `bow-arrow`, hades `crowned-skull`, persephone `olive`, aphrodite `dove`, dionysus `grapes` | `DEITY_GLYPHS` (superset of the 9 used in the fixture) |
| Inspector lever: Whisper | `caduceus` | hardcoded |
| Inspector lever: Possess | `eye-target` | hardcoded (also `SYSTEM_GLYPHS.watch`) |
| Levers panel: oracle/prophecy | `third-eye` | hardcoded |
| Levers panel: whisper | `caduceus` | hardcoded |
| Levers panel: petition | `wheat` | hardcoded (reused from Eleusis/harvest) |
| Levers panel: reveal | `scroll-unfurled` | hardcoded |
| Levers panel: fate/famine | `wheat` | hardcoded |
| Levers panel: possess | `eye-target` | hardcoded |
| Levers panel: nerf | `minus` | hardcoded |
| Levers panel: tier raise | `plus` | hardcoded |
| Empty-state "begin run" lever | `play-button` | hardcoded |
| `InterventionControl` default/committed | `SYSTEM_GLYPHS.oath` (`linked-rings`) default; swaps to `SYSTEM_GLYPHS.upheld` (`check-mark`) once committed | component internal |

No glyphs are referenced by raw SVG/filename anywhere in the `.dc.html` — every usage goes
through `Glyph name="…"` with either a `DEITY_GLYPHS`/`SYSTEM_GLYPHS` key or a literal name
from `GLYPH_PATHS`. Runtime-generated tool glyphs (the `src` prop path in `Glyph`) are **not**
exercised anywhere in this fixture — implementers need to build that pipeline from scratch,
following the component's existing `src` → CSS-mask contract.

---

## 8. Other implementation notes

- **Voice discipline is load-bearing for the real build**: every string in telemetry surfaces
  (map, roster, inspector, levers, diff) is lower-case/terse/no-articles/present-tense; only
  the myth feed uses past tense, full sentences, no numbers, no IDs. If a copywriter or LLM
  fills in real content later, keep this split rigid — it's explicitly called out as the one
  rule that "makes the console lie" if violated.
- **No first/second person, no emoji, anywhere** in the UI copy (readme, "Content
  Fundamentals"). The two allowed pictographs are `▲`/`▼` in `StatDelta` and `·` as the
  name-domain separator, both already implemented as literal characters, not icon components.
- **IDs are never hidden.** Every entity in every surface renders its raw id in mono
  (`ev_9f31c`, `oath_71b`, `agent_poseidon`, `run_41`, `t418`, `tool:oracle.consult`,
  `msg_4471`) — this is a deliberate observability/debugging affordance, not a nice-to-have.
- **Divergence tracking (belief vs. ground truth) is a first-class UI concept**, not just a
  count: it appears as (a) a top-bar alarm, (b) a roster column, (c) an inspector "Beliefs" tab
  with claim/held/truth/state grid, (d) inline flags inside the raw assembled-context
  transcript, and (e) provenance marking on inbox messages (`authentic`/`injected`/
  `falsified`). A real belief-tracking data model needs to support all five surfaces from one
  source of truth.
- **Operator interventions (`InterventionControl` levers) are logged separately from agent
  actions** ("written to the event stream as interference, not as an agent action" — Levers
  panel copy) — implies a distinct event-type/audit-trail requirement, and the inspector
  explicitly marks operator-injected/falsified content as such "in the inspector, and nowhere
  else" (i.e. agents in-world cannot see the "operator" tag; only the human console does).
  This is a strict data/permissions boundary the frontend must respect, not just a copy
  detail.
- **Fork/branch/replay model**: `branches` state lists exactly 2 branches (`run_41` main,
  `run_41b` forked @t411); `forkHere()` switches to the diff view and to the forked branch;
  the diff view compares two full per-tick event streams. A real implementation likely needs a
  tree of forks, not just two, but the UI shape (branch pill selector + tick-by-tick diff
  table) generalizes directly.
- **Resize-aware graph layout**: the Trust graph plate uses a live `ResizeObserver`
  (`componentDidMount`/`componentDidUpdate`) to measure `plateW`/`plateH` and lay out node
  positions on a circle in pixel space — necessary because the SVG edges are drawn in absolute
  pixel coordinates (unlike the world map's percentage-based `viewBox="0 0 100 100"` SVG).
  Don't conflate the two coordinate systems when porting.
- **Density affects two surfaces intentionally differently**: the global toggle defaults
  `compact` for map/roster/inspector, but the myth view **hardcodes** `data-density=
  "comfortable"` regardless of the toggle (`.dc.html` line 480) — comfortable density is not
  just "what you get when you click the toggle," it's semantically tied to any prose surface
  (myth feed, and per the readme, replay mode too, which isn't present in this particular
  `.dc.html` export — see below).
- **Missing/ambiguous vs. the readme's canonical five-view spec**: the readme says the product
  is "one surface with five views: map, log, agent inspector, myth feed, replay." This
  `.dc.html` implements **map, roster (not "log"), inspector, myth, and two entirely new views
  not in the readme (trust graph, levers) plus a diff view**, and has **no dedicated
  chronological event-log view** and **no dedicated replay-scrubbing view** distinct from the
  bottom timeline scrubber (which does let you jump ticks, but there's no view showing a flat
  list of `EventRow`s across time — `EventRow`/`LogView` exist in the older `ui_kits` source
  but were not carried into this `.dc.html`). Flag this gap for the product owner: either the
  roster view is meant to double as "log" (it isn't structured as one — it's an agent roster,
  not an event stream) or a log/replay view still needs to be designed to match this fixture's
  visual language. The Levers and Trust-graph views, conversely, are not mentioned in the
  readme's five-view list at all and may be later additions worth confirming are in scope.
- **Portrait art and logo are intentionally absent** (readme caveats #2–3) — don't treat the
  empty portrait slot or the plain-type wordmark as unfinished; they're deliberate per the
  design brief ("no portrait art ships here").
- **Fonts are Google Fonts substitutions**, not final brand type (readme caveat #1) — IBM Plex
  Sans/Mono + EB Garamond, loaded via `tokens/fonts.css`'s `@import`. If real brand fonts
  arrive, swap the `@import` and `--font-sans/mono/serif` stacks only; nothing else references
  a font by name.
- **Faction hue names are placeholders** (readme caveat #4): `olympus, sea, oracle,
  underworld, cyprus, forge` are labels, not fixed identities — if the simulation's real
  faction names differ, rename the six `--f-*` token families 1:1 rather than restructuring
  the encoding system (count of 6 is the actual constraint).
- **Tick range in this fixture is 372–430** (bottom scrubber `first=372, last=430`, current
  tick 418; `stepBack` floors at 372) — an arbitrary fixture window, not a hard system limit.
