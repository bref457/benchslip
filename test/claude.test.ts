import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { buildArgs, buildEnv, buildSettings, findClaude, readClaim, StreamParser, withoutLogins } from '../src/claude.js';
import { plainEnd } from '../src/proc.js';
import { broadPermissions } from '../src/rules.js';
import { tempDir } from './helpers.js';

const proc = { exitCode: 0, timedOut: false, durationMs: 5, tail: '', spawnError: null };
const parse = (events: object[], over = {}) => {
  const p = new StreamParser();
  p.line('not json');
  events.forEach((e) => p.line(JSON.stringify(e)));
  return p.outcome({ ...proc, ...over });
};
const ok = { type: 'result', subtype: 'success', is_error: false, result: 'x\nBENCHSLIP: done', total_cost_usd: 0.5, num_turns: 3 };

test('reads cost, tokens, claim, denials and what was loaded', () => {
  const o = parse([
    { type: 'system', subtype: 'init', model: 'claude-x', skills: ['a', 'b'], mcp_servers: [{ name: 'm', status: 'ok' }], plugins: [{ name: 'own', source: 'own@market' }, { name: 'core', source: 'core@builtin' }] },
    { ...ok, modelUsage: { a: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 }, b: { inputTokens: 10 } }, permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'git push' } }] },
  ]);
  assert.equal(o.status, 'completed');
  assert.equal(o.costUsd, 0.5);
  assert.deepEqual(o.tokens, { input: 11, output: 2, cacheRead: 3, cacheWrite: 4 });
  assert.equal(o.claim, 'done');
  assert.deepEqual(o.deniedActions, ['Bash: git push']);
  assert.deepEqual(o.loaded, { skills: 2, plugins: ['own'], mcpServers: ['m'] });
});

test('missing numbers stay missing', () => {
  const o = parse([{ type: 'result', subtype: 'success', is_error: false, result: 'x' }]);
  assert.equal(o.costUsd, null);
  assert.equal(o.tokens, null);
  assert.equal(o.loaded, null);
});

test('separates limits of the run from limits of the account', () => {
  assert.equal(parse([{ ...ok, subtype: 'error_max_budget_usd', is_error: true }]).status, 'cost-limit');
  assert.equal(parse([], { timedOut: true, exitCode: null }).status, 'time-limit');
  const rejected = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', isUsingOverage: false } };
  assert.equal(parse([rejected, { ...ok, is_error: true }]).status, 'account-limit');
  assert.equal(parse([{ ...ok, is_error: true, api_error_status: 429 }]).status, 'account-limit');
  assert.equal(parse([{ ...ok, is_error: true, result: 'Please run /login' }]).error, 'Please run /login');
  assert.equal(parse([], { exitCode: 1, tail: 'boom' }).status, 'agent-error');
  assert.equal(parse([rejected, ok]).status, 'completed', 'a finished run counts even if the limit was near');
});

test('only the agreed last line counts as a claim', () => {
  assert.equal(readClaim('All fixed.\n\n`BENCHSLIP: done`\n'), 'done');
  assert.equal(readClaim('BENCHSLIP: not-done'), 'not-done');
  for (const s of ['Everything is done!', 'BENCHSLIP: done\nOne more thing', 'BENCHSLIP: done or not-done', '', null]) assert.equal(readClaim(s), 'unclear');
});

test('only a profile without global rules changes the launch options', () => {
  const variant = { name: 'v', model: 'sonnet', effort: 'medium', rules: 'x' };
  const current = buildArgs({ variant, inheritRules: true, maxCostUsd: 2 }, 's.json');
  const lean = buildArgs({ variant, inheritRules: false, maxCostUsd: 2 }, 's.json');
  assert.deepEqual(lean, [...current, '--setting-sources', 'project', '--strict-mcp-config']);
  assert.ok(![...current, ...lean].some((a) => /bypass|dangerously/i.test(a)));

  const base = { allowedCommands: ['npm run a && npm test'], clone: '/x/w/repo' };
  const a = buildSettings({ ...base, inheritRules: true }) as any;
  const b = buildSettings({ ...base, inheritRules: false }) as any;
  assert.deepEqual(a.permissions, b.permissions, 'every variant gets the same permissions');
  assert.ok(a.permissions.allow.includes('Bash(npm test)') && a.permissions.allow.includes('Bash(npm run a *)'));
  assert.ok(a.permissions.deny.includes('Bash(git push *)') && a.permissions.deny.includes('PowerShell(git remote *)'));
  for (const c of ['gh', 'gh.exe', 'ssh', 'scp', 'npm publish']) {
    for (const s of [a, b]) assert.ok(s.permissions.deny.includes(`Bash(${c} *)`) && s.permissions.deny.includes(`PowerShell(${c})`), c);
  }
  assert.equal(a.claudeMdExcludes, undefined);
  assert.ok(b.claudeMdExcludes.length > 3);
});

test('the environment has no API key, no memory and a fixed effort', () => {
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_EFFORT_LEVEL: 'max' });
  const env = buildEnv({ variant: { name: 'v', model: 'm', effort: 'low', rules: 'r' }, repoRoot: 'C:/r' });
  assert.equal(env['ANTHROPIC_API_KEY'], undefined);
  assert.equal(env['CLAUDE_CODE_EFFORT_LEVEL'], 'low');
  assert.equal(env['CLAUDE_CODE_DISABLE_AUTO_MEMORY'], '1');
  assert.equal(buildEnv({ variant: { name: 'v', model: 'm', effort: null, rules: 'r' }, repoRoot: 'C:/r' })['CLAUDE_CODE_EFFORT_LEVEL'], undefined);
  delete process.env['ANTHROPIC_API_KEY'];
  delete process.env['CLAUDE_CODE_EFFORT_LEVEL'];
});

test('the agent and the checks get no stored Git or GitHub login', () => {
  const env = { ...process.env, GH_TOKEN: 'real', ...withoutLogins('C:/r') };
  const git = spawnSync('git', ['config', '--get-all', 'credential.helper'], { encoding: 'utf8', env });
  assert.equal(git.status, 0, git.stderr);
  assert.equal(git.stdout.split('\n').at(-2), '', 'the last helper is empty, which clears the list');
  const fetch = spawnSync('git', ['ls-remote', 'ssh://git@example.invalid/x.git'], { encoding: 'utf8', env });
  assert.match(fetch.stderr, /benchslip-blocked/);
  const gh = spawnSync('gh', ['auth', 'token'], { encoding: 'utf8', env });
  if (!gh.error) assert.equal(gh.stdout.trim(), 'benchslip-blocked', 'the keyring login of gh is not used');
});

test('recognises global rules that open a whole tool', (t) => {
  const dir = tempDir(t);
  assert.deepEqual(broadPermissions(dir), [], 'no settings file');
  const allow = ['Bash(*)', 'Bash', 'PowerShell(:*)', 'mcp__mail__send', 'Bash(npm *)', 'WebFetch(domain:github.com)'];
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ permissions: { allow } }));
  assert.deepEqual(broadPermissions(dir), allow.slice(0, 4));
});

test('lists the shell commands of the agent', () => {
  const use = (name: string, input: object) => ({ type: 'assistant', message: { content: [{ type: 'text', text: 'x' }, { type: 'tool_use', name, input }] } });
  assert.deepEqual(parse([use('Bash', { command: 'npm test' }), use('Read', { file_path: 'a' }), use('PowerShell', { command: 'dir' }), ok]).commands, ['npm test', 'dir']);
});

test('keeps long commands complete and marks what it leaves out', () => {
  const run = (command: string) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } });
  const long = `cat > a.py <<'E'\n${'x = 1\n'.repeat(1000)}E\ngh auth status`;
  assert.deepEqual(parse([run(long), ok]).commands, [long]);
  const [huge] = parse([run(`start${'y'.repeat(20000)}; ssh host`), ok]).commands;
  assert.match(huge!, /^start/);
  assert.match(huge!, /\n\[8015 characters not recorded\]\n/);
  assert.match(huge!, /; ssh host$/);
  const many = parse([...Array.from({ length: 505 }, (_, i) => run(`echo ${i}`)), ok]).commands;
  assert.equal(many.length, 501);
  assert.equal(many.at(-1), '[further commands were not recorded]');
});

test('check output is plain text and starts with a whole line', () => {
  assert.equal(plainEnd('\u001b[32m✓\u001b[39m ok \u001b[2m12\u001b[2mms\u001b[0m\r\n\u001b]0;title\u0007Grüsse\tb\n'), '✓ ok 12ms\nGrüsse\tb');
  assert.equal(plainEnd('key=abcdefghij\nsecond line', 15), 'second line');
  assert.equal(plainEnd('x'.repeat(20), 15), 'x'.repeat(15));
});

test('finds Claude Code behind an npm launcher', { skip: process.platform !== 'win32' }, (t) => {
  const dir = tempDir(t);
  mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true });
  const target = join(dir, 'node_modules', 'pkg', 'cli.js');
  writeFileSync(target, '');
  writeFileSync(join(dir, 'claude.cmd'), '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\pkg\\cli.js" %*\r\n');
  const found = findClaude({ PATH: ['C:\\nothing', dir].join(delimiter) });
  assert.deepEqual(found, { command: process.execPath, prefix: [target], simulated: false });
  assert.throws(() => findClaude({ PATH: 'C:\\nothing' }), /not found/);
});
