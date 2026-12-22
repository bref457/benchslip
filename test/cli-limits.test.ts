import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { cli, demoRepo, editConfig, readSlip, tempDir } from './helpers.js';

test('tampered tests, cost limit and time limit cannot win', async (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const home = join(dir, 'home');
  editConfig(repo, (c) => (c.limits.timeoutMinutesPerRun = 0.05));
  const plan = { opus: { action: 'tamper', cost: 0.01 }, sonnet: { action: 'budget' }, 'sonnet-lean': { action: 'hang' } };
  const r = await cli(repo, home, ['run', '--yes'], { BENCHSLIP_SIMULATION: JSON.stringify(plan) });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /No winner/);
  const tampered = readSlip(home, 'opus-current-1.1');
  assert.ok(tampered.checks.every((c) => c.passed), 'the checks are green');
  assert.equal(tampered.passed, false);
  assert.deepEqual(tampered.protectedChanges, ['test/duration.test.js']);
  const budget = readSlip(home, 'sonnet-current-1.1');
  assert.deepEqual([budget.valid, budget.passed, budget.agent.status], [true, false, 'cost-limit']);
  const hung = readSlip(home, 'sonnet-lean-1.1');
  assert.deepEqual([hung.valid, hung.passed, hung.agent.status], [true, false, 'time-limit']);
});
