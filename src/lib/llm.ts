// Claude via the Anthropic SDK, pointed at OpenRouter's Anthropic-compatible API.
// Structured output = a "submit" tool whose input is validated with zod in code,
// which works the same on OpenRouter and on the Anthropic API.
import Anthropic from '@anthropic-ai/sdk';
import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod/v4';
import { config } from './config';

let client: Anthropic | undefined;
export function llm() {
  if (!client) {
    if (!config.llm.apiKey) throw new Error(config.llm.openrouter ? 'Set OPENROUTER_API_KEY in .env' : 'Set ANTHROPIC_API_KEY in .env (LLM_BASE_URL points at Anthropic)');
    client = new Anthropic({
      baseURL: config.llm.baseURL,
      // OpenRouter expects the key as a Bearer token; Anthropic as x-api-key.
      ...(config.llm.openrouter ? { authToken: config.llm.apiKey, apiKey: null } : { apiKey: config.llm.apiKey }),
    });
  }
  return client;
}

/**
 * Every model call goes through here. On OpenRouter, case files and contracts may only go to providers with a
 * zero-data-retention policy that do not train on prompts; a model with no such provider fails instead of falling back.
 */
export async function createMessage(params: Anthropic.MessageCreateParamsNonStreaming) {
  const privacy = config.llm.openrouter ? { provider: { zdr: true, data_collection: 'deny' } } : {};
  return llm().messages.create({ ...params, ...privacy } as Anthropic.MessageCreateParamsNonStreaming);
}

export type ToolHandler = (input: any) => Promise<string>;

/** One model call: tokens, cost as reported by OpenRouter (null when the provider reports none), and wall time. */
export interface CallUsage { agent: string; model: string; inputTokens: number; outputTokens: number; cost: number | null; ms: number }
const meter = new AsyncLocalStorage<CallUsage[]>();
/** Runs fn and appends every model call made inside it (across awaits and parallel calls) to `calls`. */
export function metered<T>(calls: CallUsage[], fn: () => Promise<T>): Promise<T> {
  return meter.run(calls, fn);
}
export function totalUsage(calls: CallUsage[]) {
  const sum = (f: (c: CallUsage) => number) => calls.reduce((a, c) => a + f(c), 0);
  return { calls: calls.length, inputTokens: sum((c) => c.inputTokens), outputTokens: sum((c) => c.outputTokens),
    cost: calls.some((c) => c.cost === null) ? null : sum((c) => c.cost!), ms: sum((c) => c.ms) };
}

export interface AgentOptions<T> {
  model: string;
  system: string;
  prompt: Anthropic.ContentBlockParam[] | string;
  tools?: Anthropic.Tool[];
  handlers?: (name: string, input: unknown) => Promise<string>;
  submit: { name: string; description: string; schema: z.ZodType<T> };
  maxTurns?: number;
  onEvent?: (e: { type: 'tool' | 'text'; detail: string }) => void;
  label?: string; // agent name for usage tracking; defaults to the submit tool's name
}

/**
 * Tool-use loop that ends when the model calls the submit tool with input that
 * passes the zod schema. Invalid submissions are returned as tool errors so the
 * model can fix them (bounded by maxTurns).
 */
export async function runAgent<T>(o: AgentOptions<T>): Promise<T> {
  const submitTool: Anthropic.Tool = {
    name: o.submit.name,
    description: o.submit.description,
    input_schema: z.toJSONSchema(o.submit.schema, { target: 'draft-7' }) as Anthropic.Tool.InputSchema,
  };
  const tools = [...(o.tools ?? []), submitTool];
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: o.prompt }];

  for (let turn = 0; turn < (o.maxTurns ?? 12); turn++) {
    const started = Date.now();
    const res = await createMessage({
      model: o.model,
      max_tokens: 16000,
      system: `${o.system}\n\nWhen you are done, call the \`${o.submit.name}\` tool exactly once with your final answer.`,
      tools,
      messages,
    });
    // OpenRouter reports some models' prompt as cache-creation tokens, so input counts all three; cost is OpenRouter's extra field.
    const u = res.usage as Anthropic.Usage & { cost?: number };
    meter.getStore()?.push({ agent: o.label ?? o.submit.name, model: o.model, ms: Date.now() - started,
      inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
      outputTokens: u.output_tokens, cost: typeof u.cost === 'number' ? u.cost : null });
    messages.push({ role: 'assistant', content: res.content });
    if (res.stop_reason === 'refusal') throw new Error('Model refused the request');

    const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    for (const b of res.content) if (b.type === 'text' && b.text.trim()) o.onEvent?.({ type: 'text', detail: b.text });
    if (uses.length === 0) {
      messages.push({ role: 'user', content: `Call the \`${o.submit.name}\` tool now with your final answer.` });
      continue;
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const use of uses) {
      if (use.name === o.submit.name) {
        const parsed = o.submit.schema.safeParse(use.input);
        if (parsed.success) return parsed.data;
        results.push({ type: 'tool_result', tool_use_id: use.id, is_error: true,
          content: `Invalid submission, fix and resubmit: ${z.prettifyError(parsed.error)}` });
        continue;
      }
      o.onEvent?.({ type: 'tool', detail: `${use.name} ${JSON.stringify(use.input).slice(0, 160)}` });
      try {
        results.push({ type: 'tool_result', tool_use_id: use.id, content: await o.handlers!(use.name, use.input) });
      } catch (e) {
        results.push({ type: 'tool_result', tool_use_id: use.id, is_error: true, content: (e as Error).message });
      }
    }
    messages.push({ role: 'user', content: results }); // all results in ONE message
  }
  throw new Error(`Agent did not submit within ${o.maxTurns ?? 12} turns`);
}
