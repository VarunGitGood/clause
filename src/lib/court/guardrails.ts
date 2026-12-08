// Rules enforced in code, never trusted to prompts.
import { missingProof } from './proof';
import type { Argument, CaseFile, DisputeFacts, Verdict } from './schemas';

export function disputeFacts(d: any): DisputeFacts {
  const tx = d.disputed_transactions?.[0] ?? {};
  return {
    id: d.dispute_id,
    reason: d.reason,
    status: d.status,
    stage: d.dispute_life_cycle_stage,
    amount: Number(d.dispute_amount?.value ?? tx.gross_amount?.value ?? 0),
    currency: d.dispute_amount?.currency_code ?? tx.gross_amount?.currency_code ?? 'USD',
    sellerResponseDue: d.seller_response_due_date,
    allowedActions: (d.links ?? []).map((l: { rel: string }) => l.rel).filter((r: string) => r !== 'self'),
    buyerEmail: tx.buyer?.email,
    buyerName: tx.buyer?.name,
    sellerTransactionId: tx.seller_transaction_id,
    requestedEvidence: (d.evidences ?? []).filter((e: any) => e.source === 'REQUESTED_FROM_SELLER').map((e: any) => e.evidence_type),
    merchantContacted: d.extensions?.merchant_contacted,
    sellerProtection: tx.seller_protection_eligible ? tx.seller_protection_type : 'NOT_ELIGIBLE',
  };
}

/** The court only convenes when PayPal is waiting on the seller. */
export function canConvene(f: DisputeFacts) {
  return f.status === 'WAITING_FOR_SELLER_RESPONSE';
}

export function checkCitations(ids: string[], caseFile: CaseFile): string[] {
  const known = new Set(caseFile.evidence.map((e) => e.id));
  return ids.filter((id) => !known.has(id)).map((id) => `cites unknown evidence ${id}`);
}

export function validateArgument(a: Argument, caseFile: CaseFile): string[] {
  return checkCitations(a.points.flatMap((p) => p.evidenceIds), caseFile);
}

const ACTION_FOR: Record<Verdict['decision'], string> = {
  FIGHT: 'provide_evidence',
  SETTLE: 'make_offer',
  ACCEPT: 'accept_claim',
};

/**
 * Returns a list of problems; empty means the verdict is executable.
 * skipProof: a human overrode the Proof Map with a written reason (audit-logged by the executor).
 */
export function validateVerdict(v: Verdict, caseFile: CaseFile, facts: DisputeFacts, opts: { skipProof?: boolean } = {}): string[] {
  const problems = checkCitations(
    [...v.citedEvidenceIds, ...(v.evidencePacket?.evidenceIds ?? [])], caseFile);
  const action = ACTION_FOR[v.decision];
  if (!facts.allowedActions.includes(action)) {
    problems.push(`${v.decision} needs PayPal action ${action}, allowed now: ${facts.allowedActions.join(', ') || 'none'}`);
  }
  if (v.decision === 'SETTLE') {
    if (v.settleAmount === undefined) problems.push('SETTLE needs settleAmount');
    else if (v.settleAmount >= facts.amount) problems.push(`settleAmount ${v.settleAmount} must be below disputed ${facts.amount}`);
  }
  if (v.decision === 'FIGHT' && !v.evidencePacket) problems.push('FIGHT needs an evidencePacket');
  if (v.decision === 'FIGHT' && !opts.skipProof) {
    problems.push(...missingProof(caseFile, facts.reason).map((m) => `FIGHT not supportable: ${m}`));
  }
  return problems;
}

export function hoursLeft(f: DisputeFacts, now = Date.now()) {
  return f.sellerResponseDue ? (Date.parse(f.sellerResponseDue) - now) / 3_600_000 : undefined;
}
