// Telegram bot: watches PayPal for new disputes, links each to its contract, convenes the court, and sends
// the verdict to your Telegram chat with one-tap Approve / Reject. Approve runs the same deterministic executor
// as the web app, with the judge's verdict as is; to edit the packet or override, use the link to the web app.
//
//   npm run bot            # needs TELEGRAM_BOT_TOKEN in .env (create a bot with @BotFather)
//
// Only one chat may approve: the first start prints a one-time link; whoever opens it is linked, and taps
// from any other chat are refused. Runs next to `npm run dev` (same database).
import { randomBytes } from 'node:crypto';
import { config } from '../src/lib/config';
import { audit, getDb } from '../src/lib/db';
import { disputes } from '../src/lib/paypal';
import { autoLink } from '../src/lib/court/autolink';
import { execute } from '../src/lib/court/execute';
import { canConvene, disputeFacts } from '../src/lib/court/guardrails';
import { startCourt } from '../src/lib/court/run';
import { parseStart, parseTap, telegram, verdictMessage } from '../src/lib/telegram';

const POLL_SECONDS = 60;
if (!config.telegram.botToken) {
  console.error('Set TELEGRAM_BOT_TOKEN in .env. Create a bot by messaging @BotFather on Telegram (/newbot).');
  process.exit(1);
}
const tg = telegram(config.telegram.botToken);
const db = getDb();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const money = (n: number, c: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency: c }).format(n);
const setting = (key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;

let chatId = setting('telegram_chat_id');
const linkCode = randomBytes(9).toString('base64url');
const send = (text: string, extra: Record<string, unknown> = {}) =>
  tg('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...extra });

// ── Buttons and linking ────────────────────────────────────────────────────────────────────────────────────────
async function onUpdate(u: any) {
  if (u.message) {
    const from = String(u.message.chat.id);
    if (!chatId && parseStart(u.message.text) === linkCode) {
      chatId = from;
      db.prepare("INSERT INTO settings (key, value) VALUES ('telegram_chat_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(chatId);
      audit('human', 'telegram.link', {});
      console.log('[bot] linked to your Telegram chat');
      await send('Linked. New disputes and the court’s verdicts will arrive here, with one-tap approve.');
    } else if (from !== chatId) {
      await tg('sendMessage', { chat_id: from, text: 'This is a private Clause bot.' });
    }
    return;
  }
  const q = u.callback_query;
  if (!q) return;
  if (String(q.message?.chat.id) !== chatId) return tg('answerCallbackQuery', { callback_query_id: q.id, text: 'Not allowed.' });
  const tap = parseTap(q.data);
  const run = tap && db.prepare('SELECT status, verdict FROM court_runs WHERE id = ?').get(tap.runId) as { status: string; verdict: string } | undefined;
  const clear = () => tg('editMessageReplyMarkup', { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
  if (!tap || !run || run.status !== 'awaiting_approval') {
    await tg('answerCallbackQuery', { callback_query_id: q.id, text: run ? `Already ${run.status}.` : 'This verdict is gone.' });
    return clear();
  }
  await tg('answerCallbackQuery', { callback_query_id: q.id, text: tap.action === 'approve' ? 'Sending to PayPal…' : 'Rejected.' });
  await clear(); // no second tap while PayPal is called
  let result: string;
  if (tap.action === 'reject') {
    db.prepare("UPDATE court_runs SET status = 'rejected' WHERE id = ?").run(tap.runId);
    audit('human', 'court.reject', { runId: tap.runId, via: 'telegram' });
    result = 'Rejected. Nothing was sent to PayPal; respond in Clause or on PayPal yourself.';
  } else {
    audit('human', 'court.approve', { runId: tap.runId, via: 'telegram' });
    try {
      const steps = await execute(tap.runId, { verdict: JSON.parse(run.verdict) });
      result = `Done. PayPal actions: ${steps.join(' → ')}`;
    } catch (e) {
      result = `Nothing was sent: ${(e as Error).message.slice(0, 300)}`; // execute validates before any PayPal write
    }
  }
  await send(result.replace(/&/g, '&amp;').replace(/</g, '&lt;'), { reply_parameters: { message_id: q.message.message_id } });
}

async function updates() {
  let offset = 0;
  for (;;) {
    try {
      const list = await tg<any[]>('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
      for (const u of list) {
        offset = u.update_id + 1;
        await onUpdate(u).catch((e) => console.error('[bot]', (e as Error).message));
      }
    } catch (e) {
      console.error('[bot] getUpdates:', (e as Error).message);
      await sleep(5000);
    }
  }
}

// ── New disputes → court → verdict message ─────────────────────────────────────────────────────────────────────
/** Convenes the court once for every dispute waiting on you that has never been to court. */
async function convene() {
  const { items = [] } = await disputes.list();
  for (const d of items) {
    if (d.status !== 'WAITING_FOR_SELLER_RESPONSE' || db.prepare('SELECT 1 FROM court_runs WHERE dispute_id = ?').get(d.dispute_id)) continue;
    const raw = await disputes.get(d.dispute_id);
    const f = disputeFacts(raw);
    if (!canConvene(f)) continue;
    const contractId = await autoLink(raw);
    await startCourt(f.id, 'telegram-bot');
    const contract = contractId ? (db.prepare('SELECT data FROM contracts WHERE id = ?').get(contractId) as { data: string }) : null;
    console.log(`[bot] court convened for ${f.id}`);
    await send(`New dispute <b>${f.id}</b> · ${money(f.amount, f.currency)}\n`
      + `${contract ? `Linked to “${JSON.parse(contract.data).title.replace(/</g, '&lt;')}”.` : 'No matching contract found; the court works from PayPal and email only.'}\n`
      + 'The court is gathering evidence. The verdict follows in a minute or two.');
  }
}

/** Sends every finished court run that has not been sent yet: verdicts with buttons, failures as a note. */
async function notify() {
  const rows = db.prepare("SELECT id, dispute_id, status, case_file, verdict, error FROM court_runs WHERE status IN ('awaiting_approval', 'failed') AND notified_at IS NULL").all() as any[];
  for (const r of rows) {
    const raw = JSON.parse((db.prepare('SELECT data FROM disputes WHERE id = ?').get(r.dispute_id) as { data: string }).data);
    const f = disputeFacts(raw);
    if (r.status === 'failed') {
      await send(`The court could not finish on <b>${f.id}</b>: ${String(r.error).slice(0, 300).replace(/</g, '&lt;')}\nOpen ${config.appUrl}/disputes/${f.id} to retry.`);
    } else {
      const m = verdictMessage({
        runId: r.id, disputeId: f.id, reason: f.reason, amount: f.amount, currency: f.currency, due: f.sellerResponseDue,
        verdict: JSON.parse(r.verdict), caseFile: JSON.parse(r.case_file), costs: config.dispute, appUrl: config.appUrl,
      });
      await send(m.text, { reply_markup: m.reply_markup });
    }
    db.prepare("UPDATE court_runs SET notified_at = datetime('now') WHERE id = ?").run(r.id);
  }
}

async function watch() {
  for (;;) {
    if (chatId) {
      try { await convene(); await notify(); } catch (e) { console.error('[bot] watch:', (e as Error).message); }
    }
    await sleep(chatId ? POLL_SECONDS * 1000 : 3000);
  }
}

const me = await tg<{ username: string }>('getMe');
console.log(chatId
  ? `[bot] @${me.username} is linked. Checking PayPal for disputes every ${POLL_SECONDS}s.`
  : `[bot] Link your Telegram: open https://t.me/${me.username}?start=${linkCode} and press Start.`);
await Promise.all([updates(), watch()]);
