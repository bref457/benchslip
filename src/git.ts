import { spawnSync } from 'node:child_process';
import { UserError } from './errors.js';

/** Runs git in `cwd` and returns stdout. Variables that point git at another repository are removed. */
export function git(cwd: string, args: string[], extraEnv: NodeJS.ProcessEnv = {}): string {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete env[k];
  const r = spawnSync('git', args, {
    cwd,
    env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...extraEnv },
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    windowsHide: true,
  });
  if (r.error) throw new UserError(`Could not run git: ${r.error.message}`);
  if (r.status !== 0) throw new UserError(`git ${args.find((a) => !a.startsWith('-')) ?? ''} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

export interface RepoState {
  root: string;
  commit: string;
  subject: string;
  dirtyFiles: number;
}

/** Resolves the target repository and start commit without changing anything. */
export function inspectRepo(path: string, ref: string): RepoState {
  let root: string;
  try {
    root = git(path, ['rev-parse', '--show-toplevel']).trim();
  } catch (e) {
    throw new UserError(`${path} is not a usable git repository. ${(e as Error).message}`);
  }
  let commit: string;
  try {
    commit = git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]).trim();
  } catch {
    throw new UserError(`Start commit "${ref}" was not found in ${root}.`);
  }
  return {
    root,
    commit,
    subject: git(root, ['log', '-1', '--format=%s', commit]).trim(),
    dirtyFiles: git(root, ['status', '--porcelain']).split('\n').filter(Boolean).length,
  };
}
