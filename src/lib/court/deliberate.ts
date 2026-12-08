// Arguments + ruling, shared by the live court (run.ts) and the offline evals.
import { advocate, judge, type Order } from './agents';
import { validateArgument, validateVerdict } from './guardrails';
import type { Argument, CaseFile, DisputeFacts, Verdict } from './schemas';

/** Run once, validate, and retry exactly once with the problems as feedback. */
export async function validated<T>(make: (feedback?: string) => Promise<T>, check: (t: T) => string[]) {
  const first = await make();
  const problems = check(first);
  if (problems.length === 0) return { value: first, retried: false };
  const second = await make(problems.join('; '));
  const again = check(second);
  if (again.length) throw new Error(`Failed validation twice: ${again.join('; ')}`);
  return { value: second, retried: true };
}

export interface DeliberateHooks {
  onArgument?: (side: 'defense' | 'claimant', a: Argument) => void;
  onJudging?: () => void;
}

export interface DeliberateOptions extends DeliberateHooks {
  model?: string; // smart model for advocates and judge; defaults to config.llm.models.smart (evals pass another set)
  order?: Order;  // which argument the judge reads first; default defense-first (evals swap it to measure position bias)
}

/** Defense and claimant argue independently (in parallel) from the same case file. */
export async function argue(caseFile: CaseFile, facts: DisputeFacts, opts: DeliberateOptions = {}) {
  const [defense, claimant] = await Promise.all((['defense', 'claimant'] as const).map((side) =>
    validated((fb) => advocate(side, caseFile, facts, fb, opts.model), (a) => validateArgument(a, caseFile))
      .then((r) => { opts.onArgument?.(side, r.value); return r; })));
  return { defense: defense.value, claimant: claimant.value, retries: [defense.retried, claimant.retried].filter(Boolean).length };
}

/** The judge rules on both arguments (or, with args = null, on the case file alone), validated by the guardrails with one retry. */
export async function rule(caseFile: CaseFile, facts: DisputeFacts, args: { defense: Argument; claimant: Argument } | null, opts: DeliberateOptions = {}) {
  const verdict = await validated(
    (fb) => judge(caseFile, args, facts, fb, { model: opts.model, order: opts.order }),
    (v: Verdict) => validateVerdict(v, caseFile, facts));
  return { verdict: verdict.value, retried: verdict.retried };
}

export async function deliberate(caseFile: CaseFile, facts: DisputeFacts, opts: DeliberateOptions = {}) {
  const args = await argue(caseFile, facts, opts);
  opts.onJudging?.();
  const { verdict, retried } = await rule(caseFile, facts, args, opts);
  return { defense: args.defense, claimant: args.claimant, verdict, retries: args.retries + (retried ? 1 : 0) };
}
