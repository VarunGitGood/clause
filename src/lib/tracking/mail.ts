// Gmail and Calendar poller (Zapier, 2 tasks per call): once a day per open project, right after a delivery, when a
// dispute is linked, and on "Sync now". It reuses the evidence sources, so the same scope and filters apply; what
// they return is snapshotted.
import type { Contract } from '../contract/schema';
import { openMcp } from '../mcp';
import { calendar, type CalendarEvent } from '../sources/calendar';
import { gmail, type Email, type GmailScope } from '../sources/gmail';
import type { SourceContext } from '../sources/types';
import { appendSnapshot } from './snapshots';

export interface MailProject { id: string; contract: Contract; clientEmails: string[]; gmailScope: GmailScope; calendar: boolean }

/** Snapshots Gmail and Calendar records (from a poll or a live court gather). Returns how many changed. */
export function snapshotMail(projectId: string, records: { gmail?: Email[]; calendar?: CalendarEvent[] }) {
  let added = 0;
  for (const e of records.gmail ?? []) if (e.id && appendSnapshot({ projectId, source: 'gmail', kind: 'email', ref: e.id, raw: e })) added++;
  for (const e of records.calendar ?? []) if (e.id && appendSnapshot({ projectId, source: 'calendar', kind: 'event', ref: e.id, raw: e })) added++;
  return added;
}

export async function pollMail(p: MailProject): Promise<{ ok: boolean; added: number; gaps: string[] }> {
  const mcp = await openMcp(['zapier']);
  try {
    const ctx: SourceContext = {
      mcp, contract: p.contract, gmailScope: p.gmailScope, calendar: p.calendar, records: {},
      identity: { buyerEmails: p.clientEmails, sellerEmails: [p.contract.freelancer.email] },
    };
    const gaps: string[] = [...(mcp.notices ?? [])];
    for (const s of [gmail, calendar]) {
      if (!s.enabled(ctx)) continue;
      const got = await s.fetch(ctx);
      gaps.push(...got.gaps);
      if (got.records) ctx.records[s.id] = got.records;
    }
    const added = snapshotMail(p.id, ctx.records as { gmail?: Email[]; calendar?: CalendarEvent[] });
    return { ok: !mcp.notices?.length, added, gaps };
  } finally {
    await mcp.close();
  }
}
