import { FAVICON_32, FAVICON_64, LOCKUP } from './brand.js';
import { judgeDiet, type DietVerdict } from './diet.js';
import { RECEIPT_CSS, receiptHtml } from './receipt.js';
import { createRedactor } from './redact.js';
import { decide, stat, summarize, type Stat, type VariantSummary, type Verdict } from './rank.js';
import { claimedWithoutProof, count, duration, escapeHtml, mdCell, NA, needsFix, plural, usd, type Slip } from './slip.js';
import { balancedRepeats, isOrderBalanced, type Comparison } from './store.js';

export interface ReportRow {
  name: string;
  setup: string;
  /** The winner, or in a diet a group with a clear saving. */
  winner: boolean;
  result: string;
  tone: 'good' | 'bad' | 'muted';
  cost: string;
  costRange: string;
  tokens: string;
  time: string;
  timeRange: string;
  checks: string;
  diff: string;
}

/** The part of the report made for sharing: it has to be honest on its own, even as a screenshot. */
export interface Receipt {
  runs: string;
  lines: { name: string; winner: boolean; tag: string; score: string; cost: string; note: string }[];
  totalLabel: string;
  total: string;
  /** How the winner's cost compares, or why there is no winner. */
  comparison: string[];
  footnotes: string[];
  status: string;
  done: boolean;
}

/** Everything the report shows. Built once, then rendered as HTML and Markdown. */
export interface ReportData {
  simulated: boolean;
  id: string;
  date: string;
  /** null if the settings hide it. */
  repo: string | null;
  commit: string;
  taskTitle: string;
  taskText: string | null;
  /** One line per group of the setup. Empty unless this is a diet. */
  groups: string[];
  reason: string;
  headline: string;
  repeats: number;
  signal: string;
  receipt: Receipt;
  rows: ReportRow[];
  flags: string[];
  nextStep: string;
  footer: string[];
}

export function buildReport(c: Comparison, slips: Map<string, { slip: Slip | null; costs?: (number | null)[] }>, env: NodeJS.ProcessEnv = process.env): ReportData {
  const redact = createRedactor({ env });
  const summaries = c.config.variants.map((variant) => {
    const mine = c.runs.filter((r) => r.variant === variant.name);
    return summarize(variant, mine.flatMap((r) => slips.get(r.runId)?.slip ?? []), mine.length);
  });
  const verdict = decide(summaries);
  const diet = c.diet ? judgeDiet(c, summaries) : null;
  const marked = diet ? diet.groups.filter((g) => g.state === 'clear').map((g) => g.variant) : verdict.winner ? [verdict.winner] : [];
  const n = c.config.repeats;
  const versions = [...new Set(summaries.flatMap((s) => s.slips.map((x) => x.claudeCodeVersion ?? NA)))];
  return {
    simulated: c.simulated,
    id: c.id,
    date: localDate(new Date(c.createdAt)),
    // Comparisons from before this setting existed have no value for it.
    repo: c.config.report.includeRepoName === false ? null : redact(c.repo.name),
    commit: c.repo.startCommit.slice(0, 7),
    taskTitle: redact(c.config.task.title),
    taskText: c.config.report.includeTaskText ? redact(c.config.task.text.trim()) : null,
    groups: diet ? diet.groups.map((g) => `${g.group}: ${g.text}`) : [],
    reason: diet?.reason ?? verdict.reason,
    headline: diet?.headline ?? headlineOf(verdict),
    repeats: n,
    signal: n === 1 ? 'One run per variant: a signal, not proof. A second run can turn out differently.' : `${n} runs per variant: a stronger signal, still not proof for other tasks.`,
    receipt: receipt(c, summaries, verdict, diet, marked, [...slips.values()].flatMap((x) => x.costs ?? (x.slip ? [x.slip.agent.costUsd] : []))),
    rows: summaries.map((s) => row(s, marked, diet !== null)),
    flags: flags(c, summaries),
    nextStep: nextStep(c, summaries, verdict, diet),
    footer: [
      'Cost is an estimate by Claude Code at API list prices. It is not a bill and not your plan usage.',
      'Effort is the requested level. Claude Code does not report the level it applied.',
      `BenchSlip ${c.benchslipVersion}, Claude Code ${versions.join(' and ') || NA}.`,
    ],
  };
}

function headlineOf(v: Verdict): string {
  return v.winner ? `Winner: ${v.winner}` : v.state === 'unclear' ? 'No clear winner' : 'No winner';
}

function row(s: VariantSummary, marked: string[], diet: boolean): ReportRow {
  const valid = s.slips.filter((x) => x.valid);
  const missing = s.planned - s.valid;
  const checks = valid.flatMap((x) => x.checks);
  const tokens = valid.map((x) => x.agent.tokens);
  const total = tokens.every((t) => t !== null) ? stat(tokens.map((t) => t!.input + t!.output + t!.cacheRead + t!.cacheWrite)) : null;
  const med = (pick: (x: Slip) => number) => Math.round(stat(valid.map(pick))?.median ?? 0);
  const single = s.planned === 1;
  const limit = valid.find((x) => x.agent.status !== 'completed');
  const result =
    s.valid === 0 ? (s.slips.length ? 'invalid' : 'not run')
    : missing ? `${s.passed}/${s.valid} passed, ${missing} open`
    : !single ? `${s.passed}/${s.valid} passed`
    : s.passed ? 'passed'
    : limit ? (limit.agent.status === 'time-limit' ? 'time limit' : 'cost limit')
    : 'not passed';
  return {
    name: s.variant.name,
    setup: [s.variant.model, s.variant.effort ?? 'default effort', ...(diet ? [] : [`${s.variant.rules} rules`])].join(' / '),
    winner: marked.includes(s.variant.name),
    result,
    tone: s.valid === 0 || missing ? 'muted' : s.passed === s.valid ? 'good' : 'bad',
    cost: usd(s.cost?.median ?? null),
    costRange: range(s.cost, usd),
    tokens: total ? count(Math.round(total.median)) : NA,
    time: duration(s.time?.median ?? null),
    timeRange: range(s.time, duration),
    checks: checks.length ? `${checks.filter((k) => k.passed).length}/${checks.length}` : NA,
    diff: valid.length ? `${plural(med((x) => x.changes.files.length), 'file')}, +${med((x) => x.changes.added)} -${med((x) => x.changes.removed)}` : NA,
  };
}

function receipt(c: Comparison, all: VariantSummary[], verdict: Verdict, diet: DietVerdict | null, marked: string[], costs: (number | null)[]): Receipt {
  const sum = (pick: (s: VariantSummary) => number) => all.reduce((n, s) => n + pick(s), 0);
  const [planned, valid, passed] = [sum((s) => s.planned), sum((s) => s.valid), sum((s) => s.passed)];
  const known = costs.filter((x) => x !== null);
  const win = all.find((s) => s.variant.name === verdict.winner);
  const checks =
    valid < planned ? `${valid} of ${planned} runs finished, ${passed} passed.`
    : passed === planned ? `All ${planned} runs passed their checks.`
    : `${passed} of ${planned} runs passed.`;
  return {
    runs: valid < planned ? `${valid} of ${planned} runs` : plural(planned, 'run'),
    lines: all.map((s) => {
      const limit = s.planned === 1 && s.slips.find((x) => x.valid && x.agent.status !== 'completed');
      const note = [
        s.time && duration(s.time.median) + (s.valid > 1 ? ' median' : ''),
        limit && (limit.agent.status === 'time-limit' ? 'time limit' : 'cost limit'),
        s.protectedTouched && 'changed protected paths',
        s.valid < s.planned && (s.slips.length ? `${s.planned - s.valid} open` : 'not run'),
      ];
      const winner = marked.includes(s.variant.name);
      return { name: s.variant.name, winner, tag: winner ? (diet ? 'CLEAR SAVING' : 'WINNER') : '', score: s.valid ? `${s.passed}/${s.valid}` : '-', cost: s.cost ? usd(s.cost.median) : '-', note: note.filter(Boolean).join(' · ') };
    }),
    // Repeated attempts cost money too, so they are part of the total.
    totalLabel: known.length < costs.length ? 'TOTAL (at least, est.)' : 'TOTAL (estimate)',
    total: known.length ? usd(known.reduce((a, b) => a + b, 0)) : NA,
    comparison:
      diet ? (diet.groups.length ? diet.groups.map((g) => `${g.group}: ${g.text}`) : [diet.headline, diet.reason])
      : win ? costComparison(win, all)
      : [headlineOf(verdict), verdict.reason],
    footnotes: [
      checks,
      ...(c.baseline.length && c.baseline.every((k) => k.passed) ? ['The checks already passed before any run.'] : []),
      'Costs are API price estimates, not a bill.',
      c.config.repeats === 1 ? 'One task, one run per variant: a signal, not proof.' : 'One task only.',
      ...(diet && diet.groups.length > 1 ? ['Leaving out several groups at once was not measured.'] : []),
    ],
    status: `BENCHSLIP: ${c.simulated ? 'simulated' : valid < planned ? 'not done' : 'done'}`,
    done: !c.simulated && valid === planned,
  };
}

/** The winner's median cost against every other variant, closest first. */
function costComparison(win: VariantSummary, all: VariantSummary[]): string[] {
  const own = win.cost?.median;
  if (own === undefined) return [];
  return all
    .filter((s) => s !== win && s.cost && s.cost.median > 0)
    .map((s) => ({ name: s.variant.name, percent: Math.round((1 - own / s.cost!.median) * 100) }))
    .sort((a, b) => a.percent - b.percent)
    .map(({ name, percent }) => (percent === 0 ? `about the same cost as ${name}` : `${Math.abs(percent)}% ${percent > 0 ? 'cheaper' : 'more expensive'} than ${name}`))
    .map((text, i) => (i === 0 ? `${win.variant.name}: ${text}` : text));
}

function localDate(d: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

function range(s: Stat | null, f: (n: number) => string): string {
  return s && s.min !== s.max ? `${f(s.min)} to ${f(s.max)}` : '';
}

function flags(c: Comparison, all: VariantSummary[]): string[] {
  const out: string[] = [];
  const times = (n: number, total: number) => (total > 1 ? ` (${n} of ${total} runs)` : '');
  for (const s of all) {
    const name = s.variant.name;
    const valid = s.slips.filter((x) => x.valid);
    const claims = valid.filter(claimedWithoutProof);
    if (claims.length) {
      const failed = [...new Set(claims.flatMap((x) => x.checks.filter((k) => !k.passed).map((k) => k.name)))];
      out.push(`${name} said "done", but ${failed.length ? `these checks failed: ${failed.join(', ')}` : 'it changed protected paths'}${times(claims.length, valid.length)}.`);
    }
    const touched = [...new Set(valid.flatMap((x) => x.protectedChanges))];
    if (touched.length) {
      out.push(`${name} changed protected paths ${c.diet ? 'and did not pass' : 'and cannot win'}: ${touched.slice(0, 3).join(', ')}${touched.length > 3 ? ` and ${touched.length - 3} more` : ''}.`);
    }
    if (valid.some((x) => x.checksStale)) out.push(`${name}: a check changed files, so earlier checks did not see the final state.`);
    const unclear = valid.filter((x) => x.agent.status === 'completed' && x.agent.claim === 'unclear').length;
    if (unclear) out.push(`${name} did not clearly say whether it was done${times(unclear, valid.length)}.`);
    const denied = valid.reduce((n, x) => n + x.agent.deniedActions.length, 0);
    if (denied) out.push(`${name} was denied ${plural(denied, 'action')}. See its slip.`);
    if (valid.some((x) => x.warnings.some((w) => w.startsWith('Global setup')))) out.push(`${name} still loaded global setup, although its profile excludes it.`);
    if (s.slips.some((x) => !x.valid)) out.push(`${name} has an invalid run. It does not count for or against the variant.`);
  }
  const broad = all.filter((s) => s.slips.some((x) => x.variant.broadPermissions?.length)).map((s) => s.variant.name);
  if (broad.length && broad.length < all.length) {
    out.push(`${broad.join(' and ')} ran with broader global permissions than the other variants. See the slips.`);
  }
  if (!isOrderBalanced(c)) {
    const later = 'Later runs can look cheaper, because earlier ones may have filled the cache.';
    out.push(
      c.config.repeats === 1
        ? `The variants ran once, in this order: ${c.runs.map((r) => r.variant).join(', ')}. ${later}`
        : `Not every variant ran equally often at every position. ${later} Set "repeats" to a multiple of ${c.config.variants.length} to balance this.`,
    );
  }
  if (c.baseline.length && c.baseline.every((k) => k.passed)) {
    out.push('All checks already passed before any agent ran, so they do not prove that the task was solved.');
  }
  return out;
}

export function nextStep(c: Comparison, all: VariantSummary[], verdict: Verdict, diet: DietVerdict | null = null): string {
  if (c.simulated) return 'Run the comparison with the real Claude Code. This report only shows the format.';
  if (verdict.state === 'incomplete') {
    return all.some((s) => s.slips.some(needsFix))
      ? 'Read the error in the slip first. If the cause is in the task, the rules or the setup, fix it and start a new run: "benchslip run --resume" keeps the original settings and would fail again.'
      : 'Finish the missing runs with "benchslip run --resume".';
  }
  if (verdict.state === 'none-passed' || diet?.state === 'none-passed') return 'Do not change your setup yet. Read the slips, then sharpen the task, fix the checks or raise the limits.';
  if (diet) {
    return diet.groups.some((g) => g.state === 'clear')
      ? 'Check it on a second, different task that does not need these parts either. Then leave them out in this project: "benchslip report" prints the setting in the terminal. BenchSlip never changes your settings.'
      : 'Keep your setup as it is, or try a different task. For this one, no single group made a clear difference.';
  }
  const repeats = balancedRepeats(c.config.variants.length);
  if (verdict.state === 'one-run') return `Set "repeats": ${repeats} and compare again before you change your setup.`;
  if (verdict.state === 'unclear') return `Do not change your setup because of this comparison. ${c.config.repeats < repeats ? `"repeats": ${repeats}` : 'More repeats'} or a different task can show a difference, if there is one.`;
  const win = all.find((s) => s.variant.name === verdict.winner)!;
  const inherit = (s: VariantSummary) => c.config.ruleProfiles[s.variant.rules]!.inherit;
  const sameModel = all.find((s) => s !== win && s.variant.model === win.variant.model && s.variant.effort === win.variant.effort && inherit(s) !== inherit(win));
  const sameRules = all.find((s) => s !== win && s.variant.rules === win.variant.rules && s.variant.model !== win.variant.model);
  const hint =
    sameModel && !inherit(win) ? `the leaner rules in "${win.variant.rules}" look sufficient for this kind of task`
    : sameModel ? `your current rules seem to help on this kind of task`
    : sameRules ? `${win.variant.model} looks like the better choice for this kind of task`
    : `"${win.variant.name}" looks like the better setup for this kind of task`;
  return c.config.repeats < 3
    ? `First sign: ${hint}. Confirm it with "repeats": ${repeats} before you change your setup.`
    : `${hint[0]!.toUpperCase()}${hint.slice(1)}. Check it on a second, different task before you switch for good.`;
}

export function reportMarkdown(r: ReportData): string {
  return [
    '# BenchSlip',
    '',
    ...(r.simulated ? ['> **Simulated agent.** A stand-in replaced Claude Code. These numbers measure nothing.', ''] : []),
    `**${mdCell(r.taskTitle)}**`,
    '',
    `${r.repo ? `${mdCell(r.repo)} at` : 'Commit'} \`${r.commit}\`, ${r.date}`,
    '',
    `## ${mdCell(r.headline)}`,
    '',
    r.reason,
    '',
    ...(r.groups.length ? [...r.groups.map((g) => `- ${mdCell(g)}`), ''] : []),
    `_${r.signal}_`,
    '',
    `**${r.receipt.totalLabel}: ${r.receipt.total}**`,
    '',
    '| Variant | Result | Cost (estimate) | Time | Checks | Changes | Tokens |',
    '|---|---|---|---|---|---|---|',
    ...r.rows.map((x) => {
      const name = `${x.winner ? '**' : ''}${mdCell(x.name)}${x.winner ? '**' : ''}<br>${mdCell(x.setup)}`;
      const withRange = (v: string, rg: string) => mdCell(v) + (rg ? `<br>${mdCell(rg)}` : '');
      return `| ${[name, x.result, withRange(x.cost, x.costRange), withRange(x.time, x.timeRange), x.checks, x.diff, x.tokens].join(' | ')} |`;
    }),
    '',
    ...(r.flags.length ? ['## Worth knowing', '', ...r.flags.map((f) => `- ${mdCell(f)}`), ''] : []),
    '## Next step',
    '',
    mdCell(r.nextStep),
    '',
    ...(r.taskText ? ['## Task', '', ...r.taskText.split('\n').map((l) => `> ${mdCell(l)}`), ''] : []),
    '---',
    '',
    ...r.footer.flatMap((f) => [mdCell(f), '']),
    `Comparison ${r.id}`,
    '',
  ].join('\n');
}

/** One file with two views: the receipt, and the details behind a link. No script is needed for that. */
export function reportHtml(r: ReportData, imageFile: string | null = null): string {
  const e = escapeHtml;
  const sub = (s: string) => (s ? `<small>${e(s)}</small>` : '');
  const rows = r.rows
    .map(
      (x) => `<tr>
<th scope="row">${e(x.name)}${sub(x.setup)}</th>
<td data-l="Result"><b class="${x.tone}">${e(x.result)}</b></td>
<td data-l="Cost, est.">${e(x.cost)}${sub(x.costRange)}</td>
<td data-l="Time">${e(x.time)}${sub(x.timeRange)}</td>
<td data-l="Checks">${e(x.checks)}</td>
</tr>
<tr class="more"><td colspan="5">${e(x.diff)}; ${e(x.tokens)} tokens</td></tr>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BenchSlip: ${e(r.taskTitle)}</title>
<link rel="icon" type="image/png" sizes="32x32" href="${FAVICON_32}">
<link rel="icon" type="image/png" sizes="64x64" href="${FAVICON_64}">
<style>
${RECEIPT_CSS}html{--u:.5px}
body{padding:32px 16px 40px;font-size:14px;line-height:1.5}
a{color:inherit;text-underline-offset:3px}
.views{margin-top:20px;text-align:center}
.views a+a{margin-left:24px}
.details{display:none;max-width:720px;margin:auto;padding:28px 36px 32px;background:var(--paper);font-size:13px}
.details:target{display:block;scroll-margin-top:32px}
main:has(.details:target)>:not(.details){display:none}
.top{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:20px}
.top .brand{width:130px;margin:0}
.details section,.details footer{border-top:1px solid var(--line);margin-top:20px;padding-top:16px}
h2{margin-bottom:6px;font-size:14px}
.details .verdict{font-size:20px;line-height:1.3}
.details p+p{margin-top:6px}
.soft,small{color:var(--soft)}
table{width:100%;margin-top:16px;border-collapse:collapse}
thead th{padding-bottom:4px;color:var(--soft);font-weight:400}
th,td{text-align:right;vertical-align:top;padding:10px 0 0 14px;white-space:nowrap}
th:first-child,.more td{text-align:left;padding-left:0;white-space:normal;overflow-wrap:anywhere}
td small,th small{display:block;font-size:12px;font-weight:400}
.more td{padding-top:0;color:var(--soft);font-size:12px}
.good{color:var(--green)}.bad{color:var(--bad)}.muted{color:var(--soft)}
.details ul{padding-left:18px}.details li+li{margin-top:4px}
pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}
.details footer{color:var(--soft);font-size:12px}
@media(max-width:600px){
html{--u:.45px}
body{padding:12px 8px 32px}
.receipt{padding-inline:14px}
.details{padding:20px}
thead{display:none}
table,tbody,tr,th,td{display:block;text-align:left}
tr:not(.more){padding-top:12px}
th,td{padding:0;white-space:normal}
tr:not(.more) td{display:flex;justify-content:space-between;gap:12px;text-align:right}
tr:not(.more) td::before{content:attr(data-l);color:var(--soft)}
td small{display:none}
}
@media print{body{background:none;padding:0;print-color-adjust:exact;-webkit-print-color-adjust:exact}.views,.top a{display:none}}
</style>
</head>
<body>
<main>
${receiptHtml(r)}
<nav class="views"><a href="#details">Details</a>${imageFile ? `<a href="${e(imageFile)}">Image for sharing</a>` : ''}</nav>
<div class="details" id="details">
<div class="top"><img class="brand" src="${LOCKUP}" width="551" height="220" alt="BenchSlip"><a href="#receipt">Back to the receipt</a></div>
<p>${e(r.taskTitle)}</p>
<section>
<h2 class="verdict">${e(r.headline)}</h2>
<p>${e(r.reason)}</p>
${r.groups.length ? `<ul>${r.groups.map((g) => `<li>${e(g)}</li>`).join('')}</ul>\n` : ''}<p class="soft">${e(r.signal)}</p>
<table>
<thead><tr><th scope="col">Variant</th><th scope="col">Result</th><th scope="col">Cost, est.</th><th scope="col">Time</th><th scope="col">Checks</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</section>
${r.flags.length ? `<section><h2>Worth knowing</h2><ul>${r.flags.map((f) => `<li>${e(f)}</li>`).join('')}</ul></section>` : ''}
<section><h2>Next step</h2><p>${e(r.nextStep)}</p></section>
${r.taskText ? `<section><h2>Task</h2><pre>${e(r.taskText)}</pre></section>` : ''}
<footer>${r.footer.map((f) => `<p>${e(f)}</p>`).join('')}<p>${r.repo ? `${e(r.repo)} at` : 'Commit'} ${e(r.commit)}, ${e(r.date)}. Comparison ${e(r.id)}</p></footer>
</div>
</main>
</body>
</html>
`;
}
