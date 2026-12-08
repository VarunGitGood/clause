// Evidence snapshots: what the poller saw, kept so a dispute months later still has it. Append-only (DB triggers
// refuse UPDATE and DELETE) and hash-chained: each row's hash covers the previous row's hash, so a changed or
// removed row breaks verifySnapshots().
import { createHash } from 'node:crypto';
import { getDb } from '../db';

export type SnapshotSource = 'github' | 'gmail' | 'calendar';
export interface Snapshot {
  id: number; project_id: string; milestone_id: string | null; source: SnapshotSource; kind: string; ref: string;
  raw: string; fetched_at: string; sha256: string; prev_hash: string; hash: string;
}

export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const rowHash = (r: Omit<Snapshot, 'id' | 'hash'>) =>
  sha(JSON.stringify([r.prev_hash, r.project_id, r.milestone_id, r.source, r.kind, r.ref, r.fetched_at, r.sha256]));

/** Appends a snapshot unless the latest one for the same project, source, kind and ref has the same content. */
export function appendSnapshot(s: { projectId: string; milestoneId?: string | null; source: SnapshotSource; kind: string; ref: string; raw: unknown }, now = new Date()) {
  const db = getDb();
  const raw = JSON.stringify(s.raw);
  const digest = sha(raw);
  const last = db.prepare('SELECT sha256, milestone_id FROM evidence_snapshots WHERE project_id = ? AND source = ? AND kind = ? AND ref = ? ORDER BY id DESC LIMIT 1')
    .get(s.projectId, s.source, s.kind, s.ref) as { sha256: string; milestone_id: string | null } | undefined;
  if (last?.sha256 === digest && last.milestone_id === (s.milestoneId ?? null)) return false;
  return db.transaction(() => {
    const prev = db.prepare('SELECT hash FROM evidence_snapshots ORDER BY id DESC LIMIT 1').get() as { hash: string } | undefined;
    const row = { project_id: s.projectId, milestone_id: s.milestoneId ?? null, source: s.source, kind: s.kind, ref: s.ref, raw,
      fetched_at: now.toISOString(), sha256: digest, prev_hash: prev?.hash ?? '' };
    db.prepare(`INSERT INTO evidence_snapshots (project_id, milestone_id, source, kind, ref, raw, fetched_at, sha256, prev_hash, hash)
      VALUES (@project_id, @milestone_id, @source, @kind, @ref, @raw, @fetched_at, @sha256, @prev_hash, @hash)`).run({ ...row, hash: rowHash(row) });
    return true;
  })();
}

/** Re-walks the whole chain. ok: false names the first row that does not match. */
export function verifySnapshots(): { ok: boolean; rows: number; brokenAt?: number } {
  const rows = getDb().prepare('SELECT * FROM evidence_snapshots ORDER BY id').all() as Snapshot[];
  let prev = '';
  for (const r of rows) {
    if (r.prev_hash !== prev || r.sha256 !== sha(r.raw) || r.hash !== rowHash(r)) return { ok: false, rows: rows.length, brokenAt: r.id };
    prev = r.hash;
  }
  return { ok: true, rows: rows.length };
}

/** The latest snapshot of one thing, or undefined. */
export const latestSnapshot = (projectId: string, source: SnapshotSource, kind: string, ref: string) =>
  getDb().prepare('SELECT * FROM evidence_snapshots WHERE project_id = ? AND source = ? AND kind = ? AND ref = ? ORDER BY id DESC LIMIT 1')
    .get(projectId, source, kind, ref) as Snapshot | undefined;

/** The latest snapshot of each thing a project's poller has seen. */
export function latestSnapshots(projectId: string) {
  return getDb().prepare(`SELECT * FROM evidence_snapshots WHERE id IN
    (SELECT MAX(id) FROM evidence_snapshots WHERE project_id = ? GROUP BY source, kind, ref) ORDER BY id`).all(projectId) as Snapshot[];
}
