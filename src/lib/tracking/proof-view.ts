// The project page's Proof Map: for each milestone, what Clause could prove today if the client said "not received".
// Same code as a dispute's case file: the contract record (records.ts), the project's snapshots with the milestone as
// the disputed one (case.ts), and the Proof Map rules (proof.ts).
import type { Contract } from '../contract/schema';
import type { GatherInput } from '../court/agents';
import { proofMap } from '../court/proof';
import { recordItems } from '../court/records';
import { milestoneNumber } from '../github-labels';
import { clientLogins } from '../projects';
import { forMilestone, snapshotEvidence } from './case';
import { repoUnavailable } from './github';
import { latestSnapshots, type Snapshot } from './snapshots';

const REASON = 'MERCHANDISE_OR_SERVICE_NOT_RECEIVED';

export const projectProof = (projectId: string, c: Contract, clientEmails: string[]) =>
  proofFor(latestSnapshots(projectId), repoUnavailable(projectId), c, clientEmails, clientLogins(projectId));

/** The same from given snapshots (the latest of each thing), with no database: the demo replay (tracking/replay.ts). */
export function proofFor(snaps: Snapshot[], unavailable: string | null, c: Contract, clientEmails: string[], clientGithub: string[]) {
  const identity = { buyerEmails: clientEmails, sellerEmails: [c.freelancer.email] };
  const records = recordItems({ rawDispute: {}, contract: c, timeline: [], uploads: [] } as unknown as GatherInput).map((e, i) => ({ ...e, id: `P${i + 1}` }));
  return Object.fromEntries(c.milestones.map((m) => {
    const n = milestoneNumber(c, m.id);
    const s = snapshotEvidence(snaps, identity, {}, unavailable, n, clientGithub);
    const evidence = forMilestone([...records, ...s.items], n, c.milestones.map((x) => x.name));
    return [m.id, { elements: proofMap({ evidence }, REASON), evidence, gaps: s.gaps, meta: s.meta }];
  }));
}
export type ProjectProof = ReturnType<typeof projectProof>[string];
