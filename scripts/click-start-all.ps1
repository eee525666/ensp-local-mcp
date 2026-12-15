param(
    [Parameter(Mandatory = $true)]
    [int]$ExpectedWindowWidth,
    [Parameter(Mandatory = $true)]
    [int]$ExpectedWindowHeight,
    [Parameter(Mandatory = $true)]
    [int]$OffsetX,
    [Parameter(Mandatory = $true)]
    [int]$OffsetY,
    [Parameter(Mandatory = $true)]
    [string]$OutputPath
)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class EnspStartButtonNative
{
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int command);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr processId);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint currentThread, uint targetThread, bool attach);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);
}
'@

$process = Get-Process -Name 'eNSP_Client' -ErrorAction Stop | Select-Object -First 1
$window = [IntPtr]$process.MainWindowHandle
if ($window -eq [IntPtr]::Zero) { throw 'The eNSP main window was not found.' }

[void][EnspStartButtonNative]::ShowWindow($window, 9)
Start-Sleep -Milliseconds 500
if ([EnspStartButtonNative]::IsIconic($window)) {
    throw 'The eNSP window could not be restored from minimized state; refusing to send a blind click.'
}
$restoredRect = New-Object EnspStartButtonNative+RECT
if (-not [EnspStartButtonNative]::GetWindowRect($window, [ref]$restoredRect)) {
    throw 'Could not read the restored eNSP window rectangle.'
}
if (
    $restoredRect.Left -le -30000 -or
    $restoredRect.Top -le -30000 -or
    $restoredRect.Right - $restoredRect.Left -le 0 -or
    $restoredRect.Bottom - $restoredRect.Top -le 0
) {
    throw 'The eNSP window remained off-screen after restore; refusing to send a blind click.'
}
$foregroundBefore = [EnspStartButtonNative]::GetForegroundWindow()
$currentThread = [EnspStartButtonNative]::GetCurrentThreadId()
$foregroundThread = [EnspStartButtonNative]::GetWindowThreadProcessId($foregroundBefore, [IntPtr]::Zero)
$targetThread = [EnspStartButtonNative]::GetWindowThreadProcessId($window, [IntPtr]::Zero)
$attachedForeground = $false
$attachedTarget = $false
try {
    if ($foregroundThread -ne 0) {
        $attachedForeground = [EnspStartButtonNative]::AttachThreadInput($currentThread, $foregroundThread, $true)
    }
    if ($targetThread -ne 0) {
        $attachedTarget = [EnspStartButtonNative]::AttachThreadInput($currentThread, $targetThread, $true)
    }
    [void][EnspStartButtonNative]::SetForegroundWindow($window)
    [void][EnspStartButtonNative]::BringWindowToTop($window)
} finally {
    if ($attachedTarget) {
        [void][EnspStartButtonNative]::AttachThreadInput($currentThread, $targetThread, $false)
    }
    if ($attachedForeground) {
        [void][EnspStartButtonNative]::AttachThreadInput($currentThread, $foregroundThread, $false)
    }
}
Start-Sleep -Milliseconds 300
if ([EnspStartButtonNative]::IsIconic($window)) {
    throw 'The eNSP window remained minimized; refusing to send a blind click.'
}
$foreground = [EnspStartButtonNative]::GetForegroundWindow()
if ($foreground -ne $window) {
    throw 'The eNSP window could not be confirmed as foreground; refusing to send a blind click.'
}

$rect = New-Object EnspStartButtonNative+RECT
if (-not [EnspStartButtonNative]::GetWindowRect($window, [ref]$rect)) {
    throw 'Could not read the eNSP window rectangle.'
}
$width = $rect.Right - $rect.Left
$height = $rect.Bottom - $rect.Top
if ($width -ne $ExpectedWindowWidth -or $height -ne $ExpectedWindowHeight) {
    throw "Unexpected eNSP window size ${width}x${height}; expected ${ExpectedWindowWidth}x${ExpectedWindowHeight}."
}

$point = New-Object EnspStartButtonNative+POINT
[void][EnspStartButtonNative]::GetCursorPos([ref]$point)
$targetX = $rect.Left + $OffsetX
$targetY = $rect.Top + $OffsetY
[void][EnspStartButtonNative]::SetCursorPos($targetX, $targetY)
Start-Sleep -Milliseconds 100
[EnspStartButtonNative]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
[EnspStartButtonNative]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 200
[void][EnspStartButtonNative]::SetCursorPos($point.X, $point.Y)

[pscustomobject]@{
    processId = $process.Id
    window = $window.ToInt64().ToString('X')
    windowWidth = $width
    windowHeight = $height
    clickPoint = [pscustomobject]@{ x = $targetX; y = $targetY }
    delivered = $true
} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $OutputPath -Encoding utf8
