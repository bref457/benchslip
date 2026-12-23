import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cli, comparisonDir, tempDir } from './helpers.js';

test('demo works in any folder, free of charge, and leaves nothing outside the temporary folder', async (t) => {
  const dir = tempDir(t);
  const [here, temp, home] = ['here', 'temp', 'home'].map((n) => join(dir, n)) as [string, string, string];
  mkdirSync(here);
  mkdirSync(temp);
  const r = await cli(here, home, ['demo'], { TMPDIR: temp, TEMP: temp, TMP: temp, BENCHSLIP_CLAUDE: join(dir, 'missing') });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Free demo[\s\S]*SIMULATED[\s\S]*Winner: sonnet-lean\nIt passed the checks as often as opus-current, at 80% lower estimated cost, and clearly more often than sonnet-current\./);
  assert.deepEqual(readdirSync(here), []);
  assert.ok(!existsSync(home), 'the results folder of the user stays untouched');
  const report = comparisonDir(join(temp, readdirSync(temp).find((n) => n.startsWith('benchslip-demo-'))!, 'benchslip-home'));
  assert.ok(existsSync(join(report, 'report.html')));
});

test('--real belongs to the demo only', async (t) => {
  const dir = tempDir(t);
  const r = await cli(dir, join(dir, 'home'), ['run', '--real']);
  assert.equal(r.code, 1);
  assert.match(r.out, /--real works with "demo"/);
});
