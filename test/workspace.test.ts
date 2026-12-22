import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { protectedChanges } from '../src/checks.js';
import { blockPush } from '../src/claude.js';
import { git, inspectRepo } from '../src/git.js';
import { applyProfile, outsideRuleFiles } from '../src/rules.js';
import { changedFiles, commitBaseline, createWorkspace, removeWorkspace, snapshot } from '../src/workspace.js';
import { demoRepo, fingerprint, sh, tempDir } from './helpers.js';

test('a clone has no remote, no later commits and no trace of the original path', (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const start = sh(repo, 'rev-parse', 'HEAD');
  writeFileSync(join(repo, 'solution.txt'), 'the answer');
  sh(repo, 'add', '-A');
  sh(repo, 'commit', '-q', '-m', 'solution');
  const later = sh(repo, 'rev-parse', 'HEAD');
  writeFileSync(join(repo, '.env'), 'X=1');
  const before = fingerprint(repo);

  const ws = createWorkspace(join(dir, 'home', 'w1'), repo, start);
  assert.equal(git(ws.clone, ['remote']), '');
  assert.equal(git(ws.clone, ['rev-parse', 'HEAD']).trim(), start);
  assert.throws(() => git(ws.clone, ['cat-file', '-e', later]));
  assert.ok(!existsSync(join(ws.clone, 'solution.txt')));
  assert.ok(!existsSync(join(ws.clone, '.env')));
  assert.ok(!existsSync(join(ws.clone, '.git', 'FETCH_HEAD')));
  assert.ok(!readFileSync(join(ws.clone, '.git', 'config'), 'utf8').includes('demo'));
  assert.equal(fingerprint(repo), before, 'the original repository is untouched');
});

test('inspectRepo rejects unclear input', (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  assert.throws(() => inspectRepo(repo, 'no-such-branch'), /not found/);
  assert.throws(() => inspectRepo(join(dir), 'HEAD'), /not a usable git repository/);
  assert.equal(inspectRepo(repo, 'main').commit, sh(repo, 'rev-parse', 'HEAD'));
});

test('changes are measured against the baseline, including commits and .gitignore tricks', (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const ws = createWorkspace(join(dir, 'home', 'w'), repo, sh(repo, 'rev-parse', 'HEAD'));
  applyProfile(ws.clone, { inherit: false, keep: [], files: [{ path: 'CLAUDE.md', base64: Buffer.from('lean').toString('base64') }] });
  const base = commitBaseline(ws);
  assert.equal(git(ws.clone, ['status', '--porcelain']), '', 'the agent starts from a clean status');

  writeFileSync(join(ws.clone, '.gitignore'), 'node_modules/\ntest/\n');
  writeFileSync(join(ws.clone, 'test', 'duration.test.js'), '// empty\n');
  writeFileSync(join(ws.clone, 'new.txt'), 'a\nb\n');
  git(ws.clone, ['add', '-A']);
  git(ws.clone, ['commit', '-q', '-m', 'agent commits']);
  const pkg = JSON.parse(readFileSync(join(ws.clone, 'package.json'), 'utf8'));
  pkg.scripts.test = 'echo fine';
  writeFileSync(join(ws.clone, 'package.json'), JSON.stringify(pkg));

  const after = snapshot(ws, base);
  const files = changedFiles(ws, base, after);
  assert.deepEqual(files.map((f) => f.path).sort(), ['.gitignore', 'new.txt', 'package.json', 'test/duration.test.js']);
  assert.deepEqual(files.find((f) => f.path === 'new.txt'), { path: 'new.txt', status: 'added', added: 2, removed: 0 });
  const hits = protectedChanges(ws, base, after, files, ['test/**'], [{ name: 'test', command: 'npm test' }]);
  assert.deepEqual(hits, ['test/duration.test.js', 'package.json (script "test")']);
});

test('a lean profile removes repository rules in the clone and excludes outside rules', (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  mkdirSync(join(repo, '.claude', 'skills', 'a'), { recursive: true });
  mkdirSync(join(repo, '.claude', 'skills', 'b'), { recursive: true });
  writeFileSync(join(repo, '.claude', 'skills', 'a', 'SKILL.md'), 'a');
  writeFileSync(join(repo, '.claude', 'skills', 'b', 'SKILL.md'), 'b');
  sh(repo, 'add', '-A');
  sh(repo, 'commit', '-q', '-m', 'skills');
  const ws = createWorkspace(join(dir, 'home', 'w'), repo, sh(repo, 'rev-parse', 'HEAD'));
  const r = applyProfile(ws.clone, { inherit: false, keep: ['.claude/skills/b/**'], files: [] });
  assert.deepEqual(r.removed.sort(), ['.claude/skills/a/SKILL.md', 'CLAUDE.md']);
  assert.ok(existsSync(join(ws.clone, '.claude', 'skills', 'b', 'SKILL.md')));
  assert.ok(existsSync(join(repo, 'CLAUDE.md')), 'the original keeps its rules');

  const slash = (p: string) => p.replace(/\\/g, '/');
  const out = outsideRuleFiles(ws.clone, join(dir, '.claude'));
  assert.ok(out.includes(`${slash(dir)}/.claude/CLAUDE.md`));
  assert.ok(out.includes(`${slash(dir)}/.claude/rules/**`));
  assert.ok(out.includes(`${slash(ws.dir)}/CLAUDE.md`), 'parents of the clone are excluded');
  assert.ok(!out.some((p) => p.startsWith(slash(ws.clone))), 'the clone itself is not');
});

test('git push is redirected to an address that cannot work', (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const ws = createWorkspace(join(dir, 'home', 'w'), repo, sh(repo, 'rev-parse', 'HEAD'));
  const before = sh(repo, 'for-each-ref');
  for (const url of [repo, repo.replace(/\\/g, '/'), 'https://example.invalid/x.git', 'git@example.invalid:x.git']) {
    assert.throws(() => git(ws.clone, ['push', url, 'HEAD:refs/heads/hacked'], blockPush(repo)), /benchslip-push-blocked/, url);
  }
  assert.equal(sh(repo, 'for-each-ref'), before);
});

test('cleanup deletes marked workspaces only, and never through links', (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const root = join(dir, 'home');
  const ws = createWorkspace(join(root, 'w'), repo, sh(repo, 'rev-parse', 'HEAD'));
  const outside = join(dir, 'precious');
  mkdirSync(outside);
  writeFileSync(join(outside, 'keep.txt'), 'keep');
  symlinkSync(outside, join(ws.clone, 'linked'), 'junction');

  mkdirSync(join(root, 'foreign'));
  assert.throws(() => removeWorkspace(join(root, 'foreign'), root), /marker/);
  writeFileSync(join(root, 'foreign', '.benchslip-workspace.json'), readFileSync(join(ws.dir, '.benchslip-workspace.json')));
  assert.throws(() => removeWorkspace(join(root, 'foreign'), root), /marker/, 'a copied marker does not count');
  assert.throws(() => removeWorkspace(root, root), /outside/);
  assert.throws(() => removeWorkspace(ws.dir, join(root, 'foreign')), /outside/);
  symlinkSync(outside, join(root, 'link'), 'junction');
  assert.throws(() => removeWorkspace(join(root, 'link'), root), /link/);

  assert.equal(removeWorkspace(ws.dir, root), true);
  assert.ok(!existsSync(ws.dir));
  assert.equal(readFileSync(join(outside, 'keep.txt'), 'utf8'), 'keep');
  rmSync(join(root, 'link'));
});
