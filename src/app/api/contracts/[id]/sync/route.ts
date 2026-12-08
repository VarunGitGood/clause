import { syncPayments } from '@/lib/contract/plan';
import { syncProject } from '@/lib/tracking';
import { handle } from '../../../_util';

export const maxDuration = 120;

// "Sync now": PayPal payments, then GitHub, Gmail and Calendar (Zapier tasks), then the milestone states.
export const POST = handle(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const paid = await syncPayments(id);
  return { paid, tracking: await syncProject(id, { github: true, mail: true }) };
});
