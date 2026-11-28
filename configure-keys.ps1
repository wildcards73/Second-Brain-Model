# Second Brain OS - Update Local API Keys While Running (Masked Input)
$ErrorActionPreference = "Stop"

Write-Host "=== Second Brain OS - Local Backend API Key Manager ===" -ForegroundColor Cyan
Write-Host "Keys are stored strictly in local backend .env and hot-reloaded without restarting." -ForegroundColor Gray
Write-Host "Press Enter to keep current value, or type CLEAR to remove a key.`n" -ForegroundColor Gray

$envFile = Join-Path $PSScriptRoot ".env"
$exampleFile = Join-Path $PSScriptRoot ".env.example"

if (Test-Path $envFile) {
    $lines = Get-Content -Path $envFile
} elseif (Test-Path $exampleFile) {
    $lines = Get-Content -Path $exampleFile
} else {
    $lines = @(
        "SECOND_BRAIN_HOST=127.0.0.1",
        "SECOND_BRAIN_PORT=3000",
        "OLLAMA_BASE_URL=http://127.0.0.1:11434"
    )
}

$currentMap = @{}
foreach ($line in $lines) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') {
        $currentMap[$matches[1]] = $matches[2].Trim()
    }
}

$specs = @(
    @{ Key = "GEMINI_API_KEY"; Label = "Google Gemini API Key" },
    @{ Key = "OPENAI_API_KEY"; Label = "OpenAI API Key" },
    @{ Key = "ANTHROPIC_API_KEY"; Label = "Anthropic Claude API Key" },
    @{ Key = "CUSTOM_AI_API_KEY"; Label = "Custom OpenAI-Compatible Endpoint Key" },
    @{ Key = "YOUTUBE_API_KEY"; Label = "YouTube Data API v3 Key" }
)

$updates = @{}
foreach ($spec in $specs) {
    $k = $spec.Key
    $existing = $currentMap[$k]
    $status = if ([string]::IsNullOrWhiteSpace($existing)) { "Not set" } else { "Configured" }
    $secure = Read-Host "$($spec.Label) [$k - $status]" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr).Trim()
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }

    if (-not [string]::IsNullOrWhiteSpace($plain)) {
        if ($plain.ToUpperInvariant() -eq "CLEAR") {
            $updates[$k] = ""
        } else {
            $updates[$k] = $plain
        }
    }
}

if ($updates.Count -eq 0) {
    Write-Host "`nNo changes made." -ForegroundColor Yellow
    exit 0
}

$handled = New-Object System.Collections.Generic.HashSet[string]
$outLines = New-Object System.Collections.Generic.List[string]
foreach ($line in $lines) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=') {
        $key = $matches[1]
        if ($updates.ContainsKey($key)) {
            [void]$handled.Add($key)
            $outLines.Add("$key=$($updates[$key])")
            continue
        }
    }
    $outLines.Add($line)
}

foreach ($k in $updates.Keys) {
    if (-not $handled.Contains($k)) {
        $outLines.Add("$k=$($updates[$k])")
    }
}

$outLines | Set-Content -Path $envFile -Encoding UTF8
Write-Host "`n[OK] Saved $($updates.Count) key update(s) to .env." -ForegroundColor Green
Write-Host "If Second Brain OS is already running, click the Refresh button in ASK & CHAT to detect immediately." -ForegroundColor Cyan
