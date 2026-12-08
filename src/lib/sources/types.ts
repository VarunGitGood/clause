// One interface for every place evidence comes from. Code fetches and maps; no LLM chooses
// what to read. Adding a source (e.g. Notion) is one file plus one line in ./index.ts.
import type { Contract } from '../contract/schema';
import type { CaseFile } from '../court/schemas';
import type { McpSession } from '../mcp';
import type { GmailScope, Identity } from './gmail';

export type EvidenceItem = CaseFile['evidence'][number];
export type OnEvent = (e: { type: 'tool' | 'text'; detail: string }) => void;
export type SourceId = 'gmail' | 'calendar' | 'github' | 'drive' | 'paypal';

/** What a source reads one dispute with. The window starts at contract.signedAt.
 *  `records` holds what earlier sources fetched (Drive checks the files linked in Gmail's emails). */
export interface SourceContext {
  mcp: McpSession;
  contract?: Contract;
  identity: Identity;
  gmailScope?: GmailScope; // the seller's setting; default `client`
  calendar?: boolean;      // the project's Calendar toggle; default on
  onEvent?: OnEvent;
  records: Partial<Record<SourceId, unknown>>;
}

export interface EvidenceSource<R = unknown> {
  id: SourceId;
  /** Raw Zapier tool names this source reads; the MCP allowlist is built from these. */
  expectedZapierTools?: RegExp[];
  /** Whether this case gives the source anything to read. */
  enabled(ctx: SourceContext): boolean;
  /** Deterministic, code-built reads only. Never throws: failures become gaps, and records
   *  is undefined when nothing could be read. */
  fetch(ctx: SourceContext): Promise<{ records?: R; gaps: string[] }>;
  /** Pure: tiers and authorship are set by code, ids get the source's prefix. */
  map(records: R, ctx: SourceContext): { items: EvidenceItem[]; gaps: string[] };
}

/** The session's prefixed name of the Zapier tool matching `re`, if the allowlist let it through. */
export const zapierTool = (mcp: McpSession, re: RegExp) =>
  mcp.tools.map((t) => t.name).find((n) => n.startsWith('zapier__') && re.test(n.slice('zapier__'.length)));
