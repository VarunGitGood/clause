// Deterministic GitHub evidence: plain code reads the contract's repo through the
// GitHub MCP server and maps it to fixed evidence items. The LLM never browses GitHub,
// so scope (one repo) and state facts (merged, open, released) do not depend on a prompt.
import type { EvidenceItem, EvidenceSource, SourceContext } from './types';

/** Raw MCP results for one repo (shapes as returned by the GitHub MCP server). */
export interface RepoData {
  releases: { tag_name: string; name?: string; html_url: string; published_at: string; draft?: boolean; prerelease?: boolean }[];
  pulls: { number: number; title: string; state: string; draft?: boolean; merged_at?: string | null; html_url: string; created_at: string; closed_at?: string | null }[];
  issues: { number: number; title: string; body?: string | null; state: string; user?: { login: string }; labels?: { name: string }[] | string[]; created_at: string }[];
  comments: { thread: number; body: string; html_url: string; user?: { login: string }; author_association?: string; created_at: string }[];
  commits: { sha: string; html_url: string; commit: { message: string; author: { date: string } } }[];
}

const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
// OWNER/MEMBER/COLLABORATOR can push to the repo: that is the seller's side, not the client.
const sellerSide = (a?: string) => ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(a ?? '');
const role = (a?: string) => (sellerSide(a) ? 'seller side (repo ' + a!.toLowerCase() + ')' : 'outside user');

/** Pure mapping from repo data to evidence items and gaps. Ids are G1, G2, ... */
export function repoEvidence(repo: string, d: RepoData) {
  const items: Omit<EvidenceItem, 'id'>[] = [];
  const gaps: string[] = [];
  const base = `https://github.com/${repo}`;
  const owner = repo.split('/')[0];

  const releases = d.releases.filter((r) => !r.draft);
  // The contract names this repo as where the work is delivered, so a release or merge
  // is a system record of delivery (tier A). Everything else here is seller-side (tier D).
  for (const r of releases) items.push({
    kind: 'delivery_proof', author: 'seller', tier: 'A', supports: ['DELIVERY'], source: r.html_url, date: r.published_at,
    summary: `GitHub release ${r.tag_name}${r.name ? ` "${r.name}"` : ''} published${r.prerelease ? ' (pre-release)' : ''}.`,
  });
  if (!releases.length) gaps.push(`No release published in ${repo}.`);

  // merged_at is the only reliable merge signal: the list endpoint reports merged=false even for merged PRs.
  for (const p of d.pulls) {
    const merged = !!p.merged_at;
    const status = merged ? 'merged' : p.state === 'open' ? `open, not merged${p.draft ? ' (draft)' : ''}` : 'closed without merging';
    items.push({
      kind: merged ? 'delivery_proof' : 'history', author: 'seller', tier: merged ? 'A' : 'D', supports: merged ? ['DELIVERY'] : [], source: p.html_url, date: (merged ? p.merged_at : p.closed_at) ?? p.created_at,
      summary: `Pull request #${p.number} "${p.title}" is ${status}.`,
    });
  }
  if (!d.pulls.some((p) => p.merged_at)) gaps.push(`No merged pull request in ${repo}.`);
  const open = d.pulls.filter((p) => !p.merged_at && p.state === 'open');
  if (open.length) gaps.push(`Unfinished work in ${repo}: ${open.map((p) => `PR #${p.number}`).join(', ')} still open.`);

  for (const i of d.issues) {
    const labels = (i.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));
    items.push({
      kind: 'history', author: i.user?.login === owner ? 'seller' : 'third_party', tier: 'D', supports: [], source: `${base}/issues/${i.number}`, date: i.created_at,
      summary: `Issue #${i.number} "${i.title}" is ${i.state.toLowerCase()}${labels.length ? ` [${labels.join(', ')}]` : ''}. ${clip(i.body, 300)}`.trim(),
    });
  }

  for (const c of d.comments) items.push({
    kind: 'message', author: sellerSide(c.author_association) ? 'seller' : 'third_party', tier: 'D', supports: [], source: c.html_url, date: c.created_at,
    summary: `Comment on #${c.thread} by @${c.user?.login ?? 'unknown'} (${role(c.author_association)}): "${clip(c.body, 300)}"`,
  });

  if (d.commits.length) {
    const dates = d.commits.map((c) => c.commit.author.date).sort();
    const latest = d.commits[0];
    items.push({
      kind: 'history', author: 'seller', tier: 'D', supports: [], source: latest.html_url, date: dates.at(-1)!,
      summary: `${d.commits.length} commit(s) on the default branch from ${dates[0].slice(0, 10)} to ${dates.at(-1)!.slice(0, 10)}. Latest: "${clip(latest.commit.message, 120)}".`,
    });
  } else gaps.push(`No commits found in ${repo} since the contract was signed.`);

  return { items: items.map((e, i) => ({ id: `G${i + 1}`, ...e })) as EvidenceItem[], gaps };
}

/** The contract's repo, read through GitHub MCP. */
export const github: EvidenceSource<RepoData> = {
  id: 'github',
  enabled: (ctx) => !!ctx.contract?.repo,
  fetch: ({ mcp, contract, onEvent }) => readRepo(mcp, contract!.repo!, contract!.signedAt, onEvent),
  map: (d, ctx) => repoEvidence(ctx.contract!.repo!, d),
};

async function readRepo(mcp: SourceContext['mcp'], repo: string, since: string | undefined, onEvent: SourceContext['onEvent']) {
  const [owner, name] = repo.split('/');
  if (!mcp.servers.includes('github')) return { gaps: [`GitHub not connected; could not check ${repo}.`] };
  const get = async <T,>(tool: string, args: Record<string, unknown>): Promise<T> => {
    const input = { owner, repo: name, ...args };
    onEvent?.({ type: 'tool', detail: `github__${tool} ${JSON.stringify(input)}` });
    const text = await mcp.call(`github__${tool}`, input);
    try { return JSON.parse(text) as T; } catch { throw new Error(clip(text, 200)); }
  };
  try {
    const releases = await get<RepoData['releases']>('list_releases', { perPage: 20, fields: ['tag_name', 'name', 'html_url', 'published_at', 'draft', 'prerelease'] });
    const pulls = await get<RepoData['pulls']>('list_pull_requests', { state: 'all', perPage: 30, fields: ['number', 'title', 'state', 'draft', 'merged_at', 'html_url', 'created_at', 'closed_at', 'comments'] });
    const { issues } = await get<{ issues: (RepoData['issues'][number] & { comments: number })[] }>('list_issues', { perPage: 30, fields: ['number', 'title', 'body', 'state', 'user', 'labels', 'comments', 'created_at'] });
    const commits = await get<RepoData['commits']>('list_commits', { perPage: 100, fields: ['sha', 'html_url', 'commit'], ...(since ? { since } : {}) });
    // Issue comments also cover PR conversation comments (a PR is an issue on GitHub).
    const threads = [...issues.filter((i) => i.comments > 0).map((i) => i.number),
      ...(pulls as (RepoData['pulls'][number] & { comments?: number })[]).filter((p) => (p.comments ?? 0) > 0).map((p) => p.number)].slice(0, 10);
    const comments: RepoData['comments'] = [];
    for (const n of threads) {
      const cs = await get<Omit<RepoData['comments'][number], 'thread'>[]>('issue_read', { method: 'get_comments', issue_number: n, perPage: 20 });
      comments.push(...cs.map((c) => ({ ...c, thread: n })));
    }
    return { records: { releases, pulls, issues, comments, commits }, gaps: [] };
  } catch (e) {
    return { gaps: [`GitHub repo ${repo} could not be read: ${(e as Error).message}`] };
  }
}
