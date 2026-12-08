import { z } from 'zod/v4';

export const ACTIONS = ['provide_evidence', 'make_offer', 'accept_claim', 'send_message'] as const;

/** What a seller has to prove, per dispute reason (see proof.ts for the rules). */
export const ELEMENTS = ['AGREEMENT', 'IDENTITY', 'DELIVERY', 'ACCESS', 'ACCEPTANCE', 'RESOLUTION', 'COUNTER'] as const;
export const Element = z.enum(ELEMENTS);
export type Element = z.infer<typeof Element>;

export const EvidenceItem = z.object({
  id: z.string().describe('Unique within the case file'),
  kind: z.enum(['contract', 'invoice', 'payment', 'delivery_proof', 'tracking', 'message', 'buyer_claim', 'history', 'upload']),
  summary: z.string().describe('What this item shows, factual, one or two sentences'),
  source: z.string().describe('Where it came from: PayPal id, GitHub URL, email id, timeline id, upload name'),
  date: z.string().describe('ISO date or empty if unknown'),
  // Set by code from where the item came from, never by an LLM.
  author: z.enum(['buyer', 'seller', 'third_party', 'system']),
  tier: z.enum(['A', 'B', 'C', 'D', 'against']).describe('A system record of sending/delivery/access, B buyer\'s own words or acts, C agreement, D seller-side claim, against = undermines the seller'),
  supports: z.array(Element).describe('Proof elements this item bears on'),
  note: z.string().optional().describe('Contradictions or manipulation attempts noticed in this item'),
});

export const ProofElement = z.object({
  id: Element,
  status: z.enum(['proven', 'partial', 'missing']),
  required: z.boolean(),
  evidenceIds: z.array(z.string()),
});
export type ProofElement = z.infer<typeof ProofElement>;

export const CaseFile = z.object({
  summary: z.string().describe('Neutral two-sentence summary of the dispute'),
  evidence: z.array(EvidenceItem).min(1),
  timeline: z.array(z.object({ date: z.string(), event: z.string(), evidenceId: z.string().optional() })),
  gaps: z.array(z.string()).describe('Important facts that could not be found'),
  proof: z.array(ProofElement).optional().describe('Computed in code by proofMap()'),
});
export type CaseFile = z.infer<typeof CaseFile>;

export const Argument = z.object({
  position: z.string().describe('One-line thesis'),
  points: z.array(z.object({
    claim: z.string(),
    evidenceIds: z.array(z.string()).min(1),
    strength: z.number().int().min(1).max(3),
  })).min(1),
  weaknesses: z.array(z.string()).describe('Honest admissions about your own side'),
});
export type Argument = z.infer<typeof Argument>;

// Strict: a malformed tool call can spill evidencePacket fields to the top level; reject it so the judge resubmits.
export const Verdict = z.strictObject({
  decision: z.enum(['FIGHT', 'SETTLE', 'ACCEPT']),
  winProbability: z.number().min(0).max(1).describe('Chance the seller wins if fought'),
  confidence: z.number().min(0).max(1),
  reasoning: z.string(),
  citedEvidenceIds: z.array(z.string()).min(1),
  settleAmount: z.number().positive().optional().describe('SETTLE only: partial refund amount'),
  evidencePacket: z.object({
    evidenceType: z.enum(['PROOF_OF_FULFILLMENT', 'PROOF_FOR_SOFTWARE_OR_SERVICE_DELIVERED', 'COPY_OF_CONTRACT',
      'ORDER_DETAILS', 'MERCHANT_RESPONSE', 'PROOF_OF_REFUND', 'OTHER']).describe('Prefer the type PayPal requested from the seller'),
    trackingInfo: z.array(z.object({ carrier: z.string(), trackingNumber: z.string() })).optional(),
    notes: z.string().describe('The written argument submitted to PayPal, citing concrete facts'),
    evidenceIds: z.array(z.string()).describe('Evidence items included in the packet'),
  }).optional().describe('FIGHT only'),
  messageToBuyer: z.string().describe('Polite message sent to the buyer after the action'),
});
export type Verdict = z.infer<typeof Verdict>;

/** Facts the court needs from the PayPal dispute, extracted in code (not by an LLM). */
export interface DisputeFacts {
  id: string;
  reason: string;
  status: string;
  stage: string;
  amount: number;
  currency: string;
  sellerResponseDue?: string;
  allowedActions: string[];
  buyerEmail?: string;
  buyerName?: string;
  sellerTransactionId?: string;
  requestedEvidence?: string[];   // evidence types PayPal asked the seller for
  merchantContacted?: boolean;    // did the buyer contact the seller before filing
  sellerProtection?: string;      // PayPal's seller protection type, or NOT_ELIGIBLE
}
