// Finds the contract a new dispute belongs to, in code: the disputed payment is the payment of one of the
// contract's PayPal invoices; failing that, the payer is the client of exactly one contract.
import { getDb } from '../db';
import { invoices } from '../paypal';

export interface InvoicePayment { contractId: string; paymentIds: string[]; invoiceId?: string }

/** Pure: the contract whose invoice was paid by a disputed transaction, else the only contract for the payer's email. */
export function matchContract(sellerTxIds: string[], payments: InvoicePayment[], payerEmail: string | undefined, clients: { contractId: string; email: string }[]) {
  const byPayment = payments.find((p) => p.paymentIds.some((id) => sellerTxIds.includes(id)));
  if (byPayment) return { contractId: byPayment.contractId, how: 'invoice payment' as const, invoiceId: byPayment.invoiceId };
  const byEmail = payerEmail ? [...new Set(clients.filter((c) => c.email.toLowerCase() === payerEmail.toLowerCase()).map((c) => c.contractId))] : [];
  return byEmail.length === 1 ? { contractId: byEmail[0], how: 'payer email' as const } : null;
}

/** Links the dispute to its contract unless it is already linked. Returns the contract id, or null when none matches. */
export async function autoLink(raw: any): Promise<string | null> {
  const db = getDb();
  const existing = db.prepare('SELECT contract_id FROM disputes WHERE id = ?').get(raw.dispute_id) as { contract_id: string | null } | undefined;
  if (existing?.contract_id) return existing.contract_id;

  const sellerTxIds = (raw.disputed_transactions ?? []).map((t: any) => t.seller_transaction_id).filter(Boolean);
  const rows = db.prepare("SELECT contract_id, invoice_id FROM milestones WHERE invoice_id IS NOT NULL AND status IN ('sent', 'paid')").all() as { contract_id: string; invoice_id: string }[];
  const payments: InvoicePayment[] = [];
  for (const r of rows) {
    try {
      const inv = await invoices.get(r.invoice_id);
      payments.push({ contractId: r.contract_id, invoiceId: r.invoice_id, paymentIds: (inv.payments?.transactions ?? []).map((t: any) => t.payment_id) });
    } catch { /* an invoice PayPal no longer returns cannot match */ }
  }
  const clients = (db.prepare('SELECT id, data FROM contracts').all() as { id: string; data: string }[])
    .map((c) => ({ contractId: c.id, email: JSON.parse(c.data).client?.email ?? '' }));
  const match = matchContract(sellerTxIds, payments, raw.disputed_transactions?.[0]?.buyer?.email, clients);
  if (!match) return null;
  // invoice_id: the milestone invoice the disputed payment paid, which marks that milestone disputed (tracking/state.ts).
  db.prepare(`INSERT INTO disputes (id, data, contract_id, invoice_id) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET contract_id = excluded.contract_id, invoice_id = excluded.invoice_id`)
    .run(raw.dispute_id, JSON.stringify(raw), match.contractId, 'invoiceId' in match ? match.invoiceId ?? null : null);
  return match.contractId;
}
