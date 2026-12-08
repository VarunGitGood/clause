// The Proof Map: what the seller must prove for each dispute reason, and which
// evidence can prove it. Pure rules, enforced in code. Based on PayPal Seller
// Protection: intangible goods/services need "a system of record showing the date
// the item was sent and that it was electronically sent to the recipient ... or
// received or accessed by the recipient". Who wrote an item matters more than what it says.
import { ELEMENTS, type CaseFile, type Element, type ProofElement } from './schemas';

type Item = CaseFile['evidence'][number];

const byBuyer = (e: Item) => e.author === 'buyer' && e.tier === 'B';

export const PROVES: Record<Element, { rule: (e: Item) => boolean; needs: string }> = {
  AGREEMENT: { rule: (e) => e.tier === 'C' || byBuyer(e), needs: 'a signed contract or invoice (tier C) or the buyer agreeing in writing' },
  IDENTITY: { rule: (e) => e.author === 'buyer' && (e.tier === 'A' || e.tier === 'B'), needs: 'a record tying the PayPal payer to the order, e.g. earlier paid invoices or messages from the payer\'s email' },
  DELIVERY: { rule: (e) => e.tier === 'A', needs: 'a system record (tier A) of sending or delivering the work to the buyer' },
  // A seller's own system record (a release, a sent email) proves sending, not that the buyer got it.
  ACCESS: { rule: (e) => (e.tier === 'A' && e.author !== 'seller') || byBuyer(e), needs: 'a record that the buyer received, opened, downloaded or used the work' },
  ACCEPTANCE: { rule: byBuyer, needs: 'the buyer\'s own words or acts (tier B, written by the buyer) accepting the work' },
  RESOLUTION: { rule: (e) => e.tier === 'A' || e.tier === 'B', needs: 'a record of attempts to resolve, e.g. replies to the buyer or PayPal noting the buyer never contacted the seller' },
  COUNTER: { rule: () => true, needs: '' },
};

/** Each inner list is satisfied when ANY of its elements is proven. */
export const REQUIRED: Record<string, Element[][]> = {
  MERCHANDISE_OR_SERVICE_NOT_RECEIVED: [['AGREEMENT'], ['DELIVERY'], ['ACCESS', 'ACCEPTANCE']],
  MERCHANDISE_OR_SERVICE_NOT_AS_DESCRIBED: [['AGREEMENT'], ['ACCEPTANCE', 'RESOLUTION']],
  UNAUTHORISED: [['IDENTITY'], ['ACCESS']],
};

export function proofMap(caseFile: Pick<CaseFile, 'evidence'>, reason: string): ProofElement[] {
  const required = new Set((REQUIRED[reason] ?? []).flat());
  return ELEMENTS.map((id) => {
    const items = caseFile.evidence.filter((e) => e.supports.includes(id));
    const proven = items.some(PROVES[id].rule);
    return { id, status: proven ? 'proven' : items.length ? 'partial' : 'missing', required: required.has(id), evidenceIds: items.map((e) => e.id) };
  });
}

/** Required elements that are not proven, as human-readable problems. Empty = FIGHT is supportable. */
export function missingProof(caseFile: Pick<CaseFile, 'evidence'>, reason: string): string[] {
  const status = new Map(proofMap(caseFile, reason).map((p) => [p.id, p.status]));
  return (REQUIRED[reason] ?? [])
    .filter((group) => !group.some((el) => status.get(el) === 'proven'))
    .map((group) => `${group.join(' or ')} not proven (needs ${PROVES[group[0]].needs})`);
}
