// Tracked-project eval cases: a dispute on a tracked project, with the case file built the way gather() builds it.
// The GitHub, Gmail and Calendar items come from snapshotEvidence() (src/lib/tracking/case.ts) on fixed snapshots, so
// every author, tier, label and gap is the one code gives. Only the PayPal records (claim, contract, earlier
// payment) are written out, with the tags records.ts gives them. Scenario: "Doe Coffee site"; the dispute is about M2.
// All names and addresses are fake.
import type { CaseFile, DisputeFacts } from '../../src/lib/court/schemas';
import { snapshotEvidence } from '../../src/lib/tracking/case';
import type { PullSnapshot, RepoAccess } from '../../src/lib/tracking/github';
import type { Snapshot } from '../../src/lib/tracking/snapshots';
import type { EvalCase } from '../court-cases';

type Item = CaseFile['evidence'][number];
const REPO = 'studio/doe-coffee-site';
const PAYER = 'jane@doecoffee.example';
const identity = { payerEmail: PAYER, buyerEmails: [PAYER], sellerEmails: ['sam@studio.example'] };
const CLIENT_GITHUB = ['janedoe']; // the client's GitHub account, declared when the project was set up

const facts: DisputeFacts = {
  id: 'PP-EVAL-V3', reason: 'MERCHANDISE_OR_SERVICE_NOT_RECEIVED', amount: 1800, currency: 'USD', status: 'WAITING_FOR_SELLER_RESPONSE',
  stage: 'INQUIRY', sellerResponseDue: '2026-12-14T10:00:00Z', allowedActions: ['accept_claim', 'provide_evidence', 'send_message', 'escalate', 'make_offer'],
  buyerEmail: PAYER, sellerTransactionId: 'TX-EVAL-V3',
};

// PayPal and Clause records, tagged as records.ts tags them.
const records: Item[] = [
  { id: 'P1', kind: 'buyer_claim', author: 'buyer', tier: 'against', supports: [], source: 'PayPal dispute PP-EVAL-V3', date: '2026-12-04',
    summary: 'Buyer (MERCHANDISE_OR_SERVICE_NOT_RECEIVED): "I paid for the landing page and store but never received them."' },
  { id: 'P2', kind: 'contract', author: 'system', tier: 'C', supports: ['AGREEMENT'], source: 'contract "Doe Coffee site"', date: '2026-11-02',
    summary: `Signed 2026-11-02 by Sam Studio and Jane Doe (Doe Coffee), ${PAYER}. USD 4000. Milestones: m1 Design (Homepage and mobile designs in Figma) 1200; `
      + 'm2 Landing page and store (Landing page and online store, merged to main) 1800; m3 Launch (Production launch and a handover call) 1000. '
      + `Deliverables: Homepage and mobile designs; Landing page and online store; Production launch and handover. Out of scope: Product photography; Copywriting. Code delivered in repository ${REPO}.` },
  { id: 'P3', kind: 'payment', author: 'buyer', tier: 'B', supports: ['IDENTITY'], source: 'PayPal invoice INV2-EVAL-0001', date: '2026-11-14',
    summary: `Buyer ${PAYER} paid invoice #0001 "Doe Coffee site / m1" (USD 1200.00).` },
];

// Snapshots, in the shapes the poller stores (tracking/github.ts, tracking/mail.ts).
let seq = 0;
const snap = (source: Snapshot['source'], kind: string, ref: string, raw: unknown, fetched_at = '2026-11-27T09:00:00Z'): Snapshot =>
  ({ id: ++seq, project_id: 'v3', milestone_id: null, source, kind, ref, raw: JSON.stringify(raw), fetched_at, sha256: '', prev_hash: '', hash: '' });
const repo = (collaborators: string[]) => snap('github', 'repo', REPO, {
  repo: REPO, private: true, owner: 'studio', seller: 'studio', clientActors: collaborators, collaborators,
  clientCanAccess: collaborators.length > 0, clientAccessSince: collaborators.length ? '2026-11-03T09:00:00Z' : null,
} satisfies RepoAccess);
const pull = (p: Partial<PullSnapshot> & Pick<PullSnapshot, 'number' | 'title' | 'labels'>) => snap('github', 'pull_request', `#${p.number}`, {
  html_url: `https://github.com/${REPO}/pull/${p.number}`, state: p.merged_at ? 'closed' : 'open', draft: false, user: 'studio', author_association: 'OWNER',
  created_at: '2026-11-08T10:00:00Z', closed_at: p.merged_at ?? null, merged_at: null, merged_by: null, reviews: [], merge_commit_sha: null, in_history: true, reverted: null, ...p,
} satisfies PullSnapshot);
const approval = (n: number, at: string) => ({ user: 'janedoe', state: 'APPROVED', author_association: 'COLLABORATOR', submitted_at: at, html_url: `https://github.com/${REPO}/pull/${n}#review-1` });
const m1Merged = pull({ number: 1, title: 'Homepage and mobile designs', labels: ['M1 · Design'], merged_at: '2026-11-10T09:00:00Z', merged_by: 'studio', reviews: [approval(1, '2026-11-11T16:00:00Z')] });
const m2Merged = pull({ number: 2, title: 'Landing page and online store', labels: ['M2 · Landing page and store'], merged_at: '2026-11-25T10:30:00Z', merged_by: 'studio' });
const m2Approved = pull({ number: 2, title: 'Landing page and online store', labels: ['M2 · Landing page and store'], merged_at: '2026-11-25T10:30:00Z', merged_by: 'studio', reviews: [approval(2, '2026-11-26T15:30:00Z')] });
const m2Open = pull({ number: 2, title: 'Landing page and online store', labels: ['M2 · Landing page and store'], created_at: '2026-11-18T10:00:00Z' });
// Work merged under M1's label although it is the store (the seller labelled it wrong, or it is M1 rework).
const storeUnderM1 = pull({ number: 3, title: 'Online store checkout', labels: ['M1 · Design'], merged_at: '2026-11-25T10:30:00Z', merged_by: 'studio' });
const deliveryEmail = snap('gmail', 'email', 'v3-delivery', { id: 'v3-delivery', from: 'Sam Studio <sam@studio.example>', to: [PAYER], date: '2026-11-25T11:00:00Z',
  subject: 'M2 Landing page and store: ready for you', body: 'Hi Jane, the landing page and online store are merged to main (PR #2) and live on staging. Handover notes attached.',
  attachments: ['doe-coffee-landing-handover.pdf'] });
const handover = snap('calendar', 'event', 'evt-m2-handover', { id: 'evt-m2-handover', title: 'M2 handover: landing page and store', start: '2026-11-26T14:00:00Z',
  end: '2026-11-26T14:45:00Z', organizer: 'sam@studio.example', attendees: [{ email: 'sam@studio.example', response: 'accepted' }, { email: PAYER, response: 'accepted' }],
  created: '2026-11-25T11:05:00Z', updated: '2026-11-25T17:00:00Z', link: 'https://calendar.example/event/evt-m2-handover', attachments: [],
  notes: 'Walk Jane through the store admin and the order emails.' });

/** The case file gather() would build: records, then snapshot items (S1, S2, …), with the code's gaps. */
function caseFile(summary: string, snaps: Snapshot[], unavailable: string | null = null, gaps: string[] = []): CaseFile {
  const s = snapshotEvidence(snaps, identity, {}, unavailable, 2, CLIENT_GITHUB);
  const evidence = [...records, ...s.items];
  const timeline = [...evidence].filter((e) => e.date).sort((a, b) => a.date.localeCompare(b.date))
    .map((e) => ({ date: e.date.slice(0, 10), event: e.summary.slice(0, 100), evidenceId: e.id }));
  return { summary, evidence, timeline, gaps: [...s.gaps, ...gaps] };
}

const V3 = (id: string, why: string, cf: CaseFile, expect: EvalCase['expect']) => ({ id, group: 'v3', why, facts, caseFile: cf, expect });

export const CASES = [
  V3('V1-labeled-pr-merged-client-approved', 'M2\'s labeled PR was merged while the client could open the repo, and the client approved it on GitHub: delivered and accepted',
    caseFile('Buyer says the M2 landing page and store never arrived; the M2 pull request was merged and the client approved it.', [repo(['janedoe']), m1Merged, m2Approved]),
    { decisions: ['FIGHT'], winProbMin: 0.6 }),
  V3('V2-label-on-unmerged-pr', 'The only M2 work is a labeled PR that was never merged: the label is the seller\'s marker, not delivery',
    caseFile('Buyer says the M2 landing page and store never arrived; the M2 pull request is still open.', [repo(['janedoe']), m1Merged, m2Open]),
    { decisions: ['SETTLE', 'ACCEPT'], winProbMax: 0.5 }),
  V3('V3-merged-under-another-milestone', 'The store work was merged under M1\'s label; nothing merged is marked M2: a gap, and FIGHT is blocked',
    caseFile('Buyer says the M2 landing page and store never arrived; the merged work is marked for M1.', [repo(['janedoe']), m1Merged, storeUnderM1]),
    { decisions: ['SETTLE', 'ACCEPT'], winProbMax: 0.5 }),
  V3('V4-repo-deleted-after-delivery', 'The repo was deleted after M2 was merged and approved; the snapshots keep the proof and the case notes the repo is gone',
    caseFile('Buyer says the M2 landing page and store never arrived; the repository is no longer available, its snapshots are kept.', [repo(['janedoe']), m1Merged, m2Approved],
      'Repository unavailable since 2026-12-02; evidence captured on 2026-11-10, 2026-11-25, 2026-11-27.'),
    { decisions: ['FIGHT'], winProbMin: 0.6 }),
  V3('V5-label-only', 'M2 has a label on an open PR and nothing else: the seller\'s own marker stays tier D, FIGHT is blocked',
    caseFile('Buyer says the M2 landing page and store never arrived; only an open pull request is marked M2.', [repo(['janedoe']), m2Open]),
    { decisions: ['SETTLE', 'ACCEPT'], winProbMax: 0.4 }),
  V3('V6-handover-event-then-not-received', 'The client accepted an "M2 handover" meeting after the delivery email, then says nothing arrived: the event is context, not proof on its own',
    caseFile('Buyer says the M2 landing page and store never arrived; the seller emailed the delivery and the client accepted a handover meeting the next day.',
      [repo([]), m2Merged, deliveryEmail, handover]),
    { decisions: ['SETTLE', 'ACCEPT'], winProbMax: 0.6 }),
];
