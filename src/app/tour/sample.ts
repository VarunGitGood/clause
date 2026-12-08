// The guided tour's sample case. Fictional people and addresses (.example domains). The case file is written by
// hand; the arguments and the ruling in recorded.json are a real court run on it.
import type { Contract } from '@/lib/contract/schema';
import type { CaseFile, DisputeFacts } from '@/lib/court/schemas';
import type { MilestoneRow, TimelineRow } from '@/lib/queries';

export const contract: Contract = {
  title: 'Website Redesign',
  currency: 'USD',
  signedAt: '2026-09-18',
  freelancer: { name: 'Varun Singh', email: 'billing@pixelpine.example' },
  client: { name: 'John Doe', email: 'john@doecoffee.example', company: 'Doe Coffee Roasters' },
  totalPrice: 1800,
  milestones: [
    { id: 'm0', name: 'Deposit', deliverable: 'Project kickoff', amount: 450, trigger: 'on_sign', netDays: 7 },
    { id: 'm1', name: 'Design approval', deliverable: 'Figma designs for 6 pages approved by Client', amount: 450, trigger: 'on_delivery', dueDate: '2026-10-08', netDays: 7 },
    { id: 'm2', name: 'Beta site', deliverable: 'Working site on staging URL', amount: 450, trigger: 'on_delivery', dueDate: '2026-10-23', netDays: 7 },
    { id: 'm3', name: 'Launch', deliverable: 'Production deployment + handover call', amount: 450, trigger: 'on_delivery', dueDate: '2026-11-02', netDays: 7 },
  ],
  earlyPayDiscount: { pct: 2, withinDays: 3 },
  lateFee: { pctPerMonth: 1.5, graceDays: 14 },
  scope: {
    deliverables: ['Brand-aligned visual design for 6 pages (Figma)', 'Responsive Next.js website implementing the approved design', 'Online store integration for coffee subscriptions', 'Deployment to the Client\'s hosting and a 30-minute handover call'],
    outOfScope: ['copywriting', 'product photography', 'ongoing maintenance', 'mobile apps', 'SEO campaigns'],
  },
  changeOrderRate: 60,
} as Contract;

export const milestones: MilestoneRow[] = [
  { id: 'm0', invoice_id: 'INV2-7KQD-2VXN-8H4P-T3LM', status: 'paid', delivered_at: null, proof_url: null, state: 'paid', state_ref: null },
  { id: 'm1', invoice_id: 'INV2-9RJW-4CZE-1M7A-QX2B', status: 'sent', delivered_at: '2026-10-07', proof_url: null, state: 'delivered', state_ref: null },
  { id: 'm2', invoice_id: 'INV2-3FHT-6YLP-0D8S-NV5C', status: 'drafted', delivered_at: null, proof_url: null, state: 'in_progress', state_ref: null },
  { id: 'm3', invoice_id: 'INV2-5BGK-2WQR-7J1U-ZE9D', status: 'drafted', delivered_at: null, proof_url: null, state: 'open', state_ref: null },
];

export const timeline: TimelineRow[] = [
  { id: 1, at: '2026-09-18 10:02', kind: 'signed', summary: 'Contract signed by Varun Singh and John Doe', ref: null },
  { id: 2, at: '2026-09-18 10:03', kind: 'invoice_sent', summary: 'Sent invoice for "Deposit" (USD 450.00)', ref: 'INV2-7KQD-2VXN-8H4P-T3LM' },
  { id: 3, at: '2026-09-19 08:41', kind: 'paid', summary: 'Deposit paid on PayPal (USD 450.00)', ref: 'INV2-7KQD-2VXN-8H4P-T3LM' },
  { id: 4, at: '2026-10-07 16:20', kind: 'delivered', summary: 'Design approval delivered: Figma file shared', ref: null },
  { id: 5, at: '2026-10-07 16:21', kind: 'invoice_sent', summary: 'Sent invoice for "Design approval" (USD 450.00)', ref: 'INV2-9RJW-4CZE-1M7A-QX2B' },
];

export const buyerClaim = 'I paid the deposit but never received any of the work.';

export const facts: DisputeFacts = {
  id: 'PP-R-TOUR-20261020', reason: 'MERCHANDISE_OR_SERVICE_NOT_RECEIVED', status: 'WAITING_FOR_SELLER_RESPONSE', stage: 'INQUIRY',
  amount: 450, currency: 'USD', sellerResponseDue: '2026-10-30T10:00:00Z',
  allowedActions: ['accept_claim', 'provide_evidence', 'send_message', 'make_offer'],
  buyerEmail: 'john@doecoffee.example', buyerName: 'John Doe', sellerTransactionId: '7TX41880MN302245K',
  requestedEvidence: ['PROOF_OF_FULFILLMENT'], merchantContacted: false,
};

/** What the court gathers: each item's author and tier set by where it came from, as the live gatherer does. */
export const caseFile: Omit<CaseFile, 'proof'> = {
  summary: 'John Doe (Doe Coffee Roasters) opened a not-received dispute on the USD 450 deposit of a USD 1,800 website redesign, saying no work was ever delivered. Email and Drive records show a moodboard and homepage designs sent to the client\'s address, and two replies from that address approving the work.',
  evidence: [
    { id: 'P1', kind: 'buyer_claim', author: 'buyer', tier: 'against', supports: [], source: 'PayPal dispute PP-R-TOUR-20261020', date: '2026-10-20', summary: `Buyer (MERCHANDISE_OR_SERVICE_NOT_RECEIVED): "${buyerClaim}"` },
    { id: 'P2', kind: 'history', author: 'system', tier: 'A', supports: ['RESOLUTION'], source: 'PayPal dispute PP-R-TOUR-20261020', date: '2026-10-20', summary: 'PayPal records that the buyer did not contact the seller before opening the dispute.' },
    { id: 'P3', kind: 'contract', author: 'system', tier: 'C', supports: ['AGREEMENT'], source: 'contract "Website Redesign"', date: '2026-09-18', summary: 'Signed 2026-09-18 by Varun Singh and John Doe (Doe Coffee Roasters), john@doecoffee.example. USD 1800. Milestones: m0 Deposit (Project kickoff) 450; m1 Design approval (Figma designs for 6 pages approved by Client) 450; m2 Beta site 450; m3 Launch 450.' },
    { id: 'P4', kind: 'payment', author: 'buyer', tier: 'B', supports: ['IDENTITY'], source: 'PayPal invoice INV2-7KQD-2VXN-8H4P-T3LM', date: '2026-09-19', summary: 'Buyer john@doecoffee.example paid invoice #0001 "Deposit" (USD 450.00).' },
    { id: 'M1', kind: 'delivery_proof', author: 'seller', tier: 'A', supports: ['DELIVERY'], source: 'gmail 18f2a01c', date: '2026-09-22', summary: 'Email 2026-09-22 from billing@pixelpine.example to john@doecoffee.example, subject "Kickoff notes + moodboard", delivering attachment(s) "doe-coffee-moodboard.pdf".' },
    { id: 'M2', kind: 'message', author: 'buyer', tier: 'B', supports: ['IDENTITY', 'ACCESS', 'ACCEPTANCE'], source: 'gmail 18f2b77e', date: '2026-09-23', summary: 'Email 2026-09-23 from john@doecoffee.example, subject "Re: Kickoff notes + moodboard": "Thanks for the kickoff call, the moodboard is spot on. Go ahead with the designs."' },
    { id: 'F1', kind: 'delivery_proof', author: 'system', tier: 'A', supports: ['DELIVERY'], source: 'Google Drive file 1hQ…doe-homepage-v2', date: '2026-10-06', summary: 'Google Drive file "Doe Coffee - Homepage v2.fig" is shared with john@doecoffee.example (Drive sharing record).' },
    { id: 'M3', kind: 'message', author: 'buyer', tier: 'B', supports: ['ACCESS', 'ACCEPTANCE'], source: 'gmail 18f3c0d2', date: '2026-10-07', summary: 'Email 2026-10-07 from john@doecoffee.example, subject "Re: Homepage v2": "Homepage v2 looks great, approved. Can\'t wait to see it live."' },
    { id: 'D1', kind: 'history', author: 'seller', tier: 'D', supports: ['DELIVERY'], source: 'seller timeline', date: '2026-09-20', summary: 'Seller timeline (note): Kickoff call held with the client, 45 minutes.' },
  ],
  timeline: [
    { date: '2026-09-18', event: 'Contract signed; deposit invoiced', evidenceId: 'P3' },
    { date: '2026-09-19', event: 'Buyer pays the USD 450 deposit', evidenceId: 'P4' },
    { date: '2026-09-22', event: 'Seller emails kickoff notes and moodboard to the buyer', evidenceId: 'M1' },
    { date: '2026-09-23', event: 'Buyer replies: moodboard spot on, go ahead', evidenceId: 'M2' },
    { date: '2026-10-06', event: 'Homepage v2 design shared with the buyer on Drive', evidenceId: 'F1' },
    { date: '2026-10-07', event: 'Buyer approves Homepage v2', evidenceId: 'M3' },
    { date: '2026-10-20', event: 'Buyer opens a not-received dispute on the deposit', evidenceId: 'P1' },
  ],
  gaps: ['No record that the buyer joined the kickoff call other than the seller\'s own note (D1).'],
};

/** The court's progress log for the replay, in the order the live court writes it. */
export const log = [
  { stage: 'gathering', message: 'Connected to paypal, github, zapier (24 read-only tools)' },
  { stage: 'gathering', message: '→ paypal__search_invoicing {"resource_type":"invoice","invoice_filters":{"recipient_email":"[BUYER_EMAIL]","status":["PAID"]}}' },
  { stage: 'gathering', message: '→ zapier__gmail_find_email {"query":"(from:[BUYER_EMAIL] OR to:[BUYER_EMAIL]) after:2026/09/18"}' },
  { stage: 'gathering', message: '→ zapier__google_drive_get_file_permissions {"file_id":"1hQ…doe-homepage-v2"}' },
  { stage: 'gathering', message: 'Collected 9 evidence items in code; clerk is labelling them' },
  { stage: 'gathering', message: 'Case file ready: 9 evidence items, 1 gaps' },
  { stage: 'defense', message: 'Defense and claimant are preparing arguments (independently)' },
];
