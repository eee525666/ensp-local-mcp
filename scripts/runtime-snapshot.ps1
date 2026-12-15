$ErrorActionPreference = 'Stop'

$systemRoot = if ([string]::IsNullOrWhiteSpace($env:SystemRoot)) {
    'C:\Windows'
} else {
    [IO.Path]::GetFullPath($env:SystemRoot.Trim())
}
$env:SystemRoot = $systemRoot

function Invoke-CapturedSystemCommand {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][string]$Arguments
    )

    $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
    $startInfo.FileName = $FilePath
    $startInfo.Arguments = $Arguments
    $startInfo.UseShellExecute = $false
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $startInfo.CreateNoWindow = $true
    try {
        $startInfo.StandardOutputEncoding = [System.Text.Encoding]::GetEncoding(
            [System.Globalization.CultureInfo]::CurrentCulture.TextInfo.OEMCodePage
        )
        $startInfo.StandardErrorEncoding = [System.Text.Encoding]::GetEncoding(
            [System.Globalization.CultureInfo]::CurrentCulture.TextInfo.OEMCodePage
        )
    } catch {}

    $process = [System.Diagnostics.Process]::Start($startInfo)
    try {
        $stdout = $process.StandardOutput.ReadToEnd()
        $stderr = $process.StandardError.ReadToEnd()
        $process.WaitForExit()
        [pscustomobject]@{
            exitCode = $process.ExitCode
            stdout = $stdout
            stderr = $stderr
        }
    } finally {
        $process.Dispose()
    }
}

function Convert-ProcessRecord {
    param([System.Diagnostics.Process]$Process)

    $startTime = $null
    try {
        $startTime = $Process.StartTime.ToUniversalTime().ToString('o')
    } catch {}

    $responding = $null
    try {
        $responding = [bool]$Process.Responding
    } catch {}

    [pscustomobject]@{
        id = $Process.Id
        processName = $Process.ProcessName
        sessionId = $Process.SessionId
        startTime = $startTime
        mainWindowTitle = if ($null -eq $Process.MainWindowTitle) { '' } else { $Process.MainWindowTitle }
        responding = $responding
    }
}

$diagnostics = [System.Collections.Generic.List[string]]::new()
$enspProcesses = @(
    Get-Process -Name 'eNSP_Client' -ErrorAction SilentlyContinue |
        Sort-Object Id |
        ForEach-Object { Convert-ProcessRecord -Process $_ }
)
$deviceProcesses = @(
    Get-Process -ErrorAction SilentlyContinue |
        Where-Object { $_.ProcessName -match '^(eNSP_(Router|Switch|AC|AP)|VBoxHeadless)$' } |
        Sort-Object Id |
        ForEach-Object { Convert-ProcessRecord -Process $_ }
)
$explorerSessionIds = @(
    Get-Process -Name 'explorer' -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty SessionId -Unique |
        Sort-Object
)

$listeners = @()
try {
    $netstatPath = Join-Path $systemRoot 'System32\netstat.exe'
    $netstatResult = Invoke-CapturedSystemCommand -FilePath $netstatPath -Arguments '-ano -p TCP'
    if ($netstatResult.exitCode -ne 0) {
        throw "netstat exited with code $($netstatResult.exitCode): $($netstatResult.stderr.Trim())"
    }
    $netstatLines = $netstatResult.stdout -split '\r?\n'
    $listeners = @(
        foreach ($line in $netstatLines) {
            $parts = ($line -split '\s+') | Where-Object { $_ -ne '' }
            if ($parts.Count -lt 5 -or $parts[0] -ne 'TCP' -or $parts[3] -ne 'LISTENING') {
                continue
            }
            if ($parts[1] -notmatch '^(.*):(\d+)$') {
                continue
            }
            $localAddress = [string]$Matches[1].Trim('[', ']')
            $localPort = [int]$Matches[2]
            if ($localPort -lt 2000 -or $localPort -gt 2020) {
                continue
            }
            if ($parts[4] -notmatch '^\d+$') {
                continue
            }
            [pscustomobject]@{
                localAddress = $localAddress
                localPort = $localPort
                owningProcess = [int]$parts[4]
            }
        }
    ) | Sort-Object localPort
} catch {
    $diagnostics.Add("Listening-port observation failed: $($_.Exception.Message)")
}

$currentSessionId = (Get-Process -Id $PID).SessionId
$whoamiPath = Join-Path $systemRoot 'System32\whoami.exe'
$whoamiResult = Invoke-CapturedSystemCommand -FilePath $whoamiPath -Arguments '/groups'
if ($whoamiResult.exitCode -ne 0) {
    $diagnostics.Add("Observer-integrity observation failed with exit code $($whoamiResult.exitCode): $($whoamiResult.stderr.Trim())")
}
$integrityText = $whoamiResult.stdout
$observerIntegrityLevel = if ($integrityText -match 'S-1-16-4096|Low Mandatory Level') {
    'low'
} elseif ($integrityText -match 'S-1-16-8192|Medium Mandatory Level') {
    'medium'
} elseif ($integrityText -match 'S-1-16-12288|High Mandatory Level') {
    'high'
} elseif ($integrityText -match 'S-1-16-16384|System Mandatory Level') {
    'system'
} else {
    'unknown'
}
if ($explorerSessionIds.Count -eq 0) {
    $diagnostics.Add('No Explorer process was observed; interactive desktop availability is not established.')
}
if ($enspProcesses.Count -gt 0 -and -not ($explorerSessionIds -contains $currentSessionId)) {
    $diagnostics.Add('eNSP and the observer are not confirmed to share an interactive Explorer desktop.')
}
$diagnostics.Add('No reliable signal currently links the eNSP window to a registered topology.')
$diagnostics.Add('Device process or listening-port observations do not independently prove device readiness.')

[pscustomobject]@{
    schemaVersion = 1
    observedAt = [DateTime]::UtcNow.ToString('o')
    platform = 'windows'
    observerSessionId = [int]$currentSessionId
    observerIntegrityLevel = $observerIntegrityLevel
    explorerSessionIds = @($explorerSessionIds)
    enspProcesses = @($enspProcesses)
    deviceProcesses = @($deviceProcesses)
    listeners = @($listeners)
    diagnostics = @($diagnostics)
} | ConvertTo-Json -Depth 6 -Compress
