/** Spec §A2.2 */
export interface ModelRequest {
  /** stable prefix (cacheable) */
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  model: string;
  maxTokens: number;
  toolDefs: { name: string; description: string; inputSchema: Record<string, unknown> }[];
}

export interface ModelResponse {
  text: string;
  toolCalls: { name: string; args: Record<string, unknown> }[];
  usage: { inputTokens: number; outputTokens: number };
  raw?: unknown;
}

export interface ModelProvider {
  complete(req: ModelRequest): Promise<ModelResponse>;
  readonly kind: 'subscription' | 'apikey' | 'stub';
}
