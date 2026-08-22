import { describe, expect, it } from 'vitest';

// Placeholder live test. Task 9 will replace this with real live-integration
// tests. It self-skips unless THEOGONY_LIVE=1 is set, so `pnpm test:live`
// stays green in CI/local runs without live credentials configured.
const liveEnabled = process.env.THEOGONY_LIVE === '1';

describe.runIf(liveEnabled)('live smoke', () => {
  it('placeholder for future live tests (Task 9)', () => {
    expect(liveEnabled).toBe(true);
  });
});

describe.skipIf(liveEnabled)('live smoke (skipped)', () => {
  it.skip('set THEOGONY_LIVE=1 to run live tests', () => {});
});
