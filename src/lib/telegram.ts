// Telegram: the court's verdict arrives as a message with one-tap Approve / Reject buttons.
// Plain Bot API calls over fetch (long polling, so no public URL is needed). Used by scripts/telegram-bot.mts.
import type { CaseFile, Verdict } from './court/schemas';
import { expectedValue, type DisputeCosts } from './court/value';

export function telegram(token: string) {
  return async function call<T = any>(method: string, body: Record<string, unknown> = {}): Promise<T> {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    // Never include the URL in errors: it carries the bot token.
    if (!j.ok) throw new Error(`Telegram ${method}: ${j.description ?? res.status}`);
    return j.result as T;
  };
}

export type Tap = { action: 'approve' | 'reject'; runId: number };

/** Button payloads are "approve:<runId>" or "reject:<runId>"; anything else is ignored. */
export function parseTap(data: string | undefined): Tap | null {
  const m = /^(approve|reject):(\d+)$/.exec(data ?? '');
  return m ? { action: m[1] as Tap['action'], runId: Number(m[2]) } : null;
}

/** "/start <code>" (from the t.me/<bot>?start=<code> link) → code. */
export function parseStart(text: string | undefined) {
  return /^\/start\s+(\S+)$/.exec(text?.trim() ?? '')?.[1] ?? null;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const money = (n: number, c: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency: c }).format(n);
const signed = (n: number, c: string) => `${n >= 0 ? '+' : '−'}${money(Math.abs(n), c)}`;

export interface VerdictInput {
  runId: number;
  disputeId: string;
  reason: string;
  amount: number;
  currency: string;
  due?: string;
  verdict: Verdict;
  caseFile: CaseFile;
  costs: DisputeCosts;
  appUrl: string;
  now?: number;
}

/** The message and buttons for one verdict awaiting approval. Approve runs exactly what the judge ruled. */
export function verdictMessage(i: VerdictInput) {
  const v = i.verdict;
  const ev = expectedValue(i.amount, v.winProbability, v.decision === 'SETTLE' ? v.settleAmount : undefined, i.costs);
  const hours = i.due ? Math.round((Date.parse(i.due) - (i.now ?? Date.now())) / 3_600_000) : null;
  const proof = (i.caseFile.proof ?? []).filter((p) => p.required)
    .map((p) => `${p.status === 'proven' ? '✓' : p.status === 'partial' ? '◐' : '✗'} ${p.id.toLowerCase()}`).join('  ');
  const action = v.decision === 'FIGHT'
    ? { button: 'Approve: submit evidence', says: `Approve sends PayPal the evidence packet (${v.evidencePacket?.evidenceIds.length ?? 0} items).` }
    : v.decision === 'SETTLE'
      ? { button: `Approve: offer ${money(v.settleAmount!, i.currency)}`, says: `Approve offers the buyer a ${money(v.settleAmount!, i.currency)} refund.` }
      : { button: 'Approve: refund in full', says: `Approve refunds the buyer ${money(i.amount, i.currency)}.` };
  const text = [
    `<b>Dispute ${esc(i.disputeId)}</b> · ${money(i.amount, i.currency)} · ${esc(i.reason.replaceAll('_', ' ').toLowerCase())}`,
    hours === null ? '' : `Respond within ${hours <= 0 ? 'now: overdue' : `${Math.floor(hours / 24)}d ${hours % 24}h`}`,
    '',
    `<b>The judge rules: ${v.decision}</b> · win probability ${Math.round(v.winProbability * 100)}%`,
    `Expected value vs a full refund: fight ${signed(ev.FIGHT, i.currency)}${ev.SETTLE === null ? '' : ` · settle ${signed(ev.SETTLE, i.currency)}`} · accept ${money(0, i.currency)}`,
    proof ? `Proof Map: ${proof}` : '',
    '',
    esc(v.reasoning.length > 600 ? `${v.reasoning.slice(0, 600)}…` : v.reasoning),
    '',
    `<i>Message to the buyer:</i> ${esc(v.messageToBuyer.length > 300 ? `${v.messageToBuyer.slice(0, 300)}…` : v.messageToBuyer)}`,
    '',
    action.says,
    `Review or edit first: ${esc(`${i.appUrl}/disputes/${i.disputeId}`)}`,
  ].filter((l, k, all) => l !== '' || (k > 0 && all[k - 1] !== '')).join('\n');
  return {
    text,
    reply_markup: { inline_keyboard: [[
      { text: action.button, callback_data: `approve:${i.runId}` },
      { text: 'I’ll handle it', callback_data: `reject:${i.runId}` },
    ]] },
  };
}
