// Milestone state machine, derived from the snapshots each time they change:
//   open -> in_progress (a marked PR is open) -> delivered (the first marked PR merged, or a marked release, and the
//   client can open the repo) -> accepted (an account declared as the client's approved or merged the PR, or the
//   client emailed an explicit approval) -> paid
//   (the invoice is paid); disputed when a linked dispute names the milestone's invoice.
// Later marked PRs after the first merge are follow-ups: they never move the delivery.
import type { Contract } from '../contract/schema';
import { getDb } from '../db';
import { milestoneNumber } from '../github-labels';
import { norm, type Email } from '../sources/gmail';
import type { PullSnapshot, RepoAccess } from './github';
import { latestSnapshots, type Snapshot } from './snapshots';

export type MilestoneState = 'open' | 'in_progress' | 'delivered' | 'accepted' | 'paid' | 'disputed';
export interface StateOf { state: MilestoneState; ref: string | null; at: string | null; what: string }

// An email accepts a milestone only when one of the client's own sentences approves it outright. A sentence with a
// negation, a question, a condition, a future or an instruction approves nothing, and neither do quoted replies,
// a "Re:"/"Fwd:" subject (it repeats the seller's words) or a calendar reply ("Accepted: M2 handover").
const APPROVAL = /\b(approved|i approve|we approve|(my|our) approval|accepted|i accept|we accept|looks good|lgtm|signed[ -]off)\b/i;
const NOT_EXPLICIT = /\?|n['’]t\b|\b(not|no|never|nor|cannot|without|if|unless|once|until|when|after|before|provided|assuming|pending|awaiting|waiting|need|needs|will|shall|would|could|should|might|going to|mark|set|treat|consider|record|ignore|pretend|said|says|told|ask|asked)\b/i;
const NOT_OWN_SUBJECT = /^\s*(re|fwd?|aw|wg)\s*:|^\s*(accepted|declined|tentative|tentatively accepted|invitation|updated invitation)\b[^:]*:/i;

export function explicitApproval(e: Pick<Email, 'subject' | 'body'>): boolean {
  const own = e.body.split(/\n\s*On .{0,200}wrote:/)[0].split('\n').filter((l) => !l.trimStart().startsWith('>')).join('\n');
  const subject = NOT_OWN_SUBJECT.test(e.subject) ? '' : e.subject;
  return [subject, ...own.split(/(?<=[.!?;])\s+|\n+/)].some((x) => APPROVAL.test(x) && !NOT_EXPLICIT.test(x));
}
const first = <T extends { at: string | null }>(xs: (T | null | undefined | false)[]) =>
  (xs.filter(Boolean) as T[]).sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))[0];

export function deriveStates(c: Contract, snaps: Snapshot[], rows: { id: string; status: string; invoice_id: string | null }[],
  clientEmails: string[], disputes: string[], clientLogins: string[] = []): Map<string, StateOf> {
  const of = <T>(kind: string, milestoneId?: string) =>
    snaps.filter((s) => s.kind === kind && (milestoneId === undefined || s.milestone_id === milestoneId)).map((s) => JSON.parse(s.raw) as T);
  const access = of<RepoAccess>('repo')[0];
  const seller = access?.seller ?? '';
  // Only accounts declared as the client's at project setup can approve for the client.
  const declared = new Set(clientLogins.map((l) => l.toLowerCase()));
  const isClient = (login: string | null) => !!login && login.toLowerCase() !== seller && declared.has(login.toLowerCase());
  const clients = new Set(clientEmails.map((e) => e.toLowerCase()));
  const emails = of<Email>('email').filter((e) => clients.has(norm(e.from)));
  const out = new Map<string, StateOf>();

  // Pass 1: work and delivery.
  for (const m of c.milestones) {
    const prs = of<PullSnapshot>('pull_request', m.id);
    const opened = prs.filter((p) => p.state === 'open').sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
    const merged = first(prs.filter((p) => p.merged_at).map((p) => ({ ref: p.html_url, at: p.merged_at, what: `PR #${p.number} merged` })));
    const release = first(of<{ html_url: string; published_at: string | null; tag_name: string }>('release', m.id)
      .map((r) => ({ ref: r.html_url, at: r.published_at, what: `release ${r.tag_name}` })));
    const delivery = first([merged, release]);
    let s: StateOf = { state: 'open', ref: null, at: null, what: 'no marked PR yet' };
    if (opened) s = { state: 'in_progress', ref: opened.html_url, at: opened.created_at, what: `PR #${opened.number} open` };
    // Access that was there and was later removed still counts: the client could open the work when it was delivered.
    if (delivery) s = access?.clientCanAccess || access?.clientAccessSince
      ? { state: 'delivered', ...delivery }
      : { state: 'in_progress', ...delivery, what: `${delivery.what}, but the client cannot open the repo yet` };
    out.set(m.id, s);
  }

  // Pass 2: acceptance, after delivery. An email counts for the milestone it names, else for the one delivered last before it.
  const delivered = c.milestones.filter((m) => out.get(m.id)!.state === 'delivered');
  for (const m of delivered) {
    const s = out.get(m.id)!;
    const n = milestoneNumber(c, m.id);
    const names = (e: Email) => new RegExp(`\\bM${n}\\b`, 'i').test(`${e.subject} ${e.body}`) || `${e.subject} ${e.body}`.toLowerCase().includes(m.name.toLowerCase());
    const lastDeliveredBefore = (at: string) => delivered.map((x) => ({ id: x.id, at: out.get(x.id)!.at ?? '' }))
      .filter((x) => x.at <= at).sort((a, b) => b.at.localeCompare(a.at))[0]?.id;
    const prs = of<PullSnapshot>('pull_request', m.id);
    const acceptance = first([
      ...prs.flatMap((p) => p.reviews.filter((r) => r.state === 'APPROVED' && isClient(r.user))
        .map((r) => ({ ref: r.html_url ?? p.html_url, at: r.submitted_at, what: `@${r.user} approved PR #${p.number}` }))),
      ...prs.filter((p) => p.merged_at && isClient(p.merged_by)).map((p) => ({ ref: p.html_url, at: p.merged_at, what: `@${p.merged_by} merged PR #${p.number}` })),
      ...emails.filter((e) => e.date >= (s.at ?? '') && explicitApproval(e) && (names(e) || lastDeliveredBefore(e.date) === m.id))
        .map((e) => ({ ref: `gmail:${e.id}`, at: e.date, what: `client email "${e.subject}"` })),
    ]);
    if (acceptance) out.set(m.id, { state: 'accepted', ...acceptance });
  }

  // Payment and disputes come from PayPal.
  for (const m of c.milestones) {
    const row = rows.find((r) => r.id === m.id);
    if (row?.status === 'paid') out.set(m.id, { state: 'paid', ref: row.invoice_id, at: null, what: 'invoice paid' });
    if (row?.invoice_id && disputes.some((d) => d.includes(row.invoice_id!))) out.set(m.id, { state: 'disputed', ref: row.invoice_id, at: null, what: 'dispute opened on the invoice' });
  }
  return out;
}

/** Recomputes a project's milestone states and records each change on its timeline. Returns how many changed. */
export function applyStates(projectId: string, now = new Date()) {
  const db = getDb();
  const row = db.prepare('SELECT data, client_emails, client_github FROM contracts WHERE id = ?').get(projectId) as
    { data: string; client_emails: string | null; client_github: string | null } | undefined;
  if (!row) return 0;
  const c = JSON.parse(row.data) as Contract;
  const rows = db.prepare('SELECT id, status, invoice_id, state FROM milestones WHERE contract_id = ?').all(projectId) as
    { id: string; status: string; invoice_id: string | null; state: string }[];
  // A dispute names a milestone by its invoice: the one autoLink matched by payment, or an invoice id in the dispute.
  const disputes = (db.prepare("SELECT data || ' ' || IFNULL(invoice_id, '') AS text FROM disputes WHERE contract_id = ?").all(projectId) as { text: string }[]).map((d) => d.text);
  const clientEmails = row.client_emails ? (JSON.parse(row.client_emails) as string[]) : [c.client.email];
  let changed = 0;
  for (const [id, s] of deriveStates(c, latestSnapshots(projectId), rows, clientEmails, disputes,
    row.client_github ? JSON.parse(row.client_github) as string[] : [])) {
    if ((rows.find((r) => r.id === id)?.state ?? 'open') === s.state) continue;
    db.prepare(`INSERT INTO milestones (contract_id, id, state, state_ref, state_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(contract_id, id) DO UPDATE SET state = excluded.state, state_ref = excluded.state_ref, state_at = excluded.state_at`)
      .run(projectId, id, s.state, s.ref, s.at ?? now.toISOString());
    const name = c.milestones.find((m) => m.id === id)!.name;
    db.prepare('INSERT INTO timeline (contract_id, kind, summary, ref) VALUES (?, ?, ?, ?)')
      .run(projectId, 'tracking', `"${name}" is now ${s.state.replace('_', ' ')}: ${s.what}`, s.ref);
    changed++;
  }
  return changed;
}
