import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cli, demoRepo, editConfig, readSlip, tempDir } from './helpers.js';

test('a failing setup stops before any agent starts', async (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const logFile = join(dir, 'log');
  editConfig(repo, (c) => (c.setup = ['node -e "console.log(\'no good\');process.exit(4)"']));
  const r = await cli(repo, join(dir, 'home'), ['run', '--yes'], { BENCHSLIP_SIMULATION_LOG: logFile });
  assert.equal(r.code, 1);
  assert.match(r.out, /exit code 4[\s\S]*no good[\s\S]*No agent was started/);
  assert.ok(!existsSync(logFile));
});

test('a crash is invalid, and secrets in check output are masked in the slip', async (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const home = join(dir, 'home');
  const token = `ghp_${'x'.repeat(36)}`;
  editConfig(repo, (c) => {
    c.checks.push({ name: 'leak', command: `node -e "console.log('${token}', process.env.DEMO_TOKEN)"` });
    // A check that rewrites a source file after the tests have run.
    c.checks.push({ name: 'format', command: `node -e "require('fs').appendFileSync('src/duration.js','// x\\n')"` });
  });
  const r = await cli(repo, home, ['run', '--yes'], { BENCHSLIP_SIMULATION: JSON.stringify({ sonnet: { action: 'crash' } }), DEMO_TOKEN: 'plainvalue123' });
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /Fix the cause first/);
  const slip = readSlip(home, 'opus-current-1.1');
  assert.ok(slip.checks[1]!.excerpt.includes('[redacted]'));
  assert.ok(!JSON.stringify(slip).includes(token) && !JSON.stringify(slip).includes('plainvalue123'));
  assert.equal(slip.checksStale, true);
  const crash = readSlip(home, 'sonnet-current-1.1');
  assert.deepEqual([crash.valid, crash.agent.status], [false, 'agent-error']);
  assert.match(crash.agent.error!, /simulated crash/);
});

test('clear messages for wrong use', async (t) => {
  const dir = tempDir(t);
  const home = join(dir, 'home');
  const cases: [string[], RegExp][] = [
    [['run'], /No config found/],
    [['nope'], /Unknown command/],
    [['run', '--fast'], /--help/],
    [['init', '--dir', join(dir, 'missing')], /Folder not found/],
  ];
  for (const [args, message] of cases) {
    const r = await cli(dir, home, args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.out, message);
    assert.ok(!/\n\s+at /.test(r.out), 'no stack trace');
  }
  const init = await cli(dir, home, ['init']);
  assert.equal(init.code, 0, init.out);
  writeFileSync(join(dir, 'x'), readFileSync(join(dir, 'benchslip.config.json')));
  assert.equal((await cli(dir, home, ['init'])).code, 1);
  assert.deepEqual(readFileSync(join(dir, 'x')), readFileSync(join(dir, 'benchslip.config.json')));
});
