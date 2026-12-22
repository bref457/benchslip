import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertReady } from '../src/compare.js';
import { loadConfig, parseConfig } from '../src/config.js';
import { initConfig, starterConfig } from '../src/init.js';
import { isRulePath } from '../src/rules.js';
import { VERSION } from '../src/version.js';
import { tempDir } from './helpers.js';

const valid = () => starterConfig('.').config as any;

test('the starter config is valid but refuses to run until it is filled in', () => {
  const c = parseConfig(valid(), '.');
  assert.deepEqual(c.variants.map((v) => [v.name, v.model, v.effort, v.rules]), [
    ['opus-current', 'opus', 'high', 'current'],
    ['sonnet-current', 'sonnet', 'medium', 'current'],
    ['sonnet-lean', 'sonnet', 'medium', 'lean'],
  ]);
  assert.throws(() => assertReady(c), /REPLACE ME/);
});

test('init never replaces an existing config', (t) => {
  const dir = tempDir(t);
  const { path } = initConfig(dir);
  writeFileSync(path, 'mine');
  assert.throws(() => initConfig(dir), /already exists/);
  assert.equal(readFileSync(path, 'utf8'), 'mine');
});

test('init picks up npm scripts and the lock file', (t) => {
  const dir = tempDir(t);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'x', lint: 'y', dev: 'z' } }));
  writeFileSync(join(dir, 'package-lock.json'), '{}');
  const c = parseConfig(starterConfig(dir).config, dir);
  assert.deepEqual(c.checks.map((k) => k.command), ['npm run lint', 'npm test']);
  assert.deepEqual(c.setup, ['npm ci']);
});

test('all problems are reported at once', () => {
  const c = valid();
  c.chekcs = [];
  c.repeats = 0;
  c.variants[0].effort = 'extreme';
  c.variants[1].rules = 'nope';
  c.checks = [];
  assert.throws(() => parseConfig(c, '.'), (e: Error) => {
    for (const part of ['chekcs', 'repeats', 'effort', 'nope', 'checks needs']) assert.ok(e.message.includes(part), part);
    return true;
  });
});

test('names and refs cannot smuggle in paths or options', () => {
  for (const name of ['../x', 'a/b', '', '-x']) {
    const c = valid();
    c.variants[0].name = name;
    assert.throws(() => parseConfig(c, "."), Error, name);
  }
  assert.throws(() => parseConfig({ ...valid(), startRef: '--upload-pack=x' }, '.'), /startRef/);
});

test('rule profiles may only write rule files inside the clone', () => {
  for (const p of ['CLAUDE.md', 'packages/a/CLAUDE.md', 'AGENTS.md', '.claude/skills/x/SKILL.md', '.mcp.json']) assert.ok(isRulePath(p), p);
  for (const p of ['../CLAUDE.md', 'a/../../CLAUDE.md', 'C:/x/CLAUDE.md', '/CLAUDE.md', 'src/index.ts', '.git/CLAUDE.md', '.claude', 'a//CLAUDE.md']) assert.ok(!isRulePath(p), p);
  const c = valid();
  c.ruleProfiles.lean.files = { '../../CLAUDE.md': { text: 'x' } };
  assert.throws(() => parseConfig(c, '.'), /inside the clone/);
});

test('the shipped example configs are valid', () => {
  loadConfig('examples/demo/repo/benchslip.config.json');
  parseConfig(JSON.parse(readFileSync('examples/unhobble.config.json', 'utf8')), 'examples');
});

test('version matches package.json', () => {
  assert.equal(VERSION, JSON.parse(readFileSync('package.json', 'utf8')).version);
});
