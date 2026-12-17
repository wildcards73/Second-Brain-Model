# Second Brain OS — Cumulative Hermes, MCP and Research Controls Update

This archive combines the tested Phase 2 Agent Center, Phase 3 MCP server and Phase 3.1 research controls changes. It contains the missing SecondBrainMcpPanel.tsx and its backend dependencies, as well as the research component and watchdog. It is an incremental update for the existing Second Brain project, not a standalone application.

1. Stop any active Hermes task and the Second Brain server. Back up your existing project, especially .env, data and custom source changes.
2. Open PowerShell in the intended Second Brain project folder. Verify Test-Path .\package.json returns True.
3. Extract this entire ZIP directly into that project folder, preserving server/, src/, and tests/ subdirectories. Replace the listed source files. The archive does not contain the live vault, database, credentials, .env or node_modules.
4. Verify Test-Path .\src\components\SecondBrainMcpPanel.tsx, Test-Path .\src\components\ResearchControlsPanel.tsx, Test-Path .\server\secondBrainMcp.ts and Test-Path .\server\researchGuard.ts all return True.
5. Run npm install (the MCP SDK and Zod must be installed); then run .\launch-windows.bat. The launcher rebuilds the frontend.
6. In the browser press Ctrl+F5 and open Agent Center. Verify both the Second Brain MCP settings panel and the Research Task button appear. Existing local MCP token and configuration are preserved if you use the same Second Brain data directory and .env.
7. Continue the MCP research test in Research Task mode using the Quick preset and modelcontextprotocol.io as the allowed domain.

Time limits request a stop through the authenticated Hermes gateway; observed tool count is best effort. Domain, page, and source limits are agent instructions rather than a network sandbox. See README.md.

If the installation already includes local custom code changes, compare files before replacing them. The build was validated by applying the cumulative archive to our saved Phase 1 source snapshot; the actual Windows installation is not directly accessible from this workspace.
