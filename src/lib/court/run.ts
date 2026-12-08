// Orchestrates one court session and persists every step for the UI.
import { getDb, audit } from '../db';
import type { Contract } from '../contract/schema';
import { metered, totalUsage, type CallUsage } from '../llm';
import { openMcp } from '../mcp';
import { disputes } from '../paypal';
import { getGmailScope, projectSettings } from '../queries';
import { currentRepo } from '../github-repo';
import { gather } from './agents';
import { deliberate } from './deliberate';
import { canConvene, disputeFacts } from './guardrails';
import type { CaseFile } from './schemas';

export type Stage = 'gathering' | 'defense' | 'claimant' | 'judge' | 'done' | 'error';

function logger(runId: number) {
  const db = getDb();
  return (stage: Stage, message: string) => {
    const row = db.prepare('SELECT log FROM court_runs WHERE id = ?').get(runId) as { log: string };
    const log = JSON.parse(row.log);
    log.push({ at: new Date().toISOString(), stage, message });
    db.prepare('UPDATE court_runs SET log = ? WHERE id = ?').run(JSON.stringify(log), runId);
  };
}

export async function startCourt(disputeId: string, actor = 'human'): Promise<number> {
  const db = getDb();
  const raw = await disputes.get(disputeId);
  const facts = disputeFacts(raw);
  if (!canConvene(facts)) throw new Error(`Dispute is ${facts.status}; court convenes only when WAITING_FOR_SELLER_RESPONSE`);
  db.prepare('INSERT INTO disputes (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = datetime(\'now\')')
    .run(disputeId, JSON.stringify(raw));
  const runId = Number(db.prepare("INSERT INTO court_runs (dispute_id, status) VALUES (?, 'running')").run(disputeId).lastInsertRowid);
  audit(actor, 'court.start', { disputeId, runId });
  void session(runId, raw); // runs in the background; UI polls court_runs
  return runId;
}

async function session(runId: number, raw: any) {
  const db = getDb();
  const log = logger(runId);
  const facts = disputeFacts(raw);
  const save = (col: string, v: unknown) => db.prepare(`UPDATE court_runs SET ${col} = ? WHERE id = ?`).run(JSON.stringify(v), runId);
  const mcp = await openMcp();
  const calls: CallUsage[] = []; // every model call in this run (clerk, advocates, judge)
  const started = Date.now();
  try {
    const link = db.prepare('SELECT contract_id FROM disputes WHERE id = ?').get(facts.id) as { contract_id: string | null } | undefined;
    const contractId = link?.contract_id ?? null;
    const contract = contractId ? (db.prepare('SELECT data, calendar, client_emails, gmail_scope FROM contracts WHERE id = ?').get(contractId) as
      { data: string; calendar: number; client_emails: string | null; gmail_scope: string | null } | undefined) : undefined;
    const timeline = contractId ? db.prepare('SELECT at, kind, summary, ref FROM timeline WHERE contract_id = ? ORDER BY at').all(contractId) as any[] : [];
    const uploads = db.prepare('SELECT id, name, mime, text FROM uploads WHERE dispute_id = ? OR (contract_id IS NOT NULL AND contract_id = ?)').all(facts.id, contractId) as any[];

    const c = contract ? JSON.parse(contract.data) as Contract : undefined;
    if (c?.repo && contractId) c.repo = await currentRepo(contractId) ?? c.repo; // follows renames and transfers by node ID
    const project = contract && c ? projectSettings(contract, c) : undefined;

    log('gathering', `Connected to ${mcp.servers.join(', ')} (${mcp.tools.length} read-only tools)`);
    const gmailScope = project?.gmailScope ?? getGmailScope();
    db.prepare('UPDATE court_runs SET gmail_scope = ?, notices = ? WHERE id = ?').run(gmailScope, JSON.stringify(mcp.notices ?? []), runId);
    for (const n of mcp.notices ?? []) log('gathering', n);
    const caseFile: CaseFile = await metered(calls, () => gather({
      facts, rawDispute: raw, contract: c, timeline, uploads, gmailScope, calendar: project?.calendar ?? true, clientEmails: project?.clientEmails,
      projectId: contractId ?? undefined,
    }, mcp, (e) => log('gathering', e.type === 'tool' ? `→ ${e.detail}` : e.detail.slice(0, 300))));
    save('case_file', caseFile);
    log('gathering', `Case file ready: ${caseFile.evidence.length} evidence items, ${caseFile.gaps.length} gaps`);

    log('defense', 'Defense and claimant are preparing arguments (independently)');
    const { verdict } = await metered(calls, () => deliberate(caseFile, facts, {
      onArgument: (side, a) => { save(side, a); log(side, a.position); },
      onJudging: () => log('judge', 'The judge is deliberating'),
    }));
    save('verdict', verdict);
    log('judge', `${verdict.decision} (win probability ${Math.round(verdict.winProbability * 100)}%)`);
    const u = totalUsage(calls);
    log('done', `Court run: ${u.calls} model calls, ${u.inputTokens} tokens in / ${u.outputTokens} out, ${u.cost === null ? 'cost n/a' : `$${u.cost.toFixed(4)}`}, ${((Date.now() - started) / 1000).toFixed(0)}s`);
    db.prepare("UPDATE court_runs SET status = 'awaiting_approval' WHERE id = ?").run(runId);
    log('done', 'Awaiting your approval');
    audit('agent', 'court.verdict', { runId, decision: verdict.decision });
  } catch (e) {
    db.prepare("UPDATE court_runs SET status = 'failed', error = ? WHERE id = ?").run((e as Error).message, runId);
    log('error', (e as Error).message);
  } finally {
    save('usage', { ...totalUsage(calls), wallMs: Date.now() - started, calls });
    await mcp.close();
  }
}
