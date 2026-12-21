# Hermes Profile Management — Second Brain OS

## Install this update
1. Close Second Brain OS and back up the project and local vault/database. If a task is currently running, stop it and confirm the result first.
2. Extract the cumulative ZIP directly into the project directory containing launch-windows.bat and package.json. Replace matching source files. No vault, .env, profile key file, database, or model data is included in the ZIP. Do not delete your existing installation.
3. Run ` .\launch-windows.bat ` in PowerShell (or double-click it). The launcher builds the frontend and uses tsx to start the TypeScript backend. The database migration adds profile/observation fields to existing watchdog entries; older tasks use Default Hermes.
4. In Second Brain, open **Settings → Connections → Hermes Profile Management**.

## What is managed
- Default Hermes remains the existing Settings → AI Providers connection. It cannot be removed or redirected here. Direct Chat is unchanged.
- Register a named Hermes profile (shared gateway) or a separately running local gateway. Choose its purpose: General Assistant, Research Agent, Knowledge Organizer, Game Development, Mobile Assistant, or Custom.
- Each registration has its own API_SERVER_KEY. Keys are never sent back in API responses and are not stored in tasks, vault notes, or portable vault backups. They are kept in a hidden backend-only local settings file in the Second Brain data directory, in plaintext like the existing .env credential, with restrictive file mode where supported; protect the PC and your Windows user account. The watchdog needs the credential even when the UI is locked. Manual full-folder backups can contain this file.
- Test a registration, select it for a task, designate one as the research default in Settings → Agent Defaults, rotate the local key, or unlink a connection. Unlinking does not delete the agent, its files, or its sessions in Hermes. Unlinking is blocked while that profile has queued/active tasks. To change a route, register the correct connection; no queued task silently changes destination. Profile names/routes are deliberately immutable after registration. If a route moves, finish the old runs first and re-register.
- Credentials go only to canonical literal numeric loopback HTTP routes, with redirects refused. New profile registration is local UI only and cannot accept arbitrary remote endpoints. The named profile name is part of its URL, not a model instruction.
- A task retains its selected profile and original URL. Run submission, polling, approval/denial, live events, manual stop and the persisted research watchdog use the same route. There is no fallback from one profile to another, even if one disappears. Session continuation is permitted only on the original profile/route; observed specialist scopes require a new session.
- The one-task-at-a-time rule still applies to runs in Second Brain. Hermes Desktop/phone/other clients may have their own activity; this is not a GPU resource scheduler.

## Recommended first profile: research
Create the actual profile in **Hermes Desktop's Agents roster** (or Hermes dashboard). Use New agent and clone from the default agent if you want to carry across its model and MCP configuration. Do not clone messaging channels/pairings. The desktop UI and exact folder path vary by installed Hermes version. You may also create it with the Hermes CLI if you have that available; it is not required for Second Brain registration.

1. Give the new Hermes profile the actual ID `research`.
2. Set its provider/model to your LM Studio configuration (qwen/qwen3.5-9b or another local model) and verify cloud fallback is not enabled if you intend local inference. Second Brain cannot independently attest upstream model locality.
3. In **research's own** config.yaml, verify a private authenticated connection named `second_brain` under mcp_servers, using the same currently working local http://127.0.0.1:3000/mcp endpoint and bearer token. If cloning did not carry it over, copy only that server's existing entry from the default profile. Never post your token in chat.
4. Merge the following into the **new research profile config**. Preserve already existing mapping keys and disabled-list entries. The mobile plugin remains enabled on your original Default Hermes profile.

```yaml
platform_toolsets:
  api_server: [web, mcp-second_brain]
plugins:
  disabled:
    - hermes-mobile-app-connector
```

The mobile plugin is disabled only in the specialist's own config. If the specialist still reports other plugins/tools, review the specialist configuration; do not disable them globally. For the dedicated read-only Knowledge Organizer, follow [Knowledge Organizer setup](KNOWLEDGE-ORGANIZER.md) instead. No permanent changes to Unity, Roblox, Craft Anything or phone registrations are needed.

5. For current Hermes shared-gateway named routes, give research its **own distinct API_SERVER_KEY** in its own .env. Generate a key locally if needed: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Treat the output as private. Add `API_SERVER_KEY=<your new key>` to the research profile .env; do not overwrite its other settings. This is the API gateway authorization key, not the Second Brain MCP token and not the default Hermes API key.
6. Restart the default Hermes gateway using your normal Desktop method. It must support and serve named profiles. In shared-listener mode do not start a duplicate API listener in the secondary profile. If named routes are unavailable on your installed Hermes build, use an independently configured local gateway/port that your build supports instead. Second Brain registers either route but does not start or reconfigure Hermes processes.
7. In Settings → Connections → Hermes Profile Management, choose Register profile. Enter name `research`, display name Research Agent, purpose Research, route Named profile (shared gateway), and the new profile key. The endpoint is derived from your existing default gateway origin, e.g. http://127.0.0.1:8642/p/research/v1. For an independently running gateway, select Separate local gateway port and enter its actual port instead.
8. Press Test. It must report Runs API available and safe stop support. The inventory should report only `web_search` and `web_extract` (plus Second Brain tools if the installed Hermes version exposes them). If it still reports mobile or unrelated tools, fix the research profile configuration first. A 404 means the named route may be unsupported, unserved, or misnamed. A 401 means the selected profile key is rejected. No fallback is attempted.
9. Open **Settings → Agent Defaults** and choose Research Agent as the research execution default if you want the Research task button to automatically select this connection.
10. Once the specialist works, restore the **original** default profile's api_server toolset configuration from the backup you made when restricting it in the earlier phase. That restores your general API tool choices and preserves mobile integration. Do not overwrite the default config with the specialist config; no default credentials are changed by this update.

For a new Game Development or Mobile Assistant connection, repeat registration with its real Hermes profile ID, purpose, and keys. The new profile's tool permissions are managed inside Hermes. Select it explicitly in the task composer. General Desktop conversations and mobile pairing remain managed by Hermes.

## Scope verification — important distinction
Hermes /v1/toolsets may omit dynamically resolved MCP toolsets (as observed in your live tests). The old **full inventory check** Research/Knowledge scopes remain fail-closed when required MCP names are missing. They are not a complete runtime security boundary.

**Research profile — configured + observed** is now a separate explicit mode and requires a registered Research-purpose profile, research budget controls, support for run events, and required verified vault storage. It checks the reported inventory against only web and Second Brain toolsets, refuses additional reported tools or unrelated enabled sets (even if their tool list is empty), and requires web search/extraction. The profile configuration must explicitly narrow MCP to second_brain. Because dynamic MCP schemas can be omitted, the preflight does not demand that they appear in /v1/toolsets. It does not pretend the MCP tools are independently enumerated. The actual task must write or reuse an eligible note and read it back by matching task receipt.

**Knowledge Organizer — read-only + observed** uses a registered Knowledge-purpose profile with budget controls, the separate Organizer MCP credential, no web tools, and no storage or file operations. Use [Knowledge Organizer setup](KNOWLEDGE-ORGANIZER.md). The older Knowledge profile scope still allows optional writes; it is not the recommended Organizer mode.

For profile-observed modes, the watchdog records safe tool names from tool lifecycle events, counts tool starts, and requests stop when any unexpected tool is observed. This is **reactive**: execution can start or finish before a stop request; events may be delayed/missing or provider/plugin work unobserved. It cannot verify runtime tool exclusivity, prevent tool calls, enforce a network whitelist, or sandbox Hermes. If an out-of-scope event is observed and the agent reports completion, the task is marked failed. Unreported tool starts cannot be ruled out, and empty/incomplete telemetry is explicitly visible. The original time and observed-call controls continue to work.

The Organizer additionally uses task-correlated authenticated MCP read receipts. A first status call binds the active review once, and subsequent reads using the same dedicated credential are associated locally. Avoid concurrent Desktop use of the Organizer during a review because the credential does not identify individual clients; tool-search discovery helpers are allowed only in Organizer scope, while opaque execution bridge events remain blocked. The selected profile's purpose and user-supplied config are not proof of its actual MCP permissions. Do not send sensitive data based solely on the profile label. Second Brain's existing conservative privacy policy and MCP token/permissions are unchanged. Only dedicated configuration isolation, restrictive MCP permissions, local model settings, and runtime controls together reduce risk.

## Live verification before Test 4
- Default connection still works. Research profile tests as connected; inspect gateway-reported tool names. Expect the two web tools on the dedicated Research profile if the gateway omits MCP tools, with no mobile tools there. Mobile remains registered in your original profile.
- In Tasks & Agents → Task Center, select Research Task; confirm research profile is selected and scope says **Research profile — configured + observed**. Set Quick, allowed domain modelcontextprotocol.io, 1 source/page if desired, and keep verified storage enabled.
- Queue this bounded prompt:
  "Using one official documentation page at modelcontextprotocol.io, verify JSON-RPC's role in MCP. Search Second Brain first. Save a concise sourced note or append one genuinely new finding to the existing MCP note using the supplied research task reference. Read it back to verify storage. No scratch writes. Stop after readback."
- Start explicitly. In run details verify the Research Agent profile, observed tool list, budget, and Vault storage verified. Read the vault note in Second Brain.
- If you receive an inventory/route/authorization error, do not select unrestricted as a silent workaround. Review the dedicated profile connection and permissions. If MCP write/readback fails, the required-storage run will fail even if Hermes returns Completed.

Local tests use a mock Hermes gateway with distinct profile keys and paths, a real local MCP SDK connection, temporary vaults, and persisted watchdog state. The actual Windows Hermes Desktop installation still needs this live verification.

References:
https://hermesagent.com/docs/user-guide/profiles
https://hermesagent.com/docs/user-guide/multi-profile-gateways
https://hermesagent.com/docs/user-guide/features/api-server
https://hermesagent.com/docs/reference/toolsets-reference
