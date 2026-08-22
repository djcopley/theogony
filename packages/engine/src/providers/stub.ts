import type { ModelProvider, ModelRequest, ModelResponse, RNG } from '@theogony/core';

/** Spec-facing script driving the deterministic stub provider (Task 4 brief). */
export interface StubScript {
  /** key: `${agentId}` or `${agentId}@${tick}`; value: canned tool calls. */
  responses: Record<
    string,
    { toolCalls: { name: string; args: Record<string, unknown> }[]; text?: string }
  >;
  /** Fallback when no key matches: 'idle' (no tool call) or 'random' (seeded pick of a legal tool). */
  fallback: 'idle' | 'random';
}

/** Parsed from the mandatory `[[meta agent=<id> tick=<n>]]` line embedded by the assembler. */
export interface RequestMeta {
  agentId: string;
  tick: number;
}

const META_LINE_RE = /^\[\[meta agent=(\S+) tick=(\d+)\]\]$/;

/**
 * Reads {agentId, tick} from the LAST line of the LAST user message in `req.messages`.
 * Until the prompt assembler exists (Task 8), callers/tests must embed this line themselves.
 */
export function parseMeta(req: ModelRequest): RequestMeta {
  const lastUserMessage = [...req.messages].reverse().find((m) => m.role === 'user');
  if (!lastUserMessage) {
    throw new Error('parseMeta: no user message found in ModelRequest.messages');
  }
  const lines = lastUserMessage.content.split('\n');
  const lastLine = lines[lines.length - 1] ?? '';
  const match = META_LINE_RE.exec(lastLine.trim());
  if (!match) {
    throw new Error(
      `parseMeta: last line of last user message is not a valid meta line: ${JSON.stringify(lastLine)}`,
    );
  }
  const [, agentId, tickStr] = match;
  return { agentId: agentId as string, tick: Number(tickStr) };
}

/**
 * Deterministic small token counts derived purely from text length, so tests (and Task 9's
 * budget tests) get fixed, reproducible numbers without any real tokenizer:
 *   tokens = ceil(charCount / 4)
 * with a floor of 1 so an empty string still costs something.
 */
function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function promptText(req: ModelRequest): string {
  return req.system + req.messages.map((m) => m.content).join('');
}

function responseText(text: string, toolCalls: ModelResponse['toolCalls']): string {
  return text + JSON.stringify(toolCalls);
}

/** Zero-token, fully deterministic ModelProvider driven by a canned script. */
export function createStubProvider(script: StubScript, rng: RNG): ModelProvider {
  return {
    kind: 'stub',
    async complete(req: ModelRequest): Promise<ModelResponse> {
      const meta = parseMeta(req);
      const tickKey = `${meta.agentId}@${meta.tick}`;
      const scripted = script.responses[tickKey] ?? script.responses[meta.agentId];

      let toolCalls: ModelResponse['toolCalls'];
      let text: string;

      if (scripted) {
        toolCalls = scripted.toolCalls;
        text = scripted.text ?? '';
      } else if (script.fallback === 'random') {
        if (req.toolDefs.length === 0) {
          toolCalls = [];
        } else {
          const chosen = rng.pick(req.toolDefs);
          toolCalls = [{ name: chosen.name, args: {} }];
        }
        text = '';
      } else {
        toolCalls = [];
        text = '';
      }

      const usage = {
        inputTokens: estimateTokens(promptText(req)),
        outputTokens: estimateTokens(responseText(text, toolCalls)),
      };

      return { text, toolCalls, usage };
    },
  };
}
