#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { findClaude } from './claude.js';
import { assertReady, runMissing, startComparison } from './compare.js';
import { CONFIG_NAME, loadConfig } from './config.js';
import { prepareDemo } from './demo.js';
import { dietConfig, groupOf, parseGroups } from './diet.js';
import { UserError } from './errors.js';
import { inspectRepo } from './git.js';
import { initConfig } from './init.js';
import { writeImage } from './image.js';
import { openFile, opensByItself } from './open.js';
import { killRunning } from './proc.js';
import { broadPermissions } from './rules.js';
import { imageHeight, imagePage, IMAGE_WIDTH } from './receipt.js';
import { buildReport, reportHtml, reportMarkdown } from './report.js';
import { needsFix, usd } from './slip.js';
import { detectInstalled, SETUP_GROUPS } from './setup.js';
import { balancedRepeats, findComparison, loadSlips, type Comparison } from './store.js';
import { VERSION } from './version.js';

const HELP = `BenchSlip ${VERSION}
Stop guessing which agent setup works.

Usage:
  benchslip demo   [--no-open]               Try it on a tiny project, free, without Claude Code
  benchslip init   [--dir <folder>]          Write ${CONFIG_NAME}
  benchslip run    [--yes] [--keep]          Compare all variants, then open the report
  benchslip run    --resume [--id <id>]      Finish an interrupted comparison
  benchslip diet   [--only <groups>]         Which parts of your setup cost without helping?
  benchslip report [--open] [--id <id>]      Write the report (HTML, Markdown, image)

Options:
  --config <file>   Config file (default: ./${CONFIG_NAME})
  --only <groups>   With "diet": ${SETUP_GROUPS.join(', ')} (separate with commas)
  --yes             Start without asking
  --keep            Keep the clones after the runs
  --open            With "report": open it in your browser
  --no-open         With "run", "diet" and "demo": do not open the report afterwards
  --real            With "demo": use your own Claude Code, counts towards your plan
  --help, --version

Runs start your own Claude Code and use your plan. BenchSlip sends nothing anywhere.
A clone protects your repository, but it is not a sandbox. See the README.`;

const log = (line = '') => console.log(line);

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = readArgs(argv);
  if (values.version) return log(VERSION), 0;
  const command = positionals[0];
  if (values.help || !command) return log(HELP), values.help ? 0 : 1;
  if (positionals.length > 1) throw new UserError(`Unexpected argument "${positionals[1]}". See "benchslip --help".`);
  if (values.real && command !== 'demo') throw new UserError('--real works with "demo". "run" always starts your own Claude Code.');
  if (values.only !== undefined && command !== 'diet') throw new UserError('--only works with "diet".');
  const configPath = resolve(values.config ?? CONFIG_NAME);

  if (command === 'init') {
    const { path, notes } = initConfig(resolve(values.dir ?? '.'));
    log(`Created ${path}`);
    notes.forEach((n) => log(`  ${n}`));
    log('Next: fill in the task, then run "benchslip run".');
    return 0;
  }
  if (command === 'run') return run(configPath, values);
  if (command === 'diet') {
    if (values.resume) throw new UserError('Continue a diet with "benchslip run --resume".');
    return run(configPath, values, true);
  }
  if (command === 'demo') {
    const real = values.real ?? false;
    const demo = prepareDemo(real);
    for (const [k, v] of Object.entries(demo.env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (!real) log('Free demo: a stand-in replaces Claude Code, and all costs and times are invented.');
    log(`Demo repository: ${demo.repo}\n`);
    return run(demo.configPath, { yes: values.yes ?? !real, keep: values.keep, 'no-open': values['no-open'] });
  }
  if (command === 'report') {
    const config = loadConfig(configPath);
    const { dir, comparison } = findComparison(inspectRepo(config.repo, 'HEAD').root, values.id);
    const html = await writeReport(dir, comparison, config.report);
    if (values.open) await showReport(html);
    return 0;
  }
  throw new UserError(`Unknown command "${command}". See "benchslip --help".`);
}

function readArgs(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        dir: { type: 'string' },
        config: { type: 'string' },
        id: { type: 'string' },
        only: { type: 'string' },
        yes: { type: 'boolean' },
        keep: { type: 'boolean' },
        open: { type: 'boolean' },
        'no-open': { type: 'boolean' },
        real: { type: 'boolean' },
        resume: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (e) {
    throw new UserError(`${(e as Error).message} See "benchslip --help".`);
  }
}

async function run(configPath: string, values: { yes?: boolean; keep?: boolean; resume?: boolean; id?: string; open?: boolean; 'no-open'?: boolean; only?: string }, diet = false): Promise<number> {
  if (values.open) throw new UserError('--open works with "report". "run" opens the report by itself, unless you pass --no-open.');
  if (values.id && !values.resume) throw new UserError('--id works with "run --resume" and "report".');
  const groups = diet ? parseGroups(values.only) : [];
  let config = loadConfig(configPath);
  const claude = findClaude();
  const autoOpen = opensByItself({ noOpen: values['no-open'] ?? false, isTTY: process.stdout.isTTY ?? false, env: process.env });
  let dir: string;
  let comparison: Comparison;

  if (values.resume) {
    const root = inspectRepo(config.repo, 'HEAD').root;
    ({ dir, comparison } = findComparison(root, values.id));
    inspectRepo(root, comparison.repo.startCommit);
    const open = [...loadSlips(dir, comparison).values()].filter((s) => !s.slip?.valid).length;
    log(`Comparison ${comparison.id}, with the settings it was started with.`);
    if (open === 0) {
      log('All runs are done.');
      const html = await writeReport(dir, comparison, config.report);
      if (autoOpen) await showReport(html);
      return 0;
    }
    if (!(await confirm(comparison.config, open, claude.simulated, values.yes))) return 1;
  } else {
    assertReady(config);
    const repo = inspectRepo(config.repo, config.startRef);
    const needed = diet || config.variants.some((v) => config.ruleProfiles[v.rules]!.without.length);
    const installed = needed ? await detectInstalled(claude, repo.root, repo.commit) : null;
    if (diet) config = dietConfig(config, groups, installed!);
    log(`Repository    ${repo.root}`);
    log(`Start commit  ${repo.commit.slice(0, 7)} ${repo.subject}`);
    log(`Task          ${config.task.title}`);
    for (const v of config.variants) log(`Variant       ${v.name}: ${v.model}, ${v.effort ?? 'default'} effort${diet ? '' : `, ${v.rules} rules`}`);
    if (diet) log(`Note: "diet" makes its own variants with ${config.repeats} runs each. "variants" and "repeats" of the config do not apply.`);
    if (config.repeats === 1) log(`Note: one run per variant shows numbers, but names no winner. For that, set "repeats" to ${balancedRepeats(config.variants.length)}.`);
    if (repo.dirtyFiles) log(`Note: ${repo.dirtyFiles} uncommitted changes are not part of the comparison.`);
    if (config.protectedPaths.length === 0) log('Note: no protected paths. An agent could pass the checks by changing them.');
    if (process.env['CLAUDECODE']) log('Note: you are inside a Claude Code session. A normal terminal gives cleaner results.');
    if (!(await confirm(config, config.variants.length * config.repeats, claude.simulated, values.yes))) return 1;
    ({ dir, comparison } = await startComparison(config, repo, claude, log, { installed, diet }));
  }

  const complete = await runMissing(dir, comparison, { claude, keep: values.keep ?? false, log });
  const html = await writeReport(dir, comparison, config.report);
  if (autoOpen) await showReport(html);
  if (!complete) {
    const failed = [...loadSlips(dir, comparison).values()].some((s) => s.slip && needsFix(s.slip));
    log(failed
      ? 'Fix the cause first. "benchslip run --resume" keeps the original settings; after a change to the task, the rules or your setup, start a new one.'
      : 'Continue later with "benchslip run --resume". Finished runs are kept.');
  }
  return complete ? 0 : 2;
}

async function confirm(config: Comparison['config'], runs: number, simulated: boolean, yes?: boolean): Promise<boolean> {
  const { maxCostUsdPerRun: cost, timeoutMinutesPerRun: time } = config.limits;
  log();
  const open = config.variants.filter((v) => config.ruleProfiles[v.rules]!.inherit).map((v) => v.name);
  const broad = broadPermissions();
  if (open.length && broad.length) {
    log(`Warning: your global settings allow ${broad.slice(0, 3).join(', ')}${broad.length > 3 ? ` and ${broad.length - 3} more` : ''}.`);
    log(`  This also applies to ${open.join(', ')}: there the agent can run more than the config lists.`);
    log('  Pushing, gh, ssh and publishing stay blocked, but this is not a sandbox.');
  }
  if (simulated) log('SIMULATED: BENCHSLIP_CLAUDE is set, so a stand-in runs instead of Claude Code.');
  log(`${runs} runs, one after the other. Limits per run: ${usd(cost)} (estimate) and ${time} minutes.`);
  log(`At most about ${usd(cost * runs)} (estimate at API list prices) and ${Math.ceil(time * runs)} minutes of agent time. A run can slightly exceed its cost limit.`);
  if (yes) return true;
  if (!process.stdin.isTTY) throw new UserError('Nothing was started. Confirm in a terminal or pass --yes.');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (/^y(es)?$/i.test((await rl.question('Start? [y/N] ')).trim())) return true;
  } finally {
    rl.close();
  }
  log('Nothing was started.');
  return false;
}

async function showReport(html: string): Promise<void> {
  log((await openFile(html)) ? 'Opened the report in your browser.' : 'Could not open a browser. Open the report file above yourself.');
}

/**
 * Returns the path of the HTML report. What it shows follows the current settings, not those stored with the
 * comparison, so that a name can still be hidden after the runs.
 */
async function writeReport(dir: string, c: Comparison, show: Comparison['config']['report']): Promise<string> {
  const data = buildReport({ ...c, config: { ...c.config, report: show } }, loadSlips(dir, c));
  const image = join(dir, 'receipt.png');
  const drawn = await writeImage(imagePage(data), IMAGE_WIDTH, imageHeight(data), image);
  const html = join(dir, 'report.html');
  writeFileSync(html, reportHtml(data, drawn === 'written' ? 'receipt.png' : null));
  writeFileSync(join(dir, 'report.md'), reportMarkdown(data));
  log();
  log(data.headline);
  log(data.reason);
  data.groups.forEach((g) => log(`  ${g}`));
  log(data.signal);
  log();
  // Only here, not in the report: names of plugins and servers can be private, and reports are made for sharing.
  for (const row of c.diet && !c.simulated ? data.rows.filter((r) => r.winner) : []) {
    log(`To leave out ${groupOf(c, row.name)} in this project, add this to .claude/settings.local.json:`);
    log(JSON.stringify(c.profiles[c.config.variants.find((v) => v.name === row.name)!.rules]!.switches, null, 2));
    log();
  }
  log(`Report  ${html}`);
  log(`        ${join(dirname(html), 'report.md')}`);
  if (drawn === 'written') log(`Image   ${image}`);
  log(`Slips   ${join(dir, 'slips')}`);
  if (drawn === 'no-browser') log('No image: it needs Chrome, Edge or Chromium. Take a screenshot of the receipt instead.');
  if (drawn === 'failed') log('No image: the browser could not draw it. Take a screenshot of the receipt instead.');
  return html;
}

process.on('SIGINT', () => {
  killRunning();
  console.error('\nInterrupted. Finished runs are kept; continue with "benchslip run --resume".');
  process.exit(130);
});

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    console.error(e instanceof UserError ? `Error: ${e.message}` : e);
    process.exitCode = 1;
  },
);
