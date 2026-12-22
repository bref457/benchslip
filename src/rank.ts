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
  state: 'winner' | 'incomplete' | 'none-passed' | 'tie';
  winner: string | null;
  reason: string;
}

/** Cost differences below this share are treated as equal; then time decides. */
export const COST_MARGIN = 0.1;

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

export function decide(all: VariantSummary[]): Verdict {
  const missing = all.reduce((n, v) => n + v.planned - v.valid, 0);
  if (missing > 0) {
    return { state: 'incomplete', winner: null, reason: `${missing} of ${all.reduce((n, v) => n + v.planned, 0)} runs are missing or invalid.` };
  }
  const eligible = all.filter((v) => v.passed > 0 && !v.protectedTouched);
  if (eligible.length === 0) {
    const touched = all.some((v) => v.protectedTouched);
    return { state: 'none-passed', winner: null, reason: touched ? 'No variant passed all checks without changing protected paths.' : 'No variant passed all checks.' };
  }
  const rate = Math.max(...eligible.map((v) => v.passRate));
  const best = eligible.filter((v) => v.passRate === rate);
  const won = (v: VariantSummary, reason: string): Verdict => ({ state: 'winner', winner: v.variant.name, reason });
  if (best.length === 1) {
    return won(best[0]!, eligible.length === 1 ? 'The only variant that qualified: all checks passed, protected paths untouched.' : 'It passed all checks more often than the others.');
  }

  let close = best;
  let why = 'Cost was not available for every variant, so time decided.';
  if (best.every((v) => v.cost)) {
    const sorted = [...best].sort((a, b) => a.cost!.median - b.cost!.median);
    const cheapest = sorted[0]!;
    close = sorted.filter((v) => v.cost!.median < cheapest.cost!.median * (1 + COST_MARGIN) || v.cost!.median === cheapest.cost!.median);
    if (close.length === 1) {
      const less = Math.round((1 - cheapest.cost!.median / sorted[1]!.cost!.median) * 100);
      return won(cheapest, `It passed the checks as often as ${sorted[1]!.variant.name}, at ${less}% lower estimated cost.`);
    }
    why = 'Costs were within 10% of each other, so time decided.';
  }
  const byTime = [...close].sort((a, b) => a.time!.median - b.time!.median);
  if (byTime[0]!.time!.median === byTime[1]!.time!.median) {
    return { state: 'tie', winner: null, reason: 'The leading variants are level on checks, cost and time.' };
  }
  return won(byTime[0]!, why);
}
