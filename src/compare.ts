import { createHash } from 'node:crypto';
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { protectedChanges, runChecks } from './checks.js';
import { blockPush, claudeVersion, runAgent, withoutLogins, type AgentOutcome, type ClaudeCommand } from './claude.js';
import { CONFIG_NAME, TASK_PLACEHOLDER, type Config } from './config.js';
import { UserError } from './errors.js';
import { dropEmptyGroups, FULL } from './diet.js';
import type { RepoState } from './git.js';
import { childEnv, runProcess, plainEnd } from './proc.js';
import { createRedactor, redactDeep } from './redact.js';
import { applyProfile, broadPermissions, resolveProfile, type AppliedRules } from './rules.js';
import { setupProblem, type Installed, type Loaded } from './setup.js';
import { duration, plural, slipMarkdown, usd, type Slip } from './slip.js';
import { loadSlips, newId, planRuns, repoFolder, saveComparison, writeJson, type Comparison, type PlannedRun } from './store.js';
import { VERSION } from './version.js';
import { changedFiles, commitBaseline, createWorkspace, isKept, keepWorkspace, patchBetween, removeWorkspace, snapshot, type Workspace } from './workspace.js';

type Log = (line: string) => void;

export function assertReady(config: Config): void {
  const text = JSON.stringify([config.task, config.checks]);
  if (text.includes(TASK_PLACEHOLDER)) throw new UserError(`${CONFIG_NAME} still contains "${TASK_PLACEHOLDER}". Fill in the task and the checks first.`);
}

/** Prepares a comparison and runs the checks once on the untouched start commit. No agent runs yet. */
export async function startComparison(config: Config, repo: RepoState, claude: ClaudeCommand, log: Log, setup: { installed: Installed | null; diet: boolean }): Promise<{ dir: string; comparison: Comparison }> {
  const profiles = Object.fromEntries(Object.entries(config.ruleProfiles).map(([name, p]) => [name, resolveProfile(name, p, setup.installed)]));
  const id = newId();
  const dir = join(repoFolder(repo.root), id);
  const comparison: Comparison = {
    schema: 1,
    id,
    createdAt: new Date().toISOString(),
    benchslipVersion: VERSION,
    repo: { root: repo.root, name: basename(repo.root), startCommit: repo.commit },
    config,
    profiles,
    runs: planRuns(config),
    simulated: claude.simulated,
    ...(setup.diet ? { diet: true } : {}),
    baseline: [],
  };

  log('Checking the start commit, without an agent ...');
  const ws = createWorkspace(join(dir, 'work', 'baseline'), repo.root, repo.commit);
  try {
    const failed = await runSetup(comparison, ws);
    if (failed) throw new UserError(`${failed}\nNo agent was started.`);
    const results = await runChecks(config.checks, ws.clone, checkEnv(comparison), minutes(config.limits.timeoutMinutesPerCommand));
    comparison.baseline = redactDeep(results, redactorFor(ws));
  } finally {
    cleanUp(ws, dir, log);
  }
  for (const c of comparison.baseline) log(`  ${c.passed ? 'pass' : 'fail'}  ${c.name}`);
  if (comparison.baseline.every((c) => c.passed)) {
    log('  Note: all checks already pass, so passing them later does not prove that the task was solved.');
  }
  saveComparison(dir, comparison);
  return { dir, comparison };
}

export interface RunOptions {
  claude: ClaudeCommand;
  keep: boolean;
  log: Log;
}

/** Runs everything that has no valid slip yet. Stops at the first invalid run. Returns true when complete. */
export async function runMissing(dir: string, c: Comparison, o: RunOptions): Promise<boolean> {
  if (c.simulated !== o.claude.simulated) throw new UserError('This comparison mixes a simulated and a real agent. Start a new one.');
  removeLeftovers(dir, o.log);
  const version = await claudeVersion(o.claude, dir);
  const slips = loadSlips(dir, c);
  const earlier = [...slips.values()].find((s) => s.slip?.valid)?.slip;
  if (earlier && earlier.claudeCodeVersion !== version) {
    o.log(`Warning: earlier runs used Claude Code ${earlier.claudeCodeVersion ?? 'unknown'}, now it is ${version ?? 'unknown'}.`);
  }
  // What the first run with the full setup loaded. Every other run of a diet is held against it.
  let full = c.diet ? (c.runs.map((r) => slips.get(r.runId)?.slip).find((s) => s?.valid && s.variant.name === FULL)?.agent.loaded ?? null) : null;
  if (full) trimDiet(dir, c, full, o.log);
  // Not a loop over a copy of the plan: a diet can drop variants after its first run.
  for (let i = 0; i < c.runs.length; i++) {
    const planned = c.runs[i]!;
    const known = slips.get(planned.runId);
    if (known?.slip?.valid) continue;
    o.log(`Run ${i + 1}/${c.runs.length}: ${planned.runId} ...`);
    const slip = await runOne(dir, c, planned, (known?.attempts ?? 0) + 1, version, full, o);
    o.log(`  ${describe(slip)}`);
    if (!slip.valid) {
      o.log(`  Stopped: ${slip.invalidReason}`);
      return false;
    }
    if (c.diet && !full) {
      full = slip.agent.loaded;
      if (full) trimDiet(dir, c, full, o.log);
    }
  }
  return true;
}

/** The first planned run has the full setup, so it stays first when the plan shrinks. */
function trimDiet(dir: string, c: Comparison, full: Loaded, log: Log): void {
  const dropped = dropEmptyGroups(c, full);
  if (!dropped.length) return;
  saveComparison(dir, c);
  log(`  Your setup loaded no ${dropped.join(' and no ')}, so there is nothing to leave out there. ${plural(c.runs.length, 'run')} in total now.`);
}

function describe(s: Slip): string {
  if (!s.valid) return `invalid, does not count${s.agent.costUsd === null ? '' : `, but used ${usd(s.agent.costUsd)} (estimate)`}`;
  const checks = `${s.checks.filter((c) => c.passed).length}/${s.checks.length} checks`;
  return `${s.passed ? 'passed' : 'not passed'}  ${checks}  ${usd(s.agent.costUsd)} (estimate)  ${duration(s.agent.durationMs)}`;
}

async function runOne(dir: string, c: Comparison, planned: PlannedRun, attempt: number, version: string | null, full: Loaded | null, o: RunOptions): Promise<Slip> {
  const { config } = c;
  const variant = config.variants.find((v) => v.name === planned.variant)!;
  const profile = c.profiles[variant.rules]!;
  // A neutral name: the agent sees this path and must not learn which variant it is.
  const workspaceId = createHash('sha256').update(`${c.id}/${planned.runId}/${attempt}`).digest('hex').slice(0, 10);
  const startedAt = new Date().toISOString();
  const ws = createWorkspace(join(dir, 'work', workspaceId), c.repo.root, c.repo.startCommit);
  try {
    const warnings: string[] = [];
    let applied: AppliedRules = { removed: [], written: [] };
    let agent: AgentOutcome = notStarted();
    let invalidReason = await runSetup(c, ws);
    let base = '';
    let after = '';
    let checks: Slip['checks'] = [];
    let checksStale = false;
    let wrongSetup = false;

    if (!invalidReason) {
      hideConfig(c, ws);
      applied = applyProfile(ws.clone, profile);
      base = commitBaseline(ws);
      agent = await runAgent({
        claude: o.claude,
        variant,
        inheritRules: profile.inherit,
        switches: profile.switches,
        taskText: config.task.text,
        clone: ws.clone,
        workDir: ws.dir,
        repoRoot: c.repo.root,
        allowedCommands: [...config.checks.map((k) => k.command), ...config.allowedCommands],
        maxCostUsd: config.limits.maxCostUsdPerRun,
        timeoutMs: minutes(config.limits.timeoutMinutesPerRun),
      });
      after = snapshot(ws, base);
      if (agent.status === 'account-limit') invalidReason = 'The account limit of Claude Code was reached.';
      if (agent.status === 'agent-error') invalidReason = `Claude Code reported an error: ${agent.error}`;
      if (!invalidReason && (c.diet || profile.without?.length)) {
        invalidReason = setupProblem(profile.without ?? [], agent.loaded, full);
        wrongSetup = invalidReason !== null;
      }
    }
    const files = base ? changedFiles(ws, base, after) : [];
    const touched = base ? protectedChanges(ws, base, after, files, config.protectedPaths, config.checks) : [];
    if (!invalidReason) {
      checks = await runChecks(config.checks, ws.clone, checkEnv(c), minutes(config.limits.timeoutMinutesPerCommand));
      // New files, such as a coverage report, are fine. A changed source file means earlier checks saw another state.
      const known = new Set(files.map((f) => f.path));
      const final = changedFiles(ws, after, snapshot(ws, base));
      checksStale = final.some((f) => f.status !== 'added' || known.has(f.path));
    }
    if (agent.loaded && !profile.inherit && (agent.loaded.plugins.length || agent.loaded.mcpServers.length)) {
      warnings.push(`Global setup was still loaded although the profile excludes it: ${[...agent.loaded.plugins, ...agent.loaded.mcpServers].join(', ')}`);
    }
    if (agent.deniedActions.length) warnings.push(`Denied: ${plural(agent.deniedActions.length, 'action')}. Add harmless commands to "allowedCommands" if the agent needs them.`);
    if (agent.status === 'completed' && agent.costUsd === null) warnings.push('Claude Code reported no cost.');

    const redact = redactorFor(ws);
    const slip: Slip = {
      schema: 1,
      benchslipVersion: VERSION,
      comparisonId: c.id,
      runId: planned.runId,
      attempt,
      simulated: c.simulated,
      startedAt,
      finishedAt: new Date().toISOString(),
      repo: { name: c.repo.name, path: redact(c.repo.root), startCommit: c.repo.startCommit },
      workspaceId,
      task: { title: redact(config.task.title), sha256: createHash('sha256').update(config.task.text).digest('hex'), text: redact(config.task.text) },
      variant: {
        name: variant.name,
        model: variant.model,
        requestedEffort: variant.effort,
        ruleProfile: variant.rules,
        ...(profile.without?.length ? { without: profile.without } : {}),
        globalRules: profile.inherit,
        broadPermissions: profile.inherit ? broadPermissions() : [],
        ruleFilesRemoved: applied.removed,
        ruleFilesWritten: applied.written,
      },
      claudeCodeVersion: version,
      limits: { maxCostUsd: config.limits.maxCostUsdPerRun, timeoutMinutes: config.limits.timeoutMinutesPerRun },
      valid: !invalidReason,
      invalidReason: invalidReason && redact(invalidReason),
      ...(wrongSetup ? { wrongSetup } : {}),
      passed: !invalidReason && agent.status === 'completed' && checks.every((k) => k.passed) && touched.length === 0,
      agent: redactDeep(agent, redact),
      changes: {
        files: redactDeep(files, redact),
        added: files.reduce((n, f) => n + (f.added ?? 0), 0),
        removed: files.reduce((n, f) => n + (f.removed ?? 0), 0),
      },
      protectedChanges: touched,
      checks: redactDeep(checks, redact),
      checksStale,
      warnings: warnings.map(redact),
    };
    const name = join(dir, 'slips', `${planned.runId}.${attempt}`);
    if (base) writeFileSync(`${name}.patch`, redact(patchBetween(ws, base, after)));
    writeFileSync(`${name}.md`, slipMarkdown(slip));
    writeJson(`${name}.json`, slip);
    return slip;
  } finally {
    if (o.keep) {
      keepWorkspace(ws);
      o.log(`  Clone kept: ${ws.clone}`);
    } else cleanUp(ws, dir, o.log);
  }
}

function notStarted(): AgentOutcome {
  return {
    status: 'agent-error', error: 'The agent was not started.', durationMs: 0, costUsd: null, tokens: null, turns: null,
    model: null, finalMessage: null, claim: 'unclear', deniedActions: [], commands: [], loaded: null,
  };
}

/** Setup commands are the user's own and may need a login, for example for private packages. */
async function runSetup(c: Comparison, ws: Workspace): Promise<string | null> {
  for (const command of c.config.setup) {
    const r = await runProcess({ command, cwd: ws.clone, env: childEnv(blockPush(c.repo.root)), timeoutMs: minutes(c.config.limits.timeoutMinutesPerCommand) });
    if (r.exitCode !== 0) {
      const why = r.timedOut ? 'timed out' : `failed with exit code ${r.exitCode}`;
      return `Setup command "${command}" ${why}.\n${redactorFor(ws)(r.spawnError ?? plainEnd(r.tail))}`;
    }
  }
  return null;
}

/** The config names all variants, so an agent that reads it would know it is being compared. */
function hideConfig(c: Comparison, ws: Workspace): void {
  const inClone = resolve(ws.clone, CONFIG_NAME);
  if (existsSync(inClone)) rmSync(inClone);
}

function checkEnv(c: Comparison): NodeJS.ProcessEnv {
  return childEnv(withoutLogins(c.repo.root));
}

function redactorFor(ws: Workspace): (s: string) => string {
  return createRedactor({ paths: { [ws.clone]: '<clone>' } });
}

function minutes(n: number): number {
  return Math.round(n * 60_000);
}

function cleanUp(ws: Workspace, dir: string, log: Log): void {
  if (!removeWorkspace(ws.dir, join(dir, 'work'))) log(`  Could not delete all of ${ws.dir}. A program may still use it; the next run tries again.`);
}

/** Removes clones that an interrupted run left behind. Clones kept with --keep stay. */
function removeLeftovers(dir: string, log: Log): void {
  const work = join(dir, 'work');
  if (!existsSync(work)) return;
  for (const name of readdirSync(work)) {
    if (isKept(join(work, name))) continue;
    try {
      removeWorkspace(join(work, name), work);
    } catch (e) {
      log(`Left untouched: ${relative(dir, join(work, name))} (${(e as Error).message})`);
    }
  }
}
