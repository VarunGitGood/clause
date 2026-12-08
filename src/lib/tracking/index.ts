// Live tracking: when each project's sources are polled. GitHub every 15 minutes (ETags make an unchanged repo
// free), Gmail and Calendar once a day (Zapier tasks cost money), both settable on /settings. Extra mail polls
// run right after a delivery, when a dispute is linked, and on "Sync now".
import { audit, getDb, getSetting } from '../db';
import { getContract } from '../queries';
import { pollGithub } from './github';
import { pollMail } from './mail';
import { applyStates } from './state';

export const CADENCE_DEFAULTS = { githubMinutes: 15, mailHours: 24 };
/** 0 turns a poll off. */
export const cadence = () => ({
  githubMinutes: Number(getSetting('poll_github_minutes') ?? CADENCE_DEFAULTS.githubMinutes),
  mailHours: Number(getSetting('poll_mail_hours') ?? CADENCE_DEFAULTS.mailHours),
});

const lastPoll = (projectId: string, key: 'github' | 'mail') =>
  (getDb().prepare('SELECT value FROM poll_state WHERE project_id = ? AND key = ?').get(projectId, key) as { value: string } | undefined)?.value;
const markPolled = (projectId: string, key: 'github' | 'mail', now: Date) =>
  getDb().prepare('INSERT INTO poll_state (project_id, key, value) VALUES (?, ?, ?) ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value')
    .run(projectId, key, now.toISOString());

/** Polls the chosen sources of one project, then recomputes its milestone states. Never throws. */
export async function syncProject(projectId: string, what: { github?: boolean; mail?: boolean }, now = new Date()) {
  const p = getContract(projectId);
  if (!p) return null;
  const result: { github?: string; mail?: string; changed: number } = { changed: 0 };
  if (what.github) {
    const r = await pollGithub(projectId).catch((e: Error) => ({ ok: false, added: 0, reason: e.message }));
    result.github = r.ok ? `${r.added} new snapshot(s)` : `not read: ${r.reason}`;
    markPolled(projectId, 'github', now);
  }
  if (what.mail) {
    const r = await pollMail({ id: projectId, contract: p.contract, clientEmails: p.clientEmails, gmailScope: p.gmailScope, calendar: p.calendar })
      .catch((e: Error) => ({ ok: false, added: 0, gaps: [e.message] }));
    result.mail = r.ok ? `${r.added} new snapshot(s)` : `not read: ${r.gaps.join(' ')}`;
    markPolled(projectId, 'mail', now);
  }
  result.changed = applyStates(projectId, now);
  audit('system', 'tracking.sync', { projectId, ...result });
  return result;
}

/** Which polls a project is due for at `now`. */
export function duePolls(projectId: string, now: Date, c = cadence()) {
  const due = (key: 'github' | 'mail', everyMs: number) => {
    const last = lastPoll(projectId, key);
    return everyMs > 0 && (!last || now.getTime() - Date.parse(last) >= everyMs);
  };
  return { github: due('github', c.githubMinutes * 60_000), mail: due('mail', c.mailHours * 3_600_000) };
}

/** One scheduler tick: polls whatever is due for every open project (active, not every milestone paid). */
export async function pollDue(now = new Date()) {
  const open = getDb().prepare(`SELECT c.id FROM contracts c WHERE c.status = 'active'
    AND EXISTS (SELECT 1 FROM milestones m WHERE m.contract_id = c.id AND m.status != 'paid')`).all() as { id: string }[];
  for (const { id } of open) {
    const due = duePolls(id, now);
    if (due.github || due.mail) await syncProject(id, due, now);
  }
}
