import { z } from 'zod/v4';

// The one supported contract type: fixed-price milestone SOW (+ optional retainer).
export const Milestone = z.object({
  id: z.string().describe('m0, m1, ... ; m0 is the deposit if there is one'),
  name: z.string(),
  deliverable: z.string(),
  amount: z.number().positive().describe('Absolute amount in contract currency'),
  trigger: z.enum(['on_sign', 'on_delivery', 'date']),
  dueDate: z.string().optional().describe('ISO date, for trigger=date or a target delivery date'),
  netDays: z.number().int().min(0).describe('Invoice payment terms in days after sending'),
});

export const Contract = z.object({
  title: z.string(),
  currency: z.string().length(3),
  freelancer: z.object({ name: z.string(), email: z.string() }),
  client: z.object({ name: z.string(), email: z.string(), company: z.string().optional() }),
  totalPrice: z.number().positive(),
  milestones: z.array(Milestone).min(1),
  earlyPayDiscount: z.object({ pct: z.number().positive(), withinDays: z.number().int().positive() }).optional(),
  lateFee: z.object({ pctPerMonth: z.number().positive(), graceDays: z.number().int().min(0) }).optional(),
  retainer: z.object({ amount: z.number().positive(), startDate: z.string() }).optional().describe('Monthly retainer'),
  scope: z.object({ deliverables: z.array(z.string()), outOfScope: z.array(z.string()) }),
  changeOrderRate: z.number().positive().optional().describe('Hourly rate for out-of-scope work'),
  repo: z.string().optional().describe('GitHub owner/name where the work is delivered, if mentioned'),
  signedAt: z.string().describe('ISO date'),
});
export type Contract = z.infer<typeof Contract>;
export type Milestone = z.infer<typeof Milestone>;

/** Deterministic sanity checks the LLM extraction must pass. */
export function contractProblems(c: Contract): string[] {
  const problems: string[] = [];
  const sum = c.milestones.reduce((s, m) => s + m.amount, 0);
  if (Math.abs(sum - c.totalPrice) > 0.01) problems.push(`milestones sum to ${sum}, total price is ${c.totalPrice}`);
  const ids = new Set(c.milestones.map((m) => m.id));
  if (ids.size !== c.milestones.length) problems.push('milestone ids are not unique');
  return problems;
}
