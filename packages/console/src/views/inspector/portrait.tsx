import type { AgentId } from '@theogony/core';
import { useState } from 'react';

/* Portrait plates, ported from the design fixture's `PORTRAIT_FILE`/`PORTRAIT_LABEL` maps:
   ancient sculpture from Wikimedia Commons, served through `Special:FilePath` so the console
   carries no binaries. An agent with no plate — a scenario the fixture never named — keeps the
   old empty state rather than inventing a likeness. */

const PORTRAIT_FILE: Record<string, string> = {
  zeus: 'Zeus Otricoli Pio-Clementino Inv257.jpg',
  hera: 'Testa di era tipo ludovisi, copia antoniniana da un orig. greco del 350-300 ac ca.jpg',
  athena: 'Bust of Athena from the Villa of the Papyri in Herculaneum.jpg',
  poseidon: 'Marble statue of Poseidon from Melos. 125-100 B.C.jpg',
  hermes: 'Hermes Alcamene Chiaramonti Inv1211.jpg',
  apollo: 'Head Omphalos Apollo Louvre Ma691.jpg',
  hades: 'Hades Altemps Inv8584 n2.jpg',
  aphrodite: 'Aphrodite Esquiline head.jpg',
  hephaestus:
    'Hephaestus, findspot unknown, 1st or 2nd century CE copy or adaptation of Greek original - Nelson-Atkins Museum of Art - DSC08202.JPG',
};

const PORTRAIT_LABEL: Record<string, string> = {
  zeus: 'Zeus of Otricoli, Pio-Clementino',
  hera: 'Head of Hera, Ludovisi type',
  athena: 'Athena, Villa of the Papyri',
  poseidon: 'Poseidon of Melos, NAMA 235',
  hermes: 'Hermes of Alkamenes, Chiaramonti',
  apollo: 'Apollo Omphalos, Louvre Ma 691',
  hades: 'Bust of Hades, Palazzo Altemps',
  aphrodite: 'Esquiline Aphrodite, head',
  hephaestus: 'Hephaestus, Nelson-Atkins',
};

export interface Portrait {
  src: string;
  href: string;
  credit: string;
}

export function portraitFor(agentId: AgentId): Portrait | null {
  const file = PORTRAIT_FILE[agentId];
  const label = PORTRAIT_LABEL[agentId];
  if (!file || !label) {
    return null;
  }
  const encoded = encodeURIComponent(file);
  return {
    src: `https://commons.wikimedia.org/wiki/Special:FilePath/${encoded}?width=600`,
    href: `https://commons.wikimedia.org/wiki/File:${encoded}`,
    credit: `${label} · Wikimedia Commons`,
  };
}

const EMPTY: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: 'var(--text-inactive)',
  fontSize: 'var(--size-data-s)',
};

export function AgentPortrait({ agentId, name }: { agentId: AgentId; name: string }) {
  const portrait = portraitFor(agentId);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = portrait !== null && failedSrc === portrait.src;

  return (
    <div
      data-testid="agent-portrait"
      style={{
        position: 'relative',
        flex: 1,
        border: 'var(--line-1) solid var(--border-hair)',
        borderRadius: 'var(--r-2)',
        background: 'var(--surface-inset)',
        overflow: 'hidden',
      }}
    >
      {portrait && !failed ? (
        <>
          <img
            src={portrait.src}
            alt={`${name}, ${portrait.credit}`}
            onError={() => setFailedSrc(portrait.src)}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: 'block',
            }}
          />
          <a
            href={portrait.href}
            target="_blank"
            rel="noreferrer"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              padding: 'var(--s-2) var(--s-3)',
              background: 'color-mix(in oklab, #000 62%, transparent)',
              border: 0,
              color: 'var(--text-body)',
              fontSize: 'var(--size-data-s)',
              lineHeight: 1.3,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {portrait.credit}
          </a>
        </>
      ) : (
        <span style={EMPTY}>no portrait asset</span>
      )}
    </div>
  );
}
