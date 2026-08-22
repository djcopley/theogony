/**
 * Structured JSON-line logger. The engine's "no console.*" rule (biome
 * `suspicious/noConsole`) is satisfied by writing lines through `process.stdout.write`
 * (not console.log), so the default sink is exempt from that rule.
 */

export interface Logger {
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  /** Returns a new Logger whose fields are merged (ancestor fields first, own fields winning). */
  child(fields: Record<string, unknown>): Logger;
}

type Level = 'info' | 'warn' | 'error';

function defaultSink(line: string): void {
  process.stdout.write(`${line}\n`);
}

function makeLogger(sink: (line: string) => void, baseFields: Record<string, unknown>): Logger {
  function emit(level: Level, msg: string, fields?: Record<string, unknown>): void {
    const record = { level, msg, ...baseFields, ...fields };
    sink(JSON.stringify(record));
  }

  return {
    info(msg, fields) {
      emit('info', msg, fields);
    },
    warn(msg, fields) {
      emit('warn', msg, fields);
    },
    error(msg, fields) {
      emit('error', msg, fields);
    },
    child(fields: Record<string, unknown>): Logger {
      return makeLogger(sink, { ...baseFields, ...fields });
    },
  };
}

export function createLogger(sink: (line: string) => void = defaultSink): Logger {
  return makeLogger(sink, {});
}
