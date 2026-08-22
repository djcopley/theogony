# Pantheon Design System

The design system for **Pantheon** — an LLM simulation in which Greek gods act as agents: they
swear oaths, move between places, accrue power and worship, keep and break faith with each
other, and a myth feed narrates what happened. This system is the console for watching that
run and intervening in it.

The product is one surface with five views: **map**, **log**, **agent inspector**, **myth feed**,
**replay**. Dark mode is the primary mode; this is a debugging instrument first.

## Sources

Built from the written brief in this project (tokens spec, six-component inventory, iconography
and labeling rules). No Figma file, repository, or existing screens were provided — nothing here
is a recreation of an existing UI, so every visual decision is derived from the brief.

- **Iconography:** [game-icons.net](https://game-icons.net) via `github.com/game-icons/icons`
  (`master`), 53 SVGs copied into `assets/icons/`. **CC BY 3.0 — attribution is required in any
  shipped product.** See `assets/icons/ATTRIBUTION.md`.
- **Type:** IBM Plex Sans, IBM Plex Mono, EB Garamond, loaded from Google Fonts. ⚠️ No brand font
  files were supplied — these are substitutions (see *Caveats*).
- **No logo was provided, and none was invented.** Wherever a mark would go, the wordmark
  `PANTHEON` is set in the sans face, 15px/bold, `letter-spacing: 0.18em`, in `--text-primary`.

---

## THE ENCODING CONTRACT

This is the part of the system that is not style. Every channel below is reserved; reusing one
for decoration makes the console lie.

| Channel | Encodes | Token |
| --- | --- | --- |
| Hue | Allegiance / faction / location | `--f-olympus`, `--f-sea`, `--f-oracle`, `--f-underworld`, `--f-cyprus`, `--f-forge` |
| Fill weight | Power level (same hue, lighter = weaker) | `--power-0` … `--power-5` |
| Red | Belief divergence, conflict, violation | `--conflict*` |
| Amber | Declared-but-unexecuted intent, warning, pending | `--pending*` |
| Green | Confirmed, upheld, resolved | `--upheld*` |
| Neutral gray | Structure, chrome, inactive agents — the default | `--n-0` … `--n-10` |

Six faction hues, no more; they sit in the cool half of the wheel plus one bronze, so they never
read as red, amber or green. Consequences: a rising number is **not** green (direction is carried
by ▲/▼ and the sign — see `StatDelta`), a relationship line is **not** green (trust is a neutral
structural line — see `TrustEdge`), and nothing decorative is ever red.

---

## CONTENT FUNDAMENTALS

Two voices, and they never mix.

**Telemetry voice** — everything except the myth feed. Lower-case, terse, present tense, no
articles where they can be dropped, no adjectives. It reports; it never comments.

- Verbs are bare and specific: `swears`, `reveals prophecy`, `denies passage`, `withholds harvest`,
  `moves`. Not "has sworn", not "is attempting to swear".
- Labels are UPPERCASE micro-labels at 11px with `--track-label`: `POWER`, `OATHS PENDING`,
  `DIVERGENCE`, `CONSEQUENCE`. Sentence case for anything longer than three words.
- Numbers are mono and tabular, always with their delta: `82 ▼−4`, `1204 ▲+38`.
- IDs are shown, never hidden: `ev_9f31c`, `oath_71b`, `run_41`, `t418`, `tool:oracle.consult`.
- Levers are imperative and name their object: "Reveal prophecy to Cassandra", "Break the Styx
  oath on Zeus", "Freeze Erebos for 5 ticks". Consequence copy is one sentence, present tense,
  stating what the world does next: "Every agent that witnessed the oath re-evaluates its belief
  in Zeus. Irreversible."
- Refusals explain themselves in place: "Replay is read-only while the simulation is running.
  Hold the run to rewind." Never a bare disabled control.
- Agents are always "Hermes · messenger" — name plus domain — in roster, inspector and detail
  contexts. Never assume the reader knows which god does what.
- No first or second person in telemetry. No "we", no "you", no "oops", no exclamation marks.
- **No emoji anywhere.** Ever. The glyph set carries every symbol.

**Myth voice** — the serif feed, and nowhere else. This is the one place the fiction speaks:
past tense, plain declarative sentences, mythic register, no numbers, no IDs, no UI words.

> **The Oath at the Black River**
> And Zeus swore by the water that no god may swear by twice, and the sea heard it, and Poseidon
> did not answer. The oath stands unspent, as oaths do, until someone needs it broken.

Titles are noun phrases with a definite article ("What Hermes Was Told", "Thebes Counts Its
Grain"). If a sentence could appear in a log row, it does not belong in the feed; if it contains
a number, it does not belong in the feed.

---

## VISUAL FOUNDATIONS

**Vibe.** An observability console that happens to be watching gods. Flat, dense, hairline-ruled,
near-black. Nothing is playful, nothing is skeuomorphic, nothing is Ancient-Greek-themed except
the glyphs and the serif feed. The mythology lives in the content, not the chrome.

**Color.** Near-black cool ink (`--n-1: #0c0f13`) canvas, `--surface-panel: #12161b` for panels,
one warm surface in the entire product: `--myth-bg: #100f0d` behind the serif feed. Faction hues
appear only inside agent plates, location plates, and one-pixel accents. Light mode
(`[data-theme="light"]`) keeps the same channels at lower luminance and is fully supported, but
dark is what people run.

**Type.** Three faces, three jobs, two weights (400/600), and that is the whole system.
Sans = IBM Plex Sans for all telemetry, labels, controls, numbers. Mono = IBM Plex Mono for event
IDs, ticks, tool names, raw lines, JSON. Serif = EB Garamond for the myth feed only. Data sizes
are 11/13/15 with 15/18/21 leading; headings are 18/22/30. Nothing else exists — no 14, no 16, no
semibold-plus-bold.

**Density.** One switch, `[data-density]`. Compact (24px rows, 8px gutters) for map, log and
inspector; comfortable (34px rows, 12px gutters) for the myth feed and replay. Every component
reads `--row-h`, `--pad-x`, `--pad-y`, `--font-size-row` — nothing hard-codes its own padding.

**Spacing & layout.** 2/4/6/8/12/16/24/32/48. Fixed chrome: 44px top bar, 72px icon rail, panels
280–320px, main region scrolls, chrome never does. Panels are separated by 1px lines, never by
gaps or shadows. Everything is grid/flex with `gap`.

**Borders, corners, elevation.** Hairlines everywhere: `--border-hair` (#1e242c) between rows,
`--border-line` between regions, `--border-strong` on controls. Radii are almost square —
2px chips/rows, 3px panels/cards, 5px overlays, pill only for count badges. Map tokens are the
only circles in the product. **In dark mode elevation is surface value, not shadow** — the only
shadow token, `--shadow-overlay`, is for things that must detach from the plate (dialogs,
tooltips, menus); map tokens carry a 1px dark ring (`--shadow-token`) so they read against edges.

**Cards.** There are no floating cards. A "card" here is a bordered region: 1px hairline, 3px
radius, panel background, no shadow, no gradient, no colored left border.

**Backgrounds.** No imagery, no photography, no illustration, no gradients, no noise. The map
plate is `--map-bg` with a 48px 1px grid at `--map-grid`, and that is the only texture in the
system. If a surface feels empty, it is dense enough.

**Transparency & blur.** `color-mix(… , transparent)` is used for one purpose — power fill weight
and faint faction tints. No backdrop blur, no glass. Overlays use an opaque panel plus
`--shadow-overlay`.

**Motion.** Two durations: `--dur-state: 120ms` (`--ease-state`) for anything changing in place,
`--dur-move: 320ms` (`--ease-move`) for a token travelling between locations. No bounce, no
spring, no entrance animation, nothing decorative. `[data-motion="instant"]` and
`prefers-reduced-motion` collapse both to 0ms, because during debugging animation is friction.

**States.** Hover raises surface value (`--surface-hover`), never opacity or scale. Selected
switches to `--surface-selected` plus a 1px faction-hue outline. Press uses `--surface-active` —
nothing shrinks or lifts. Focus is a 2px `--glow-focus` ring in `--focus-ring`, never removed.
Disabled drops to 55% opacity and states its reason in words.

**Links.** `a` is `--f-olympus-hi` with a 35%-opacity underline; hover goes to `--text-primary`.

---

## ICONOGRAPHY

**Attributes, not portraits.** Trident, owl, thunderbolt, caduceus, anvil. Greek iconography was
attribute-based, and a symbol reads at 24px where a face does not. Portrait art is permitted in
the agent inspector only, where there is room — and no portrait art ships here.

- **Set:** [game-icons.net](https://game-icons.net), CC BY 3.0. 53 monochrome silhouettes copied
  into `assets/icons/` (authors: lorc, delapouite, sbed, guard13007, badges). Attribution is
  mandatory; see `assets/icons/ATTRIBUTION.md`.
- **Delivery:** `Glyph` inlines the path data and renders a real `<svg fill="currentColor">`, so a
  glyph inherits color like a font glyph, needs no network, and survives export to image or PDF.
  The `.svg` files stay in `assets/icons/` for non-React use and for reference.
- **Naming:** never reach for a filename. `DEITY_GLYPHS` maps an agent to its attribute and
  faction (`zeus → lightning-trio / olympus`); `SYSTEM_GLYPHS` maps a concept to a glyph
  (`oath → linked-rings`, `prophecy → third-eye`, `pending → hourglass`, `violation → split-cross`).
  The same god always wears the same attribute, in every view, at every size.
- **Runtime-generated tool glyphs:** simulation tools invented at runtime need generated glyphs
  under the same constraints — monochrome, bold silhouette, transparent background, no fine
  detail, cached by tool ID. Pass them to `Glyph` as `src`; they are masked to `currentColor` so
  they obey the same color rules as the built-in set.
- **No emoji. No unicode pictographs.** The two exceptions are typographic, not iconographic:
  ▲/▼ in `StatDelta` (a sign, not a symbol) and `·` as the name-domain separator.
- **Labeling rule:** icon **plus name** everywhere. The single exception is a map location holding
  more than ~5 agents: drop to icon-only tokens and move the roster into the tooltip. Labels
  anchor **below** tokens, never beside — beside means the label flips direction as tokens cross
  and the layout jitters every tick.

---

## INDEX

**Root**
- `styles.css` — the entry point consumers link. `@import` lines only.
- `readme.md` — this file. `SKILL.md` — agent-skill wrapper.
- `thumbnail.html` — homepage tile.

**Tokens** (`tokens/`) — `colors.css` (channels, factions, power, semantics, light mode),
`typography.css` (three faces, three data sizes, three headings, two weights),
`space.css` (space, radius, line, elevation), `density.css` (the one switch),
`motion.css` (two durations, instant-able), `fonts.css` (font stacks + Google Fonts import),
`base.css` (reset + `.pn-panel`, `.pn-label`, `.pn-mono`, `.pn-scroll`).

**Components** (`components/`)

| Component | Group | Purpose |
| --- | --- | --- |
| `AgentBadge` | `identity/` | The identity primitive: glyph + name + faction hue + power. inline / row / token |
| `Glyph` | `identity/` | Monochrome attribute glyph + `DEITY_GLYPHS` / `SYSTEM_GLYPHS` maps |
| `EventRow` | `log/` | One log entry, coloured by outcome (`OutcomeChip` exported alongside) |
| `LocationNode` | `map/` | A place: name, occupant stack, count badge, expand affordance |
| `StatDelta` | `telemetry/` | A number plus its signed delta since last tick |
| `TrustEdge` | `telemetry/` | Relationship: thickness = strength, sign = trust / debt / enmity |
| `InterventionControl` | `controls/` | A human lever: one shape, cost and consequence before commit |

Each directory carries `<Name>.jsx`, `<Name>.d.ts`, `<Name>.prompt.md` and one `@dsCard` HTML.

**Intentional additions** — the brief names six components; two more exist for good reason:
- `Glyph` — an icon wrapper is unavoidable once iconography is a rule rather than a decoration;
  it is also where the deity/concept maps live and where runtime tool glyphs enter.
- `OutcomeChip` / `PowerMeter` — sub-parts of `EventRow` and `AgentBadge`, exported because filter
  bars and headers need the chip without the row.

**Guidelines** (`guidelines/`) — 17 specimen cards: colors (faction, power, reserved, neutral,
surfaces, light), type (sans data, sans headings, mono, serif), space (scale, radius, density),
motion, iconography (agents, system, places, labeling rule).

**UI kit** (`ui_kits/pantheon-console/`) — the console: map, log, inspector, myth feed, replay.
See its `README.md`.

---

## CAVEATS

1. **Fonts are substitutions.** No brand font files were supplied. IBM Plex Sans / IBM Plex Mono
   (telemetry, machine text) and EB Garamond (myth feed) are loaded from Google Fonts via an
   `@import` in `tokens/fonts.css` — no binaries are shipped, so an offline consumer falls back to
   the stacks in `--font-sans` / `--font-mono` / `--font-serif`. Send real font files and this
   becomes a proper `@font-face` closure.
2. **No logo.** The wordmark is plain type by choice, not by omission-in-error.
3. **No portrait art**, and none generated. The inspector shows an empty portrait slot.
4. **Faction hue names are placeholders** (`olympus`, `sea`, `oracle`, `underworld`, `cyprus`,
   `forge`). If the simulation's factions are named differently, rename the six tokens — the
   count is the constraint, not the labels.
5. **Fixture data only.** Nothing in the kit reflects a real run.
