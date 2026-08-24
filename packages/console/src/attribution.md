# Attribution

Icon set: [game-icons.net](https://game-icons.net) via `github.com/game-icons/icons` (`master`).
53 monochrome silhouettes, inlined as path data in `src/ds/glyph.tsx` (`GLYPH_PATHS`).

Authors: lorc, delapouite, sbed, guard13007, badges.

License: [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Attribution is required in
any shipped product — this is surfaced in-app as a muted footer line: `icons: game-icons.net ·
CC BY 3.0` (currently in the placeholder shell; Task 15 moves it into the Empty state per the
design notes).

Agent portraits: ancient sculpture photographs from
[Wikimedia Commons](https://commons.wikimedia.org), loaded at runtime through
`Special:FilePath` (no binaries are vendored). Mapped per agent in
`src/views/inspector/portrait.tsx`; each plate credits its source file in-app, linking back to
the Commons file page where the photograph's own licence and author are recorded.
