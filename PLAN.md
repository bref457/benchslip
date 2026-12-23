# Plan: BenchSlip MVP

BenchSlip ist eine lokale CLI, die auf dem eigenen Repo misst, welches Agenten-Setup eine Aufgabe besser löst. Begriffe stehen in `GLOSSARY.md`, Grundsatzentscheide in `docs/adr/`.

**Stand 22.12.2026:** MVP gebaut (Schritte 1 bis 8). Vorhanden: Node 24.13.1, npm 11.8.0, Git 2.52.0, Claude Code 2.1.354.

## So läuft ein Vergleich
- `init` legt `benchslip.config.json` mit den drei Beispiel-Varianten an und überschreibt nie eine bestehende Datei.
- `run` prüft Repo und Start-Commit, zeigt Anzahl Runs und Summe der Grenzen und wartet auf Bestätigung (`--yes` überspringt sie).
- Pro Run: lokaler Klon ohne Remote, `setup`-Befehle, Regelprofil einsetzen, Ausgangsstand merken, `claude -p`, Checks, Slip, Patch sichern, Klon löschen (`--keep` behält ihn).
- `report` erzeugt aus den Slips einen Kassenzettel als HTML und Markdown, auf Englisch.
- Klone, Slips und Reports liegen in `~/.benchslip/`. Im Ziel-Repo liegt nur die Config.

## Regeln für ein ehrliches Ergebnis
- **Regelprofil:** «current» lädt alles wie im Alltag, «lean» nur das ausdrücklich Genannte, auch ohne globale Regeln.
- **Gewinner:** Muss jede andere Variante klar schlagen: deutlich öfter bestanden (exakter Test nach Fisher, einseitig, höchstens 5 % Zufall), oder mindestens gleich oft und klar billiger (15 % im Median, Spannen getrennt). Die Zeit entscheidet nicht. Besteht niemand, gibt es keinen Gewinner.
- **Mehrere Runs (`repeats`, Standard 1):** Kosten und Zeit als Median. Bei 1 gibt es keinen Gewinner, nur die Zahlen.
- **Geschützte Pfade geändert:** Der Run wird markiert, die Variante kann nicht automatisch gewinnen.
- **Grenze pro Run erreicht (Standard 5 USD, 30 Minuten):** gültig, aber nicht bestanden.
- **Abo-Limit erreicht:** Run ungültig, Vergleich stoppt, `run --resume` holt Fehlendes nach. Bis dahin kein Gewinner.
- **Behauptung:** Die letzte Zeile `BENCHSLIP: done` oder `not-done` wird mit den Checks verglichen.
- **Kosten** heissen «Schätzung», Effort heisst «angefordert». Fehlende Werte stehen als «not available» da.

## Sicherheit und Datenschutz
- Der Agent darf im Klon Dateien bearbeiten und nur freigegebene Befehle ausführen. `git push` und Remote-Änderungen sind gesperrt, abgelehnte Aktionen stehen im Slip.
- Das README sagt klar: Der Klon schützt das Repo, ist aber keine Sandbox.
- BenchSlip selbst geht nie ins Netz. Eigene `setup`- und Check-Befehle dürfen es.
- `ANTHROPIC_API_KEY` wird für Runs entfernt, Auto-Memory ist aus, `.env` wird nie kopiert.
- Der Report zeigt keinen Aufgabentext (ausser per Config freigegeben), keine Check-Ausgaben und keine absoluten Pfade. Bekannte Secret-Muster werden geschwärzt, ohne Garantie.
- Gelöscht werden nur markierte Klone in `~/.benchslip/`, nie Slips oder Reports.

## Bauschritte
1. **Regel-Trennung prüfen:** zwei Haiku-Läufe, je höchstens 0.30 USD (Schätzwert). Klappt sie nicht, stoppe ich und zeige Alternativen.
2. **Grundgerüst:** TypeScript, Node 20+, MIT, keine Laufzeit-Abhängigkeiten, Tests mit `node:test`. Dazu Config und `init`.
3. **Klone:** anlegen, absichern, aufräumen. Tests belegen, dass das Ziel-Repo unverändert bleibt.
4. **Runner:** Claude Code starten, Zeitgrenze, JSON lesen. Getestet mit nachgebautem `claude`.
5. **Checks und Slip:** Ausgangslage am Start-Commit, geschützte Pfade, veraltete Checks, Schwärzung.
6. **Vergleich:** Reihenfolge, Bestätigung, Abo-Limit, `--resume`.
7. **Report:** Rangregel, HTML und Markdown, Sichtprüfung per Screenshot.
8. **Demo und Doku:** kleines Repo mit eingebautem Fehler, Beispiel-Config, README, Roadmap (Jev/Jeff nur als Idee).

**Fertig ist der MVP**, wenn alle Tests grün sind und die Demo mit nachgebautem `claude` von `init` bis `report` durchläuft. Ein echter Vergleich startet nur mit deiner Freigabe.

## Offene Risiken
- Schritt 1 ist bestanden (22.12.2026), aber mit Zusatz: `--setting-sources project --strict-mcp-config` allein lässt die globale `CLAUDE.md` drin. Erst mit `claudeMdExcludes` ist «lean» sauber. Eine neue Claude-Code-Version kann das ändern, darum gilt der Befund für 2.1.354.
- Woran man das Abo-Limit sicher erkennt, ist unklar. Unklare API-Fehler gelten darum als ungültig, nicht als verloren.
- Globale Freigaben des Nutzers gelten nur bei «current». Abgelehnte Aktionen im Slip machen den Unterschied sichtbar.
- `npx benchslip` geht erst nach einer Veröffentlichung auf npm. Der Name `benchslip` war auf npm und GitHub frei (geprüft am 22.12.2026). Bis dahin gilt `node dist/cli.js`.

## Nicht im MVP
Server, Account, Dashboard, Receipt-API, MCP-Server, parallele Runs, `bypassPermissions`, automatisches Ändern echter Regeln. Kein Commit, kein Push und kein GitHub ohne deinen Auftrag.
