import type { VariantConfig } from './config.js';
import type { Slip } from './slip.js';

export interface VariantSummary {
  variant: VariantConfig;
  /** The latest valid slip per planned run; otherwise the latest invalid one. */
  slips: Slip[];
  planned: number;
  valid: number;
  passed: number;
  passRate: number;
  protectedTouched: boolean;
  cost: Stat | null;
  time: Stat | null;
}

export interface Stat {
  median: number;
  min: number;
  max: number;
}

export interface Verdict {
  state: 'winner' | 'incomplete' | 'none-passed' | 'one-run' | 'unclear';
  winner: string | null;
  reason: string;
}

/** A saving below this share does not count as clear. Set before the first diet, see the README. */
export const CLEAR_SAVING = 0.15;

/** A higher pass rate counts only if chance alone would produce such a gap in at most this share of cases. */
export const MAX_CHANCE = 0.05;

export function stat(values: number[]): Stat | null {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return { median: v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2, min: v[0]!, max: v.at(-1)! };
}

export function summarize(variant: VariantConfig, slips: Slip[], planned: number): VariantSummary {
  const valid = slips.filter((s) => s.valid);
  const passed = valid.filter((s) => s.passed).length;
  const costs = valid.map((s) => s.agent.costUsd);
  return {
    variant,
    slips,
    planned,
    valid: valid.length,
    passed,
    passRate: valid.length ? passed / valid.length : 0,
    protectedTouched: valid.some((s) => s.protectedChanges.length > 0),
    // A median over some of the runs would look more certain than it is.
    cost: costs.every((c) => c !== null) ? stat(costs as number[]) : null,
    time: stat(valid.map((s) => s.agent.durationMs)),
  };
}

/** How much cheaper `a` was than `b`, or null without comparable costs. Clear needs both a big enough median and separate ranges. */
export function saving(a: VariantSummary, b: VariantSummary): { share: number; clear: boolean } | null {
  if (!a.cost || !b.cost || b.cost.median <= 0) return null;
  const share = 1 - a.cost.median / b.cost.median;
  return { share, clear: share >= CLEAR_SAVING && a.cost.max < b.cost.min };
}

/**
 * true if `a` passed so much more often than `b` that chance is an unlikely explanation. One-sided Fisher's exact test:
 * with the same number of passes overall, how often would `a` get at least this many of them by luck?
 */
export function passedClearlyMore(a: VariantSummary, b: VariantSummary): boolean {
  if (a.passRate <= b.passRate) return false;
  const passes = a.passed + b.passed;
  let asGood = 0;
  for (let k = a.passed; k <= Math.min(a.valid, passes); k++) asGood += choose(a.valid, k) * choose(b.valid, passes - k);
  return asGood / choose(a.valid + b.valid, passes) <= MAX_CHANCE;
}

function choose(n: number, k: number): number {
  let r = k > n ? 0 : 1;
  for (let i = 1; i <= k && r; i++) r = (r * (n - k + i)) / i;
  return r;
}

const score = (v: VariantSummary) => `${v.passed}/${v.valid}`;

/**
 * A winner has to beat every other variant: it passed clearly more often, or at least as often at a clearly lower cost.
 * Time is shown in the report, but never decides.
 */
export function decide(all: VariantSummary[]): Verdict {
  const no = (state: Verdict['state'], reason: string): Verdict => ({ state, winner: null, reason });
  const planned = all.reduce((n, v) => n + v.planned, 0);
  const missing = planned - all.reduce((n, v) => n + v.valid, 0);
  if (missing > 0) return no('incomplete', `${missing} of ${planned} runs are missing or invalid.`);

  const ranked = [...all].sort((a, b) => b.passRate - a.passRate || (cheaper(a, b) ? -1 : cheaper(b, a) ? 1 : 0));
  const best = ranked.find((v) => v.passed > 0 && !v.protectedTouched);
  if (!best) return no('none-passed', all.some((v) => v.protectedTouched) ? 'No variant passed all checks without changing protected paths.' : 'No variant passed all checks.');
  if (all.some((v) => v.planned === 1)) return no('one-run', 'One run per variant is not enough to name a winner. Look at the numbers as a first impression.');

  const rivals = ranked.filter((v) => v !== best);
  const byRate = rivals.filter((v) => passedClearlyMore(best, v));
  const byCost = rivals.filter((v) => !byRate.includes(v) && best.passRate >= v.passRate && saving(best, v)?.clear);
  const open = rivals.find((v) => !byRate.includes(v) && !byCost.includes(v));
  if (open) return no('unclear', whyOpen(best, open));

  const more = `clearly more often than ${byRate.map((v) => v.variant.name).join(' and ')}`;
  if (!byCost.length) return { state: 'winner', winner: best.variant.name, reason: `It passed the checks ${more}.` };
  const closest = byCost.reduce((a, b) => (saving(best, b)!.share < saving(best, a)!.share ? b : a));
  const often = byCost.some((v) => v.passRate < best.passRate) ? 'at least as often as' : 'as often as';
  const less = Math.round(saving(best, closest)!.share * 100);
  return {
    state: 'winner',
    winner: best.variant.name,
    reason: `It passed the checks ${often} ${closest.variant.name}, at ${less}% lower estimated cost${byRate.length ? `, and ${more}` : ''}.`,
  };
}

const cheaper = (a: VariantSummary, b: VariantSummary) => (a.cost?.median ?? Infinity) < (b.cost?.median ?? Infinity);

/** Why the best variant does not clearly beat `other`. */
function whyOpen(best: VariantSummary, other: VariantSummary): string {
  const [a, b] = [best.variant.name, other.variant.name];
  if (other.passRate > best.passRate) return `${b} passed more often than ${a}, but changed protected paths and cannot win.`;
  const s = saving(best, other);
  const cost =
    !s ? 'cost was not available for every run'
    : s.share === 0 ? 'they cost the same'
    : s.share < 0 ? `${a} was not cheaper`
    : s.share < CLEAR_SAVING ? `the costs are less than ${CLEAR_SAVING * 100}% apart`
    : 'the costs of single runs overlap';
  return best.passRate === other.passRate
    ? `${a} and ${b} passed equally often, and ${cost}.`
    : `${a} passed ${score(best)} and ${b} ${score(other)}. With so few runs that can be chance, and ${cost}.`;
}
