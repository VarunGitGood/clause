// Deterministic Google Drive evidence through Zapier MCP. Code checks only the Drive
// files the seller linked in emails to the buyer: who the file is shared with is
// Drive's own record, so a share with the buyer's address is delivery (tier A).
// Drive does not record views for personal accounts, so this never proves ACCESS.
import { config } from '../config';
import { norm, type Email, type Identity } from './gmail';
import { zapierTool, type EvidenceItem, type EvidenceSource, type SourceContext } from './types';
import { ZAPIER_TOOLS } from './zapier';

export interface DriveFile {
  id: string;
  name: string;
  url: string;
  createdTime: string;
  permissions: { type: string; role: string; email?: string }[];
}

const LINK = /https?:\/\/(?:drive|docs)\.google\.com\/(?:file\/d\/|(?:document|spreadsheets|presentation|drive\/folders)\/(?:d\/)?|open\?id=)([\w-]{10,})/g;
export const driveIds = (text: string) => [...new Set([...text.matchAll(LINK)].map((m) => m[1]))];

/** Drive files linked in emails sent to the buyer (not by the buyer). */
export function linkedFiles(emails: Email[], id: Identity) {
  const buyers = new Set(id.buyerEmails.map(norm));
  return driveIds(emails.filter((m) => !buyers.has(norm(m.from)) && m.to.some((t) => buyers.has(norm(t)))).map((m) => m.body).join('\n'));
}

/** Pure mapping from Drive files to evidence items and gaps. Ids are F1, F2, ... */
export function driveItems(files: DriveFile[], id: Identity) {
  const buyers = new Set(id.buyerEmails.map(norm));
  const items: Omit<EvidenceItem, 'id'>[] = [];
  const gaps: string[] = [];
  for (const f of files) {
    const share = f.permissions.find((p) => p.email && buyers.has(norm(p.email)));
    const head = `Google Drive file "${f.name}" (created ${f.createdTime.slice(0, 10)})`;
    if (share) {
      items.push({ kind: 'delivery_proof', author: 'seller', tier: 'A', supports: ['DELIVERY'], source: f.url, date: f.createdTime,
        summary: `${head} is shared with the buyer's address ${norm(share.email!)} (${share.role}).` });
    } else if (f.permissions.some((p) => p.type === 'anyone')) {
      items.push({ kind: 'history', author: 'seller', tier: 'D', supports: [], source: f.url, date: f.createdTime,
        summary: `${head} is shared with anyone who has the link, not with the buyer's address.` });
    } else {
      items.push({ kind: 'history', author: 'seller', tier: 'D', supports: [], source: f.url, date: f.createdTime,
        summary: `${head} is linked in an email to the buyer but is not shared with the buyer.` });
      gaps.push(`Drive file "${f.name}" sent to the buyer is not shared with them, so they may not be able to open it.`);
    }
  }
  return { items, gaps };
}

const results = (text: string) => {
  const p = JSON.parse(text);
  return (Array.isArray(p) ? p : p.results ?? []) as any[];
};

const fileIds = (ctx: SourceContext) => linkedFiles((ctx.records.gmail as Email[] | undefined) ?? [], ctx.identity);

/** The Drive files the seller linked in emails to the buyer, read through Zapier MCP. */
export const drive: EvidenceSource<DriveFile[]> = {
  id: 'drive',
  expectedZapierTools: [ZAPIER_TOOLS.driveGet, ZAPIER_TOOLS.drivePermissions],
  enabled: (ctx) => fileIds(ctx).length > 0,
  fetch: (ctx) => readFiles(ctx.mcp, fileIds(ctx), ctx.onEvent),
  map(files, { identity }) {
    const mapped = driveItems(files, identity);
    return { items: mapped.items.map((e, i) => ({ id: `F${i + 1}`, ...e })) as EvidenceItem[], gaps: mapped.gaps };
  },
};

async function readFiles(mcp: SourceContext['mcp'], fileIds: string[], onEvent: SourceContext['onEvent']) {
  // Off unless ZAPIER_DRIVE=1: then Drive counts as not connected, even if the tools are there.
  const getTool = config.zapier.drive && zapierTool(mcp, ZAPIER_TOOLS.driveGet);
  const permTool = config.zapier.drive && zapierTool(mcp, ZAPIER_TOOLS.drivePermissions);
  if (!getTool || !permTool) return { gaps: ['Google Drive not connected; could not check who the linked files are shared with.'] };
  const files: DriveFile[] = [];
  const gaps: string[] = [];
  const call = async (tool: string, args: Record<string, unknown>) => {
    onEvent?.({ type: 'tool', detail: `${tool} ${JSON.stringify(args)}` });
    return results(await mcp.call(tool, args));
  };
  for (const fid of fileIds.slice(0, 10)) {
    try {
      const [meta] = await call(getTool, { instructions: 'Retrieve this exact file.', id: fid });
      const perms = await call(permTool, { instructions: 'List who has access to this exact file.', file_id: fid });
      files.push({ id: fid, name: meta?.name ?? meta?.title ?? fid, url: meta?.webViewLink ?? meta?.alternateLink ?? `https://drive.google.com/file/d/${fid}/view`,
        createdTime: meta?.createdTime ?? meta?.createdDate ?? '',
        permissions: perms.map((p) => ({ type: p.type, role: p.role, email: p.emailAddress ?? p.email })) });
    } catch (e) {
      gaps.push(`Drive file ${fid} could not be read: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  return { records: files, gaps };
}
