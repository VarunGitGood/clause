import { after } from 'next/server';
import { getDb } from '@/lib/db';
import { syncProject } from '@/lib/tracking';
import { handle } from '../../../_util';

export const maxDuration = 120;

export const POST = handle(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { contractId } = await req.json();
  getDb().prepare(`INSERT INTO disputes (id, data, contract_id) VALUES (?, '{}', ?)
    ON CONFLICT(id) DO UPDATE SET contract_id = excluded.contract_id`).run((await params).id, contractId || null);
  // A dispute opened on this project: capture Gmail and Calendar now, before anything can change.
  if (contractId) after(() => syncProject(contractId, { mail: true }));
  return { ok: true };
});
