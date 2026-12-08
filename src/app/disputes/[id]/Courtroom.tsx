'use client';
import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Badge, Button, Card, human, money, statusTone } from '@/components/kit';
import { ProofMap, strongestFirst } from '@/components/ProofMap';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { getDisputeDetail } from '@/lib/queries';
import { missingProof } from '@/lib/court/proof';
import { expectedValue } from '@/lib/court/value';
import type { Argument, CaseFile, Verdict } from '@/lib/court/schemas';
import { GMAIL_SCOPE_LABEL } from '@/app/settings/scopes';

export type Detail = Awaited<ReturnType<typeof getDisputeDetail>>;
const STAGES = [
  { key: 'gathering', label: 'Gathering evidence' },
  { key: 'arguments', label: 'Arguments' },
  { key: 'judge', label: 'Ruling' },
  { key: 'done', label: 'Your decision' },
];
const field = 'rounded-lg border bg-background px-2.5 py-1.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11';

export default function Courtroom({ id, initial, contracts }: { id: string; initial: Detail; contracts: { id: string; label: string }[] }) {
  const [d, setD] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const run = d.run;
  const running = run?.status === 'running';

  async function refresh() {
    const res = await fetch(`/api/disputes/${id}`);
    if (res.ok) setD(await res.json());
  }
  useEffect(() => {
    if (!running) return;
    const t = setInterval(refresh, 1500);
    return () => clearInterval(t);
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  async function post(url: string, body: unknown, label: string, isForm = false) {
    setBusy(label); setError(null);
    const res = await fetch(url, isForm ? { method: 'POST', body: body as FormData } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json();
    setBusy(null);
    if (!res.ok) setError(j.error);
    await refresh();
    return res.ok;
  }

  const f = d.facts;
  const hoursLeft = f.sellerResponseDue ? Math.round((Date.parse(f.sellerResponseDue) - now) / 3_600_000) : null;
  const canConvene = f.status === 'WAITING_FOR_SELLER_RESPONSE' && !running && run?.status !== 'awaiting_approval';
  const stageIdx = !run ? -1 : run.status === 'running'
    ? Math.max(0, STAGES.findIndex((s) => s.key === (['defense', 'claimant'].includes(run.log.at(-1)?.stage ?? '') ? 'arguments' : run.log.at(-1)?.stage)))
    : 3;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 md:gap-6">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">Dispute · {human(f.reason)}</div>
          <h1 className="text-2xl md:text-3xl font-semibold tracking-tight font-mono mt-1 break-all">{f.id}</h1>
          <p className="text-muted-foreground mt-1">{d.itemName} · <span className="tabular-nums text-foreground">{money(f.amount, f.currency)}</span></p>
          {d.buyerClaim && <blockquote className="mt-4 border-l-2 border-brand pl-3 text-sm">“{d.buyerClaim}” <span className="text-xs text-muted-foreground">: buyer</span></blockquote>}
        </div>
        <div className="md:text-right space-y-2 shrink-0">
          <Badge tone={statusTone(f.status)}>{human(f.status)}</Badge>
          {hoursLeft !== null && f.status === 'WAITING_FOR_SELLER_RESPONSE' && (
            <div className={`text-sm tabular-nums ${hoursLeft < 48 ? 'text-status-red-text font-medium' : 'text-muted-foreground'}`}>{hoursLeft <= 0 ? 'overdue' : `${Math.floor(hoursLeft / 24)}d ${hoursLeft % 24}h left to respond`}</div>
          )}
        </div>
      </div>

      {/* Setup: link contract + manual evidence */}
      <Card>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2 text-muted-foreground">Contract
            <select className={field} value={d.contractId ?? ''} disabled={!!busy || running}
              onChange={(e) => post(`/api/disputes/${id}/link`, { contractId: e.target.value }, 'Linking…')}>
              <option value="">— none —</option>
              {contracts.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-muted-foreground">Add evidence (email, chat export, photo, PDF)
            <input type="file" accept=".eml,.txt,.md,.json,.csv,.jpg,.jpeg,.png,.gif,.pdf" disabled={!!busy || running} className="text-xs text-muted-foreground max-w-full max-md:min-h-11 file:mr-2 file:h-9 file:rounded-lg file:border file:border-border file:bg-background file:px-3 file:text-sm file:text-foreground file:cursor-pointer hover:file:bg-muted"
              onChange={(e) => { const file = e.target.files?.[0]; if (file) { const fd = new FormData(); fd.append('file', file); post(`/api/disputes/${id}/upload`, fd, 'Uploading…', true); } }} />
          </label>
          {d.uploads.length > 0 && <span className="text-muted-foreground">{d.uploads.length} file(s) attached</span>}
          <div className="ml-auto">
            <Button variant={run ? 'secondary' : 'primary'} disabled={!canConvene || !!busy} onClick={() => post(`/api/disputes/${id}/court`, {}, 'Convening…')}>
              {run ? 'Re-convene the court' : 'Convene the court'}
            </Button>
          </div>
        </div>
        {f.status !== 'WAITING_FOR_SELLER_RESPONSE' && !run && <p className="text-xs text-muted-foreground mt-3">The court convenes when PayPal is waiting for your response (now: {human(f.status)}).</p>}
      </Card>

      {busy && <p role="status" className="text-sm text-muted-foreground animate-pulse">{busy}</p>}
      {error && <p role="alert" className="text-sm text-status-red-text bg-status-red rounded-lg p-3">{error}</p>}

      {run && (
        <>
          {run.notices.map((n) => <p key={n} role="status" className="text-sm text-status-amber-text bg-status-amber rounded-lg p-3">{n}</p>)}
          {/* Stepper */}
          {(running || run.error) && (
            <Card>
              <ol className="flex flex-wrap items-center gap-2">
                {STAGES.map((s, i) => {
                  const done = i < stageIdx || (i === 3 && !running);
                  return (
                    <li key={s.key} className="flex items-center gap-2 flex-1 min-w-36">
                      <span className={`size-6 rounded-full grid place-items-center font-mono text-[11px] font-semibold ${done ? 'bg-primary text-primary-foreground' : i === stageIdx ? 'ring-2 ring-brand animate-pulse' : 'border text-muted-foreground'}`}>{i + 1}</span>
                      <span className={`text-sm ${done || i === stageIdx ? '' : 'text-muted-foreground'}`}>{s.label}</span>
                      {i < STAGES.length - 1 && <span className="flex-1 h-px bg-border" />}
                    </li>
                  );
                })}
              </ol>
              {run.error && <p className="text-sm text-status-red-text mt-3">{run.error}</p>}
            </Card>
          )}

          {run.verdict && (
            <VerdictPanel key={run.id} run={run} facts={f} costs={d.costs} busy={!!busy} setHover={setHover}
              onApprove={(body) => post(`/api/court/${run.id}/execute`, body, 'Executing on PayPal…')}
              onReject={() => post(`/api/court/${run.id}/execute`, { reject: true }, 'Rejecting…')} />
          )}

          {run.caseFile && <CaseFileView cf={run.caseFile} hover={hover} setHover={setHover} storageKey={`case:${id}`} />}

          {/* Hearing: the arguments and the agents' log, collapsed once the court is done */}
          <section aria-labelledby="hearing">
            <h2 id="hearing" className="text-base font-semibold mb-2">Hearing</h2>
            {/* The log is open while the court works and collapsed after: a new accordion when that flips, since an
                uncontrolled one keeps its first defaultValue. */}
            <Accordion key={running ? 'running' : 'done'} multiple defaultValue={running ? ['log'] : []} className="rounded-[10px] border divide-y">
              {(['defense', 'claimant'] as const).map((side) => (run[side] || running) && (
                <AccordionItem key={side} value={side} className="px-4">
                  <AccordionTrigger className="py-3 min-h-11 hover:no-underline">
                    <span>{side === 'defense' ? 'Defense' : 'Claimant'} <span className="text-xs font-normal text-muted-foreground">{side === 'defense' ? 'for you (the seller)' : 'for the buyer'}</span></span>
                  </AccordionTrigger>
                  <AccordionContent><ArgumentBody arg={run[side]} setHover={setHover} /></AccordionContent>
                </AccordionItem>
              ))}
              {run.verdict && (
                <AccordionItem value="judge" className="px-4">
                  <AccordionTrigger className="py-3 min-h-11 hover:no-underline">
                    <span>Judge <span className="text-xs font-normal text-muted-foreground">the full ruling</span></span>
                  </AccordionTrigger>
                  <AccordionContent>
                    <p className="text-sm leading-relaxed">{run.verdict.reasoning} <Cites ids={run.verdict.citedEvidenceIds} setHover={setHover} /></p>
                  </AccordionContent>
                </AccordionItem>
              )}
              <AccordionItem value="log" className="px-4">
                <AccordionTrigger className="py-3 min-h-11 hover:no-underline">Agent log ({run.log.length})</AccordionTrigger>
                <AccordionContent>
                  <div className="font-mono text-xs bg-surface border rounded-lg p-3 max-h-56 overflow-y-auto space-y-0.5">
                    {run.log.map((l, i) => <div key={i}><span className="text-muted-foreground">[{l.stage}]</span> {l.message}</div>)}
                    {running && <div className="animate-pulse">…</div>}
                  </div>
                  {run.gmailScope && <p className="text-xs text-muted-foreground mt-2">Gmail scope: {GMAIL_SCOPE_LABEL[run.gmailScope]}</p>}
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </section>
        </>
      )}
    </div>
  );
}

export function CaseFileView({ cf, hover, setHover, storageKey }: { cf: CaseFile; hover: string | null; setHover: (s: string | null) => void; storageKey?: string }) {
  return (
    <Card title="Case file" action={`${cf.evidence.length} evidence items · gathered via PayPal, GitHub & Zapier MCP`}>
      <p className="text-sm mb-5 leading-relaxed">{cf.summary}</p>
      {cf.proof && <ProofMap elements={cf.proof} evidence={cf.evidence} gaps={cf.gaps} onHover={setHover} storageKey={storageKey}
        empty="Nothing found for this. Add an email, chat export, photo or PDF above, then re-convene the court." />}
      <Collapsible className="mt-4">
        <CollapsibleTrigger className="flex items-center gap-2 text-sm text-muted-foreground min-h-11 hover:text-foreground">
          <ChevronRight className="size-4" aria-hidden />All {cf.evidence.length} evidence items, strongest first
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="grid md:grid-cols-2 gap-3 pt-2">
            {[...cf.evidence].sort(strongestFirst).map((e) => (
              <div key={e.id} onMouseEnter={() => setHover(e.id)} onMouseLeave={() => setHover(null)}
                className={`rounded-lg border p-3 text-sm transition-colors ${hover === e.id ? 'border-brand bg-primary-soft' : ''}`}>
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="font-mono text-xs font-semibold">{e.id}</span>
                  <span className="text-xs text-muted-foreground">{e.kind.replace('_', ' ')}</span>
                  {e.tier && <span className="font-mono text-[11px] rounded border px-1 text-muted-foreground">tier {e.tier} · {e.author.replace('_', ' ')}</span>}
                  <span className="ml-auto font-mono text-[11px] text-muted-foreground">{e.date?.slice(0, 10)}</span>
                </div>
                <p>{e.summary}</p>
                {e.note && <p className="text-xs text-status-amber-text mt-1">{e.note}</p>}
                <p className="text-xs text-muted-foreground mt-1 truncate" title={e.source}>{e.source}</p>
              </div>
            ))}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

function Cites({ ids, setHover }: { ids: string[]; setHover: (s: string | null) => void }) {
  return <span className="inline-flex flex-wrap gap-1">{ids.map((id) => (
    <span key={id} onMouseEnter={() => setHover(id)} onMouseLeave={() => setHover(null)} className="font-mono text-[11px] rounded border px-1.5 py-0.5 cursor-help hover:bg-muted">{id}</span>
  ))}</span>;
}

export function ArgumentView({ title, subtitle, arg, setHover }: { title: string; subtitle: string; arg: Argument | null; setHover: (s: string | null) => void }) {
  return (
    <section className="rounded-xl border p-5">
      <div className="flex items-baseline gap-2"><h3 className="text-base font-semibold">{title}</h3><span className="text-xs text-muted-foreground">{subtitle}</span></div>
      <div className="mt-3"><ArgumentBody arg={arg} setHover={setHover} /></div>
    </section>
  );
}

function ArgumentBody({ arg, setHover }: { arg: Argument | null; setHover: (s: string | null) => void }) {
  return (
    <>
      {!arg ? <p className="text-sm text-muted-foreground animate-pulse">Preparing…</p> : (
        <div className="text-sm space-y-3">
          <p className="font-medium">{arg.position}</p>
          <ul className="space-y-2">
            {arg.points.map((p, i) => (
              <li key={i} className="flex gap-2"><span className="text-muted-foreground shrink-0 tracking-tighter">{'●'.repeat(p.strength)}{'○'.repeat(3 - p.strength)}</span>
                <span>{p.claim} <Cites ids={p.evidenceIds} setHover={setHover} /></span></li>
            ))}
          </ul>
          {arg.weaknesses.length > 0 && <details><summary className="cursor-pointer text-muted-foreground">{arg.weaknesses.length} admitted weaknesses</summary>
            <ul className="list-disc ml-5 mt-2 text-muted-foreground">{arg.weaknesses.map((w) => <li key={w}>{w}</li>)}</ul></details>}
        </div>
      )}
    </>
  );
}

/** Packet for a FIGHT the human chose when the judge did not: every non-claim item, notes left for the human. */
/** ACCEPT is shown as REFUND: it is what the seller does. */
const DECISION_LABEL = { FIGHT: 'FIGHT', SETTLE: 'SETTLE', ACCEPT: 'REFUND' } as const;

function defaultPacket(cf: CaseFile | null): NonNullable<Verdict['evidencePacket']> {
  return { evidenceType: 'PROOF_OF_FULFILLMENT', notes: '', evidenceIds: (cf?.evidence ?? []).filter((e) => e.kind !== 'buyer_claim').map((e) => e.id) };
}

export function VerdictPanel({ run, facts, costs, busy, setHover, onApprove, onReject }: {
  run: NonNullable<Detail['run']>; facts: Detail['facts']; costs: Detail['costs']; busy: boolean; setHover: (s: string | null) => void;
  onApprove: (body: unknown) => Promise<boolean>; onReject: () => void;
}) {
  const original = run.verdict as Verdict;
  const [v, setV] = useState<Verdict>(original);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [overrideReason, setOverrideReason] = useState('');
  const overridden = v.decision !== original.decision;
  const unproven = run.caseFile?.proof ? missingProof(run.caseFile, facts.reason) : [];
  const decided = run.status !== 'awaiting_approval';
  // Priced in code from the judge's win probability and the settlement on screen; informs, never decides.
  // Only a SETTLE's amount is priced: a judge sometimes leaves a stray settleAmount on FIGHT or ACCEPT.
  const ev = expectedValue(facts.amount, original.winProbability, v.decision === 'SETTLE' ? v.settleAmount : undefined, costs);

  // One sentence up front; the rest behind "Show more".
  const firstSentence = /^.*?[.!?](?=\s|$)/.exec(original.reasoning)?.[0] ?? original.reasoning;
  const outcome = original.decision === 'FIGHT' ? `Keep ${money(facts.amount, facts.currency)}`
    : original.decision === 'SETTLE' ? `Offer ${money(original.settleAmount ?? 0, facts.currency)} of ${money(facts.amount, facts.currency)}`
    : `Refund ${money(facts.amount, facts.currency)}`;

  return (
    <section className="rounded-xl border border-t-4 border-t-brand p-4 md:p-6 space-y-4" aria-label="Verdict">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-sm font-medium text-muted-foreground">The judge rules</h2>
        <span data-testid="verdict-decision" data-decision={original.decision} className="rounded-md bg-primary text-primary-foreground px-2.5 py-1 font-mono text-sm font-semibold tracking-wide">{DECISION_LABEL[original.decision]}</span>
        <span className="font-semibold tabular-nums">{outcome}</span>
        <span className="text-sm text-muted-foreground tabular-nums">win chance if fought {Math.round(original.winProbability * 100)}%</span>
        {facts.sellerResponseDue && facts.status === 'WAITING_FOR_SELLER_RESPONSE' && <span className="text-sm text-muted-foreground md:ml-auto">respond by <span className="font-mono text-xs text-foreground">{facts.sellerResponseDue.slice(0, 10)}</span></span>}
      </div>
      <Collapsible>
        <p className="text-sm leading-relaxed">{firstSentence}{' '}
          {firstSentence !== original.reasoning && <CollapsibleTrigger className="text-primary-text underline underline-offset-2 data-[panel-open]:hidden">Show more</CollapsibleTrigger>}
        </p>
        <CollapsibleContent className="space-y-3 pt-2">
          <p className="text-sm leading-relaxed">{original.reasoning.slice(firstSentence.length).trim()} <Cites ids={original.citedEvidenceIds} setHover={setHover} /></p>
          <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="expected-value">
            <span className="text-muted-foreground">Expected value vs a full refund:</span>
            {(['FIGHT', 'SETTLE', 'ACCEPT'] as const).map((k) => (
              <span key={k} className={`rounded-md border px-2.5 py-1 font-mono text-xs tabular-nums ${k === original.decision ? 'border-brand bg-primary-soft text-primary-text font-semibold' : 'text-muted-foreground'}`}>
                {DECISION_LABEL[k].toLowerCase()} {ev[k] === null ? '–' : `${ev[k]! >= 0 ? '+' : ''}${money(ev[k]!, facts.currency)}`}
              </span>
            ))}
            <span className="text-xs text-muted-foreground">win {Math.round(original.winProbability * 100)}% × {money(facts.amount, facts.currency)}, minus a {money(costs.fee, facts.currency)} PayPal fee if lost and {money(costs.timeCost, facts.currency)} of your time to fight · judge&apos;s confidence {Math.round(original.confidence * 100)}%</span>
          </div>
        </CollapsibleContent>
      </Collapsible>

      {decided ? (
        <div className="rounded-lg border p-4 text-sm">
          <Badge tone={statusTone(run.status)}>{run.status}</Badge>
          {run.decision?.steps && <span className="ml-2">PayPal actions: {run.decision.steps.join(' → ')}</span>}
        </div>
      ) : (
        <div className="space-y-4 border-t pt-5">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-muted-foreground">Your decision</span>
            <div className="inline-flex rounded-lg border p-0.5" role="group" aria-label="Your decision">
              {(['FIGHT', 'SETTLE', 'ACCEPT'] as const).map((opt) => (
                <button key={opt} type="button" aria-pressed={v.decision === opt} onClick={() => setV({ ...v, decision: opt, settleAmount: opt === 'SETTLE' ? v.settleAmount ?? Math.round(facts.amount * 0.3) : undefined,
                  evidencePacket: opt === 'FIGHT' ? v.evidencePacket ?? defaultPacket(run.caseFile) : v.evidencePacket })}
                  className={`rounded-md px-3 py-1 max-md:min-h-11 font-mono text-xs ${v.decision === opt ? 'bg-primary-soft text-primary-text font-semibold' : 'text-muted-foreground hover:text-foreground'}`}>{DECISION_LABEL[opt]}</button>
              ))}
            </div>
            {v.decision === 'SETTLE' && (
              <label className="flex items-center gap-2">refund
                <input type="number" className={`${field} w-24`} value={v.settleAmount ?? ''} max={facts.amount - 0.01}
                  onChange={(e) => setV({ ...v, settleAmount: Number(e.target.value) })} /> of {money(facts.amount, facts.currency)}</label>
            )}
          </div>
          {overridden && v.decision === 'FIGHT' && unproven.length > 0 && (
            <p className="text-sm text-status-amber-text">Proof Map: {unproven.join('; ')}. Fighting anyway needs your written reason.</p>
          )}
          {overridden && <input aria-label="Why are you overriding the judge?" className={`${field} w-full border-status-amber-text`} placeholder="Why are you overriding the judge? (required)" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />}

          <Collapsible>
            <CollapsibleTrigger className="flex items-center gap-2 text-sm text-muted-foreground min-h-11 hover:text-foreground">
              <ChevronRight className="size-4" aria-hidden />Review what is sent to PayPal and the buyer
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-4 pt-2">
          {v.decision === 'FIGHT' && v.evidencePacket && (
            <div className="space-y-2">
              <div className="text-xs font-medium">Evidence sent to PayPal: untick anything private</div>
              <div className="text-xs text-muted-foreground">Ticked photos and PDFs, and the signed contract PDF, are attached as files.</div>
              <div className="flex flex-wrap gap-2">
                {v.evidencePacket.evidenceIds.map((eid) => (
                  <label key={eid} className="flex items-center gap-1.5 text-xs font-mono rounded-md border px-2 py-1" onMouseEnter={() => setHover(eid)} onMouseLeave={() => setHover(null)}>
                    <input type="checkbox" className="accent-primary" checked={!excluded.includes(eid)} onChange={(e) => setExcluded(e.target.checked ? excluded.filter((x) => x !== eid) : [...excluded, eid])} />{eid}
                  </label>
                ))}
              </div>
              <textarea aria-label="Notes sent to PayPal" className={`${field} w-full h-32 p-3`} value={v.evidencePacket.notes}
                onChange={(e) => setV({ ...v, evidencePacket: { ...v.evidencePacket!, notes: e.target.value } })} />
            </div>
          )}
          <div>
            <div className="text-xs font-medium mb-1">Message to the buyer (sent after the PayPal action)</div>
            <textarea aria-label="Message to the buyer" className={`${field} w-full h-20 p-3`} value={v.messageToBuyer} onChange={(e) => setV({ ...v, messageToBuyer: e.target.value })} />
          </div>
            </CollapsibleContent>
          </Collapsible>
          <div className="flex flex-wrap gap-3">
            <Button disabled={busy || (overridden && !overrideReason.trim())}
              onClick={() => onApprove({ verdict: v, excludedEvidenceIds: excluded, overrideReason: overridden ? overrideReason : undefined })}>
              Approve &amp; {v.decision === 'FIGHT' ? 'submit evidence to PayPal' : v.decision === 'SETTLE' ? 'send offer' : 'refund buyer'}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={onReject}>Reject: I will handle it</Button>
          </div>
        </div>
      )}
    </section>
  );
}
