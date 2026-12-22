import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './proc.js';

type Env = NodeJS.ProcessEnv;

/** After a run, the report opens by itself only where a person is looking at the screen. */
export function opensByItself(o: { noOpen: boolean; isTTY: boolean; env: Env }): boolean {
  const ci = o.env['CI'];
  const remote = o.env['SSH_CONNECTION'] || o.env['SSH_TTY'];
  return !o.noOpen && o.isTTY && !(ci && ci !== 'false' && ci !== '0') && !remote;
}

/** The program that shows a file in the default browser, or null if there is no screen to show it on. */
export function openCommand(file: string, platform: NodeJS.Platform, env: Env): { command: string; args: string[] } | null {
  const custom = env['BENCHSLIP_BROWSER'];
  if (custom) {
    const { command, prefix } = launch(custom);
    return { command, args: [...prefix, file] };
  }
  if (platform === 'win32') {
    // Not "cmd /c start": cmd.exe would interpret characters such as & and % in the path.
    return { command: join(env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'rundll32.exe'), args: ['url.dll,FileProtocolHandler', pathToFileURL(file).href] };
  }
  if (platform === 'darwin') return { command: 'open', args: [file] };
  return env['DISPLAY'] || env['WAYLAND_DISPLAY'] ? { command: 'xdg-open', args: [file] } : null;
}

/** Never throws: a report that does not open must not turn a finished comparison into a failure. */
export function openFile(file: string, env: Env = process.env): Promise<boolean> {
  const c = openCommand(file, process.platform, env);
  if (!c) return Promise.resolve(false);
  return new Promise((done) => {
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      done(ok);
    };
    // Some openers keep running as long as the browser does. No error by then counts as opened.
    const timer = setTimeout(() => finish(true), 3000);
    try {
      // Detached on POSIX, so that Ctrl+C in the terminal does not close the browser.
      const child = spawn(c.command, c.args, { stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' });
      child.on('error', () => finish(false));
      child.on('exit', (code) => finish(code === 0));
      child.unref();
    } catch {
      finish(false);
    }
  });
}
