import { extname } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';

export interface ProcOptions {
  command: string;
  /** Without args, `command` is a shell command line written by the user. */
  args?: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  input?: string;
  timeoutMs: number;
  onLine?: (line: string) => void;
}

export interface ProcResult {
  exitCode: number | null;
  timedOut: boolean;
  /** The end of stdout and stderr, mixed in order of arrival. */
  tail: string;
  durationMs: number;
  spawnError: string | null;
}

const TAIL = 16_000;
const running = new Set<ChildProcess>();

export function runProcess(o: ProcOptions): Promise<ProcResult> {
  return new Promise((done) => {
    const started = performance.now();
    const opts = {
      cwd: o.cwd,
      env: o.env,
      windowsHide: true,
      // Own process group on POSIX, so that a timeout reaches grandchildren too.
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'],
    };
    const child = o.args ? spawn(o.command, o.args, opts) : spawn(o.command, { ...opts, shell: true });
    running.add(child);

    let tail = '';
    let timedOut = false;
    let spawnError: string | null = null;
    let finished = false;
    let grace: NodeJS.Timeout | undefined;
    let rest = '';

    const finish = (exitCode: number | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(grace);
      running.delete(child);
      if (rest) o.onLine?.(rest);
      child.stdout.destroy();
      child.stderr.destroy();
      done({ exitCode, timedOut, tail, durationMs: Math.round(performance.now() - started), spawnError });
    };
    const keep = (chunk: string) => {
      tail = (tail + chunk).slice(-TAIL);
    };

    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (!o.onLine) return keep(chunk);
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      lines.forEach((l) => o.onLine!(l));
    });
    child.stderr.setEncoding('utf8').on('data', keep);
    child.stdin.on('error', () => {}); // The process may exit before it reads its input.
    child.stdin.end(o.input ?? '');

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      grace = setTimeout(() => finish(null), 5000);
    }, o.timeoutMs);

    child.on('error', (e) => {
      spawnError = e.message;
      finish(null);
    });
    child.on('close', (code) => finish(timedOut ? null : code));
    // A background process can hold the pipes open after the command itself has ended.
    child.on('exit', (code) => {
      clearTimeout(timer);
      grace ??= setTimeout(() => finish(timedOut ? null : code), 3000);
    });
  });
}

/** A JavaScript file runs with this Node.js, anything else is started directly. */
export function launch(file: string): { command: string; prefix: string[] } {
  return /^\.[cm]?js$/.test(extname(file)) ? { command: process.execPath, prefix: [file] } : { command: file, prefix: [] };
}

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

/** Stops every process BenchSlip started that is still running. Used on Ctrl+C. */
export function killRunning(): void {
  for (const child of running) killTree(child);
}

/** The end of an output as plain text: no colour codes, and no half line at the start, which could hold half a secret. */
export function plainEnd(output: string, max = 1500): string {
  const text = stripVTControlCharacters(output)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .trim();
  if (text.length <= max) return text;
  const end = text.slice(-max);
  const newline = end.indexOf('\n');
  return newline === -1 ? end : end.slice(newline + 1);
}

/** Environment for setup, checks and the agent. API keys are removed so runs use the signed-in subscription. */
export function childEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'NODE_TEST_CONTEXT']) delete env[k];
  return { ...env, ...extra };
}
