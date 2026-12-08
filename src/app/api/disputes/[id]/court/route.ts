import { startCourt } from '@/lib/court/run';
import { handle } from '../../../_util';

export const POST = handle(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => ({
  runId: await startCourt((await params).id),
}));
