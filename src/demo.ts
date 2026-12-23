import { cpSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_NAME } from './config.js';
import { UserError } from './errors.js';
import { git } from './git.js';

export interface Demo {
  repo: string;
  configPath: string;
  /** Environment of the demo. undefined removes a variable. */
  env: Record<string, string | undefined>;
}

/**
 * Copies the demo project to a new temporary folder and makes it a git repository. By default a stand-in replaces
 * Claude Code and the results stay in that folder, so invented numbers never mix with real ones.
 */
export function prepareDemo(real: boolean): Demo {
  // One level up from dist, two levels up from build/src, where the tests run.
  const source = ['..', '../..'].map((up) => join(import.meta.dirname, up, 'examples', 'demo')).find((d) => existsSync(d));
  if (!source) throw new UserError('The files of the demo are missing. Install BenchSlip again.');
  const dir = mkdtempSync(join(tmpdir(), 'benchslip-demo-'));
  const repo = join(dir, 'duration-demo');
  cpSync(join(source, 'repo'), repo, { recursive: true });
  git(repo, ['init', '-q', '--template=', '-b', 'main']);
  for (const [k, v] of [
    ['user.name', 'Demo'],
    ['user.email', 'demo@localhost'],
    ['commit.gpgsign', 'false'],
    ['maintenance.auto', 'false'],
  ] as const) git(repo, ['config', k, v]);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '--no-verify', '-m', 'Demo project with a bug in parseDuration']);
  return {
    repo,
    configPath: join(repo, CONFIG_NAME),
    env: real
      ? { BENCHSLIP_CLAUDE: undefined }
      : { BENCHSLIP_CLAUDE: join(source, 'simulated-claude.mjs'), BENCHSLIP_HOME: join(dir, 'benchslip-home') },
  };
}
