# Changelog

## 0.2.0

**New: `benchslip diet`.** It compares your full setup with the same setup minus one group each: claude.ai connectors, plugins, or your own MCP servers. It shows which group cost money without helping with this task, and prints the Claude Code setting to leave it out. It never changes your settings.

**New: `without` in rule profiles** leaves out the same groups in a normal comparison.

**Changed: a winner needs a clear difference.** It has to beat every other variant: it passed clearly more often, or at least as often at a clearly lower cost. Time no longer decides, and one run per variant names no winner. Reports of older comparisons can therefore lose their winner when you write them again. See [How a winner is chosen](README.md#how-a-winner-is-chosen).

**Changed: the demo makes three runs per variant.** `demo --real` therefore makes 9 runs instead of 3 and uses more of your plan.

Your config files keep working. `init` still writes `"repeats": 1`. Set it to 3 or more if you want a winner.

## 0.1.0

First version: `demo`, `init`, `run` and `report`.
