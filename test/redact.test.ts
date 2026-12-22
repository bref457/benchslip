import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesGlob } from '../src/glob.js';
import { createRedactor, redactDeep } from '../src/redact.js';

const redact = createRedactor({ env: { MY_SECRET: 'hunter2hunter2', EDITOR: 'some-editor' }, home: 'C:\\Users\\Someone', paths: { 'C:\\Users\\Someone\\.benchslip\\w\\repo': '<clone>' } });

test('masks known secret shapes', () => {
  const secrets = [
    'sk-ant-api03-abcdefghijklmnop1234', `ghp_${'a'.repeat(36)}`, `github_pat_${'b'.repeat(30)}`, 'AKIAABCDEFGHIJKLMNOP',
    'xoxb-1234567890-abc', `npm_${'c'.repeat(36)}`, 'eyJhbGciOiJI.eyJzdWIiOiIx.abc_def',
  ];
  for (const s of secrets) assert.ok(!redact(`before ${s} after`).includes(s), s);
  assert.equal(redact('DATABASE_PASSWORD=correcthorse'), 'DATABASE_PASSWORD=[redacted]');
  assert.ok(!redact('{"apiKey": "abcdef123456"}').includes('abcdef123456'));
  assert.ok(!redact('https://user:pa55word@host/x').includes('pa55word'));
  assert.ok(!redact('Authorization: Bearer abcdefghijklmnop').includes('abcdefghijklmnop'));
  assert.ok(!redact('-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----').includes('MIIabc'));
});

test('masks values of secret-looking variables but keeps ordinary text', () => {
  assert.equal(redact('got hunter2hunter2 here'), 'got [redacted] here');
  assert.equal(redact('some-editor'), 'some-editor');
  assert.equal(redact('3 tokens used, 12 passed'), '3 tokens used, 12 passed');
});

test('shortens paths in every slash style', () => {
  assert.equal(redact('C:\\Users\\Someone\\.benchslip\\w\\repo\\src\\a.ts'), '<clone>\\src\\a.ts');
  assert.equal(redact('file:///C:/Users/Someone/.benchslip/w/repo/src'), 'file:///<clone>/src');
  assert.equal(redact('c:\\\\Users\\\\someone\\\\x'), '~\\\\x');
  assert.equal(redact('/c/Users/Someone/x'), '~/x');
  assert.equal(redact('C:/Users/Someone2/x'), 'C:/Users/Someone2/x');
});

test('redactDeep reaches nested values', () => {
  assert.deepEqual(redactDeep({ a: ['hunter2hunter2', 1, null] }, redact), { a: ['[redacted]', 1, null] });
});

test('globs', () => {
  const yes: [string, string][] = [['test/a/b.js', 'test/**'], ['test', 'test/**'], ['src/x.test.ts', '**/*.test.*'], ['x.test.ts', '**/*.test.*'], ['Test/A.js', 'test/**'], ['a/b', 'a/']];
  const no: [string, string][] = [['src/test.js', 'test/**'], ['testing/a.js', 'test/**'], ['a/b/c.js', 'a/*.js'], ['axjs', 'a.js']];
  for (const [p, g] of yes) assert.ok(matchesGlob(p, g), `${p} ${g}`);
  for (const [p, g] of no) assert.ok(!matchesGlob(p, g), `${p} ${g}`);
});
