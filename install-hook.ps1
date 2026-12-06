$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path $PSScriptRoot).Path
$hookDir = Join-Path $repoRoot ".git\hooks"
$hookPath = Join-Path $hookDir "post-commit"

if (-not (Test-Path -LiteralPath $hookDir)) {
    throw "Git hooks directory not found at $hookDir"
}

$hookContent = @'
#!/bin/sh
if [ "${SAGAN_SKIP_DEPLOY:-0}" = "1" ]; then
    exit 0
fi
if [ ! -f ".env.deploy" ]; then
    exit 0
fi
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "./deploy.ps1" -NonInteractive
'@

# Write with LF line endings and UTF-8 without BOM for Git for Windows sh.exe
$normalized = $hookContent.Replace("`r`n", "`n")
if (-not $normalized.EndsWith("`n")) { $normalized += "`n" }
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($hookPath, $normalized, $utf8NoBom)

Write-Host "Installed git post-commit hook at $hookPath"
