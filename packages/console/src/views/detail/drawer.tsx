import { useMemo } from 'react';
import { computeProjections } from '../../data/projections';
import type { RecordBlock, RecordLink, RecordView } from '../../data/records';
import { resolveRecord } from '../../data/records';
import { useStore } from '../../data/store';
import { Glyph, OutcomeChip, SYSTEM_GLYPHS } from '../../ds';

/* Record drawer — the console's one detail surface, and the far end of every event link.

   It hangs between the top bar (44px) and the timeline (86px), 460px wide, and reads whatever is
   on top of the store's `detail` stack. A record's own links push onto that stack (an event ->
   the oath it touches -> the swearing of that oath), so `‹` walks back and esc pops one layer;
   its "open in the inspector" jumps leave the stack entirely for the agents view, since that is
   a departure from the record rather than a layer on it. */

const WIDTH = 460;

function Section({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        padding: 'var(--s-4) var(--s-5)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--s-3)',
        borderBottom: 'var(--line-1) solid var(--border-hair)',
      }}
    >
      {children}
    </div>
  );
}

function Prose({ block }: { block: RecordBlock }) {
  return (
    <Section>
      <span className="pn-label">{block.label}</span>
      <div
        style={{
          padding: 'var(--s-3) var(--s-4)',
          border: 'var(--line-1) solid var(--border-hair)',
          borderRadius: 'var(--r-2)',
          background: 'var(--surface-inset)',
          fontSize: 'var(--size-data-l)',
          lineHeight: '21px',
          color: 'var(--text-primary)',
          textWrap: 'pretty',
        }}
      >
        {block.text}
      </div>
    </Section>
  );
}

function Code({ block }: { block: RecordBlock }) {
  return (
    <Section>
      <span className="pn-label">{block.label}</span>
      <div
        className="pn-scroll"
        style={{
          padding: 'var(--s-3) var(--s-4)',
          border: 'var(--line-1) solid var(--border-hair)',
          borderRadius: 'var(--r-2)',
          background: 'var(--surface-inset)',
          overflowX: 'auto',
        }}
      >
        <span
          className="pn-mono"
          style={{
            display: 'block',
            fontSize: 'var(--size-data-m)',
            lineHeight: '19px',
            color: 'var(--text-body)',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
          }}
        >
          {block.text}
        </span>
      </div>
    </Section>
  );
}

function RowList({
  label,
  rows,
}: {
  label: string;
  rows: { key: string; label: string; sub: string; onSelect: () => void }[];
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <span className="pn-label" style={{ padding: 'var(--s-4) var(--s-5) var(--s-2)' }}>
        {label}
      </span>
      {rows.map((row) => (
        <button
          key={row.key}
          type="button"
          onClick={row.onSelect}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--s-3)',
            padding: 'var(--s-2) var(--s-5)',
            border: 0,
            borderTop: 'var(--line-1) solid var(--border-hair)',
            background: 'transparent',
            textAlign: 'left',
            cursor: 'pointer',
          }}
        >
          <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
            <span
              style={{
                fontSize: 'var(--size-data-m)',
                color: 'var(--text-primary)',
                overflowWrap: 'anywhere',
              }}
            >
              {row.label}
            </span>
            <span
              className="pn-mono"
              style={{
                fontSize: 'var(--size-data-s)',
                color: 'var(--text-muted)',
                overflowWrap: 'anywhere',
              }}
            >
              {row.sub}
            </span>
          </span>
          <span
            className="pn-mono"
            style={{
              flex: '0 0 auto',
              fontSize: 'var(--size-data-m)',
              color: 'var(--text-inactive)',
            }}
          >
            ›
          </span>
        </button>
      ))}
    </div>
  );
}

function Body({ record }: { record: RecordView }) {
  const openRecord = useStore((s) => s.openRecord);
  const openAgent = useStore((s) => s.openAgent);
  return (
    <div className="pn-scroll" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
      <div
        style={{
          padding: 'var(--s-4) var(--s-5)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s-3)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
          borderLeft: `var(--line-2) solid ${record.hue}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-3)' }}>
          <span style={{ fontSize: 'var(--size-data-m)', color: 'var(--text-muted)' }}>
            {record.sub}
          </span>
          {record.outcome && <OutcomeChip outcome={record.outcome} />}
        </div>
        <span
          style={{
            font: 'var(--w-bold) var(--size-h3) / var(--lh-h3) var(--font-sans)',
            color: 'var(--text-primary)',
            overflowWrap: 'anywhere',
          }}
        >
          {record.headline}
        </span>
      </div>

      <Section>
        {record.facts.map((fact) => (
          <div
            key={fact.label}
            style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--s-4)' }}
          >
            <span className="pn-label" style={{ flex: '0 0 116px' }}>
              {fact.label}
            </span>
            <span
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: 'var(--size-data-m)',
                color: fact.tone,
                overflowWrap: 'anywhere',
              }}
            >
              {fact.value}
            </span>
          </div>
        ))}
      </Section>

      {record.body && <Prose block={record.body} />}
      {record.code && <Code block={record.code} />}
      {record.note && (
        <Section>
          <span className="pn-label">{record.note.label}</span>
          <span
            style={{
              fontSize: 'var(--size-data-m)',
              lineHeight: 'var(--lh-data-m)',
              color: 'var(--text-body)',
              textWrap: 'pretty',
            }}
          >
            {record.note.text}
          </span>
        </Section>
      )}

      {record.links.length > 0 && (
        <RowList
          label="what this touches"
          rows={record.links.map((link: RecordLink) => ({
            key: link.ref,
            label: link.label,
            sub: link.sub,
            onSelect: () => openRecord(link.ref),
          }))}
        />
      )}

      {record.jumps.length > 0 && (
        <RowList
          label="open in the inspector"
          rows={record.jumps.map((jump) => ({
            key: `${jump.agent}:${jump.tab}`,
            label: jump.label,
            sub: jump.sub,
            onSelect: () => openAgent(jump.agent, jump.tab),
          }))}
        />
      )}
    </div>
  );
}

export function RecordDrawer() {
  const scenario = useStore((s) => s.scenario);
  const events = useStore((s) => s.events);
  const branch = useStore((s) => s.branch);
  const tick = useStore((s) => s.tick);
  const detail = useStore((s) => s.detail);
  const view = useStore((s) => s.selection.view);
  const popRecord = useStore((s) => s.popRecord);
  const closeRecords = useStore((s) => s.closeRecords);

  const ref = detail.length > 0 ? (detail[detail.length - 1] as string) : null;

  const record = useMemo(() => {
    if (!ref || !scenario || !branch) {
      return null;
    }
    const proj = computeProjections(scenario, events, branch, tick);
    const branchEvents = events.filter((e) => e.branchId === branch && e.tick <= tick);
    return resolveRecord(ref, { world: proj.world, events: branchEvents });
  }, [ref, scenario, events, branch, tick]);

  if (!ref) {
    return null;
  }

  return (
    <aside
      aria-label="record"
      style={{
        position: 'fixed',
        top: 44,
        right: 0,
        bottom: 86,
        zIndex: 30,
        width: WIDTH,
        maxWidth: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--surface-panel)',
        borderLeft: 'var(--line-1) solid var(--border-line)',
        /* Beside the log the drawer is a second column, not an overlay — the shadow is what would
           make it read as floating over the rows it belongs to. */
        boxShadow: view === 'log' ? 'none' : 'var(--shadow-overlay)',
      }}
    >
      <div
        style={{
          flex: '0 0 auto',
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-3)',
          height: 34,
          padding: '0 var(--s-5)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
        }}
      >
        {detail.length > 1 && (
          <button
            type="button"
            onClick={popRecord}
            title="Back — esc"
            className="pn-mono"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 20,
              height: 20,
              background: 'transparent',
              border: 'var(--line-1) solid var(--border-strong)',
              borderRadius: 'var(--r-1)',
              color: 'var(--text-muted)',
              cursor: 'pointer',
            }}
          >
            ‹
          </button>
        )}
        <span className="pn-label">{record?.kindLabel ?? 'record'}</span>
        <span
          className="pn-mono"
          style={{ fontSize: 'var(--size-data-s)', color: 'var(--text-muted)' }}
        >
          {record?.id ?? ref}
        </span>
        <div style={{ flex: 1 }} />
        <span
          className="pn-mono"
          style={{ fontSize: 'var(--size-data-m)', color: 'var(--text-primary)' }}
        >
          {record?.tickLabel ?? ''}
        </span>
        <button
          type="button"
          onClick={closeRecords}
          title="Close — esc"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 22,
            height: 22,
            background: 'transparent',
            border: 0,
            borderRadius: 'var(--r-1)',
            color: 'var(--text-muted)',
            cursor: 'pointer',
          }}
        >
          <Glyph name={SYSTEM_GLYPHS.cancel} size={12} />
        </button>
      </div>

      {record ? (
        <Body record={record} />
      ) : (
        <div
          style={{
            padding: 'var(--s-5)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--s-3)',
            fontSize: 'var(--size-data-m)',
            color: 'var(--text-muted)',
          }}
        >
          <Glyph name={SYSTEM_GLYPHS.violation} size={14} />
          <span>
            Nothing to open at t{tick}. This record is not in the folded window — scrub forward to
            the tick that recorded it.
          </span>
        </div>
      )}
    </aside>
  );
}
