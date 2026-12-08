// Read models shared by pages and API routes.
import { config } from './config';
import { getDb, getSetting } from './db';
import type { GmailScope } from './sources/gmail';
import { disputes } from './paypal';
import { disputeFacts } from './court/guardrails';
import type { Contract } from './contract/schema';
import type { LabelState } from './github-labels';
import { repoUnavailable } from './tracking/github';
import { projectProof } from './tracking/proof-view';
import { autoLink } from './court/autolink';

export interface MilestoneRow {
  id: string; invoice_id: string | null; status: string; delivered_at: string | null; proof_url: string | null;
  state: string; state_ref: string | null; // live tracking (src/lib/tracking/state.ts)
}
export interface TimelineRow { id: number; at: string; kind: string; summary: string; ref: string | null }

export function listContracts() {
  const db = getDb();
  const rows = db.prepare('SELECT contract_id, id, status, state FROM milestones').all() as { contract_id: string; id: string; status: string; state: string }[];
  return (db.prepare('SELECT id, data, status, created_at FROM contracts ORDER BY created_at DESC').all() as any[])
    .map((r) => ({ id: r.id as string, status: r.status as string, created_at: r.created_at as string, contract: JSON.parse(r.data) as Contract,
      // Per milestone: invoice status and work state (tracking/state.ts); missing until the invoices are drafted.
      milestones: Object.fromEntries(rows.filter((m) => m.contract_id === r.id).map((m) => [m.id, { status: m.status, state: m.state }])) as Record<string, { status: string; state: string }> }));
}

export function getContract(id: string) {
  const db = getDb();
  const row = db.prepare('SELECT id, data, status, calendar, client_emails, gmail_scope, labels FROM contracts WHERE id = ?').get(id) as any;
  if (!row) return null;
  const contract = JSON.parse(row.data) as Contract;
  const settings = projectSettings(row, contract);
  return {
    id: row.id as string,
    status: row.status as string,
    ...settings,
    // When GitHub and Gmail/Calendar were last polled (tracking/index.ts), for the page's sync line.
    synced: Object.fromEntries((db.prepare("SELECT key, value FROM poll_state WHERE project_id = ? AND key IN ('github', 'mail')").all(id) as { key: string; value: string }[])
      .map((r) => [r.key, r.value])) as { github?: string; mail?: string },
    proof: projectProof(id, contract, settings.clientEmails), // per milestone: what Clause could prove today
    labels: row.labels ? JSON.parse(row.labels) as LabelState : null, // milestone labels in the repo (null: no repo)
    repoUnavailable: repoUnavailable(id), // "Repository unavailable since …", or null
    // GitHub's HEAD when each delivery was seen, to check a local `git clone --mirror` against.
    mirrors: (db.prepare("SELECT milestone_id, raw FROM evidence_snapshots WHERE project_id = ? AND kind = 'mirror' ORDER BY id").all(id) as { milestone_id: string; raw: string }[])
      .map((m) => ({ milestoneId: m.milestone_id, ...(JSON.parse(m.raw) as { branch: string; head_sha: string; command: string }) })),
    contract,
    milestones: db.prepare('SELECT id, invoice_id, status, delivered_at, proof_url, state, state_ref FROM milestones WHERE contract_id = ?').all(id) as MilestoneRow[],
    timeline: db.prepare('SELECT id, at, kind, summary, ref FROM timeline WHERE contract_id = ? ORDER BY at, id').all(id) as TimelineRow[],
  };
}

/** Live disputes from PayPal, enriched with our links and latest court run. */
export async function listDisputes() {
  const db = getDb();
  const { items = [] } = await disputes.list();
  return items.map((d: any) => {
    const link = db.prepare('SELECT contract_id FROM disputes WHERE id = ?').get(d.dispute_id) as { contract_id: string | null } | undefined;
    const run = db.prepare('SELECT id, status, verdict FROM court_runs WHERE dispute_id = ? ORDER BY id DESC LIMIT 1').get(d.dispute_id) as any;
    return {
      id: d.dispute_id as string,
      reason: d.reason as string,
      status: d.status as string,
      stage: d.dispute_life_cycle_stage as string,
      amount: Number(d.dispute_amount?.value ?? 0),
      currency: d.dispute_amount?.currency_code ?? 'USD',
      created: d.create_time as string,
      updated: d.update_time as string,
      due: (d.seller_response_due_date as string | undefined) ?? null,
      contractId: link?.contract_id ?? null,
      run: run ? { id: run.id as number, status: run.status as string, decision: run.verdict ? JSON.parse(run.verdict).decision : null } : null,
    };
  });
}

export async function getDisputeDetail(id: string) {
  const db = getDb();
  const raw = await disputes.get(id);
  db.prepare(`INSERT INTO disputes (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = datetime('now')`).run(id, JSON.stringify(raw));
  await autoLink(raw); // the case opens pre-filled: linked to its contract and disputed milestone when the payment matches
  const link = db.prepare('SELECT contract_id FROM disputes WHERE id = ?').get(id) as { contract_id: string | null };
  const run = db.prepare('SELECT * FROM court_runs WHERE dispute_id = ? ORDER BY id DESC LIMIT 1').get(id) as any;
  const uploads = db.prepare('SELECT id, name, created_at FROM uploads WHERE dispute_id = ? ORDER BY id').all(id);
  return {
    facts: disputeFacts(raw),
    buyerClaim: (raw.messages?.[0]?.content as string | undefined) ?? raw.evidences?.find((e: any) => e.source === 'SUBMITTED_BY_BUYER')?.notes ?? '',
    itemName: raw.disputed_transactions?.[0]?.items?.[0]?.item_name ?? '',
    contractId: link?.contract_id ?? null,
    uploads,
    run: run ? parseRun(run) : null,
    costs: config.dispute, // for the expected value shown next to the verdict
  };
}

/** The seller's Gmail scope setting: `client` (default) or `labeled`. */
export const getGmailScope = (): GmailScope => (getSetting('gmail_scope') === 'labeled' ? 'labeled' : 'client');

/** How a project is tracked, from its contracts row (older rows fall back to the contract and settings). */
export function projectSettings(row: { calendar: number; client_emails: string | null; gmail_scope: string | null }, contract: Contract) {
  return {
    calendar: row.calendar !== 0, // read Google Calendar for this project
    clientEmails: row.client_emails ? JSON.parse(row.client_emails) as string[] : [contract.client.email],
    gmailScope: (row.gmail_scope === 'labeled' || row.gmail_scope === 'client' ? row.gmail_scope : getGmailScope()) as GmailScope,
  };
}

export function parseRun(run: any) {
  const j = (s: string | null) => (s ? JSON.parse(s) : null);
  return {
    id: run.id as number,
    status: run.status as string,
    log: JSON.parse(run.log) as { at: string; stage: string; message: string }[],
    caseFile: j(run.case_file), defense: j(run.defense), claimant: j(run.claimant), verdict: j(run.verdict), decision: j(run.decision),
    usage: j(run.usage),
    gmailScope: run.gmail_scope as GmailScope | null,
    notices: (j(run.notices) ?? []) as string[],
    error: run.error as string | null,
  };
}
