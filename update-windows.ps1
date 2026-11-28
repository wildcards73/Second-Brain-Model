# Second Brain OS - Windows GitHub Updater Script
# Pulls latest updates from GitHub without re-downloading ZIP files,
# while preserving local .env API keys and .second-brain-data/ databases.
param(
    [string]$RepoUrl = "",
    [string]$Branch = "main"
)

$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

Write-Host "=== Second Brain OS - GitHub Update Pull ===" -ForegroundColor Cyan

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "[ERROR] Git is not installed or not on PATH." -ForegroundColor Red
    Write-Host "Install Git for Windows from https://git-scm.com/download/win then re-run update-windows.bat." -ForegroundColor Yellow
    exit 1
}

function Invoke-CheckedCommand {
    param(
        [string]$Exe,
        [string[]]$CmdArgs
    )
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $Exe @CmdArgs
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevPref
    }
    if ($code -ne 0) {
        throw "Command failed with exit code ${code}: $Exe $($CmdArgs -join ' ')"
    }
}

# Ensure local secrets & user database are always ignored before any git operations
$gitignore = Join-Path $PSScriptRoot ".gitignore"
$requiredIgnores = @(".env*", "!.env.example", ".second-brain-data/", "node_modules/", "dist/")
$existing = ""
if (Test-Path $gitignore) {
    $rawGitignore = Get-Content -Path $gitignore -Raw
    if ($null -ne $rawGitignore) {
        $existing = [string]$rawGitignore
    }
}
foreach ($entry in $requiredIgnores) {
    if ($existing -notmatch [regex]::Escape($entry)) {
        Add-Content -Path $gitignore -Value $entry
        $existing = "$existing`n$entry"
    }
}

# Initialize & connect Git remote if the user originally started from a ZIP download
if (-not (Test-Path (Join-Path $PSScriptRoot ".git"))) {
    if ([string]::IsNullOrWhiteSpace($RepoUrl)) {
        $RepoUrl = Read-Host "Enter your HTTPS GitHub repository URL (e.g. https://github.com/username/second-brain-os)"
    }
    $RepoUrl = $RepoUrl.Trim()
    if ($RepoUrl -notmatch "^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(?:\.git)?/?$") {
        Write-Host "[ERROR] Expected an HTTPS URL like https://github.com/owner/repo" -ForegroundColor Red
        exit 1
    }
    $RepoUrl = $RepoUrl.TrimEnd("/")
    Write-Host "Connecting local folder to $RepoUrl ($Branch)..." -ForegroundColor Cyan
    Invoke-CheckedCommand -Exe "git" -CmdArgs @("init")
    Invoke-CheckedCommand -Exe "git" -CmdArgs @("symbolic-ref", "HEAD", "refs/heads/$Branch")
    Invoke-CheckedCommand -Exe "git" -CmdArgs @("remote", "add", "origin", $RepoUrl)
    Invoke-CheckedCommand -Exe "git" -CmdArgs @("fetch", "origin", $Branch)
    Invoke-CheckedCommand -Exe "git" -CmdArgs @("reset", "--mixed", "origin/$Branch")
} else {
    $currentBranch = ""
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $branchOut = & git rev-parse --abbrev-ref HEAD 2>$null
        if ($LASTEXITCODE -eq 0 -and $null -ne $branchOut) {
            $currentBranch = ([string]$branchOut).Trim()
        }
    } finally {
        $ErrorActionPreference = $prevPref
    }
    if (-not [string]::IsNullOrWhiteSpace($currentBranch) -and $currentBranch -ne "HEAD") {
        $Branch = $currentBranch
    }
}

$dirty = & git status --porcelain
if ($LASTEXITCODE -ne 0) {
    throw "git status failed with exit code $LASTEXITCODE"
}
if ($dirty) {
    Write-Host "Local edits detected. Stashing local edits safely before pulling..." -ForegroundColor Yellow
    Invoke-CheckedCommand -Exe "git" -CmdArgs @(
        "-c", "user.name=Second Brain OS",
        "-c", "user.email=local@second-brain.invalid",
        "stash", "push", "-u", "-m", "second-brain-update-backup"
    )
}

Write-Host "Fetching and pulling latest commits from origin/$Branch..." -ForegroundColor Cyan
$beforeHash = ""
$prevPref = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    $beforeOut = & git rev-parse HEAD 2>$null
    if ($LASTEXITCODE -eq 0 -and $null -ne $beforeOut) {
        $beforeHash = ([string]$beforeOut).Trim()
    }
} finally {
    $ErrorActionPreference = $prevPref
}

Invoke-CheckedCommand -Exe "git" -CmdArgs @("pull", "--ff-only", "origin", $Branch)

$afterHash = ""
$prevPref = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    $afterOut = & git rev-parse HEAD 2>$null
    if ($LASTEXITCODE -eq 0 -and $null -ne $afterOut) {
        $afterHash = ([string]$afterOut).Trim()
    }
} finally {
    $ErrorActionPreference = $prevPref
}

if ($beforeHash -and $afterHash -and ($beforeHash -ne $afterHash)) {
    $changed = & git diff --name-only $beforeHash $afterHash
    if ($changed -match "package\.json") {
        Write-Host "package.json changed - running npm install..." -ForegroundColor Cyan
        Invoke-CheckedCommand -Exe "npm" -CmdArgs @("install")
    }
    if ((Test-Path (Join-Path $PSScriptRoot "dist\index.html")) -or ($changed -match "^(src/|index\.html|package\.json)")) {
        Write-Host "Rebuilding frontend bundle..." -ForegroundColor Cyan
        Invoke-CheckedCommand -Exe "npm" -CmdArgs @("run", "build")
    }
    Write-Host "[OK] Updated cleanly from $($beforeHash.Substring(0,7)) to $($afterHash.Substring(0,7))." -ForegroundColor Green
} else {
    Write-Host "[OK] Already up to date with origin/$Branch." -ForegroundColor Green
}

Write-Host "You can now launch Second Brain OS with .\launch-windows.bat" -ForegroundColor Cyan

