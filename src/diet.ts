import type { Config } from './config.js';
import { UserError } from './errors.js';
import type { VariantSummary } from './rank.js';
import { loadedFrom, SETUP_GROUPS, type Installed, type Loaded, type SetupGroup } from './setup.js';
import { balancedRepeats, planRuns, type Comparison } from './store.js';

export const FULL = 'full';

/** A saving below this share does not count as clear. Set before the first test, see the README. */
export const CLEAR_SAVING = 0.15;

export function parseGroups(only: string | undefined): SetupGroup[] {
  if (only === undefined) return [...SETUP_GROUPS];
  const names = only.split(',').map((s) => s.trim()).filter(Boolean);
  const unknown = names.filter((n) => !(SETUP_GROUPS as readonly string[]).includes(n));
  if (unknown.length || !names.length) throw new UserError(`--only needs one or more of ${SETUP_GROUPS.join(', ')}, separated by commas.`);
  return SETUP_GROUPS.filter((g) => names.includes(g));
}

/** Turns a normal config into a comparison of the full setup with the same setup minus one group each. */
export function dietConfig(config: Config, wanted: SetupGroup[], installed: Installed): Config {
  const base = config.variants.find((v) => {
    const p = config.ruleProfiles[v.rules]!;
    return p.inherit && p.without.length === 0;
  });
  if (!base) throw new UserError('"diet" needs a variant with your full setup: a rule profile with "inherit": true and nothing in "without".');
  // Whether there are connectors shows only the first run.
  const groups = wanted.filter((g) => g === 'connectors' || (g === 'plugins' ? installed.plugins : installed.mcpServers).length > 0);
  if (!groups.length) throw new UserError(`Nothing to leave out: no active ${wanted.join(' or ')} found. Nothing was started.`);
  const profile = config.ruleProfiles[base.rules]!;
  const names = [FULL, ...groups.map((g) => `without-${g}`)];
  return {
    ...config,
    repeats: balancedRepeats(names.length),
    ruleProfiles: Object.fromEntries(names.map((name, i) => [name, { ...profile, without: i ? [groups[i - 1]!] : [] }])),
    variants: names.map((name) => ({ name, model: base.model, effort: base.effort, rules: name })),
  };
}

/** The group a variant of a diet leaves out, or null for the full setup. */
export function groupOf(c: Pick<Comparison, 'config'>, variant: string): SetupGroup | null {
  const v = c.config.variants.find((x) => x.name === variant);
  return (v && c.config.ruleProfiles[v.rules]?.without?.[0]) ?? null;
}

/**
 * Removes variants whose group the full setup did not load, before their first run, and plans the runs again.
 * Returns the groups it removed.
 */
export function dropEmptyGroups(c: Comparison, full: Loaded): SetupGroup[] {
  const empty = c.config.variants.flatMap((v) => {
    const group = groupOf(c, v.name);
    return group && loadedFrom(group, full).length === 0 ? [group] : [];
  });
  if (!empty.length) return [];
  const variants = c.config.variants.filter((v) => !empty.includes(groupOf(c, v.name)!));
  if (variants.length < 2) throw new UserError(`Stopped after the first run: your setup loaded no ${empty.join(' or ')}, so there is nothing to leave out.`);
  c.config = { ...c.config, variants, repeats: balancedRepeats(variants.length) };
  c.runs = planRuns(c.config);
  return empty;
}

export interface GroupResult {
  group: SetupGroup;
  variant: string;
  /** clear: leave it out. not-clear: no reason to act. keep: worse without it. unknown: no judgement possible. */
  state: 'clear' | 'not-clear' | 'keep' | 'unknown';
  text: string;
}

export interface DietVerdict {
  state: 'done' | 'incomplete' | 'none-passed';
  headline: string;
  reason: string;
  groups: GroupResult[];
}

export function judgeDiet(c: Pick<Comparison, 'config'>, all: VariantSummary[]): DietVerdict {
  const none = (state: DietVerdict['state'], reason: string): DietVerdict => ({ state, headline: 'No result', reason, groups: [] });
  const planned = all.reduce((n, v) => n + v.planned, 0);
  const missing = planned - all.reduce((n, v) => n + v.valid, 0);
  if (missing > 0) return none('incomplete', `${missing} of ${planned} runs are missing or invalid.`);
  const full = all.find((v) => v.variant.name === FULL)!;
  if (full.passed === 0) return none('none-passed', 'The full setup never passed all checks, so there is nothing to compare with.');
  const groups = all.flatMap((v) => {
    const group = groupOf(c, v.variant.name);
    return group ? [{ group, variant: v.variant.name, ...judge(full, v) }] : [];
  });
  const clear = groups.filter((g) => g.state === 'clear').map((g) => g.group);
  return {
    state: 'done',
    headline: clear.length ? `Leave out for tasks like this: ${clear.join(', ')}` : 'Nothing clear to leave out',
    reason: clear.length > 1 ? 'Each group was left out on its own. Leaving out several at once was not measured.' : 'Each group was compared with the full setup.',
    groups,
  };
}

function judge(full: VariantSummary, v: VariantSummary): Pick<GroupResult, 'state' | 'text'> {
  if ([full, v].some((s) => !loadedTheSame(s))) return { state: 'unknown', text: 'no judgement, the setup was not the same in every run' };
  if (v.passRate < full.passRate) return { state: 'keep', text: `keep, passed ${v.passed}/${v.valid} without and ${full.passed}/${full.valid} with` };
  if (!full.cost || !v.cost || full.cost.median <= 0) return { state: 'unknown', text: 'no judgement, cost was not available for every run' };
  const saved = 1 - v.cost.median / full.cost.median;
  const apart = v.cost.max < full.cost.min;
  if (saved >= CLEAR_SAVING && apart) return { state: 'clear', text: `${Math.round(saved * 100)}% cheaper without, clear saving` };
  if (saved < 0.01) return { state: 'not-clear', text: saved > -0.01 ? 'about the same cost without' : `${Math.round(-saved * 100)}% more expensive without` };
  const why = saved < CLEAR_SAVING ? `below the ${CLEAR_SAVING * 100}% line` : 'the costs of single runs overlap';
  // 14.8% must not read like the 15% it missed.
  const percent = saved < CLEAR_SAVING ? Math.min(Math.round(saved * 100), CLEAR_SAVING * 100 - 1) : Math.round(saved * 100);
  return { state: 'not-clear', text: `${percent}% cheaper without, not clear: ${why}` };
}

function loadedTheSame(s: VariantSummary): boolean {
  const seen = s.slips.filter((x) => x.valid).map(({ agent: { loaded: l } }) => JSON.stringify(l && [l.skills, [...l.plugins].sort(), [...l.mcpServers].sort()]));
  return new Set(seen).size === 1;
}
