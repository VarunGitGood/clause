import { openMcp } from '@/lib/mcp';
import { handle } from '../../_util';

// "Check connections" on /settings: opens every MCP server, reports which connected and any fail-closed notice
// (e.g. Zapier skipped because it exposes write or search tools). Names only, never URLs or tokens.
export const POST = handle(async () => {
  const s = await openMcp();
  await s.close();
  // Zapier connects only in managed mode with its two read tools (lib/sources/zapier.ts checks; anything else is skipped).
  return { servers: s.servers, notices: s.notices ?? [], tools: s.tools.length, zapierTools: s.tools.filter((t) => t.name.startsWith('zapier__')).length };
});
