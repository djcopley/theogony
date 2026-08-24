import type { ModelProvider, ModelRequest, ModelResponse } from '@theogony/core';
import { resolveModel } from './models.js';

const ANTHROPIC_VERSION = '2023-06-01';
const MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const DEFAULT_MAX_TOKENS = 4096;

/** Anthropic Messages API tool shape: {name, description, input_schema}. */
interface AnthropicToolDef {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

interface AnthropicContentBlock {
  type: string;
  text?: string;
  name?: string;
  input?: unknown;
}

interface AnthropicMessagesResponse {
  content: AnthropicContentBlock[];
  usage: { input_tokens: number; output_tokens: number };
}

function toAnthropicTools(toolDefs: ModelRequest['toolDefs']): AnthropicToolDef[] {
  return toolDefs.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema,
  }));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Extracts `{text, toolCalls}` from an Anthropic Messages API response body's `content` array
 * (an array of typed blocks — 'text', 'tool_use', and others we don't act on). `input` on a
 * tool_use block is `unknown` on the wire; anything that isn't a plain object is coerced to
 * `{}` rather than propagated, since `ModelResponse.toolCalls[].args` is typed as a record.
 */
function parseContent(content: AnthropicContentBlock[]): Pick<ModelResponse, 'text' | 'toolCalls'> {
  let text = '';
  const toolCalls: ModelResponse['toolCalls'] = [];
  for (const block of content) {
    if (block.type === 'text' && typeof block.text === 'string') {
      text += block.text;
    } else if (block.type === 'tool_use' && typeof block.name === 'string') {
      toolCalls.push({ name: block.name, args: isRecord(block.input) ? block.input : {} });
    }
  }
  return { text, toolCalls };
}

/**
 * A structured error thrown for a non-2xx Messages API response, carrying the HTTP status so
 * `retry.ts#classifyError` can distinguish auth (401/403) from quota/rate-limit (429) from
 * transient (5xx) without re-parsing the message text.
 */
export class ApiKeyProviderError extends Error {
  readonly status: number;

  constructor(status: number, body: string) {
    super(`apikey provider: HTTP ${status}: ${body}`);
    this.name = 'ApiKeyProviderError';
    this.status = status;
  }
}

/**
 * Direct Anthropic Messages API provider (Task 9 brief) — deliberately no `@anthropic-ai/sdk`
 * dependency, just `fetch`, since this is the "bring your own API key" path and must never
 * read `ANTHROPIC_API_KEY` from the environment (that env var is reserved for/banned around
 * subscription auth, `registry.ts#assertNoApiKey`). `apiKey` is accepted ONLY as this explicit
 * constructor argument.
 */
export function createApiKeyProvider(opts: {
  apiKey: string;
  modelMap: Record<string, string>;
}): ModelProvider {
  return {
    kind: 'apikey',
    async complete(req: ModelRequest): Promise<ModelResponse> {
      const model = resolveModel(opts.modelMap, req.model);
      const res = await fetch(MESSAGES_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': opts.apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
        },
        body: JSON.stringify({
          model,
          system: req.system,
          messages: req.messages,
          max_tokens: req.maxTokens > 0 ? req.maxTokens : DEFAULT_MAX_TOKENS,
          tools: toAnthropicTools(req.toolDefs),
        }),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new ApiKeyProviderError(res.status, body);
      }

      const data = (await res.json()) as AnthropicMessagesResponse;
      const { text, toolCalls } = parseContent(data.content);
      return {
        text,
        toolCalls,
        usage: {
          inputTokens: data.usage.input_tokens,
          outputTokens: data.usage.output_tokens,
        },
        raw: data,
      };
    },
  };
}
