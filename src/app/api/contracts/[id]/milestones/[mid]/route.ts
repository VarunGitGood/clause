import { after } from 'next/server';
import { deliverMilestone, draftReminder, sendReminder } from '@/lib/contract/plan';
import { syncProject } from '@/lib/tracking';
import { handle } from '../../../../_util';

export const maxDuration = 120;

// body: {action: "deliver", proofUrl?} | {action: "draft_reminder"} | {action: "remind", note} (the reviewed draft)
export const POST = handle(async (req: Request, { params }: { params: Promise<{ id: string; mid: string }> }) => {
  const { id, mid } = await params;
  const body = await req.json();
  if (body.action === 'deliver') {
    await deliverMilestone(id, mid, body.proofUrl || undefined);
    after(() => syncProject(id, { mail: true })); // capture the delivery email and any reply while they are fresh
    return { ok: true };
  }
  if (body.action === 'draft_reminder') return { draft: await draftReminder(id, mid) };
  if (body.action === 'remind') return { note: await sendReminder(id, mid, typeof body.note === 'string' ? body.note : '') };
  throw new Error('unknown action');
});
