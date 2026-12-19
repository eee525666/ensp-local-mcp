param(
    [string]$ConfigPath = '',
    [string]$NodePath = '',
    [switch]$NoElevationRequest
)

$ErrorActionPreference = 'Stop'
$serviceRoot = Split-Path -Parent $PSScriptRoot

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
$configText = [IO.File]::ReadAllText(
    $resolvedConfig,
    [Text.UTF8Encoding]::new($false)
)
$config = $configText | ConvertFrom-Json
$pipeName = [string]$config.helper.pipeName
if (-not $pipeName) { throw 'helper.pipeName is missing from the configuration.' }

$tokenRelativePath = [string]$config.helper.tokenPath
if (-not $tokenRelativePath) { throw 'helper.tokenPath is missing from the configuration.' }
$tokenPath = Resolve-ServicePath $tokenRelativePath
$tokenDirectory = Split-Path -Parent $tokenPath
New-Item -ItemType Directory -Path $tokenDirectory -Force | Out-Null

if (-not (Test-Path -LiteralPath $tokenPath -PathType Leaf)) {
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $bytes = New-Object byte[] 32
        $random.GetBytes($bytes)
        $token = [string]::Join(
            '',
            @($bytes | ForEach-Object { '{0:x2}' -f $_ })
        )
        Set-Content -LiteralPath $tokenPath -Value $token -NoNewline -Encoding ascii
    } finally {
        $random.Dispose()
    }
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $acl = Get-Acl -LiteralPath $tokenPath
    $acl.SetAccessRuleProtection($true, $false)
    $acl.Access | ForEach-Object { $acl.RemoveAccessRule($_) | Out-Null }
    $acl.AddAccessRule(
        [Security.AccessControl.FileSystemAccessRule]::new(
            $identity.User,
            [Security.AccessControl.FileSystemRights]::FullControl,
            [Security.AccessControl.AccessControlType]::Allow
        )
    ) | Out-Null
    $acl.AddAccessRule(
        [Security.AccessControl.FileSystemAccessRule]::new(
            [Security.Principal.SecurityIdentifier]::new('S-1-5-18'),
            [Security.AccessControl.FileSystemRights]::FullControl,
            [Security.AccessControl.AccessControlType]::Allow
        )
    ) | Out-Null
    Set-Acl -LiteralPath $tokenPath -AclObject $acl
}

$pipePath = "\\.\pipe\$pipeName"
if (Test-Path -LiteralPath $pipePath) {
    [pscustomobject]@{
        state = 'already_running'
        pipeName = $pipeName
        tokenPath = $tokenPath
    } | ConvertTo-Json -Compress
    exit 0
}

$helperScript = Join-Path $serviceRoot 'dist\src\helper-server.js'
if (-not (Test-Path -LiteralPath $helperScript -PathType Leaf)) {
    throw "Helper build is missing: $helperScript. Run npm run build first."
}
$nodeExecutable = if ([string]::IsNullOrWhiteSpace($NodePath)) {
    (Get-Command node.exe -ErrorAction Stop).Source
} else {
    Resolve-ServicePath $NodePath
}
if (-not (Test-Path -LiteralPath $nodeExecutable -PathType Leaf)) {
    throw "Node executable is missing: $nodeExecutable"
}
$arguments = @(
    $helperScript
    '--config'
    $resolvedConfig
)
$startParameters = @{
    FilePath = $nodeExecutable
    ArgumentList = $arguments
    WorkingDirectory = $serviceRoot
    WindowStyle = 'Hidden'
    PassThru = $true
}
if (-not $NoElevationRequest) {
    $startParameters.Verb = 'RunAs'
}
$process = Start-Process @startParameters

$deadline = [DateTime]::UtcNow.AddSeconds(15)
while ([DateTime]::UtcNow -lt $deadline) {
    if (Test-Path -LiteralPath $pipePath) {
        break
    }
    Start-Sleep -Milliseconds 250
}
if (-not (Test-Path -LiteralPath $pipePath)) {
    throw 'The elevated helper did not create its named pipe in time.'
}

[pscustomobject]@{
    state = 'started'
    pid = $process.Id
    pipeName = $pipeName
    tokenPath = $tokenPath
    configPath = $resolvedConfig
} | ConvertTo-Json -Compress
