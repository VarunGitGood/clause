import { execute } from '@/lib/court/execute';
import { Verdict } from '@/lib/court/schemas';
import { audit, getDb } from '@/lib/db';
import { handle } from '../../../_util';

// body: {verdict, excludedEvidenceIds?, overrideReason?}  or  {reject: true}
export const POST = handle(async (req: Request, { params }: { params: Promise<{ runId: string }> }) => {
  const runId = Number((await params).runId);
  const body = await req.json();
  if (body.reject) {
    getDb().prepare("UPDATE court_runs SET status = 'rejected' WHERE id = ?").run(runId);
    audit('human', 'court.reject', { runId });
    return { ok: true };
  }
  audit('human', 'court.approve', { runId, override: body.overrideReason ?? null });
  return { steps: await execute(runId, { verdict: Verdict.parse(body.verdict), excludedEvidenceIds: body.excludedEvidenceIds, overrideReason: body.overrideReason }) };
});
