// Deterministic evidence from PayPal and Clause's own records (dispute, contract,
// seller timeline, uploads, the buyer's paid invoices). Author and tier are fixed
// by where each item came from, so an LLM cannot upgrade a seller's own claim.
import type { Contract } from '../contract/schema';
import type { McpSession } from '../mcp';
import type { GatherInput } from './agents';
import type { CaseFile } from './schemas';

type Item = Omit<CaseFile['evidence'][number], 'id'>;
const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** Pure mapping; `paidInvoices` are PayPal search_invoicing items for the buyer's email. */
export function recordItems(input: GatherInput, paidInvoices: any[] = []): Item[] {
  const d = input.rawDispute as any;
  const items: Item[] = [];

  const claims = (d.messages ?? []).filter((m: any) => m.posted_by === 'BUYER');
  for (const m of claims.length ? claims.slice(0, 5) : (d.evidences ?? []).filter((e: any) => e.evidence_type === 'CREATE')) {
    items.push({ kind: 'buyer_claim', author: 'buyer', tier: 'against', supports: [], source: `PayPal dispute ${d.dispute_id}`,
      date: m.time_posted ?? m.date ?? '', summary: `Buyer (${d.reason}): "${clip(m.content ?? m.notes, 600)}"` });
  }
  if (d.extensions?.merchant_contacted === false) {
    items.push({ kind: 'history', author: 'system', tier: 'A', supports: ['RESOLUTION'], source: `PayPal dispute ${d.dispute_id}`,
      date: d.create_time ?? '', summary: 'PayPal records that the buyer did not contact the seller before opening the dispute.' });
  }

  const c = input.contract as Contract | undefined;
  if (c) {
    items.push({ kind: 'contract', author: 'system', tier: 'C', supports: ['AGREEMENT'], source: `contract "${c.title}"`, date: c.signedAt,
      summary: clip(`Signed ${c.signedAt} by ${c.freelancer.name} and ${c.client.name}${c.client.company ? ` (${c.client.company})` : ''}, ${c.client.email}. `
        + `${c.currency} ${c.totalPrice}. Milestones: ${c.milestones.map((m) => `${m.id} ${m.name} (${m.deliverable}) ${m.amount}`).join('; ')}. `
        + `Deliverables: ${c.scope.deliverables.join('; ')}. Out of scope: ${c.scope.outOfScope.join('; ') || 'none listed'}.`
        + `${c.repo ? ` Code delivered in repository ${c.repo}.` : ''}`, 1200) });
  }

  for (const inv of paidInvoices) {
    items.push({ kind: 'payment', author: 'buyer', tier: 'B', supports: ['IDENTITY'], source: `PayPal invoice ${inv.id}`,
      date: inv.detail?.metadata?.create_time ?? inv.detail?.invoice_date ?? '',
      summary: `Buyer ${inv.primary_recipients?.[0]?.billing_info?.email_address ?? ''} paid invoice #${inv.detail?.invoice_number} "${clip(inv.detail?.reference, 80)}" (${inv.amount?.currency_code} ${inv.amount?.value}).` });
  }

  // The seller's own timeline: useful context, but self-reported (tier D).
  for (const t of input.timeline.filter((t) => !['paid', 'upload', 'signed'].includes(t.kind))) {
    items.push({ kind: t.kind === 'delivered' ? 'history' : t.kind.startsWith('invoice') || t.kind === 'reminder' ? 'invoice' : 'history',
      author: 'seller', tier: 'D', supports: t.kind === 'delivered' ? ['DELIVERY'] : [], source: t.ref ?? 'seller timeline',
      date: t.at, summary: `Seller timeline (${t.kind}): ${clip(t.summary, 300)}` });
  }
  // Source "upload #<id>" lets the executor attach the photo/PDF itself to PayPal.
  for (const u of input.uploads) {
    const what = u.mime === 'application/pdf' ? 'PDF' : u.mime.startsWith('image/') ? 'image' : 'document';
    items.push({ kind: 'upload', author: 'seller', tier: 'D', supports: [], source: `upload #${u.id} ${u.name}`, date: '',
      summary: `Seller-uploaded ${what} "${u.name}": ${clip(u.text, 300)}` });
  }
  return items;
}

/** Reads the buyer's paid invoices through PayPal MCP; never throws. */
export async function recordEvidence(input: GatherInput, mcp: McpSession, onEvent?: (e: { type: 'tool'; detail: string }) => void) {
  let paid: any[] = [];
  const disputed = new Set(((input.rawDispute as any).disputed_transactions ?? []).map((t: any) => t.seller_transaction_id));
  if (input.facts.buyerEmail && mcp.servers.includes('paypal')) {
    const args = { resource_type: 'invoice', page_size: 50, invoice_filters: { recipient_email: input.facts.buyerEmail, status: ['PAID', 'MARKED_AS_PAID'] } };
    onEvent?.({ type: 'tool', detail: `paypal__search_invoicing ${JSON.stringify(args)}` });
    try {
      paid = (JSON.parse(await mcp.call('paypal__search_invoicing', args)).items ?? [])
        .filter((i: any) => !disputed.has(i.payments?.transactions?.[0]?.payment_id));
    } catch { /* recorded as a gap by the clerk if no IDENTITY evidence */ }
  }
  return recordItems(input, paid).map((e, i) => ({ id: `P${i + 1}`, ...e })) as CaseFile['evidence'];
}
