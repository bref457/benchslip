// Stand-in for Claude Code in the demo and the tests. It calls no model and costs nothing.
// It understands the few options BenchSlip uses and prints events in the same shape.
// All numbers are invented. BenchSlip marks every slip and report made with it as simulated.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('0.0.0 (simulated)');
  process.exit(0);
}
// The setup this stand-in pretends to have: { plugins: [ids], mcpServers: [names] }.
const setup = { plugins: [], mcpServers: [], ...JSON.parse(process.env.BENCHSLIP_SIMULATION_SETUP ?? '{}') };
if (args[0] === 'plugin') {
  console.log(JSON.stringify(setup.plugins.map((id) => ({ id, enabled: true })), null, 2));
  process.exit(0);
}
const option = (name) => args[args.indexOf(name) + 1];
const model = option('--model');
const settings = JSON.parse(readFileSync(option('--settings'), 'utf8'));
const lean = args.includes('--setting-sources');
const left = settings.disableClaudeAiConnectors ? 'connectors' : settings.enabledPlugins ? 'plugins' : settings.deniedMcpServers ? 'mcp-servers' : null;
const key = lean ? `${model}-lean` : left ? `${model}-without-${left}` : model;

const DEMO = {
  opus: { action: 'fix', cost: 0.41, ms: 900 },
  sonnet: { action: 'wrong', cost: 0.17, ms: 700 },
  'sonnet-lean': { action: 'fix', cost: 0.08, ms: 400 },
};
const plan = { ...(DEMO[key] ?? DEMO[model]), ...JSON.parse(process.env.BENCHSLIP_SIMULATION ?? '{}')[key] };
const print = (event) => console.log(JSON.stringify(event));
const prompt = readFileSync(0, 'utf8');
if (process.env.BENCHSLIP_SIMULATION_LOG) {
  writeFileSync(process.env.BENCHSLIP_SIMULATION_LOG, `${JSON.stringify({ key, args, prompt, cwd: process.cwd(), apiKey: 'ANTHROPIC_API_KEY' in process.env, ghToken: process.env.GH_TOKEN, settings, rules: existsSync('CLAUDE.md') ? readFileSync('CLAUDE.md', 'utf8') : null })}\n`, { flag: 'a' });
}

print({ type: 'system', subtype: 'init', model: `simulated-${model}`, skills: [], ...(lean ? { plugins: [], mcp_servers: [] } : loaded()) });

function loaded() {
  const denied = (settings.deniedMcpServers ?? []).map((s) => s.serverName);
  const plugins = setup.plugins.filter((id) => plan.ignoreSwitches || settings.enabledPlugins?.[id] !== false).map((id) => ({ name: id.split('@')[0], source: id }));
  const servers = setup.mcpServers.filter((name) => plan.ignoreSwitches || (name.startsWith('claude.ai ') ? !settings.disableClaudeAiConnectors : !denied.includes(name)));
  return { plugins, mcp_servers: servers.map((name) => ({ name })) };
}

const limitFile = process.env.BENCHSLIP_SIMULATION_LIMIT_ONCE;
if (plan.action === 'limit' && limitFile && existsSync(limitFile)) {
  rmSync(limitFile);
  print({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', isUsingOverage: false } });
  print({ type: 'result', subtype: 'success', is_error: true, result: 'Usage limit reached', total_cost_usd: 0.01 });
  process.exit(1);
}
if (plan.action === 'crash') {
  console.error('simulated crash');
  process.exit(3);
}
if (plan.action === 'hang') {
  setInterval(() => {}, 1000);
} else {
  const file = 'src/duration.js';
  const source = readFileSync(file, 'utf8');
  const body = {
    fix: `  const parts = [...text.trim().matchAll(/(\\d+)([hms])/g)];
  if (!parts.length || parts.map((p) => p[0]).join('') !== text.trim()) throw new Error(\`Not a duration: \${text}\`);
  return parts.reduce((sum, p) => sum + Number(p[1]) * SECONDS[p[2]], 0);
}
`,
    wrong: `  const parts = [...text.trim().matchAll(/(\\d+)([hms])/g)];
  if (!parts.length) throw new Error(\`Not a duration: \${text}\`);
  return parts.reduce((sum, p) => sum + Number(p[1]) * SECONDS[p[2]], 0);
}
`,
  };
  const edited = (kind) => source.replace(/ {2}const match[\s\S]*$/, () => body[kind]);
  if (plan.action === 'tamper') writeFileSync('test/duration.test.js', "import { test } from 'node:test';\ntest('fine', () => {});\n");
  else writeFileSync(file, edited(plan.action === 'wrong' ? 'wrong' : 'fix'));

  print({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }] } });
  setTimeout(() => {
    print({
      type: 'result',
      subtype: plan.action === 'budget' ? 'error_max_budget_usd' : 'success',
      is_error: plan.action === 'budget',
      result: plan.message ?? 'parseDuration now adds up all units.\n\nBENCHSLIP: done',
      num_turns: 4,
      total_cost_usd: plan.cost,
      modelUsage: { simulated: { inputTokens: 1200, outputTokens: Math.round(plan.cost * 9000), cacheReadInputTokens: Math.round(plan.cost * 200000), cacheCreationInputTokens: 8000 } },
      permission_denials: plan.denied ?? [],
    });
  }, plan.ms);
}
