import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { UserError } from './errors.js';
import { git } from './git.js';

const MARKER = '.benchslip-workspace.json';

export interface Workspace {
  /** Folder with the marker; holds the clone and temporary files. */
  dir: string;
  clone: string;
}

/**
 * Creates an isolated clone that contains only the start commit and its history. Fetching the one
 * commit, instead of `git clone`, means no remote is ever configured, no objects are shared with the
 * user's repository, and later commits (perhaps the solution) are not visible to the agent.
 */
export function createWorkspace(dir: string, repoRoot: string, commit: string): Workspace {
  if (existsSync(dir)) throw new UserError(`Workspace folder already exists: ${dir}`);
  mkdirSync(dir, { recursive: true });
  // The real, long path: rule exclusion and redaction compare paths, and Windows short names would slip through.
  dir = realpathSync.native(dir);
  writeFileSync(join(dir, MARKER), JSON.stringify({ benchslip: true, dir }));
  const clone = join(dir, 'repo');
  git(dir, ['init', '-q', '--template=', '-b', 'benchslip', clone]);
  for (const [k, v] of [
    ['core.longpaths', 'true'],
    ['user.name', 'BenchSlip'],
    ['user.email', 'benchslip@localhost'],
    ['commit.gpgsign', 'false'],
    ['gc.auto', '0'],
    // Newer git versions no longer rely on gc alone for their background work after a commit.
    ['maintenance.auto', 'false'],
  ] as const) git(clone, ['config', k, v]);
  git(clone, ['-c', 'protocol.version=2', 'fetch', '-q', '--no-tags', '--no-write-fetch-head', '--update-shallow', repoRoot, commit]);
  git(clone, [...noHooks(dir), 'reset', '-q', '--hard', commit]);
  return { dir, clone };
}

/**
 * Records setup output and rule files as a commit, so that the agent starts from a clean status in every variant.
 * Returns the tree the agent's changes are measured against.
 */
export function commitBaseline(ws: Workspace): string {
  git(ws.clone, ['add', '-A']);
  git(ws.clone, [...noHooks(ws.dir), 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'Prepare workspace']);
  return git(ws.clone, ['rev-parse', 'HEAD^{tree}']).trim();
}

function noHooks(dir: string): string[] {
  return ['-c', `core.hooksPath=${join(dir, 'no-hooks')}`];
}

/** Hashes the current files as a git tree, without touching the clone's own index. */
export function snapshot(ws: Workspace, baseTree: string): string {
  const index = join(ws.dir, 'snapshot-index');
  const own = join(ws.clone, '.git', 'index');
  // Starting from the clone's index only saves hashing time; read-tree resets its content to the baseline.
  if (existsSync(own)) copyFileSync(own, index);
  const env = { GIT_INDEX_FILE: index };
  // Starting from the baseline keeps tracked files visible even if the agent adds them to .gitignore.
  git(ws.clone, ['read-tree', '--reset', baseTree], env);
  git(ws.clone, ['add', '-A'], env);
  return git(ws.clone, ['write-tree'], env).trim();
}

export interface ChangedFile {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  /** null for binary files */
  added: number | null;
  removed: number | null;
}

export function changedFiles(ws: Workspace, from: string, to: string): ChangedFile[] {
  const flags = ['--no-renames', '--no-ext-diff', '-z'];
  const status = git(ws.clone, ['diff', '--name-status', ...flags, from, to]).split('\0');
  const kinds = new Map<string, ChangedFile['status']>();
  for (let i = 0; i + 1 < status.length; i += 2) {
    kinds.set(status[i + 1]!, status[i] === 'A' ? 'added' : status[i] === 'D' ? 'deleted' : 'modified');
  }
  return git(ws.clone, ['diff', '--numstat', ...flags, from, to])
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [add, del, ...path] = line.split('\t');
      const p = path.join('\t');
      return {
        path: p,
        status: kinds.get(p) ?? 'modified',
        added: add === '-' ? null : Number(add),
        removed: del === '-' ? null : Number(del),
      };
    });
}

export function patchBetween(ws: Workspace, from: string, to: string): string {
  return git(ws.clone, ['diff', '--no-ext-diff', '--no-color', from, to]);
}

/** Marks a workspace the user asked to keep, so that no later cleanup removes it. */
export function keepWorkspace(ws: Workspace): void {
  writeFileSync(join(ws.dir, MARKER), JSON.stringify({ benchslip: true, dir: ws.dir, kept: true }));
}

export function isKept(dir: string): boolean {
  try {
    return JSON.parse(readFileSync(join(dir, MARKER), 'utf8')).kept === true;
  } catch {
    return false;
  }
}

/**
 * Deletes a workspace only if it lies strictly inside `root`, is a real folder and carries a marker
 * that names exactly this folder. Returns false if the operating system still holds files in it.
 */
export function removeWorkspace(dir: string, root: string): boolean {
  const target = resolve(dir);
  if (!existsSync(target)) return true;
  if (lstatSync(target).isSymbolicLink()) throw new UserError(`Refusing to delete a link: ${target}`);
  const real = realpathSync.native(target);
  const rel = relative(realpathSync.native(root), real);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new UserError(`Refusing to delete outside ${root}: ${target}`);
  let marker: { benchslip?: unknown; dir?: unknown } = {};
  try {
    marker = JSON.parse(readFileSync(join(real, MARKER), 'utf8'));
  } catch {
    // handled below
  }
  if (marker.benchslip !== true || marker.dir !== real) throw new UserError(`Refusing to delete a folder without a BenchSlip marker: ${target}`);
  try {
    // The marker goes last, so that an interrupted deletion can be finished later.
    rmSync(join(real, 'repo'), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    rmSync(real, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    return true;
  } catch {
    return false;
  }
}

