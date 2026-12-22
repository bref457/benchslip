# Ein Regelprofil umfasst auch die globalen Regeln

Ein Rule Profile beschreibt alle Regeln, die der Agent sieht, also auch die globalen aus `~/.claude/` mit Skills, Plugins und Hooks. Würden nur Repo-Dateien getauscht, liefen schwere globale Regeln in der schlanken Variante mit, und der Vergleich wäre verfälscht. Die echten Dateien des Nutzers werden dabei nie geändert.

## Umsetzung

Ein Profil ohne globale Regeln startet Claude Code mit `--setting-sources project --strict-mcp-config` und schliesst über `claudeMdExcludes` die globale `CLAUDE.md`, die globalen Rules und alle `CLAUDE.md` oberhalb des Klons aus. Beides zusammen ist nötig: Ohne `claudeMdExcludes` blieb die globale `CLAUDE.md` geladen (gemessen am 22.12.2026 mit Claude Code 2.1.354).

## Considered Options

- `--safe-mode`: Die schlanken Regeln kämen über den System-Prompt statt über `CLAUDE.md`, und Projekt-Skills fehlten.
- Eigenes `CLAUDE_CONFIG_DIR`: trennt am saubersten, braucht aber ein zweites Login.
