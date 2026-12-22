import type { CheckConfig } from './config.js';
import { git } from './git.js';
import { matchesAny } from './glob.js';
import { plainEnd, runProcess } from './proc.js';
import type { ChangedFile, Workspace } from './workspace.js';

export interface CheckResult {
  name: string;
  command: string;
  exitCode: number | null;
  timedOut: boolean;
  passed: boolean;
  durationMs: number;
  /** The end of the output. */
  excerpt: string;
}

export async function runChecks(checks: CheckConfig[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  for (const c of checks) {
    const r = await runProcess({ command: c.command, cwd, env, timeoutMs });
    out.push({
      name: c.name,
      command: c.command,
      exitCode: r.exitCode,
      timedOut: r.timedOut,
      passed: r.exitCode === 0 && !r.timedOut && !r.spawnError,
      durationMs: r.durationMs,
      excerpt: r.spawnError ?? plainEnd(r.tail),
    });
  }
  return out;
}

/** Changed protected paths, plus npm scripts a check calls and the agent rewrote. */
export function protectedChanges(ws: Workspace, base: string, after: string, changes: ChangedFile[], patterns: string[], checks: CheckConfig[]): string[] {
  const hits = changes.filter((c) => matchesAny(c.path, patterns)).map((c) => c.path);
  const before = scriptsAt(ws, base);
  const now = scriptsAt(ws, after);
  for (const [name, value] of Object.entries(before)) {
    const base = name.replace(/^(pre|post)/, '');
    const used = checks.some((c) => c.command.split(/[\s;&|]+/).some((word) => word === name || word === base));
    if (used && now[name] !== value) hits.push(`package.json (script "${name}")`);
  }
  for (const name of Object.keys(now)) {
    // A new "pretest" would run as part of the check.
    const base = /^(?:pre|post)(.+)$/.exec(name)?.[1];
    if (base && !(name in before) && checks.some((c) => c.command.split(/[\s;&|]+/).includes(base))) hits.push(`package.json (script "${name}")`);
  }
  return hits;
}

function scriptsAt(ws: Workspace, tree: string): Record<string, string> {
  try {
    const scripts = JSON.parse(git(ws.clone, ['show', `${tree}:package.json`])).scripts;
    return scripts && typeof scripts === 'object' ? scripts : {};
  } catch {
    return {};
  }
}
