// Milestone labels: on "Start tracking", one label per milestone in the project's repo, so the PR that completes a
// milestone says so. Written with the writer token (Issues read/write on the chosen repo only). When that fails,
// "[M<n>]" in the PR title is the same marker (prMilestone).
import type { Contract } from './contract/schema';
import { config } from './config';
import { audit, getDb } from './db';

const API = config.github.apiUrl;
type Fetch = typeof fetch;
const COLOURS = ['d4632b', '1f77b4', '2ca02c', '9467bd', '8c564b', 'e377c2', '17becf', 'bcbd22'];

export type LabelState = { ok: true; client?: string } | { ok: false; reason: string };

/** m2 -> 2 (ids are m0, m1, ...); any other id -> its position, from 1. */
export function milestoneNumber(c: Contract, id: string) {
  const m = /^m(\d+)$/i.exec(id);
  return m ? Number(m[1]) : c.milestones.findIndex((x) => x.id === id) + 1;
}

/** "M<n> · <short name>", at most 50 characters (GitHub's limit). */
export function milestoneLabel(n: number, name: string) {
  const prefix = `M${n} · `;
  const room = 50 - prefix.length;
  return prefix + (name.length > room ? `${name.slice(0, room - 1).trimEnd()}…` : name);
}

const clientSlug = (c: Contract) =>
  (c.client.company || c.client.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'client';

/** One colour per project, picked from its id. */
export const projectColour = (projectId: string) =>
  COLOURS[[...projectId].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 0) % COLOURS.length];

/** A label per milestone a PR can complete (not the deposit, which is invoiced on signing), plus client:<slug>. */
export function plannedLabels(projectId: string, c: Contract) {
  const color = projectColour(projectId);
  return [
    ...c.milestones.filter((m) => m.trigger !== 'on_sign').map((m) => {
      const n = milestoneNumber(c, m.id);
      return { milestoneId: m.id as string | undefined, name: milestoneLabel(n, m.name), color,
        description: `Clause: attach to the PR that completes milestone ${n} of ${c.title}`.slice(0, 100) };
    }),
    { milestoneId: undefined, name: `client:${clientSlug(c)}`, color, description: `Clause: work for ${c.client.company || c.client.name}`.slice(0, 100) },
  ];
}

/** The milestone number a PR is marked with: an "M<n> · …" label, or "[M<n>]" in its title. Null when unmarked. */
export function prMilestone(pr: { title: string; labels?: ({ name: string } | string)[] }) {
  for (const l of pr.labels ?? []) {
    const m = /^M(\d+) · /.exec(typeof l === 'string' ? l : l.name);
    if (m) return Number(m[1]);
  }
  const t = /\[M(\d+)\]/i.exec(pr.title);
  return t ? Number(t[1]) : null;
}

/** Creates the project's labels in its repo, finding each by name first, and stores their node IDs. Never throws.
 *  only: recreate just these milestones' labels (deleted on GitHub); the project's label state is left as it was. */
export async function createLabels(projectId: string, f: Fetch = fetch, only?: string[]): Promise<LabelState | null> {
  const db = getDb();
  const row = db.prepare('SELECT data FROM contracts WHERE id = ?').get(projectId) as { data: string } | undefined;
  const c = row && (JSON.parse(row.data) as Contract);
  if (!c?.repo) return null; // no repo, nothing to label
  const save = (s: LabelState) => { if (!only) db.prepare('UPDATE contracts SET labels = ? WHERE id = ?').run(JSON.stringify(s), projectId); return s; };
  if (!config.github.writer) {
    audit('executor', 'github.labels_failed', { projectId, reason: 'no writer token' });
    return save({ ok: false, reason: 'no GitHub writer token' });
  }
  const headers = { Authorization: `Bearer ${config.github.writer}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  const base = `${API}/repos/${c.repo}/labels`;
  try {
    let client: string | undefined;
    for (const l of plannedLabels(projectId, c).filter((x) => !only || (x.milestoneId && only.includes(x.milestoneId)))) {
      let res = await f(`${base}/${encodeURIComponent(l.name)}`, { headers });
      if (res.status === 404) {
        res = await f(base, { method: 'POST', headers, body: JSON.stringify({ name: l.name, color: l.color, description: l.description }) });
        if (res.ok) audit('executor', 'github.label_create', { projectId, repo: c.repo, name: l.name });
      }
      if (!res.ok) throw new Error(`GitHub answered ${res.status} for label "${l.name}"`);
      const { node_id } = (await res.json()) as { node_id: string };
      if (l.milestoneId) db.prepare(`INSERT INTO milestones (contract_id, id, label_node_id) VALUES (?, ?, ?)
        ON CONFLICT(contract_id, id) DO UPDATE SET label_node_id = excluded.label_node_id`).run(projectId, l.milestoneId, node_id);
      else client = node_id;
    }
    return save({ ok: true, client });
  } catch (e) {
    audit('executor', 'github.labels_failed', { projectId, repo: c.repo, reason: (e as Error).message });
    return save({ ok: false, reason: (e as Error).message });
  }
}
