import { existsSync, mkdtempSync, readFileSync, renameSync, copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { childEnv, launch, runProcess } from './proc.js';

type Env = NodeJS.ProcessEnv;
export type ImageResult = 'written' | 'no-browser' | 'failed';

/** An installed Chrome, Edge or Chromium. BenchSlip brings no browser of its own. */
export function findChrome(env: Env = process.env, platform: NodeJS.Platform = process.platform, exists: (path: string) => boolean = existsSync): string | null {
  const custom = env['BENCHSLIP_CHROME'];
  if (custom) return exists(custom) ? custom : null;
  const candidates =
    platform === 'win32'
      ? [['Google', 'Chrome', 'Application', 'chrome.exe'], ['Microsoft', 'Edge', 'Application', 'msedge.exe']].flatMap((path) =>
          [env['ProgramFiles'], env['ProgramFiles(x86)'], env['LOCALAPPDATA']].flatMap((base) => (base ? [join(base, ...path)] : [])),
        )
    : platform === 'darwin'
      ? ['Google Chrome', 'Microsoft Edge', 'Chromium'].map((name) => `/Applications/${name}.app/Contents/MacOS/${name}`)
      : (env['PATH'] ?? '').split(delimiter).filter(Boolean).flatMap((dir) =>
          ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].map((name) => join(dir, name)),
        );
  return candidates.find(exists) ?? null;
}

/**
 * Lets an installed browser draw the page into a PNG, without a window, with an empty profile and without network.
 * Never throws: a missing image must not turn a finished comparison into a failure.
 */
export async function writeImage(html: string, width: number, height: number, target: string): Promise<ImageResult> {
  let temp: string | null = null;
  try {
    // An old image must not survive: it could show other numbers, or a repository name that is hidden by now.
    rmSync(target, { force: true });
    const chrome = findChrome();
    if (!chrome) return 'no-browser';
    temp = mkdtempSync(join(tmpdir(), 'benchslip-image-'));
    const page = join(temp, 'receipt.html');
    const shot = join(temp, 'receipt.png');
    writeFileSync(page, html);
    const { command, prefix } = launch(chrome);
    await runProcess({
      command,
      args: [
        ...prefix,
        '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
        '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
        '--disable-background-networking', '--disable-component-update', '--host-resolver-rules=MAP * ~NOTFOUND',
        `--user-data-dir=${join(temp, 'profile')}`,
        `--window-size=${width},${height}`,
        `--screenshot=${shot}`,
        pathToFileURL(page).href,
      ],
      cwd: temp,
      env: childEnv(),
      timeoutMs: 30_000,
    });
    if (!isPng(shot, width, height)) return 'failed';
    copyFileSync(shot, `${target}.tmp`);
    renameSync(`${target}.tmp`, target);
    return 'written';
  } catch {
    return 'failed';
  } finally {
    try {
      if (temp) rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // The browser may hold its profile a moment longer. It is only a temporary folder.
    }
  }
}

function isPng(path: string, width: number, height: number): boolean {
  if (!existsSync(path)) return false;
  const b = readFileSync(path);
  return b.length > 24 && b.toString('latin1', 1, 4) === 'PNG' && b.readUInt32BE(16) === width && b.readUInt32BE(20) === height;
}
