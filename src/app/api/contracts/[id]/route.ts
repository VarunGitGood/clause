import { audit, getDb } from '@/lib/db';
import { getContract } from '@/lib/queries';
import { handle } from '../../_util';

/** Per-project source toggles: { calendar: boolean }. */
export const PATCH = handle(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const { calendar } = await req.json();
  if (typeof calendar !== 'boolean') throw new Error('calendar must be true or false');
  if (!getDb().prepare('UPDATE contracts SET calendar = ? WHERE id = ?').run(calendar ? 1 : 0, id).changes) throw new Error('not found');
  audit('human', 'contract.calendar', { id, calendar });
  return { ok: true };
});

export const GET = handle(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const c = getContract((await params).id);
  if (!c) throw new Error('not found');
  return c;
});
