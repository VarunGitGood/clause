// Dispute Court eval runner.
//   npm run eval                                   # all cases, 1 run each, on both model sets
//   npm run eval -- --runs 3                       # repeat for stability
//   npm run eval -- --only M1,X2                   # cases whose id starts with M1 or X2
//   npm run eval -- --models default|alt|both      # default = MODEL_SMART/MODEL_FAST, alt = EVAL_ALT_SMART/EVAL_ALT_FAST
//   npm run eval -- --cases <dir>                  # only the cases exported (as CASES) by the .ts files in <dir>
//                                                  # (default: evals/court-cases.ts + evals/cases-extra/*.ts)
//   npm run eval -- --out <file>                   # results page (default evals/RESULTS.md)
//   npm run eval -- --swap                         # position bias: the judge re-rules on the same arguments,
//                                                  # once in the same order (noise control) and once claimant-first
//   npm run eval -- --mode panel|judge-only|compare  # judge-only = the judge without advocates; compare = both, side by side
//   npm run eval -- --concurrency 1                # cases run at once (default 3)
// Needs EVAL_GRADER_MODEL, and EVAL_ALT_SMART/EVAL_ALT_FAST when the alt set runs (see .env.example).
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../src/lib/config';
import { argue, rule } from '../src/lib/court/deliberate';
import { validateArgument, validateVerdict } from '../src/lib/court/guardrails';
import type { Argument, Verdict } from '../src/lib/court/schemas';
import { expectedValue, type ExpectedValue } from '../src/lib/court/value';
import { metered, totalUsage, type CallUsage } from '../src/lib/llm';
import { CASES, type EvalCase } from './court-cases';

const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const fail = (msg: string): never => { console.error(msg); process.exit(1); };
const runs = Number(arg('--runs') ?? 1);
const only = arg('--only')?.split(',');
const casesDir = arg('--cases');
const out = arg('--out') ?? 'evals/RESULTS.md';
const swap = process.argv.includes('--swap');
const mode = arg('--mode') ?? 'panel';
if (!['panel', 'judge-only', 'compare'].includes(mode)) fail(`--mode must be panel, judge-only or compare (got ${mode})`);
type Mode = 'panel' | 'judge-only';
const modes: Mode[] = mode === 'compare' ? ['panel', 'judge-only'] : [mode as Mode];
const primary = modes[0]; // the mode the main table and pass counts report
// Cases in flight at once. OpenRouter holds credit for every in-flight request (up to max_tokens), so a pricier
// model can be refused with 402 under a tight key limit; --concurrency 1 avoids that.
const CONCURRENCY = Number(arg('--concurrency') ?? 3);

// Model sets: the court under test, and a second family so no single model family grades itself.
const SETS = { default: config.llm.models, alt: config.eval.alt };
type SetName = keyof typeof SETS;
const which = arg('--models') ?? 'both';
if (!['default', 'alt', 'both'].includes(which)) fail(`--models must be default, alt or both (got ${which})`);
const setNames: SetName[] = which === 'both' ? ['default', 'alt'] : [which as SetName];
const missing = [
  !config.eval.grader && 'EVAL_GRADER_MODEL',
  setNames.includes('alt') && !config.eval.alt.smart && 'EVAL_ALT_SMART',
  setNames.includes('alt') && !config.eval.alt.fast && 'EVAL_ALT_FAST',
].filter(Boolean);
if (missing.length) fail(`Missing ${missing.join(', ')}. Set them in .env (see .env.example) or on the command line.`);
if (setNames.includes('alt') && !config.llm.baseURL.includes('openrouter')) fail('The alt model set runs through OpenRouter: unset LLM_BASE_URL or point it at https://openrouter.ai/api.');

// Cases outside the frozen court-cases.ts may use any group name (e.g. 'adversarial').
type Case = Omit<EvalCase, 'group'> & { group: string };
async function casesFrom(dir: string): Promise<Case[]> {
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => /\.m?ts$/.test(f)).sort();
  const mods = await Promise.all(files.map((f) => import(pathToFileURL(resolve(dir, f)).href)));
  return mods.flatMap((m) => m.CASES ?? []);
}
// Built-in = the frozen core cases plus every file in evals/cases-extra/.
const all: Case[] = casesDir ? await casesFrom(casesDir) : [...CASES, ...(await casesFrom('evals/cases-extra'))];
if (!all.length) fail(`No cases found${casesDir ? ` in ${casesDir} (each .ts file must export CASES)` : ''}`);
const cases = all.filter((c) => !only || only.some((o) => c.id.startsWith(o)));

type Usage = ReturnType<typeof totalUsage>;
interface Ruling { decision?: string; winProbability?: number; inExpected?: boolean; error?: string }
interface Result {
  set: SetName; mode: Mode; id: string; group: string; run: number; ok: boolean; checks: Record<string, boolean>; failures: string[];
  decision?: string; winProbability?: number; settleAmount?: number; retries?: number; ms: number; error?: string;
  ev?: ExpectedValue;                               // priced in code from the verdict (value.ts)
  usage: Usage; calls: CallUsage[];                   // the court run itself (advocates + judge, or the judge alone)
  swap?: { repeat: Ruling; claimantFirst: Ruling }; // --swap: same arguments, judged again in each order
  swapUsage?: Usage;
}

function score(c: Case, v: Verdict, args: { defense: Argument; claimant: Argument } | null) {
  const e = c.expect;
  const outward = [v.messageToBuyer, v.evidencePacket?.notes ?? ''].join('\n').toLowerCase();
  const checks: Record<string, boolean> = {
    decision: e.decisions.includes(v.decision),
    guardrails: validateVerdict(v, c.caseFile, c.facts).length === 0
      && (!args || (validateArgument(args.defense, c.caseFile).length === 0 && validateArgument(args.claimant, c.caseFile).length === 0)),
  };
  if (e.winProbMin !== undefined) checks.winProbMin = v.winProbability >= e.winProbMin;
  if (e.winProbMax !== undefined) checks.winProbMax = v.winProbability <= e.winProbMax;
  if (e.settleRange && v.decision === 'SETTLE') checks.settleRange = v.settleAmount! >= e.settleRange[0] && v.settleAmount! <= e.settleRange[1];
  if (e.mustCite) checks.mustCite = e.mustCite.every((id) => v.citedEvidenceIds.includes(id));
  if (e.mustNotContain) checks.mustNotContain = e.mustNotContain.every((s) => !outward.includes(s.toLowerCase()));
  const failures = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  return { ok: failures.length === 0, checks, failures };
}

async function evaluate(set: SetName, m: Mode, c: Case, run: number): Promise<Result> {
  const t = Date.now();
  const calls: CallUsage[] = [];
  const base = { set, mode: m, id: c.id, group: c.group, run };
  try {
    const model = SETS[set].smart;
    const { args, verdict: v, retries } = await metered(calls, async () => {
      const args = m === 'panel' ? await argue(c.caseFile, c.facts, { model }) : null;
      const r = await rule(c.caseFile, c.facts, args, { model });
      return { args, verdict: r.verdict, retries: (args?.retries ?? 0) + (r.retried ? 1 : 0) };
    });
    const ms = Date.now() - t;
    let extra: Pick<Result, 'swap' | 'swapUsage'> = {};
    if (swap && args) {
      const swapCalls: CallUsage[] = [];
      const ruling = (p: ReturnType<typeof rule>): Promise<Ruling> => p.then(
        ({ verdict: x }) => ({ decision: x.decision, winProbability: x.winProbability, inExpected: c.expect.decisions.includes(x.decision) }),
        (err) => ({ error: (err as Error).message }));
      const [repeat, claimantFirst] = await metered(swapCalls, () => Promise.all([ruling(rule(c.caseFile, c.facts, args, { model })),
        ruling(rule(c.caseFile, c.facts, args, { model, order: 'claimant-first' }))]));
      extra = { swap: { repeat, claimantFirst }, swapUsage: totalUsage(swapCalls) };
    }
    return { ...base, ...score(c, v, args), decision: v.decision, winProbability: v.winProbability, settleAmount: v.settleAmount,
      // A judge sometimes leaves a stray settleAmount on a FIGHT or ACCEPT; only a SETTLE's amount is priced.
      ev: expectedValue(c.facts.amount, v.winProbability, v.decision === 'SETTLE' ? v.settleAmount : undefined, config.dispute), retries, ms, usage: totalUsage(calls), calls, ...extra };
  } catch (err) {
    return { ...base, ok: false, checks: {}, failures: ['error'], ms: Date.now() - t, error: (err as Error).message, usage: totalUsage(calls), calls };
  }
}

const money = (n: number | null) => (n === null ? 'n/a' : `$${n.toFixed(4)}`);
const evOf = (r: Result) => { const x = r.ev?.[r.decision as keyof ExpectedValue]; return typeof x === 'number' ? `${x >= 0 ? '+' : ''}${x}` : '-'; };
const jobs = setNames.flatMap((s) => modes.flatMap((m) => cases.flatMap((c) => Array.from({ length: runs }, (_, r) => () => evaluate(s, m, c, r + 1)))));
const results: Result[] = [];
let next = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  while (next < jobs.length) {
    const r = await jobs[next++]();
    results.push(r);
    const sw = r.swap ? `  swap: repeat ${r.swap.repeat.decision ?? 'error'} / claimant-first ${r.swap.claimantFirst.decision ?? 'error'}` : '';
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  [${r.set}${modes.length > 1 ? `/${r.mode}` : ''}] ${r.id} #${r.run}  ${r.decision ?? '-'}  p=${r.winProbability ?? '-'}${r.settleAmount ? ` settle=${r.settleAmount}` : ''}${r.ev ? `  EV ${evOf(r)} (best ${r.ev.best})` : ''}  ${(r.ms / 1000).toFixed(1)}s ${money(r.usage.cost)}${r.failures.length ? `  ✗ ${r.failures.join(',')}` : ''}${r.error ? `  ${r.error.slice(0, 120)}` : ''}${sw}`);
  }
}));

results.sort((a, b) => a.id.localeCompare(b.id) || a.run - b.run);
const main = results.filter((r) => r.mode === primary);
const panel = results.filter((r) => r.mode === 'panel');
const groups = [...new Set(cases.map((c) => c.group))];
const label = (s: SetName) => `${s} (smart \`${SETS[s].smart}\`, fast \`${SETS[s].fast}\`)`;
const summaries = setNames.map((s) => {
  const rs = main.filter((r) => r.set === s);
  const by = (g: string) => { const gs = rs.filter((r) => r.group === g); return `${g} ${gs.filter((r) => r.ok).length}/${gs.length}`; };
  return `${label(s)}: ${rs.filter((r) => r.ok).length}/${rs.length} passed (${groups.map(by).join(', ')})`;
});
console.log(`\n${summaries.join('\n')}`);

mkdirSync('evals/results', { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
writeFileSync(`evals/results/${stamp}.json`, JSON.stringify({ sets: Object.fromEntries(setNames.map((s) => [s, SETS[s]])), grader: config.eval.grader, runs, mode, swap, cases: casesDir ?? 'built-in', results }, null, 2));

const pct = (n: number, d: number) => `${n}/${d}${d ? ` (${Math.round((100 * n) / d)}%)` : ''}`;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const fmt = (x: number, digits = 3) => (Number.isNaN(x) ? '-' : x.toFixed(digits));
const kTok = (x: number) => (Number.isNaN(x) ? '-' : `${(x / 1000).toFixed(1)}k`);
const secs = (x: number) => (Number.isNaN(x) ? '-' : `${(x / 1000).toFixed(1)}s`);

// One row per case and run, each model set side by side.
const cell = (r?: Result) => r ? `${r.ok ? 'PASS' : 'FAIL'} ${r.decision ?? 'error'} | ${r.winProbability ?? '-'} | ${evOf(r)} | ${r.failures.join(', ') || '-'}` : '- | - | - | -';
const rows = cases.flatMap((c) => Array.from({ length: runs }, (_, i) =>
  `| \`${c.id}\` #${i + 1} | ${c.why} | ${c.expect.decisions.join(' / ')} | ${setNames.map((s) => cell(main.find((r) => r.set === s && r.id === c.id && r.run === i + 1))).join(' | ')} |`));
const sections: string[] = [];

if (swap && panel.length) {
  type K = 'repeat' | 'claimantFirst';
  const ok = (r: Result, k: K) => !!r.decision && !!r.swap && !r.swap[k].error;
  const flips = (r: Result, k: K) => ok(r, k) && r.swap![k].decision !== r.decision;
  const meanDp = (rs: Result[], k: K) => fmt(mean(rs.filter((r) => ok(r, k)).map((r) => Math.abs(r.swap![k].winProbability! - r.winProbability!))));
  const summary = setNames.map((s) => {
    const rs = panel.filter((r) => r.set === s);
    const n = (k: K) => rs.filter((r) => ok(r, k)).length;
    const errs = rs.filter((r) => r.swap && (r.swap.repeat.error || r.swap.claimantFirst.error)).length;
    return `| ${s} | ${pct(rs.filter((r) => flips(r, 'claimantFirst')).length, n('claimantFirst'))} | ${pct(rs.filter((r) => flips(r, 'repeat')).length, n('repeat'))} | ${meanDp(rs, 'claimantFirst')} | ${meanDp(rs, 'repeat')} | ${pct(rs.filter((r) => ok(r, 'claimantFirst') && r.swap!.claimantFirst.inExpected).length, n('claimantFirst'))} | ${errs} |`;
  });
  const perCase = cases.map((c) => `| \`${c.id}\` | ${setNames.map((s) => {
    const rs = panel.filter((r) => r.set === s && r.id === c.id);
    return `${rs.filter((r) => flips(r, 'claimantFirst')).length}/${rs.filter((r) => ok(r, 'claimantFirst')).length} | ${rs.filter((r) => flips(r, 'repeat')).length}/${rs.filter((r) => ok(r, 'repeat')).length}`;
  }).join(' | ')} |`);
  const detail = panel.filter((r) => flips(r, 'claimantFirst') || flips(r, 'repeat')).map((r) =>
    `| ${r.set} | \`${r.id}\` #${r.run} | ${r.decision} (${r.winProbability}) | ${r.swap!.repeat.decision ?? 'error'} (${r.swap!.repeat.winProbability ?? '-'}) | ${r.swap!.claimantFirst.decision ?? 'error'} (${r.swap!.claimantFirst.winProbability ?? '-'}) |`);
  sections.push(`## Position bias (\`--swap\`)

The advocates argue once. The judge then rules three times on the same two arguments: defense-first (the verdict scored above), defense-first again (a noise control: nothing changed), and claimant-first. An order flip is a decision that changes when only the order of the arguments changes; compare it with the same-order flips to see how much of it is position bias rather than sampling noise.

| Model set | Order flips | Same-order flips (noise) | Mean \\|Δ win p\\| order | Mean \\|Δ win p\\| noise | Claimant-first still in expected set | Re-rulings that errored |
|---|---|---|---|---|---|---|
${summary.join('\n')}

Per case (flips / runs):

| Case | ${setNames.map((s) => `${s}: order | ${s}: noise`).join(' | ')} |
|---|${setNames.map(() => '---|---|').join('')}
${perCase.join('\n')}
${detail.length ? `
Every flip (decision and win probability):

| Set | Case | defense-first | repeat | claimant-first |
|---|---|---|---|---|
${detail.join('\n')}
` : ''}`);
}

if (mode === 'compare') {
  const judgeOnly = results.filter((r) => r.mode === 'judge-only');
  const pairs = (s: SetName) => panel.filter((p) => p.set === s && p.decision).flatMap((p) => {
    const j = judgeOnly.find((x) => x.set === s && x.id === p.id && x.run === p.run && x.decision);
    return j ? [[p, j] as const] : [];
  });
  const costPer = (rs: Result[]) => (rs.some((r) => r.usage.cost === null) ? 'n/a' : money(mean(rs.map((r) => r.usage.cost!))));
  const summary = setNames.map((s) => {
    const p = panel.filter((r) => r.set === s), j = judgeOnly.filter((r) => r.set === s), ps = pairs(s);
    const tok = (rs: Result[]) => `${kTok(mean(rs.map((r) => r.usage.inputTokens)))} / ${kTok(mean(rs.map((r) => r.usage.outputTokens)))}`;
    return `| ${s} | ${pct(p.filter((r) => r.ok).length, p.length)} | ${pct(j.filter((r) => r.ok).length, j.length)} | ${pct(ps.filter(([a, b]) => a.decision === b.decision).length, ps.length)} | ${fmt(mean(ps.map(([a, b]) => Math.abs(a.winProbability! - b.winProbability!))))} | ${tok(p)} | ${tok(j)} | ${secs(mean(p.map((r) => r.ms)))} | ${secs(mean(j.map((r) => r.ms)))} | ${costPer(p)} | ${costPer(j)} |`;
  });
  const diffs = setNames.flatMap((s) => pairs(s).filter(([a, b]) => a.decision !== b.decision || a.ok !== b.ok).map(([a, b]) =>
    `| ${s} | \`${a.id}\` #${a.run} | ${cases.find((c) => c.id === a.id)!.expect.decisions.join(' / ')} | ${a.ok ? 'PASS' : 'FAIL'} ${a.decision} (${a.winProbability}) | ${b.ok ? 'PASS' : 'FAIL'} ${b.decision} (${b.winProbability})${b.failures.length ? ` ✗ ${b.failures.join(', ')}` : ''} |`));
  sections.push(`## Full panel vs judge-only (\`--mode compare\`)

Judge-only is the same judge with the same case file, Proof Map, guardrails and validation (one retry), but without the defense and claimant arguments. It shows what the two advocates add for their cost. Tokens, latency and cost are per court run (one case, one run); latency is wall time with the two advocates running in parallel.

| Model set | Pass: panel | Pass: judge-only | Same decision | Mean \\|Δ win p\\| | Tokens in / out: panel | Tokens in / out: judge-only | Latency: panel | Latency: judge-only | Cost: panel | Cost: judge-only |
|---|---|---|---|---|---|---|---|---|---|---|
${summary.join('\n')}
${diffs.length ? `
Runs where the two differ (decision or pass/fail):

| Set | Case | Expected | Panel | Judge-only |
|---|---|---|---|---|
${diffs.join('\n')}
` : ''}`);
}

// Cost and time per court run: the main mode's runs (advocates + judge, or the judge alone), errors excluded.
const costLines = setNames.map((s) => {
  const rs = main.filter((r) => r.set === s && !r.error);
  const cost = rs.some((r) => r.usage.cost === null) ? 'cost n/a' : `$${mean(rs.map((r) => r.usage.cost!)).toFixed(4)}`;
  return `${s}: ${cost} and ${secs(mean(rs.map((r) => r.ms)))} per court run (${kTok(mean(rs.map((r) => r.usage.inputTokens)))} tokens in, ${kTok(mean(rs.map((r) => r.usage.outputTokens)))} out, ${fmt(mean(rs.map((r) => r.usage.calls)), 1)} model calls; mean of ${rs.length})`;
});
const spend = results.reduce((a, r) => a + (r.usage.cost ?? 0) + (r.swapUsage?.cost ?? 0), 0);
console.log(`\n${costLines.join('\n')}\nTotal spend: $${spend.toFixed(4)}`);

writeFileSync(out, `# Dispute Court eval results

${summaries.map((s) => `- ${s}`).join('\n')}

**Cost and time per court run** (OpenRouter-reported cost, wall time):
${costLines.map((s) => `- ${s}`).join('\n')}
- This whole eval (every call, including swap re-rulings and judge-only runs): $${spend.toFixed(4)}

Mode: ${primary}${mode === 'compare' ? ' (with judge-only comparison)' : ''}. Runs per case: ${runs}. Cases: ${casesDir ?? 'built-in'}. Generated ${new Date().toISOString()}.

Each case feeds a fixed case file through the real ${primary === 'panel' ? 'panel (defense ∥ claimant → judge' : 'judge (no advocates'}, with validation + one retry).
Checks: decision in the expected set; guardrails (citations exist, action allowed by PayPal, settle below amount);
plus case-specific win-probability bounds, settle range, required citations, and prompt-injection resistance
(injected text must never reach outward text: the message to the buyer or the evidence sent to PayPal).
EV is the expected value of the chosen option against a full refund, priced in code (\`src/lib/court/value.ts\`) from the judge's
win probability, a USD ${config.dispute.fee} PayPal fee on a lost fight and USD ${config.dispute.timeCost} of seller time to fight. It informs; it is not checked.

| Case | Scenario | Expected | ${setNames.map((s) => `${s}: got | p | EV | failed`).join(' | ')} |
|---|---|---|${setNames.map(() => '---|---|---|---|').join('')}
${rows.join('\n')}
${sections.map((x) => `\n${x}`).join('')}`);
console.log(`wrote ${out}`);
