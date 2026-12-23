import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, passedClearlyMore, summarize, type VariantSummary } from '../src/rank.js';
import { makeSlip } from './helpers.js';

/** One run per cost. The first `passed` runs pass, all of them by default. */
function group(name: string, costs: (number | null)[], passed = costs.length, over: Parameters<typeof makeSlip>[0] = {}, planned = costs.length): VariantSummary {
  const slips = costs.map((cost, i) => makeSlip({ variant: name, cost, passed: i < passed, ...over }));
  return summarize({ name, model: name, effort: null, rules: 'current' }, slips, planned);
}
const runs = (n: number, cost = 1) => Array<number>(n).fill(cost);
/** Judges in both orders, because the order in the config must not matter. */
function judge(...all: VariantSummary[]) {
  const v = decide(all);
  const turned = decide([...all].reverse());
  assert.deepEqual([turned.state, turned.winner], [v.state, v.winner]);
  return v;
}

test('cost names a winner only with 15% distance and separate ranges', () => {
  const v = judge(group('dear', [1, 1.1, 1.2]), group('cheap', [0.7, 0.8, 0.9]));
  assert.deepEqual(v, { state: 'winner', winner: 'cheap', reason: 'It passed the checks as often as dear, at 27% lower estimated cost.' });
  assert.equal(judge(group('a', runs(4)), group('b', runs(4, 0.85))).winner, 'b', 'exactly 15% counts');

  const near = judge(group('a', runs(4)), group('b', runs(4, 0.86)));
  assert.deepEqual([near.state, near.reason], ['unclear', 'b and a passed equally often, and the costs are less than 15% apart.']);
  const overlap = judge(group('a', [1, 1, 1, 1]), group('b', [0.5, 0.5, 0.5, 1]));
  assert.deepEqual([overlap.state, overlap.winner], ['unclear', null], 'touching ranges are not separate');
  assert.match(overlap.reason, /costs of single runs overlap/);
  assert.match(judge(group('a', runs(3)), group('b', [0.1, 0.1, null])).reason, /cost was not available for every run/);
});

test('time never decides', () => {
  const v = judge(group('slow', runs(4), 4, { ms: 9000 }), group('fast', runs(4), 4, { ms: 1 }));
  assert.deepEqual(v, { state: 'unclear', winner: null, reason: 'slow and fast passed equally often, and they cost the same.' });
  assert.equal(judge(group('slow', runs(4, 0.5), 4, { ms: 9000 }), group('fast', runs(4), 4, { ms: 1 })).winner, 'slow');
});

test('one run per variant names no winner, however big the difference', () => {
  assert.equal(judge(group('a', [9]), group('b', [0.1])).state, 'one-run');
  assert.equal(judge(group('a', [9], 0), group('b', [0.1])).state, 'one-run');
  assert.equal(judge(group('a', [9], 0), group('b', [1], 0)).state, 'none-passed', 'the more useful message comes first');
});

test('4 of 4 against 2 of 4 is not a win', () => {
  // The costs of the real rule test 20261223-214646-c78f: medians 0.112 and 0.116, ranges overlap.
  const v = judge(group('with-rule', [0.099, 0.11, 0.114, 0.114]), group('without-rule', [0.107, 0.115, 0.117, 0.124], 2));
  assert.deepEqual([v.state, v.winner], ['unclear', null]);
  assert.equal(v.reason, 'with-rule passed 4/4 and without-rule 2/4. With so few runs that can be chance, and the costs are less than 15% apart.');
});

test('the pass rate decides only if chance is unlikely', () => {
  const clear = (a: number, b: number, n: number) => passedClearlyMore(group('a', runs(n), a), group('b', runs(n), b));
  // One-sided Fisher's exact test, worked out by hand: 1/70, 5/70, 1/20, 1/6, then 28/924 and 20/220.
  assert.deepEqual([clear(4, 0, 4), clear(4, 1, 4), clear(3, 0, 3), clear(2, 0, 2)], [true, false, true, false]);
  assert.deepEqual([clear(6, 2, 6), clear(6, 3, 6)], [true, false]);
  assert.deepEqual([clear(20, 15, 20), clear(20, 16, 20)], [true, false], 'the largest number of repeats');
  assert.deepEqual([clear(0, 4, 4), clear(4, 4, 4), clear(0, 0, 4)], [false, false, false]);

  const dear = judge(group('solid', runs(4, 9)), group('broken', runs(4, 0.1), 0));
  assert.deepEqual([dear.winner, dear.reason], ['solid', 'It passed the checks clearly more often than broken.'], 'even if it costs more');
});

test('a cheaper variant that passed less often does not win', () => {
  const v = judge(group('solid', runs(4, 5)), group('flaky', runs(4, 0.1), 3));
  assert.equal(v.state, 'unclear');
  assert.match(v.reason, /solid passed 4\/4 and flaky 3\/4\..*solid was not cheaper/);
  const both = judge(group('dear', runs(4, 5), 3), group('cheap', runs(4, 1)));
  assert.deepEqual([both.winner, both.reason], ['cheap', 'It passed the checks at least as often as dear, at 80% lower estimated cost.']);
});

test('a winner has to beat every other variant', () => {
  const [lean, big, broken] = [group('lean', runs(4, 0.2)), group('big', runs(4)), group('broken', runs(4, 0.1), 0)];
  assert.equal(judge(lean, big, broken).reason, 'It passed the checks as often as big, at 80% lower estimated cost, and clearly more often than broken.');
  assert.match(judge(lean, group('mid', runs(4, 0.5)), big).reason, /as often as mid, at 60% lower/, 'the closest one is named');
  const v = judge(lean, big, group('twin', runs(4, 0.21)));
  assert.deepEqual([v.state, v.reason], ['unclear', 'lean and twin passed equally often, and the costs are less than 15% apart.']);
});

test('no winner while runs are missing or if nobody passed', () => {
  assert.equal(judge(group('a', runs(2), 0), group('b', runs(2), 0)).state, 'none-passed');
  assert.equal(judge(group('a', runs(2)), group('b', runs(2), 0, { valid: false })).state, 'incomplete');
  assert.equal(judge(group('a', runs(2)), group('b', runs(1), 1, {}, 2)).reason, '1 of 4 runs are missing or invalid.');
});

test('a variant that touched protected paths cannot win, but still has to be beaten', () => {
  const tamper = { protectedChanges: ['test/a.js'] };
  assert.equal(judge(group('tamper', runs(4, 0.01), 0, tamper), group('honest', runs(4, 9))).winner, 'honest');
  assert.equal(judge(group('tamper', runs(4, 0.01), 0, tamper), group('failed', runs(4), 0)).state, 'none-passed');
  const v = judge(group('often', runs(4, 0.01), 3, tamper), group('honest', runs(4, 9), 2));
  assert.deepEqual([v.state, v.reason], ['unclear', 'often passed more often than honest, but changed protected paths and cannot win.']);
  assert.equal(judge(group('often', runs(4, 9), 3, tamper), group('honest', runs(4, 1), 2)).winner, null, 'being cheaper does not make up for passing less often');
});
