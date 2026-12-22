# Second Brain OS

A local-first personal AI knowledge vault, Markdown organizer, multi-provider AI workspace, web/YouTube research station, and interactive knowledge graph built for full local ownership (optimized for Windows 10/11 and compatible with macOS/Linux via Node.js 22+).

---

## Table of Contents

1. [Core Design Guarantees](#core-design-guarantees)
2. [Installation & Launching](#installation--launching)
3. [Features Reference](#features-reference)
   - [Dual Workspaces (`My Brain` vs. `Simulation`)](#dual-workspaces-my-brain-vs-simulation)
   - [Interactive Knowledge Map & Network Density](#interactive-knowledge-map--network-density)
   - [Life Domains & 5-Level Sub-Domain Hierarchy](#life-domains--5-level-sub-domain-hierarchy)
   - [Brain Scan & Anti-Overscanning Organizer](#brain-scan--anti-overscanning-organizer)
   - [Canonical Auto-Tagging & Cross-Domain Connections](#canonical-auto-tagging--cross-domain-connections)
   - [Node Inspector Studio](#node-inspector-studio)
   - [Universal File Ingestion & Folder Connection](#universal-file-ingestion--folder-connection)
   - [Machine-Wide Local AI Discovery & Multi-Provider Router](#machine-wide-local-ai-discovery--multi-provider-router)
   - [Vault & Full-Text Search (`VAULT & SEARCH`)](#vault--full-text-search-vault--search)
   - [Ask My Notes (`ASK & CHAT`) & Live AI Troubleshooter](#ask-my-notes-ask--chat--live-ai-troubleshooter)
   - [Web & YouTube Research (`SOURCES & WEB`)](#web--youtube-research-sources--web)
   - [Image Analysis (Sources)](IMAGE-ANALYSIS.md)
   - [Document imports (Sources)](DOCUMENT-INTELLIGENCE.md)
   - [Security, Encryption, Privacy Locks & MFA Readiness](#security-encryption-privacy-locks--mfa-readiness)
   - [Command Center Tabs (`TIMELINE` to `ANALYTICS`)](#command-center-tabs-timeline-to-analytics)
   - [Application Settings](#application-settings-settings)
4. [Step-by-Step How-To Guides](#step-by-step-how-to-guides)
5. [Keyboard Shortcuts](#keyboard-shortcuts)
6. [Configuration & Environment Variables](#configuration--environment-variables)
7. [Troubleshooting & Extending](#troubleshooting--extending)

---

## Core Design Guarantees

- **Zero Required Cost & Offline First**: Works completely offline after `npm install`, `npm run build`, and pulling a local model (such as `qwen3:4b` in Ollama). No subscription, cloud database, or cloud account is required.
- **Plain Markdown Permanence**: Quick notes, imported study syntheses, and saved insights write standard YAML-frontmatter `.md` files readable in Obsidian, VS Code, or Notepad.
- **External SQLite FTS5 Index**: Full-text search indexes filenames, headings, body text, and tags in `%LOCALAPPDATA%\SecondBrainOS\second-brain.sqlite` (or `./.second-brain-data/second-brain.sqlite`) so your vault folder remains uncluttered.
- **Loopback Binding & Secret Isolation**: Binds strictly to `127.0.0.1:3000` by default, rejects cross-origin/cross-site requests, keeps API keys in backend `.env` (never persisted to the browser or backups), and optionally encrypts local storage and backup ZIPs with `AES-256-GCM + scrypt`.

---

## Installation & Launching

### Prerequisites

- **Node.js 22.12+** ([nodejs.org](https://nodejs.org/)) — includes built-in `node:sqlite` + FTS5 with zero native compiler setup.
- **Local AI Runtime (Optional, Recommended)**: [Ollama](https://ollama.com/download/windows), LM Studio, Jan, llama.cpp / `llama-server`, vLLM, LocalAI, or GPT4All.

### Windows Quick Start (Recommended)

1. **First-time PowerShell setup (vault + Ollama helper)**:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1
   ```
   When prompted, pull **`qwen3:4b`** (fast, compact enough for 8 GB VRAM GPUs alongside desktop apps) or choose any installed model.
2. **Launch anytime**:
   Double-click **`launch-windows.bat`**. On first launch it automatically installs npm dependencies, builds `dist/`, copies `.env.example` to `.env` if missing, starts the backend with `node --import tsx server.ts` on `127.0.0.1:3000`, and opens your browser.

### Cross-Platform / Manual Launch

```bash
npm install
npm run build
# Production mode
NODE_ENV=production SECOND_BRAIN_HOST=127.0.0.1 npm start
# Or development mode (Express + Vite middleware on port 3000)
npm run dev
```

Open **http://127.0.0.1:3000** in your browser.

---

## Features Reference

### Dual Workspaces (`My Brain` vs. `Simulation`)

- **`My Brain`**: Your personal, blank-startable workspace isolated from demo data and wired to your selected personal vault folder.
- **`Simulation`**: An isolated testing sandbox pre-loaded with fictional sample domains, nodes, and a sample vault so you can experiment safely.
- **`Blank Start` / `Reset Simulation`**: Wipe `My Brain` back to a clean slate without touching `Simulation`, or reset `Simulation` to its original sample graph anytime.

### Interactive Knowledge Map & Network Density

- **Three Map View Modes**: Switch between **`Graph`** (interactive D3 force-directed knowledge constellation), **`List`** (structured table/cards by domain), and **`Map`** (cluster overview) right above the main viewport.
- **D3 Network Density Overlay**: Toggle **`Network Density`** in the top-left of the Knowledge Map to reveal contour density bands, domain link concentrations, and top knowledge hub metrics.
- **Canvas Navigation & Controls**: Drag nodes, zoom/pan freely, toggle orbit rotation, fit/re-center the camera (`Fit` / `Center`), filter by clicking any Life Domain in the left sidebar, or switch **Focus Mode** (`FOCUS MODE: ON/OFF`) in the top header.

### Life Domains & 5-Level Sub-Domain Hierarchy

- **Nested Sub-Domains (Up to 5 Levels)**: Organize top-level Main Domains (`Depth 0`) into nested sub-domains up to **Level 5** (`Depth 5` hard limit prevents runaway hierarchy explosion).
- **`DOMAINS` (`Manage Domains`)**: Create Main Domains or child Sub-Domains, rename descriptions, inspect node counts, toggle **Scan Lock** per domain, or toggle **Local-Only AI Privacy** per domain.
- **Automatic Link Pruning (`Clean Connections`)**: When linking notes into a sub-domain or moving notes via Brain Scan, unnecessary redundant connections to unrelated parent/sibling hubs can be pruned cleanly on both sides.

### Brain Scan & Anti-Overscanning Organizer

Launch **Brain Scan** from the left sidebar (**Scan**) or bottom action strip (**Brain Scan**):

- **Anti-Overscanning Scope Selector**:
  - **Quick / Depth-1 Default**: Scans unorganized/top-level notes and skips notes already inside sub-domains unless a sub-domain becomes overcrowded. Auto-creates sub-domains up to Depth 1 by default.
  - **Deep / Existing Sub-Domains**: Inspects existing sub-domains as well; deeper splits (`Depth 2+`) are gated behind explicit manual **Deepen** actions.
- **Per-Domain Scan Lock**: Lock any domain or newly created sub-domain (`scanLocked`) so future scans do not re-split or move its contents.
- **Misplaced Note & Link Review**: Proposes moving misplaced notes to better-matching domains, creating Primary-Title sub-domains for clusters, creating filing rules for future quick notes, and moving notes on disk inside your connected vault.

### Canonical Auto-Tagging & Cross-Domain Connections

Launch **Auto-Tag & Link** from the bottom action strip:

- **Canonical Tag Vocabulary**: Normalizes tags, removes noise tokens, resolves aliases to canonical forms, and suggests consistent tags for under-tagged notes.
- **Tag-Driven Cross-Domain Linking**: Discovers hidden semantic relationships across different Life Domains that share canonical tags and proposes bilateral graph links.
- **Vault YAML Frontmatter Sync**: Commits approved tags and `[[wiki-links]]` directly into your vault `.md` files with conflict safety.
- **Cloud Confirmation Gate**: Before dispatching note excerpts to any remote cloud model for tag analysis, shows an explicit confirmation dialog (or executes completely offline using local rules / Ollama).

### Node Inspector Studio

Click any node on the Knowledge Map (or pick it from header search) to open the **Node Inspector**:

- **Metadata & Content Editing**: Edit title, domain/sub-domain placement, tags, summary, and Markdown body with live sync back to the vault file if linked.
- **Suggest Connections**: Analyzes the open note against candidate nodes (or proposes brand-new nodes even with zero existing candidates) and lets you **`Copy`** or **`Move`** relevant excerpts from the source note directly into the target node while cleanly stripping moved sections.
- **Executive Summary & Suggest Tags**: One-click AI executive summaries and single-note tag extraction using your active AI engine.
- **Analyze Connected File & Stored Copies**: Inspect/re-analyze imported binary or text attachments stored in IndexedDB and download original or converted copies.
- **Local-Only AI Lock (`privateLocalOnly`)**: Mark an individual node as strictly local-only so cloud AI models can never receive its content.

### Universal File Ingestion & Folder Connection

- **Ingest Files (`Ingest Files`)**: Drop or pick `.md`, `.txt`, `.json`, `.csv`, `.pdf`, images, code, or office documents. Choose to store an original or converted readable copy (`markdown`, `text`, `json`, `csv`), match to existing Life Domains, or accept suggested new domains.
- **Connect Folder (`Connect Folder`)**: Pick a local folder using the native directory picker (or drag-and-drop / folder input fallback) and choose your ingestion mode (including **Read, Summarize & Tag**).
- **Clear Diagnostic Errors**: Surfaces specific, actionable failure reasons (`LLM Connection Refused`, `LLM Connection Timeout`, `LLM Connection Reset`, `Permission Denied`, `Path Not Found`, `Payload Too Large`, `Local-Only AI Privacy Lock`) with troubleshooting steps instead of generic errors. Also automatically retries without image attachments when a text-only local Ollama model rejects vision payloads.

### Machine-Wide Local AI Discovery & Multi-Provider Router

Click the **AI Selector Dropdown** in the top header (left of the search bar) or open **Settings → AI Providers**:

- **One-Click `Scan Local Models`**: Automatically discovers installed models and running local inference servers across your machine:
  - **Running Servers**: Ollama (`11434`), LM Studio (`1234`), Jan (`1337`), llama.cpp / `llama-server` (`8080`), vLLM (`8000`), LocalAI (`8081`), GPT4All (`4891`).
  - **On-Disk Model Stores**: Ollama manifest directories (`OLLAMA_MODELS`), custom local model folders (`LOCAL_MODELS_DIR`), GGUF shards, and HuggingFace Hub cache (`~/.cache/huggingface/hub`), with symlink-escape & SSRF metadata guards.
- **Multi-Provider Support**: Built-in adapters for **Ollama**, **Google Gemini**, **OpenAI**, **Anthropic Claude**, **Custom OpenAI-Compatible** endpoints, and **Hermes Agent** (confirmed Direct Chat only), plus optional web-handoff providers in Settings → AI Providers.
- **Zero-Restart Key Management**: Add, mask-check, or remove cloud API keys in the **API Keys** modal inside Settings → AI Providers, via `configure-keys.bat`, or via `npm run keys`.

### Hermes Agent (Phase 1)

Use LM Studio as a normal reasoning model and Hermes as a separate action-capable assistant. Craft Anything can remain connected to Hermes independently; Second Brain does not invoke it automatically.

1. Start LM Studio's local server at `http://127.0.0.1:1234/v1` with your chosen model loaded. In Hermes, verify the model/provider points to LM Studio, not a cloud portal, and disable cloud fallback.
2. Enable the OpenAI-compatible API server in Hermes. In the Hermes environment set `API_SERVER_ENABLED=true`, `API_SERVER_HOST=127.0.0.1`, `API_SERVER_PORT=8642`, and a strong private `API_SERVER_KEY`. Start the gateway with `hermes gateway`. See [Hermes API server documentation](https://hermes-agent.nousresearch.com/docs/user-guide/features/api-server).
3. In Second Brain, open **Settings → AI Providers → API Keys** and enter the same private gateway key under **Hermes Agent**. Save. The default endpoint is `http://127.0.0.1:8642/v1`; if using a different port, set `HERMES_API_BASE_URL` in the Second Brain backend's local `.env` and restart. Do not change the existing LM Studio custom endpoint.
4. Scan/refresh provider status, then select the advertised Hermes model in the **Hermes Agent gateway** panel or chat model picker. In **Ask & Chat → Direct Chat**, send a simple request, such as "Reply with HERMES_CONNECTED without using tools." Confirm the agent request when asked.
5. Select LM Studio again when using Ask My Notes, ingestion, knowledge organization, or other structured AI features.

**Privacy and limitations:** the loopback connection verifies the gateway, not its upstream provider. Existing Strict Local-Only AI and protected-material rules treat Hermes conservatively as unverified upstream and may block it. Every Hermes request needs explicit confirmation, and only the current message is forwarded (no automatic vault excerpts or chat history). Hermes can independently access tools, files, and network resources according to its own configuration; this integration does not sandbox it. Do not grant unrestricted access to your vault. Direct Chat does not implement session continuation or run controls; use **Tasks & Agents → Task Center** for those capabilities where the gateway supports them. Optional Second Brain MCP access is configured separately in Settings → Connections. The agent request timeout defaults to ten minutes. If a request times out, inspect Hermes before retrying; timeouts do not cancel agent work.

### Workspace navigation

Home opens by default with a local snapshot of recent notes, agent tasks, pending decisions, and maintenance. The collapsible sidebar groups destinations by purpose. **Knowledge → Notes & Search** and **Knowledge → Maintenance** are direct destinations; Knowledge Map retains its dedicated tools. See [UI navigation](UI-NAVIGATION.md) for the full map and verification checklist.

### Tasks & Agents

The **Tasks & Agents** group provides two direct destinations:
- **Agent Library:** create, edit, and run native prompt-based agents using the selected non-Hermes AI provider. Registered Hermes profiles are listed separately; Create task opens their task composer.
- **Task Center:** queue, start, stop, and review Hermes runs with per-task execution profile, scope, and research controls.
Manage Hermes profiles and Second Brain MCP in **Settings → Connections**. Configure research execution defaults in **Settings → Agent Defaults**.

Native agents do not require Hermes. The existing Hermes profile registry, history, credentials, and MCP configuration are retained; no autonomous native execution engine is added.

### Hermes Task Center (Phase 2)

After completing the Phase 1 connection, open **Tasks & Agents → Task Center**. This uses the Hermes native Runs API rather than the synchronous chat-completions route. The gateway must advertise `run_submission`, `run_status` and `run_stop` on its authenticated `/v1/capabilities` endpoint. If your version does not advertise these features, update Hermes or continue using Phase 1 Direct Chat.

- **Queue task** saves instructions to the local SQLite database, without sending anything to Hermes. **Start next** or **Start** requires explicit confirmation. One active/admitted task at a time; the local queue never dispatches automatically, including after a restart.
- The dashboard polls run status every three seconds and retains the prompt, output (up to 50,000 characters), statuses, session/run identifiers, elapsed time, reported runtime and token usage. If available, the live tool event feed shows tool names/outcomes, without arguments or output previews. Tool events are live-only, not part of saved history.
- **Stop run** requests interruption in Hermes. A stopping status is not a terminal result. Stopping does not undo actions already performed. An uncertain or missing run outcome blocks subsequent tasks; inspect Hermes before explicitly acknowledging it locally. No automatic resubmission occurs.
- **Continue session** on a completed task submits a new turn using its Hermes session ID. This may make Hermes' own prior transcript available. The app does not send vault excerpts. Only sessions originating in this Task Center and with retained history are supported.
- Where the gateway advertises approval and provides a current approval identity, generation, and reviewable action details, the UI offers **Approve once** or **Deny**. Unsupported approvals or clarifications must be handled in Hermes. No fake pause/resume, blanket approval, or forced cancellation.
- Host resource monitoring reports whole-machine CPU, RAM and NVIDIA VRAM/GPU utilization when `nvidia-smi` is available. It is not exclusive to Hermes. Optional working-folder guidance is a prompt instruction, not a filesystem sandbox. Locate files via the requested folder or agent output; the app does not automatically read or move them.
- Task history remains in the Second Brain local database, encrypted when Master Password protection is enabled, including migration of prior tasks. It is not included in the existing portable vault backup. Removing local history does not delete the remote Hermes session or generated files. Existing privacy locks still treat the gateway's upstream model as unverified.
- This app prevents overlapping native tasks and Phase 1 Direct Chat requests within one Second Brain server. It cannot monitor or serialize jobs initiated by Craft Anything, another Hermes client, or LM Studio directly. Keep those idle during heavy runs on a laptop GPU. Passive Task Center polling does not extend the Master Password idle session.

**Smoke test:** with Hermes and LM Studio running, queue "Reply AGENT_CENTER_CONNECTED; do not use tools." Start it, verify completion and reported runtime, then continue that session. For cancellation, queue a harmless sufficiently long request and press Stop; wait for the gateway to report a terminal status. Do not test cancellation with destructive operations.

### Second Brain MCP (Phase 3)

The **Settings → Connections → Second Brain MCP** panel exposes the existing knowledge base to Hermes and other MCP-compatible local clients. The inbound MCP connection is independent of the working outbound Runs API and uses the official MCP SDK's stateless Streamable HTTP transport at `http://127.0.0.1:3000/mcp` (the same application port).

1. Stop Second Brain and install updated dependencies (`npm install`), then launch normally. The Windows launcher also checks for the new dependencies.
2. Unlock Second Brain if Master Password protection is configured. In Settings → Connections, in the Second Brain MCP panel, generate an **access token** and copy the generated Hermes configuration. Enable the server; keep read-only mode enabled for the initial test.
3. In the Hermes installation's `~/.hermes/config.yaml`, merge the copied `second_brain` entry into the existing `mcp_servers` mapping. Do not create two `mcp_servers` keys or replace existing servers. Use the generated private token instead of the placeholder below:

   ```yaml
   mcp_servers:
     second_brain:
       url: "http://127.0.0.1:3000/mcp"
       headers:
         Authorization: "Bearer REPLACE_WITH_GENERATED_TOKEN"
       timeout: 120
   ```

4. Save securely, restart the Hermes agent/gateway (or use its MCP reload command if supported by your installed version), then ask: "Use the Second Brain MCP get_system_status tool. Tell me whether you're connected and whether the vault is read-only." Confirm successful tool activity in Task Center.
5. Ask Hermes to search for a keyword you know is in your vault. In the UI, turn off read-only access only if you want Hermes to create or append notes. Enable only the tools you want. Then ask Hermes to create a fictional test note, and use **Sync vault to map** to refresh visible notes.

| MCP tool | Behavior |
| --- | --- |
| `get_system_status` | Returns connection, vault mode, and access mode |
| `search_knowledge` | Keyword search over indexed Markdown and saved non-connected graph notes in My Brain |
| `get_note` | Reads an eligible note by ID, with a content hash for vault notes |
| `list_folders` | Lists folders containing eligible Markdown notes |
| `create_note` | Creates an attributed note in an existing starter folder; defaults to Inbox (Sources for required research) and checks duplicates |
| `update_note` | Appends a dated update to a vault note if its expected content hash matches |

Security: MCP is disabled until explicitly enabled and generates a distinct 256-bit bearer token; only its hash is stored. Rotation immediately revokes the old token. Do not share the YAML or commit it to Git. MCP cannot unlock Second Brain or keep its master-password session alive. Only direct loopback clients are accepted; browser Origins, foreign Host headers, forwarded requests, and strict local-only AI mode are rejected. Hermes may route calls to a cloud model, so protected notes/domains/tags are excluded and recognizable credentials are redacted. Keep data that should never be shared tagged private or use strict local-only mode. No raw connected files, personal profile, simulation graph, task prompts, deletion, bulk updates, or arbitrary file paths are exposed. Read-only mode is the default; writing is opt-in and appends existing content rather than replacing it. MCP activity logs include only tool name, time, and success/failure, not note content or credentials. Client activity is a last-request timestamp rather than a persistent connection indicator.

The endpoint deliberately accepts localhost only. If Hermes runs in WSL or a container, use a local networking arrangement that genuinely reaches the Windows application's loopback endpoint (for example, a supported WSL mirrored networking setup); do not expose the server to the LAN or internet. If external changes make an indexed Markdown file stale, refresh the Vault Search index before accessing it through MCP. Notes above 256 KiB are excluded; the tool returns up to 24,000 characters of the note body. Only the knowledge read/append phase is implemented here; task and research-record mutation, graph relationship management, and autonomous maintenance are future extensions.

### Research controls (Phase 3.1)

Open **Tasks & Agents → Task Center → New task → Research task** to choose a preset and customize the budgets before queueing. General tasks still submit exactly the original instructions. Each research task saves its own controls. Strictly scoped tasks always use new sessions.

| Preset | Sources | Pages | Time | Observed tool calls |
| --- | ---: | ---: | ---: | ---: |
| Quick | 3 | 3 | 5 min | 25 |
| Standard | 5 | 10 | 10 min | 40 |
| Deep | 12 | 25 | 30 min | 100 |

Enter optional domains as comma- or newline-separated hostnames (no URL, IP, wildcard, or path); the research instructions permit the listed hosts and their subdomains. Check existing knowledge first, save verified findings incrementally when MCP writes are available, and end on objective completion by default. Disable incremental storage to request only the final note; required vault storage defaults on for new Research tasks and can be disabled for output-only work. These instructions are sent with the confirmed user prompt, not as unsupported gateway API fields.

**Enforcement boundaries:**
- The Second Brain backend monitors each admitted research run independently of the Agents interface. On reaching the stored deadline it requests stop through the authenticated Hermes run stop endpoint; it does not kill processes or claim that the run has ended until Hermes confirms a terminal status. It still works while Second Brain's master lock is engaged. A brief delay is possible from polling, network latency, or an in-progress control operation. If Second Brain's backend is closed, it cannot monitor; it resumes deadline monitoring on restart using persisted run identities. Unknown submissions without a valid run ID cannot be stopped automatically.
- When the gateway advertises events, a single backend SSE reader counts observed tool-start events and requests stop when the count reaches the limit. It avoids double-counting repeated explicit event IDs and reports incomplete/missing telemetry instead of guessing. A broken stream is not replayed for counting; deadline monitoring continues. Events before attachment, concurrent calls, or missing telemetry can cause the actual count to exceed the limit. Research runs use this budget monitor rather than a second browser event stream.
- Source count, page count, allowed domains, checking knowledge before research, save-progress, and completion instructions are agent guidance, **not hard restrictions on Hermes's network or filesystem access**. The upstream gateway must implement a native sandbox or structured per-run policy to enforce those limits against other Hermes tools. Do not use this as a security boundary.
- Guard records contain only task/run identity, original loopback gateway, deadline, counters, status, and stop metadata, not research contents, event arguments, or credentials. Prompt, output, and research instructions remain subject to the existing Second Brain encrypted task history. A stop does not roll back notes already saved. Incremental saving is a request to Hermes, not an automatic snapshot of unsaved model output.

**Hermes Profile Management (Settings → Connections):** See [setup and verification](HERMES-PROFILE-MANAGEMENT.md) for separate profile credentials, routing, research defaults, and reactive tool monitoring.

**Knowledge Organizer:** See [read-only Organizer setup and first live review](KNOWLEDGE-ORGANIZER.md). Register the separate knowledge profile, generate an independent MCP credential, and review recommendations in task output without granting vault write access.

**Scope and verified storage update:** See [Hermes improvements](HERMES-IMPROVEMENTS.md) for the new scope preflight, task-linked MCP storage receipt, duplicate-safe filing, and verification procedure.

**Retry the MCP research test:** Keep Second Brain running, enable the MCP write tools if desired, and create a new Research task using Quick, 3 sources, 3 pages, 5 minutes, 25 tool calls, and the allowed domain `modelcontextprotocol.io`. Enter the objective: "Research the Model Context Protocol from official documentation. Save a concise note with source URLs and relevant tags through the Second Brain MCP. Retrieve the saved note to verify it." Start the task and monitor the research budget and MCP activity. Use **Sync vault to map** afterward.

### Vault & Full-Text Search (`VAULT & SEARCH`)

- **Open Any Folder or Starter Vault (Settings → Vault & Storage)**: Point Second Brain OS at an existing Obsidian/Markdown directory without rearranging your folders, or initialize a clean starter layout (`Inbox`, `Projects`, `Reference`, `Sources`).
- **Built-in Folder Browser & OS Picker**: Browse directories directly in the UI or launch the OS native folder dialog.
- **External Edit Conflict Protection**: Detects concurrent edits from Obsidian, Notepad, or VS Code and saves conflict copies (`conflict-*.md`) instead of silently overwriting your writing.
- **Filing Rules Manager (Settings → Vault & Storage)**: Create pattern-to-folder rules (`Explicit Folder -> Filing Rules -> Confident Local Match -> Inbox`) that automatically route Quick Notes.
- **FTS5 Index Maintenance**: Refresh the index here or rebuild from Settings → Vault & Storage.

### Ask My Notes (`ASK & CHAT`) & Live AI Troubleshooter

- **`ASK & CHAT` Tab**:
  - Toggle **Ask My Notes** to retrieve grounded excerpts from your local SQLite FTS5 vault and web/YouTube sources with clickable **Evidence Reader** citations (`[1]`, `[2]`, …).
  - Enforces an **explicit Cloud Confirmation Preview** showing exact excerpts before sending anything to Gemini, OpenAI, or Anthropic.
  - Displays a live **Usage & Reset Panel** and lets you save any answer as a Markdown note.
- **Program tools in Ask & Chat**:
  - Press `Ctrl+/` to navigate to Ask & Chat. Open **Preview Changes** or **Live Troubleshoot** within that tab to inspect allowlisted app source files, propose scoped edits with side-by-side diffs, run build/typecheck verification, approve changes, or revert revisions. Use **Back to Chat** to return to the conversation.

### Web & YouTube Research (`SOURCES & WEB`)

- **Polite Web Crawler**: Crawl a single page or domain (default depth `1`, max `10` pages), respecting `robots.txt`, rate limits, and private/loopback SSRF redirect protections, and write clean Markdown site-index notes.
- **YouTube Research**: Import YouTube URLs or paste `.srt`/`.vtt` transcripts and viewer comments (kept strictly separated from creator transcripts so viewer commentary never impersonates the speaker).
- **Deferred Cards & Diff Refresh**: Use **"Generate cards later"** to extract study cards on demand, and refresh sources with side-by-side diff resolution that preserves your personal annotations.

### Security, Encryption, Privacy Locks & MFA Readiness

Open **Settings → Security & Privacy** (or use the shield shortcut in the top-right header) to manage all local security controls:

- **Local Master Password & Screen Lock**:
  - Set a Master Password (minimum 8 characters) stored as a salted `scrypt` hash verified with `crypto.timingSafeEqual`, or supply `SECOND_BRAIN_MASTER_PASSWORD` in `.env` as a local override.
  - **Rate-Limited Unlock**: Protects against brute-force attempts with exponential cooldown lockouts (`HTTP 429`) after 5 consecutive failures.
  - **In-Memory Session Tokens & Idle Auto-Lock**: Session Bearer tokens and derived keys live strictly in RAM (never `localStorage` or `sessionStorage`). Configure an idle auto-lock timeout (`5`–`60` minutes or `Off`) or click the header **Lock** icon anytime.
- **AES-256-GCM Encrypted Storage**:
  - Automatically migrates and encrypts SQLite workspace snapshots (`brainWorkspace:*`) and chat history (`content`, `citations_json`, `sections_json`) at rest using a random 256-bit Data Encryption Key (DEK) wrapped with your password and zeroed from RAM when locked.
  - Derives a Web Crypto `PBKDF2 -> AES-GCM-256` key in browser memory to encrypt IndexedDB stored file copies and purges plaintext workspace copies from browser `localStorage`.
- **Encrypted Backup Archives**:
  - Export full vault + metadata ZIP archives encrypted with **`AES-256-GCM + scrypt`** (`sb-encrypted-payload.json`), or export standard portable ZIPs. Restoring encrypted backups prompts for the backup decryption password.
- **Local-Only AI Privacy Locks**:
  - Lock specific **Nodes** (`Node Inspector -> Local-Only AI Lock`), entire **Life Domains** (`Security` modal or `Manage Domains`), or any note containing configurable **Privacy Trigger Tags** (default: `#private`, `#confidential`, `#local-only`, `#secret`).
  - Enable **Strict Local-Only AI Mode** (`blockAllCloudAi`) to block *all* outbound cloud AI execution globally across every route (`HTTP 403 LOCAL_ONLY_PRIVACY_LOCK`), ensuring only local runtimes (Ollama / local servers) can run.
  - Keep **Outbound Secret Redaction** enabled to scrub private keys, API tokens (`sk-...`, `AIza...`, `ghp_...`, `AKIA...`), Bearer headers, and SSN patterns before allowed cloud requests.
- **MFA Readiness & Security Audit Log**:
  - Built-in MFA configuration schema ready for future **TOTP authenticator app** and **WebAuthn / passkey** enrollment without re-architecting storage.
  - View a tamper-logged **Local Security Audit Log** tracking setup, unlocks, failed attempts, locks, policy changes, blocked cloud AI calls, and encrypted backup exports.

### Command Center Tabs (`TIMELINE` to `ANALYTICS`)

- **`TIMELINE`**: Chronological activity feed across edits, quick notes, AI queries, scans, and imports.
- **`PROJECTS`**: Track active projects, statuses, and linked knowledge areas.
- **`GOALS`**: Manage Active Objectives alongside the sidebar Focus gauge & trend chart.
- **`AGENTS`**: Manage your **Agent Roster** with custom names, roles, accent colors, and personality voices that shape `/api/brain/query` responses, plus select active agents directly from the AI Agent bar.
- **`CONTEXT ENGINE`**: Toggle connected context sources and sync status.
- **`INSIGHTS`**: Inspect synthesized insights surfaced from your graph.
- **Settings → AI Providers**: Inspect backend provider connectivity, trigger machine-wide local model discovery, manage API keys, and configure Custom OpenAI-Compatible base URLs/models.
- **`ANALYTICS`**: Graph metrics, domain coverage, and growth statistics.

### Application Settings (`SETTINGS`)

The single Settings workspace contains all application and agent configuration:
- **AI Providers** — provider/model selection, discovery, API keys and custom endpoints.
- **Connections** — register, test and manage Hermes profiles; enable/disable Second Brain MCP, rotate the primary and independent read-only Organizer tokens, and set permissions.
- **Agent Defaults** — configure the research execution profile.
- **Security & Privacy** — master password, timeout, local-only AI policy and audit log; the header shield opens this section.
- **Vault & Storage** — change or create a vault, maintain its index and filing rules, export and restore backups. Notes & Search retains note search/editing and quick index refresh.
- **Plugins & Updates** — declarative plugin management, GitHub application updates and Windows setup guidance.
- **Preferences** — existing focus mode (session-only), workspace header motto and identity/mission editor.

Agent-specific research defaults are under Settings → Agent Defaults; setting a provider does not automatically change a dedicated Hermes profile.

- **Safe Declarative Plugins**: Install, toggle, or remove declarative JSON plugins (zero remote JavaScript execution). See [`docs/PLUGIN_AUTHORING.md`](./docs/PLUGIN_AUTHORING.md).
- **Backup & Restore**: Create standard or password-encrypted `.zip` backups (excluding `.env` and hidden files) and restore them safely to an empty vault path without overwriting existing files.
- **In-App Updates & Windows Updater**: Connect a Git remote or GitHub repo URL, check for updates, pull cleanly via Git or zero-Git HTTPS GitHub Archive extraction (preserving `.env` and local vault data while blocking Zip-Slip), and restart cleanly—or run **`update-windows.bat`** (`update-windows.ps1`).

---

## Step-by-Step How-To Guides

### 1. Start Your Personal Vault cleanly
1. Switch the top workspace bar to **`My Brain`** (click **`Blank Start`** if you want to clear any starter state; **`Simulation`** stays untouched).
2. Open **Settings → Vault & Storage** (also accessible from Notes & Search).
3. Click **Open Existing Folder** (or browse/pick a directory) to connect an existing Markdown/Obsidian folder, or create a fresh starter vault.

### 2. Connect Local AI Models Automatically
1. Start Ollama (`ollama serve`, with `ollama pull qwen3:4b`) or launch LM Studio / Jan / `llama-server`.
2. Open the top-header AI dropdown (next to **SECOND BRAIN OS**) or go to **Settings → AI Providers**.
3. Click **`Scan Local Models`** to detect running local servers plus GGUF / Ollama / HuggingFace model caches across your machine.
4. Select any discovered local model to use it across Quick Query, Folder Ingestion, Brain Scan, Auto-Tag, Ask My Notes, and Node Inspector.

### 3. Capture Quick Notes & Let Filing Rules Route Them
1. Press **`Ctrl+Shift+N`** (or **`Alt+N`**) from any unlocked page, or select **Actions** on the Knowledge Map, to open the on-demand capture dialog.
2. Type your note (optional tags like `#projects` or `#private`) and press **`Enter`** (`Shift+Enter` for new lines).
3. Second Brain OS saves a Markdown file via `Explicit Folder -> Filing Rules -> Confident Local Match -> Inbox` and offers **Open**, **Move** (with *"Always file similar notes here"*), and **Undo Filing**.

### 4. Import a Folder & Organize with Brain Scan + Auto-Tag
1. Open **Actions** on the Knowledge Map, then click **`Connect Folder`**, pick your folder, select **Read, Summarize & Tag** (or metadata-only), review domain suggestions, and commit.
2. Click **`Auto-Tag & Link`** to normalize tags across notes and wire cross-domain links from shared canonical tags.
3. Click **`Brain Scan`** to detect clusters under Main Domains, review proposed sub-domains (`Quick / Depth-1` default prevents over-splitting), optionally lock finished domains, and apply changes to both the graph and vault folders.

### 5. Enable Master Password Encryption & Local-Only Privacy Locks
1. Click **`Security`** (shield icon in the top-right header).
2. Under **Master Password**, enter a strong password (8+ characters) and choose an **Idle Auto-Lock Timeout** (e.g., `15 minutes`), then save. Existing workspace snapshots and chat history are immediately encrypted at rest with `AES-256-GCM`.
3. Switch to the **Privacy Locks** tab to:
   - Enable **Strict Local-Only AI Mode** to block all cloud providers globally, and/or
   - Toggle **Local-Only AI** on sensitive Life Domains (or individual nodes inside **Node Inspector**), and
   - Customize **Local-Only Trigger Tags** (`private`, `confidential`, `local-only`, `secret`).
4. Use the header **Lock** button anytime to zero active keys from memory and show the lock screen.

### 6. Export & Restore an Encrypted Backup
1. Open **Settings → Vault & Storage**.
2. Check **`Encrypt Backup Archive (AES-256-GCM + scrypt)`**, enter a backup password (8+ characters), and click **Export Encrypted ZIP**.
3. To restore on a new folder/machine, select the `.zip`, enter your backup password when prompted, choose a clean destination folder, and restore.

### 7. Add Optional Cloud AI Keys (No Restart Needed)
- **In the UI**: Go to **Settings → AI Providers** -> click **`API Keys`**, enter your Gemini / OpenAI / Anthropic key, and save.
- **From Windows / CLI**: Double-click **`configure-keys.bat`** or run `npm run keys`. Keys are written to backend `.env` and hot-reloaded on the next request.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+Shift+N` or `Alt+N` | Open the Workspace actions dialog and focus Quick Note without changing tabs |
| `Enter` (in Quick Note) | Immediately save Quick Note as a Markdown `.md` file |
| `Shift+Enter` (in Quick Note) | Insert a newline in the Quick Note editor |
| `Ctrl+/` | Open the Ask & Chat tab |

---

## Configuration & Environment Variables

Copy `.env.example` to `.env` (automatic on first run of `launch-windows.bat`). Never commit `.env` or share it.

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `SECOND_BRAIN_HOST` | `127.0.0.1` | Loopback bind address (`0.0.0.0` not recommended) |
| `SECOND_BRAIN_PORT` | `3000` | Server port |
| `SECOND_BRAIN_VAULT_PATH` | *(auto)* | Optional explicit Markdown vault path |
| `SECOND_BRAIN_DATA_DIR` | `./.second-brain-data` *(or `%LOCALAPPDATA%\SecondBrainOS`)* | SQLite FTS5 & security database directory outside the vault |
| `SECOND_BRAIN_MASTER_PASSWORD` | *(empty)* | Optional `.env` Master Password override (leave empty to manage in UI) |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | Local Ollama API endpoint |
| `OLLAMA_MODELS` | *(empty)* | Extra path-delimited directories for Ollama manifests |
| `LOCAL_MODELS_DIR` | *(empty)* | Extra path-delimited folders to scan for GGUF/local models |
| `CUSTOM_AI_BASE_URL` | `http://127.0.0.1:1234/v1` | Default Custom OpenAI-Compatible base URL (e.g., LM Studio, Jan, llama.cpp) |
| `CUSTOM_AI_MODEL` | `local-model` | Default Custom OpenAI-Compatible model ID |
| `CUSTOM_AI_API_KEY` | *(empty)* | Optional bearer key for custom endpoints |
| `HERMES_API_BASE_URL` | `http://127.0.0.1:8642/v1` | Dedicated Hermes loopback API endpoint |
| `HERMES_API_KEY` | *(empty)* | Private Hermes gateway authentication key (same as Hermes API_SERVER_KEY) |
| `HERMES_REQUEST_TIMEOUT_MS` | `600000` | Hermes request timeout in milliseconds (does not cancel agent work) |
| `GEMINI_API_KEY` | *(empty)* | Optional Google Gemini API key |
| `OPENAI_API_KEY` | *(empty)* | Optional OpenAI API key |
| `ANTHROPIC_API_KEY` | *(empty)* | Optional Anthropic Claude API key |
| `YOUTUBE_API_KEY` | *(empty)* | Optional YouTube Data API v3 key for live viewer comment threads |

---

## Troubleshooting & Extending

- **Local LLM "Connection Refused" / "Timeout" during folder ingestion**: Verify Ollama/LM Studio/Jan is running and listening on the configured localhost port, click **`Scan Local Models`** in Settings → AI Providers, or reduce the batch size when analyzing large folders on limited VRAM.
- **Forgot Master Password**: Remove or reset `SECOND_BRAIN_MASTER_PASSWORD` in `.env` if set via env override; for UI-configured passwords, data encrypted with the wrapped DEK cannot be decrypted without the original Master Password (plaintext Markdown vault files on disk remain accessible unless backed up only inside an encrypted archive).
- **Run Automated Tests & Typechecks**:
  ```bash
  npm run lint
  npm test
  ```
- **Extending Providers & Plugins**:
  - Provider adapters: [`docs/PROVIDER_ADAPTERS.md`](./docs/PROVIDER_ADAPTERS.md)
  - Declarative plugins: [`docs/PLUGIN_AUTHORING.md`](./docs/PLUGIN_AUTHORING.md)

## Knowledge Maintenance

Open **Knowledge → Maintenance** to track review freshness, queue notes locally, optionally check individual cited sources, and preview and approve append-only verified findings. Local reviews work without Hermes or network access. See [Knowledge Maintenance](KNOWLEDGE-MAINTENANCE.md) for setup, privacy boundaries, and current limitations.
