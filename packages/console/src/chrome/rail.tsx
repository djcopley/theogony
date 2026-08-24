import { useStore } from '../data/store';
import type { Prefs, ViewKey } from '../data/store';
import { Glyph } from '../ds';

/* 72px icon rail, per design-notes §2 RAIL table. The log sits second — it is the run's spine and
   the surface every event link lands on — and `agents` is one entry covering both the table and
   one agent's detail (they are two levels of one view, not two destinations). Below the list:
   density / motion / theme toggle buttons. */

interface RailEntry {
  key: ViewKey;
  label: string;
  glyph: string;
  title: string;
}

const RAIL: RailEntry[] = [
  {
    key: 'map',
    label: 'MAP',
    glyph: 'island',
    title: 'World map — where things are and what is being attempted',
  },
  {
    key: 'log',
    label: 'LOG',
    glyph: 'column-vase',
    title: 'Event log — every declaration, resolution and intervention in order',
  },
  {
    key: 'agents',
    label: 'AGENTS',
    glyph: 'scales',
    title: 'Agent table — drill into any agent from here',
  },
  { key: 'graph', label: 'TRUST', glyph: 'chained-heart', title: 'Relationship graph' },
  { key: 'myth', label: 'MYTH', glyph: 'scroll-unfurled', title: 'Myth feed' },
  { key: 'levers', label: 'LEVERS', glyph: 'third-eye', title: 'Intervention panel' },
  { key: 'diff', label: 'DIFF', glyph: 'backward-time', title: 'Branch diff' },
];

function toggleButtonStyle() {
  return {
    height: 20,
    width: '100%',
    border: 'var(--line-1) solid var(--border-hair)',
    borderRadius: 'var(--r-1)',
    background: 'transparent',
    color: 'var(--text-muted)',
    fontSize: 'var(--size-data-s)',
    cursor: 'pointer',
  } as const;
}

export function Rail() {
  const selection = useStore((s) => s.selection);
  const setSelection = useStore((s) => s.setSelection);
  const closeRecords = useStore((s) => s.closeRecords);
  const prefs = useStore((s) => s.prefs);
  const setPrefs = useStore((s) => s.setPrefs);

  const cycle = <K extends keyof Prefs>(key: K, options: Prefs[K][]) => {
    const idx = options.indexOf(prefs[key]);
    const next = options[(idx + 1) % options.length] as Prefs[K];
    setPrefs({ [key]: next } as Partial<Prefs>);
  };

  return (
    <div
      className="pn-scroll"
      style={{
        width: 72,
        display: 'flex',
        flexDirection: 'column',
        borderRight: 'var(--line-1) solid var(--border-hair)',
        background: 'var(--surface-panel)',
        overflowY: 'auto',
        overflowX: 'hidden',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {RAIL.map((entry) => {
          const active = selection.view === entry.key;
          return (
            <button
              key={entry.key}
              type="button"
              title={entry.title}
              onClick={() => {
                setSelection({ view: entry.key });
                /* The record drawer belongs to the surface it was opened from — except the log,
                   which is where records live: switching there keeps the open record. */
                if (entry.key !== 'log') {
                  closeRecords();
                }
              }}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 4,
                minHeight: 56,
                padding: 'var(--s-2) 0',
                border: 0,
                borderLeft: active ? '2px solid var(--f-olympus)' : '2px solid transparent',
                background: active ? 'var(--surface-selected)' : 'transparent',
                color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                cursor: 'pointer',
              }}
            >
              <Glyph name={entry.glyph} size={20} />
              <span
                style={{
                  fontSize: 'var(--size-data-s)',
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                }}
              >
                {entry.label}
              </span>
            </button>
          );
        })}
      </div>

      <div style={{ flex: 1 }} />

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
          padding: 'var(--s-2)',
        }}
      >
        <button
          type="button"
          title="Row density"
          className="pn-mono"
          onClick={() => cycle('density', ['compact', 'comfortable'])}
          style={toggleButtonStyle()}
        >
          {prefs.density === 'compact' ? 'compact' : 'comfy'}
        </button>
        <button
          type="button"
          title="Transitions, or instant"
          className="pn-mono"
          onClick={() => cycle('motion', ['motion', 'instant'])}
          style={toggleButtonStyle()}
        >
          {prefs.motion}
        </button>
        <button
          type="button"
          title="Dark or light"
          className="pn-mono"
          onClick={() => cycle('theme', ['dark', 'light'])}
          style={toggleButtonStyle()}
        >
          {prefs.theme}
        </button>
      </div>
    </div>
  );
}
