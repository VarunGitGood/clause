// A project is a contract plus how Clause tracks it: the client's addresses, the repo, Calendar on/off and the
// Gmail scope. Set once on the confirm screen of "New project".
import { randomUUID } from 'node:crypto';
import { z } from 'zod/v4';
import { contractProblems, type Contract } from './contract/schema';
import { getDb, getSetting } from './db';

export const ProjectSettings = z.object({
  clientEmails: z.array(z.email()).min(1).max(5),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'repo must be owner/name').optional(),
  calendar: z.boolean(),
  gmailScope: z.enum(['client', 'labeled']),
  // The client's GitHub accounts. Only their reviews and merges count as the client's approval.
  clientGithub: z.array(z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, 'not a GitHub username')).max(5).default([]),
});
export type ProjectSettings = z.input<typeof ProjectSettings>;

/** What the confirm screen starts with: everything from the contract, Calendar on, the user's Gmail scope. */
export const defaultSettings = (c: Contract): ProjectSettings => ({
  clientEmails: [c.client.email], ...(c.repo ? { repo: c.repo } : {}), calendar: true,
  gmailScope: getSetting('gmail_scope') === 'labeled' ? 'labeled' : 'client', clientGithub: [],
});

/** The GitHub accounts declared as the client's for a project, lower case. Empty when none were declared. */
export function clientLogins(projectId: string | undefined): string[] {
  if (!projectId) return [];
  const row = getDb().prepare('SELECT client_github FROM contracts WHERE id = ?').get(projectId) as { client_github: string | null } | undefined;
  return row?.client_github ? JSON.parse(row.client_github) as string[] : [];
}

/** Saves the contract with its project settings. The first client address is the contract's client email. */
export function createProject(contract: Contract, settings: ProjectSettings, pdf: Buffer | null) {
  const s = ProjectSettings.parse(settings);
  const problems = contractProblems(contract);
  if (problems.length) throw new Error(problems.join('; '));
  const data: Contract = { ...contract, client: { ...contract.client, email: s.clientEmails[0] }, repo: s.repo };
  if (!s.repo) delete data.repo; // the picker said "no repo"
  const id = randomUUID().slice(0, 8);
  getDb().prepare('INSERT INTO contracts (id, data, pdf, client_emails, calendar, gmail_scope, client_github) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, JSON.stringify(data), pdf, JSON.stringify([...new Set(s.clientEmails.map((e) => e.toLowerCase()))]), s.calendar ? 1 : 0, s.gmailScope,
      JSON.stringify([...new Set(s.clientGithub.map((l) => l.toLowerCase()))]));
  return id;
}
