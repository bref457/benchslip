import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cli, comparisonDir, demoRepo, editConfig, tempDir } from './helpers.js';

test('repeats really run in rotating order', async (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const home = join(dir, 'home');
  const logFile = join(dir, 'log');
  editConfig(repo, (c) => {
    c.variants.splice(1, 1);
    c.repeats = 2;
  });
  const r = await cli(repo, home, ['run', '--yes'], { BENCHSLIP_SIMULATION_LOG: logFile });
  assert.equal(r.code, 0, r.out);
  const started = readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l).key);
  assert.deepEqual(started, ['opus', 'sonnet-lean', 'sonnet-lean', 'opus']);
  const report = readFileSync(join(comparisonDir(home), 'report.md'), 'utf8');
  assert.match(report, /2\/2 passed/);
  assert.ok(!report.includes('filled the cache'), 'a balanced order needs no warning');
});
