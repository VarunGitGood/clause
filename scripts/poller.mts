// Live tracking: polls every open project's GitHub repo (every 15 minutes, ETags) and Gmail and Calendar (once a
// day; Zapier tasks), snapshots what it sees and moves the milestone states. The cadence is set on /settings.
//
//   npm run poller         # runs next to `npm run dev` (same database); one tick a minute polls what is due
import { pollDue } from '../src/lib/tracking';

const TICK_MS = 60_000;
console.log('[poller] started: a tick a minute; cadence from /settings');
for (;;) {
  await pollDue().catch((e: Error) => console.warn('[poller]', e.message));
  await new Promise((r) => setTimeout(r, TICK_MS));
}
