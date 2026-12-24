param(
    [switch]$UseStoredToken
)

$ErrorActionPreference = 'Stop'

$scriptPath = Join-Path $PSScriptRoot 'discord-presence.mjs'
if (-not (Test-Path -LiteralPath $scriptPath -PathType Leaf)) {
    throw "Presence runner not found: $scriptPath"
}

$stateDirectory = Join-Path $env:LOCALAPPDATA 'DiscordEventPublisher'
$tokenPath = Join-Path $stateDirectory 'discord-bot-token.dpapi'
$logPath = Join-Path $stateDirectory 'presence.log'
New-Item -ItemType Directory -Path $stateDirectory -Force | Out-Null

$node = Get-Command node -ErrorAction Stop
if ($UseStoredToken) {
    if (-not (Test-Path -LiteralPath $tokenPath -PathType Leaf)) {
        throw "Encrypted token not found: $tokenPath"
    }
    $encryptedToken = (Get-Content -LiteralPath $tokenPath -Raw).Trim()
    $secureToken = ConvertTo-SecureString -String $encryptedToken
} else {
    $secureToken = Read-Host 'Discord Bot Token (input is hidden)' -AsSecureString
}
if ($secureToken.Length -eq 0) {
    throw 'Bot Token is empty.'
}

$tokenPointer = [IntPtr]::Zero
$plainToken = $null
try {
    $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    $plainToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
    $env:DISCORD_BOT_TOKEN = $plainToken
    if (-not $UseStoredToken) {
        Write-Host 'Connecting to Discord. Keep this window open until the bot is online.'
    }
    & $node.Source $scriptPath 2>&1 | ForEach-Object {
        $line = $_.ToString()
        $timestamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
        Add-Content -LiteralPath $logPath -Value "[$timestamp] $line" -Encoding ASCII
        if (-not $UseStoredToken) {
            Write-Host $line
        }
    }
}
finally {
    Remove-Item Env:\DISCORD_BOT_TOKEN -ErrorAction SilentlyContinue
    $plainToken = $null
    if ($tokenPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
    }
    $secureToken.Dispose()
}
