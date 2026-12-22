import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_NAME, TASK_PLACEHOLDER } from './config.js';
import { UserError } from './errors.js';

/** Writes a starter config into `dir`. Never replaces an existing file. */
export function initConfig(dir: string): { path: string; notes: string[] } {
  if (!existsSync(dir)) throw new UserError(`Folder not found: ${dir}`);
  const path = join(dir, CONFIG_NAME);
  const { config, notes } = starterConfig(dir);
  try {
    writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new UserError(`${path} already exists. Nothing was changed.`);
    throw e;
  }
  return { path, notes };
}

export function starterConfig(dir: string): { config: object; notes: string[] } {
  const notes: string[] = [];
  const scripts = readScripts(dir);
  const pm = existsSync(join(dir, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(dir, 'yarn.lock')) ? 'yarn' : 'npm';
  const checks = ['typecheck', 'lint', 'test', 'build']
    .filter((name) => scripts[name] && !/no test specified/.test(scripts[name]))
    .map((name) => ({ name, command: name === 'test' ? `${pm} test` : `${pm} run ${name}` }));
  if (checks.length === 0) {
    checks.push({ name: 'tests', command: `${TASK_PLACEHOLDER}: your test command` });
    notes.push('No npm scripts for checks found. Fill in "checks".');
  }
  const setup =
    pm === 'pnpm' ? ['pnpm install --frozen-lockfile']
    : pm === 'yarn' ? ['yarn install --frozen-lockfile']
    : existsSync(join(dir, 'package-lock.json')) ? ['npm ci'] : [];
  const testDirs = ['test', 'tests', '__tests__', 'spec', 'e2e'].filter((d) => existsSync(join(dir, d)));
  const protectedPaths = testDirs.length ? testDirs.map((d) => `${d}/**`) : ['**/*.test.*', '**/*.spec.*'];
  notes.push(`Protected paths: ${protectedPaths.join(', ')}. Check that they cover the files your checks rely on.`);

  const config = {
    version: 1,
    repo: '.',
    startRef: 'HEAD',
    task: { title: `${TASK_PLACEHOLDER}: short title, shown in the report`, text: `${TASK_PLACEHOLDER}: the task every variant has to solve` },
    setup,
    checks,
    protectedPaths,
    allowedCommands: [],
    limits: { maxCostUsdPerRun: 5, timeoutMinutesPerRun: 30, timeoutMinutesPerCommand: 10 },
    repeats: 1,
    ruleProfiles: {
      current: { inherit: true },
      lean: {
        inherit: false,
        files: { 'CLAUDE.md': { text: '- Make the smallest change that solves the task.\n- Run the tests before you finish.\n' } },
      },
    },
    variants: [
      { name: 'opus-current', model: 'opus', effort: 'high', rules: 'current' },
      { name: 'sonnet-current', model: 'sonnet', effort: 'medium', rules: 'current' },
      { name: 'sonnet-lean', model: 'sonnet', effort: 'medium', rules: 'lean' },
    ],
    report: { includeTaskText: false, includeRepoName: true },
  };
  return { config, notes };
}

function readScripts(dir: string): Record<string, string> {
  try {
    const scripts = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts;
    return scripts && typeof scripts === 'object' ? scripts : {};
  } catch {
    return {};
  }
}
