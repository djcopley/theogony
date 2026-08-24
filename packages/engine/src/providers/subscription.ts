import {
  type AnyZodRawShape,
  type SdkMcpToolDefinition,
  createSdkMcpServer,
  query,
  tool,
} from '@anthropic-ai/claude-agent-sdk';
import type { ModelProvider, ModelRequest, ModelResponse } from '@theogony/core';
import { z } from 'zod';
import { resolveModel } from './models.js';

const TOOL_SERVER_NAME = 'theogony';

/**
 * SDK MAPPING NOTES (Task 9 brief): `query()` is the Claude Agent SDK's full agentic-CLI
 * entry point — it spawns a `claude` subprocess, drives a multi-turn tool-execution loop, and
 * has no "just complete this one turn against these tool defs" mode. This is the closest
 * faithful single-turn mapping onto `ModelProvider#complete`:
 *
 *  - `req.system` -> `options.systemPrompt` (a plain string bypasses the CLI's default preset
 *    system prompt entirely, so the persona prompt the assembler built is what the model sees).
 *  - `req.messages` -> flattened into a single `prompt` string (role-labelled), since `query()`
 *    takes one prompt per call and this provider makes exactly one `query()` call per
 *    `complete()` (no session reuse/multi-turn conversation across calls).
 *  - `req.toolDefs` -> registered as an in-process MCP server (`createSdkMcpServer`/`tool()`),
 *    one tool per def, named-and-restricted via `options.allowedTools` so the model can only
 *    reach the agent's declared tools — `options.tools: []` additionally strips every built-in
 *    CLI tool (Bash/Read/Edit/...), which this simulation has no use for and must not expose.
 *    Each tool's input schema is declared to the SDK as an *untyped* Zod shape (one
 *    `z.unknown()` per declared property name) rather than a faithful JSON-Schema -> Zod
 *    translation: the wire-level tool_use block the model emits is read directly off
 *    `message.content` (see below), not through this handler's parsed args, so the shape only
 *    needs to name the right fields for the model's benefit, not validate their types. The
 *    handler itself is never meant to "do" anything — it acknowledges the call so the SDK's
 *    turn-loop doesn't stall waiting for a tool_result, but the actual declared tool call
 *    the engine cares about is extracted straight from the assistant message's `tool_use`
 *    content block below, never from this handler's `args`.
 *  - `options.maxTurns: 1` bounds this to one user-turn/assistant-turn round trip, matching
 *    "single-turn query() per complete()". A turn that ends in a tool_use block cannot then
 *    reach a `success` result under that bound — the SDK needs a further turn to consume the
 *    tool_result — so an `error_max_turns` result after at least one assistant message is the
 *    NORMAL termination for a tool call and is accepted, not thrown. `text`/`usage` then come
 *    from the streamed assistant blocks and the error result's own `usage` (a
 *    `SDKResultError` carries no `result` string).
 *  - toolCalls surfaced back: every `tool_use` content block seen across the turn's assistant
 *    message(s) (the CLI can stream one block per message), in encounter order.
 *  - text: `SDKResultSuccess.result`, which the SDK documents as "the final assistant text",
 *    rather than re-concatenating streamed text blocks ourselves.
 *  - usage: `SDKResultSuccess.usage.{input_tokens,output_tokens}` (this is the ONE place this
 *    provider reads real per-call token counts from — vs. the API-key/stub providers' JSON
 *    body / estimate).
 *
 * NOT exercised by any unit test (brief §Interfaces): the SDK spawns a real subprocess, so it
 * is untestable without a live account. The only unit-level coverage is a constructor test
 * asserting `kind === 'subscription'`. `packages/engine/test-live/subscription.live.test.ts`
 * (gated on `THEOGONY_LIVE=1`) is the actual verification that this mapping produces a real
 * completion.
 */

function buildToolShape(inputSchema: Record<string, unknown>): AnyZodRawShape {
  const properties = inputSchema.properties;
  if (properties === null || typeof properties !== 'object' || Array.isArray(properties)) {
    return {};
  }
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const key of Object.keys(properties as Record<string, unknown>)) {
    shape[key] = z.unknown().optional();
  }
  return shape;
}

const MCP_TOOL_PREFIX = `mcp__${TOOL_SERVER_NAME}__`;

function mcpToolName(name: string): string {
  return `${MCP_TOOL_PREFIX}${name}`;
}

export function bareToolName(name: string): string {
  return name.startsWith(MCP_TOOL_PREFIX) ? name.slice(MCP_TOOL_PREFIX.length) : name;
}

function buildToolServer(
  toolDefs: ModelRequest['toolDefs'],
): ReturnType<typeof createSdkMcpServer> {
  const tools: SdkMcpToolDefinition[] = toolDefs.map((def) =>
    tool(def.name, def.description, buildToolShape(def.inputSchema), async () => ({
      content: [{ type: 'text', text: 'declared' }],
    })),
  );
  return createSdkMcpServer({ name: TOOL_SERVER_NAME, tools });
}

function renderPrompt(messages: ModelRequest['messages']): string {
  return messages
    .map((m) => `[${m.role}]\n${m.content}`)
    .join('\n\n')
    .trim();
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Claude Agent SDK (subscription auth) provider (Task 9 brief). `modelMap` resolves a
 * `Persona.modelTier` string ('cheap'|'standard'|'best', or whatever tiers the scenario uses)
 * to a real Claude model id; a tier with no entry is passed through to the SDK as-is (letting
 * `query()`'s own default-model fallback apply). Never reads `ANTHROPIC_API_KEY` — subscription
 * auth is whatever the `claude` CLI subprocess is already authenticated with, and
 * `registry.ts#assertNoApiKey` is the guard that keeps that var unset at startup.
 */
export function createSubscriptionProvider(opts: {
  modelMap: Record<string, string>;
}): ModelProvider {
  return {
    kind: 'subscription',
    async complete(req: ModelRequest): Promise<ModelResponse> {
      const model = resolveModel(opts.modelMap, req.model);
      const toolServer = buildToolServer(req.toolDefs);
      const allowedTools = req.toolDefs.map((def) => mcpToolName(def.name));

      const stream = query({
        prompt: renderPrompt(req.messages),
        options: {
          systemPrompt: req.system,
          model,
          maxTurns: 1,
          tools: [],
          mcpServers: { [TOOL_SERVER_NAME]: toolServer },
          allowedTools,
        },
      });

      const toolCalls: ModelResponse['toolCalls'] = [];
      let streamedText = '';
      let sawAssistant = false;
      let text = '';
      let usage = { inputTokens: 0, outputTokens: 0 };

      for await (const msg of stream) {
        if (msg.type === 'assistant') {
          if (msg.error) {
            throw new Error(`subscription provider: assistant error '${msg.error}'`);
          }
          sawAssistant = true;
          for (const block of msg.message.content) {
            if (block.type === 'tool_use') {
              toolCalls.push({
                name: bareToolName(block.name),
                args: isRecord(block.input) ? block.input : {},
              });
            } else if (block.type === 'text') {
              streamedText += block.text;
            }
          }
        } else if (msg.type === 'result') {
          const turnComplete =
            msg.subtype === 'success' || (msg.subtype === 'error_max_turns' && sawAssistant);
          if (!turnComplete) {
            const detail =
              'errors' in msg && msg.errors.length > 0 ? `: ${msg.errors.join('; ')}` : '';
            throw new Error(`subscription provider: result '${msg.subtype}'${detail}`);
          }
          text = msg.subtype === 'success' ? msg.result : streamedText.trim();
          usage = {
            inputTokens: msg.usage.input_tokens,
            outputTokens: msg.usage.output_tokens,
          };
          break;
        }
      }

      return { text, toolCalls, usage };
    },
  };
}
