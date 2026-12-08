import { getDisputeDetail } from '@/lib/queries';
import { handle } from '../../_util';

export const GET = handle(async (_req: Request, { params }: { params: Promise<{ id: string }> }) =>
  getDisputeDetail((await params).id));
