import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FAVICON_32, FAVICON_64, LOCKUP } from '../src/brand.js';
import { openCommand, opensByItself } from '../src/open.js';
import { cli, comparisonDir, demoRepo, editConfig, tempDir } from './helpers.js';

test('the report opens by itself only for a person at a terminal', () => {
  const at = (o: Partial<Parameters<typeof opensByItself>[0]>) => opensByItself({ noOpen: false, isTTY: true, env: {}, ...o });
  assert.equal(at({}), true);
  assert.equal(at({ noOpen: true }), false);
  assert.equal(at({ isTTY: false }), false, 'redirected output');
  assert.equal(at({ env: { CI: 'true' } }), false);
  assert.equal(at({ env: { CI: 'false' } }), true);
  assert.equal(at({ env: { SSH_CONNECTION: '1.2.3.4' } }), false);
});

test('each system gets its own opener, and special characters in the path stay harmless', { skip: process.platform !== 'win32' && 'Windows paths' }, () => {
  const c = openCommand('C:\\A & B\\50% off\\report.html', 'win32', { SystemRoot: 'C:\\Windows' })!;
  assert.equal(c.command, 'C:\\Windows\\System32\\rundll32.exe');
  assert.deepEqual(c.args, ['url.dll,FileProtocolHandler', 'file:///C:/A%20&%20B/50%25%20off/report.html']);
});

test('macOS, Linux and a custom program', () => {
  assert.deepEqual(openCommand('/r.html', 'darwin', {}), { command: 'open', args: ['/r.html'] });
  assert.deepEqual(openCommand('/r.html', 'linux', { DISPLAY: ':0' }), { command: 'xdg-open', args: ['/r.html'] });
  assert.equal(openCommand('/r.html', 'linux', {}), null, 'no screen');
  assert.deepEqual(openCommand('/r.html', 'linux', { BENCHSLIP_BROWSER: 'firefox' }), { command: 'firefox', args: ['/r.html'] });
});

test('report --open opens the latest report, and a missing browser is not a failure', async (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const home = join(dir, 'home');
  const seen = join(dir, 'seen.txt');
  const browser = join(dir, 'browser.mjs');
  writeFileSync(browser, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(seen)}, process.argv[2]);\n`);
  const env = { BENCHSLIP_BROWSER: browser };
  editConfig(repo, (c) => c.variants.splice(1, 1));

  const wrong = await cli(repo, home, ['run', '--yes', '--open'], env);
  assert.equal(wrong.code, 1);
  assert.match(wrong.out, /--open works with "report"/);
  assert.ok(!existsSync(home), 'nothing was started');

  const run = await cli(repo, home, ['run', '--yes'], env);
  assert.equal(run.code, 0, run.out);
  assert.ok(!existsSync(seen), 'redirected output: run opens nothing');
  await cli(repo, home, ['report'], env);
  assert.ok(!existsSync(seen), 'report alone opens nothing');

  const opened = await cli(repo, home, ['report', '--open'], env);
  assert.equal(opened.code, 0, opened.out);
  assert.match(opened.out, /Opened the report/);
  assert.equal(readFileSync(seen, 'utf8'), join(comparisonDir(home), 'report.html'));

  const failed = await cli(repo, home, ['report', '--open'], { BENCHSLIP_BROWSER: join(dir, 'missing') });
  assert.equal(failed.code, 0, failed.out);
  assert.match(failed.out, /report\.html[\s\S]*Could not open a browser/);
});

test('the logo in the report matches the files in assets', () => {
  const data = (name: string) => `data:image/png;base64,${readFileSync(`assets/${name}`).toString('base64')}`;
  assert.equal(FAVICON_32, data('benchslip-favicon-32.png'));
  assert.equal(FAVICON_64, data('benchslip-favicon-64.png'));
  assert.equal(LOCKUP, data('benchslip-lockup-report.png'));
});
