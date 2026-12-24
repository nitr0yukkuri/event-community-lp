$ErrorActionPreference = 'Stop'

$repositoryRoot = Split-Path -Parent $PSScriptRoot
$wranglerConfig = Join-Path $repositoryRoot 'workers\gateway\wrangler.jsonc'
$stateDirectory = Join-Path $env:LOCALAPPDATA 'DiscordEventPublisher'
$storedTokenPath = Join-Path $stateDirectory 'discord-bot-token.dpapi'
$startUrl = 'https://event-community-gateway.nitr0yukkuri.workers.dev/start'
$statusUrl = 'https://event-community-gateway.nitr0yukkuri.workers.dev/status'
if (-not (Test-Path -LiteralPath $wranglerConfig -PathType Leaf)) {
    throw "Gateway configuration not found: $wranglerConfig"
}

$localPresenceScript = Join-Path $PSScriptRoot 'discord-presence.mjs'
$localPresenceProcessIds = @()
$processScanSucceeded = $true
try {
    $localPresenceProcessIds = @(
        Get-CimInstance -ClassName Win32_Process -ErrorAction Stop |
            Where-Object {
                $_.Name -ieq 'node.exe' -and $_.CommandLine -and
                $_.CommandLine.IndexOf($localPresenceScript, [StringComparison]::OrdinalIgnoreCase) -ge 0
            } |
            ForEach-Object { [int]$_.ProcessId }
    )
} catch {
    $processScanSucceeded = $false
}

$secureToken = $null
if (Test-Path -LiteralPath $storedTokenPath -PathType Leaf) {
    try {
        $encryptedToken = (Get-Content -LiteralPath $storedTokenPath -Raw).Trim()
        $secureToken = ConvertTo-SecureString -String $encryptedToken -ErrorAction Stop
        if ($secureToken.Length -gt 0) {
            Write-Host 'Using the bot token already encrypted for this Windows user.'
        } else {
            $secureToken.Dispose()
            $secureToken = $null
        }
    } catch {
        $secureToken = $null
        Write-Warning 'The saved Windows token could not be decrypted. A hidden prompt will be used.'
    } finally {
        $encryptedToken = $null
    }
}
if (-not $secureToken) {
    $secureToken = Read-Host 'Discord Bot Token (input is hidden)' -AsSecureString
}
if ($secureToken.Length -eq 0) {
    $secureToken.Dispose()
    throw 'Bot Token is empty.'
}

$tokenPointer = [IntPtr]::Zero
$plainToken = $null
$controlToken = $null
$randomBytes = New-Object byte[] 32
$randomGenerator = [Security.Cryptography.RandomNumberGenerator]::Create()
$headers = $null
try {
    $randomGenerator.GetBytes($randomBytes)
    $controlToken = [BitConverter]::ToString($randomBytes).Replace('-', '').ToLowerInvariant()
    $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    $plainToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)

    Push-Location $repositoryRoot
    try {
        $plainToken | & npx --no-install wrangler secret put DISCORD_BOT_TOKEN --config $wranglerConfig
        if ($LASTEXITCODE -ne 0) {
            throw 'Wrangler could not store the Discord token secret.'
        }

        $controlToken | & npx --no-install wrangler secret put GATEWAY_CONTROL_TOKEN --config $wranglerConfig
        if ($LASTEXITCODE -ne 0) {
            throw 'Wrangler could not store the temporary Gateway control secret.'
        }
    } finally {
        Pop-Location
    }

    $headers = @{ Authorization = "Bearer $controlToken" }
    $startAccepted = $false
    for ($attempt = 0; $attempt -lt 10; $attempt += 1) {
        try {
            $null = Invoke-RestMethod -Method Post -Uri $startUrl -Headers $headers -TimeoutSec 10
            $startAccepted = $true
            break
        } catch {
            $responseStatus = 0
            if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
                $responseStatus = [int]$_.Exception.Response.StatusCode
            }
            if ($responseStatus -ne 503 -or $attempt -eq 9) {
                throw
            }
            Start-Sleep -Seconds 1
        }
    }
    if (-not $startAccepted) {
        throw 'Gateway start request was not accepted.'
    }

    $online = $false
    for ($attempt = 0; $attempt -lt 30; $attempt += 1) {
        $response = Invoke-RestMethod -Method Get -Uri $statusUrl -Headers $headers -TimeoutSec 10
        if ($response.state -eq 'online') {
            $online = $true
            break
        }
        if ($response.state -eq 'fatal' -or $response.state -eq 'missing_secret') {
            throw "Gateway startup stopped in state: $($response.state). Inspect logs with wrangler tail."
        }
        Start-Sleep -Seconds 2
    }

    if (-not $online) {
        throw 'Gateway did not reach READY within one minute. Inspect logs with wrangler tail.'
    }

    $stoppedCount = 0
    $failedProcessIds = @()
    foreach ($processId in $localPresenceProcessIds) {
        $localProcess = Get-Process -Id $processId -ErrorAction SilentlyContinue
        if ($localProcess) {
            try {
                Stop-Process -Id $processId -Force -ErrorAction Stop
                $stoppedCount += 1
            } catch {
                $failedProcessIds += $processId
            }
        }
    }

    $taskRemoved = $true
    try {
        $localTask = Get-ScheduledTask -TaskName 'Event Publisher Discord Presence' -ErrorAction SilentlyContinue
        if ($localTask -and ($localTask.Actions.Arguments -like '*start-discord-presence.ps1*')) {
            Stop-ScheduledTask -TaskName $localTask.TaskName -TaskPath $localTask.TaskPath -ErrorAction SilentlyContinue
            Unregister-ScheduledTask -TaskName $localTask.TaskName -TaskPath $localTask.TaskPath -Confirm:$false -ErrorAction Stop
        }
    } catch {
        $taskRemoved = $false
    }

    Write-Host 'Discord Gateway is online on Cloudflare.'
    if (-not $processScanSucceeded) {
        Write-Warning 'Cloudflare is online, but Windows did not allow process discovery. Close the old local bot window to avoid keeping two Gateway sessions.'
    } elseif ($failedProcessIds.Count -gt 0) {
        Write-Warning "Cloudflare is online, but these local Gateway process IDs could not be stopped: $($failedProcessIds -join ', '). Close their bot windows."
    } else {
        Write-Host "Stopped $stoppedCount local Gateway process(es)."
    }
    if ($taskRemoved) {
        Write-Host 'The local auto-start task is removed or was not present.'
    } else {
        Write-Warning 'Cloudflare is online, but the local auto-start task could not be removed.'
    }
    Write-Host 'A separate random control secret protects the Cloudflare start and status endpoints.'
} finally {
    $plainToken = $null
    $controlToken = $null
    $headers = $null
    [Array]::Clear($randomBytes, 0, $randomBytes.Length)
    $randomGenerator.Dispose()
    if ($tokenPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
    }
    if ($secureToken) {
        $secureToken.Dispose()
    }
}

