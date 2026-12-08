// The hosted tour's "Sync now" (DEMO_ONLY): a recorded, scrubbed snapshot stream (fixtures/demo/stream.json)
// replayed one snapshot at a time. Each frame is what the project page would show
// after that snapshot: milestone states (state.ts), the timeline lines applyStates() writes, and the Proof Map
// (proof-view.ts). Computed at export time into fixtures/demo/frames.json, so the tour needs no database.
import type { Contract } from '../contract/schema';
import type { MilestoneRow, TimelineRow } from '../queries';
import { proofFor } from './proof-view';
import type { Snapshot } from './snapshots';
import { deriveStates } from './state';

export interface DemoStream {
  project: { id: string; clientEmails: string[]; gmailScope: string; calendar: boolean; clientGithub?: string[] };
  contract: Contract;
  milestones: MilestoneRow[]; // invoice ids and statuses as recorded; states come from the frames
  timeline: TimelineRow[]; // the entries that are not tracking lines (contract, invoices, payments)
  snapshots: Snapshot[];
}

/** One line for the snapshot that just arrived, e.g. 'Gmail: "Re: M2 …"'. */
function arrival(s: Snapshot) {
  const r = JSON.parse(s.raw);
  switch (s.kind) {
    case 'email': return `Gmail: "${r.subject}"`;
    case 'event': return `Calendar: "${r.title}"`;
    case 'pull_request': return `GitHub: pull request #${r.number} "${r.title}", ${r.merged_at ? 'merged' : r.state}${r.reviews?.some((v: { state: string }) => v.state === 'APPROVED') ? ', approved' : ''}`;
    case 'release': return `GitHub: release ${r.tag_name}${r.name ? ` "${r.name}"` : ''}`;
    case 'repo': return `GitHub: who can open ${r.repo}`;
    case 'mirror': return `GitHub: the head of ${r.branch} at this delivery`;
    default: return `${s.source}: ${s.kind} ${s.ref}`;
  }
}

export function replayFrames(s: DemoStream) {
  const latest = new Map<string, Snapshot>();
  const state = new Map(s.milestones.map((m) => [m.id, 'open']));
  const timeline = [...s.timeline];
  const frame = (snapshot: Snapshot | null) => {
    if (snapshot) latest.set(`${snapshot.source}|${snapshot.kind}|${snapshot.ref}`, snapshot);
    const snaps = [...latest.values()].sort((a, b) => a.id - b.id);
    const derived = deriveStates(s.contract, snaps, s.milestones, s.project.clientEmails, [], s.project.clientGithub ?? []);
    for (const [id, st] of derived) {
      if (state.get(id) === st.state) continue;
      state.set(id, st.state);
      const name = s.contract.milestones.find((m) => m.id === id)!.name;
      timeline.push({ id: timeline.length + 1, at: st.at ?? snapshot?.fetched_at ?? '', kind: 'tracking', summary: `"${name}" is now ${st.state.replace('_', ' ')}: ${st.what}`, ref: st.ref });
    }
    return {
      arrived: snapshot ? arrival(snapshot) : null,
      milestones: s.milestones.map((m) => ({ ...m, state: state.get(m.id)!, state_ref: derived.get(m.id)?.ref ?? null })),
      timeline: [...timeline],
      proof: proofFor(snaps, null, s.contract, s.project.clientEmails, s.project.clientGithub ?? []),
    };
  };
  return [frame(null), ...s.snapshots.map(frame)];
}
export type DemoFrame = ReturnType<typeof replayFrames>[number];
