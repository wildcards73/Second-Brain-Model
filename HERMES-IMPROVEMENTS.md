# Second Brain OS — Hermes improvements

**Superseded setup for profiles:** see [Hermes Profile Management](HERMES-PROFILE-MANAGEMENT.md). The reliability controls remain available, but specialist profile routing avoids changing the default gateway and mobile integration. The original strict inventory mode is still available.

## Upgrade (Windows)
1. Stop Second Brain OS (close its running terminal with Ctrl+C). Make a backup of your installation and local vault/database before updating.
2. Extract the update ZIP directly into your existing Second Brain OS project folder (the folder containing `package.json` and `launch-windows.bat`). Replace matching **source** files. Do not delete your existing folder or vault.
3. The cumulative archive contains previous Hermes Agent Center, MCP, research control, and Windows launcher changes. It must be applied over the existing project, not launched as a standalone application. It contains no .env, vault data, database, or tokens.
4. From PowerShell in the project folder, launch:
   ```powershell
   .\launch-windows.bat
   ```
   If dependencies are missing, run `npm install` first. The launcher uses tsx to load the TypeScript backend on supported Node versions.
5. Open Second Brain at http://127.0.0.1:3000 and refresh the page. Go to Tasks & Agents → Task Center.

Existing settings, notes, tokens and run history are retained. The database creates the receipt table automatically. No MCP token rotation is required. Restart/reconnect Hermes if it has cached the six old tool schemas; `create_note`, `update_note`, and `get_note` now accept `researchTaskId`.

## 1. Reduce Hermes' tool inventory
The Task Center displays the inventory returned by Hermes' authenticated GET /v1/toolsets, not a model-generated guess. General tasks can still use the full current gateway. Research and Knowledge-only scopes require a fresh session and refuse to start if that inventory is unavailable or contains any tools outside the selected scope. Research permits web_search and web extraction/fetch tools plus the six Second Brain MCP tools; Knowledge permits only those six MCP tools. Required research storage additionally needs both create and update tools.

The current Hermes Runs API does not expose a documented per-run toolset override. Second Brain does **not** silently modify your Hermes config or send an invented parameter. For strict research, merge this into the active Hermes profile's config.yaml (preserve your existing platform settings and all MCP registrations):

```yaml
platform_toolsets:
  api_server: [web, mcp-second_brain]
```

For vault-only work, use:

```yaml
platform_toolsets:
  api_server: [mcp-second_brain]
```

Back up the existing config first; do not duplicate the platform_toolsets key. Restart the Hermes gateway using your existing method. Refresh inventory in Second Brain. For a research task with web_search, web_extract and the six MCP tools, the expected count is 8 (actual tools depend on the Hermes version). If Hermes returns additional tools or does not report the needed tools, strict admission blocks the run before submission. Restore your original api_server toolset settings when you want all integrations available again. This configuration affects the entire active Hermes API profile, including API Direct Chat; it does not remove MCP servers or edit their credentials.

This is a **preflight inventory check**, not a sandbox, not a network domain allowlist, and not an enforcement mechanism for toolset changes after admission. Profile routing is now available through the Settings → Connections profile registry; see the profile management guide. If you choose General/unrestricted, all gateway tools may be exposed. Tool scope reduction can reduce prompt size but does not guarantee token usage, because saved context and model behavior also contribute.

Hermes documentation:
- https://hermesagent.com/docs/user-guide/features/api-server
- https://hermesagent.com/docs/reference/toolsets-reference

## 2. Require storage verification
New Research tasks default to Require saved note + verified MCP readback. The app checks local MCP configuration and a local (non-sample) vault before admission. Required storage includes a task-specific ID in the agent instructions. The agent must include that ID when using MCP create_note/update_note, then get_note on the same note after the final write. The backend stores the note ID, current content hash, vault identity hash, save time, and readback time, not note content or MCP credentials in receipt metadata.

The saved note must still match its receipt when the run is finalized. If Hermes claims success but writes in a scratch folder, skips readback, loses MCP, or the file changes, the run is marked Failed in Second Brain even if Hermes itself reports completed. The output is retained. A readback may be truncated for long notes, in which case full readback verification is not credited. This establishes local persistence, not research accuracy. Exact duplicate reuse can satisfy storage with a matching readback; it is labeled reused rather than written. The task ID correlates calls from authenticated MCP clients; it is not a second authentication factor or cryptographic proof of the calling agent's identity.

The checkbox can be disabled if you intentionally want output-only research. Other MCP write permissions and privacy checks still apply.

## 3. Organize new notes and prevent duplicates
- Required research notes default to Sources. Other MCP creates still default to Inbox.
- Agents may select one existing starter folder: Inbox, Projects, Reference, Sources. No arbitrary paths or new folders.
- Accessible indexed Markdown is checked before creation. Exact content (line endings and surrounding whitespace normalized; generated title heading ignored) can be reused. A normalized case-insensitive matching title with different content returns the existing note ID and requires a hash-checked append for genuinely new findings. This is exact matching, not semantic duplicate detection.
- Hidden, private, stale, non-indexed, graph-only and oversized notes are excluded, so no private-match information is exposed. Existing notes are not moved or automatically merged.
- A note already attached to a required research task must be reused/updated rather than creating a second one through that task reference.

## Verification checklist

### A. Confirm the connection
Use Settings → Connections → Second Brain MCP panel. Confirm enabled, read-only off, token configured, and the six tools available. If necessary, restart/reconnect Hermes to reload tool schemas.

### B. Confirm strict scope
Choose Research task; tool scope defaults to Research. With the original broad inventory, queue a task and press Start. Expect a scope blocked message if unrelated tools are enabled, with no run submitted. After configuring the narrower API toolset and restarting Hermes, refresh inventory and start the same queued task. It must have no unrelated tools.

### C. End-to-end storage test (Quick, 1 source / 1 page)
Choose Research task, strict Research scope, allowed domain modelcontextprotocol.io, and keep Require saved note + verified MCP readback enabled. Use this prompt:
```
Using only one official page at modelcontextprotocol.io, verify how MCP uses
JSON-RPC messages. Search Second Brain first for existing information.
Save a concise note with the source URL in the Sources folder, or append only
a genuinely new verified finding to an existing matching note. Use the task
reference supplied in the system instructions for the write and final get_note.
Do not save to scratch. Stop after successful readback. If you cannot save
and verify the vault note, report the failure.
```
Expected: note created or updated (or identical note reused), displayed note ID, Vault storage: Note saved and read back / Existing identical note verified, and Completed. Verify the note in the local vault. Check the tool count and token totals.

### D. Negative test
Queue another harmless research task with required storage, but ask it to return the result without saving. If Hermes completes without the actual correlated MCP write or exact reuse plus readback, Second Brain must mark it Failed with an explicit storage verification message. If it follows the required storage instruction and saves, it may succeed; that is correct. Do not disable permissions or change config during an active run merely to force this test.

### E. Duplicate test
Ask Hermes via chat with MCP connected (or Knowledge-only scope) to create a harmless note titled "MCP duplicate verification" with body "A temporary test note.", then ask it to create the exact same note again. Expect duplicatePrevented and the original note ID, not a second file. Ask it to create the same title with different content; expect same_title and no automatic overwrite. Manually remove your test note after verification if desired.

Local regression coverage uses a mocked Hermes gateway and real MCP SDK traffic against a temporary local vault. Your actual Windows Hermes build, model, and gateway toolset configuration still require the above smoke test.
