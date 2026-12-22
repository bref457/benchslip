import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { deflateSync, inflateSync } from 'node:zlib';
import { findChrome } from '../src/image.js';
import { chunk, cropPng } from '../src/png.js';
import { cli, comparisonDir, demoRepo, editConfig, tempDir } from './helpers.js';

test('finds an installed browser, and a custom one wins', () => {
  const linux = { PATH: ['/a', '/b'].join(process.platform === 'win32' ? ';' : ':') };
  assert.equal(findChrome(linux, 'linux', (p) => p === join('/b', 'chromium')), join('/b', 'chromium'));
  assert.equal(findChrome(linux, 'linux', () => false), null);
  assert.match(findChrome({ ProgramFiles: 'P', 'ProgramFiles(x86)': 'X' }, 'win32', (p) => p.startsWith('X'))!, /chrome\.exe$/);
  assert.match(findChrome({}, 'darwin', () => true)!, /Google Chrome$/);
  assert.equal(findChrome({ BENCHSLIP_CHROME: 'mine' }, 'linux', () => true), 'mine');
  assert.equal(findChrome({ BENCHSLIP_CHROME: 'missing', ...linux }, 'linux', (p) => p !== 'missing'), null, 'no silent fallback');
});

/** A grey PNG in which every pixel of a row has the row number as its value. */
function greyPng(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  const rows = Buffer.concat(Array.from({ length: height }, (_, y) => Buffer.from([0, ...Array(width).fill(y % 256)])));
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

test('cuts off the rows below the picture', () => {
  const cut = cropPng(greyPng(3, 10), 3, 4)!;
  assert.deepEqual([cut.readUInt32BE(16), cut.readUInt32BE(20)], [3, 4]);
  assert.deepEqual([...inflateSync(cut.subarray(41, 41 + cut.readUInt32BE(33)))], [0, 0, 0, 0, 0, 1, 1, 1, 0, 2, 2, 2, 0, 3, 3, 3]);
  assert.equal(cut.subarray(-12).toString('hex'), '0000000049454e44ae426082', 'the well-known last bytes of every PNG file');
  assert.equal(cropPng(greyPng(3, 3), 3, 4), null, 'too few rows');
  assert.equal(cropPng(greyPng(6, 9), 3, 4), null, 'other width, for example on a high-resolution screen');
  assert.equal(cropPng(Buffer.from('no image'), 3, 4), null);
});

test('receipt.png lies next to the report, and the repository name can be hidden afterwards', async (t) => {
  const dir = tempDir(t);
  const repo = demoRepo(dir);
  const home = join(dir, 'home');
  const seen = join(dir, 'page.html');
  // Draws a blank picture in the requested size, and keeps the page it was asked to draw.
  const chrome = join(dir, 'chrome.mjs');
  writeFileSync(chrome, `import { copyFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
const { chunk } = await import(pathToFileURL(${JSON.stringify(resolve('build/src/png.js'))}).href);
const arg = (n) => process.argv.find((a) => a.startsWith('--' + n + '='))?.slice(n.length + 3);
copyFileSync(fileURLToPath(process.argv.at(-1)), ${JSON.stringify(seen)});
const [width, height] = arg('window-size').split(',').map(Number);
const header = Buffer.alloc(13);
header.writeUInt32BE(width, 0);
header.writeUInt32BE(height, 4);
header[8] = 8;
writeFileSync(arg('screenshot'), Buffer.concat([Buffer.from('\\x89PNG\\r\\n\\x1a\\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height)))]));
`);
  const broken = join(dir, 'broken.mjs');
  writeFileSync(broken, 'process.exit(1);');
  const env = { BENCHSLIP_CHROME: chrome };
  editConfig(repo, (c) => c.variants.splice(1, 1));

  const run = await cli(repo, home, ['run', '--yes'], env);
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /Image .*receipt\.png/);
  const out = comparisonDir(home);
  const image = join(out, 'receipt.png');
  const read = (name: string) => readFileSync(join(out, name), 'utf8');
  assert.deepEqual([readFileSync(image).readUInt32BE(16), readFileSync(image).readUInt32BE(20)], [1080, 1350]);
  assert.match(readFileSync(seen, 'utf8'), />demo · 2 runs/);
  assert.match(readFileSync(seen, 'utf8'), /SIMULATED AGENT/, 'the image says so too');
  assert.match(read('report.html'), /href="receipt\.png"/);

  editConfig(repo, (c) => (c.report.includeRepoName = false));
  const hidden = await cli(repo, home, ['report'], env);
  assert.equal(hidden.code, 0, hidden.out);
  for (const text of [readFileSync(seen, 'utf8'), read('report.html'), read('report.md')]) assert.ok(!/\bdemo\b/.test(text), 'no repository name');
  assert.match(readFileSync(seen, 'utf8'), /class="facts">2 runs/);

  const failed = await cli(repo, home, ['report'], { BENCHSLIP_CHROME: broken });
  assert.equal(failed.code, 0, failed.out);
  assert.match(failed.out, /could not draw/);
  assert.ok(!existsSync(image), 'an old image does not survive');
  assert.ok(!read('report.html').includes('receipt.png'));
  assert.match((await cli(repo, home, ['report'])).out, /needs Chrome, Edge or Chromium/);
});
