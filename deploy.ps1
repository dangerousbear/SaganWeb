param(
    [switch]$Full,
    [switch]$DryRun,
    [switch]$SetupKey,
    [switch]$NonInteractive
)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path $PSScriptRoot).Path
$envFile = Join-Path $repoRoot ".env.deploy"
$exampleFile = Join-Path $repoRoot ".env.deploy.example"
$stateFile = Join-Path $repoRoot ".deploy-state"

function Resolve-Tool([string]$name, [string[]]$fallbacks) {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    foreach ($fb in $fallbacks) {
        if (Test-Path -LiteralPath $fb) { return $fb }
    }
    throw "Required tool '$name' was not found."
}

function Read-DeployConfig([string]$path) {
    $cfg = @{}
    foreach ($rawLine in (Get-Content -LiteralPath $path -Encoding UTF8)) {
        $line = $rawLine.Trim()
        if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith("#")) { continue }
        $idx = $line.IndexOf('=')
        if ($idx -lt 1) { continue }
        $key = $line.Substring(0, $idx).Trim()
        $val = $line.Substring($idx + 1).Trim()
        if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
            $val = $val.Substring(1, $val.Length - 2)
        }
        $cfg[$key] = [Environment]::ExpandEnvironmentVariables($val)
    }
    return $cfg
}

function Test-Deployable([string]$relPath) {
    $norm = ($relPath.Replace('\', '/')) -replace '^(\./)+', ''
    if ([string]::IsNullOrWhiteSpace($norm)) { return $false }

    $excludedTopDirs = @(".git", ".github")
    foreach ($d in $excludedTopDirs) {
        if ($norm.Equals($d, [System.StringComparison]::OrdinalIgnoreCase) -or
            $norm.StartsWith("$d/", [System.StringComparison]::OrdinalIgnoreCase)) {
            return $false
        }
    }

    $excludedFiles = @(
        ".gitignore",
        ".nojekyll",
        "README.md",
        "serve.ps1",
        "deploy.ps1",
        "install-hook.ps1",
        ".env.deploy",
        ".env.deploy.example",
        ".deploy-state"
    )
    foreach ($f in $excludedFiles) {
        if ($norm.Equals($f, [System.StringComparison]::OrdinalIgnoreCase)) {
            return $false
        }
    }

    return $true
}

function Join-RemotePath([string]$baseDir, [string]$relPath) {
    $rel = $relPath.Replace('\', '/').TrimStart('/')
    if ($baseDir -eq "." -or [string]::IsNullOrEmpty($baseDir)) {
        return $rel
    }
    if ($baseDir -eq "/") {
        return "/$rel"
    }
    return ($baseDir.TrimEnd('/') + "/" + $rel)
}

function Get-MkdirList([string]$remoteDir, [string[]]$uploadFiles) {
    $dirs = New-Object System.Collections.Generic.HashSet[string]

    function Add-Ancestors([string]$dirPath) {
        if ([string]::IsNullOrWhiteSpace($dirPath) -or $dirPath -eq "." -or $dirPath -eq "/") { return }
        $isAbs = $dirPath.StartsWith("/")
        $parts = @($dirPath.Trim('/').Split('/') | Where-Object { $_ -ne "" -and $_ -ne "." })
        $acc = if ($isAbs) { "" } else { "" }
        for ($i = 0; $i -lt $parts.Count; $i++) {
            if ($i -eq 0) {
                $acc = if ($isAbs) { "/" + $parts[0] } else { $parts[0] }
            } else {
                $acc = $acc + "/" + $parts[$i]
            }
            [void]$dirs.Add($acc)
        }
    }

    Add-Ancestors $remoteDir
    foreach ($file in $uploadFiles) {
        $relDir = [System.IO.Path]::GetDirectoryName($file.Replace('\', '/'))
        if (-not [string]::IsNullOrWhiteSpace($relDir)) {
            $relDir = $relDir.Replace('\', '/')
            $fullRemoteDir = Join-RemotePath $remoteDir $relDir
            Add-Ancestors $fullRemoteDir
        }
    }

    return @($dirs | Sort-Object { ($_.Trim('/').Split('/')).Count }, { $_ })
}

# 1. Load config
if (-not (Test-Path -LiteralPath $envFile)) {
    if ($NonInteractive) {
        Write-Host "[SaganWeb deploy] .env.deploy not found; skipping auto-deploy."
        exit 0
    }
    if ($DryRun -and (Test-Path -LiteralPath $exampleFile)) {
        Write-Host "[SaganWeb deploy] .env.deploy not found; using .env.deploy.example for dry-run preview."
        $cfg = Read-DeployConfig $exampleFile
    } else {
        Write-Error "Missing $envFile. Copy .env.deploy.example to .env.deploy and fill in your Strato SFTP details."
        exit 1
    }
} else {
    $cfg = Read-DeployConfig $envFile
}

$sftpHost = if ($cfg["STRATO_SFTP_HOST"]) { $cfg["STRATO_SFTP_HOST"] } else { "ssh.strato.de" }
$sftpPort = if ($cfg["STRATO_SFTP_PORT"]) { $cfg["STRATO_SFTP_PORT"] } else { "22" }
$sftpUser = $cfg["STRATO_SFTP_USER"]
$remoteDirRaw = $cfg["STRATO_REMOTE_DIR"]
$sshKey = if ($cfg["STRATO_SSH_KEY"]) { $cfg["STRATO_SSH_KEY"] } else { Join-Path $env:USERPROFILE ".ssh\saganweb_strato_ed25519" }

if ([string]::IsNullOrWhiteSpace($sftpUser) -or [string]::IsNullOrWhiteSpace($remoteDirRaw)) {
    if ($NonInteractive) {
        Write-Host "[SaganWeb deploy] STRATO_SFTP_USER or STRATO_REMOTE_DIR missing in .env.deploy; skipping."
        exit 0
    }
    throw "STRATO_SFTP_USER and STRATO_REMOTE_DIR must be set in .env.deploy."
}

$remoteDir = $remoteDirRaw.Replace('\', '/').Trim()
if ($remoteDir -ne "/") {
    $remoteDir = $remoteDir.TrimEnd('/')
}
if ([string]::IsNullOrWhiteSpace($remoteDir)) { $remoteDir = "/" }

$sftpExe = Resolve-Tool "sftp.exe" @(
    "C:\WINDOWS\System32\OpenSSH\sftp.exe",
    "C:\Program Files\Git\usr\bin\sftp.exe"
)

# 2. Optional one-time SSH key bootstrap on Strato
if ($SetupKey) {
    $sshKeygenExe = Resolve-Tool "ssh-keygen.exe" @(
        "C:\WINDOWS\System32\OpenSSH\ssh-keygen.exe",
        "C:\Program Files\Git\usr\bin\ssh-keygen.exe"
    )
    $keyDir = Split-Path -Parent $sshKey
    if (-not (Test-Path -LiteralPath $keyDir)) {
        New-Item -ItemType Directory -Path $keyDir -Force | Out-Null
    }
    if (-not (Test-Path -LiteralPath $sshKey)) {
        Write-Host "Generating ed25519 SSH key at $sshKey ..."
        & $sshKeygenExe -t ed25519 -N '""' -C "saganweb-strato-deploy" -f $sshKey
        if ($LASTEXITCODE -ne 0) { throw "ssh-keygen failed with exit code $LASTEXITCODE" }
    } else {
        Write-Host "Using existing SSH key at $sshKey"
    }

    $pubKeyPath = "$sshKey.pub"
    $pubKeyText = (Get-Content -LiteralPath $pubKeyPath -Raw -Encoding UTF8).Trim()
    $tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("sagan_key_" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null

    try {
        $existingAuth = Join-Path $tmpDir "existing_authorized_keys"
        $fetchBatch = Join-Path $tmpDir "fetch.sftp"
        [System.IO.File]::WriteAllText($fetchBatch, "-get .ssh/authorized_keys `"$($existingAuth.Replace('\','/'))`"`n", (New-Object System.Text.UTF8Encoding($false)))

        Write-Host "Checking existing .ssh/authorized_keys on ${sftpUser}@${sftpHost} (enter Strato SFTP password if prompted)..."
        & $sftpExe -P $sftpPort -o BatchMode=no -o PubkeyAuthentication=no -o PreferredAuthentications=password,keyboard-interactive -o StrictHostKeyChecking=accept-new -b $fetchBatch "${sftpUser}@${sftpHost}" | Out-Null

        $lines = New-Object System.Collections.Generic.List[string]
        if (Test-Path -LiteralPath $existingAuth) {
            foreach ($l in (Get-Content -LiteralPath $existingAuth -Encoding UTF8)) {
                if (-not [string]::IsNullOrWhiteSpace($l)) { $lines.Add($l.Trim()) }
            }
        }
        if (-not ($lines -contains $pubKeyText)) {
            $lines.Add($pubKeyText)
        }

        $localAuth = Join-Path $tmpDir "authorized_keys"
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($localAuth, (($lines -join "`n") + "`n"), $utf8NoBom)

        $uploadBatch = Join-Path $tmpDir "upload.sftp"
        $uploadCmds = @(
            "-mkdir .ssh"
            "put `"$($localAuth.Replace('\','/'))`" .ssh/authorized_keys"
            "-chmod 700 .ssh"
            "-chmod 600 .ssh/authorized_keys"
        ) -join "`n"
        [System.IO.File]::WriteAllText($uploadBatch, "$uploadCmds`n", $utf8NoBom)

        Write-Host "Uploading public key to .ssh/authorized_keys on ${sftpHost}..."
        & $sftpExe -P $sftpPort -o BatchMode=no -o PubkeyAuthentication=no -o PreferredAuthentications=password,keyboard-interactive -o StrictHostKeyChecking=accept-new -b $uploadBatch "${sftpUser}@${sftpHost}"
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "Strato closed or rejected the SFTP connection (exit code $LASTEXITCODE). Check in Strato Control Panel -> Databases & Webspace -> SFTP & SSH: (1) the exact Server/Host (personalized *.strato-hosting.eu / *.ssh.w*.strato.hosting vs ssh.strato.de), (2) the exact Username, and (3) that 'SFTP + SSH' access is enabled."
            throw "Failed to upload authorized_keys (exit code $LASTEXITCODE)."
        }

        $verifyBatch = Join-Path $tmpDir "verify.sftp"
        [System.IO.File]::WriteAllText($verifyBatch, "pwd`n", $utf8NoBom)
        Write-Host "Verifying passwordless SFTP login..."
        & $sftpExe -P $sftpPort -i $sshKey -o BatchMode=yes -o StrictHostKeyChecking=accept-new -b $verifyBatch "${sftpUser}@${sftpHost}"
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "Key uploaded, but passwordless SFTP check returned exit code $LASTEXITCODE. Make sure 'SFTP + SSH' (not SFTP-only) is enabled for '$sftpUser' in Strato."
            exit $LASTEXITCODE
        }
        Write-Host "Passwordless SSH key setup succeeded! You can now run .\deploy.ps1 without entering a password."
        exit 0
    } finally {
        Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# 3. Determine files to upload & delete from git state
Push-Location $repoRoot
try {
    $headSha = (git rev-parse HEAD).Trim()
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($headSha)) {
        throw "Could not resolve git HEAD in $repoRoot"
    }

    $uploadList = New-Object System.Collections.Generic.List[string]
    $deleteList = New-Object System.Collections.Generic.List[string]
    $modeLabel = "Full"

    $lastSha = $null
    if ((-not $Full) -and (Test-Path -LiteralPath $stateFile)) {
        $candidate = (Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8).Trim()
        if (-not [string]::IsNullOrWhiteSpace($candidate)) {
            git cat-file -e "$candidate^{commit}" 2>$null
            if ($LASTEXITCODE -eq 0) {
                $lastSha = $candidate
            }
        }
    }

    if ($lastSha) {
        $modeLabel = "Incremental ($($lastSha.Substring(0,7))..$($headSha.Substring(0,7)))"
        if ($lastSha -eq $headSha) {
            Write-Host "[SaganWeb deploy] Already at deployed commit $($headSha.Substring(0,7)). Nothing to upload."
            exit 0
        }
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = "git"
        $psi.Arguments = "diff --name-status --no-renames $lastSha $headSha"
        $psi.WorkingDirectory = $repoRoot
        $psi.RedirectStandardOutput = $true
        $psi.UseShellExecute = $false
        $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
        $proc = [System.Diagnostics.Process]::Start($psi)
        $diffOut = $proc.StandardOutput.ReadToEnd()
        $proc.WaitForExit()
        if ($proc.ExitCode -ne 0) { throw "git diff failed" }

        foreach ($line in ($diffOut -split "`r?`n")) {
            if ([string]::IsNullOrWhiteSpace($line)) { continue }
            $parts = $line -split "`t", 2
            if ($parts.Count -lt 2) { continue }
            $status = $parts[0].Trim()
            $fileRel = $parts[1].Trim().Trim('"')
            if (-not (Test-Deployable $fileRel)) { continue }
            if ($status.StartsWith("D")) {
                $deleteList.Add($fileRel)
            } else {
                if (Test-Path -LiteralPath (Join-Path $repoRoot $fileRel)) {
                    $uploadList.Add($fileRel)
                }
            }
        }
    } else {
        $modeLabel = if ($Full) { "Full (-Full)" } else { "Full (initial deploy)" }
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = "git"
        $psi.Arguments = "ls-files"
        $psi.WorkingDirectory = $repoRoot
        $psi.RedirectStandardOutput = $true
        $psi.UseShellExecute = $false
        $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
        $proc = [System.Diagnostics.Process]::Start($psi)
        $lsOut = $proc.StandardOutput.ReadToEnd()
        $proc.WaitForExit()
        if ($proc.ExitCode -ne 0) { throw "git ls-files failed" }

        foreach ($line in ($lsOut -split "`r?`n")) {
            $fileRel = $line.Trim().Trim('"')
            if ([string]::IsNullOrWhiteSpace($fileRel)) { continue }
            if (Test-Deployable $fileRel) {
                if (Test-Path -LiteralPath (Join-Path $repoRoot $fileRel)) {
                    $uploadList.Add($fileRel)
                }
            }
        }
    }

    if ($uploadList.Count -eq 0 -and $deleteList.Count -eq 0) {
        Write-Host "[SaganWeb deploy] Mode: $modeLabel - 0 deployable files changed."
        if (-not $DryRun) {
            [System.IO.File]::WriteAllText($stateFile, "$headSha`n", (New-Object System.Text.UTF8Encoding($false)))
        }
        exit 0
    }

    # 4. Build SFTP batch commands (forward slashes required for OpenSSH sftp)
    $batchLines = New-Object System.Collections.Generic.List[string]
    $mkDirs = Get-MkdirList $remoteDir $uploadList.ToArray()
    foreach ($d in $mkDirs) {
        $batchLines.Add("-mkdir `"$d`"")
    }
    foreach ($f in $uploadList) {
        $localFull = (Join-Path $repoRoot $f).Replace('\', '/')
        $remoteFull = Join-RemotePath $remoteDir $f
        $batchLines.Add("put `"$localFull`" `"$remoteFull`"")
    }
    foreach ($f in $deleteList) {
        $remoteFull = Join-RemotePath $remoteDir $f
        $batchLines.Add("-rm `"$remoteFull`"")
    }

    Write-Host "=== SaganWeb Strato Deploy ==="
    Write-Host "  Mode:       $modeLabel"
    Write-Host "  Target:     ${sftpUser}@${sftpHost}:${sftpPort} -> $remoteDir"
    Write-Host "  Directories: $($mkDirs.Count)"
    Write-Host "  Upload:     $($uploadList.Count) file(s)"
    Write-Host "  Delete:     $($deleteList.Count) file(s)"

    if ($DryRun) {
        Write-Host "`n[DryRun] Sample SFTP batch commands (first 15 / last 5):"
        $batchLines | Select-Object -First 15 | ForEach-Object { Write-Host "  $_" }
        if ($batchLines.Count -gt 20) {
            Write-Host "  ... ($($batchLines.Count - 20) more lines) ..."
            $batchLines | Select-Object -Last 5 | ForEach-Object { Write-Host "  $_" }
        } elseif ($batchLines.Count -gt 15) {
            $batchLines | Select-Object -Skip 15 | ForEach-Object { Write-Host "  $_" }
        }
        $hasHtaccess = ($uploadList -contains ".htaccess")
        Write-Host "`n[DryRun] .htaccess included: $hasHtaccess"
        exit 0
    }

    $hasKey = Test-Path -LiteralPath $sshKey
    if ($NonInteractive -and (-not $hasKey)) {
        Write-Host "[SaganWeb deploy] SSH key not found at '$sshKey'; run '.\deploy.ps1 -SetupKey' once to enable passwordless post-commit auto-deploy."
        exit 0
    }

    $batchFile = Join-Path ([System.IO.Path]::GetTempPath()) ("sagan_deploy_" + [guid]::NewGuid().ToString("N") + ".sftp")
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($batchFile, (($batchLines -join "`n") + "`n"), $utf8NoBom)

    try {
        $sftpArgs = @("-P", $sftpPort, "-o", "StrictHostKeyChecking=accept-new")
        if ($hasKey) {
            $sftpArgs += @("-i", $sshKey)
        }
        if ($NonInteractive) {
            $sftpArgs += @("-o", "BatchMode=yes")
        } else {
            $sftpArgs += @("-o", "BatchMode=no")
        }
        $sftpArgs += @("-b", $batchFile, "${sftpUser}@${sftpHost}")

        Write-Host "Running SFTP sync..."
        & $sftpExe @sftpArgs
        if ($LASTEXITCODE -ne 0) {
            throw "sftp.exe exited with code $LASTEXITCODE"
        }

        [System.IO.File]::WriteAllText($stateFile, "$headSha`n", $utf8NoBom)
        Write-Host "Deploy complete! Recorded commit $($headSha.Substring(0,7)) in .deploy-state."
    } finally {
        Remove-Item -LiteralPath $batchFile -Force -ErrorAction SilentlyContinue
    }
} finally {
    Pop-Location
}
