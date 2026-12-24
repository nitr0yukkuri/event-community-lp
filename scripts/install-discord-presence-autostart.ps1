$ErrorActionPreference = 'Stop'

$presenceScript = Join-Path $PSScriptRoot 'start-discord-presence.ps1'
if (-not (Test-Path -LiteralPath $presenceScript -PathType Leaf)) {
    throw "Presence runner not found: $presenceScript"
}

$stateDirectory = Join-Path $env:LOCALAPPDATA 'DiscordEventPublisher'
$tokenPath = Join-Path $stateDirectory 'discord-bot-token.dpapi'
$taskName = 'Event Publisher Discord Presence'
$secureToken = Read-Host 'Discord Bot Token (input is hidden; saved encrypted for this Windows user)' -AsSecureString
if ($secureToken.Length -eq 0) {
    throw 'Bot Token is empty.'
}

try {
    New-Item -ItemType Directory -Path $stateDirectory -Force | Out-Null
    $encryptedToken = ConvertFrom-SecureString -SecureString $secureToken
    Set-Content -LiteralPath $tokenPath -Value $encryptedToken -Encoding ASCII -NoNewline
} finally {
    $secureToken.Dispose()
    $encryptedToken = $null
}

$powerShellExe = Join-Path $PSHOME 'powershell.exe'
if (-not (Test-Path -LiteralPath $powerShellExe -PathType Leaf)) {
    $powerShellExe = Join-Path $PSHOME 'pwsh.exe'
}
if (-not (Test-Path -LiteralPath $powerShellExe -PathType Leaf)) {
    throw 'PowerShell executable not found.'
}

$userId = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -File "{0}" -UseStoredToken' -f $presenceScript
$action = New-ScheduledTaskAction -Execute $powerShellExe -Argument $arguments
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $userId
$principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero)
$task = New-ScheduledTask -Action $action -Trigger $trigger -Principal $principal -Settings $settings
Register-ScheduledTask -TaskName $taskName -InputObject $task -Force | Out-Null

Write-Host 'Automatic startup is configured for your next Windows sign-in.'
Write-Host "The encrypted token is stored under: $stateDirectory"
Write-Host 'Keep the current bot window open until you sign out or restart Windows.'
