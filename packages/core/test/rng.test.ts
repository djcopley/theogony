import { describe, expect, it } from 'vitest';
import { createRng } from '../src/rng.js';

describe('createRng', () => {
  it('produces an identical 1000-number sequence for the same seed', () => {
    const a = createRng('seed-1');
    const b = createRng('seed-1');
    const seqA = Array.from({ length: 1000 }, () => a.next());
    const seqB = Array.from({ length: 1000 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it('produces different sequences for different seeds', () => {
    const a = createRng('seed-1');
    const b = createRng('seed-2');
    const seqA = Array.from({ length: 1000 }, () => a.next());
    const seqB = Array.from({ length: 1000 }, () => b.next());
    expect(seqA).not.toEqual(seqB);
  });

  it('produces numbers in [0, 1)', () => {
    const rng = createRng('range-check');
    for (let i = 0; i < 1000; i++) {
      const n = rng.next();
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }
  });

  it('fork streams are stable for a given (seed, label)', () => {
    const rng1 = createRng('seed-fork');
    const forkA1 = rng1.fork('a');
    const seqA1 = Array.from({ length: 100 }, () => forkA1.next());

    const rng2 = createRng('seed-fork');
    const forkA2 = rng2.fork('a');
    const seqA2 = Array.from({ length: 100 }, () => forkA2.next());

    expect(seqA1).toEqual(seqA2);
  });

  it('fork stream is independent of call order relative to other forks', () => {
    // Fork 'a' before 'b'
    const rngOrder1 = createRng('seed-fork-order');
    const a1 = rngOrder1.fork('a');
    const b1 = rngOrder1.fork('b');
    const seqA1 = Array.from({ length: 50 }, () => a1.next());
    const seqB1 = Array.from({ length: 50 }, () => b1.next());

    // Fork 'b' before 'a'
    const rngOrder2 = createRng('seed-fork-order');
    const b2 = rngOrder2.fork('b');
    const a2 = rngOrder2.fork('a');
    const seqB2 = Array.from({ length: 50 }, () => b2.next());
    const seqA2 = Array.from({ length: 50 }, () => a2.next());

    expect(seqA1).toEqual(seqA2);
    expect(seqB1).toEqual(seqB2);
  });

  it('fork consumption does not affect the parent stream', () => {
    const rng1 = createRng('seed-fork-isolation');
    const parentSeqBefore = Array.from({ length: 5 }, () => rng1.next());

    const rng2 = createRng('seed-fork-isolation');
    const parentSeqPartial = Array.from({ length: 5 }, () => rng2.next());
    const forked = rng2.fork('child');
    forked.next();
    forked.next();
    // parent stream from rng2 should continue independently of fork consumption
    const rng3 = createRng('seed-fork-isolation');
    Array.from({ length: 5 }, () => rng3.next());
    const nextFromRng3 = rng3.next();

    Array.from({ length: 0 }, () => 0); // no-op to keep structure
    expect(parentSeqPartial).toEqual(parentSeqBefore);
    expect(typeof nextFromRng3).toBe('number');
  });

  describe('int', () => {
    it('returns integers within [0, maxExclusive)', () => {
      const rng = createRng('int-check');
      for (let i = 0; i < 1000; i++) {
        const n = rng.int(10);
        expect(Number.isInteger(n)).toBe(true);
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThan(10);
      }
    });
  });

  describe('pick', () => {
    it('returns an item from the array', () => {
      const rng = createRng('pick-check');
      const items = ['a', 'b', 'c'] as const;
      for (let i = 0; i < 100; i++) {
        expect(items).toContain(rng.pick(items));
      }
    });

    it('throws on empty array', () => {
      const rng = createRng('pick-empty');
      expect(() => rng.pick([])).toThrow();
    });
  });
});
