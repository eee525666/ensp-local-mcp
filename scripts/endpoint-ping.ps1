param(
    [ValidateSet('endpoint_ping')]
    [string]$Action = 'endpoint_ping'
)

$ErrorActionPreference = 'Stop'
try {
    [Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
} catch {
}
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding

$deviceTitle = [string]$env:ENSP_ENDPOINT_TITLE
$targetIp = [string]$env:ENSP_ENDPOINT_TARGET_IP
$countText = [string]$env:ENSP_ENDPOINT_COUNT
$timeoutText = [string]$env:ENSP_ENDPOINT_TIMEOUT_MS
$count = 0
$timeoutMs = 0
$command = ''
$tabSelected = $false
$controlId = $null
$elapsedMs = 0
$pingCompleted = $false
$output = ''

function Write-EndpointResult {
    param(
        [string]$Status,
        [string]$Message = ''
    )
    $result = [ordered]@{
        status = $Status
        deviceTitle = $deviceTitle
        targetIp = $targetIp
        count = $count
        command = $command
        output = $output
        pingCompleted = $pingCompleted
        controlId = $controlId
        tabSelected = $tabSelected
        elapsedMs = $elapsedMs
    }
    if (-not [string]::IsNullOrWhiteSpace($Message)) {
        $result.message = $Message
    }
    $result | ConvertTo-Json -Compress -Depth 5
}

function Get-CommonPrefixLength {
    param([string]$Left, [string]$Right)
    $limit = [Math]::Min($Left.Length, $Right.Length)
    for ($index = 0; $index -lt $limit; $index += 1) {
        if ($Left[$index] -ne $Right[$index]) {
            return $index
        }
    }
    return $limit
}

try {
    if ([string]::IsNullOrWhiteSpace($deviceTitle) -or $deviceTitle.Length -gt 128) {
        $output = 'Invalid endpoint device title.'
        Write-EndpointResult -Status 'error' -Message $output
        exit 0
    }
    if ([regex]::IsMatch($deviceTitle, '[\x00-\x1F\x7F]')) {
        $output = 'Endpoint device title contains control characters.'
        Write-EndpointResult -Status 'error' -Message $output
        exit 0
    }
    $address = $null
    if (-not [Net.IPAddress]::TryParse($targetIp, [ref]$address) -or
        $address.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork) {
        $output = 'Target must be an IPv4 address.'
        Write-EndpointResult -Status 'error' -Message $output
        exit 0
    }
    $bytes = $address.GetAddressBytes()
    $invalidTarget =
        $bytes[0] -eq 0 -or
        $bytes[0] -eq 127 -or
        ($bytes[0] -eq 169 -and $bytes[1] -eq 254) -or
        $bytes[0] -ge 224
    if ($invalidTarget) {
        $output = 'Target must be a unicast IPv4 address.'
        Write-EndpointResult -Status 'error' -Message $output
        exit 0
    }
    if (-not [int]::TryParse($countText, [ref]$count) -or $count -lt 1 -or $count -gt 5) {
        $output = 'Count must be an integer from 1 through 5.'
        Write-EndpointResult -Status 'error' -Message $output
        exit 0
    }
    if (-not [int]::TryParse($timeoutText, [ref]$timeoutMs) -or
        $timeoutMs -lt 3000 -or $timeoutMs -gt 30000) {
        $output = 'TimeoutMs must be an integer from 3000 through 30000.'
        Write-EndpointResult -Status 'error' -Message $output
        exit 0
    }
    # eNSP PC terminals reject the Windows-style -n argument. Their fixed
    # command sends five echo requests, so keep the template stable and report
    # the transmitted/received counters returned by the device.
    $command = "ping $targetIp"

    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class EnspEndpointPingNative
{
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT
    {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumChildWindows(IntPtr parent, EnumWindowsProc callback, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    public static extern int GetDlgCtrlID(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetParent(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr SetFocus(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int command);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint message, IntPtr wParam, StringBuilder lParam);

    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);

    public static string GetWindowTextValue(IntPtr hWnd)
    {
        var text = new StringBuilder(512);
        GetWindowText(hWnd, text, text.Capacity);
        return text.ToString();
    }

    public static string GetClassNameValue(IntPtr hWnd)
    {
        var text = new StringBuilder(256);
        GetClassName(hWnd, text, text.Capacity);
        return text.ToString();
    }

    public static IntPtr FindTopWindow(uint[] processIds, string title)
    {
        var ids = new HashSet<uint>(processIds);
        IntPtr visibleDialog = IntPtr.Zero;
        IntPtr hiddenDialog = IntPtr.Zero;
        IntPtr visibleWindow = IntPtr.Zero;
        IntPtr hiddenWindow = IntPtr.Zero;
        EnumWindows((hWnd, lParam) =>
        {
            uint owner;
            GetWindowThreadProcessId(hWnd, out owner);
            if (!ids.Contains(owner))
            {
                return true;
            }
            if (string.Equals(GetWindowTextValue(hWnd), title, StringComparison.Ordinal))
            {
                bool visible = IsWindowVisible(hWnd);
                bool dialog = string.Equals(
                    GetClassNameValue(hWnd),
                    "#32770",
                    StringComparison.OrdinalIgnoreCase
                );
                RECT rect;
                bool sized =
                    GetWindowRect(hWnd, out rect) &&
                    rect.Right - rect.Left >= 300 &&
                    rect.Bottom - rect.Top >= 200;
                if (dialog && sized && visible)
                {
                    visibleDialog = hWnd;
                    return false;
                }
                if (dialog && sized && hiddenDialog == IntPtr.Zero)
                {
                    hiddenDialog = hWnd;
                }
                if (visible && visibleWindow == IntPtr.Zero)
                {
                    visibleWindow = hWnd;
                }
                if (!visible && hiddenWindow == IntPtr.Zero)
                {
                    hiddenWindow = hWnd;
                }
            }
            return true;
        }, IntPtr.Zero);
        if (visibleDialog != IntPtr.Zero)
        {
            return visibleDialog;
        }
        if (hiddenDialog != IntPtr.Zero)
        {
            return hiddenDialog;
        }
        return visibleWindow != IntPtr.Zero ? visibleWindow : hiddenWindow;
    }

    public static IntPtr[] GetChildren(IntPtr parent)
    {
        var children = new List<IntPtr>();
        EnumChildWindows(parent, (hWnd, lParam) =>
        {
            children.Add(hWnd);
            return true;
        }, IntPtr.Zero);
        return children.ToArray();
    }

    public static int GetTabCount(IntPtr tab)
    {
        return (int)SendMessage(tab, 0x1304, IntPtr.Zero, IntPtr.Zero).ToInt64();
    }

    private static void AddTabClickPoint(List<POINT> points, int x, int y)
    {
        foreach (POINT existing in points)
        {
            if (existing.X == x && existing.Y == y)
            {
                return;
            }
        }
        POINT point = new POINT();
        point.X = x;
        point.Y = y;
        points.Add(point);
    }

    public static POINT[] GetTabClickPoints(IntPtr tab, int tabCount)
    {
        RECT client;
        if (!GetClientRect(tab, out client))
        {
            return new POINT[0];
        }
        int width = Math.Max(0, client.Right - client.Left);
        int height = Math.Max(0, client.Bottom - client.Top);
        if (width <= 0 || height <= 0)
        {
            return new POINT[0];
        }

        var points = new List<POINT>();
        if (width > 184 && height > 12)
        {
            AddTabClickPoint(points, 184, 12);
        }
        if (tabCount > 0)
        {
            int y = Math.Min(12, height - 1);
            for (int index = 0; index < tabCount; index += 1)
            {
                int x = (int)Math.Floor(((index + 0.5) * width) / tabCount);
                x = Math.Max(0, Math.Min(width - 1, x));
                AddTabClickPoint(points, x, y);
            }
        }
        return points.ToArray();
    }

    private static bool IsConsoleControlClass(string className)
    {
        return string.Equals(className, "RichEdit20A", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(className, "RichEdit20W", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(className, "RICHEDIT50W", StringComparison.OrdinalIgnoreCase);
    }

    public static IntPtr FindControlById(IntPtr parent, int controlId)
    {
        IntPtr selected = IntPtr.Zero;
        EnumChildWindows(parent, (hWnd, lParam) =>
        {
            if (GetDlgCtrlID(hWnd) == controlId)
            {
                selected = hWnd;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return selected;
    }

    public static IntPtr FindVisibleConsoleControl(IntPtr parent, out int controlId)
    {
        IntPtr selected = IntPtr.Zero;
        int selectedId = 0;
        long selectedArea = -1;
        EnumChildWindows(parent, (hWnd, lParam) =>
        {
            if (selected != IntPtr.Zero || !IsWindowVisible(hWnd))
            {
                return selected == IntPtr.Zero;
            }
            if (!IsConsoleControlClass(GetClassNameValue(hWnd)))
            {
                return true;
            }

            int id = GetDlgCtrlID(hWnd);
            if (id == 1084)
            {
                selected = hWnd;
                selectedId = id;
                selectedArea = long.MaxValue;
                return false;
            }

            RECT rect;
            if (!GetWindowRect(hWnd, out rect))
            {
                return true;
            }
            long area =
                Math.Max(0, rect.Right - rect.Left) *
                (long)Math.Max(0, rect.Bottom - rect.Top);
            if (area > selectedArea)
            {
                selected = hWnd;
                selectedId = id;
                selectedArea = area;
            }
            return true;
        }, IntPtr.Zero);
        controlId = selectedId;
        return selected;
    }

    public static void ClickTab(IntPtr tab, POINT point)
    {
        IntPtr position = (IntPtr)((point.Y << 16) | (point.X & 0xFFFF));
        SetFocus(tab);
        SendMessage(tab, 0x0201, (IntPtr)1, position);
        SendMessage(tab, 0x0202, IntPtr.Zero, position);
    }

    public static bool SendCommandText(IntPtr control, string command)
    {
        SetFocus(control);
        SendMessage(control, 0x00B1, (IntPtr)(-1), (IntPtr)(-1));
        foreach (char character in command)
        {
            SendMessage(control, 0x0102, (IntPtr)(int)character, (IntPtr)1);
            System.Threading.Thread.Sleep(10);
        }

        // eNSP consumes WM_CHAR into its internal command buffer. The RichEdit
        // text is not required to echo the pending command before Enter, so a
        // pre-submit text readback would reject a valid command.
        return true;
    }

    public static void SubmitConsoleCommand(IntPtr control)
    {
        PostMessage(control, 0x0100, (IntPtr)13, (IntPtr)0x001C0001);
        PostMessage(control, 0x0102, (IntPtr)13, (IntPtr)1);
        PostMessage(control, 0x0101, (IntPtr)13, (IntPtr)0xC01C0001);
    }

    public static string GetControlText(IntPtr control)
    {
        int length = (int)SendMessage(control, 0x000E, IntPtr.Zero, IntPtr.Zero).ToInt64();
        if (length <= 0)
        {
            return GetWindowTextValue(control);
        }
        var text = new StringBuilder(length + 2);
        SendMessage(control, 0x000D, (IntPtr)text.Capacity, text);
        return text.ToString();
    }
}
'@

    $processIds = @(
        Get-Process -Name 'eNSP_Client', 'eNSP_PCServer', 'eNSP_PCClient' -ErrorAction SilentlyContinue |
            ForEach-Object { [uint32]$_.Id }
    )
    if ($processIds.Count -eq 0) {
        Write-EndpointResult -Status 'window_not_found'
        exit 0
    }
    $window = [EnspEndpointPingNative]::FindTopWindow($processIds, $deviceTitle)
    if ($window -eq [IntPtr]::Zero) {
        Write-EndpointResult -Status 'window_not_found'
        exit 0
    }
    [void][EnspEndpointPingNative]::ShowWindow($window, 9)
    [void][EnspEndpointPingNative]::BringWindowToTop($window)
    [void][EnspEndpointPingNative]::SetForegroundWindow($window)
    Start-Sleep -Milliseconds 150

    $children = [EnspEndpointPingNative]::GetChildren($window)
    $tab = [IntPtr]::Zero
    foreach ($child in $children) {
        if ([EnspEndpointPingNative]::GetClassNameValue($child) -ieq 'SysTabControl32') {
            $tab = $child
            break
        }
    }

    $preferredControl = [EnspEndpointPingNative]::FindControlById($window, 1084)
    $control = [EnspEndpointPingNative]::FindVisibleConsoleControl($window, [ref]$controlId)
    $tabCount = 0
    $preferredVisible =
        $preferredControl -ne [IntPtr]::Zero -and
        $control -ne [IntPtr]::Zero -and
        [EnspEndpointPingNative]::GetDlgCtrlID($control) -eq 1084
    if (($control -eq [IntPtr]::Zero -or
        ($preferredControl -ne [IntPtr]::Zero -and -not $preferredVisible)) -and
        $tab -ne [IntPtr]::Zero) {
        $tabCount = [EnspEndpointPingNative]::GetTabCount($tab)
        $tabPoints = [EnspEndpointPingNative]::GetTabClickPoints($tab, $tabCount)
        foreach ($point in $tabPoints) {
            [EnspEndpointPingNative]::ClickTab($tab, $point)
            $tabSelected = $true
            Start-Sleep -Milliseconds 350
            $candidate = [EnspEndpointPingNative]::FindVisibleConsoleControl(
                $window,
                [ref]$controlId
            )
            if ($candidate -ne [IntPtr]::Zero -and
                [EnspEndpointPingNative]::GetDlgCtrlID($candidate) -eq 1084) {
                $control = $candidate
                $preferredVisible = $true
                break
            }
        }
    }
    if ($preferredControl -ne [IntPtr]::Zero -and -not $preferredVisible) {
        [void][EnspEndpointPingNative]::ShowWindow(
            [EnspEndpointPingNative]::GetParent($preferredControl),
            5
        )
        [void][EnspEndpointPingNative]::ShowWindow($preferredControl, 5)
        Start-Sleep -Milliseconds 150
        if ([EnspEndpointPingNative]::IsWindowVisible($preferredControl)) {
            $control = $preferredControl
            $controlId = 1084
            $preferredVisible = $true
            $tabSelected = $true
        }
    }
    if ($preferredControl -ne [IntPtr]::Zero -and -not $preferredVisible) {
        $control = [IntPtr]::Zero
    }

    if ($control -eq [IntPtr]::Zero) {
        $children = [EnspEndpointPingNative]::GetChildren($window)
        $controlSummary = @()
        foreach ($child in $children) {
            if ($controlSummary.Count -ge 64) {
                break
            }
            $className = [EnspEndpointPingNative]::GetClassNameValue($child)
            $childId = [EnspEndpointPingNative]::GetDlgCtrlID($child)
            $visible = [EnspEndpointPingNative]::IsWindowVisible($child)
            $controlSummary += '{0}#{1}:{2}' -f (
                $className,
                $childId,
                $(if ($visible) { 'visible' } else { 'hidden' })
            )
        }
        $output = "No visible RichEdit command-line control was found. tabCount=$tabCount; controls=$($controlSummary -join ',')"
        Write-EndpointResult -Status 'console_unsupported' -Message $output
        exit 0
    }

    $before = [EnspEndpointPingNative]::GetControlText($control)
    [void][EnspEndpointPingNative]::ShowWindow(
        [EnspEndpointPingNative]::GetParent($control),
        5
    )
    [void][EnspEndpointPingNative]::ShowWindow($control, 5)
    [void][EnspEndpointPingNative]::SetFocus($control)
    [void][EnspEndpointPingNative]::SendMessage(
        $control, 0x00B1, [IntPtr](-1), [IntPtr](-1)
    )
    if (-not [EnspEndpointPingNative]::SendCommandText($control, $command)) {
        $output = 'The endpoint command could not be entered.'
        Write-EndpointResult -Status 'error' -Message $output
        exit 0
    }
    [EnspEndpointPingNative]::SubmitConsoleCommand($control)

    $started = [DateTime]::UtcNow
    $deadline = $started.AddMilliseconds($timeoutMs)
    $lastText = $before
    $sawStats = $false
    $completed = $false
    while ([DateTime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 250
        $current = [EnspEndpointPingNative]::GetControlText($control)
        $prefixLength = Get-CommonPrefixLength -Left $before -Right $current
        $delta = if ($current.Length -gt $prefixLength) {
            $current.Substring($prefixLength)
        } else {
            ''
        }
        if ([string]::IsNullOrWhiteSpace($delta)) {
            $delta = $current
        }
        $lastText = $delta
        $sawStats =
            ($delta -match '(?is)\d+\s+packet\(s\)\s+transmitted' -and
             $delta -match '(?is)\d+\s+packet\(s\)\s+received' -and
             $delta -match '(?is)[\d.]+%\s+packet\s+loss') -or
            ($delta -match '(?is)\u53d1\u9001\s*=\s*\d+' -and
             $delta -match '(?is)\u63a5\u6536\s*=\s*\d+')
        $hasPrompt = $delta -match '(?m)(?:^|\n)\s*[A-Za-z0-9_.-]+>\s*$'
        $completed = $sawStats -and $hasPrompt
        if ($completed) {
            break
        }
        if ($delta -match '(?i)\u672a\u914d(?:\u7f6e)?\s*IP|No IP address|Invalid|Bad IP address|Unrecognized command') {
            break
        }
    }
    $elapsedMs = [int]([DateTime]::UtcNow - $started).TotalMilliseconds
    if ($lastText.Length -gt 65536) {
        $lastText = $lastText.Substring($lastText.Length - 65536)
    }
    $output = $lastText
    $pingCompleted = $completed
    if ($sawStats) {
        Write-EndpointResult -Status 'ok'
    } elseif ($elapsedMs -ge $timeoutMs) {
        Write-EndpointResult -Status 'timeout'
    } else {
        Write-EndpointResult -Status 'ok'
    }
} catch {
    $output = $_.Exception.Message
    Write-EndpointResult -Status 'error' -Message $output
}
