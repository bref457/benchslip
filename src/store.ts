import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { CheckResult } from './checks.js';
import type { Config } from './config.js';
import { UserError } from './errors.js';
import type { ResolvedProfile } from './rules.js';
import type { Slip } from './slip.js';

export interface PlannedRun {
  runId: string;
  variant: string;
}

/** Everything a comparison needs, frozen at its start, so that --resume compares like with like. */
export interface Comparison {
  schema: 1;
  id: string;
  createdAt: string;
  benchslipVersion: string;
  repo: { root: string; name: string; startCommit: string };
  config: Config;
  profiles: Record<string, ResolvedProfile>;
  runs: PlannedRun[];
  simulated: boolean;
  /** true for "benchslip diet": the report judges each group against the full setup instead of naming a winner. */
  diet?: boolean;
  /** Checks on the untouched start commit. */
  baseline: CheckResult[];
}

export function benchslipHome(): string {
  return process.env['BENCHSLIP_HOME'] || join(homedir(), '.benchslip');
}

export function repoFolder(root: string): string {
  const id = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 8);
  return join(benchslipHome(), `${basename(root).replace(/[^A-Za-z0-9._-]/g, '_') || 'repo'}-${id}`);
}

export function newId(now = new Date()): string {
  return `${now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}-${randomBytes(2).toString('hex')}`;
}

/**
 * Variants alternate instead of running in blocks, so that a slow hour does not hit only one of them.
 * Each round starts one variant later (abc, bca, cab), because a run can profit from the prompt cache
 * that earlier runs filled. A fixed order would always favour the same variant.
 */
export function planRuns(config: Pick<Config, 'variants' | 'repeats'>): PlannedRun[] {
  const { variants, repeats } = config;
  const runs: PlannedRun[] = [];
  for (let round = 0; round < repeats; round++) {
    for (let i = 0; i < variants.length; i++) {
      const { name } = variants[(round + i) % variants.length]!;
      runs.push({ runId: `${name}-${round + 1}`, variant: name });
    }
  }
  return runs;
}

/** At least 3, and a multiple of the number of variants, so that the order is balanced. */
export function balancedRepeats(variants: number): number {
  return variants * Math.ceil(3 / variants);
}

/** true if every variant ran equally often at every position. Judged by the stored plan, not by the settings. */
export function isOrderBalanced(c: Pick<Comparison, 'runs' | 'config'>): boolean {
  const size = c.config.variants.length;
  const seen = new Map<string, number>();
  c.runs.forEach((r, i) => {
    const key = `${r.variant}@${i % size}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  });
  return seen.size === size * size && new Set(seen.values()).size === 1;
}

export function writeJson(path: string, value: unknown): void {
  writeFileSync(`${path}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

export function saveComparison(dir: string, c: Comparison): void {
  mkdirSync(join(dir, 'slips'), { recursive: true });
  mkdirSync(join(dir, 'work'), { recursive: true });
  writeJson(join(dir, 'comparison.json'), c);
}

/** Finds a comparison by id, or the latest one of this repository. */
export function findComparison(root: string, id?: string): { dir: string; comparison: Comparison } {
  const base = repoFolder(root);
  const ids = existsSync(base) ? readdirSync(base).filter((d) => existsSync(join(base, d, 'comparison.json'))).sort() : [];
  const chosen = id ?? ids.at(-1);
  if (!chosen) throw new UserError('No comparison found for this repository. Start one with "benchslip run".');
  if (!ids.includes(chosen)) throw new UserError(`Comparison "${chosen}" not found. Available: ${ids.join(', ') || 'none'}`);
  const dir = join(base, chosen);
  return { dir, comparison: JSON.parse(readFileSync(join(dir, 'comparison.json'), 'utf8')) as Comparison };
}

/** For each planned run: the latest valid slip, otherwise the latest one, otherwise null. `costs` covers every attempt, repeated ones too. */
export function loadSlips(dir: string, c: Comparison): Map<string, { slip: Slip | null; attempts: number; costs: (number | null)[] }> {
  const folder = join(dir, 'slips');
  const all = existsSync(folder)
    ? readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(folder, f), 'utf8')) as Slip)
    : [];
  return new Map(
    c.runs.map(({ runId }) => {
      const mine = all.filter((s) => s.runId === runId).sort((a, b) => a.attempt - b.attempt);
      return [runId, { slip: mine.filter((s) => s.valid).at(-1) ?? mine.at(-1) ?? null, attempts: mine.at(-1)?.attempt ?? 0, costs: mine.map((s) => s.agent.costUsd) }];
    }),
  );
}
