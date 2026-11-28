# Second Brain OS — Windows GitHub Updater Script
# Pulls latest updates from GitHub without re-downloading ZIP files,
# while preserving local .env API keys and .second-brain-data/ databases.
param(
    [string]$RepoUrl = "",
    [string]$Branch = "main"
)

$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

Write-Host "=== Second Brain OS — GitHub Update Pull ===" -ForegroundColor Cyan

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "[ERROR] Git is not installed or not on PATH." -ForegroundColor Red
    Write-Host "Install Git for Windows from https://git-scm.com/download/win then re-run update-windows.bat." -ForegroundColor Yellow
    exit 1
}

# Ensure local secrets & user database are always ignored before any git operations
$gitignore = Join-Path $PSScriptRoot ".gitignore"
$requiredIgnores = @(".env*", "!.env.example", ".second-brain-data/", "node_modules/", "dist/")
if (Test-Path $gitignore) {
    $existing = Get-Content -Path $gitignore -Raw
} else {
    $existing = ""
}
foreach ($entry in $requiredIgnores) {
    if ($existing -notmatch [regex]::Escape($entry)) {
        Add-Content -Path $gitignore -Value $entry
    }
}

# Initialize & connect Git remote if the user originally started from a ZIP download
if (-not (Test-Path (Join-Path $PSScriptRoot ".git"))) {
    if ([string]::IsNullOrWhiteSpace($RepoUrl)) {
        $RepoUrl = Read-Host "Enter your HTTPS GitHub repository URL (e.g. https://github.com/username/second-brain-os)"
    }
    if ($RepoUrl -notmatch "^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(?:\.git)?/?$") {
        Write-Host "[ERROR] Expected an HTTPS URL like https://github.com/owner/repo" -ForegroundColor Red
        exit 1
    }
    Write-Host "Connecting local folder to $RepoUrl ($Branch)..." -ForegroundColor Cyan
    git init -b $Branch
    git remote add origin $RepoUrl
    git fetch origin $Branch
    git symbolic-ref HEAD "refs/heads/$Branch"
    git reset --mixed "origin/$Branch"
} else {
    $currentBranch = (git rev-parse --abbrev-ref HEAD).Trim()
    if (-not [string]::IsNullOrWhiteSpace($currentBranch) -and $currentBranch -ne "HEAD") {
        $Branch = $currentBranch
    }
}

$dirty = git status --porcelain
if ($dirty) {
    Write-Host "Local edits detected. Stashing local edits safely before pulling..." -ForegroundColor Yellow
    git stash push -u -m "second-brain-update-backup"
}

Write-Host "Fetching and pulling latest commits from origin/$Branch..." -ForegroundColor Cyan
$beforeHash = (git rev-parse HEAD 2>$null)
git pull --ff-only origin $Branch
$afterHash = (git rev-parse HEAD 2>$null)

if ($beforeHash -and $afterHash -and ($beforeHash -ne $afterHash)) {
    $changed = git diff --name-only $beforeHash $afterHash
    if ($changed -match "package\.json") {
        Write-Host "package.json changed — running npm install..." -ForegroundColor Cyan
        npm install
    }
    if ((Test-Path (Join-Path $PSScriptRoot "dist\index.html")) -or ($changed -match "^src/")) {
        Write-Host "Rebuilding frontend bundle..." -ForegroundColor Cyan
        npm run build
    }
    Write-Host "[OK] Updated cleanly from $($beforeHash.Substring(0,7)) to $($afterHash.Substring(0,7))." -ForegroundColor Green
} else {
    Write-Host "[OK] Already up to date with origin/$Branch." -ForegroundColor Green
}

Write-Host "You can now launch Second Brain OS with .\launch-windows.bat" -ForegroundColor Cyan
