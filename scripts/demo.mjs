// Copies the demo repository to a temporary folder and compares three variants there.
// Default: with a stand-in, free of charge. With --real: with your own Claude Code, after a prompt.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const real = process.argv.includes('--real');
const dir = mkdtempSync(join(tmpdir(), 'benchslip-demo-'));
const repo = join(dir, 'duration-demo');
cpSync('examples/demo/repo', repo, { recursive: true });
const git = (...args) => {
  const r = spawnSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=demo@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, stdio: ['ignore', 'ignore', 'inherit'] });
  if (r.status !== 0) process.exit(1);
};
git('init', '-q');
git('add', '-A');
git('commit', '-q', '-m', 'Demo project with a bug in parseDuration');

const env = { ...process.env };
delete env.BENCHSLIP_CLAUDE;
if (!real) {
  env.BENCHSLIP_CLAUDE = resolve('examples/demo/simulated-claude.mjs');
  env.BENCHSLIP_HOME = join(dir, 'benchslip-home');
}
console.log(`Demo repository: ${repo}\n`);
const r = spawnSync(process.execPath, [resolve('dist/cli.js'), 'run', ...(real ? [] : ['--yes']), ...(process.argv.includes('--no-open') ? ['--no-open'] : [])], { cwd: repo, env, stdio: 'inherit' });
process.exit(r.status ?? 1);
