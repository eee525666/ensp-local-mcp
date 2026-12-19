param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('install', 'uninstall', 'status')]
    [string]$Action,
    [string]$ConfigPath = '',
    [string]$NodePath = ''
)

$ErrorActionPreference = 'Stop'
$serviceRoot = Split-Path -Parent $PSScriptRoot
$taskName = 'eNSP Local MCP Helper'
$taskPath = '\'

function Resolve-ServicePath([string]$PathValue) {
    if ([IO.Path]::IsPathRooted($PathValue)) {
        return [IO.Path]::GetFullPath($PathValue)
    }
    return [IO.Path]::GetFullPath(
        [IO.Path]::Combine($serviceRoot, $PathValue)
    )
}

if ([string]::IsNullOrWhiteSpace($ConfigPath)) {
    $ConfigPath = Join-Path $serviceRoot 'config\labs.json'
}
$resolvedConfig = Resolve-ServicePath $ConfigPath

function Test-Administrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    return $principal.IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator
    )
}

function Quote-CommandArgument([string]$Value) {
    if ($Value.Contains('"')) {
        throw 'Paths containing double quotes are not supported.'
    }
    return '"' + $Value + '"'
}

function Invoke-ElevatedSelf {
    if (Test-Administrator) {
        return
    }
    $arguments = @(
        '-NoProfile'
        '-NonInteractive'
        '-ExecutionPolicy Bypass'
        '-File'
        (Quote-CommandArgument $PSCommandPath)
        '-Action'
        $Action
        '-ConfigPath'
        (Quote-CommandArgument $resolvedConfig)
    )
    if (-not [string]::IsNullOrWhiteSpace($NodePath)) {
        $arguments += @(
            '-NodePath'
            (Quote-CommandArgument (Resolve-ServicePath $NodePath))
        )
    }
    $process = Start-Process `
        -FilePath 'powershell.exe' `
        -ArgumentList ($arguments -join ' ') `
        -Verb RunAs `
        -WindowStyle Hidden `
        -Wait `
        -PassThru
    if ($process.ExitCode -ne 0) {
        throw "The elevated autostart operation failed with exit code $($process.ExitCode)."
    }
    Write-AutostartStatus
    exit 0
}

function Read-HelperSettings {
    if (-not (Test-Path -LiteralPath $resolvedConfig -PathType Leaf)) {
        return [pscustomobject]@{
            readable = $false
            pipeName = $null
            tcpPort = $null
        }
    }
    try {
        $text = [IO.File]::ReadAllText(
            $resolvedConfig,
            [Text.UTF8Encoding]::new($false)
        )
        $config = $text | ConvertFrom-Json
        $pipeName = [string]$config.helper.pipeName
        $tcpPort = [int]$config.helper.tcpPort
        if ([string]::IsNullOrWhiteSpace($pipeName) -or
            $tcpPort -lt 1 -or
            $tcpPort -gt 65535) {
            return [pscustomobject]@{
                readable = $false
                pipeName = $null
                tcpPort = $null
            }
        }
        return [pscustomobject]@{
            readable = $true
            pipeName = $pipeName
            tcpPort = $tcpPort
        }
    } catch {
        return [pscustomobject]@{
            readable = $false
            pipeName = $null
            tcpPort = $null
        }
    }
}

function Test-LoopbackTcpPort([int]$Port) {
    $client = New-Object Net.Sockets.TcpClient
    try {
        $pending = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
        if (-not $pending.AsyncWaitHandle.WaitOne(500)) {
            return $false
        }
        $client.EndConnect($pending)
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Get-AutostartStatus {
    $task = $null
    try {
        $task = Get-ScheduledTask `
            -TaskName $taskName `
            -TaskPath $taskPath `
            -ErrorAction Stop
    } catch {
        $task = $null
    }

    $taskInfo = $null
    if ($null -ne $task) {
        try {
            $taskInfo = Get-ScheduledTaskInfo `
                -TaskName $taskName `
                -TaskPath $taskPath `
                -ErrorAction Stop
        } catch {
            $taskInfo = $null
        }
    }

    $helper = Read-HelperSettings
    $helperReachable = $false
    $pipeExists = $false
    if ($helper.readable) {
        $helperReachable = Test-LoopbackTcpPort -Port $helper.tcpPort
        try {
            $pipeExists = Test-Path -LiteralPath (
                '\\.\pipe\' + $helper.pipeName
            )
        } catch {
            $pipeExists = $false
        }
    }

    return [ordered]@{
        action = 'autostart_status'
        taskName = $taskName
        installed = $null -ne $task
        state = if ($null -eq $task) { 'not_installed' } else { [string]$task.State }
        runLevel = if ($null -eq $task) { $null } else { [string]$task.Principal.RunLevel }
        userId = if ($null -eq $task) { $null } else { [string]$task.Principal.UserId }
        lastRunTime = if ($null -eq $taskInfo -or $null -eq $taskInfo.LastRunTime) {
            $null
        } else {
            $taskInfo.LastRunTime.ToString('o')
        }
        lastTaskResult = if ($null -eq $taskInfo) {
            $null
        } else {
            [int]$taskInfo.LastTaskResult
        }
        configurationReadable = [bool]$helper.readable
        helperReachable = [bool]$helperReachable
        pipeExists = [bool]$pipeExists
        helperProtocolVersion = 1
    }
}

function Write-AutostartStatus {
    $status = Get-AutostartStatus
    $status | ConvertTo-Json -Compress -Depth 5
}

function Resolve-NodeExecutable {
    if ([string]::IsNullOrWhiteSpace($NodePath)) {
        return (Get-Command node.exe -ErrorAction Stop).Source
    }
    $candidate = Resolve-ServicePath $NodePath
    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
        throw "Node executable is missing: $candidate"
    }
    return $candidate
}

function Install-Autostart {
    if (-not (Test-Administrator)) {
        throw 'Administrator rights are required to register the scheduled task.'
    }
    $helperScript = Join-Path $serviceRoot 'scripts\start-elevated-helper.ps1'
    $helperBuild = Join-Path $serviceRoot 'dist\src\helper-server.js'
    if (-not (Test-Path -LiteralPath $helperScript -PathType Leaf)) {
        throw 'The helper launcher script is missing.'
    }
    if (-not (Test-Path -LiteralPath $helperBuild -PathType Leaf)) {
        throw 'The helper build is missing. Run npm run build first.'
    }
    if (-not (Test-Path -LiteralPath $resolvedConfig -PathType Leaf)) {
        throw 'The helper configuration file is missing.'
    }
    $nodeExecutable = Resolve-NodeExecutable
    $taskArguments = @(
        '-NoProfile'
        '-NonInteractive'
        '-WindowStyle Hidden'
        '-ExecutionPolicy Bypass'
        '-File'
        (Quote-CommandArgument $helperScript)
        '-NoElevationRequest'
        '-ConfigPath'
        (Quote-CommandArgument $resolvedConfig)
        '-NodePath'
        (Quote-CommandArgument $nodeExecutable)
    ) -join ' '
    $currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $taskAction = New-ScheduledTaskAction `
        -Execute 'powershell.exe' `
        -Argument $taskArguments `
        -WorkingDirectory $serviceRoot
    $trigger = New-ScheduledTaskTrigger -AtLogOn
    $principal = New-ScheduledTaskPrincipal `
        -UserId $currentUser `
        -LogonType Interactive `
        -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries `
        -StartWhenAvailable `
        -ExecutionTimeLimit ([TimeSpan]::Zero) `
        -MultipleInstances IgnoreNew
    Register-ScheduledTask `
        -TaskName $taskName `
        -TaskPath $taskPath `
        -Action $taskAction `
        -Trigger $trigger `
        -Principal $principal `
        -Settings $settings `
        -Description 'Starts the elevated eNSP Local MCP helper at user logon.' `
        -Force | Out-Null
}

function Uninstall-Autostart {
    if (-not (Test-Administrator)) {
        throw 'Administrator rights are required to remove the scheduled task.'
    }
    $task = $null
    try {
        $task = Get-ScheduledTask `
            -TaskName $taskName `
            -TaskPath $taskPath `
            -ErrorAction Stop
    } catch {
        $task = $null
    }
    if ($null -ne $task) {
        Unregister-ScheduledTask `
            -TaskName $taskName `
            -TaskPath $taskPath `
            -Confirm:$false
    }
}

if ($Action -eq 'status') {
    Write-AutostartStatus
    exit 0
}

if (-not (Test-Administrator)) {
    Invoke-ElevatedSelf
}

if ($Action -eq 'install') {
    Install-Autostart
} elseif ($Action -eq 'uninstall') {
    Uninstall-Autostart
}

Write-AutostartStatus
