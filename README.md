# Second Brain OS (Local-First Windows Edition)

A personal, zero-required-cost AI knowledge vault, Markdown organizer, web/YouTube research station, and interactive knowledge graph built for local ownership on Windows 10/11 (optimized for Intel Core Ultra 9 275HX + NVIDIA RTX 5060 Laptop GPU 8 GB VRAM).

## Key Guarantees

- **Zero Required Cost & Offline First**: Works completely offline after initial `npm install`, `npm run build`, and Ollama model pull. No subscription, cloud database, Google account, or credit card is required.
- **Plain Markdown Permanence**: Every quick note and source note is written as standard YAML-frontmatter Markdown readable in Obsidian, Notepad, or VS Code.
- **SQLite FTS5 Outside the Vault**: Full-text search indexes filenames, headings, body, and tags inside `%LOCALAPPDATA%\SecondBrainOS\second-brain.sqlite` (`./.second-brain-data/second-brain.sqlite` by default) so your Markdown folder stays completely clean.
- **Loopback Binding & Secret Isolation**: Binds to `127.0.0.1:3000` by default. Application API keys are stored in the backend `.env`, which is excluded from backups. Vault files are backed up unchanged and may contain secrets you put there.

## Launching on Your Windows PC

1. **Install Prerequisites**:
   - **Node.js 22.12+** (`https://nodejs.org/`) — provides built-in `node:sqlite` + FTS5 with zero native compiler toolchains.
   - **Ollama for Windows** (`https://ollama.com/download/windows`) — local LLM inference on your RTX 5060.
2. **Run Setup (or Launch Directly)**:
   Double-click `launch-windows.bat` (it will automatically install dependencies and build the app if needed on first launch), or open PowerShell in this folder for full vault/Ollama setup:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1
   ```
   When prompted, pull **`qwen3:4b`** (fast, high quality, comfortable inside 8 GB VRAM alongside Windows desktop apps).
3. **Launch App**:
   Double-click `launch-windows.bat` or run:
   ```powershell
   npm install
   npm run build
   $env:NODE_ENV="production"; $env:SECOND_BRAIN_HOST="127.0.0.1"; node server.ts
   ```
   Then open **http://127.0.0.1:3000**.
4. **Add or Update Optional Cloud API Keys Anytime (Zero Restart)**:
   Click **API Keys** inside the **AI ROUTER** tab, or double-click `configure-keys.bat` (or run `npm run keys`) while Second Brain OS is running. Keys are stored strictly in your local backend `.env` file and applied immediately without restarting.

## Core Workflows

- **Quick Note (`Ctrl+Shift+N` or `Alt+N`)**: Type anywhere, press `Enter` to immediately write a `.md` file (`Shift+Enter` for newline). Automatically files by: `Explicit Folder -> Filing Rules -> Confident Local Match -> Inbox`. Offers **Open**, **Move** (with *"Always file similar notes here"*), and **Undo Filing**.
- **Vault & Search (`VAULT & SEARCH`)**: Open an existing folder without modifying layout, or create a starter vault (`Inbox`, `Projects`, `Reference`, `Sources`). Preserves conflict copies (`conflict-*.md`) when a note is also edited externally in Obsidian or Notepad.
- **Ask My Notes & Multi-Provider Chat (`ASK & CHAT`)**: Searchable grouped model dropdown (**Ollama**, **Gemini**, **OpenAI**, **Anthropic**, **Custom OpenAI-Compatible**). Enforces an explicit confirmation preview before sending local excerpts to any remote cloud API. Side-by-side **Usage & Reset Panel** and clickable **Evidence Reader**.
- **Website & YouTube Research (`SOURCES & WEB`)**: Crawl a page or domain (default depth `1`, max `10` pages, respects `robots.txt` & blocks private/loopback SSRF redirects), or import YouTube transcripts/SRT/VTT and viewer comments separated from creator transcripts. Includes *"Generate cards later"* and side-by-side diff refresh preserving personal annotations.
- **Plugins & Backups (`PLUGINS & BACKUP`)**: Safe declarative JSON plugins (zero remote JS execution) and portable ZIP export/restore. Hidden files such as `.env` are excluded; vault files are copied unchanged and may contain secrets. Restore refuses to overwrite existing files.

## Extending the App

- Provider adapters: see [`docs/PROVIDER_ADAPTERS.md`](./docs/PROVIDER_ADAPTERS.md)
- Declarative plugins: see [`docs/PLUGIN_AUTHORING.md`](./docs/PLUGIN_AUTHORING.md)
