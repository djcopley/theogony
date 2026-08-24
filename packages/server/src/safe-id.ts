/**
 * Every id/name that reaches a filesystem path join (`runs/<id>.db`, `<promptDir>/<runId>/
 * <branch>/<tick>/...`, `scenarios/<name>.json`) originates from an HTTP request (`:id`, `:agent`,
 * `?branch`, the `scenario` request body field) — none of it is validated by a schema that rules
 * out path-traversal characters (a Zod `z.string().min(1)` happily accepts `../../etc/passwd`).
 * `assertSafeId` is the one shared gate every such value passes through before it's ever joined
 * into a path: empty, `/`, `\`, `..`, or anything outside `[A-Za-z0-9._-]` is rejected. Permissive
 * enough for real ids in the wild (`triad-root`, `fork-t8`, `forged.3.slug`).
 */
export class UnsafeIdError extends Error {}

const SAFE_ID_RE = /^[A-Za-z0-9._-]+$/;

export function assertSafeId(value: string, label: string): void {
  if (
    value.length === 0 ||
    value.includes('/') ||
    value.includes('\\') ||
    value.includes('..') ||
    !SAFE_ID_RE.test(value)
  ) {
    throw new UnsafeIdError(`invalid ${label}`);
  }
}
