import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import type { VariantConfig } from './config.js';
import { UserError } from './errors.js';
import { childEnv, launch, runProcess } from './proc.js';
import { outsideRuleFiles } from './rules.js';
import type { Loaded } from './setup.js';

export const CLAIM_INSTRUCTION =
  'End your final message with exactly one last line: "BENCHSLIP: done" if the task is complete, or "BENCHSLIP: not-done" if it is not.';

export interface ClaudeCommand {
  command: string;
  prefix: string[];
  /** true when BENCHSLIP_CLAUDE replaces Claude Code with a stand-in, as in the tests and the demo. */
  simulated: boolean;
}

export function findClaude(env: NodeJS.ProcessEnv = process.env): ClaudeCommand {
  const custom = env['BENCHSLIP_CLAUDE'];
  if (custom) {
    if (!existsSync(custom)) throw new UserError(`BENCHSLIP_CLAUDE points to a missing file: ${custom}`);
    return { ...launch(custom), simulated: true };
  }
  const names = process.platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude'];
  const pathValue = env['PATH'] ?? env['Path'] ?? '';
  for (const dir of pathValue.split(delimiter).filter(Boolean)) {
    for (const name of names) {
      const file = join(dir, name);
      if (!existsSync(file)) continue;
      return { ...(name.endsWith('.cmd') ? launch(shimTarget(file)) : { command: file, prefix: [] }), simulated: false };
    }
  }
  throw new UserError('Claude Code was not found. Install it, sign in once with "claude", then try again.');
}

/** npm installs a .cmd shim on Windows. Starting its target directly avoids cmd.exe quoting rules. */
function shimTarget(shim: string): string {
  const found = [...readFileSync(shim, 'utf8').matchAll(/%(?:~dp0|dp0%)\\?([^"%]+\.(?:exe|cjs|mjs|js))"/gi)].at(-1)?.[1];
  const target = found && join(dirname(shim), found);
  if (!target || !existsSync(target)) throw new UserError(`Could not read the Claude Code launcher ${shim}.`);
  return target;
}

export async function claudeVersion(claude: ClaudeCommand, cwd: string): Promise<string | null> {
  let out = '';
  const r = await runProcess({
    command: claude.command,
    args: [...claude.prefix, '--version'],
    cwd,
    env: childEnv(),
    timeoutMs: 30_000,
    onLine: (l) => (out ||= l.trim()),
  });
  return r.exitCode === 0 && out ? out : null;
}

export interface AgentRequest {
  claude: ClaudeCommand;
  variant: VariantConfig;
  inheritRules: boolean;
  /** Extra settings that leave out parts of the setup. */
  switches?: Record<string, unknown> | undefined;
  taskText: string;
  clone: string;
  /** Folder for the settings file, outside the clone. */
  workDir: string;
  repoRoot: string;
  allowedCommands: string[];
  maxCostUsd: number;
  timeoutMs: number;
}

/** Commands that reach other machines or publish something. No variant may run them. */
export const DENIED_COMMANDS = [
  'git push', 'git remote',
  ...['gh', 'glab', 'ssh', 'scp', 'sftp', 'rsync'].flatMap((c) => [c, `${c}.exe`]),
  'npm publish', 'pnpm publish', 'yarn publish', 'yarn npm publish',
];

export function buildSettings(r: Pick<AgentRequest, 'allowedCommands' | 'inheritRules' | 'clone' | 'switches'>): object {
  const allow = new Set<string>();
  // Claude Code checks each part of a chained command on its own.
  for (const full of r.allowedCommands) {
    for (const cmd of full.split(/&&|\|\||[;|]/).map((c) => c.trim()).filter(Boolean)) {
      for (const tool of ['Bash', 'PowerShell']) {
        allow.add(`${tool}(${cmd})`);
        allow.add(`${tool}(${cmd} *)`);
      }
    }
  }
  // Deny rules win over every allow rule, including a global "Bash(*)" of the user.
  const deny = ['Bash', 'PowerShell'].flatMap((t) => DENIED_COMMANDS.flatMap((c) => [`${t}(${c})`, `${t}(${c} *)`]));
  return {
    ...r.switches,
    permissions: { allow: [...allow], deny },
    ...(r.inheritRules ? {} : { claudeMdExcludes: outsideRuleFiles(r.clone) }),
  };
}

export function buildArgs(r: Pick<AgentRequest, 'variant' | 'inheritRules' | 'maxCostUsd'>, settingsFile: string): string[] {
  return [
    '-p',
    '--model', r.variant.model,
    ...(r.variant.effort ? ['--effort', r.variant.effort] : []),
    '--max-budget-usd', String(r.maxCostUsd),
    '--output-format', 'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--no-chrome',
    '--permission-mode', 'acceptEdits',
    '--permission-prompts', 'none',
    '--settings', settingsFile,
    ...(r.inheritRules ? [] : ['--setting-sources', 'project', '--strict-mcp-config']),
  ];
}

export function buildEnv(r: Pick<AgentRequest, 'variant' | 'repoRoot'>): NodeJS.ProcessEnv {
  const env = childEnv({ CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', GIT_TERMINAL_PROMPT: '0' });
  delete env['CLAUDE_EFFORT'];
  // The environment variable wins over every other effort setting, so a user default cannot change a variant.
  if (r.variant.effort) env['CLAUDE_CODE_EFFORT_LEVEL'] = r.variant.effort;
  else delete env['CLAUDE_CODE_EFFORT_LEVEL'];
  return { ...env, ...withoutLogins(r.repoRoot) };
}

/** Redirects git pushes to an address that cannot work, in addition to the permission rules. */
export function blockPush(repoRoot: string): NodeJS.ProcessEnv {
  const slash = repoRoot.replace(/\\/g, '/');
  const from = ['https://', 'http://', 'ssh://', 'git://', 'git@', `file://${slash.startsWith('/') ? '' : '/'}${slash}`, slash, slash.replace(/\//g, '\\')];
  const env: NodeJS.ProcessEnv = { GIT_CONFIG_COUNT: String(from.length) };
  from.forEach((prefix, i) => {
    env[`GIT_CONFIG_KEY_${i}`] = 'url.benchslip-push-blocked://.pushInsteadOf';
    env[`GIT_CONFIG_VALUE_${i}`] = prefix;
  });
  return env;
}

/**
 * For the agent and the checks, which run its code: no pushes and no stored logins for Git hosts.
 * The GitHub CLI finds its token in the system keyring even with an empty config folder, but a token
 * in the environment wins over it, so an invalid one signs it out.
 */
export function withoutLogins(repoRoot: string): NodeJS.ProcessEnv {
  const env = blockPush(repoRoot);
  const n = Number(env['GIT_CONFIG_COUNT']);
  const blocked = 'benchslip-blocked';
  return {
    ...env,
    GIT_CONFIG_COUNT: String(n + 1),
    [`GIT_CONFIG_KEY_${n}`]: 'credential.helper',
    [`GIT_CONFIG_VALUE_${n}`]: '', // An empty value clears all configured helpers.
    GIT_SSH_COMMAND: blocked,
    GH_TOKEN: blocked,
    GITHUB_TOKEN: blocked,
    GH_ENTERPRISE_TOKEN: blocked,
    GITHUB_ENTERPRISE_TOKEN: blocked,
    GITLAB_TOKEN: blocked,
  };
}

const MAX_COMMANDS = 500;
const COMMAND_START = 8000;
const COMMAND_END = 4000;

function shortenCommand(command: string): string {
  const cut = command.length - COMMAND_START - COMMAND_END;
  if (cut <= 0) return command;
  return `${command.slice(0, COMMAND_START)}\n[${cut} characters not recorded]\n${command.slice(-COMMAND_END)}`;
}

export interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface AgentOutcome {
  /** completed: the agent finished. cost-limit / time-limit: valid, but not passed. The rest says nothing about the variant. */
  status: 'completed' | 'cost-limit' | 'time-limit' | 'account-limit' | 'agent-error';
  error: string | null;
  durationMs: number;
  costUsd: number | null;
  tokens: Tokens | null;
  turns: number | null;
  model: string | null;
  finalMessage: string | null;
  claim: 'done' | 'not-done' | 'unclear';
  deniedActions: string[];
  /** Shell commands seen in the output of the agent. Only very long ones are shortened, and marked. */
  commands: string[];
  loaded: Loaded | null;
}

export async function runAgent(r: AgentRequest): Promise<AgentOutcome> {
  const settingsFile = join(r.workDir, 'settings.json');
  writeFileSync(settingsFile, JSON.stringify(buildSettings(r)));
  const parser = new StreamParser();
  const proc = await runProcess({
    command: r.claude.command,
    args: [...r.claude.prefix, ...buildArgs(r, settingsFile)],
    cwd: r.clone,
    env: buildEnv(r),
    input: `${r.taskText.trim()}\n\n${CLAIM_INSTRUCTION}\n`,
    timeoutMs: r.timeoutMs,
    onLine: (l) => parser.line(l),
  });
  return parser.outcome(proc);
}

type Json = Record<string, any>;

export class StreamParser {
  private init: Json | null = null;
  private result: Json | null = null;
  private limitRejected = false;
  private readonly commands: string[] = [];

  line(text: string): void {
    let e: Json;
    try {
      e = JSON.parse(text);
    } catch {
      return;
    }
    if (!e || typeof e !== 'object') return;
    if (e['type'] === 'system' && e['subtype'] === 'init') this.init ??= e;
    if (e['type'] === 'result') this.result = e;
    if (e['type'] === 'assistant' && Array.isArray(e['message']?.content)) {
      for (const part of e['message'].content) {
        const command = part?.type === 'tool_use' && part.input?.command;
        if (typeof command !== 'string' || this.commands.length > MAX_COMMANDS) continue;
        this.commands.push(this.commands.length < MAX_COMMANDS ? shortenCommand(command) : '[further commands were not recorded]');
      }
    }
    if (e['type'] === 'rate_limit_event') {
      const info = e['rate_limit_info'] ?? {};
      this.limitRejected = info.status === 'rejected' && info.isUsingOverage !== true;
    }
  }

  outcome(proc: { exitCode: number | null; timedOut: boolean; durationMs: number; tail: string; spawnError: string | null }): AgentOutcome {
    const r = this.result;
    const text = typeof r?.['result'] === 'string' ? (r['result'] as string) : null;
    const failed = !r || r['is_error'] === true || r['subtype'] !== 'success';
    let status: AgentOutcome['status'] = 'completed';
    if (proc.timedOut) status = 'time-limit';
    else if (r?.['subtype'] === 'error_max_budget_usd') status = 'cost-limit';
    else if (failed) status = this.limitRejected || r?.['api_error_status'] === 429 ? 'account-limit' : 'agent-error';

    const error =
      status === 'completed' ? null
      : status === 'time-limit' ? 'The time limit for this run was reached.'
      : status === 'cost-limit' ? 'The cost limit for this run was reached.'
      : (proc.spawnError ?? text ?? (proc.tail.trim().slice(-800) || `Claude Code ended with exit code ${proc.exitCode} and no result.`));
    const list = (v: unknown): Json[] => (Array.isArray(v) ? v : []);
    const init = this.init;
    return {
      status,
      error,
      durationMs: proc.durationMs,
      costUsd: typeof r?.['total_cost_usd'] === 'number' ? r['total_cost_usd'] : null,
      tokens: readTokens(r),
      turns: typeof r?.['num_turns'] === 'number' ? r['num_turns'] : null,
      model: typeof init?.['model'] === 'string' ? init['model'] : null,
      finalMessage: text,
      claim: status === 'completed' ? readClaim(text) : 'unclear',
      deniedActions: list(r?.['permission_denials']).map((d) => {
        const detail = d['tool_input']?.command ?? d['tool_input']?.file_path ?? '';
        return `${d['tool_name'] ?? 'unknown'}${detail ? `: ${String(detail).slice(0, 200)}` : ''}`;
      }),
      commands: this.commands,
      loaded: init && {
        skills: list(init['skills']).length,
        // Plugins that ship with Claude Code cannot be switched off and are the same in every variant.
        plugins: list(init['plugins']).filter((p) => !String(p['source'] ?? p['path'] ?? '').includes('builtin')).map((p) => String(p['name'])),
        mcpServers: list(init['mcp_servers']).map((s) => String(s['name'])),
      },
    };
  }
}

function readTokens(r: Json | null): Tokens | null {
  const models = r?.['modelUsage'];
  const t: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  if (models && typeof models === 'object' && Object.keys(models).length) {
    for (const m of Object.values(models as Json)) {
      t.input += m.inputTokens ?? 0;
      t.output += m.outputTokens ?? 0;
      t.cacheRead += m.cacheReadInputTokens ?? 0;
      t.cacheWrite += m.cacheCreationInputTokens ?? 0;
    }
    return t;
  }
  const u = r?.['usage'];
  if (!u || typeof u !== 'object') return null;
  return {
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
  };
}

/** Only the agreed last line counts. Free text is never interpreted. */
export function readClaim(text: string | null): AgentOutcome['claim'] {
  const last = text?.trimEnd().split('\n').at(-1)?.replace(/[`*"]/g, '').trim() ?? '';
  const m = /^BENCHSLIP:\s*(done|not-done)\.?$/i.exec(last);
  return m ? (m[1]!.toLowerCase() as 'done' | 'not-done') : 'unclear';
}
