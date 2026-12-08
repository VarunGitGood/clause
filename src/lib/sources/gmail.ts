// Deterministic Gmail evidence through Zapier MCP. Code builds one fixed query from the
// buyer's identity (PayPal payer email + contract client email) and the contract window;
// the LLM never searches the mailbox. With the `labeled` scope, only emails the seller tagged
// with GMAIL_LABEL (default `clause`) are read. Author and tier come from the sender, never from the content.
import { config } from '../config';
import { ZAPIER_TOOLS } from './zapier';
import { zapierTool, type EvidenceItem, type EvidenceSource } from './types';

export interface Email {
  id: string;
  from: string;
  to: string[];
  date: string;
  subject: string;
  body: string;
  attachments: string[];
}

export interface Identity {
  payerEmail?: string;   // the PayPal payer: only this address proves IDENTITY
  buyerEmails: string[]; // payer + contract client emails
  sellerEmails: string[];
}

const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
export const norm = (s: string) => (s.match(/[^\s<>"]+@[^\s<>"]+/)?.[0] ?? s).toLowerCase();
// A link to a file host in the seller's email counts as sending the work, like an attachment.
const FILE_LINK = /https?:\/\/(drive\.google\.com|docs\.google\.com|(www\.)?dropbox\.com|wetransfer\.com|we\.tl|(www\.)?figma\.com|[\w-]+\.pixieset\.com|f\.io|frame\.io|vimeo\.com)\/\S+/i;

/** What Clause asks Gmail for: mail to/from the client's addresses (`client`), or only the labelled part of it (`labeled`). */
export type GmailScope = 'client' | 'labeled';
export const scopeLabel = (scope?: GmailScope) => (scope === 'labeled' ? config.zapier.gmailLabel : '');

export function gmailQuery(id: Identity, since?: string, label = '') {
  const who = id.buyerEmails.flatMap((e) => [`from:${e}`, `to:${e}`]).join(' ');
  return [`{${who}}`, since ? `after:${since.slice(0, 10).replaceAll('-', '/')}` : '', label ? `label:${label}` : ''].filter(Boolean).join(' ');
}

/** Pure mapping from emails to evidence items. Ids are M1, M2, ... */
export function emailEvidence(emails: Email[], id: Identity) {
  const buyers = new Set(id.buyerEmails.map(norm));
  const sellers = new Set(id.sellerEmails.map(norm));
  const payer = id.payerEmail && norm(id.payerEmail);
  const items: Omit<EvidenceItem, 'id'>[] = [];
  for (const m of emails) {
    const from = norm(m.from);
    const toBuyer = m.to.some((t) => buyers.has(norm(t)));
    const link = m.body.match(FILE_LINK)?.[0];
    // Not the work: a calendar invitation's invite.ics, or the contract itself (a signed SOW or agreement).
    const files = m.attachments.filter((a) => !/\.ics$/i.test(a) && !/(^|[^a-z])(sow|contract|agreement|statement[-_ ]of[-_ ]work)([^a-z]|$)/i.test(a));
    const head = `Email ${m.date.slice(0, 10)} from ${from} to ${m.to.map(norm).join(', ')}, subject "${clip(m.subject, 100)}"`;
    if (buyers.has(from)) {
      // The buyer's own words. From the PayPal payer's address it also ties the payer to the order.
      items.push({ kind: 'message', author: 'buyer', tier: 'B', supports: from === payer ? ['IDENTITY'] : [], source: `gmail ${m.id}`, date: m.date,
        summary: `${head}: "${clip(m.body, 600)}"` });
    } else if (toBuyer && (files.length || link)) {
      // Gmail's record of the work sent to the buyer's address: PayPal's standard for intangible delivery.
      items.push({ kind: 'delivery_proof', author: 'seller', tier: 'A', supports: ['DELIVERY'], source: `gmail ${m.id}`, date: m.date,
        summary: `${head}, delivering ${files.length ? `attachment(s) ${files.map((a) => `"${a}"`).join(', ')}` : `link ${link}`}. ${clip(m.body, 300)}`.trim() });
    } else {
      items.push({ kind: 'message', author: sellers.has(from) || toBuyer ? 'seller' : 'third_party', tier: 'D', supports: [], source: `gmail ${m.id}`, date: m.date,
        summary: `${head}: "${clip(m.body, 400)}"` });
    }
  }
  return items;
}

/** Zapier "Gmail: Find Email" result -> Email. Live (managed mode): `from` is {name, email}, `to` is
 *  {names, emails}, `date` is RFC 2822, and attachment names are only in the raw Gmail message's parts. */
export function toEmail(r: any): Email {
  const addr = (v: any): string[] => (Array.isArray(v) ? v.flatMap(addr) : Array.isArray(v?.emails) ? v.emails.filter(Boolean)
    : v?.email ? [v.email] : typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
  const files = (p: any): string[] => [...(p?.filename ? [p.filename] : []), ...(p?.parts ?? []).flatMap(files)];
  const date = r.date ?? r.internal_date ?? '';
  return {
    id: String(r.id ?? r.message_id ?? ''),
    from: addr(r.from)[0] ?? r.from__email ?? '',
    to: addr(r.to),
    date: /^\d{4}-\d\d-\d\d/.test(date) || Number.isNaN(Date.parse(date)) ? date : new Date(date).toISOString(),
    subject: r.subject ?? '',
    body: r.body_plain ?? r.body ?? r.snippet ?? '',
    attachments: Array.isArray(r.attachments) ? r.attachments.map((a: any) => a.file_name ?? a.filename ?? a.name ?? String(a)) : files(r.raw?.payload),
  };
}

/** The buyer's emails, read through Zapier MCP with one code-built search. */
export const gmail: EvidenceSource<Email[]> = {
  id: 'gmail',
  expectedZapierTools: [ZAPIER_TOOLS.gmailFind],
  enabled: () => true,
  async fetch({ mcp, identity: id, contract, gmailScope, onEvent }) {
    const tool = zapierTool(mcp, ZAPIER_TOOLS.gmailFind);
    if (!tool) return { gaps: ['Gmail not connected; could not check emails with the buyer.'] };
    if (!id.buyerEmails.length) return { gaps: ['No buyer email known; Gmail was not searched.'] };
    const args = { query: gmailQuery(id, contract?.signedAt, scopeLabel(gmailScope)) };
    onEvent?.({ type: 'tool', detail: `${tool} ${JSON.stringify(args)}` });
    try {
      const text = await mcp.call(tool, args);
      let parsed: any;
      try { parsed = JSON.parse(text); } catch { throw new Error(clip(text, 200)); }
      return { records: ((Array.isArray(parsed) ? parsed : parsed.results ?? []) as any[]).slice(0, 20).map(toEmail), gaps: [] };
    } catch (e) {
      return { gaps: [`Gmail could not be read: ${(e as Error).message}`] };
    }
  },
  map(emails, { identity, gmailScope }) {
    const items = emailEvidence(emails, identity);
    const label = scopeLabel(gmailScope);
    const gaps = items.length ? [] : [`No emails with the buyer found${label ? ` labelled "${label}"` : ''}.`];
    return { items: items.map((e, i) => ({ id: `M${i + 1}`, ...e })) as EvidenceItem[], gaps };
  },
};
