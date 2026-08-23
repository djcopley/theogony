/* Placeholder shell. Task 15 builds the real app shell (top bar, icon rail, views,
   scrubber) per docs/superpowers/design-notes.md §1. This just proves the token/DS
   wiring works end to end: wordmark on the canvas surface, dark/compact by default. */

export function App() {
  return (
    <div
      data-theme="dark"
      data-density="compact"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 'var(--s-4)',
        height: '100vh',
        background: 'var(--surface-canvas)',
        color: 'var(--text-primary)',
      }}
    >
      <span
        style={{
          font: 'var(--w-bold) var(--size-data-s) / 1 var(--font-sans)',
          letterSpacing: '0.18em',
          color: 'var(--text-primary)',
        }}
      >
        PANTHEON
      </span>
      <a
        href="https://game-icons.net"
        target="_blank"
        rel="noreferrer"
        style={{
          position: 'fixed',
          bottom: 'var(--s-4)',
          fontSize: 'var(--size-data-s)',
          color: 'var(--text-muted)',
        }}
      >
        icons: game-icons.net · CC BY 3.0
      </a>
    </div>
  );
}
