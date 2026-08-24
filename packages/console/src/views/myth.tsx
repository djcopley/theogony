import type { SimEvent } from '@theogony/core';
import { useEffect, useState } from 'react';
import { api } from '../data/api';
import type { NarrationRow } from '../data/api';
import { refForEventId } from '../data/records';
import { useStore } from '../data/store';
import { HOUSEKEEPING_TYPES, summarizeEvent } from './verbs';

/* Myth feed, design-notes §2.5 (Spec §B3.6 — "the feed must read standalone"). Forces
   `data-density="comfortable"` locally regardless of the operator's global preference (the one
   view whose whole point is prose density, not row density). One serif entry per `GET
   /narration` row; a raw-log toggle interleaves each entry's ACTUAL tick events (never a
   hand-authored parallel dataset — design-notes §5 flags that as the thing a real build must
   fix) as mono dim lines, via the same `summarizeEvent`/`t{tick} actor verb target ev_id` shape
   used elsewhere in the console. */

function rawLines(events: SimEvent[], tick: number): string[] {
  return events
    .filter((e) => e.tick === tick && !HOUSEKEEPING_TYPES.has(e.type))
    .sort((a, b) => a.seq - b.seq)
    .map((e) => `t${e.tick} ${summarizeEvent(e)} ev_${e.tick}_${e.seq}`);
}

export function MythView() {
  const runId = useStore((s) => s.runId);
  const branch = useStore((s) => s.branch);
  const tick = useStore((s) => s.tick);
  const events = useStore((s) => s.events);
  const scrubTo = useStore((s) => s.scrubTo);
  const setSelection = useStore((s) => s.setSelection);
  const openEventInLog = useStore((s) => s.openEventInLog);

  const [rows, setRows] = useState<NarrationRow[]>([]);
  const [rawShown, setRawShown] = useState(false);

  useEffect(() => {
    if (!runId || !branch) {
      setRows([]);
      return;
    }
    let cancelled = false;
    void api.narration(runId, { branch, toTick: tick }).then((r) => {
      if (!cancelled) {
        setRows(r);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [runId, branch, tick]);

  const branchEvents = events.filter((e) => e.branchId === branch);

  const jumpToTick = (t: number) => {
    scrubTo(t);
    setSelection({ view: 'map' });
  };

  return (
    <div
      data-density="comfortable"
      className="pn-scroll"
      style={{
        flex: 1,
        margin: 'var(--s-4)',
        borderRadius: 'var(--r-2)',
        background: 'var(--myth-bg)',
        overflow: 'auto',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        style={{
          height: 40,
          minHeight: 40,
          display: 'flex',
          alignItems: 'center',
          padding: '0 var(--pad-x)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
        }}
      >
        <span className="pn-label">myth feed</span>
        <div style={{ flex: 1 }} />
        <button
          type="button"
          onClick={() => setRawShown((v) => !v)}
          className="pn-mono"
          style={{
            background: 'transparent',
            border: 'var(--line-1) solid var(--border-hair)',
            borderRadius: 'var(--r-1)',
            color: 'var(--text-muted)',
            fontSize: 'var(--size-data-s)',
            padding: '2px 8px',
            cursor: 'pointer',
          }}
        >
          {rawShown ? 'raw log shown' : 'raw log hidden'}
        </button>
      </div>

      <div style={{ padding: 'var(--panel-pad) 0' }}>
        {rows.length === 0 ? (
          <p
            style={{
              maxWidth: 720,
              margin: '0 auto',
              color: 'var(--text-myth-muted)',
              fontFamily: 'var(--font-mono)',
              fontSize: 'var(--size-data-m)',
            }}
          >
            the narrator has not spoken yet
          </p>
        ) : (
          rows.map((row) => {
            const raw = rawShown ? rawLines(branchEvents, row.tick) : [];
            return (
              <article
                key={row.tick}
                style={{
                  maxWidth: 720,
                  margin: '0 auto',
                  padding: 'var(--gap-section) 0',
                  borderBottom: 'var(--line-1) solid var(--border-hair)',
                }}
              >
                <h2 className="t-myth-title">{row.title}</h2>
                <p className="t-myth" style={{ marginTop: 'var(--s-3)', textWrap: 'pretty' }}>
                  {row.prose}
                </p>
                <div
                  style={{
                    marginTop: 'var(--s-3)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--s-3)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => jumpToTick(row.tick)}
                    className="pn-mono"
                    style={{
                      background: 'transparent',
                      border: 'var(--line-1) solid var(--border-hair)',
                      borderRadius: 'var(--r-1)',
                      color: 'var(--text-muted)',
                      fontSize: 'var(--size-data-s)',
                      padding: '2px 8px',
                      cursor: 'pointer',
                    }}
                  >
                    t{row.tick}
                  </button>
                  {/* Each id is the link out of the prose and into the record it narrates — the
                      myth feed is the one surface that reads standalone, so its citations have to
                      be openable. */}
                  {row.eventSeqs.map((seq) => {
                    const id = `ev_${row.tick}_${seq}`;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => openEventInLog(refForEventId(id))}
                        title={`Open ${id}`}
                        className="pn-mono"
                        style={{
                          padding: 0,
                          background: 'transparent',
                          border: 0,
                          borderBottom:
                            'var(--line-1) solid color-mix(in oklab, var(--text-myth-muted) 45%, transparent)',
                          color: 'var(--text-myth-muted)',
                          fontSize: 'var(--size-data-s)',
                          cursor: 'pointer',
                        }}
                      >
                        {id}
                      </button>
                    );
                  })}
                </div>
                {rawShown && (
                  <div
                    style={{
                      marginTop: 'var(--s-3)',
                      borderLeft: 'var(--line-2) solid var(--border-hair)',
                      paddingLeft: 'var(--s-3)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                    }}
                  >
                    {raw.map((line) => (
                      <span
                        key={line}
                        className="pn-mono"
                        style={{ fontSize: 'var(--size-data-s)', color: 'var(--text-muted)' }}
                      >
                        {line}
                      </span>
                    ))}
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
