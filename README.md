<h1 align="center"><img src="https://raw.githubusercontent.com/bref457/benchslip/main/assets/benchslip-logo-bs-lockup.png" alt="BenchSlip" width="420"></h1>

<p align="center">
  <a href="https://github.com/bref457/benchslip/actions/workflows/test.yml"><img src="https://github.com/bref457/benchslip/actions/workflows/test.yml/badge.svg?branch=main" alt="Tests"></a>
  <a href="https://github.com/bref457/benchslip/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
  <a href="https://github.com/bref457/benchslip/blob/main/package.json"><img src="https://img.shields.io/badge/version-0.2.0-blue" alt="Version 0.2.0"></a>
  <a href="#install"><img src="https://img.shields.io/badge/node-20.12%2B-339933" alt="Node.js 20.12 or newer"></a>
</p>

<p align="center"><strong>Stop guessing which agent setup works.</strong></p>

<p align="center"><a href="https://youtu.be/tiwbX9_qLmI">▶ Watch the 32-second video</a></p>

BenchSlip runs the same task on your own repository with several Claude Code setups, checks each result with your own tests, and prints a receipt you can share. A setup is a model, an effort level and a set of rules (CLAUDE.md, skills, plugins, hooks, MCP servers).

The first use case is *unhobbling*: do your heavy, grown rules still help, or do a few lean lines work just as well?

It is a local command line tool for people who already use Claude Code. No account, no server, no telemetry.

Before you rely on it:

- **It is not a sandbox.** It protects your repository from accidents, not your computer from hostile code.
- **Costs are estimates** at API list prices, not your bill.
- **A result holds for one task** on one repository. It is a signal, not proof.

More in [What BenchSlip does not promise](#what-benchslip-does-not-promise).

## A real example

<p align="center">
  <img src="https://raw.githubusercontent.com/bref457/benchslip/main/assets/example-receipt.png" alt="Receipt of a comparison with 9 runs. opus-current: 3 of 3 passed, $0.64, 53.2s. sonnet-current: 3 of 3 passed, $0.29, 40.2s. Winner sonnet-lean: 3 of 3 passed, $0.12, 39.7s. Total estimate $3.22." width="400">
</p>

Real runs from 22 December 2026 on a private web app: one small bug fix, three setups, three runs each.

- `opus-current` and `sonnet-current` used the full daily setup: 132 skills, 8 plugins and 24 MCP servers.
- `sonnet-lean` used two lines of rules, no plugins and no MCP servers.

All nine runs passed, so cost decided. **What this shows:** for this small task, the big setup cost more and did not lead to a better result. **What it does not show:** which part of the setup made the difference, or that lean rules are enough for harder tasks.

### Where the cost came from

On 23 December 2026, the same bug fix ran again: the full setup, the same setup without connectors or without plugins, and a lean one. Claude Sonnet 5.6, four runs per variant, in rotating order. All 16 runs passed.

| Setup | Median cost (estimate) | Range | Median tokens written to cache |
|---|---|---|---|
| Full: 132 skills, 8 plugins, 24 MCP servers | $0.295 | $0.288–0.302 | 64,400 |
| Without the 13 claude.ai connectors | $0.199 | $0.183–0.212 | 39,500 |
| Without plugins | $0.254 | $0.243–0.261 | 53,200 |
| Lean: two lines of rules, no plugins or MCP servers | $0.136 | $0.124–0.152 | 20,500 |

**Was it just a warm cache?** Not in this test. Later runs wrote about as much to the cache as the first ones. Without the connectors, Claude Code wrote about 25,000 fewer tokens per run. At list prices that is about $0.10, which is practically the whole difference.

**What this does not show:** that connectors always cost a third more. This was one short task that did not need them, and each run had to write most of its context to the cache again. In long sessions, or when that context is already cached, the relative difference should be smaller. That was not measured.

## Install

You need Git and [Node.js](https://nodejs.org) 20.12 or newer. For real runs you also need [Claude Code](https://code.claude.com/docs), installed and signed in. The demo works without it.

```bash
npm install -g benchslip
```

To build it from source instead, see [Development](#development).

Automatic tests run on Linux and Windows with Node.js 20 and 24, and after code changes on `main` also on macOS with Node.js 24. They use a stand-in for Claude Code. Real runs have been done on Windows 11 only so far.

## Try the demo, free of charge

```bash
npx benchslip demo
```

This also works without installing BenchSlip first.

The demo compares three variants on a tiny project with a built-in bug. A stand-in replaces Claude Code, so it costs nothing, **its numbers are invented**, and the receipt says so:

```text
Winner: sonnet-lean
It passed the checks as often as opus-current, at 80% lower estimated cost, and clearly more often than sonnet-current.
3 runs per variant: a stronger signal, still not proof for other tasks.
```

At the end the report opens in your browser. `--no-open` prevents that. The demo works in a temporary folder and does not touch your projects.

To run the same demo with your real Claude Code, use `npx benchslip demo --real`. That is 9 runs. It shows the limits and asks before it starts. **It counts towards your plan.**

## Use it on your repository

```bash
cd my-project
benchslip init
benchslip run
benchslip report --open
```

1. `init` writes `benchslip.config.json`. Fill in one real task and check the test commands.
2. `run` shows the plan and the limits, asks for confirmation, then runs the variants one after the other. At the end it writes the report and opens it in your browser.
3. `report` writes the latest report again, and `report --open` also opens it. `--id <id>` picks an older comparison.

Good to know:

- If your plan limit is reached, BenchSlip stops. `run --resume` later repeats only what is missing.
- `run --keep` keeps the clones so you can look into them.
- `run --no-open` leaves the browser alone. The report never opens by itself in CI, over SSH or when the output is redirected. `BENCHSLIP_BROWSER` sets a different program to open reports with.

## Find out what to leave out

New in version 0.2.0.

```bash
benchslip diet
```

`diet` answers one question: which parts of your setup cost money without helping with this task? It takes the repository, the task, the checks and the limits from your config and makes its own variants: your full setup, and the same setup without one group each.

| Group | What is left out | Claude Code setting |
|---|---|---|
| `connectors` | claude.ai connectors | `disableClaudeAiConnectors` |
| `plugins` | all active plugins, with their skills and MCP servers. Plugins that ship with Claude Code stay | `enabledPlugins` |
| `mcp-servers` | MCP servers you added yourself or that the repository brings along | `deniedMcpServers` |

- Model and effort come from the first variant in your config that loads the full setup. `variants` and `repeats` of the config do not apply.
- With all three groups there are 16 runs, 4 per variant. `--only connectors,plugins` tests fewer groups. Groups you do not use are dropped.
- Like `run`, it shows the limits and asks before it starts. Continue an interrupted diet with `benchslip run --resume`.

A group is a **clear saving** only if all of this is true:

1. Without it, the checks passed at least as often.
2. The median cost was at least 15% lower.
3. Even the most expensive run without it cost less than the cheapest run with the full setup.

After each run BenchSlip checks what Claude Code really loaded, and stops if a group was still there or something else went missing.

`diet` never changes your settings. It prints the setting for each clear saving in the terminal, so you can add it yourself. The names of your plugins and servers are not in the report, because reports are made for sharing.

A saving says that this task did not need the group, not that the group is useless. Leaving out several groups at once is not measured.

## What you get

Results are stored in `~/.benchslip/`. Each comparison has:

- `receipt.png`: the receipt as an image for sharing, 1080 x 1350 pixels.
- `report.html`: the same receipt, with ranges, notes and the next step in a second view behind "Details".
- `report.md`: everything as Markdown.
- `slips/`: one slip per run as JSON and Markdown, plus the patch. Read the patches before you trust a winner.

An installed Chrome, Edge or Chromium draws the image, without a window and without network access. Without one there is no image, and the rest works as usual. `BENCHSLIP_CHROME` sets the path to a different one.

**The image shows the name of your repository and the task title.** Set `report.includeRepoName` to `false` to hide the name. It also works after the runs: change the setting, then run `report` again. Slips and folder names keep the name, they are meant to stay local.

## Configuration

See [`examples/unhobble.config.json`](https://github.com/bref457/benchslip/blob/main/examples/unhobble.config.json) for a complete file.

| Setting | Meaning |
|---|---|
| `repo`, `startRef` | Repository, and the commit or branch every variant starts from |
| `task` | `title` for the report, plus `text` or `file` with the prompt |
| `setup` | Commands that prepare a fresh clone, such as `npm ci` |
| `checks` | Commands that decide whether a run passed |
| `protectedPaths` | Files the checks rely on. A variant that changes them cannot win |
| `allowedCommands` | Commands the agent may run in addition to the checks |
| `limits` | Cost and time per run, and time per setup or check command |
| `repeats` | Runs per variant. 1 only shows numbers, a winner needs at least 2, better 3 or more. Best is a multiple of the number of variants |
| `ruleProfiles` | See below |
| `variants` | `name`, `model`, `effort` (optional) and `rules` |
| `report.includeTaskText` | Off by default. Puts the task text into the details of the report |
| `report.includeRepoName` | On by default. `false` hides the repository name in the report and the image |

### Rule profiles

- `"inherit": true` loads everything Claude Code normally loads, including your global rules.
- `"inherit": false` loads only what the profile names: no global CLAUDE.md, skills, plugins, hooks or MCP servers, and no rule files of the repository except those listed in `keep`.
- `files` writes rule files into the clone, from `text` or copied `from` a file or folder.
- `without` leaves out parts of an inherited setup: `connectors`, `plugins`, `mcp-servers`. It needs `"inherit": true`. See [the groups](#find-out-what-to-leave-out).

Your real rule files are never changed. Each slip lists which rule files were removed or written in the clone.

## How a winner is chosen

This rule applies from version 0.2.0. Version 0.1.0 was less strict: it named a winner even after one run per variant or at 10% lower cost, and let time decide if costs were close.

A winner has to beat **every** other variant in one of two ways:

1. **It passed the checks clearly more often.** The gap must be so big that chance alone would produce it in at most 5% of cases (one-sided Fisher's exact test). With 3 runs per variant only 3 of 3 against 0 of 3 is enough, with 4 only 4 of 4 against 0 of 4, with 6 also 6 of 6 against 2 of 6. With 2 runs it is never enough.
2. **It passed at least as often and was clearly cheaper.** The median cost must be at least 15% lower, and its most expensive run must cost less than the cheapest run of the other variant. `diet` uses the same line.

Otherwise the report says "No clear winner" and why. There is also no winner with one run per variant, if runs are missing, if nobody passed, or for a variant that changed protected paths. Time and size of the change are shown, but do not count.

"Clear" is a line drawn in advance, not proof. The more variants you compare, the easier one of them looks better by chance.

A run that hits *your* cost or time limit counts as not passed. A run that hits the *account* limit, or fails because of an API error, is invalid and gets repeated.

## What BenchSlip does not promise

- **It is not a sandbox.** Each run works in its own clone without a remote. `git push`, `gh`, `glab`, `ssh`, `scp`, `sftp`, `rsync` and package publishing are denied, and the agent and the checks get no stored Git or GitHub login. That prevents accidents, not a determined attempt to get around it. Checks run code the agent wrote, with your user rights. Do not use BenchSlip with tasks or repositories you do not trust.
- **Your global permission rules apply when `inherit` is true.** Without them, the agent may only edit files in the clone and run the checks and `allowedCommands`. A global rule such as `Bash(*)` lets it run any other command too. `run` warns about that, and the report says if only some variants had it.
- **One run is not proof.** Agents vary from run to run. Results hold for this task on this repository.
- **Checks only see what they test.** A green run can still be bad code. Read the patch.
- **Cost is an estimate** by Claude Code at API list prices. It is not your bill and not your plan usage. The cost limit can be slightly exceeded.
- **A big global setup costs money before the work starts.** With 24 MCP servers and 132 skills, one Opus run used about $0.84 (estimate) in its first two turns. Set `maxCostUsdPerRun` high enough, or such a variant fails on the limit instead of the task.
- **The order can shift costs.** Claude Code caches its start context, so a later run can be cheaper because an earlier one filled the cache. With `repeats`, each round therefore starts with the next variant. This spreads the effect evenly only if `repeats` is a multiple of the number of variants, and it does not remove it. Otherwise the report says so. Compare the token counts too.
- **Effort is what was requested.** Claude Code does not report the level it applied.
- **Redaction is best effort.** Known secret patterns are masked in slips and reports. Look at a report before you share it. Slips contain task text and output and are meant to stay local.
- **`current` is close to your daily setup, not identical.** Uncommitted and ignored files (`.env`, `CLAUDE.local.md`) are not in the clone. A CLAUDE.md in a folder above your repository is not loaded. Auto memory is off.
- **Slips list the shell commands seen in the agent's output** and every denied action, so you can check what happened. Very long commands are shortened and marked. Commands of sub-agents may be missing.
- Rule separation was measured with Claude Code 2.1.354 on Windows. Other versions may behave differently; slips record which plugins and MCP servers were loaded.
- Git submodules and Git LFS are not supported.

BenchSlip itself makes no network requests. Claude Code does, and so may your own setup and check commands.

## Development

```bash
git clone https://github.com/bref457/benchslip.git
cd benchslip
npm install
npm run build
npm link
```

`npm link` makes the `benchslip` command available everywhere. If you prefer not to, write `node /path/to/benchslip/dist/cli.js` instead of `benchslip`.

```bash
npm run typecheck
npm test
npm run demo
```

The tests use the stand-in in `examples/demo/simulated-claude.mjs` and never start Claude Code. Setting `BENCHSLIP_CLAUDE` to its path does the same by hand; `BENCHSLIP_HOME` moves the results folder.

## Roadmap

Ideas, not promises:

- Several tasks in one comparison
- Support for other coding agents
- An optional judge based on Jev, a hosted decision model, for questions that tests cannot answer. It would not run locally: it would need your own API key and send data such as the diff to the provider

## License

MIT
