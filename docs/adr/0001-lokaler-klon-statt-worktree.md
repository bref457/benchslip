# Lokaler Klon statt Git-Worktree

Jeder Run arbeitet in einem eigenen lokalen Klon ohne eingetragenes Remote, in einem Arbeitsordner ausserhalb des Ziel-Repos. Ein Worktree wäre schneller und kleiner, teilt sich aber Branches, Remotes und Git-Config mit dem echten Repo des Nutzers. Ein Agent könnte dort Branches verändern oder pushen.

## Consequences

- Nicht eingecheckte und ignorierte Dateien (z. B. `node_modules`, `.env`) fehlen im Klon.
- Der Klon ist keine Sandbox: Er verhindert nicht, dass ein Agent Pfade ausserhalb anspricht oder an eine ausgeschriebene URL pusht.
