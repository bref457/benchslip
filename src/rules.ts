import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { RuleProfileConfig } from './config.js';
import { UserError } from './errors.js';
import { git } from './git.js';
import { matchesAny } from './glob.js';
import { switchesFor, type Installed, type SetupGroup } from './setup.js';

const RULE_FILES = ['claude.md', 'claude.local.md', 'agents.md'];

/** A relative path inside the repository that Claude Code reads as rules or setup. */
export function isRulePath(path: string): boolean {
  const parts = path.replace(/\\/g, '/').toLowerCase().split('/');
  if (/^[a-z]:|^\//i.test(path) || parts.some((p) => p === '..' || p === '.' || p === '' || p === '.git')) return false;
  return RULE_FILES.includes(parts.at(-1)!) || parts.slice(0, -1).includes('.claude') || parts.join('/') === '.mcp.json';
}

/** A rule profile with file contents read in, so that a resumed comparison uses the same rules. */
export interface ResolvedProfile {
  inherit: boolean;
  keep: string[];
  files: { path: string; base64: string }[];
  /** Missing in comparisons from before this existed. */
  without?: SetupGroup[];
  /** Claude Code settings that leave out `without`. */
  switches?: Record<string, unknown>;
}

/** `installed` is only needed for a profile with `without`. */
export function resolveProfile(name: string, p: RuleProfileConfig, installed: Installed | null = null): ResolvedProfile {
  const files: ResolvedProfile['files'] = [];
  for (const [target, src] of Object.entries(p.files)) {
    if ('text' in src) {
      files.push({ path: target, base64: Buffer.from(src.text).toString('base64') });
      continue;
    }
    if (!existsSync(src.from)) throw new UserError(`Rule profile "${name}": source not found: ${src.from}`);
    for (const file of statSync(src.from).isDirectory() ? walk(src.from) : [src.from]) {
      const rel = relative(src.from, file).replace(/\\/g, '/');
      files.push({ path: rel ? `${target}/${rel}` : target, base64: readFileSync(file).toString('base64') });
    }
  }
  if (p.without.length === 0) return { inherit: p.inherit, keep: p.keep, files };
  if (!installed) throw new Error(`Rule profile "${name}" needs the list of installed parts.`);
  return { inherit: p.inherit, keep: p.keep, files, without: p.without, switches: switchesFor(p.without, installed) };
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : [],
  );
}

export interface AppliedRules {
  removed: string[];
  written: string[];
}

/** Changes rule files inside the clone only. */
export function applyProfile(cloneDir: string, p: ResolvedProfile): AppliedRules {
  const removed: string[] = [];
  if (!p.inherit) {
    const tracked = git(cloneDir, ['ls-files', '-z']).split('\0').filter(Boolean);
    for (const file of tracked) {
      if (!isRulePath(file) || matchesAny(file, p.keep)) continue;
      rmSync(join(cloneDir, file), { force: true });
      removed.push(file);
    }
  }
  for (const f of p.files) {
    const target = join(cloneDir, f.path);
    mkdirSync(dirname(target), { recursive: true });
    const inside = relative(realpathSync.native(cloneDir), realpathSync.native(dirname(target)));
    if (inside.startsWith('..') || isAbsolute(inside)) throw new UserError(`Rule file ${f.path} would be written outside the clone.`);
    // Replace instead of writing through: the repository could contain a link that points outside.
    rmSync(target, { force: true });
    writeFileSync(target, Buffer.from(f.base64, 'base64'));
  }
  return { removed, written: p.files.map((f) => f.path) };
}

/**
 * Files Claude Code would load from outside the clone. `--setting-sources project` alone keeps the
 * global CLAUDE.md, see docs/adr/0002.
 */
export function outsideRuleFiles(cloneDir: string, configDir = claudeConfigDir()): string[] {
  const slash = (p: string) => p.replace(/\\/g, '/');
  const tail = `${basename(dirname(configDir))}/${basename(configDir)}`;
  const out = [`${slash(configDir)}/CLAUDE.md`, `**/${tail}/CLAUDE.md`, `${slash(configDir)}/rules/**`];
  for (let dir = dirname(resolve(cloneDir)); ; dir = dirname(dir)) {
    const base = slash(dir).replace(/\/$/, '');
    for (const f of ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.claude/CLAUDE.md', '.claude/AGENTS.md', '.claude/rules/**']) {
      out.push(`${base}/${f}`);
    }
    if (dirname(dir) === dir) return [...new Set(out)];
  }
}

/**
 * Global allow rules that open a whole tool, such as "Bash(*)". They apply to every variant that inherits
 * the global setup, on top of what the config allows.
 */
export function broadPermissions(configDir = claudeConfigDir()): string[] {
  try {
    const allow = JSON.parse(readFileSync(join(configDir, 'settings.json'), 'utf8')).permissions?.allow;
    if (!Array.isArray(allow)) return [];
    return allow.filter((r) => typeof r === 'string' && (/^(Bash|PowerShell)(\((\*|:\*)\))?$/.test(r) || r.startsWith('mcp__')));
  } catch {
    return [];
  }
}

export function claudeConfigDir(): string {
  return process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude');
}
