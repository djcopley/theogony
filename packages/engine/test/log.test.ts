import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/log.js';

describe('createLogger', () => {
  it('emits valid JSON lines for info/warn/error with level, msg, and fields', () => {
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line));

    logger.info('hello', { a: 1 });
    logger.warn('careful', { b: 2 });
    logger.error('oops', { c: 3 });

    expect(lines).toHaveLength(3);
    const [infoLine, warnLine, errorLine] = lines;

    const info = JSON.parse(infoLine as string) as Record<string, unknown>;
    expect(info.level).toBe('info');
    expect(info.msg).toBe('hello');
    expect(info.a).toBe(1);

    const warn = JSON.parse(warnLine as string) as Record<string, unknown>;
    expect(warn.level).toBe('warn');
    expect(warn.msg).toBe('careful');
    expect(warn.b).toBe(2);

    const error = JSON.parse(errorLine as string) as Record<string, unknown>;
    expect(error.level).toBe('error');
    expect(error.msg).toBe('oops');
    expect(error.c).toBe(3);
  });

  it('works with no fields argument', () => {
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line));
    logger.info('no fields');
    const parsed = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(parsed.msg).toBe('no fields');
    expect(parsed.level).toBe('info');
  });

  it('child() merges its fields into every subsequent log call, call-site fields winning on conflict', () => {
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line));
    const child = logger.child({ runId: 'run-1', tick: 0 });

    child.info('tick started');
    child.info('override', { tick: 5 });

    const first = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(first.runId).toBe('run-1');
    expect(first.tick).toBe(0);

    const second = JSON.parse(lines[1] as string) as Record<string, unknown>;
    expect(second.runId).toBe('run-1');
    expect(second.tick).toBe(5);
  });

  it('supports nested children (grandchild merges grandparent + parent + own fields)', () => {
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line));
    const child = logger.child({ a: 1 });
    const grandchild = child.child({ b: 2 });

    grandchild.info('deep');
    const parsed = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(parsed.a).toBe(1);
    expect(parsed.b).toBe(2);
  });

  it('defaults to a working sink when none is provided (does not throw)', () => {
    const logger = createLogger();
    expect(() => logger.info('default sink')).not.toThrow();
  });

  it('each call emits exactly one line with a trailing newline handled by the sink call, not embedded twice', () => {
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line));
    logger.info('single');
    expect(lines).toHaveLength(1);
    // The JSON string itself should parse cleanly (no embedded raw newlines breaking it).
    expect(() => JSON.parse(lines[0] as string)).not.toThrow();
  });
});
