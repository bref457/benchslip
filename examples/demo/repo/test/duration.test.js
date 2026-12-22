import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDuration } from '../src/duration.js';

test('reads a single unit', () => {
  assert.equal(parseDuration('45s'), 45);
  assert.equal(parseDuration('2h'), 7200);
});

test('adds up several units', () => {
  assert.equal(parseDuration('1h30m'), 5400);
  assert.equal(parseDuration('1h2m3s'), 3723);
});

test('rejects text that is only partly a duration', () => {
  assert.throws(() => parseDuration('10m later'));
  assert.throws(() => parseDuration('soon'));
});
