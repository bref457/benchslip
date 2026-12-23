import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { UserError } from './errors.js';
import { isRulePath } from './rules.js';
import { SETUP_GROUPS, type SetupGroup } from './setup.js';

export const CONFIG_NAME = 'benchslip.config.json';
export const TASK_PLACEHOLDER = 'REPLACE ME';
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

export interface CheckConfig {
  name: string;
  command: string;
}

export interface RuleProfileConfig {
  /** true: everything the agent normally sees. false: only what this profile names. */
  inherit: boolean;
  /** Rule files of the repository to keep when `inherit` is false. */
  keep: string[];
  /** Rule files to write into the clone: target path -> text or source path. */
  files: Record<string, { text: string } | { from: string }>;
  /** Parts of the normal setup to leave out when `inherit` is true. */
  without: SetupGroup[];
}

export interface VariantConfig {
  name: string;
  model: string;
  effort: string | null;
  rules: string;
}

export interface Config {
  repo: string;
  startRef: string;
  task: { title: string; text: string };
  setup: string[];
  checks: CheckConfig[];
  protectedPaths: string[];
  allowedCommands: string[];
  limits: { maxCostUsdPerRun: number; timeoutMinutesPerRun: number; timeoutMinutesPerCommand: number };
  repeats: number;
  ruleProfiles: Record<string, RuleProfileConfig>;
  variants: VariantConfig[];
  report: { includeTaskText: boolean; includeRepoName: boolean };
}

export function loadConfig(path: string): Config {
  if (!existsSync(path)) throw new UserError(`No config found at ${path}. Run "benchslip init" first.`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new UserError(`${path} is not valid JSON: ${(e as Error).message}`);
  }
  return parseConfig(raw, dirname(resolve(path)));
}

export function parseConfig(raw: unknown, baseDir: string): Config {
  const problems: string[] = [];
  const root = new Reader(raw, '', problems);
  root.only(['version', 'repo', 'startRef', 'task', 'setup', 'checks', 'protectedPaths', 'allowedCommands', 'limits', 'repeats', 'ruleProfiles', 'variants', 'report']);
  if (root.value('version') !== 1) problems.push('version must be 1');

  const task = root.child('task');
  task.only(['title', 'text', 'file']);
  let text = task.str('text', '');
  const file = task.str('file', '');
  if (Boolean(text) === Boolean(file)) problems.push('task needs exactly one of "text" or "file"');
  if (file) {
    const p = resolve(baseDir, file);
    if (existsSync(p)) text = readFileSync(p, 'utf8');
    else problems.push(`task.file not found: ${file}`);
  }

  const limits = root.child('limits', true);
  limits.only(['maxCostUsdPerRun', 'timeoutMinutesPerRun', 'timeoutMinutesPerCommand']);

  const checks = root.list('checks').map((c) => {
    c.only(['name', 'command']);
    return { name: c.str('name'), command: c.str('command') };
  });
  if (checks.length === 0) problems.push('checks needs at least one entry: without checks there is nothing to compare');
  unique(checks.map((c) => c.name), 'checks', problems);

  const ruleProfiles: Record<string, RuleProfileConfig> = {};
  const profilesReader = root.child('ruleProfiles');
  for (const name of profilesReader.keys()) {
    const p = profilesReader.child(name);
    p.only(['inherit', 'keep', 'files', 'without']);
    const files: RuleProfileConfig['files'] = {};
    const filesReader = p.child('files', true);
    for (const target of filesReader.keys()) {
      const f = filesReader.child(target);
      f.only(['text', 'from']);
      const hasText = f.has('text');
      if (hasText === f.has('from')) problems.push(`${f.path} needs exactly one of "text" or "from"`);
      if (!isRulePath(target)) {
        problems.push(`${f.path}: a rule profile may only write CLAUDE.md, CLAUDE.local.md, AGENTS.md, .mcp.json or files below .claude/, inside the clone`);
      }
      files[target] = hasText ? { text: f.str('text', '') } : { from: resolve(baseDir, f.str('from')) };
    }
    const inherit = p.bool('inherit');
    const without = p.strings('without');
    if (without.some((g) => !(SETUP_GROUPS as readonly string[]).includes(g))) problems.push(`${p.path}.without may only contain ${SETUP_GROUPS.join(', ')}`);
    if (without.length && !inherit) problems.push(`${p.path}.without needs "inherit": true. Without it, none of these parts are loaded anyway`);
    ruleProfiles[name] = { inherit, keep: p.strings('keep'), files, without: SETUP_GROUPS.filter((g) => without.includes(g)) };
  }

  const variants = root.list('variants').map((v) => {
    v.only(['name', 'model', 'effort', 'rules']);
    const variant: VariantConfig = {
      name: v.str('name'),
      model: v.str('model'),
      effort: v.has('effort') ? v.str('effort') : null,
      rules: v.str('rules'),
    };
    if (variant.name && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(variant.name)) {
      problems.push(`${v.path}.name may only contain letters, digits, ".", "_" and "-"`);
    }
    if (variant.model.startsWith('-')) problems.push(`${v.path}.model must not start with "-"`);
    if (variant.effort !== null && !(EFFORTS as readonly string[]).includes(variant.effort)) {
      problems.push(`${v.path}.effort must be one of ${EFFORTS.join(', ')}`);
    }
    if (variant.rules && !Object.hasOwn(ruleProfiles, variant.rules)) {
      problems.push(`${v.path}.rules: unknown rule profile "${variant.rules}"`);
    }
    return variant;
  });
  if (variants.length < 2) problems.push('variants needs at least two entries to compare');
  unique(variants.map((v) => v.name.toLowerCase()), 'variants', problems);

  const report = root.child('report', true);
  report.only(['includeTaskText', 'includeRepoName']);

  const startRef = root.str('startRef', 'HEAD');
  if (startRef.startsWith('-')) problems.push('startRef must not start with "-"');
  const repeats = root.num('repeats', 1, 1, 20);
  if (!Number.isInteger(repeats)) problems.push('repeats must be a whole number');

  const config: Config = {
    repo: resolve(baseDir, root.str('repo', '.')),
    startRef,
    task: { title: task.str('title'), text },
    setup: root.strings('setup'),
    checks,
    protectedPaths: root.strings('protectedPaths'),
    allowedCommands: root.strings('allowedCommands'),
    limits: {
      maxCostUsdPerRun: limits.num('maxCostUsdPerRun', 5, 0.01, 1000),
      timeoutMinutesPerRun: limits.num('timeoutMinutesPerRun', 30, 0.01, 1440),
      timeoutMinutesPerCommand: limits.num('timeoutMinutesPerCommand', 10, 0.01, 1440),
    },
    repeats,
    ruleProfiles,
    variants,
    report: { includeTaskText: report.bool('includeTaskText', false), includeRepoName: report.bool('includeRepoName', true) },
  };
  if (problems.length) throw new UserError(`The config has problems:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  return config;
}

function unique(names: string[], where: string, problems: string[]): void {
  const twice = names.filter((n, i) => n && names.indexOf(n) !== i);
  if (twice.length) problems.push(`${where}: duplicate name "${twice[0]}"`);
}

/** Reads typed values and collects every problem, so the user sees all of them at once. */
class Reader {
  private readonly obj: Record<string, unknown>;
  constructor(value: unknown, readonly path: string, private readonly problems: string[]) {
    const ok = typeof value === 'object' && value !== null && !Array.isArray(value);
    if (!ok) problems.push(`${path || 'config'} must be an object`);
    this.obj = ok ? (value as Record<string, unknown>) : {};
  }
  private at(key: string): string {
    return this.path ? `${this.path}.${key}` : key;
  }
  has(key: string): boolean {
    return Object.hasOwn(this.obj, key);
  }
  keys(): string[] {
    return Object.keys(this.obj);
  }
  value(key: string): unknown {
    return this.has(key) ? this.obj[key] : undefined;
  }
  only(known: string[]): void {
    for (const k of this.keys()) if (!known.includes(k)) this.problems.push(`unknown setting "${this.at(k)}"`);
  }
  str(key: string, fallback?: string): string {
    const v = this.value(key);
    if (v === undefined && fallback !== undefined) return fallback;
    if (typeof v === 'string' && (v.trim() || fallback !== undefined)) return v;
    this.problems.push(`${this.at(key)} must be a non-empty text`);
    return '';
  }
  bool(key: string, fallback?: boolean): boolean {
    const v = this.value(key) ?? fallback;
    if (typeof v !== 'boolean') this.problems.push(`${this.at(key)} must be true or false`);
    return v === true;
  }
  num(key: string, fallback: number, min: number, max: number): number {
    const v = this.value(key) ?? fallback;
    if (typeof v === 'number' && v >= min && v <= max) return v;
    this.problems.push(`${this.at(key)} must be a number from ${min} to ${max}`);
    return fallback;
  }
  strings(key: string): string[] {
    const v = this.value(key) ?? [];
    if (Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim())) return v as string[];
    this.problems.push(`${this.at(key)} must be a list of texts`);
    return [];
  }
  child(key: string, optional = false): Reader {
    const v = this.value(key);
    return new Reader(v === undefined && optional ? {} : v, this.at(key), this.problems);
  }
  list(key: string): Reader[] {
    const v = this.value(key);
    if (!Array.isArray(v)) {
      this.problems.push(`${this.at(key)} must be a list`);
      return [];
    }
    return v.map((x, i) => new Reader(x, `${this.at(key)}[${i}]`, this.problems));
  }
}
