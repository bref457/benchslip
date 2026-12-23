import type { CheckResult } from './checks.js';
import type { AgentOutcome } from './claude.js';
import type { ChangedFile } from './workspace.js';

/** The evidence of one run. Everything in it is already redacted when it is written. */
export interface Slip {
  schema: 1;
  benchslipVersion: string;
  comparisonId: string;
  runId: string;
  attempt: number;
  /** true when a stand-in replaced Claude Code. Such a slip measures nothing. */
  simulated: boolean;
  startedAt: string;
  finishedAt: string;
  repo: { name: string; path: string; startCommit: string };
  workspaceId: string;
  task: { title: string; sha256: string; text: string };
  variant: {
    name: string;
    model: string;
    requestedEffort: string | null;
    ruleProfile: string;
    /** Parts of the global setup this variant leaves out. Missing in older slips. */
    without?: string[];
    globalRules: boolean;
    /** Global allow rules that open a whole tool. Missing in slips from before this was recorded. */
    broadPermissions?: string[];
    ruleFilesRemoved: string[];
    ruleFilesWritten: string[];
  };
  claudeCodeVersion: string | null;
  limits: { maxCostUsd: number; timeoutMinutes: number };
  /** valid: says something about the variant. An invalid run is repeated, never counted as lost. */
  valid: boolean;
  invalidReason: string | null;
  /** true if the run is invalid because Claude Code loaded something else than this variant should have. */
  wrongSetup?: boolean;
  passed: boolean;
  agent: AgentOutcome;
  changes: { files: ChangedFile[]; added: number; removed: number };
  protectedChanges: string[];
  checks: CheckResult[];
  /** true if a check changed files, so that earlier checks did not see the final state. */
  checksStale: boolean;
  warnings: string[];
}

export function claimedWithoutProof(s: Slip): boolean {
  return s.valid && s.agent.claim === 'done' && !s.passed;
}

/** An invalid run that would probably fail again, unlike one that hit the account limit. */
export function needsFix(s: Slip): boolean {
  return !s.valid && (s.agent.status === 'agent-error' || s.wrongSetup === true);
}

export const NA = 'not available';

export function usd(n: number | null): string {
  return n === null ? NA : `$${n.toFixed(n > 0 && n < 0.01 ? 4 : 2)}`;
}

export function duration(ms: number | null): string {
  if (ms === null) return NA;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

export function plural(n: number, word: string): string {
  return `${count(n)} ${word}${n === 1 ? '' : 's'}`;
}

export function count(n: number): string {
  return n.toLocaleString('en-US');
}

/** Keeps text on one table row and stops it from becoming markup. */
export function mdCell(s: string): string {
  return s.replace(/\s+/g, ' ').replace(/[\\|`*_<>[\]]/g, '\\$&').trim();
}

function fence(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const f = '`'.repeat(longest + 1);
  return `${f}text\n${text}\n${f}`;
}

export function outcomeLabel(s: Slip): string {
  if (!s.valid) return 'invalid';
  return s.passed ? 'passed' : 'not passed';
}

export function slipMarkdown(s: Slip): string {
  const t = s.agent.tokens;
  const row = (k: string, v: string) => `| ${k} | ${mdCell(v)} |`;
  const lines = [
    `# Slip: ${s.runId} (${outcomeLabel(s)})`,
    '',
    ...(s.simulated ? ['> **Simulated agent.** A stand-in replaced Claude Code. These numbers measure nothing.', ''] : []),
    ...(s.invalidReason ? [`> **Invalid run.** ${mdCell(s.invalidReason)} It does not count for or against the variant.`, ''] : []),
    '| | |',
    '|---|---|',
    row('BenchSlip', s.benchslipVersion),
    row('Claude Code', s.claudeCodeVersion ?? NA),
    row('Started', s.startedAt),
    row('Finished', s.finishedAt),
    row('Repository', `${s.repo.name} (${s.repo.path})`),
    row('Start commit', s.repo.startCommit),
    row('Workspace', s.workspaceId),
    row('Task', `${s.task.title} (sha256 ${s.task.sha256.slice(0, 12)})`),
    row('Model', `${s.variant.model} (reported: ${s.agent.model ?? NA})`),
    row('Effort (requested)', s.variant.requestedEffort ?? 'default'),
    row('Rule profile', `${s.variant.ruleProfile}, global rules ${s.variant.globalRules ? 'on' : 'off'}`),
    ...(s.variant.without?.length ? [row('Left out', s.variant.without.join(', '))] : []),
    row('Rule files removed in the clone', s.variant.ruleFilesRemoved.join(', ') || 'none'),
    row('Rule files written in the clone', s.variant.ruleFilesWritten.join(', ') || 'none'),
    row('Loaded at start', s.agent.loaded ? `${s.agent.loaded.skills} skills, ${s.agent.loaded.plugins.length} plugins, ${s.agent.loaded.mcpServers.length} MCP servers` : NA),
    row('Agent result', s.agent.status),
    row('Agent time', duration(s.agent.durationMs)),
    row('Cost (estimate)', usd(s.agent.costUsd)),
    row('Tokens', t ? `${count(t.input)} in, ${count(t.output)} out, ${count(t.cacheRead)} cache read, ${count(t.cacheWrite)} cache write` : NA),
    row('Claim', s.agent.claim === 'unclear' ? 'no clear statement' : s.agent.claim),
    row('Changes', `${plural(s.changes.files.length, 'file')}, +${s.changes.added} -${s.changes.removed}`),
    row('Protected paths changed', s.protectedChanges.join(', ') || 'none'),
    row('Checks match the final files', s.checks.length === 0 ? NA : s.checksStale ? 'no, a check changed files' : 'yes'),
    row('Broad global permissions', s.variant.broadPermissions ? s.variant.broadPermissions.join(', ') || 'none' : NA),
    row('Denied actions', s.agent.deniedActions.join(', ') || 'none'),
    '',
  ];
  if (s.agent.error) lines.push('## Error', '', fence(s.agent.error), '');
  if (s.warnings.length) lines.push('## Warnings', '', ...s.warnings.map((w) => `- ${mdCell(w)}`), '');
  if (s.checks.length) {
    lines.push('## Checks', '');
    for (const c of s.checks) {
      lines.push(`### ${mdCell(c.name)}: ${c.passed ? 'passed' : c.timedOut ? 'timed out' : `failed, exit code ${c.exitCode ?? NA}`}`, '', fence(`$ ${c.command}\n${c.excerpt}`), '');
    }
  }
  if (s.changes.files.length) {
    lines.push('## Changed files', '', ...s.changes.files.map((f) => `- ${f.status}: ${mdCell(f.path)} (${f.added === null ? 'binary' : `+${f.added} -${f.removed}`})`), '');
  }
  if (s.agent.commands?.length) {
    lines.push('## Commands of the agent', '');
    s.agent.commands.forEach((c, i) => lines.push(`${i + 1}.`, '', fence(c), ''));
  }
  if (s.agent.finalMessage) lines.push('## Final message of the agent', '', fence(s.agent.finalMessage), '');
  lines.push('## Task text', '', fence(s.task.text.trim()), '');
  return lines.join('\n');
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}
