# Second Brain OS — Phase 3.1 Research Controls

Targeted update for the working Phase 3 MCP installation. No new dependencies.

## Installation
1. Stop the existing Test 4 in Agent Center and wait for Hermes to confirm a terminal state. The new watchdog cannot retroactively apply to an already-started general task.
2. Stop the Second Brain server and back up the existing project, including .env, database and vault. Review differences if you have edited the files listed in this archive.
3. Extract the archive into the existing Second Brain installation, preserving the server/, src/, and tests/ directories and replacing the listed source files.
4. Start Second Brain using launch-windows.bat. The launcher rebuilds the frontend; the existing database automatically adds the research guard table. This update does not contain .env, credentials, the database, user notes, or the vault. No Hermes config changes are required.
5. Open Agent Center > New task > Research task. Select Quick and enter modelcontextprotocol.io under Allowed domains. Set 3 sources, 3 pages, 5 minutes, 25 tool calls. Keep check existing, save incremental findings and stop on completion enabled.
6. Use the objective: Research the Model Context Protocol from official documentation. Save a concise note with source URLs and relevant tags through the Second Brain MCP. Retrieve the saved note to verify it.
7. Queue and start the task, then monitor the Research budget section. If you want Hermes to save a note, enable MCP write access first. Sync vault to map when done.

## Enforcement
Time-based automatic stop uses the existing authenticated Runs stop endpoint while the Second Brain backend is running, even if the UI is closed or the master password is locked. The watchdog keeps deadline metadata across backend restarts. It cannot force-kill a run or stop an unconfirmed submission with no valid run ID. Tool budgets count only observed gateway events, may miss calls, and request stop rather than blocking execution. Source/page counts, domains, duplicate checks, note saving and objective completion are Hermes instructions, not an enforced network filter. Stop does not undo changes; partial results are only retained if Hermes actually saved them.

## Validation
TypeScript, production build, and all 12 targeted local Hermes, MCP, and security regression tests passed, including timed and observed-tool-call stops, restart retention, lock behavior, and safe stop retry. External-provider acceptance tests were not run. The user's real Windows Hermes gateway still needs the live Test 4 retest.
