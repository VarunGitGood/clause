// Deterministic Google Calendar evidence through Zapier MCP. Code searches the seller's calendar once per client
// address (as attendee or organizer), from the contract's signing to now. Only events with a client address as attendee or organizer are kept:
// everything else is dropped in toEvent(), before it is stored, logged or sent to a model.
// Calendar never proves DELIVERY or ACCEPTANCE. Every item has `supports: []`: an event the seller organized is
// seller-side (D); an event the client organized is client context (C, which the clerk cannot add elements to).
import { config } from '../config';
import { redact } from '../redact';
import { driveIds } from './drive';
import { norm, type Identity } from './gmail';
import { zapierTool, type EvidenceItem, type EvidenceSource } from './types';
import { ZAPIER_TOOLS } from './zapier';

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  organizer: string;                                   // a client or seller address, else "someone else"
  attendees: { email: string; response: string }[];    // client and seller addresses only
  created: string;
  updated: string;
  link: string;
  attachments: { name: string; url: string }[];
  notes: string;                                       // first 1,500 characters, redacted
}

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const when = (t: any): string => t?.dateTime ?? t?.date ?? (typeof t === 'string' ? t : '');
const RESPONSE: Record<string, string> = { accepted: 'accepted', declined: 'declined', tentative: 'maybe', needsAction: 'no reply yet' };

/** Zapier "Google Calendar: Find Events" result -> CalendarEvent, or null when no client is on it. */
export function toEvent(r: any, id: Identity): CalendarEvent | null {
  const clients = new Set(id.buyerEmails.map(norm));
  const mine = new Set(id.sellerEmails.map(norm));
  const party = (e: string) => clients.has(e) || mine.has(e);
  const organizer = norm(String(r.organizer?.email ?? ''));
  const attendees = ((r.attendees ?? []) as any[]).map((a) => ({ email: norm(String(a.email ?? '')), response: String(a.responseStatus ?? 'needsAction') }));
  if (!clients.has(organizer) && !attendees.some((a) => clients.has(a.email))) return null;
  return {
    id: String(r.id ?? ''),
    title: clip(String(r.summary ?? '(no title)'), 200),
    start: when(r.start),
    end: when(r.end),
    organizer: party(organizer) ? organizer : 'someone else',
    attendees: attendees.filter((a) => party(a.email)),
    created: String(r.created ?? ''),
    updated: String(r.updated ?? ''),
    link: String(r.htmlLink ?? ''),
    attachments: ((r.attachments ?? []) as any[]).map((a) => ({ name: String(a.title ?? a.fileId ?? 'file'), url: String(a.fileUrl ?? '') })),
    notes: redact(String(r.description ?? '').slice(0, 1500), [...clients, ...mine]),
  };
}

/** Pure mapping from kept events to evidence items and gaps. Ids are E1, E2, ... */
export function eventEvidence(events: CalendarEvent[], id: Identity, drive = config.zapier.drive) {
  const clients = new Set(id.buyerEmails.map(norm));
  const items: EvidenceItem[] = events.map((e, i) => {
    const byClient = clients.has(e.organizer);
    const by = byClient ? 'the client' : e.organizer === 'someone else' ? 'someone else' : 'you';
    const responses = e.attendees.filter((a) => clients.has(a.email) && a.email !== e.organizer).map((a) => `${a.email} ${RESPONSE[a.response] ?? a.response}`);
    const files = e.attachments.map((a) => `"${a.name}" ${a.url}`.trim());
    const summary = [`Calendar event "${e.title}" on ${e.start.slice(0, 16).replace('T', ' ')}, organized by ${by}`,
      responses.length ? `client response: ${responses.join(', ')}` : '',
      files.length ? `attachments ${files.join(', ')}` : '',
      e.notes ? `notes: "${clip(e.notes, 600)}"` : ''].filter(Boolean).join('; ');
    return { id: `E${i + 1}`, kind: 'history' as const, author: byClient ? 'buyer' as const : 'seller' as const, tier: byClient ? 'C' as const : 'D' as const,
      supports: [], source: e.link || `calendar ${e.id}`, date: e.start, summary: `${summary}.` };
  });
  const gaps = items.length ? [] : ['No calendar events with the client found.'];
  if (!drive && events.some((e) => e.attachments.some((a) => driveIds(a.url).length)))
    gaps.push('Calendar events link Google Drive files; Google Drive not connected, so who they are shared with was not checked.');
  return { items, gaps };
}

/** Meetings with the client on the seller's calendar, read through Zapier MCP. */
export const calendar: EvidenceSource<CalendarEvent[]> = {
  id: 'calendar',
  expectedZapierTools: [ZAPIER_TOOLS.calendarFind],
  enabled: (ctx) => ctx.calendar !== false,
  async fetch({ mcp, identity, contract, onEvent }) {
    const tool = zapierTool(mcp, ZAPIER_TOOLS.calendarFind);
    if (!tool) return { gaps: ['Google Calendar not connected; could not check meetings with the client.'] };
    const calendarid = identity.sellerEmails[0]; // a Google account's primary calendar id is its address
    if (!calendarid || !identity.buyerEmails.length) return { gaps: ['No client or seller address known; Google Calendar was not searched.'] };
    const kept = new Map<string, CalendarEvent>();
    try {
      for (const address of identity.buyerEmails.slice(0, 3)) {
        // Zapier's bounds are reversed: end_time is the EARLIEST time, start_time the LATEST. search_term only
        // matches titles and descriptions, so the client is found by attendee_email ("attendee or organizer").
        // No output_hint: it makes Zapier filter the results with a generated filter.
        // Both bounds must be full ISO datetimes; a contract's signedAt is usually a plain date.
        const since = contract?.signedAt && !Number.isNaN(Date.parse(contract.signedAt)) ? new Date(contract.signedAt).toISOString() : undefined;
        const args = { calendarid, attendee_email: address, ...(since ? { end_time: since } : {}), start_time: new Date().toISOString() };
        onEvent?.({ type: 'tool', detail: `${tool} ${JSON.stringify(args)}` });
        const text = await mcp.call(tool, args);
        let parsed: any;
        try { parsed = JSON.parse(text); } catch { throw new Error(clip(text, 200)); }
        for (const r of (Array.isArray(parsed) ? parsed : parsed.results ?? []) as any[]) {
          const e = toEvent(r, identity);
          if (e && !kept.has(e.id)) kept.set(e.id, e);
        }
      }
    } catch (e) {
      return { gaps: [`Google Calendar could not be read: ${(e as Error).message}`] };
    }
    return { records: [...kept.values()].sort((a, b) => a.start.localeCompare(b.start)).slice(0, 20), gaps: [] };
  },
  map: (events, { identity }) => eventEvidence(events, identity),
};
