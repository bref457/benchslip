import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CHEAP, cli, editConfig, prepareDiet, readSlip, SETUP } from './helpers.js';

test('diet drops the connectors if the full setup has none', async (t) => {
  const { dir, repo, home, env, started } = prepareDiet(t);
  const flag = join(dir, 'limit');
  writeFileSync(flag, '');
  // The limit stops the second run. By then the plan has to be shorter already.
  const r = await cli(repo, home, ['diet', '--only', 'connectors,plugins', '--yes'], { ...env({ plugins: ['a@market'] }, { ...CHEAP, 'opus-without-plugins': { action: 'limit' } }), BENCHSLIP_SIMULATION_LIMIT_ONCE: flag });
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /loaded no connectors, so there is nothing to leave out there\. 8 runs in total now/);
  assert.match(r.out, /Run 2\/8: without-plugins-1/);
  assert.deepEqual(started().map((s) => s.key), ['opus', 'opus-without-plugins']);
});

test('diet stops at once if a switch has no effect', async (t) => {
  const { repo, home, env, started } = prepareDiet(t);
  const r = await cli(repo, home, ['diet', '--only', 'connectors', '--yes'], env(SETUP, { ...CHEAP, 'opus-without-connectors': { ignoreSwitches: true } }));
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /Stopped: Claude Code still loaded connectors/);
  assert.match(r.out, /No result/);
  assert.match(r.out, /Fix the cause first/);
  assert.equal(started().length, 2, 'no further run');
  assert.equal(readSlip(home, 'without-connectors-1.1').wrongSetup, true);
});

test('diet says no before it costs anything', async (t) => {
  const { repo, home, env } = prepareDiet(t);
  const run = (...args: string[]) => cli(repo, home, args, env({}, {}));
  for (const [args, message] of [
    [['diet', '--only', 'plugins', '--yes'], /no active plugins found\. Nothing was started/],
    [['diet', '--only', 'skills'], /--only needs one or more of/],
    [['run', '--only', 'plugins'], /--only works with "diet"/],
    [['diet', '--resume'], /run --resume/],
  ] as const) {
    const r = await run(...args);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, message);
  }
});

test('"without" also works in a normal comparison', async (t) => {
  const { repo, home, env, started } = prepareDiet(t);
  editConfig(repo, (c) => {
    c.ruleProfiles = { current: { inherit: true }, bare: { inherit: true, without: ['connectors', 'plugins', 'mcp-servers'] } };
    c.repeats = 2;
    c.variants = ['current', 'bare'].map((rules) => ({ name: rules, model: 'opus', rules }));
  });
  const r = await cli(repo, home, ['run', '--yes'], env({ plugins: ['a@market'], mcpServers: ['claude.ai Gmail', 'home'] }, CHEAP));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Winner: bare/);
  assert.deepEqual(readSlip(home, 'bare-1.1').agent.loaded, { skills: 0, plugins: [], mcpServers: [] });
  assert.equal(started().length, 4);
});
