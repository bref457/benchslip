import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CHEAP, cli, comparisonDir, fingerprint, prepareDiet, readSlip, SETUP, sh } from './helpers.js';

test('diet leaves out one group per variant, also parts of the repository, can be resumed, and changes nothing', async (t) => {
  const { dir, repo, home, env, started } = prepareDiet(t);
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'repo@market': true, 'off@market': false } }));
  writeFileSync(join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { 'of-repo': { command: 'x' } } }));
  sh(repo, 'add', '-A');
  sh(repo, 'commit', '-q', '-m', 'setup');
  const before = fingerprint(repo);
  const flag = join(dir, 'limit');
  writeFileSync(flag, '');
  const limited = { ...env(SETUP, { ...CHEAP, 'opus-without-plugins': { cost: 0.38, action: 'limit' } }), BENCHSLIP_SIMULATION_LIMIT_ONCE: flag };
  const first = await cli(repo, home, ['diet', '--only', 'mcp-servers,plugins', '--yes'], limited);
  assert.equal(first.code, 2, first.out);
  assert.match(first.out, /9 runs/);
  assert.match(first.out, /No result/);
  assert.match(first.out, /Continue later/);
  const r = await cli(repo, home, ['run', '--resume', '--yes'], limited);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Leave out for tasks like this: mcp-servers/);
  assert.match(r.out, /plugins: 5% cheaper without, not clear/);
  assert.equal(fingerprint(repo), before);

  const settings = Object.fromEntries(started().map((s) => [s.key, s.settings]));
  assert.deepEqual(settings['opus-without-plugins'].enabledPlugins, { 'a@market': false, 'b@synced': false, 'repo@market': false });
  assert.deepEqual(settings['opus-without-mcp-servers'].deniedMcpServers, [{ serverName: 'home' }, { serverName: 'of-repo' }]);
  assert.equal(settings['opus'].enabledPlugins ?? settings['opus'].deniedMcpServers, undefined);
  const slip = readSlip(home, 'without-plugins-1.1');
  assert.deepEqual([slip.variant.without, slip.agent.loaded!.plugins], [['plugins'], []]);
  assert.ok(!readFileSync(join(comparisonDir(home), 'comparison.json'), 'utf8').includes('very-private'), 'only names are stored');
});
