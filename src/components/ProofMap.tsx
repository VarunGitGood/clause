'use client';
// The Proof Map: one row per proof element (collapsed), its evidence strongest first, and each item's detail
// (who wrote it, link, the time Clause captured a snapshot and its hash, why it has that strength).
// Used on the project page (per milestone) and the case page. Expanded rows are remembered for the session.
import { useSyncExternalStore, type ReactNode } from 'react';
import { Calendar, ChevronRight, CreditCard, FileText, GitBranch, Mail, Paperclip } from 'lucide-react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Badge, type Tone } from '@/components/kit';
import type { CaseFile, ProofElement } from '@/lib/court/schemas';
import { cn } from 'cn';

type EvidenceItem = CaseFile['evidence'][number];
export type Captured = Record<string, { captured: string; hash: string }>;

const TIER_RANK = { A: 0, B: 1, C: 2, D: 3, against: 4 } as const;
const STRENGTH: Record<EvidenceItem['tier'], { label: string; tone: Tone; why: string }> = {
  A: { label: 'Strongest · system record', tone: 'green', why: 'Recorded by a system (GitHub, PayPal, a mail server), not written by either side.' },
  B: { label: "Strong · client's own words", tone: 'green', why: 'The client wrote or did this themselves.' },
  C: { label: 'Supporting', tone: 'blue', why: 'An agreement document: it shows what was agreed, not what happened.' },
  D: { label: 'Your claim', tone: 'gray', why: 'Written by you or your tools, so PayPal weighs it least; it never proves delivery or acceptance on its own.' },
  against: { label: 'Against you', tone: 'red', why: "The client's claim or anything that undermines your case." },
};
const ELEMENT: Record<ProofElement['id'], string> = {
  AGREEMENT: 'The client agreed to the scope and price',
  IDENTITY: 'The payer is the person who ordered',
  DELIVERY: 'The work was delivered',
  ACCESS: 'The client received or used it',
  ACCEPTANCE: 'The client accepted it',
  RESOLUTION: 'Attempts to resolve',
  COUNTER: 'Anything against you',
};

export const strongestFirst = (a: EvidenceItem, b: EvidenceItem) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || (b.date ?? '').localeCompare(a.date ?? '');

function source(e: EvidenceItem) {
  if (e.source.startsWith('https://github.com')) return { Icon: GitBranch, name: 'GitHub' };
  if (e.source.startsWith('gmail ')) return { Icon: Mail, name: 'Gmail' };
  if (e.source.startsWith('calendar ') || /calendar\.google|google\.com\/calendar/.test(e.source)) return { Icon: Calendar, name: 'Google Calendar' };
  if (e.source.startsWith('PayPal')) return { Icon: CreditCard, name: 'PayPal' };
  if (e.source.startsWith('upload')) return { Icon: Paperclip, name: 'Upload' };
  return { Icon: FileText, name: 'Clause records' };
}

function tone(p: ProofElement): Tone {
  if (p.id === 'COUNTER') return p.status === 'missing' ? 'gray' : 'red';
  return p.status === 'proven' ? 'green' : p.status === 'partial' ? 'amber' : p.required ? 'red' : 'gray';
}
const statusText = (p: ProofElement) => (p.id === 'COUNTER' ? (p.status === 'missing' ? 'None found' : 'Found') : p.status[0].toUpperCase() + p.status.slice(1));
const when = (iso: string) => { const t = Date.parse(iso); return Number.isNaN(t) ? iso : new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'; };
const author = { buyer: 'the client', seller: 'you', third_party: 'someone else', system: 'a system' };

// Expanded rows per session (sessionStorage), read without a hydration mismatch.
const listeners = new Set<() => void>();
function useRemembered(key: string) {
  const raw = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => sessionStorage.getItem(key) ?? '[]', () => '[]');
  const value = JSON.parse(raw) as string[];
  const set = (v: string[]) => { sessionStorage.setItem(key, JSON.stringify(v)); listeners.forEach((l) => l()); };
  return [value, set] as const;
}

function Item({ e, meta, open, onOpen, onHover }: { e: EvidenceItem; meta?: Captured[string]; open: boolean; onOpen: (o: boolean) => void; onHover?: (id: string | null) => void }) {
  const { Icon, name } = source(e);
  const s = STRENGTH[e.tier];
  return (
    <Collapsible open={open} onOpenChange={onOpen} className="rounded-lg border" onMouseEnter={() => onHover?.(e.id)} onMouseLeave={() => onHover?.(null)}>
      <CollapsibleTrigger className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm min-h-11 hover:bg-surface rounded-lg">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-label={name} />
        <span className={cn('flex-1 min-w-0', !open && 'truncate')}>{e.summary}</span>
        <span className="hidden sm:inline"><Badge tone={s.tone} title={`tier ${e.tier}`}>{s.label}</Badge></span>
        {e.date && <span className="hidden md:inline font-mono text-[11px] text-muted-foreground shrink-0">{e.date.slice(0, 10)}</span>}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 border-t px-3 py-2.5 text-xs">
          <dt className="text-muted-foreground">Strength</dt><dd><Badge tone={s.tone} title={`tier ${e.tier}`}>{s.label}</Badge> <span className="text-muted-foreground">{s.why}</span></dd>
          <dt className="text-muted-foreground">From</dt><dd>{name}, written by {author[e.author]} · <span className="font-mono">{e.id}</span></dd>
          {e.date && <><dt className="text-muted-foreground">Dated</dt><dd className="font-mono">{when(e.date)}</dd></>}
          {meta && <><dt className="text-muted-foreground">Captured</dt><dd className="font-mono">{when(meta.captured)}</dd></>}
          {meta && <><dt className="text-muted-foreground">Snapshot</dt><dd className="font-mono" title={`Entry in Clause's append-only hash chain: ${meta.hash}`}>{meta.hash.slice(0, 12)}</dd></>}
          <dt className="text-muted-foreground">Link</dt><dd className="break-all">{/^https:\/\//.test(e.source) ? <a href={e.source} target="_blank" rel="noreferrer" className="text-primary-text underline underline-offset-2">{e.source}</a> : e.source}</dd>
          {e.note && <><dt className="text-muted-foreground">Note</dt><dd className="text-status-amber-text">{e.note}</dd></>}
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** storageKey: where expanded rows are remembered for the session (one per page and milestone).
 *  empty: what an element with no evidence says when opened (one sentence and one action). */
export function ProofMap({ elements, evidence, meta = {}, gaps = [], onHover, storageKey = 'proof', empty = 'No evidence for this yet.' }: {
  elements: ProofElement[]; evidence: EvidenceItem[]; meta?: Captured; gaps?: string[]; onHover?: (id: string | null) => void; storageKey?: string; empty?: ReactNode;
}) {
  const [open, setOpen] = useRemembered(`proofmap:${storageKey}`);
  const toggle = (id: string, o: boolean) => setOpen(o ? [...open, id] : open.filter((x) => x !== id));
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const shown = elements.filter((p) => p.required || p.status !== 'missing');
  return (
    <div data-testid="proof-map" className="rounded-[10px] border">
      <Accordion multiple value={open.filter((x) => !x.includes(':'))} onValueChange={(v) => setOpen([...(v as string[]), ...open.filter((x) => x.includes(':'))])} className="divide-y">
        {shown.map((p) => {
          const items = p.evidenceIds.map((id) => byId.get(id)).filter((e): e is EvidenceItem => !!e).sort(strongestFirst);
          return (
            <AccordionItem key={p.id} value={p.id} className="px-3">
              <AccordionTrigger className="min-w-0 items-center gap-3 py-2.5 hover:no-underline min-h-11">
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-medium">{ELEMENT[p.id]}{p.required && <span className="sr-only"> (required)</span>}</span>
                  <span className="truncate text-xs font-normal text-muted-foreground">{items[0]?.summary ?? 'No evidence yet'}</span>
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">{items.length}</span>
                <Badge tone={tone(p)}>{statusText(p)}</Badge>
              </AccordionTrigger>
              <AccordionContent className="space-y-2">
                {items.length ? items.map((e) => <Item key={e.id} e={e} meta={meta[e.id]} open={open.includes(`${p.id}:${e.id}`)} onOpen={(o) => toggle(`${p.id}:${e.id}`, o)} onHover={onHover} />)
                  : <p className="text-muted-foreground">{empty}</p>}
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
      {gaps.length > 0 && (
        <Collapsible open={open.includes(':gaps')} onOpenChange={(o) => toggle(':gaps', o)} className="border-t bg-status-amber/60 px-3 rounded-b-[10px]">
          <CollapsibleTrigger className="flex w-full items-center gap-2 py-2.5 text-left text-sm text-status-amber-text min-h-11">
            <ChevronRight className={cn('size-4 transition-transform', open.includes(':gaps') && 'rotate-90')} aria-hidden />{gaps.length} gap{gaps.length === 1 ? '' : 's'}
          </CollapsibleTrigger>
          <CollapsibleContent><ul className="list-disc ml-5 pb-3 space-y-1 text-sm text-status-amber-text">{gaps.map((g) => <li key={g}>{g}</li>)}</ul></CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}
