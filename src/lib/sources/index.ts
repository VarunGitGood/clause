// The evidence sources, in the order their items appear in the case file.
import { calendar } from './calendar';
import { drive } from './drive';
import { github } from './github';
import { gmail } from './gmail';
import type { EvidenceItem, EvidenceSource, SourceContext, SourceId } from './types';

export const sources: EvidenceSource<any>[] = [github, gmail, drive, calendar];

/** Every Zapier tool a source may read; nothing else from Zapier is let through. */
export const zapierTools = sources.flatMap((s) => s.expectedZapierTools ?? []);

/** Run every enabled source in order (minus `skip`). Never throws: failures are gaps. Returns the raw records too. */
export async function collect(input: Omit<SourceContext, 'records'> & { skip?: SourceId[] }) {
  const ctx: SourceContext = { ...input, records: {} };
  const items: EvidenceItem[] = [];
  const gaps: string[] = [];
  for (const s of sources) {
    if (input.skip?.includes(s.id) || !s.enabled(ctx)) continue;
    const got = await s.fetch(ctx);
    gaps.push(...got.gaps);
    if (got.records === undefined) continue;
    ctx.records[s.id] = got.records;
    const mapped = s.map(got.records, ctx);
    items.push(...mapped.items);
    gaps.push(...mapped.gaps);
  }
  return { items, gaps, records: ctx.records };
}
