// MCP client pool for the Context Gatherer. Every server is READ-ONLY here:
// tools are filtered by allowlist in code, so the agent cannot even see write tools.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { config } from './config';
import { accessToken } from './paypal';
import { zapierTools } from './sources';
import { checkZapierTools, ZAPIER_SKIPPED } from './sources/zapier';

type ServerName = 'paypal' | 'github' | 'zapier';

const GITHUB_TOOLS = [
  'get_latest_release', 'list_releases', 'get_release_by_tag', 'list_commits', 'get_commit',
  'list_pull_requests', 'pull_request_read', 'search_pull_requests', 'search_commits',
  'list_issues', 'issue_read', 'search_issues', 'get_file_contents', 'list_tags',
];

/** GitHub's MCP server also enforces read-only and the tool list on its side. */
export const githubHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`, 'X-MCP-Readonly': 'true', 'X-MCP-Tools': GITHUB_TOOLS.join(','),
});

const ALLOW: Record<ServerName, (tool: string) => boolean> = {
  paypal: (t) => [
    'get_dispute', 'list_disputes', 'get_order', 'get_shipment_tracking', 'list_transactions',
    'get_invoice', 'list_invoices', 'search_invoicing', 'get_refund',
  ].includes(t),
  github: (t) => GITHUB_TOOLS.includes(t),
  // Only the reads the evidence sources declare (Gmail search, Drive file/permission reads),
  // even if the user enabled more Zapier actions.
  zapier: (t) => zapierTools.some((re) => re.test(t)),
};

async function open(name: ServerName): Promise<Client | null> {
  const client = new Client({ name: 'clause', version: '0.1.0' });
  if (name === 'paypal') {
    const headers = { Authorization: `Bearer ${await accessToken()}` };
    await client.connect(new SSEClientTransport(new URL(config.paypal.mcpUrl), {
      requestInit: { headers },
      eventSourceInit: { fetch: (u, i) => fetch(u, { ...i, headers: { ...(i?.headers as object), ...headers } }) },
    }));
    return client;
  }
  if (name === 'github') {
    if (!config.github.readToken) return null; // no token, no GitHub
    await client.connect(new StreamableHTTPClientTransport(new URL(config.github.mcpUrl), {
      requestInit: { headers: githubHeaders(config.github.readToken) },
    }));
    return client;
  }
  if (!config.zapier.mcpUrl) return null;
  await client.connect(zapierTransport());
  return client;
}

/** Zapier's server with the token in an Authorization header. */
export const zapierTransport = () => new StreamableHTTPClientTransport(new URL(config.zapier.mcpUrl),
  config.zapier.token ? { requestInit: { headers: { Authorization: `Bearer ${config.zapier.token}` } } } : undefined);

// Every successful call to real Zapier costs 2 tasks. Calls are counted here and refused once the next one
// would pass ZAPIER_TASK_BUDGET.
const USAGE = 'data/zapier-usage.json';
const zapierUsage = () => (existsSync(USAGE) ? JSON.parse(readFileSync(USAGE, 'utf8')) : { calls: 0, tasks: 0, log: [] }) as
  { calls: number; tasks: number; log: { at: string; tool: string; ok: boolean; by: string }[] };
/** Zapier calls and tasks (2 per successful call) used this calendar month, for /settings. */
export function zapierUsageThisMonth(now = new Date()) {
  const month = now.toISOString().slice(0, 7);
  const log = zapierUsage().log.filter((l) => l.at.startsWith(month));
  return { calls: log.length, tasks: log.filter((l) => l.ok).length * 2, budget: config.zapier.taskBudget };
}
function countZapierCall(tool: string, ok: boolean) {
  const u = zapierUsage();
  u.calls += 1;
  if (ok) u.tasks += 2;
  u.log.push({ at: new Date().toISOString(), tool, ok, by: 'app' });
  mkdirSync(dirname(USAGE), { recursive: true });
  writeFileSync(USAGE, JSON.stringify(u, null, 2));
}

// Write-capable PayPal MCP client for DETERMINISTIC code (contract planner,
// reminders). Never handed to an LLM.
const WRITE_TOOLS = new Set([
  'create_invoice', 'send_invoice', 'send_invoice_reminder', 'create_conditional_rules_for_invoice',
  'create_recurring_series', 'activate_recurring_series', 'get_invoice', 'cancel_sent_invoice',
]);

export async function paypalWriter() {
  const client = (await open('paypal'))!;
  return {
    async call<T = any>(tool: string, args: Record<string, unknown>): Promise<T> {
      if (!WRITE_TOOLS.has(tool)) throw new Error(`writer tool not allowed: ${tool}`);
      const res = await client.callTool({ name: tool, arguments: args });
      const text = (res.content as { type: string; text?: string }[]).map((c) => c.text ?? '').join('');
      if (res.isError) throw new Error(`${tool}: ${text.slice(0, 400)}`);
      let parsed: any;
      try { parsed = JSON.parse(text); } catch { return text as T; }
      if (parsed?.ok === false) throw new Error(`${tool}: ${parsed.status} ${parsed.message}`);
      return parsed;
    },
    close: () => client.close(),
  };
}

export interface McpSession {
  tools: Anthropic.Tool[];
  servers: string[];
  call(name: string, input: unknown): Promise<string>;
  close(): Promise<void>;
  notices?: string[]; // for the seller, e.g. Zapier skipped
}

/** Connect to every configured server; a server that fails is skipped, not fatal. */
/** only: the servers to open (the mail poller needs Zapier alone). */
export async function openMcp(only: ServerName[] = ['paypal', 'github', 'zapier']): Promise<McpSession> {
  const clients = new Map<ServerName, Client>();
  const tools: Anthropic.Tool[] = [];
  const notices: string[] = [];
  for (const name of only) {
    try {
      const client = await open(name);
      if (!client) continue;
      clients.set(name, client);
      const listed = (await client.listTools()).tools;
      if (name === 'zapier') {
        const check = checkZapierTools(listed.map((t) => t.name));
        if (!check.ok) { // fail closed: names only in the log
          console.warn(`[mcp] ${ZAPIER_SKIPPED} Tools seen: ${listed.map((t) => t.name).join(', ')} (${check.problems.join('; ')})`);
          notices.push(ZAPIER_SKIPPED);
          clients.delete(name);
          await client.close();
          continue;
        }
      }
      for (const t of listed) {
        if (!ALLOW[name](t.name)) continue;
        tools.push({
          name: `${name}__${t.name}`.slice(0, 64),
          description: `[${name}] ${t.description ?? ''}`.slice(0, 1024),
          input_schema: t.inputSchema as Anthropic.Tool.InputSchema,
        });
      }
    } catch (e) {
      console.warn(`[mcp] ${name} unavailable:`, (e as Error).message);
    }
  }
  return {
    tools,
    servers: [...clients.keys()],
    notices,
    async call(prefixed, input) {
      const [server, ...rest] = prefixed.split('__');
      const tool = rest.join('__');
      const client = clients.get(server as ServerName);
      if (!client || !ALLOW[server as ServerName](tool)) throw new Error(`tool not allowed: ${prefixed}`);
      const counted = server === 'zapier' && !!config.zapier.token;
      if (counted && zapierUsage().tasks + 2 > config.zapier.taskBudget) throw new Error(`Zapier task budget (${config.zapier.taskBudget}) reached`);
      const res = await client.callTool({ name: tool, arguments: input as Record<string, unknown> });
      if (counted) countZapierCall(tool, !res.isError);
      // Whole replies: callers are code that parses the JSON (a live Gmail reply with raw MIME runs to hundreds of KB),
      // and the source mappers clip what reaches a model.
      return (res.content as { type: string; text?: string }[])
        .map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
    },
    async close() {
      await Promise.allSettled([...clients.values()].map((c) => c.close()));
    },
  };
}
