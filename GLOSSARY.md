# BenchSlip

BenchSlip vergleicht auf dem eigenen Repository, welches Agenten-Setup eine Aufgabe besser löst.

## Language

### Vergleich

**Task**:
Die eine Aufgabe, die alle Varianten vom gleichen Start-Commit aus lösen.
_Avoid_: Prompt, Ticket, Job

**Variant**:
Ein benanntes Agenten-Setup aus Modell, Effort und Rule Profile.
_Avoid_: Setup, Kandidat, Konfiguration

**Rule Profile**:
Alle Regeln, die ein Agent in einem Run sieht: die Regeln im Repo und die globalen Regeln des Nutzers, inklusive Skills, Plugins und Hooks.
_Avoid_: Ruleset, CLAUDE.md (ist nur ein Teil davon)

**Setup Group**:
Ein Teil des täglichen Setups, den ein Rule Profile als Ganzes weglassen kann: Konnektoren, Plugins oder eigene MCP-Server.
_Avoid_: Kategorie, Modul

**Diet**:
Eine Comparison aus dem vollen Setup und je einer Variant ohne eine Setup Group. Sie beurteilt jede Gruppe einzeln und kennt keinen Winner.
_Avoid_: Context Diet (Arbeitstitel), Optimierung

**Run**:
Ein einzelner Versuch einer Variant an der Task, in einem eigenen Klon.
_Avoid_: Test, Durchgang, Session

**Comparison**:
Alle Runs, die mit derselben Task, demselben Start-Commit und denselben Checks zusammengehören.
_Avoid_: Benchmark, Experiment

### Bewertung

**Check**:
Ein vom Nutzer festgelegter Befehl, der nach dem Run zeigt, ob das Ergebnis funktioniert.
_Avoid_: Test (ist nur eine Art von Check)

**Protected Path**:
Ein Pfad, den der Agent nicht ändern soll, weil die Checks darauf beruhen. Eine Änderung daran schliesst den Run vom automatischen Gewinnen aus.
_Avoid_: Gesperrter Pfad (BenchSlip verhindert die Änderung nicht)

**Claim**:
Die Schlussaussage des Agenten, ob die Task erledigt ist: done, not-done oder keine klare Aussage.
_Avoid_: Ergebnis, Status

**Winner**:
Die Variant, die jede andere klar schlägt: deutlich öfter bestanden, oder mindestens gleich oft und klar billiger. Oft gibt es keinen Winner.
_Avoid_: Beste Variante

**Invalid Run**:
Ein Run, der nichts über die Variant aussagt, zum Beispiel weil das Abo-Limit erreicht war. Er wird nachgeholt und nie als verloren gezählt.
_Avoid_: Fehlgeschlagener Run (der ist gültig, hat aber nicht bestanden)

### Nachweise

**Slip**:
Der Messbeleg eines einzelnen Runs.
_Avoid_: Receipt, Proof, Log

**Report**:
Die teilbare Auswertung einer Comparison, erstellt aus ihren Slips.
_Avoid_: Dashboard, Slip
