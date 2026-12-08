import { audit, setSetting } from '@/lib/db';
import { handle } from '../_util';

// body: {gmailScope} and/or {githubMinutes, mailHours} (poll cadence; 0 = off)
export const PUT = handle(async (req: Request) => {
  const { gmailScope, githubMinutes, mailHours } = await req.json();
  if (gmailScope !== undefined) {
    if (gmailScope !== 'client' && gmailScope !== 'labeled') throw new Error('gmailScope must be client or labeled');
    setSetting('gmail_scope', gmailScope);
    audit('human', 'settings.gmail_scope', { gmailScope });
  }
  if (githubMinutes !== undefined || mailHours !== undefined) {
    if (![5, 15, 30, 60, 0].includes(githubMinutes) || ![6, 12, 24, 48, 0].includes(mailHours)) throw new Error('unsupported poll cadence');
    setSetting('poll_github_minutes', String(githubMinutes));
    setSetting('poll_mail_hours', String(mailHours));
    audit('human', 'settings.poll_cadence', { githubMinutes, mailHours });
  }
  return { ok: true };
});
