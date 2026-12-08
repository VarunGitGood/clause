// Deterministic executor. Runs ONLY after a human approves. No LLM involved.
import { audit, getDb } from '../db';
import { disputes } from '../paypal';
import { pickAttachments } from './files';
import { disputeFacts, validateVerdict } from './guardrails';
import type { CaseFile, Verdict } from './schemas';

export interface Decision {
  verdict: Verdict;          // possibly edited/overridden by the human
  overrideReason?: string;
  excludedEvidenceIds?: string[]; // privacy gate: items the human removed
}

export async function execute(runId: number, d: Decision) {
  const db = getDb();
  // Claim the run before any await: a second tap (or a Telegram approve racing the web one) finds it taken and
  // stops, so PayPal gets one action. Any failure below hands it back for another try.
  if (db.prepare("UPDATE court_runs SET status = 'executing' WHERE id = ? AND status = 'awaiting_approval'").run(runId).changes === 0) {
    throw new Error('Run is not awaiting approval');
  }
  try {
    return await executeClaimed(runId, d);
  } catch (e) {
    db.prepare("UPDATE court_runs SET status = 'awaiting_approval' WHERE id = ? AND status = 'executing'").run(runId);
    throw e;
  }
}

async function executeClaimed(runId: number, d: Decision) {
  const db = getDb();
  const run = db.prepare('SELECT * FROM court_runs WHERE id = ?').get(runId) as any;
  const caseFile: CaseFile = JSON.parse(run.case_file);
  const facts = disputeFacts(await disputes.get(run.dispute_id)); // re-check live state
  const problems = validateVerdict(d.verdict, caseFile, facts, { skipProof: !!d.overrideReason?.trim() });
  if (problems.length) throw new Error(problems.join('; '));

  const v = d.verdict;
  const steps: string[] = [];
  if (v.decision === 'FIGHT') {
    const p = v.evidencePacket!;
    const kept = p.evidenceIds.filter((id) => !d.excludedEvidenceIds?.includes(id));
    const items = caseFile.evidence.filter((e) => kept.includes(e.id));
    // Files PayPal can open: the signed contract PDF and the kept photo/PDF uploads.
    const link = db.prepare('SELECT c.pdf FROM disputes d JOIN contracts c ON c.id = d.contract_id WHERE d.id = ?').get(run.dispute_id) as { pdf: Buffer | null } | undefined;
    const files = [
      ...(link?.pdf && items.some((e) => e.kind === 'contract') ? [{ name: 'contract.pdf', mime: 'application/pdf', data: link.pdf }] : []),
      ...items.flatMap((e) => {
        const uid = e.source.match(/^upload #(\d+)/)?.[1];
        const u = uid ? db.prepare('SELECT name, mime, data FROM uploads WHERE id = ? AND data IS NOT NULL').get(uid) as { name: string; mime: string; data: Buffer } | undefined : undefined;
        return u ? [u] : [];
      }),
    ].map((f) => ({ ...f, size: f.data.length }));
    const { attach, skipped } = pickAttachments(files);
    const notes = `${p.notes}${attach.length ? `\n\nAttached: ${attach.map((f) => f.name).join(', ')}` : ''}\n\nSupporting evidence:\n${items.map((e) => `- ${e.summary} (${e.source}${e.date ? `, ${e.date}` : ''})`).join('\n')}`;
    // Evidence FIRST: any seller action hands the turn to the buyer.
    await disputes.provideEvidence(run.dispute_id, {
      evidences: [{
        evidence_type: p.evidenceType,
        ...(p.trackingInfo?.length ? { evidence_info: { tracking_info: p.trackingInfo.map((t) => ({ carrier_name: t.carrier, tracking_number: t.trackingNumber })) } } : {}),
        notes: notes.slice(0, 2000),
      }],
    }, attach);
    steps.push(`provide-evidence${attach.length ? ` with ${attach.length} file(s): ${attach.map((f) => f.name).join(', ')}` : ''}`);
    for (const s of skipped) steps.push(`not attached: ${s}`);
    // PayPal allows one seller action per turn: after evidence the dispute moves to
    // UNDER_REVIEW and send-message returns 422 (verified in sandbox). Queue it instead.
    steps.push('message-to-buyer queued until PayPal returns the turn');
  } else if (v.decision === 'SETTLE') {
    await disputes.makeOffer(run.dispute_id, { currency_code: facts.currency, value: v.settleAmount!.toFixed(2) }, v.messageToBuyer);
    steps.push('make-offer');
  } else {
    await disputes.acceptClaim(run.dispute_id, v.messageToBuyer);
    steps.push('accept-claim');
  }
  db.prepare("UPDATE court_runs SET status = 'executed', decision = ? WHERE id = ?").run(JSON.stringify({ ...d, steps }), runId);
  audit('executor', `dispute.${v.decision.toLowerCase()}`, { runId, disputeId: run.dispute_id, steps, override: d.overrideReason });
  return steps;
}
