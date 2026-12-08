'use client';
// The tour's live-tracking step: the project page of a recorded run, where "Sync now" replays its
// snapshot stream one snapshot every 1.5 s (fixtures/demo/). The fixtures load
// when the step opens, so they stay out of the tour's first load. Nothing calls a backend.
import { useEffect, useState } from 'react';
import ContractView from '@/app/contracts/[id]/ContractView';
import type { DemoFrame, DemoStream } from '@/lib/tracking/replay';

const EVERY_MS = 1500;

export function Replay() {
  const [run, setRun] = useState<{ stream: DemoStream; frames: DemoFrame[] } | null>(null);
  const [i, setI] = useState(0);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const running = !!run && !!syncedAt && i < run.frames.length - 1;

  useEffect(() => {
    Promise.all([import('../../../fixtures/demo/stream.json'), import('../../../fixtures/demo/frames.json')])
      .then(([s, f]) => setRun({ stream: s.default as unknown as DemoStream, frames: f.default as unknown as DemoFrame[] }));
  }, []);
  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => setI((n) => n + 1), EVERY_MS);
    return () => clearTimeout(t);
  }, [running, i]);

  if (!run) return <p role="status" className="text-sm text-muted-foreground">Loading the recorded run…</p>;
  const { stream: s, frames } = run;
  const f = frames[i];
  return (
    <div className="space-y-3">
      <p role="status" aria-live="polite" data-testid="replay-status" className="text-sm text-muted-foreground min-h-5">
        {!syncedAt ? 'Press Sync now to replay a recorded run.'
          : running ? `Replaying ${i}/${frames.length - 1}${f.arrived ? ` · ${f.arrived}` : ''}`
          : `Replayed all ${frames.length - 1} snapshots.`}
      </p>
      <ContractView readOnly syncing={running} onSync={() => { setI(0); setSyncedAt(new Date().toISOString()); }}
        data={{ id: s.project.id, status: 'active', calendar: s.project.calendar, clientEmails: s.project.clientEmails,
          gmailScope: s.project.gmailScope as 'client', labels: { ok: true }, repoUnavailable: null, mirrors: [],
          synced: syncedAt ? { github: syncedAt, mail: syncedAt } : {}, proof: f.proof, contract: s.contract, milestones: f.milestones, timeline: f.timeline }} />
    </div>
  );
}
