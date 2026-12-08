// A project's dispute starts from its snapshots (what the poller captured), refreshed once. Strength rules:
// - the milestone label (or [M<n>] tag) is the seller's own marker: it only maps a PR to a milestone, never proof
// - a merge or release is a system record, and delivery proof only if the client can open the repo
// - a review approval or merge by an account declared as the client's is the client's own act: acceptance; by any
//   other collaborator it is shown as unverified and proves nothing (it could be anyone, the seller's second account too)
// - email to the PayPal payer stays the delivery record PayPal accepts for services (gmail.ts emailEvidence)
import { prMilestone } from '../github-labels';
import { clientLogins } from '../projects';
import { eventEvidence, type CalendarEvent } from '../sources/calendar';
import { emailEvidence, type Email, type Identity } from '../sources/gmail';
import type { EvidenceItem } from '../sources/types';
import type { PullSnapshot, RepoAccess } from './github';
import type { Snapshot } from './snapshots';

type Item = Omit<EvidenceItem, 'id'>;
const day = (iso: string | null) => (iso ?? '').slice(0, 10);
const MEMBER = ['OWNER', 'MEMBER', 'COLLABORATOR'];

/** Evidence items (ids S1, S2, …) from a project's latest snapshots. Emails and events are included only when the
 *  live read did not return them (live: the ids it did return; undefined when that source was not read live).
 *  disputed: the number of the milestone the dispute is about, when known. Work marked for another milestone is then
 *  kept as a record but proves nothing for this dispute. clientGithub: the accounts declared as the client's (by default
 *  the project's, from its contracts row). */
export function snapshotEvidence(snaps: Snapshot[], identity: Identity, live: { gmail?: Set<string>; calendar?: Set<string> } = {},
  unavailable?: string | null, disputed?: number, clientGithub: string[] = clientLogins(snaps[0]?.project_id)) {
  const items: Item[] = [];
  const gaps: string[] = unavailable ? [unavailable] : [];
  const parse = <T>(s: Snapshot) => JSON.parse(s.raw) as T;
  const access = snaps.filter((s) => s.kind === 'repo').map((s) => parse<RepoAccess>(s))[0];
  const seller = access?.seller ?? '';
  const declared = new Set(clientGithub.map((l) => l.toLowerCase()));
  const isClient = (login: string | null) => !!login && login.toLowerCase() !== seller && declared.has(login.toLowerCase());
  const isCollaborator = (login: string | null, assoc: string | null) => !!login && login.toLowerCase() !== seller && MEMBER.includes(assoc ?? '');
  if (access?.clientAccessLostAt) gaps.push(`The client could open ${access.repo} from ${day(access.clientAccessSince ?? null)} until ${day(access.clientAccessLostAt)}; access was removed after that.`);
  const delivery = (what: string): Pick<Item, 'kind' | 'author' | 'tier' | 'supports'> => {
    if (access?.clientCanAccess || access?.clientAccessSince) return { kind: 'delivery_proof', author: 'system', tier: 'A', supports: ['DELIVERY'] };
    gaps.push(`${what}, but nothing shows the client can open ${access?.repo ?? 'the repo'} (private, owned by the seller, no client activity), so it is not delivery proof.`);
    return { kind: 'history', author: 'system', tier: 'D', supports: [] };
  };

  // Which snapshot each GitHub item came from (item index -> snapshot), for "captured <time>" and the hash in the UI.
  const origin = new Map<number, Snapshot>();
  const from = (s: Snapshot, start: number) => { for (let i = start; i < items.length; i++) origin.set(i, s); };

  const pulls = snaps.filter((x) => x.kind === 'pull_request').map((s) => ({ s, p: parse<PullSnapshot>(s) }));
  for (const { s, p } of pulls) {
    const start = items.length;
    const marker = p.labels.find((l) => /^M\d+ · /.test(l)) ?? (/\[M\d+\]/i.exec(p.title)?.[0] ?? '');
    const note = marker ? ` Marked "${marker}" by the seller (used only to map it to a milestone).` : '';
    const n = prMilestone(p);
    const other = disputed !== undefined && n !== null && n !== disputed;
    const elsewhere = other ? ` This is work for M${n}; the dispute is about M${disputed}, so it proves nothing for this dispute.` : '';
    const captured = ` Captured ${day(s.fetched_at)}.`
      + (p.reverted ? ` Reverted on ${day(p.reverted.at)}${p.reverted.by ? ` by @${p.reverted.by}` : ''} (PR #${p.reverted.pr}).` : '')
      + (p.in_history === false ? ' Its merge commit is no longer in the default branch\'s history (for example after a force-push); this snapshot is kept.' : '');
    const merged = `Pull request #${p.number} "${p.title}" was merged on ${day(p.merged_at)}${p.merged_by ? ` by @${p.merged_by}` : ''}.${note}${elsewhere}${captured}`;
    if (p.merged_at && other) items.push({ kind: 'history', author: 'system', tier: 'A', supports: [], source: p.html_url, date: p.merged_at, summary: merged });
    else if (p.merged_at) items.push({ ...delivery(`Pull request #${p.number} was merged`), source: p.html_url, date: p.merged_at, summary: merged });
    else items.push({ kind: 'history', author: 'seller', tier: 'D', supports: [], source: p.html_url, date: p.closed_at ?? p.created_at,
      summary: `Pull request #${p.number} "${p.title}" is ${p.state === 'open' ? `open, not merged${p.draft ? ' (draft)' : ''}` : 'closed without merging'}.${note}${captured}` });
    // The client's own act only from an account declared as the client's; any other collaborator is unverified.
    const unverified = (what: string) => `Collaborator ${what} (unverified): not an account declared as the client's, so it proves nothing.`;
    if (p.merged_at && p.merged_by && p.merged_by.toLowerCase() !== seller) items.push(isClient(p.merged_by)
      ? { kind: 'message', author: 'buyer', tier: 'B', supports: other ? [] : ['ACCEPTANCE'], source: p.html_url, date: p.merged_at,
        summary: `@${p.merged_by} (the client's declared account) merged pull request #${p.number} "${p.title}" on ${day(p.merged_at)}.${elsewhere}` }
      : { kind: 'message', author: 'third_party', tier: 'D', supports: [], source: p.html_url, date: p.merged_at,
        summary: `${unverified('merge')} @${p.merged_by} merged pull request #${p.number} "${p.title}" on ${day(p.merged_at)}.${elsewhere}` });
    for (const r of p.reviews.filter((x) => isClient(x.user) || isCollaborator(x.user, x.author_association))) {
      const act = `${r.state === 'APPROVED' ? 'approved' : r.state === 'CHANGES_REQUESTED' ? 'requested changes on' : 'reviewed'} pull request #${p.number} "${p.title}" on ${day(r.submitted_at)}.${elsewhere}`;
      items.push(isClient(r.user)
        ? { kind: 'message', author: 'buyer', tier: 'B', supports: r.state === 'APPROVED' && !other ? ['ACCEPTANCE'] : [], source: r.html_url ?? p.html_url,
          date: r.submitted_at ?? '', summary: `@${r.user} (the client's declared account) ${act}` }
        : { kind: 'message', author: 'third_party', tier: 'D', supports: [], source: r.html_url ?? p.html_url, date: r.submitted_at ?? '',
          summary: `${unverified(r.state === 'APPROVED' ? 'approval' : 'review')} @${r.user} (${r.author_association?.toLowerCase()} of the repo) ${act}` });
    }
    from(s, start);
  }
  // Marked work exists, but none of it is the disputed milestone's merged work.
  const marked = pulls.filter(({ p }) => prMilestone(p) !== null);
  if (disputed !== undefined && marked.length && !marked.some(({ p }) => p.merged_at && prMilestone(p) === disputed)) {
    const others = marked.filter(({ p }) => p.merged_at).map(({ p }) => `#${p.number} (M${prMilestone(p)})`);
    gaps.push(`No merged pull request is marked for M${disputed}, the disputed milestone.${others.length ? ` Merged work is marked for other milestones: ${others.join(', ')}.` : ''}`);
  }
  for (const s of snaps.filter((x) => x.kind === 'release')) {
    const r = parse<{ tag_name: string; name: string | null; html_url: string; published_at: string | null; prerelease: boolean }>(s);
    origin.set(items.length, s);
    items.push({ ...delivery(`Release ${r.tag_name} was published`), source: r.html_url, date: r.published_at ?? '',
      summary: `GitHub release ${r.tag_name}${r.name ? ` "${r.name}"` : ''} published on ${day(r.published_at)}${r.prerelease ? ' (pre-release)' : ''}. Captured ${day(s.fetched_at)}.` });
  }
  if (access) items.push({ kind: 'history', author: 'system', tier: 'D', supports: [], source: `https://github.com/${access.repo}`, date: '',
    summary: `Repository ${access.repo} is ${access.private ? 'private' : 'public'}, owned by ${access.owner}${access.clientActors.length ? `; non-seller accounts with access: ${access.clientActors.map((l) => `@${l}`).join(', ')}` : ''}.` });

  // Mail captured earlier that the live read no longer returns (or that was not read live this time).
  const emails = snaps.filter((s) => s.kind === 'email' && !live.gmail?.has(s.ref));
  const events = snaps.filter((s) => s.kind === 'event' && !live.calendar?.has(s.ref));
  const prefix = (wasLive: boolean, where: string) => (wasLive ? `No longer in ${where}; captured earlier: ` : 'Captured earlier: ');
  if (emails.length) {
    for (const e of emailEvidence(emails.map((s) => parse<Email>(s)), identity)) items.push({ ...e, summary: prefix(!!live.gmail, 'Gmail') + e.summary });
    if (live.gmail) gaps.push(`${emails.length} email(s) captured earlier are no longer returned by Gmail; the captured copies are kept.`);
  }
  if (events.length) {
    for (const e of eventEvidence(events.map((s) => parse<CalendarEvent>(s)), identity).items) items.push({ ...e, summary: prefix(!!live.calendar, 'Calendar') + e.summary });
  }
  const meta = Object.fromEntries([...origin].map(([i, s]) => [`S${i + 1}`, { captured: s.fetched_at, hash: s.hash }]));
  return { items: items.map((e, i) => ({ ...e, id: `S${i + 1}` })) as EvidenceItem[], gaps, meta };
}

const MILESTONE_PROOF = ['DELIVERY', 'ACCESS', 'ACCEPTANCE'];

/** Mail, Calendar and release items whose subject, title or tag names other milestones only ("M1 Design: …" in an M2
 *  dispute; a release tagged m1-… or named exactly like milestone 1) stay on record but prove no delivery, access or
 *  acceptance for the disputed milestone. Pull requests get the same rule in snapshotEvidence(). Applied last, after
 *  the clerk's labels. names: the contract's milestone names, in order. */
export function forMilestone<T extends Pick<EvidenceItem, 'source' | 'summary' | 'supports'> & { note?: string }>(items: T[], disputed?: number, names: string[] = []): T[] {
  if (disputed === undefined) return items;
  return items.map((e) => {
    const release = /^GitHub release (\S+)(?: "([^"]*)")?/.exec(e.summary);
    const title = /^gmail /.test(e.source) ? /subject "([^"]*)"/.exec(e.summary)?.[1]
      : release ? `${release[1]} ${release[2] ?? ''}`
      : /^Calendar event "([^"]*)"/.exec(e.summary)?.[1];
    const byName = release?.[2] ? names.findIndex((n) => n.toLowerCase() === release[2].toLowerCase()) : -1;
    const named = [...[...(title ?? '').matchAll(/(?:^|[^a-z0-9])m(\d+)(?=[^a-z0-9]|$)/gi)].map((m) => Number(m[1])), ...(byName >= 0 ? [byName + 1] : [])];
    if (!named.length || named.includes(disputed) || !e.supports.some((s) => MILESTONE_PROOF.includes(s))) return e;
    const note = `About M${[...new Set(named)].join(', M')}; the dispute is about M${disputed}, so it proves nothing for this dispute.`;
    return { ...e, supports: e.supports.filter((s) => !MILESTONE_PROOF.includes(s)), note: e.note ? `${e.note} ${note}` : note };
  });
}

const label = (s: Snapshot) => {
  const r = JSON.parse(s.raw);
  return s.kind === 'pull_request' ? `pull request ${s.ref}` : s.kind === 'release' ? `release ${s.ref}` : s.kind === 'email' ? `email "${r.subject}"`
    : s.kind === 'event' ? `event "${r.title}"` : 'the repository';
};
const show = (v: unknown) => { const t = JSON.stringify(v) ?? 'none'; return t.length > 60 ? `${t.slice(0, 59)}…` : t; };

/** What the refresh changed, field by field, as notes for the case (a change is a fact, not proof of bad faith). */
export function snapshotChanges(before: Snapshot[], after: Snapshot[]) {
  const old = new Map(before.map((s) => [`${s.source} ${s.kind} ${s.ref}`, s]));
  const notes: string[] = [];
  for (const s of after) {
    const b = old.get(`${s.source} ${s.kind} ${s.ref}`);
    if (!b || b.sha256 === s.sha256) continue;
    const was = JSON.parse(b.raw) as Record<string, unknown>;
    const now = JSON.parse(s.raw) as Record<string, unknown>;
    const fields = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((k) => JSON.stringify(was[k]) !== JSON.stringify(now[k]));
    notes.push(`Since the snapshot of ${day(b.fetched_at)}, ${label(s)} changed: ${fields.map((k) => `${k} ${show(was[k])} → ${show(now[k])}`).join('; ')}.`);
  }
  return notes;
}
