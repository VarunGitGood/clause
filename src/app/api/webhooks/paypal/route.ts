import { NextResponse } from 'next/server';
import { getDb, audit } from '@/lib/db';
import { webhookProblem } from '@/lib/paypal';

// PayPal webhook receiver: records dispute events so the dashboard updates. A delivery counts only when PayPal's
// verify endpoint confirms its signature (PAYPAL_WEBHOOK_ID) and it was sent in the last 5 minutes. Each event id is
// processed once: a replay is acknowledged and ignored.
export async function POST(req: Request) {
  const raw = await req.text();
  let evt: { id?: unknown; event_type?: unknown; resource?: { dispute_id?: string } };
  try { evt = JSON.parse(raw); } catch { return NextResponse.json({ error: 'body is not JSON' }, { status: 400 }); }
  if (!evt || typeof evt !== 'object' || typeof evt.id !== 'string') return NextResponse.json({ error: 'not a PayPal event' }, { status: 400 });
  let problem: string | null;
  try { problem = await webhookProblem(raw, req.headers); } catch { problem = 'PayPal could not check the signature'; }
  if (problem) return NextResponse.json({ error: problem }, { status: 401 });

  const db = getDb();
  if (db.prepare('INSERT OR IGNORE INTO webhook_events (id) VALUES (?)').run(evt.id).changes === 0) return NextResponse.json({ ok: true, replay: true });
  if (String(evt.event_type ?? '').startsWith('CUSTOMER.DISPUTE') && evt.resource?.dispute_id) {
    db.prepare(`INSERT INTO disputes (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = datetime('now')`)
      .run(evt.resource.dispute_id, JSON.stringify(evt.resource));
  }
  audit('paypal', `webhook.${evt.event_type}`, { id: evt.id });
  return NextResponse.json({ ok: true });
}
