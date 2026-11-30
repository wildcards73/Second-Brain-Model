# Second Brain OS - Windows GitHub Updater Script
# Pulls latest updates from GitHub without re-downloading ZIP files manually,
# automatically falling back to GitHub HTTPS Archive mode if Git CLI is not installed,
# while preserving local .env API keys and .second-brain-data/ databases.
param(
    [string]$RepoUrl = "",
    [string]$Branch = "main"
)

$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

Write-Host "=== Second Brain OS - GitHub Update Pull ===" -ForegroundColor Cyan

function Resolve-GitExecutable {
    $cmd = Get-Command git -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) {
        return $cmd.Source
    }

    $candidates = New-Object System.Collections.Generic.List[string]
    if ($env:ProgramFiles) {
        $candidates.Add((Join-Path $env:ProgramFiles "Git\cmd\git.exe"))
        $candidates.Add((Join-Path $env:ProgramFiles "Git\bin\git.exe"))
    }
    $pf86 = [Environment]::GetEnvironmentVariable("ProgramFiles(x86)")
    if ($pf86) {
        $candidates.Add((Join-Path $pf86 "Git\cmd\git.exe"))
    }
    if ($env:LOCALAPPDATA) {
        $candidates.Add((Join-Path $env:LOCALAPPDATA "Programs\Git\cmd\git.exe"))
        $ghDesktopRoot = Join-Path $env:LOCALAPPDATA "GitHubDesktop"
        if (Test-Path $ghDesktopRoot) {
            Get-ChildItem -Path $ghDesktopRoot -Directory -Filter "app-*" -ErrorAction SilentlyContinue | ForEach-Object {
                $candidates.Add((Join-Path $_.FullName "resources\app\git\cmd\git.exe"))
            }
        }
    }
    if ($env:USERPROFILE) {
        $candidates.Add((Join-Path $env:USERPROFILE "scoop\shims\git.exe"))
    }

    foreach ($path in $candidates) {
        if ($path -and (Test-Path $path)) {
            return $path
        }
    }
    return $null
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

function Test-ProtectedRelativePath {
    param([string]$RelPosix)
    if ([string]::IsNullOrWhiteSpace($RelPosix)) { return $true }
    $clean = $RelPosix.TrimStart("/")
    $parts = $clean -split "/"
    $top = $parts[0]
    if ($top -in @(".git", ".second-brain-data", "node_modules", "dist")) {
        return $true
    }
    if ($clean -eq ".second-brain-updater.json") {
        return $true
    }
    if ($clean.StartsWith(".env") -and $clean -ne ".env.example") {
        return $true
    }
    return $false
}

function Invoke-ArchiveUpdatePull {
    param(
        [string]$InitialRepoUrl,
        [string]$TargetBranch
    )

    $statePath = Join-Path $PSScriptRoot ".second-brain-updater.json"
    $savedState = $null
    if (Test-Path $statePath) {
        try {
            $savedState = Get-Content -Path $statePath -Raw | ConvertFrom-Json
        } catch {
            $savedState = $null
        }
    }

    if ([string]::IsNullOrWhiteSpace($InitialRepoUrl) -and $savedState -and $savedState.repoUrl) {
        $InitialRepoUrl = [string]$savedState.repoUrl
    }
    if ($TargetBranch -eq "main" -and $savedState -and $savedState.branch) {
        $TargetBranch = [string]$savedState.branch
    }

    if ([string]::IsNullOrWhiteSpace($InitialRepoUrl)) {
        $InitialRepoUrl = Read-Host "Enter your HTTPS GitHub repository URL (e.g. https://github.com/username/second-brain-os)"
    }
    $InitialRepoUrl = $InitialRepoUrl.Trim()

    if ($InitialRepoUrl -notmatch "^https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$") {
        Write-Host "[ERROR] Expected an HTTPS URL like https://github.com/owner/repo" -ForegroundColor Red
        exit 1
    }
    $owner = $Matches[1]
    $repo = $Matches[2]
    $normalizedRepoUrl = "https://github.com/$owner/$repo.git"

    if ($TargetBranch -notmatch "^[A-Za-z0-9._/-]{1,80}$" -or $TargetBranch.Contains("..") -or $TargetBranch.StartsWith("-")) {
        Write-Host "[ERROR] Invalid branch name: $TargetBranch" -ForegroundColor Red
        exit 1
    }

    $headers = @{
        "User-Agent" = "SecondBrainOS-Updater/1.0"
        "Accept" = "application/vnd.github+json"
    }

    $latestSha = ""
    $latestSubject = "Archive sync from $owner/$repo@$TargetBranch"
    $latestDate = ""
    try {
        $commitsUrl = "https://api.github.com/repos/$owner/$repo/commits?sha=$TargetBranch&per_page=1"
        $commits = Invoke-RestMethod -Uri $commitsUrl -Headers $headers -TimeoutSec 20
        if ($commits -and $commits.Count -ge 1 -and $commits[0].sha) {
            $latestSha = [string]$commits[0].sha
            if ($commits[0].commit -and $commits[0].commit.message) {
                $latestSubject = ([string]$commits[0].commit.message -split "`n")[0].Trim()
            }
            if ($commits[0].commit -and $commits[0].commit.committer -and $commits[0].commit.committer.date) {
                $latestDate = [string]$commits[0].commit.committer.date
            }
        }
    } catch {
        Write-Host "[WARN] Could not query commit metadata from api.github.com; downloading branch archive directly..." -ForegroundColor Yellow
    }

    $tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("sb-update-" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
    $zipPath = Join-Path $tempDir "repo.zip"
    $extractDir = Join-Path $tempDir "extracted"

    $changedFiles = New-Object System.Collections.Generic.List[string]
    try {
        $zipUrl = "https://codeload.github.com/$owner/$repo/zip/refs/heads/$TargetBranch"
        Write-Host "Downloading latest GitHub archive for $owner/$repo ($TargetBranch)..." -ForegroundColor Cyan
        Invoke-WebRequest -Uri $zipUrl -Headers @{ "User-Agent" = "SecondBrainOS-Updater/1.0" } -OutFile $zipPath -UseBasicParsing -TimeoutSec 60

        Write-Host "Applying updated files while protecting .env and .second-brain-data/..." -ForegroundColor Cyan
        Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force

        $topDirs = Get-ChildItem -Path $extractDir -Directory
        if ($topDirs.Count -eq 1) {
            $sourceRoot = $topDirs[0].FullName
        } else {
            $sourceRoot = $extractDir
        }

        $rootNormalized = [System.IO.Path]::GetFullPath($PSScriptRoot)
        if (-not $rootNormalized.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
            $rootNormalized += [System.IO.Path]::DirectorySeparatorChar
        }

        Get-ChildItem -Path $sourceRoot -Recurse -File -Force | ForEach-Object {
            $relNative = $_.FullName.Substring($sourceRoot.Length).TrimStart("\", "/")
            $relPosix = $relNative -replace "\\", "/"
            if (Test-ProtectedRelativePath -RelPosix $relPosix) {
                return
            }

            $destPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot $relNative))
            if (-not $destPath.StartsWith($rootNormalized, [System.StringComparison]::OrdinalIgnoreCase)) {
                return
            }

            $shouldCopy = $true
            if (Test-Path $destPath) {
                $srcHash = (Get-FileHash -Path $_.FullName -Algorithm SHA256).Hash
                $dstHash = (Get-FileHash -Path $destPath -Algorithm SHA256).Hash
                if ($srcHash -eq $dstHash) {
                    $shouldCopy = $false
                }
            }

            if ($shouldCopy) {
                $parentDir = Split-Path -Path $destPath -Parent
                if ($parentDir -and -not (Test-Path $parentDir)) {
                    New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
                }
                Copy-Item -Path $_.FullName -Destination $destPath -Force
                $changedFiles.Add($relPosix)
            }
        }
    } finally {
        if (Test-Path $tempDir) {
            Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    $stateObj = @{
        repoUrl = $normalizedRepoUrl
        owner = $owner
        repo = $repo
        branch = $TargetBranch
        lastCommitSha = if ($latestSha) { $latestSha } elseif ($savedState -and $savedState.lastCommitSha) { [string]$savedState.lastCommitSha } else { "" }
        lastCommitSubject = $latestSubject
        lastCommitAt = $latestDate
        updatedAt = (Get-Date).ToUniversalTime().ToString("o")
    }
    $stateJson = $stateObj | ConvertTo-Json -Depth 4
    Set-Content -Path $statePath -Value $stateJson -Encoding UTF8

    if ($changedFiles.Count -gt 0) {
        Write-Host "Updated $($changedFiles.Count) file(s) from GitHub archive." -ForegroundColor Green
        if (($changedFiles -contains "package.json") -or ($changedFiles -contains "package-lock.json") -or -not (Test-Path (Join-Path $PSScriptRoot "node_modules"))) {
            Write-Host "Installing dependencies via npm install..." -ForegroundColor Cyan
            Invoke-CheckedCommand -Exe "npm" -CmdArgs @("install")
        }
        if ((Test-Path (Join-Path $PSScriptRoot "dist\index.html")) -or ($changedFiles | Where-Object { $_ -match "^(src/|public/|index\.html|package\.json|vite\.config\.ts|tsconfig\.json)" })) {
            Write-Host "Rebuilding frontend bundle..." -ForegroundColor Cyan
            Invoke-CheckedCommand -Exe "npm" -CmdArgs @("run", "build")
        }
        $shortSha = if ($latestSha) { $latestSha.Substring(0, [Math]::Min(7, $latestSha.Length)) } else { "latest" }
        Write-Host "[OK] Updated cleanly via GitHub Archive ($shortSha)." -ForegroundColor Green
    } else {
        Write-Host "[OK] Already up to date with $owner/$repo ($TargetBranch)." -ForegroundColor Green
    }
}

# Ensure local secrets, updater metadata & user database are always ignored
$gitignore = Join-Path $PSScriptRoot ".gitignore"
$requiredIgnores = @(".env*", "!.env.example", ".second-brain-data/", ".second-brain-updater.json", "node_modules/", "dist/")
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

$GitExe = Resolve-GitExecutable
if (-not $GitExe) {
    Write-Host "[INFO] Git CLI not found on PATH or standard install folders. Switching to GitHub HTTPS Archive mode..." -ForegroundColor Yellow
    Invoke-ArchiveUpdatePull -InitialRepoUrl $RepoUrl -TargetBranch $Branch
    Write-Host "You can now launch Second Brain OS with .\launch-windows.bat" -ForegroundColor Cyan
    exit 0
}

Write-Host "Using Git CLI: $GitExe" -ForegroundColor DarkCyan

# Initialize & connect Git remote if the user originally started from a ZIP download
if (-not (Test-Path (Join-Path $PSScriptRoot ".git"))) {
    $statePath = Join-Path $PSScriptRoot ".second-brain-updater.json"
    if ([string]::IsNullOrWhiteSpace($RepoUrl) -and (Test-Path $statePath)) {
        try {
            $savedState = Get-Content -Path $statePath -Raw | ConvertFrom-Json
            if ($savedState -and $savedState.repoUrl) {
                $RepoUrl = [string]$savedState.repoUrl
            }
            if ($Branch -eq "main" -and $savedState -and $savedState.branch) {
                $Branch = [string]$savedState.branch
            }
        } catch {
            # ignore malformed state file
        }
    }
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
    Invoke-CheckedCommand -Exe $GitExe -CmdArgs @("init")
    Invoke-CheckedCommand -Exe $GitExe -CmdArgs @("symbolic-ref", "HEAD", "refs/heads/$Branch")
    Invoke-CheckedCommand -Exe $GitExe -CmdArgs @("remote", "add", "origin", $RepoUrl)
    Invoke-CheckedCommand -Exe $GitExe -CmdArgs @("fetch", "origin", $Branch)
    Invoke-CheckedCommand -Exe $GitExe -CmdArgs @("reset", "--mixed", "origin/$Branch")
} else {
    $currentBranch = ""
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $branchOut = & $GitExe rev-parse --abbrev-ref HEAD 2>$null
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

$dirty = & $GitExe status --porcelain
if ($LASTEXITCODE -ne 0) {
    throw "git status failed with exit code $LASTEXITCODE"
}
$wasDirtyStashed = $false
if ($dirty) {
    Write-Host "Local edits detected. Stashing local edits safely before pulling..." -ForegroundColor Yellow
    Invoke-CheckedCommand -Exe $GitExe -CmdArgs @(
        "-c", "user.name=Second Brain OS",
        "-c", "user.email=local@second-brain.invalid",
        "stash", "push", "-u", "-m", "second-brain-update-backup"
    )
    $wasDirtyStashed = $true
}

Write-Host "Fetching and pulling latest commits from origin/$Branch..." -ForegroundColor Cyan
$beforeHash = ""
$prevPref = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    $beforeOut = & $GitExe rev-parse HEAD 2>$null
    if ($LASTEXITCODE -eq 0 -and $null -ne $beforeOut) {
        $beforeHash = ([string]$beforeOut).Trim()
    }
} finally {
    $ErrorActionPreference = $prevPref
}

Invoke-CheckedCommand -Exe $GitExe -CmdArgs @("pull", "--ff-only", "origin", $Branch)

$afterHash = ""
$prevPref = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    $afterOut = & $GitExe rev-parse HEAD 2>$null
    if ($LASTEXITCODE -eq 0 -and $null -ne $afterOut) {
        $afterHash = ([string]$afterOut).Trim()
    }
} finally {
    $ErrorActionPreference = $prevPref
}

$hasNewCommits = ($beforeHash -and $afterHash -and ($beforeHash -ne $afterHash))
if ($hasNewCommits -or $wasDirtyStashed) {
    $changed = @()
    if ($hasNewCommits) {
        $changed = & $GitExe diff --name-only $beforeHash $afterHash
    }
    if ($wasDirtyStashed -or ($changed -match "package\.json")) {
        Write-Host "Updating dependencies via npm install..." -ForegroundColor Cyan
        Invoke-CheckedCommand -Exe "npm" -CmdArgs @("install")
    }
    if ((Test-Path (Join-Path $PSScriptRoot "dist\index.html")) -or $wasDirtyStashed -or ($changed -match "^(src/|public/|index\.html|package\.json|vite\.config\.ts|tsconfig\.json)")) {
        Write-Host "Rebuilding frontend bundle..." -ForegroundColor Cyan
        Invoke-CheckedCommand -Exe "npm" -CmdArgs @("run", "build")
    }
    if ($hasNewCommits) {
        Write-Host "[OK] Updated cleanly from $($beforeHash.Substring(0,7)) to $($afterHash.Substring(0,7))." -ForegroundColor Green
    } else {
        Write-Host "[OK] Synced working files to origin/$Branch ($($afterHash.Substring(0,7))) and rebuilt UI." -ForegroundColor Green
    }
} else {
    Write-Host "[OK] Already up to date with origin/$Branch." -ForegroundColor Green
}

Write-Host "You can now launch Second Brain OS with .\launch-windows.bat" -ForegroundColor Cyan
