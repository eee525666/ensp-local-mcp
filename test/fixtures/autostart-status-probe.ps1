param(
    [Parameter(Mandatory = $true)]
    [string]$ManageScriptPath,
    [ValidateSet('installed', 'missing')]
    [string]$MockState = 'installed'
)

$ErrorActionPreference = 'Stop'
$taskName = 'eNSP Local MCP Helper'
$taskPath = '\'
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(
    $ManageScriptPath,
    [ref]$tokens,
    [ref]$errors
)
if ($errors.Count -gt 0) {
    throw 'The autostart script could not be parsed.'
}

$wantedFunctions = @(
    'Read-HelperSettings'
    'Test-LoopbackTcpPort'
    'Get-AutostartStatus'
)
$definitions = $ast.FindAll(
    {
        param($node)
        return (
            $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
            $wantedFunctions -contains $node.Name
        )
    },
    $true
)
foreach ($definition in $definitions) {
    . ([ScriptBlock]::Create($definition.Extent.Text))
}

function Read-HelperSettings {
    return [pscustomobject]@{
        readable = $true
        pipeName = 'test-helper-pipe'
        tcpPort = 65521
    }
}

function Test-LoopbackTcpPort {
    param([int]$Port)
    return $MockState -eq 'installed' -and $Port -eq 65521
}

function Test-Path {
    param([string]$LiteralPath)
    return $MockState -eq 'installed' -and
        $LiteralPath -eq '\\.\pipe\test-helper-pipe'
}

function Get-ScheduledTask {
    param(
        [string]$TaskName,
        [string]$TaskPath
    )
    if ($MockState -eq 'missing') {
        throw 'The task does not exist.'
    }
    return [pscustomobject]@{
        State = 'Ready'
        Principal = [pscustomobject]@{
            RunLevel = 'Highest'
            UserId = 'TEST\User'
        }
    }
}

function Get-ScheduledTaskInfo {
    param(
        [string]$TaskName,
        [string]$TaskPath
    )
    return [pscustomobject]@{
        LastRunTime = [DateTime]::new(
            2026,
            1,
            2,
            3,
            4,
            5,
            [DateTimeKind]::Utc
        )
        LastTaskResult = 0
    }
}

$status = Get-AutostartStatus
Write-Output ($status | ConvertTo-Json -Compress -Depth 5)
