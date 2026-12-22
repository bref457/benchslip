import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConfig } from '../src/config.js';
import { starterConfig } from '../src/init.js';
import { decide, summarize } from '../src/rank.js';
import { buildReport, reportHtml, reportMarkdown } from '../src/report.js';
import { slipMarkdown, type Slip } from '../src/slip.js';
import { isOrderBalanced, planRuns, type Comparison } from '../src/store.js';
import { makeSlip } from './helpers.js';

const group = (name: string, slips: Slip[], planned = slips.length) => summarize({ name, model: name, effort: null, rules: 'current' }, slips, planned);
const one = (name: string, o: Parameters<typeof makeSlip>[0]) => group(name, [makeSlip({ variant: name, ...o })]);

test('checks come first, then cost, then time', () => {
  assert.equal(decide([one('cheap', { cost: 0.1, passed: false }), one('dear', { cost: 9 })]).winner, 'dear');
  assert.equal(decide([one('a', { cost: 1, ms: 1 }), one('b', { cost: 0.5, ms: 9 })]).winner, 'b');
  assert.equal(decide([one('a', { cost: 1, ms: 9 }), one('b', { cost: 1.09, ms: 1 })]).winner, 'b', 'within 10%: time decides');
  assert.equal(decide([one('a', { cost: 1, ms: 9 }), one('b', { cost: 1.1, ms: 1 })]).winner, 'a', '10% or more: cost decides');
  assert.equal(decide([one('a', { cost: null, ms: 9 }), one('b', { cost: 5, ms: 1 })]).winner, 'b', 'cost unknown: time decides');
});

test('no winner without a clear basis', () => {
  assert.equal(decide([one('a', { passed: false }), one('b', { passed: false })]).state, 'none-passed');
  assert.equal(decide([one('a', {}), one('b', {})]).state, 'tie');
  assert.equal(decide([one('a', {}), one('b', { valid: false, passed: false })]).state, 'incomplete');
  assert.equal(decide([one('a', {}), group('b', [], 1)]).state, 'incomplete');
});

test('a variant that touched protected paths cannot win', () => {
  const tamper = one('tamper', { cost: 0.01, passed: false, checkPassed: true, protectedChanges: ['test/a.js'] });
  assert.equal(decide([tamper, one('honest', { cost: 9 })]).winner, 'honest');
  const often = group('often', [makeSlip({ cost: 0.01 }), makeSlip({ cost: 0.01, passed: false, protectedChanges: ['test/a.js'] })]);
  assert.equal(decide([often, group('honest', [makeSlip({ cost: 9 }), makeSlip({ cost: 9, passed: false })])]).winner, 'honest');
});

test('with repeats, the pass rate comes before cost', () => {
  const flaky = group('flaky', [makeSlip({ cost: 0.1 }), makeSlip({ cost: 0.1, passed: false })]);
  const solid = group('solid', [makeSlip({ cost: 5 }), makeSlip({ cost: 7 })]);
  assert.equal(decide([flaky, solid]).winner, 'solid');
  assert.deepEqual(solid.cost, { median: 6, min: 5, max: 7 });
});

function comparison(over: (c: any) => void = () => {}): Comparison {
  const raw = starterConfig('.').config as any;
  raw.task = { title: 'Fix <b>it</b> | now', text: 'secret plan' };
  over(raw);
  const config = parseConfig(raw, '.');
  return { schema: 1, id: 'id', createdAt: '2026-01-02T12:00:00Z', benchslipVersion: '0', repo: { root: 'C:/Users/x/private/repo', name: 'repo', startCommit: 'abcdef0123' }, config, profiles: {}, runs: planRuns(config), simulated: false, baseline: [] };
}
const slipsFor = (c: Comparison, make: (variant: string) => Slip | null) => new Map(c.runs.map((r) => [r.runId, { slip: make(r.variant) }]));

test('the report shows winner, false claims, uncertainty and a next step, but no private details', () => {
  const c = comparison();
  const costs: Record<string, number> = { 'opus-current': 1, 'sonnet-current': 0.3, 'sonnet-lean': 0.2 };
  const data = buildReport(c, slipsFor(c, (v) => makeSlip({ variant: v, cost: costs[v]!, passed: v !== 'sonnet-current' })), {});
  const html = reportHtml(data);
  const md = reportMarkdown(data);
  for (const out of [html, md]) {
    assert.match(out, /Winner: sonnet.?-lean/);
    assert.match(out, /signal, not proof/);
    assert.match(out, /80% lower estimated cost/);
    assert.match(out, /leaner rules/);
    assert.match(out, /not a bill/);
    assert.ok(!out.includes('secret plan'), 'task text is opt-in');
    assert.ok(!out.includes('private/repo'), 'no paths');
  }
  assert.ok(data.flags.some((f) => f.includes('sonnet-current said "done"') && f.includes('test')));
  assert.ok(!html.includes('<b>it</b>'), 'user text is escaped');
  assert.ok(!/<script|https?:\/\//.test(html), 'the page loads nothing');
  assert.ok(reportHtml(buildReport(comparison((r) => (r.report.includeTaskText = true)), new Map(), {})).includes('secret plan'));
});

test('the order of the variants rotates with every repeat', () => {
  const order = (names: string, repeats: number) => {
    const variants = [...names].map((name) => ({ name, model: 'm', effort: null, rules: 'r' }));
    const runs = planRuns({ variants, repeats });
    assert.equal(new Set(runs.map((r) => r.runId)).size, names.length * repeats, 'every run is planned exactly once');
    return { text: runs.map((r) => r.variant).join(''), balanced: isOrderBalanced({ runs, config: { variants } as any }) };
  };
  assert.deepEqual(order('abc', 3), { text: 'abcbcacab', balanced: true });
  assert.deepEqual(order('ab', 4), { text: 'abbaabba', balanced: true });
  assert.deepEqual(order('abc', 1), { text: 'abc', balanced: false });
  assert.deepEqual(order('abc', 4), { text: 'abcbcacababc', balanced: false });
});

test('the report warns when the order could have shifted costs', () => {
  const cacheFlag = (c: Comparison) => buildReport(c, slipsFor(c, (v) => makeSlip({ variant: v })), {}).flags.find((f) => f.includes('filled the cache'));
  assert.match(cacheFlag(comparison())!, /once, in this order: opus-current, sonnet-current, sonnet-lean\./);
  assert.match(cacheFlag(comparison((r) => (r.repeats = 2)))!, /multiple of 3/);
  assert.equal(cacheFlag(comparison((r) => (r.repeats = 3))), undefined);
  const old = comparison((r) => (r.repeats = 3));
  old.runs = [1, 2, 3].flatMap((i) => old.config.variants.map((v) => ({ runId: `${v.name}-${i}`, variant: v.name })));
  assert.ok(cacheFlag(old), 'a comparison planned in a fixed order is not called balanced');
});

test('an incomplete comparison names no winner and asks to resume', () => {
  const c = comparison();
  const data = buildReport(c, slipsFor(c, (v) => (v === 'sonnet-lean' ? null : makeSlip({ variant: v, valid: v !== 'sonnet-current', passed: v !== 'sonnet-current' }))), {});
  assert.equal(data.headline, 'No winner');
  assert.match(data.nextStep, /^Finish the missing runs/);
  const crashed = makeSlip({ valid: false, passed: false });
  crashed.agent.status = 'agent-error';
  assert.match(buildReport(c, slipsFor(c, () => crashed), {}).nextStep, /^Read the error/);
  assert.deepEqual(data.rows.map((r) => r.result), ['passed', 'invalid', 'not run']);
});

test('a simulated comparison says so and gives no advice about a setup', () => {
  const data = buildReport({ ...comparison(), simulated: true }, new Map(), {});
  assert.match(reportHtml(data), /SIMULATED/);
  assert.match(reportMarkdown(data), /Simulated/);
  assert.match(data.nextStep, /real Claude Code/);
});

test('a slip marks missing values and survives backticks in output', () => {
  const s = makeSlip({ cost: null });
  s.agent.tokens = null;
  s.claudeCodeVersion = null;
  s.checks[0]!.excerpt = 'a ``` b';
  s.agent.commands = ['npm test', 'echo one\necho two'];
  const md = slipMarkdown(s);
  assert.match(md, /Cost \(estimate\) \| not available/);
  assert.match(md, /Tokens \| not available/);
  assert.ok(md.includes('````text'));
  assert.ok(md.includes('1.\n\n```text\nnpm test\n```\n\n2.\n\n```text\necho one\necho two\n```'), 'each command stands on its own');
});

test('the receipt is honest on its own', () => {
  const costs: Record<string, number> = { 'opus-current': 0.64, 'sonnet-current': 0.3, 'sonnet-lean': 0.12 };
  const c = comparison((r) => (r.repeats = 3));
  const good = buildReport(c, slipsFor(c, (v) => makeSlip({ variant: v, cost: costs[v]! })), {}).receipt;
  assert.equal(good.total, '$3.18');
  assert.deepEqual(good.comparison, ['sonnet-lean: 60% cheaper than sonnet-current', '81% cheaper than opus-current']);
  assert.deepEqual(good.lines.map((l) => [l.name, l.score, l.cost, l.note, l.winner]).at(-1), ['sonnet-lean', '3/3', '$0.12', '1.0s median', true]);
  assert.deepEqual(good.footnotes, ['All 9 runs passed their checks.', 'Costs are API price estimates, not a bill.', 'One task only.']);
  assert.equal(good.status, 'BENCHSLIP: done');

  const once = comparison();
  const mixed = buildReport(once, slipsFor(once, (v) => makeSlip({ variant: v, cost: costs[v]!, passed: v === 'opus-current' })), {}).receipt;
  assert.match(mixed.footnotes.join(' '), /^1 of 3 runs passed\..*one run per variant: a signal, not proof/);
  assert.match(mixed.comparison[0]!, /^opus-current: 433% more expensive than sonnet-lean$/, 'a dearer winner says so');

  const open = buildReport(once, slipsFor(once, (v) => (v === 'sonnet-lean' ? null : makeSlip({ variant: v }))), {}).receipt;
  assert.equal(open.comparison[0], 'No winner');
  assert.equal(open.status, 'BENCHSLIP: not done');
  assert.equal(open.done, false);
  assert.equal(open.lines.at(-1)!.note, 'not run');

  assert.equal(buildReport({ ...once, simulated: true }, slipsFor(once, (v) => makeSlip({ variant: v })), {}).receipt.status, 'BENCHSLIP: simulated');
  const already = { ...once, baseline: makeSlip().checks };
  assert.ok(buildReport(already, slipsFor(once, (v) => makeSlip({ variant: v })), {}).receipt.footnotes.includes('The checks already passed before any run.'));
});

test('the total counts repeated attempts and admits unknown costs', () => {
  const c = comparison();
  const withCosts = (costs: (number | null)[]) => buildReport(c, new Map(c.runs.map((r) => [r.runId, { slip: makeSlip({ variant: r.variant }), costs }])), {}).receipt;
  assert.deepEqual([withCosts([0.5, 1]).totalLabel, withCosts([0.5, 1]).total], ['TOTAL (estimate)', '$4.50']);
  assert.deepEqual([withCosts([null, 1]).totalLabel, withCosts([null, 1]).total], ['TOTAL (at least, est.)', '$3.00']);
  assert.equal(withCosts([null]).total, 'not available');
});
