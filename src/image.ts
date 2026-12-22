import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cropPng } from './png.js';
import { childEnv, launch, runProcess } from './proc.js';

type Env = NodeJS.ProcessEnv;
/**
 * The page area of a headless window is smaller than the window, and what lies below it can be drawn wrongly
 * (seen on macOS). So the window is taller than the picture, and the extra rows are cut off.
 */
const EXTRA_HEIGHT = 300;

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
        `--window-size=${width},${height + EXTRA_HEIGHT}`,
        `--screenshot=${shot}`,
        pathToFileURL(page).href,
      ],
      cwd: temp,
      env: childEnv(),
      timeoutMs: 30_000,
    });
    const png = existsSync(shot) ? cropPng(readFileSync(shot), width, height) : null;
    if (!png) return 'failed';
    writeFileSync(`${target}.tmp`, png);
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
