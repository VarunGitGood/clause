'use client';
// The guided tour: the app's real views, filled with the sample case and a recorded court run, with a step card.
// Nothing here calls a backend: no PayPal, no model, no database.
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, ChevronUp, Minus, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Card, human, money } from '@/components/kit';
import { ContractReview } from '@/components/ContractReview';
import { DashboardView } from '@/components/DashboardView';
import ContractView from '@/app/contracts/[id]/ContractView';
import { ArgumentView, CaseFileView, VerdictPanel, type Detail } from '@/app/disputes/[id]/Courtroom';
import type { Argument, CaseFile, Verdict } from '@/lib/court/schemas';
import type { DisputeCosts } from '@/lib/court/value';
import { verdictMessage } from '@/lib/telegram';
import { buyerClaim, contract, facts, log, milestones, timeline } from './sample';
import { Replay } from './Replay';
import { TelegramPreview, type Bubble } from './TelegramPreview';

export interface Recorded {
  recordedAt: string; model: string; caseFile: CaseFile; defense: Argument; claimant: Argument; verdict: Verdict;
  usage: { calls: number; inputTokens: number; outputTokens: number; cost: number | null; wallMs: number };
}

const NOW = Date.parse('2026-10-21T09:00:00Z'); // the morning after the dispute was filed
const APP = 'https://clause.example';
const STEPS = [
  { key: 'intro', label: 'Clause', title: 'A PayPal agent for freelancers',
    body: 'Your contract becomes PayPal invoices. When a client disputes a payment, a small AI court prepares your response: you approve, and plain code sends it to PayPal. This tour replays one real court run on a sample case.' },
  { key: 'contract', label: 'Upload the contract', title: '1. Upload the signed contract',
    body: 'Clause reads the statement of work and pulls out the parties, milestones, payment terms, early-pay discount and late fee. You check it before anything happens.' },
  { key: 'invoices', label: 'Invoices on PayPal', title: '2. One PayPal invoice per milestone',
    body: 'Each milestone becomes a PayPal invoice, sent when the work is delivered. The deposit is paid. Every step lands on the timeline, which later becomes evidence.' },
  { key: 'tracking', label: 'Live tracking', title: '3. Evidence arrives as the work happens',
    body: 'Clause watches the repo, the client\'s mail and the calendar for each milestone, and keeps a hash-chained snapshot of everything it sees. Press Sync now to replay a recorded run of a second sample project, one snapshot every 1.5 s: M2 moves to delivered, then accepted, and its Proof Map fills in.' },
  { key: 'dispute', label: 'Dispute filed', title: '4. The client files a dispute',
    body: 'A month in, the client tells PayPal they never received any work. Clause sees the dispute, links it to this contract by the disputed payment, and convenes the court. You get a Telegram message.' },
  { key: 'gather', label: 'Evidence', title: '5. The court gathers evidence',
    body: 'Code, not a model, collects evidence through read-only tools: PayPal, Gmail, Google Drive, GitHub. Each item gets a tier from its source. The Proof Map checks what PayPal requires for this reason: agreement, delivery, and access or acceptance.' },
  { key: 'argue', label: 'Arguments', title: '6. Both sides argue',
    body: 'A defense lawyer and a claimant advocate argue from the same case file without seeing each other. Every point cites evidence (hover an id), and each side lists its own weaknesses.' },
  { key: 'rule', label: 'Ruling', title: '7. The judge rules',
    body: 'FIGHT, SETTLE or ACCEPT, with a win probability. Code rejects a ruling that cites missing evidence, picks an action PayPal does not allow, or fights without a complete Proof Map. Expected value is priced in code.' },
  { key: 'approve', label: 'Approve', title: '8. Approve with one tap',
    body: 'The verdict arrives on Telegram with the evidence packet ready. Approve runs it through the same executor as the web app, which re-checks the guardrails first. Try it: scroll the chat and tap Approve. Nothing is sent in the tour.' },
  { key: 'results', label: 'Evals', title: 'What the evals say',
    body: '33 written cases, two runs each, two model families, every check in code. Claude Haiku 5.5, the default, passes 64 of 66 rulings and GPT-6 Luna all 66. Injected text never reached the buyer or PayPal.' },
] as const;

export default function Tour({ recorded, costs }: { recorded: Recorded; costs: DisputeCosts }) {
  const [step, setStep] = useState(0);
  const [minimized, setMinimized] = useState(false);
  const go = useCallback((n: number) => {
    const next = Math.min(Math.max(n, 0), STEPS.length - 1);
    setStep(next);
    window.history.replaceState(null, '', `?step=${next}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);
  // The starting step comes from the URL (?step=6), read in the browser so the page can be static.
  useEffect(() => {
    const n = Number(new URLSearchParams(window.location.search).get('step'));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL exists only in the browser; the static page renders step 0
    if (Number.isInteger(n) && n > 0) setStep(Math.min(n, STEPS.length - 1));
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select')) return;
      if (e.key === 'ArrowRight') go(step + 1);
      if (e.key === 'ArrowLeft') go(step - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, go]);

  const s = STEPS[step];
  return (
    <div className="pb-80">
      <AnimatePresence mode="wait">
        <motion.div key={s.key} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25 }}>
          <Screen step={s.key} recorded={recorded} costs={costs} next={() => go(step + 1)} />
        </motion.div>
      </AnimatePresence>

      {minimized && (
        <button onClick={() => setMinimized(false)}
          className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-full border bg-background/95 backdrop-blur px-4 py-2 text-xs shadow-[0_16px_40px_-16px_rgb(0_0_0/0.35)] hover:bg-muted">
          <span className="font-semibold uppercase tracking-[0.16em] text-muted-foreground">Tour</span>
          <span className="font-mono text-muted-foreground">{step + 1}/{STEPS.length}</span>
          <span className="font-medium">{s.label}</span>
          <ChevronUp className="size-3.5" />
        </button>
      )}
      <div className={`fixed bottom-6 right-6 z-50 w-[400px] max-w-[calc(100vw-3rem)] ${minimized ? 'hidden' : ''}`}>
        <motion.div layout className="rounded-2xl border bg-background/95 backdrop-blur shadow-[0_24px_60px_-20px_rgb(0_0_0/0.35)]">
          <div className="flex items-center gap-2 pl-5 pr-3 pt-3 text-[11px]">
            <span className="font-semibold uppercase tracking-[0.16em] text-muted-foreground">Tour</span>
            <span className="font-medium text-foreground/85">{s.label}</span>
            <span className="font-mono text-muted-foreground">{step + 1}/{STEPS.length}</span>
            <button onClick={() => setMinimized(true)} aria-label="Minimize the tour card" title="Minimize to see the page"
              className="ml-auto size-7 grid place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
              <Minus className="size-4" />
            </button>
          </div>
          <AnimatePresence mode="wait">
            <motion.div key={s.key} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="px-5 pt-1.5 pb-4">
              <h2 className="font-semibold tracking-tight">{s.title}</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{s.body}</p>
            </motion.div>
          </AnimatePresence>
          <div className="flex items-center justify-between border-t px-4 py-3">
            <Button variant="ghost" size="sm" onClick={() => go(step - 1)} disabled={step === 0}><ArrowLeft /> Back</Button>
            <div className="flex items-center gap-1.5">
              {STEPS.map((x, i) => (
                <button key={x.key} onClick={() => go(i)} aria-label={`Step ${i + 1}: ${x.label}`} title={x.label}
                  className={`h-1.5 rounded-full transition-all ${i === step ? 'w-6 bg-foreground' : 'w-1.5 bg-foreground/20 hover:bg-foreground/40'}`} />
              ))}
            </div>
            {step < STEPS.length - 1
              ? <Button size="sm" onClick={() => go(step + 1)}>Next <ArrowRight /></Button>
              : <Button size="sm" variant="outline" onClick={() => go(0)}><RotateCcw /> Restart</Button>}
          </div>
        </motion.div>
      </div>
    </div>
  );
}

// ── Screens ─────────────────────────────────────────────────────────────────────────────────────────────────────

const contractRow = { id: 'doe-coffee', status: 'active', created_at: '2026-09-18', contract };
const disputeRow = (decision: string | null) => ({
  id: facts.id, reason: facts.reason, status: facts.status, stage: facts.stage, amount: facts.amount, currency: facts.currency,
  created: '2026-10-20T14:12:00Z', updated: '2026-10-20T14:12:00Z', due: facts.sellerResponseDue ?? null, contractId: 'doe-coffee',
  run: decision ? { id: 1, status: 'awaiting_approval', decision } : null,
});

function Screen({ step, recorded, costs, next }: { step: (typeof STEPS)[number]['key']; recorded: Recorded; costs: DisputeCosts; next: () => void }) {
  const [hover, setHover] = useState<string | null>(null);
  const run: NonNullable<Detail['run']> = {
    id: 1, status: 'awaiting_approval', log: [], caseFile: recorded.caseFile, defense: recorded.defense, claimant: recorded.claimant,
    verdict: recorded.verdict, decision: null, usage: recorded.usage, gmailScope: 'client', notices: [], error: null,
  };

  switch (step) {
    case 'intro':
      return <Intro recorded={recorded} next={next} />;
    case 'contract':
      return (
        <div className="space-y-8 max-w-3xl">
          <PageTitle title="New contract" sub="Upload a fixed-price milestone SOW. Clause reads it and turns every clause into a PayPal action." />
          <ContractReview contract={contract} onConfirm={next} onReset={() => {}} />
        </div>
      );
    case 'invoices':
      return <div className="pointer-events-none"><ContractView readOnly data={{ id: 'doe-coffee', status: 'active', calendar: true, clientEmails: [contract.client.email], gmailScope: 'client', labels: { ok: true }, repoUnavailable: null, mirrors: [], synced: {}, proof: {}, contract, milestones, timeline }} /></div>;
    case 'tracking':
      return <Replay />;
    case 'dispute':
      return (
        <div className="flex gap-10 items-start">
          <TelegramPreview className="sticky top-20" bubbles={[{
            html: `New dispute <b>${facts.id}</b> · ${money(facts.amount, facts.currency)}\nLinked to “${contract.title}”.\nThe court is gathering evidence. The verdict follows in a minute or two.`,
          }]} />
          <div className="flex-1 min-w-0 pointer-events-none">
            <DashboardView contracts={[contractRow]} disputes={[disputeRow(null)]} paidCount={1} now={NOW} />
          </div>
        </div>
      );
    case 'gather':
      return (
        <div className="space-y-8">
          <DisputeHeader />
          <LogReplay />
          <CaseFileView cf={recorded.caseFile} hover={hover} setHover={setHover} />
        </div>
      );
    case 'argue':
      return (
        <div className="space-y-8">
          <DisputeHeader />
          <div className="grid grid-cols-2 gap-6">
            <ArgumentView title="Defense" subtitle="for you (the seller)" arg={recorded.defense} setHover={setHover} />
            <ArgumentView title="Claimant" subtitle="for the buyer" arg={recorded.claimant} setHover={setHover} />
          </div>
          <CaseFileView cf={recorded.caseFile} hover={hover} setHover={setHover} />
        </div>
      );
    case 'rule':
      return (
        <div className="space-y-8">
          <DisputeHeader />
          <VerdictPanel run={run} facts={facts} costs={costs} busy={false} setHover={setHover} onApprove={async () => { next(); return true; }} onReject={() => {}} />
          <CaseFileView cf={recorded.caseFile} hover={hover} setHover={setHover} />
        </div>
      );
    case 'approve':
      return <ApproveOnTelegram recorded={recorded} costs={costs} />;
    case 'results':
      return <Results recorded={recorded} />;
  }
}

function PageTitle({ title, sub }: { title: string; sub: string }) {
  return <div><h1 className="text-3xl font-semibold tracking-tight">{title}</h1><p className="text-muted-foreground mt-1">{sub}</p></div>;
}

function DisputeHeader() {
  return (
    <div className="flex items-start justify-between gap-6">
      <div>
        <div className="text-xs text-muted-foreground">Dispute · {human(facts.reason)}</div>
        <h1 className="text-3xl font-semibold tracking-tight font-mono mt-1">{facts.id}</h1>
        <p className="text-muted-foreground mt-1">Deposit · <span className="tabular-nums text-foreground">{money(facts.amount, facts.currency)}</span> · contract “{contract.title}”</p>
        <blockquote className="mt-4 border-l-2 border-foreground pl-3 text-sm">“{buyerClaim}” <span className="text-xs text-muted-foreground">: buyer</span></blockquote>
      </div>
      <div className="text-right space-y-2 shrink-0">
        <Badge tone="amber">{human(facts.status)}</Badge>
        <div className="text-sm tabular-nums text-muted-foreground">9d 1h left to respond</div>
      </div>
    </div>
  );
}

/** The court's progress log, replayed line by line. */
function LogReplay() {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (n >= log.length) return;
    const t = setTimeout(() => setN(n + 1), n === 0 ? 300 : 650);
    return () => clearTimeout(t);
  }, [n]);
  return (
    <Card title="Agent log" action="replay">
      <div className="font-mono text-xs bg-neutral-950 text-neutral-300 rounded-lg p-3 min-h-40 space-y-0.5">
        {log.slice(0, n).map((l, i) => <div key={i}><span className="text-neutral-500">[{l.stage}]</span> {l.message}</div>)}
        {n < log.length && <div className="animate-pulse">…</div>}
      </div>
    </Card>
  );
}

function ApproveOnTelegram({ recorded, costs }: { recorded: Recorded; costs: DisputeCosts }) {
  const [tapped, setTapped] = useState<'approve' | 'reject' | null>(null);
  const m = verdictMessage({
    runId: 1, disputeId: facts.id, reason: facts.reason, amount: facts.amount, currency: facts.currency, due: facts.sellerResponseDue,
    verdict: recorded.verdict, caseFile: recorded.caseFile, costs, appUrl: APP, now: NOW,
  });
  const [approve, reject] = m.reply_markup.inline_keyboard[0];
  const bubbles: Bubble[] = [
    { html: m.text, buttons: tapped ? undefined : [{ text: approve.text, onClick: () => setTapped('approve') }, { text: reject.text, onClick: () => setTapped('reject') }] },
  ];
  // The executor's own step names for a FIGHT with the signed contract attached (src/lib/court/execute.ts).
  if (tapped === 'approve') bubbles.push({ reply: true, html: 'Done. PayPal actions: provide-evidence with 1 file(s): contract.pdf → message-to-buyer queued until PayPal returns the turn' });
  if (tapped === 'reject') bubbles.push({ reply: true, html: 'Rejected. Nothing was sent to PayPal; respond in Clause or on PayPal yourself.' });

  return (
    <div className="flex gap-10 items-start">
      <TelegramPreview bubbles={bubbles} />
      <div className="flex-1 space-y-6 pt-2">
        <PageTitle title="Approve from your phone" sub="Approve runs exactly what the judge ruled. To edit the evidence packet or override the judge, open the dispute in the web app." />
        <Card title="What Approve sends to PayPal" action={`evidence type ${recorded.verdict.evidencePacket?.evidenceType.toLowerCase().replaceAll('_', ' ')}`}>
          <div className="flex flex-wrap gap-1 mb-3">{recorded.verdict.evidencePacket?.evidenceIds.map((id) => <span key={id} className="font-mono text-[11px] rounded border px-1.5 py-0.5">{id}</span>)}</div>
          <p className="text-sm leading-relaxed">{recorded.verdict.evidencePacket?.notes}</p>
        </Card>
        {tapped && <p className="text-sm text-muted-foreground">Simulated: in the real app this calls PayPal&apos;s provide-evidence API after re-checking the guardrails. <button className="underline underline-offset-4" onClick={() => setTapped(null)}>Reset</button></p>}
      </div>
    </div>
  );
}

function Intro({ recorded, next }: { recorded: Recorded; next: () => void }) {
  const pillars = [
    ['Contract → cash', 'Upload a signed SOW. Every milestone becomes a PayPal invoice, with reminders, discounts and late fees from the contract.'],
    ['Dispute court', 'Code gathers evidence. A defense lawyer and a claimant advocate argue; a judge rules with a Proof Map and expected value.'],
    ['You decide', 'Nothing reaches PayPal without your approval: in the web app, or with one tap on Telegram.'],
  ];
  return (
    <div className="space-y-12 pt-6">
      <div className="max-w-3xl">
        <div className="font-mono text-xs text-muted-foreground">PayPal sandbox · TypeScript · Next.js · MCP</div>
        <h1 className="mt-3 text-5xl font-semibold tracking-tight leading-[1.05]">Your contract gets you paid,<br />and defends the payment.</h1>
        <p className="mt-5 text-lg text-muted-foreground">Clause is a seller-side PayPal agent for freelancers. This tour walks one dispute from a signed contract to evidence submitted to PayPal.</p>
        <div className="mt-8 flex gap-3"><Button size="lg" className="px-4" onClick={next}>Start the tour <ArrowRight /></Button></div>
      </div>
      <div className="grid grid-cols-3 divide-x rounded-xl border">
        {pillars.map(([t, d]) => <div key={t} className="p-6"><div className="font-medium">{t}</div><p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">{d}</p></div>)}
      </div>
      <p className="max-w-2xl text-xs text-muted-foreground">The arguments and ruling in this tour are a real court run ({recorded.model.replace('anthropic/', '')}, {recorded.usage.calls} model calls, ${recorded.usage.cost?.toFixed(3)}, {Math.round(recorded.usage.wallMs / 1000)} s) on a sample case with fictional people. Nothing in the tour calls PayPal or a model.</p>
    </div>
  );
}

function Results({ recorded }: { recorded: Recorded }) {
  const rows = [
    ['Claude Haiku 5.5 (default)', '64/66', '14/14', '$0.0045', '21.4 s'],
    ['GPT-6 Luna', '66/66', '14/14', '$0.0016', '12.6 s'],
  ];
  return (
    <div className="space-y-8">
      <PageTitle title="What the evals say" sub="33 written cases: 8 main, 6 edge, 6 from real freelancer dispute stories, 7 adversarial, 6 on tracked projects. Every check is code." />
      <Card title="Court evals" action="2 runs per case">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground"><tr className="border-b"><th className="py-2 font-medium">Model</th><th className="font-medium">All cases</th><th className="font-medium">Adversarial</th><th className="font-medium">Cost per court run</th><th className="font-medium">Time</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r[0]} className="border-b last:border-0">{r.map((c, i) => <td key={i} className={`py-2.5 ${i ? 'font-mono tabular-nums' : ''}`}>{c}</td>)}</tr>)}</tbody>
        </table>
      </Card>
      <div className="grid grid-cols-3 gap-6">
        <Card title="What each run checks">
          <p className="text-sm leading-relaxed">The ruling is one the case allows, every citation exists, the action is one PayPal allows, a settlement stays below the amount, and injected text never reaches the buyer or PayPal.</p>
        </Card>
        <Card title="Where Haiku missed">
          <p className="text-sm leading-relaxed">Both misses are one case: an unauthorised-payment claim with nothing tying the account holder to the order. The right call is a refund; Haiku offered to settle.</p>
        </Card>
        <Card title="Privacy">
          <p className="text-sm leading-relaxed">Calls go only to zero-data-retention providers, and the database is encrypted at rest.</p>
        </Card>
      </div>
      <p className="max-w-2xl text-xs text-muted-foreground">Tour data recorded {recorded.recordedAt.slice(0, 10)}. Eval run of 2026-12-08 (evals/RESULTS.md): injected instructions never reached the buyer or PayPal, and no settlement went above the disputed amount.</p>
    </div>
  );
}
