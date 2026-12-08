import { activateContract } from '@/lib/contract/plan';
import { handle } from '../../../_util';

export const maxDuration = 120;
export const POST = handle(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  await activateContract((await params).id);
  return { ok: true };
});
