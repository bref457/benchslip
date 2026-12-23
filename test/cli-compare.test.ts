import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cli, comparisonDir, demoRepo, fingerprint, readSlip, tempDir } from './helpers.js';

test('full comparison: isolated, documented, and the repository stays untouched', async (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const home = join(dir, 'home');
  const logFile = join(dir, 'log');
  writeFileSync(join(repo, 'uncommitted.txt'), 'mine');
  const claudeConfig = join(dir, 'claude-config');
  mkdirSync(claudeConfig);
  writeFileSync(join(claudeConfig, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(*)'] } }));
  const before = fingerprint(repo);
  const r = await cli(repo, home, ['run', '--yes'], { CLAUDE_CONFIG_DIR: claudeConfig, BENCHSLIP_SIMULATION_LOG: logFile, ANTHROPIC_API_KEY: 'sk-ant-should-not-arrive' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /one run per variant shows numbers, but names no winner\. For that, set "repeats" to 3/);
  assert.match(r.out, /No winner\nOne run per variant is not enough/);
  assert.match(r.out, /1 uncommitted changes are not part/);
  assert.equal(fingerprint(repo), before);

  const calls = readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(calls.map((c) => c.key), ['opus', 'sonnet', 'sonnet-lean']);
  assert.ok(calls.every((c) => !c.apiKey));
  assert.ok(calls.every((c) => c.ghToken === 'benchslip-blocked' && c.settings.permissions.deny.includes('Bash(gh *)')), 'every variant is cut off from GitHub');
  assert.match(r.out, /Warning: your global settings allow Bash\(\*\)/);
  assert.match(r.out, /applies to opus-current, sonnet-current:/);
  assert.equal(new Set(calls.map((c) => c.prompt)).size, 1, 'every variant gets the same prompt');
  assert.ok(calls.every((c) => !/opus|sonnet|lean|current/.test(c.cwd)), 'the path does not reveal the variant');
  assert.match(calls[0].rules, /at least five steps/);
  assert.match(calls[2].rules, /smallest change/);
  assert.ok(!calls[2].rules.includes('five steps'));

  const out = comparisonDir(home);
  assert.deepEqual(readdirSync(join(out, 'work')), [], 'clones are gone');
  const lean = readSlip(home, 'sonnet-lean-1.1');
  assert.equal(lean.passed, true);
  assert.equal(lean.simulated, true);
  assert.deepEqual(lean.variant.broadPermissions, []);
  assert.deepEqual(lean.agent.commands, ['npm test']);
  assert.deepEqual(readSlip(home, 'opus-current-1.1').variant.broadPermissions, ['Bash(*)']);
  assert.match(readFileSync(join(out, 'report.md'), 'utf8'), /opus-current and sonnet-current ran with broader global permissions/);
  assert.deepEqual(lean.variant.ruleFilesRemoved, ['CLAUDE.md']);
  assert.deepEqual(lean.changes.files.map((f) => f.path), ['src/duration.js'], 'rule files are not counted as agent changes');
  const wrong = readSlip(home, 'sonnet-current-1.1');
  assert.equal(wrong.passed, false);
  assert.equal(wrong.agent.claim, 'done');
  assert.match(readFileSync(join(out, 'slips', 'sonnet-lean-1.1.patch'), 'utf8'), /^\+ {2}const parts/m);
  const html = readFileSync(join(out, 'report.html'), 'utf8');
  assert.ok(!html.includes(dir) && !html.includes('uncommitted'));

  const again = await cli(repo, home, ['report']);
  assert.equal(again.code, 0, again.out);
});
