// Repos are stored by GitHub node ID, so a contract keeps its repo through renames and transfers.
// Read-only calls with the reader token: REST looks a name up (GitHub redirects a renamed or transferred repo),
// GraphQL turns a node ID back into the current owner/name.
import type { Contract } from './contract/schema';
import { config } from './config';
import { audit, getDb } from './db';

const API = config.github.apiUrl;
const headers = () => ({ Authorization: `Bearer ${config.github.readToken}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });
type Fetch = typeof fetch;

/** owner/name -> its node ID and current owner/name; null when unknown or there is no token. */
export async function lookupRepo(fullName: string, f: Fetch = fetch) {
  if (!config.github.readToken || !/^[\w.-]+\/[\w.-]+$/.test(fullName)) return null;
  const res = await f(`${API}/repos/${fullName}`, { headers: headers() }); // follows GitHub's 301 for moved repos
  if (!res.ok) return null;
  const j = (await res.json()) as { node_id?: string; full_name?: string };
  return j.node_id && j.full_name ? { nodeId: j.node_id, repo: j.full_name } : null;
}

/** node ID -> current owner/name. */
export async function repoByNode(nodeId: string, f: Fetch = fetch) {
  if (!config.github.readToken) return null;
  const res = await f(`${API}/graphql`, { method: 'POST', headers: headers(),
    body: JSON.stringify({ query: 'query($id: ID!) { node(id: $id) { ... on Repository { nameWithOwner } } }', variables: { id: nodeId } }) });
  if (!res.ok) return null;
  const repo = ((await res.json()) as { data?: { node?: { nameWithOwner?: string } } }).data?.node?.nameWithOwner;
  return repo ? { nodeId, repo } : null;
}

/** owner/name of every repo the reader token can see, most recently pushed first (the project repo picker). */
export async function listRepos(f: Fetch = fetch) {
  if (!config.github.readToken) return [];
  const res = await f(`${API}/user/repos?per_page=100&sort=pushed`, { headers: headers() });
  if (!res.ok) return [];
  return ((await res.json()) as { full_name: string }[]).map((r) => r.full_name);
}

/** The repo's current owner/name: by node ID when stored, else by name (which also gives the node ID). */
export async function resolveRepo(repo: string, nodeId?: string | null, f: Fetch = fetch) {
  return (nodeId ? await repoByNode(nodeId, f) : null) ?? lookupRepo(repo, f);
}

/** Resolve a contract's repo and store its node ID and any new name. Returns the owner/name to read. */
export async function currentRepo(contractId: string, f: Fetch = fetch) {
  const db = getDb();
  const row = db.prepare('SELECT data, repo_node_id FROM contracts WHERE id = ?').get(contractId) as { data: string; repo_node_id: string | null } | undefined;
  const c = row && (JSON.parse(row.data) as Contract);
  if (!row || !c?.repo) return undefined;
  const r = await resolveRepo(c.repo, row.repo_node_id, f).catch(() => null);
  if (!r) return c.repo; // GitHub unreachable or no token: read by name; the reader reports what it finds
  if (r.nodeId !== row.repo_node_id || r.repo !== c.repo) {
    db.prepare('UPDATE contracts SET repo_node_id = ?, data = ? WHERE id = ?').run(r.nodeId, JSON.stringify({ ...c, repo: r.repo }), contractId);
    if (r.repo !== c.repo) audit('system', 'contract.repo_moved', { contractId, from: c.repo, to: r.repo });
  }
  return r.repo;
}
