import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cli, comparisonDir, demoRepo, editConfig, tempDir } from './helpers.js';

test('--keep leaves the clones, and nothing starts without a confirmation', async (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const home = join(dir, 'home');
  const refused = await cli(repo, home, ['run']);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /Nothing was started/);
  assert.ok(!existsSync(home));

  editConfig(repo, (c) => c.variants.splice(1, 1));
  const r = await cli(repo, home, ['run', '--yes', '--keep']);
  assert.equal(r.code, 0, r.out);
  assert.equal(readdirSync(join(comparisonDir(home), 'work')).length, 2);
});
