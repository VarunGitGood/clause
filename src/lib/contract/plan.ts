// Contract -> PayPal. Deterministic code calling PayPal MCP write tools.
import { audit, getDb } from '../db';
import { paypalWriter } from '../mcp';
import { config } from '../config';
import { createMessage } from '../llm';
import type { Contract, Milestone } from './schema';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

function split(name: string) {
  const [given, ...rest] = name.trim().split(/\s+/);
  return { given_name: given, surname: rest.join(' ') || given };
}

export function invoiceArgs(c: Contract, m: Milestone) {
  return {
    currency_code: c.currency,
    invoice_date: day(0),
    reference: `${c.title} / ${m.id}`.slice(0, 120),
    note: `${m.name}: ${m.deliverable}. Payment due within ${m.netDays} days per the signed agreement (${c.signedAt}).` +
      (c.earlyPayDiscount ? ` ${c.earlyPayDiscount.pct}% early-payment discount if paid within ${c.earlyPayDiscount.withinDays} days.` : ''),
    invoicer_business_name: c.freelancer.name,
    primary_recipients: [{
      billing_info: { name: split(c.client.name), email_address: c.client.email, ...(c.client.company ? { business_name: c.client.company } : {}) },
    }],
    items: [{
      name: m.name.slice(0, 200),
      description: m.deliverable.slice(0, 1000),
      quantity: '1',
      unit_amount: { currency_code: c.currency, value: m.amount.toFixed(2) },
    }],
    allow_tip: false,
  };
}

export function earlyPayRule(c: Contract) {
  if (!c.earlyPayDiscount) return undefined;
  const { pct, withinDays } = c.earlyPayDiscount;
  const relative: Record<number, string> = { 3: 'THREE_DAYS_AFTER_ISSUE_DATE', 7: 'SEVEN_DAYS_AFTER_ISSUE_DATE', 15: 'FIFTEEN_DAYS_AFTER_ISSUE_DATE', 30: 'THIRTY_DAYS_AFTER_ISSUE_DATE' };
  return {
    conditional_rule_type: 'EARLY_PAYMENT_DISCOUNT',
    conditional_rule_value_type: 'PERCENT',
    conditional_rule_value: String(pct),
    rule_expiry_terms: { rule_expiry_condition: relative[withinDays] ?? 'SPECIFIC_DATE', condition_rule_end_date: day(withinDays) },
  };
}

function idFrom(res: any): string {
  return res?.id ?? res?.href?.split('/').pop() ?? (typeof res === 'string' ? res.match(/INV2-[A-Z0-9-]+/)?.[0] : '') ?? '';
}

function event(contractId: string, kind: string, summary: string, ref?: string) {
  getDb().prepare('INSERT INTO timeline (contract_id, kind, summary, ref) VALUES (?, ?, ?, ?)').run(contractId, kind, summary, ref ?? null);
}

export function loadContract(id: string): Contract {
  const row = getDb().prepare('SELECT data FROM contracts WHERE id = ?').get(id) as { data: string } | undefined;
  if (!row) throw new Error(`contract ${id} not found`);
  return JSON.parse(row.data);
}

/** Draft one PayPal invoice per milestone (+ early-pay rule), then send the on_sign ones. */
export async function activateContract(contractId: string) {
  const c = loadContract(contractId);
  const db = getDb();
  const pp = await paypalWriter();
  try {
    for (const m of c.milestones) {
      const existing = db.prepare('SELECT invoice_id FROM milestones WHERE contract_id = ? AND id = ?').get(contractId, m.id) as { invoice_id: string | null } | undefined;
      if (existing?.invoice_id) continue;
      const invoiceId = idFrom(await pp.call('create_invoice', invoiceArgs(c, m)));
      if (!invoiceId) throw new Error(`could not read invoice id for ${m.id}`);
      const rule = earlyPayRule(c);
      if (rule) {
        // Best effort: the sandbox conditional-rules endpoint returns 500 for every
        // rule shape (verified 2026-10-18); the discount is still stated in the note.
        await pp.call('create_conditional_rules_for_invoice', { invoice_id: invoiceId, rules: [rule] })
          .catch((e: Error) => audit('executor', 'invoice.conditional_rule_failed', { invoiceId, error: e.message }));
      }
      db.prepare(`INSERT INTO milestones (contract_id, id, invoice_id, status) VALUES (?, ?, ?, 'drafted')
        ON CONFLICT(contract_id, id) DO UPDATE SET invoice_id = excluded.invoice_id, status = 'drafted'`).run(contractId, m.id, invoiceId);
      event(contractId, 'invoice_drafted', `Drafted invoice for "${m.name}" (${c.currency} ${m.amount.toFixed(2)})`, invoiceId);
    }
    db.prepare("UPDATE contracts SET status = 'active' WHERE id = ?").run(contractId);
    event(contractId, 'signed', `Contract "${c.title}" signed ${c.signedAt} by ${c.client.name}`);
    audit('executor', 'contract.activate', { contractId });
  } finally {
    await pp.close();
  }
  for (const m of c.milestones.filter((m) => m.trigger === 'on_sign')) await sendMilestone(contractId, m.id);
}

export async function sendMilestone(contractId: string, milestoneId: string) {
  const db = getDb();
  const row = db.prepare('SELECT invoice_id, status FROM milestones WHERE contract_id = ? AND id = ?').get(contractId, milestoneId) as { invoice_id: string; status: string };
  if (!row?.invoice_id) throw new Error('milestone has no drafted invoice');
  if (row.status !== 'drafted') return;
  const pp = await paypalWriter();
  try {
    await pp.call('send_invoice', { invoice_id: row.invoice_id, send_to_recipient: true });
  } finally { await pp.close(); }
  db.prepare("UPDATE milestones SET status = 'sent' WHERE contract_id = ? AND id = ?").run(contractId, milestoneId);
  const m = loadContract(contractId).milestones.find((x) => x.id === milestoneId)!;
  event(contractId, 'invoice_sent', `Invoice sent for "${m.name}"`, row.invoice_id);
}

/** Freelancer marks a milestone delivered (with proof) -> invoice goes out. */
export async function deliverMilestone(contractId: string, milestoneId: string, proofUrl?: string) {
  const m = loadContract(contractId).milestones.find((x) => x.id === milestoneId);
  if (!m) throw new Error('unknown milestone');
  getDb().prepare("UPDATE milestones SET delivered_at = datetime('now'), proof_url = ? WHERE contract_id = ? AND id = ?").run(proofUrl ?? null, contractId, milestoneId);
  event(contractId, 'delivered', `Delivered "${m.name}": ${m.deliverable}`, proofUrl);
  await sendMilestone(contractId, milestoneId);
}

/** Pull invoice status from PayPal; mark paid milestones. */
export async function syncPayments(contractId: string) {
  const db = getDb();
  const rows = db.prepare("SELECT id, invoice_id FROM milestones WHERE contract_id = ? AND status = 'sent'").all(contractId) as { id: string; invoice_id: string }[];
  if (!rows.length) return 0;
  const pp = await paypalWriter();
  let paid = 0;
  try {
    for (const r of rows) {
      const inv = await pp.call('get_invoice', { invoice_id: r.invoice_id });
      if (['PAID', 'MARKED_AS_PAID'].includes(inv?.status)) {
        db.prepare("UPDATE milestones SET status = 'paid' WHERE contract_id = ? AND id = ?").run(contractId, r.id);
        const amount = inv?.payments?.paid_amount?.value ?? inv?.amount?.value;
        event(contractId, 'paid', `Client paid invoice for milestone ${r.id}${amount ? ` (${amount})` : ''}`, r.invoice_id);
        paid++;
      }
    }
  } finally { await pp.close(); }
  return paid;
}

/** AI-drafted reminder whose tone depends on how late and how many reminders so far. Sends nothing: the seller reviews
 *  (and may edit) it, then sendReminder() sends what they confirmed. */
export async function draftReminder(contractId: string, milestoneId: string) {
  const db = getDb();
  const c = loadContract(contractId);
  const m = c.milestones.find((x) => x.id === milestoneId)!;
  const row = db.prepare('SELECT invoice_id FROM milestones WHERE contract_id = ? AND id = ?').get(contractId, milestoneId) as { invoice_id: string };
  const sent = db.prepare("SELECT at FROM timeline WHERE contract_id = ? AND kind = 'invoice_sent' AND ref = ?").get(contractId, row.invoice_id) as { at: string } | undefined;
  const reminders = (db.prepare("SELECT COUNT(*) n FROM timeline WHERE contract_id = ? AND kind = 'reminder' AND ref = ?").get(contractId, row.invoice_id) as { n: number }).n;
  const daysOut = sent ? Math.floor((Date.now() - Date.parse(sent.at + 'Z')) / 86_400_000) : 0;
  const res = await createMessage({
    model: config.llm.models.fast,
    max_tokens: 400,
    system: 'You write short payment reminders from a freelancer to a client. Friendly first; firmer (but always professional) as reminders accumulate and the invoice ages. Mention the contract terms only if relevant. Plain text, under 70 words, no subject line. Use the names exactly as given; add no placeholders.',
    messages: [{ role: 'user', content: JSON.stringify({
      client: c.client.name, freelancer: c.freelancer.name, milestone: m.name, amount: `${c.currency} ${m.amount}`,
      netDays: m.netDays, daysSinceSent: daysOut, previousReminders: reminders, lateFee: c.lateFee ?? null,
    }) }],
  });
  return res.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}

/** Sends the reminder text the seller reviewed and confirmed. */
export async function sendReminder(contractId: string, milestoneId: string, text: string) {
  const note = text.trim();
  if (!note) throw new Error('Review the reminder before sending it');
  const db = getDb();
  const m = loadContract(contractId).milestones.find((x) => x.id === milestoneId)!;
  const row = db.prepare('SELECT invoice_id FROM milestones WHERE contract_id = ? AND id = ?').get(contractId, milestoneId) as { invoice_id: string };
  const reminders = (db.prepare("SELECT COUNT(*) n FROM timeline WHERE contract_id = ? AND kind = 'reminder' AND ref = ?").get(contractId, row.invoice_id) as { n: number }).n;
  const pp = await paypalWriter();
  try {
    await pp.call('send_invoice_reminder', { invoice_id: row.invoice_id, note, subject: `Reminder: ${m.name}` });
  } finally { await pp.close(); }
  event(contractId, 'reminder', `Reminder #${reminders + 1} sent: "${note.slice(0, 120)}"`, row.invoice_id);
  return note;
}
