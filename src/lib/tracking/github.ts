// GitHub poller: REST with the reader token and conditional requests (ETags), so an unchanged repo costs no rate
// limit. Marked PRs (milestone label or "[M<n>]" title), their reviews and who merged them, releases, and who can
// see the repo go into evidence_snapshots; the milestone states come from those (state.ts).
// When something disappears or changes (repo gone, label renamed or deleted, PR reverted, a force-push, the client
// removed), the snapshots are kept and the change goes on the project timeline as a fact, never as proof of bad faith.
import type { Contract } from '../contract/schema';
import { config } from '../config';
import { audit, getDb } from '../db';
import { createLabels, milestoneNumber, plannedLabels, prMilestone } from '../github-labels';
import { currentRepo } from '../github-repo';
import { appendSnapshot, latestSnapshot } from './snapshots';

const API = config.github.apiUrl;
type Fetch = typeof fetch;
/** Accounts with these associations were given access to the repo. */
const MEMBER = ['OWNER', 'MEMBER', 'COLLABORATOR'];

type Login = { login: string } | null | undefined;
interface Pull {
  number: number; title: string; body?: string | null; html_url: string; state: string; draft?: boolean; user?: Login; author_association?: string;
  labels?: { name: string; node_id?: string }[]; created_at: string; closed_at: string | null; merged_at: string | null; merge_commit_sha?: string | null;
}
interface Review { user?: Login; state: string; author_association?: string; submitted_at?: string; html_url?: string }
interface Release { tag_name: string; name: string | null; html_url: string; published_at: string | null; draft: boolean; prerelease: boolean; author?: Login }
interface Repo { full_name: string; private: boolean; owner: { login: string }; default_branch?: string }

/** What a PR snapshot holds. */
export interface PullSnapshot {
  number: number; title: string; html_url: string; state: string; draft: boolean; user: string | null; author_association: string | null;
  labels: string[]; created_at: string; closed_at: string | null; merged_at: string | null; merged_by: string | null;
  reviews: { user: string | null; state: string; author_association: string | null; submitted_at: string | null; html_url: string | null }[];
  merge_commit_sha?: string | null;
  in_history?: boolean | null;                                // the merge commit is still in the default branch (null: not checked)
  reverted?: { pr: number; at: string | null; by: string | null } | null;
}
/** What the repo snapshot holds: whether the client can open the work (a merge or release is delivery only then). */
export interface RepoAccess {
  repo: string; private: boolean; owner: string; seller: string;
  clientActors: string[];                // non-seller accounts that reviewed or merged
  collaborators?: string[] | null;       // non-seller collaborators now (null: GitHub did not say)
  clientCanAccess: boolean;
  clientAccessSince?: string | null;     // first poll that saw the client able to open the repo
  clientAccessLostAt?: string | null;    // first poll that saw that access gone again
}

/** GET with If-None-Match; a 304 answers from the cached body. body null: GitHub refused (status says why). */
async function getJson<T>(projectId: string, path: string, f: Fetch): Promise<{ status: number; body: T | null }> {
  const db = getDb();
  const key = `etag ${path}`;
  const hit = db.prepare('SELECT value FROM poll_state WHERE project_id = ? AND key = ?').get(projectId, key) as { value: string } | undefined;
  const cached = hit ? (JSON.parse(hit.value) as { etag: string; body: T }) : undefined;
  const res = await f(`${API}${path}`, { headers: {
    Authorization: `Bearer ${config.github.readToken}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
    ...(cached ? { 'If-None-Match': cached.etag } : {}),
  } });
  if (res.status === 304 && cached) return { status: 304, body: cached.body };
  if (!res.ok) return { status: res.status, body: null };
  const body = (await res.json()) as T;
  const etag = res.headers.get('etag');
  if (etag) setState(projectId, key, JSON.stringify({ etag, body }));
  return { status: res.status, body };
}

const getState = (projectId: string, key: string) =>
  (getDb().prepare('SELECT value FROM poll_state WHERE project_id = ? AND key = ?').get(projectId, key) as { value: string } | undefined)?.value;
const setState = (projectId: string, key: string, value: string) =>
  getDb().prepare('INSERT INTO poll_state (project_id, key, value) VALUES (?, ?, ?) ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value').run(projectId, key, value);
const clearState = (projectId: string, key: string) => getDb().prepare('DELETE FROM poll_state WHERE project_id = ? AND key = ?').run(projectId, key);

/** A change on GitHub, recorded on the project timeline as a fact. */
function fact(projectId: string, summary: string, ref?: string) {
  getDb().prepare("INSERT INTO timeline (contract_id, kind, summary, ref) VALUES (?, 'change', ?, ?)").run(projectId, summary, ref ?? null);
}
const day = (iso: string) => iso.slice(0, 10);
/** The days on which GitHub evidence was captured for a project. */
export const capturedDays = (projectId: string) =>
  (getDb().prepare("SELECT DISTINCT substr(fetched_at, 1, 10) AS d FROM evidence_snapshots WHERE project_id = ? AND source = 'github' ORDER BY d").all(projectId) as { d: string }[]).map((r) => r.d);

/** "Repository unavailable since <date>; evidence captured on <dates>", or null while GitHub answers. */
export function repoUnavailable(projectId: string) {
  const since = getState(projectId, 'repo_unavailable_since');
  if (!since) return null;
  const days = capturedDays(projectId);
  return `Repository unavailable since ${day(since)}; evidence captured on ${days.length ? days.join(', ') : 'no date (nothing was captured before)'}.`;
}

/** "M2", "[M2]" or "m2-…" in a release's tag or name -> 2. */
const releaseMilestone = (r: Release) => {
  const m = /(?:^|[^a-z0-9])m(\d+)(?:[^a-z0-9]|$)/i.exec(`${r.tag_name} ${r.name ?? ''}`);
  return m ? Number(m[1]) : null;
};
/** GitHub's "Revert" button: title 'Revert "<title>"', body "Reverts owner/repo#12". */
const revertedNumber = (p: Pull) => (/^Revert "/.test(p.title) ? Number(/Reverts\s+(?:[\w.-]+\/[\w.-]+)?#(\d+)/.exec(p.body ?? '')?.[1]) || null : null);

/** Labels are followed by node ID: a rename is noted; a deleted label is recreated and flagged. */
async function checkLabels(projectId: string, c: Contract, f: Fetch) {
  const rows = getDb().prepare('SELECT id, label_node_id FROM milestones WHERE contract_id = ? AND label_node_id IS NOT NULL').all(projectId) as { id: string; label_node_id: string }[];
  if (!rows.length) return;
  const res = await f(`${API}/graphql`, { method: 'POST', headers: { Authorization: `Bearer ${config.github.readToken}` },
    body: JSON.stringify({ query: 'query($ids: [ID!]!) { nodes(ids: $ids) { ... on Label { id name } } }', variables: { ids: rows.map((r) => r.label_node_id) } }) });
  if (!res.ok) return;
  const nodes = ((await res.json()) as { data?: { nodes?: ({ id: string; name: string } | null)[] } }).data?.nodes ?? [];
  const planned = new Map(plannedLabels(projectId, c).map((l) => [l.milestoneId, l.name]));
  const deleted: { id: string; name: string }[] = [];
  rows.forEach((r, i) => {
    const node = nodes[i];
    const was = getState(projectId, `label ${r.label_node_id}`) ?? planned.get(r.id) ?? '';
    if (!node) { deleted.push({ id: r.id, name: was }); return; }
    if (node.name !== was) fact(projectId, `Label "${was}" was renamed to "${node.name}" on GitHub; Clause follows it by its node ID.`);
    setState(projectId, `label ${r.label_node_id}`, node.name);
  });
  if (deleted.length) {
    // Recreating restores what was confirmed on "Start tracking"; only the deleted labels, under their planned names.
    const s = await createLabels(projectId, f, deleted.map((d) => d.id));
    audit('executor', 'github.labels_recreated', { projectId, milestones: deleted.map((d) => d.id), ok: s?.ok ?? false });
    for (const d of deleted) fact(projectId, s?.ok
      ? `Label "${d.name}" was deleted on GitHub; Clause recreated it.`
      : `Label "${d.name}" was deleted on GitHub; Clause could not recreate it (${s && !s.ok ? s.reason : 'no repo'}), so put [M<n>] in PR titles instead.`);
  }
}

/** One poll of the project's repo. Returns how many snapshots changed. Throws only on network errors. */
export async function pollGithub(projectId: string, f: Fetch = fetch, now = new Date()): Promise<{ ok: boolean; added: number; reason?: string }> {
  if (!config.github.readToken) return { ok: false, added: 0, reason: 'no GitHub reader token' };
  const row = getDb().prepare('SELECT data FROM contracts WHERE id = ?').get(projectId) as { data: string } | undefined;
  const c = row && (JSON.parse(row.data) as Contract);
  if (!c?.repo) return { ok: true, added: 0 };
  const repo = (await currentRepo(projectId, f)) ?? c.repo;
  const info = await getJson<Repo>(projectId, `/repos/${repo}`, f);
  if (!info.body) {
    // Deleted, made private, or the reader's access removed: keep every snapshot and note since when.
    if (!getState(projectId, 'repo_unavailable_since')) {
      setState(projectId, 'repo_unavailable_since', now.toISOString());
      fact(projectId, `${repoUnavailable(projectId)} (GitHub answered ${info.status} for ${repo}.)`);
    }
    return { ok: false, added: 0, reason: `GitHub answered ${info.status} for the repo` };
  }
  if (getState(projectId, 'repo_unavailable_since')) {
    clearState(projectId, 'repo_unavailable_since');
    fact(projectId, `Repository ${repo} is available again.`);
  }
  await checkLabels(projectId, c, f);
  const seller = ((await getJson<{ login: string }>(projectId, '/user', f)).body?.login ?? info.body.owner.login).toLowerCase();
  const branch = info.body.default_branch ?? 'main';
  const isClient = (login: string | null, assoc: string | null) => !!login && login.toLowerCase() !== seller && MEMBER.includes(assoc ?? '');
  const byNumber = (n: number | null) => (n === null ? null : c.milestones.find((m) => milestoneNumber(c, m.id) === n)?.id ?? null);
  const byLabel = new Map((getDb().prepare('SELECT id, label_node_id FROM milestones WHERE contract_id = ? AND label_node_id IS NOT NULL').all(projectId) as
    { id: string; label_node_id: string }[]).map((r) => [r.label_node_id, r.id]));
  const milestoneOf = (p: Pull) => (p.labels ?? []).map((l) => byLabel.get(l.node_id ?? '')).find(Boolean) ?? byNumber(prMilestone(p));

  let added = 0;
  const clientActors = new Set<string>();
  const pulls = (await getJson<Pull[]>(projectId, `/repos/${repo}/pulls?state=all&per_page=100&sort=updated&direction=desc`, f)).body ?? [];
  const mergedBy = async (p: Pull) => (p.merged_at ? (await getJson<{ merged_by?: Login }>(projectId, `/repos/${repo}/pulls/${p.number}`, f)).body?.merged_by?.login ?? null : null);
  const reverts = new Map<number, { pr: number; at: string | null; by: string | null }>();
  for (const p of pulls) {
    const n = p.merged_at ? revertedNumber(p) : null;
    if (n) reverts.set(n, { pr: p.number, at: p.merged_at, by: await mergedBy(p) });
  }
  for (const p of pulls) {
    const milestoneId = milestoneOf(p);
    if (!milestoneId) continue; // only PRs marked for a milestone are tracked
    const reviews = (await getJson<Review[]>(projectId, `/repos/${repo}/pulls/${p.number}/reviews`, f)).body ?? [];
    // Is the merge commit still in the default branch? "behind"/"identical": yes; "diverged"/"ahead" or 404: no (e.g. a force-push).
    let inHistory: boolean | null = null;
    if (p.merged_at && p.merge_commit_sha) {
      const cmp = await getJson<{ status: string }>(projectId, `/repos/${repo}/compare/${encodeURIComponent(branch)}...${p.merge_commit_sha}?per_page=1`, f);
      inHistory = cmp.body ? ['behind', 'identical'].includes(cmp.body.status) : cmp.status === 404 || cmp.status === 422 ? false : null;
    }
    const raw: PullSnapshot = {
      number: p.number, title: p.title, html_url: p.html_url, state: p.state, draft: !!p.draft, user: p.user?.login ?? null,
      author_association: p.author_association ?? null, labels: (p.labels ?? []).map((l) => l.name), created_at: p.created_at,
      closed_at: p.closed_at, merged_at: p.merged_at, merged_by: await mergedBy(p),
      reviews: reviews.map((r) => ({ user: r.user?.login ?? null, state: r.state, author_association: r.author_association ?? null,
        submitted_at: r.submitted_at ?? null, html_url: r.html_url ?? null })),
      merge_commit_sha: p.merge_commit_sha ?? null, in_history: inHistory, reverted: reverts.get(p.number) ?? null,
    };
    for (const r of raw.reviews) if (isClient(r.user, r.author_association)) clientActors.add(r.user!);
    // Merging needs write access, so anyone but the seller who merged was given access.
    if (raw.merged_by && raw.merged_by.toLowerCase() !== seller) clientActors.add(raw.merged_by);

    const before = latestSnapshot(projectId, 'github', 'pull_request', `#${p.number}`)?.raw;
    const was = before ? (JSON.parse(before) as PullSnapshot) : undefined;
    if (raw.reverted && !was?.reverted) fact(projectId, `PR #${p.number} "${p.title}" was reverted on ${day(raw.reverted.at ?? now.toISOString())}`
      + `${raw.reverted.by ? ` by @${raw.reverted.by}` : ''} (PR #${raw.reverted.pr}); the delivery stays on record.`, p.html_url);
    if (raw.in_history === false && was?.in_history === true) fact(projectId, `The merge commit of PR #${p.number} (${raw.merge_commit_sha?.slice(0, 7)}) is no longer `
      + `in the history of ${branch}, for example after a force-push; the snapshot from ${day(latestSnapshot(projectId, 'github', 'pull_request', `#${p.number}`)!.fetched_at)} is kept.`, p.html_url);
    if (appendSnapshot({ projectId, milestoneId, source: 'github', kind: 'pull_request', ref: `#${p.number}`, raw }, now)) added++;
  }
  const releases = (await getJson<Release[]>(projectId, `/repos/${repo}/releases?per_page=30`, f)).body ?? [];
  for (const r of releases.filter((x) => !x.draft)) {
    const raw = { tag_name: r.tag_name, name: r.name, html_url: r.html_url, published_at: r.published_at, prerelease: r.prerelease, author: r.author?.login ?? null };
    // Marked (m2, [M2]) or named exactly like a milestone.
    const milestoneId = byNumber(releaseMilestone(r)) ?? c.milestones.find((m) => m.name.toLowerCase() === (r.name ?? '').toLowerCase())?.id ?? null;
    if (appendSnapshot({ projectId, milestoneId, source: 'github', kind: 'release', ref: r.tag_name, raw }, now)) added++;
  }

  // Who can open the work now: public, transferred to someone else, or a collaborator who is not the seller.
  const collab = await getJson<{ login: string }[]>(projectId, `/repos/${repo}/collaborators?per_page=100`, f);
  const collaborators = collab.body ? collab.body.map((x) => x.login).filter((l) => l.toLowerCase() !== seller).sort() : null;
  const canNow = !info.body.private || info.body.owner.login.toLowerCase() !== seller || (collaborators ? collaborators.length > 0 : clientActors.size > 0);
  const prevRaw = latestSnapshot(projectId, 'github', 'repo', 'repo')?.raw;
  const prev = prevRaw ? (JSON.parse(prevRaw) as RepoAccess) : undefined;
  const access: RepoAccess = {
    repo: info.body.full_name, private: info.body.private, owner: info.body.owner.login, seller, clientActors: [...clientActors].sort(), collaborators,
    clientCanAccess: canNow,
    clientAccessSince: prev?.clientAccessSince ?? (canNow ? now.toISOString() : null),
    clientAccessLostAt: canNow ? null : prev?.clientCanAccess ? now.toISOString() : prev?.clientAccessLostAt ?? null,
  };
  for (const gone of (prev?.collaborators ?? []).filter((l) => !(collaborators ?? prev?.collaborators ?? []).includes(l)))
    fact(projectId, `@${gone} is no longer a collaborator on ${access.repo} (seen ${day(now.toISOString())}).`);
  if (prev?.clientCanAccess && !canNow) fact(projectId, `The client can no longer open ${access.repo} (seen ${day(now.toISOString())}); `
    + `evidence captured on ${capturedDays(projectId).join(', ')} is kept.`);
  if (appendSnapshot({ projectId, source: 'github', kind: 'repo', ref: 'repo', raw: access }, now)) added++;

  // At each delivered milestone: GitHub's HEAD, so a local `git clone --mirror` can be checked against it.
  const delivered = getDb().prepare("SELECT id FROM milestones WHERE contract_id = ? AND state IN ('delivered', 'accepted', 'paid')").all(projectId) as { id: string }[];
  for (const m of delivered.filter((x) => !latestSnapshot(projectId, 'github', 'mirror', x.id))) {
    const head = (await getJson<{ commit?: { sha: string } }>(projectId, `/repos/${repo}/branches/${encodeURIComponent(branch)}`, f)).body?.commit?.sha;
    if (head && appendSnapshot({ projectId, milestoneId: m.id, source: 'github', kind: 'mirror', ref: m.id,
      raw: { branch, head_sha: head, command: `git clone --mirror https://github.com/${access.repo}.git` } }, now)) added++;
  }
  return { ok: true, added };
}
