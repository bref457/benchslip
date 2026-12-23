import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSettings } from '../src/claude.js';
import { parseConfig } from '../src/config.js';
import { dietConfig, dropEmptyGroups, judgeDiet, parseGroups } from '../src/diet.js';
import { starterConfig } from '../src/init.js';
import { summarize } from '../src/rank.js';
import { buildReport, reportHtml, reportMarkdown } from '../src/report.js';
import { resolveProfile } from '../src/rules.js';
import { activePlugins, setupProblem, type Loaded } from '../src/setup.js';
import { slipMarkdown, type Slip } from '../src/slip.js';
import { isOrderBalanced, planRuns, type Comparison } from '../src/store.js';
import { makeSlip } from './helpers.js';

const installed = { plugins: ['secret-plugin@market', 'b@synced'], mcpServers: ['home'] };
const everything: Loaded = { skills: 9, plugins: ['secret-plugin', 'b'], mcpServers: ['claude.ai Gmail', 'plugin:b:x', 'home'] };
const starter = (over: (c: any) => void = () => {}) => {
  const raw = starterConfig('.').config as any;
  raw.task = { title: 'Fix it', text: 'x' };
  over(raw);
  return parseConfig(raw, '.');
};

function diet(only?: string): Comparison {
  const config = dietConfig(starter(), parseGroups(only), installed);
  const profiles = Object.fromEntries(Object.entries(config.ruleProfiles).map(([n, p]) => [n, resolveProfile(n, p, installed)]));
  return { schema: 1, id: 'id', createdAt: '2026-01-02T12:00:00Z', benchslipVersion: '0', repo: { root: 'C:/r', name: 'r', startCommit: 'abcdef0123' }, config, profiles, runs: planRuns(config), simulated: false, diet: true, baseline: [] };
}

type Over = NonNullable<Parameters<typeof makeSlip>[0]>;
/** One slip per planned run. `runs` gives cost or more for each run of a variant. */
function slips(c: Comparison, runs: Record<string, (number | (Over & { loaded?: Loaded }))[]>): Map<string, { slip: Slip }> {
  return new Map(c.runs.map((r) => {
    const x = runs[r.variant]![Number(r.runId.split('-').at(-1)) - 1]!;
    const { loaded = everything, ...over } = typeof x === 'number' ? { cost: x } : x;
    const slip = makeSlip({ variant: r.variant, ...over });
    slip.agent.loaded = loaded;
    return [r.runId, { slip }];
  }));
}
const verdict = (c: Comparison, all: Map<string, { slip: Slip }>) =>
  judgeDiet(c, c.config.variants.map((v) => summarize(v, c.runs.filter((r) => r.variant === v.name).map((r) => all.get(r.runId)!.slip), c.config.repeats)));
const states = (c: Comparison, runs: Parameters<typeof slips>[1]) => Object.fromEntries(verdict(c, slips(c, runs)).groups.map((g) => [g.group, g.state]));

test('a diet compares the full setup with one group less each, in a balanced order', () => {
  const c = diet();
  assert.deepEqual(c.config.variants.map((v) => [v.name, v.model, v.effort]), ['full', 'without-connectors', 'without-plugins', 'without-mcp-servers'].map((n) => [n, 'opus', 'high']));
  assert.equal(c.runs.length, 16);
  assert.equal(c.runs[0]!.runId, 'full-1');
  assert.ok(isOrderBalanced(c));
  assert.deepEqual([diet('plugins').config.repeats, diet('plugins,connectors').config.repeats], [4, 3]);
});

test('empty groups are left out, and a diet without any group does not start', () => {
  const none = { plugins: [], mcpServers: [] };
  assert.deepEqual(dietConfig(starter(), parseGroups(undefined), none).variants.map((v) => v.name), ['full', 'without-connectors']);
  assert.throws(() => dietConfig(starter(), parseGroups('plugins,mcp-servers'), none), /no active plugins or mcp-servers found/);
  assert.throws(() => dietConfig(starter((c) => (c.ruleProfiles.current = { inherit: false })), parseGroups(undefined), installed), /full setup/);
  assert.throws(() => parseGroups('plugins,skills'), /--only needs/);
  assert.throws(() => parseGroups(','), /--only needs/);

  const c = diet();
  assert.deepEqual(dropEmptyGroups(c, everything), []);
  assert.deepEqual(dropEmptyGroups(c, { ...everything, mcpServers: ['home'] }), ['connectors']);
  assert.deepEqual([c.config.variants.length, c.runs.length, c.runs[0]!.runId, isOrderBalanced(c)], [3, 9, 'full-1', true]);
  assert.throws(() => dropEmptyGroups(diet('connectors'), { ...everything, mcpServers: [] }), /nothing to leave out/);
});

test('each group has its own switch, which never replaces the permissions', () => {
  const c = diet();
  assert.equal(c.profiles['full']!.switches, undefined);
  assert.deepEqual(c.profiles['without-connectors']!.switches, { disableClaudeAiConnectors: true });
  assert.deepEqual(c.profiles['without-plugins']!.switches, { enabledPlugins: { 'secret-plugin@market': false, 'b@synced': false } });
  assert.deepEqual(c.profiles['without-mcp-servers']!.switches, { deniedMcpServers: [{ serverName: 'home' }] });
  const base = { allowedCommands: ['npm test'], inheritRules: true, clone: '/x' };
  const plain = buildSettings(base) as any;
  assert.deepEqual(buildSettings({ ...base, switches: c.profiles['without-connectors']!.switches }), { ...plain, disableClaudeAiConnectors: true });
});

test('"without" only works on top of the normal setup', () => {
  const set = (p: object) => () => starter((c) => (c.ruleProfiles.current = p));
  assert.deepEqual(set({ inherit: true, without: ['plugins', 'connectors'] })().ruleProfiles['current']!.without, ['connectors', 'plugins']);
  assert.throws(set({ inherit: true, without: ['skills'] }), /may only contain connectors, plugins, mcp-servers/);
  assert.throws(set({ inherit: false, without: ['plugins'] }), /needs "inherit": true/);
});

test('reads active plugins and skips those that ship with Claude Code', () => {
  assert.deepEqual(activePlugins(JSON.stringify([{ id: 'a@m', enabled: true }, { id: 'b@m', enabled: false }, { id: 'c@builtin', enabled: true }, { id: 'd@synced', enabled: true }])), ['a@m', 'd@synced']);
  for (const bad of ['', 'error: unknown command', '{}', '[{"name":"a"}]']) assert.equal(activePlugins(bad), null, bad);
});

test('a run with the wrong setup is recognised', () => {
  const noConnectors = { ...everything, mcpServers: ['plugin:b:x', 'home'] };
  assert.equal(setupProblem(['connectors'], noConnectors, everything), null);
  assert.match(setupProblem(['connectors'], everything, everything)!, /still loaded connectors .*claude\.ai Gmail/);
  assert.match(setupProblem([], noConnectors, everything)!, /Missing connectors: claude\.ai Gmail/);
  assert.equal(setupProblem(['plugins'], { ...everything, plugins: [], mcpServers: ['claude.ai Gmail', 'home'] }, everything), null, 'servers of plugins go with the plugins');
  assert.equal(setupProblem(['mcp-servers'], { ...everything, mcpServers: ['claude.ai Gmail', 'claude.ai Home', 'plugin:b:x'] }, everything), null, 'a connector may take the place of a server');
  assert.match(setupProblem([], null, null)!, /did not report/);
});

// Costs of the real test by hand from 23 December 2026.
const HAND_TEST = {
  full: [0.2978, 0.2881, 0.3021, 0.2922],
  'without-connectors': [0.2086, 0.1834, 0.2123, 0.1892],
  'without-plugins': [0.2606, 0.2499, 0.2434, 0.2588],
  'without-mcp-servers': [0.2978, 0.2881, 0.3021, 0.2922],
};

test('judges the test by hand the way we did', () => {
  const c = diet();
  const v = verdict(c, slips(c, HAND_TEST));
  assert.equal(v.headline, 'Leave out for tasks like this: connectors');
  assert.deepEqual(v.groups.map((g) => g.text), ['33% cheaper without, clear saving', '14% cheaper without, not clear: below the 15% line', 'about the same cost without']);
});

test('a saving is only clear without a worse result, by a clear margin and without overlap', () => {
  const c = diet('plugins');
  const full = [1, 1, 1, 1];
  const of = (x: Parameters<typeof slips>[1][string], f: typeof x = full) => states(c, { full: f, 'without-plugins': x })['plugins'];
  assert.equal(of([0.8, 0.8, 0.8, 0.8]), 'clear');
  assert.equal(of([0.86, 0.86, 0.86, 0.86]), 'not-clear', 'too small');
  assert.equal(of([0.5, 0.5, 0.5, 1]), 'not-clear', 'one run as dear as the full setup');
  assert.equal(of([2, 2, 2, 2]), 'not-clear', 'dearer');
  assert.equal(of([0.1, 0.1, 0.1, { cost: 0.1, passed: false }]), 'keep');
  assert.equal(of([0.1, 0.1, 0.1, { cost: null }]), 'unknown');
  assert.equal(of([0.1, 0.1, 0.1, { cost: 0.1, loaded: { ...everything, skills: 1 } }]), 'unknown', 'not the same setup in every run');
});

test('a saving just below the line does not read like the line', () => {
  const c = diet('plugins');
  assert.match(verdict(c, slips(c, { full: [1, 1, 1, 1], 'without-plugins': [0.852, 0.852, 0.852, 0.852] })).groups[0]!.text, /^14% cheaper without, not clear/);
});

test('no judgement without all runs or without a full setup that passes', () => {
  const c = diet('plugins');
  const cheap = [0.1, 0.1, 0.1, 0.1];
  const failed = { cost: 1, passed: false };
  assert.equal(verdict(c, slips(c, { full: [failed, failed, failed, failed], 'without-plugins': cheap })).state, 'none-passed');
  const open = verdict(c, slips(c, { full: [1, 1, 1, { valid: false, passed: false }], 'without-plugins': cheap }));
  assert.deepEqual([open.state, open.headline, open.groups], ['incomplete', 'No result', []]);
});

test('the report of a diet names groups, not a winner, and keeps private names out', () => {
  const c = diet();
  const data = buildReport(c, slips(c, HAND_TEST), {});
  for (const out of [reportHtml(data), reportMarkdown(data)]) {
    assert.match(out, /Leave out for tasks like this: connectors/);
    assert.match(out, /plugins: 14% cheaper without, not clear/);
    assert.match(out, /second, different task/);
    assert.ok(!/winner/i.test(out.replace(/<style>[\s\S]*<\/style>/, '')), 'no winner');
    assert.ok(!out.includes('secret-plugin'), 'no names of plugins');
  }
  assert.deepEqual(data.receipt.lines.map((l) => l.tag), ['', 'CLEAR SAVING', '', '']);
  assert.ok(data.receipt.footnotes.includes('Leaving out several groups at once was not measured.'));
  const two = buildReport(c, slips(c, { ...HAND_TEST, 'without-plugins': [0.1, 0.1, 0.1, 0.1] }), {});
  assert.match(two.reason, /several at once was not measured/);
  const nothing = buildReport(c, slips(c, { ...HAND_TEST, 'without-connectors': HAND_TEST.full }), {});
  assert.equal(nothing.headline, 'Nothing clear to leave out');
  assert.match(nothing.nextStep, /^Keep your setup/);
});

test('the slip says what was left out', () => {
  const s = makeSlip();
  assert.ok(!slipMarkdown(s).includes('Left out'));
  s.variant.without = ['plugins'];
  assert.match(slipMarkdown(s), /\| Left out \| plugins \|/);
});
