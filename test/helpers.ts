import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Slip } from '../src/slip.js';

export const FAKE = resolve('examples/demo/simulated-claude.mjs');

export function tempDir(t: { after(fn: () => void): void }): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'benchslip-test-')));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return dir;
}

/** Without automatic maintenance: git would run it in the background and still change `.git` after a commit. */
export function sh(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'maintenance.auto=false', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** The demo project with one run per variant, which keeps the tests fast. The demo itself has three. */
export function demoRepo(dir: string): string {
  const repo = join(dir, 'demo');
  cpSync('examples/demo/repo', repo, { recursive: true });
  editConfig(repo, (c) => (c.repeats = 1));
  sh(repo, 'init', '-q', '-b', 'main');
  sh(repo, 'add', '-A');
  sh(repo, 'commit', '-q', '-m', 'start');
  return repo;
}

export function editConfig(repo: string, change: (c: any) => void): void {
  const path = join(repo, 'benchslip.config.json');
  const c = JSON.parse(readFileSync(path, 'utf8'));
  change(c);
  writeFileSync(path, JSON.stringify(c));
}

/** Hash of every file below a folder, `.git` included. */
export function fingerprint(dir: string): string {
  const h = createHash('sha256');
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => join(x.parentPath, x.name)).sort()) {
    h.update(e).update(readFileSync(e));
  }
  return h.digest('hex');
}

export function cli(repo: string, home: string, args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; out: string }> {
  return new Promise((done) => {
    // An empty config folder, so that the settings of the person running the tests have no effect.
    const full: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: join(home, '..', 'no-claude-config'), BENCHSLIP_HOME: home, BENCHSLIP_CLAUDE: FAKE, BENCHSLIP_BROWSER: 'no-browser-in-tests', BENCHSLIP_CHROME: 'no-browser-in-tests', ...env };
    delete full['NODE_TEST_CONTEXT'];
    const p = spawn(process.execPath, [resolve('build/src/cli.js'), ...args], { cwd: repo, env: full, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => done({ code, out }));
  });
}

/** The folder of the only comparison below `home`. */
export function comparisonDir(home: string): string {
  const repo = join(home, readdirSync(home)[0]!);
  return join(repo, readdirSync(repo)[0]!);
}

export function readSlip(home: string, name: string): Slip {
  return JSON.parse(readFileSync(join(comparisonDir(home), 'slips', `${name}.json`), 'utf8'));
}

export function makeSlip(over: { variant?: string; cost?: number | null; ms?: number; passed?: boolean; valid?: boolean; protectedChanges?: string[]; claim?: 'done' | 'not-done' | 'unclear'; checkPassed?: boolean } = {}): Slip {
  const passed = over.passed ?? true;
  return {
    schema: 1, benchslipVersion: '0', comparisonId: 'c', runId: `${over.variant ?? 'a'}-1`, attempt: 1, simulated: false,
    startedAt: '2026-01-01T00:00:00Z', finishedAt: '2026-01-01T00:01:00Z',
    repo: { name: 'r', path: '~/r', startCommit: 'a'.repeat(40) }, workspaceId: 'w',
    task: { title: 't', sha256: 'f'.repeat(64), text: 'text' },
    variant: { name: over.variant ?? 'a', model: 'm', requestedEffort: 'low', ruleProfile: 'current', globalRules: true, ruleFilesRemoved: [], ruleFilesWritten: [] },
    claudeCodeVersion: '1', limits: { maxCostUsd: 1, timeoutMinutes: 1 },
    valid: over.valid ?? true, invalidReason: over.valid === false ? 'limit' : null, passed,
    agent: {
      status: 'completed', error: null, durationMs: over.ms ?? 1000, costUsd: over.cost === undefined ? 1 : over.cost,
      tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, turns: 1, model: 'm', finalMessage: 'ok',
      claim: over.claim ?? 'done', deniedActions: [], commands: [], loaded: { skills: 0, plugins: [], mcpServers: [] },
    },
    changes: { files: [], added: 0, removed: 0 }, protectedChanges: over.protectedChanges ?? [],
    checks: [{ name: 'test', command: 'npm test', exitCode: 0, timedOut: false, passed: over.checkPassed ?? passed, durationMs: 1, excerpt: '' }],
    checksStale: false, warnings: [],
  };
}

export const SETUP = { plugins: ['a@market', 'b@synced', 'repo@market'], mcpServers: ['claude.ai Gmail', 'home', 'of-repo'] };
/** The stand-in solves the task in every variant, at these prices. */
export const CHEAP = { opus: { cost: 0.4 }, 'opus-without-connectors': { cost: 0.2 }, 'opus-without-plugins': { cost: 0.38 }, 'opus-without-mcp-servers': { cost: 0.2 } };

/** A demo repository and a stand-in that pretends to have a setup. `started` returns what it was started with. */
export function prepareDiet(t: Parameters<typeof tempDir>[0]) {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const log = join(dir, 'log');
  const claudeConfig = join(dir, 'claude-config');
  mkdirSync(claudeConfig);
  writeFileSync(join(claudeConfig, '.claude.json'), JSON.stringify({ mcpServers: { home: { headers: { Authorization: 'Bearer very-private' } } } }));
  const env = (setup: object, plan: object) => ({ CLAUDE_CONFIG_DIR: claudeConfig, BENCHSLIP_SIMULATION_SETUP: JSON.stringify(setup), BENCHSLIP_SIMULATION: JSON.stringify(plan), BENCHSLIP_SIMULATION_LOG: log });
  const started = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return { dir, repo, home: join(dir, 'home'), env, started };
}
