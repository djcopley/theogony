import type { ModelProvider, ModelRequest, ModelResponse } from '@theogony/core';
import type { Logger } from '../log.js';

/** Task 9 brief: default {attempts: 4, baseMs: 500, maxMs: 8000}. */
export interface RetryPolicy {
  attempts: number;
  baseMs: number;
  maxMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = { attempts: 4, baseMs: 500, maxMs: 8000 };

/**
 * Coarse outcome bucket for a provider failure (Task 9 brief):
 *  - 'transient': worth an automatic retry (network blips, 5xx, overloaded, plain rate limits).
 *  - 'auth': the credential itself cannot proceed (bad/expired key, org not allowed, on hold).
 *    Never retried — retrying with the same credential can't succeed.
 *  - 'quota': the account is out of budget/credits (billing exhaustion), as opposed to a
 *    transient rate limit. Also never retried automatically (nothing changes until a human
 *    tops up), but is a *distinct* stall cause from 'auth' so the operator knows what to fix.
 *  - 'fatal': anything else (bad request, unrecognized shape, programmer error). Never retried.
 */
export type FailureKind = 'transient' | 'auth' | 'quota' | 'fatal';

interface ClassifiableShape {
  status?: number;
  haystack: string;
}

/**
 * Reduces an arbitrary thrown value (never assumed to be an `Error`, since `fetch`, the Agent
 * SDK, and hand-rolled test doubles all throw different shapes) to the fields `classifyError`
 * needs: an HTTP-ish status code if one is present under any of the common field names used by
 * `fetch`-based clients, the Anthropic SDK, or Node's http libraries, and a lowercased text
 * blob (message + type + code fields concatenated) to substring-match against.
 */
function toClassifiable(e: unknown): ClassifiableShape {
  if (e === null || typeof e !== 'object') {
    return { haystack: typeof e === 'string' ? e.toLowerCase() : '' };
  }
  const obj = e as Record<string, unknown>;
  const status =
    (typeof obj.status === 'number' && obj.status) ||
    (typeof obj.statusCode === 'number' && obj.statusCode) ||
    undefined;
  const parts: string[] = [];
  if (e instanceof Error) {
    parts.push(e.message, e.name);
  }
  for (const key of ['message', 'type', 'code', 'error', 'subtype', 'name'] as const) {
    const v = obj[key];
    if (typeof v === 'string') {
      parts.push(v);
    }
  }
  const haystack = parts.join(' ').toLowerCase();
  return status === undefined ? { haystack } : { status, haystack };
}

/**
 * Table-driven classification (Task 9 brief §Interfaces). Distinguishes plain rate-limiting
 * (HTTP 429 with no billing/quota wording — transient, back off and retry) from quota/billing
 * exhaustion (429 or an explicit billing error whose message mentions quota/credits — a
 * standing condition that retrying cannot fix). Also recognizes the Agent SDK's own
 * `SDKAssistantMessageError` vocabulary (`authentication_failed`, `oauth_org_not_allowed`,
 * `account_on_hold` -> auth; `billing_error` -> quota; `rate_limit`, `overloaded`,
 * `server_error` -> transient), matched conservatively by substring since the SDK does not
 * give callers a single canonical error code field to switch on.
 */
export function classifyError(e: unknown): FailureKind {
  const { status, haystack } = toClassifiable(e);

  // --- auth: this credential cannot proceed, ever. Never retried. ---
  if (status === 401 || status === 403) {
    return 'auth';
  }
  if (
    haystack.includes('authentication_error') ||
    haystack.includes('authentication_failed') ||
    haystack.includes('permission_error') ||
    haystack.includes('oauth_org_not_allowed') ||
    haystack.includes('account_on_hold') ||
    haystack.includes('invalid api key') ||
    haystack.includes('invalid x-api-key')
  ) {
    return 'auth';
  }

  // --- quota: billing/credit exhaustion, distinct from a plain rate limit. Never retried. ---
  if (
    haystack.includes('insufficient_quota') ||
    haystack.includes('billing_error') ||
    haystack.includes('credit balance') ||
    haystack.includes('purchase more credits') ||
    (haystack.includes('quota') && (haystack.includes('exceed') || haystack.includes('exhaust')))
  ) {
    return 'quota';
  }

  // --- transient: worth retrying with backoff. ---
  if (status === 408 || status === 429 || (typeof status === 'number' && status >= 500)) {
    return 'transient';
  }
  if (
    haystack.includes('overloaded') ||
    haystack.includes('rate_limit') ||
    haystack.includes('server_error') ||
    haystack.includes('timeout') ||
    haystack.includes('etimedout') ||
    haystack.includes('econnreset') ||
    haystack.includes('econnrefused') ||
    haystack.includes('enotfound') ||
    haystack.includes('fetch failed') ||
    haystack.includes('network')
  ) {
    return 'transient';
  }

  return 'fatal';
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wraps `p` so transient failures (Spec §A2.3: timeout/network/5xx/overloaded/plain-429) are
 * retried with exponential backoff (`baseMs * 2^attempt`, capped at `maxMs`) up to
 * `policy.attempts` total tries. Auth and quota failures — and any other non-transient
 * failure — are never retried: they propagate on the first attempt, since retrying a bad
 * credential or an exhausted quota cannot change the outcome. `sleep` is injectable so tests
 * can run the full backoff schedule instantly.
 */
export function withRetry(
  p: ModelProvider,
  policy: RetryPolicy,
  logger: Logger,
  sleep: (ms: number) => Promise<void> = defaultSleep,
): ModelProvider {
  return {
    kind: p.kind,
    async complete(req: ModelRequest): Promise<ModelResponse> {
      let attempt = 0;
      for (;;) {
        try {
          return await p.complete(req);
        } catch (err) {
          attempt++;
          const kind = classifyError(err);
          const message = err instanceof Error ? err.message : String(err);
          if (kind !== 'transient' || attempt >= policy.attempts) {
            logger.warn('model call failed, giving up', { attempt, kind, error: message });
            throw err;
          }
          const backoffMs = Math.min(policy.maxMs, policy.baseMs * 2 ** (attempt - 1));
          logger.warn('model call failed, retrying', { attempt, backoffMs, error: message });
          await sleep(backoffMs);
        }
      }
    },
  };
}
