# Second Brain OS - Windows 10/11 Setup Script
# Designed for local-first execution (Intel Core Ultra 9 275HX + RTX 5060 8 GB VRAM)
$ErrorActionPreference = "Stop"

Write-Host "=== Second Brain OS - Windows Local Setup ===" -ForegroundColor Cyan

# 1. Verify Node.js 22+ (required for built-in node:sqlite + FTS5)
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: Node.js 22+ is required. Download from https://nodejs.org/" -ForegroundColor Red
    exit 1
}
$nodeVer = (node -v).TrimStart("v")
$major = [int]($nodeVer.Split(".")[0])
if ($major -lt 22) {
    Write-Host "ERROR: Found Node v$nodeVer. Node.js 22.12+ is required for SQLite FTS5." -ForegroundColor Red
    exit 1
}
Write-Host "[OK] Node.js v$nodeVer detected." -ForegroundColor Green

# 2. Install local dependencies & build offline frontend bundle
Write-Host "Installing npm dependencies..." -ForegroundColor Cyan
npm install
Write-Host "Building offline production frontend bundle..." -ForegroundColor Cyan
npm run build

# 3. Configure Vault path & optional backend-only .env
$envFile = Join-Path $PSScriptRoot ".env"
$defaultVault = Join-Path $env:USERPROFILE "Documents\SecondBrainVault"
$vaultInput = Read-Host "Enter Markdown Vault folder path (Press Enter for '$defaultVault')"
if ([string]::IsNullOrWhiteSpace($vaultInput)) {
    $vaultInput = $defaultVault
}
if (-not (Test-Path $vaultInput)) {
    New-Item -ItemType Directory -Path $vaultInput -Force | Out-Null
    foreach ($sub in @("Inbox", "Projects", "Reference", "Sources")) {
        New-Item -ItemType Directory -Path (Join-Path $vaultInput $sub) -Force | Out-Null
    }
    Write-Host "[OK] Created starter vault folders at $vaultInput" -ForegroundColor Green
}

$dataDir = Join-Path $env:LOCALAPPDATA "SecondBrainOS"
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null

# Optional cloud keys (saved strictly to local backend .env)
$geminiKey = Read-Host "Optional GEMINI_API_KEY (leave blank for 100% free local Ollama)"
$openAiKey = Read-Host "Optional OPENAI_API_KEY (leave blank to skip)"
$anthropicKey = Read-Host "Optional ANTHROPIC_API_KEY (leave blank to skip)"
$youtubeKey = Read-Host "Optional YOUTUBE_API_KEY for comment fetch (leave blank to skip)"

@"
SECOND_BRAIN_HOST=127.0.0.1
SECOND_BRAIN_PORT=3000
SECOND_BRAIN_VAULT_PATH=$vaultInput
SECOND_BRAIN_DATA_DIR=$dataDir
OLLAMA_BASE_URL=http://127.0.0.1:11434
GEMINI_API_KEY=$geminiKey
OPENAI_API_KEY=$openAiKey
ANTHROPIC_API_KEY=$anthropicKey
CUSTOM_AI_BASE_URL=http://127.0.0.1:1234/v1
CUSTOM_AI_MODEL=local-model
CUSTOM_AI_API_KEY=
HERMES_API_BASE_URL=http://127.0.0.1:8642/v1
HERMES_API_KEY=
YOUTUBE_API_KEY=$youtubeKey
"@ | Set-Content -Path $envFile -Encoding UTF8

Write-Host "[OK] Wrote local backend configuration to .env (never exported or exposed to browser)." -ForegroundColor Green

# 4. Check Ollama & recommend qwen3:4b for RTX 5060 8 GB VRAM
if (Get-Command ollama -ErrorAction SilentlyContinue) {
    Write-Host "[OK] Ollama CLI detected." -ForegroundColor Green
    $pullChoice = Read-Host "Pull recommended local model 'qwen3:4b' for 8 GB RTX 5060 VRAM? (Y/n)"
    if ($pullChoice -ne "n" -and $pullChoice -ne "N") {
        ollama pull qwen3:4b
    }
} else {
    Write-Host "NOTE: Ollama not found. Install from https://ollama.com/download/windows then run: ollama pull qwen3:4b" -ForegroundColor Yellow
}

Write-Host "`nSetup complete! Launch anytime using .\launch-windows.bat" -ForegroundColor Cyan
