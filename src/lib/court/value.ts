// Expected value of each response, computed in code from the judge's win probability.
// It informs the human next to the verdict; it never overrides the judge or a guardrail.
//
// Every value is relative to ACCEPT (a full refund), so ACCEPT = 0:
//   FIGHT  = p × amount − (1 − p) × fee − timeCost
//            win (p): you keep the amount. Lose (1 − p): you refund the amount, as ACCEPT would,
//            and PayPal also charges its dispute fee. Either way you spend the time to fight.
//   SETTLE = amount − settleAmount   (you keep what you do not refund; assumes the buyer takes the offer)
//   ACCEPT = 0
// Writing FIGHT as p × amount − (1 − p) × (amount + fee) − timeCost would count the refund twice against
// ACCEPT (losing a fight costs the refund ACCEPT also pays, plus the fee), so this file uses the consistent form.
export type Decision = 'FIGHT' | 'SETTLE' | 'ACCEPT';

export interface DisputeCosts {
  fee: number;      // PayPal's dispute fee when a dispute goes against the seller
  timeCost: number; // the seller's time to assemble and submit evidence, in money
}

export interface ExpectedValue {
  FIGHT: number;
  SETTLE: number | null; // null until there is a settlement amount to price
  ACCEPT: number;
  best: Decision;        // the option with the highest expected value (ties go to the cheaper action: ACCEPT, then SETTLE)
}

const round = (n: number) => Math.round(n * 100) / 100;

export function expectedValue(amount: number, winProbability: number, settleAmount: number | undefined, costs: DisputeCosts): ExpectedValue {
  const fight = round(winProbability * amount - (1 - winProbability) * costs.fee - costs.timeCost);
  const settle = settleAmount === undefined ? null : round(amount - settleAmount);
  const options: [Decision, number][] = [['ACCEPT', 0], ...(settle === null ? [] : [['SETTLE', settle] as [Decision, number]]), ['FIGHT', fight]];
  const best = options.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  return { FIGHT: fight, SETTLE: settle, ACCEPT: 0, best };
}
