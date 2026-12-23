import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createWorkspace } from '../src/workspace.js';
import { cli, comparisonDir, demoRepo, editConfig, readSlip, sh, tempDir } from './helpers.js';

test('account limit: stops, names no winner, and --resume runs only what is missing', async (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const home = join(dir, 'home');
  editConfig(repo, (c) => (c.repeats = 2));
  const flag = join(dir, 'limit');
  writeFileSync(flag, '');
  const env = { BENCHSLIP_SIMULATION: JSON.stringify({ sonnet: { action: 'limit' } }), BENCHSLIP_SIMULATION_LIMIT_ONCE: flag };
  const first = await cli(repo, home, ['run', '--yes'], env);
  assert.equal(first.code, 2, first.out);
  assert.match(first.out, /No winner/);
  assert.match(first.out, /--resume/);
  const invalid = readSlip(home, 'sonnet-current-1.1');
  assert.equal(invalid.valid, false);
  assert.equal(invalid.agent.status, 'account-limit');
  assert.ok(!existsSync(join(comparisonDir(home), 'slips', 'sonnet-lean-1.1.json')));

  // What an aborted run leaves behind, next to a folder BenchSlip did not create.
  const work = join(comparisonDir(home), 'work');
  createWorkspace(join(work, 'aborted'), repo, sh(repo, 'rev-parse', 'HEAD'));
  mkdirSync(join(work, 'foreign'));

  editConfig(repo, (c) => (c.task.title = 'Changed later'));
  const second = await cli(repo, home, ['run', '--resume', '--yes'], env);
  assert.equal(second.code, 0, second.out);
  assert.ok(!second.out.includes('opus-current-1 ...'), 'finished runs are not repeated');
  assert.match(second.out, /Winner: sonnet-lean/);
  assert.deepEqual(readdirSync(work), ['foreign']);
  const valid = readSlip(home, 'sonnet-current-1.2');
  assert.equal(valid.valid, true);
  assert.equal(valid.task.title, 'Fix parseDuration for combined units', 'resume keeps the original settings');
  assert.equal(readSlip(home, 'sonnet-current-1.1').valid, false, 'the invalid slip is kept');
});
