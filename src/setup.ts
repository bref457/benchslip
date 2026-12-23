import { readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ClaudeCommand } from './claude.js';
import { UserError } from './errors.js';
import { git } from './git.js';
import { childEnv, runProcess } from './proc.js';

/** Parts of the daily setup that a rule profile can leave out as a whole. */
export const SETUP_GROUPS = ['connectors', 'plugins', 'mcp-servers'] as const;
export type SetupGroup = (typeof SETUP_GROUPS)[number];

/** What Claude Code reported at the start of a run. */
export interface Loaded {
  skills: number;
  plugins: string[];
  mcpServers: string[];
}

/** What has to be named one by one to switch it off. Connectors have one switch for all of them. */
export interface Installed {
  plugins: string[];
  mcpServers: string[];
}

const isConnector = (server: string) => server.startsWith('claude.ai ');
const isPluginServer = (server: string) => server.startsWith('plugin:');

export function loadedFrom(group: SetupGroup, loaded: Loaded): string[] {
  if (group === 'plugins') return loaded.plugins;
  return loaded.mcpServers.filter((s) => (group === 'connectors' ? isConnector(s) : !isConnector(s) && !isPluginServer(s)));
}

/** The Claude Code settings that leave these groups out. */
export function switchesFor(groups: readonly SetupGroup[], installed: Installed): Record<string, unknown> {
  return {
    ...(groups.includes('connectors') ? { disableClaudeAiConnectors: true } : {}),
    ...(groups.includes('plugins') ? { enabledPlugins: Object.fromEntries(installed.plugins.map((id) => [id, false])) } : {}),
    ...(groups.includes('mcp-servers') ? { deniedMcpServers: installed.mcpServers.map((serverName) => ({ serverName })) } : {}),
  };
}

/**
 * Says why a run did not have the setup it should have had, or null. `full` is what the first run with the
 * full setup loaded. Something extra is fine: leaving out one server can bring back another with the same address.
 */
export function setupProblem(without: readonly SetupGroup[], loaded: Loaded | null, full: Loaded | null): string | null {
  if (!loaded) return 'Claude Code did not report what it loaded, so the setup of this run is unknown.';
  for (const group of without) {
    const left = loadedFrom(group, loaded);
    if (left.length) return `Claude Code still loaded ${group} that this variant leaves out: ${left.join(', ')}.`;
  }
  for (const group of SETUP_GROUPS) {
    if (!full || without.includes(group)) continue;
    const now = loadedFrom(group, loaded);
    const missing = loadedFrom(group, full).filter((x) => !now.includes(x));
    if (missing.length) return `The setup changed during the comparison. Missing ${group}: ${missing.join(', ')}.`;
  }
  return null;
}

/** Finds the active plugins and the own MCP servers, for a clone of `commit`. Starts no agent and changes nothing. */
export async function detectInstalled(claude: ClaudeCommand, repoRoot: string, commit: string): Promise<Installed> {
  let out = '';
  const r = await runProcess({
    command: claude.command,
    args: [...claude.prefix, 'plugin', 'list', '--json'],
    // Not the repository: the clone only has what is committed, and that is read below.
    cwd: tmpdir(),
    env: childEnv(),
    timeoutMs: 60_000,
    onLine: (l) => (out += `${l}\n`),
  });
  const active = r.exitCode === 0 ? activePlugins(out) : null;
  if (!active) throw new UserError('Could not read the list of plugins with "claude plugin list --json". Update Claude Code, then try again.');
  const committed = (path: string) => {
    try {
      return parseObject(git(repoRoot, ['show', `${commit}:${path}`]));
    } catch {
      return {};
    }
  };
  const ofRepo = Object.entries(objectAt(committed('.claude/settings.json'), 'enabledPlugins')).flatMap(([id, on]) => (on ? [id] : []));
  // Only the names are used. These files can hold credentials.
  const servers = [userState(), committed('.mcp.json')].flatMap((f) => Object.keys(objectAt(f, 'mcpServers')));
  return { plugins: [...new Set([...active, ...ofRepo])], mcpServers: [...new Set(servers)] };
}

/** Ids of the active plugins, or null if the output is not the expected list. */
export function activePlugins(json: string): string[] | null {
  try {
    const list: unknown = JSON.parse(json);
    if (!Array.isArray(list) || !list.every((p) => typeof p?.id === 'string' && typeof p.enabled === 'boolean')) return null;
    // Plugins that ship with Claude Code cannot be switched off.
    return list.filter((p) => p.enabled && !p.id.endsWith('@builtin')).map((p) => p.id);
  } catch {
    return null;
  }
}

/** Claude Code keeps MCP servers added for the user in `.claude.json`, next to its config folder or, if that was moved, in it. */
function userState(): Record<string, unknown> {
  try {
    return parseObject(readFileSync(join(process.env['CLAUDE_CONFIG_DIR'] || homedir(), '.claude.json'), 'utf8'));
  } catch {
    return {};
  }
}

function parseObject(json: string): Record<string, unknown> {
  const v: unknown = JSON.parse(json.replace(/^\uFEFF/, ''));
  return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
}

function objectAt(o: Record<string, unknown>, key: string): Record<string, unknown> {
  const v = o[key];
  return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
}
