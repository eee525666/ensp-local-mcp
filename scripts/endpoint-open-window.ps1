param(
    [ValidateSet('endpoint_open_window')]
    [string]$Action = 'endpoint_open_window'
)

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class EnspEndpointOpenWindowNative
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

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr processId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    public static extern bool ClientToScreen(IntPtr hWnd, ref POINT point);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int command);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool AttachThreadInput(uint currentThread, uint targetThread, bool attach);

    [DllImport("kernel32.dll")]
    public static extern uint GetCurrentThreadId();

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int x, int y);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT point);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);

    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern uint GetDpiForWindow(IntPtr hWnd);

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

    private static bool IsUsableWindow(IntPtr hWnd)
    {
        RECT rect;
        return GetWindowRect(hWnd, out rect) &&
            rect.Right - rect.Left >= 200 &&
            rect.Bottom - rect.Top >= 150 &&
            rect.Left > -30000 &&
            rect.Top > -30000;
    }

    public static IntPtr FindTopWindow(uint[] processIds, string title, out uint owner)
    {
        var ids = new HashSet<uint>(processIds);
        IntPtr visibleDialog = IntPtr.Zero;
        IntPtr hiddenDialog = IntPtr.Zero;
        IntPtr visibleWindow = IntPtr.Zero;
        IntPtr hiddenWindow = IntPtr.Zero;
        uint visibleDialogOwner = 0;
        uint hiddenDialogOwner = 0;
        uint visibleWindowOwner = 0;
        uint hiddenWindowOwner = 0;

        EnumWindows((hWnd, lParam) =>
        {
            uint windowOwner;
            GetWindowThreadProcessId(hWnd, out windowOwner);
            if (!ids.Contains(windowOwner) ||
                !string.Equals(GetWindowTextValue(hWnd), title, StringComparison.Ordinal) ||
                !IsUsableWindow(hWnd))
            {
                return true;
            }

            bool visible = IsWindowVisible(hWnd);
            bool dialog = string.Equals(
                GetClassNameValue(hWnd),
                "#32770",
                StringComparison.OrdinalIgnoreCase
            );
            if (dialog && visible)
            {
                visibleDialog = hWnd;
                visibleDialogOwner = windowOwner;
                return false;
            }
            if (dialog && hiddenDialog == IntPtr.Zero)
            {
                hiddenDialog = hWnd;
                hiddenDialogOwner = windowOwner;
            }
            if (visible && visibleWindow == IntPtr.Zero)
            {
                visibleWindow = hWnd;
                visibleWindowOwner = windowOwner;
            }
            if (!visible && hiddenWindow == IntPtr.Zero)
            {
                hiddenWindow = hWnd;
                hiddenWindowOwner = windowOwner;
            }
            return true;
        }, IntPtr.Zero);

        if (visibleDialog != IntPtr.Zero)
        {
            owner = visibleDialogOwner;
            return visibleDialog;
        }
        if (hiddenDialog != IntPtr.Zero)
        {
            owner = hiddenDialogOwner;
            return hiddenDialog;
        }
        if (visibleWindow != IntPtr.Zero)
        {
            owner = visibleWindowOwner;
            return visibleWindow;
        }
        owner = hiddenWindowOwner;
        return hiddenWindow;
    }

    public static IntPtr[] GetTopWindows(uint[] processIds)
    {
        var ids = new HashSet<uint>(processIds);
        var windows = new List<IntPtr>();
        EnumWindows((hWnd, lParam) =>
        {
            uint owner;
            GetWindowThreadProcessId(hWnd, out owner);
            if (ids.Contains(owner))
            {
                windows.Add(hWnd);
            }
            return true;
        }, IntPtr.Zero);
        return windows.ToArray();
    }

    public static bool GetClientSize(IntPtr hWnd, out int width, out int height)
    {
        RECT rect;
        if (!GetClientRect(hWnd, out rect))
        {
            width = 0;
            height = 0;
            return false;
        }
        width = Math.Max(0, rect.Right - rect.Left);
        height = Math.Max(0, rect.Bottom - rect.Top);
        return width > 0 && height > 0;
    }

    public static IntPtr FindCanvasChild(IntPtr main, out string className)
    {
        int mainWidth;
        int mainHeight;
        if (!GetClientSize(main, out mainWidth, out mainHeight))
        {
            className = GetClassNameValue(main);
            return main;
        }

        IntPtr selected = IntPtr.Zero;
        long selectedArea = -1;
        EnumChildWindows(main, (hWnd, lParam) =>
        {
            if (!IsWindowVisible(hWnd))
            {
                return true;
            }
            string childClass = GetClassNameValue(hWnd);
            if (string.Equals(childClass, "SysTabControl32", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            int width;
            int height;
            if (!GetClientSize(hWnd, out width, out height) ||
                width < (mainWidth * 0.45) ||
                height < (mainHeight * 0.45))
            {
                return true;
            }
            long area = (long)width * height;
            if (area > selectedArea)
            {
                selected = hWnd;
                selectedArea = area;
            }
            return true;
        }, IntPtr.Zero);

        if (selected == IntPtr.Zero)
        {
            className = GetClassNameValue(main);
            return main;
        }
        className = GetClassNameValue(selected);
        return selected;
    }

    public static int GetDpiForWindowSafe(IntPtr hWnd)
    {
        try
        {
            uint dpi = GetDpiForWindow(hWnd);
            return dpi >= 72 && dpi <= 960 ? (int)dpi : 96;
        }
        catch
        {
            return 96;
        }
    }

    private static IntPtr MakeLParam(int x, int y)
    {
        return (IntPtr)((y << 16) | (x & 0xFFFF));
    }

    public static bool PostCanvasDoubleClick(IntPtr target, int x, int y)
    {
        IntPtr point = MakeLParam(x, y);
        bool sent = PostMessage(target, 0x0201, (IntPtr)1, point);
        sent = PostMessage(target, 0x0202, IntPtr.Zero, point) && sent;
        sent = PostMessage(target, 0x0203, (IntPtr)1, point) && sent;
        sent = PostMessage(target, 0x0202, IntPtr.Zero, point) && sent;
        return sent;
    }

    public static bool TryGetScreenPoint(IntPtr target, int x, int y, out int screenX, out int screenY)
    {
        POINT point = new POINT();
        point.X = x;
        point.Y = y;
        if (!ClientToScreen(target, ref point))
        {
            screenX = 0;
            screenY = 0;
            return false;
        }
        screenX = point.X;
        screenY = point.Y;
        return true;
    }

    public static bool IsScreenPointInside(IntPtr hWnd, int x, int y)
    {
        RECT rect;
        return GetWindowRect(hWnd, out rect) &&
            x > rect.Left &&
            y > rect.Top &&
            x < rect.Right &&
            y < rect.Bottom;
    }

    public static bool SetWindowForeground(IntPtr hWnd)
    {
        IntPtr foreground = GetForegroundWindow();
        uint currentThread = GetCurrentThreadId();
        uint foregroundThread = GetWindowThreadProcessId(foreground, IntPtr.Zero);
        uint targetThread = GetWindowThreadProcessId(hWnd, IntPtr.Zero);
        bool attachedForeground = false;
        bool attachedTarget = false;
        try
        {
            if (foregroundThread != 0)
            {
                attachedForeground = AttachThreadInput(currentThread, foregroundThread, true);
            }
            if (targetThread != 0)
            {
                attachedTarget = AttachThreadInput(currentThread, targetThread, true);
            }
            BringWindowToTop(hWnd);
            return SetForegroundWindow(hWnd) && GetForegroundWindow() == hWnd;
        }
        finally
        {
            if (attachedTarget)
            {
                AttachThreadInput(currentThread, targetThread, false);
            }
            if (attachedForeground)
            {
                AttachThreadInput(currentThread, foregroundThread, false);
            }
        }
    }

    public static bool DoubleClickAt(IntPtr expectedForeground, int x, int y)
    {
        if (!SetCursorPos(x, y))
        {
            return false;
        }
        POINT actual;
        if (!GetCursorPos(out actual) ||
            actual.X != x ||
            actual.Y != y ||
            GetForegroundWindow() != expectedForeground)
        {
            return false;
        }
        mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
        mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(80);
        mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
        mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
        return true;
    }
}
'@

$started = [DateTime]::UtcNow
$deadline = $started.AddMilliseconds(15000)
$result = [ordered]@{
    status = 'error'
    action = 'open_window'
    deviceTitle = ''
    elapsedMs = 0
    opened = $false
    alreadyOpen = $false
    method = 'none'
    message = ''
    diagnostics = [ordered]@{
        endpointWindowFound = $false
        mainWindowFound = $false
        mainWindowClassName = $null
        canvasClassName = $null
        dpi = $null
        dpiScale = $null
        coordinateInsideCanvas = $false
        uiaInvokeAttempted = $false
        backgroundMessageDelivered = $false
        precisionDoubleClickAttempted = $false
        foregroundConfirmed = $false
        cursorRestored = $false
        mismatchedWindowObserved = $false
    }
}

function Write-FinalResult {
    $result.elapsedMs = [int][Math]::Floor(
        ([DateTime]::UtcNow - $started).TotalMilliseconds
    )
    [Console]::Out.WriteLine(
        ($result | ConvertTo-Json -Compress -Depth 6)
    )
    exit 0
}

function Complete-WindowResult {
    param(
        [string]$Status,
        [string]$Message,
        [string]$Method = 'none',
        [bool]$Opened = $false,
        [bool]$AlreadyOpen = $false,
        [bool]$EndpointWindowFound = $false
    )
    $result.status = $Status
    $result.message = $Message
    $result.method = $Method
    $result.opened = $Opened
    $result.alreadyOpen = $AlreadyOpen
    $result.diagnostics.endpointWindowFound = $EndpointWindowFound
    Write-FinalResult
}

function Get-EndpointProcessIds {
    return @(
        Get-Process -Name 'eNSP_Client', 'eNSP_PCServer', 'eNSP_PCClient' -ErrorAction SilentlyContinue |
            ForEach-Object { [uint32]$_.Id }
    )
}

function Find-ExactEndpointWindow {
    param([string]$ExpectedTitle)

    $ids = @(Get-EndpointProcessIds)
    if ($ids.Count -eq 0) {
        return [IntPtr]::Zero
    }
    [uint32]$owner = 0
    return [EnspEndpointOpenWindowNative]::FindTopWindow(
        $ids,
        $ExpectedTitle,
        [ref]$owner
    )
}

function Get-EndpointTopWindowHandles {
    $ids = @(Get-EndpointProcessIds)
    if ($ids.Count -eq 0) {
        return @()
    }
    return @([EnspEndpointOpenWindowNative]::GetTopWindows($ids))
}

function Find-NewMismatchedEndpointWindow {
    param(
        [IntPtr[]]$BaselineHandles,
        [string]$ExpectedTitle
    )
    $baselineKeys = @(
        $BaselineHandles |
            ForEach-Object { $_.ToInt64() }
    )
    foreach ($handle in @(Get-EndpointTopWindowHandles)) {
        if ($baselineKeys -contains $handle.ToInt64()) {
            continue
        }
        if (-not [EnspEndpointOpenWindowNative]::IsWindowVisible($handle)) {
            continue
        }
        $title = [EnspEndpointOpenWindowNative]::GetWindowTextValue($handle)
        if ([string]::IsNullOrWhiteSpace($title) -or $title -ceq $ExpectedTitle) {
            continue
        }
        return $handle
    }
    return [IntPtr]::Zero
}

function Test-RestoredExactWindow {
    param(
        [IntPtr]$Handle,
        [string]$ExpectedTitle
    )
    if ($Handle -eq [IntPtr]::Zero) {
        return $false
    }
    [void][EnspEndpointOpenWindowNative]::ShowWindow($Handle, 9)
    [void][EnspEndpointOpenWindowNative]::ShowWindow($Handle, 5)
    Start-Sleep -Milliseconds 150
    return (
        [EnspEndpointOpenWindowNative]::IsWindowVisible($Handle) -and
        -not [EnspEndpointOpenWindowNative]::IsIconic($Handle) -and
        [EnspEndpointOpenWindowNative]::GetWindowTextValue($Handle) -ceq $ExpectedTitle
    )
}

function Wait-ExactEndpointWindow {
    param(
        [string]$ExpectedTitle,
        [int]$WaitMs,
        [IntPtr[]]$BaselineHandles,
        [ref]$MismatchedWindow
    )
    $MismatchedWindow.Value = [IntPtr]::Zero
    $waitDeadline = [DateTime]::UtcNow.AddMilliseconds($WaitMs)
    do {
        $handle = Find-ExactEndpointWindow -ExpectedTitle $ExpectedTitle
        if ($handle -ne [IntPtr]::Zero) {
            if (Test-RestoredExactWindow -Handle $handle -ExpectedTitle $ExpectedTitle) {
                return $handle
            }
        }
        $mismatch = Find-NewMismatchedEndpointWindow `
            -BaselineHandles $BaselineHandles `
            -ExpectedTitle $ExpectedTitle
        if ($mismatch -ne [IntPtr]::Zero) {
            $MismatchedWindow.Value = $mismatch
            return [IntPtr]::Zero
        }
        Start-Sleep -Milliseconds 150
    } while ([DateTime]::UtcNow -lt $waitDeadline)
    return [IntPtr]::Zero
}

function Try-Invoke-UiaEndpoint {
    param(
        [IntPtr]$Window,
        [string]$ExpectedTitle,
        [ref]$Invoked
    )
    $Invoked.Value = $false
    try {
        $root = [System.Windows.Automation.AutomationElement]::FromHandle($Window)
        if ($null -eq $root) {
            return $false
        }
        $nameCondition = [System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::NameProperty,
            $ExpectedTitle
        )
        $candidates = $root.FindAll(
            [System.Windows.Automation.TreeScope]::Descendants,
            $nameCondition
        )
        $selectedPattern = $null
        $selectedCount = 0
        for ($index = 0; $index -lt $candidates.Count; $index += 1) {
            $candidate = $candidates.Item($index)
            if ($null -eq $candidate -or
                -not $candidate.Current.IsEnabled -or
                $candidate.Current.IsOffscreen) {
                continue
            }
            $patternObject = $null
            if ($candidate.TryGetCurrentPattern(
                [System.Windows.Automation.InvokePattern]::Pattern,
                [ref]$patternObject)) {
                $selectedPattern = $patternObject
                $selectedCount += 1
            }
        }
        if ($selectedCount -eq 1) {
            $Invoked.Value = $true
            ([System.Windows.Automation.InvokePattern]$selectedPattern).Invoke()
            return $true
        }
    } catch {
        return $false
    }
    return $false
}

function Find-MainWindow {
    $ids = @(
        Get-Process -Name 'eNSP_Client' -ErrorAction SilentlyContinue |
            ForEach-Object { [uint32]$_.Id }
    )
    if ($ids.Count -eq 0) {
        return [IntPtr]::Zero
    }
    [uint32]$owner = 0
    return [EnspEndpointOpenWindowNative]::FindTopWindow(
        $ids,
        'eNSP_Client',
        [ref]$owner
    )
}

function Get-WaitBudget {
    param([int]$PreferredMs)
    $remaining = [int][Math]::Floor(($deadline - [DateTime]::UtcNow).TotalMilliseconds)
    if ($remaining -le 0) {
        return 0
    }
    return [Math]::Min($PreferredMs, $remaining)
}

try {
    $encoded = [Console]::In.ReadToEnd().Trim()
    if ([string]::IsNullOrWhiteSpace($encoded)) {
        throw 'The worker request is empty.'
    }
    $payloadText = [Text.Encoding]::UTF8.GetString(
        [Convert]::FromBase64String($encoded)
    )
    $payload = $payloadText | ConvertFrom-Json
    if ($payload.action -cne $Action) {
        throw 'The worker action did not match its command-line action.'
    }
    $params = $payload.params
    $deviceTitle = [string]$params.deviceTitle
    if ([string]::IsNullOrWhiteSpace($deviceTitle) -or
        $deviceTitle.Length -gt 128 -or
        $deviceTitle -match '[\x00-\x1f\x7f]') {
        throw 'The device title is invalid.'
    }
    $timeoutMs = [int]$params.timeoutMs
    if ($timeoutMs -lt 3000 -or $timeoutMs -gt 30000) {
        throw 'The timeout is outside the supported range.'
    }
    $result.deviceTitle = $deviceTitle
    $deadline = $started.AddMilliseconds($timeoutMs)

    $existing = Find-ExactEndpointWindow -ExpectedTitle $deviceTitle
    if ($existing -ne [IntPtr]::Zero) {
        if (Test-RestoredExactWindow -Handle $existing -ExpectedTitle $deviceTitle) {
            Complete-WindowResult `
                -Status 'ok' `
                -Message 'The exact endpoint window already exists and was restored.' `
                -Method 'existing_window' `
                -Opened $true `
                -AlreadyOpen $true `
                -EndpointWindowFound $true
        }
        Complete-WindowResult `
            -Status 'gui_unsupported' `
            -Message 'The exact endpoint window exists but could not be restored.' `
            -EndpointWindowFound $true
    }

    $mainWindow = Find-MainWindow
    if ($mainWindow -eq [IntPtr]::Zero) {
        Complete-WindowResult `
            -Status 'window_not_found' `
            -Message 'The eNSP main window is not available.' `
    }
    if (-not (Test-RestoredExactWindow -Handle $mainWindow -ExpectedTitle 'eNSP_Client')) {
        Complete-WindowResult `
            -Status 'gui_unsupported' `
            -Message 'The eNSP main window could not be restored to a visible exact-title state.'
    }
    $result.diagnostics.mainWindowFound = $true
    $result.diagnostics.mainWindowClassName =
        [EnspEndpointOpenWindowNative]::GetClassNameValue($mainWindow)
    $baselineWindowHandles = @(Get-EndpointTopWindowHandles)
    $mismatchedWindow = [IntPtr]::Zero

    $uiaInvoked = $false
    if (Try-Invoke-UiaEndpoint `
        -Window $mainWindow `
        -ExpectedTitle $deviceTitle `
        -Invoked ([ref]$uiaInvoked)) {
        $result.diagnostics.uiaInvokeAttempted = $true
        $waitBudget = Get-WaitBudget -PreferredMs 2500
        if ($waitBudget -gt 0) {
            $openedWindow = Wait-ExactEndpointWindow `
                -ExpectedTitle $deviceTitle `
                -WaitMs $waitBudget `
                -BaselineHandles $baselineWindowHandles `
                -MismatchedWindow ([ref]$mismatchedWindow)
            if ($openedWindow -ne [IntPtr]::Zero) {
                Complete-WindowResult `
                    -Status 'ok' `
                    -Message 'The endpoint window was opened through UIAutomation and verified by exact title.' `
                    -Method 'uia_invoke' `
                    -Opened $true `
                    -EndpointWindowFound $true
            }
            if ($mismatchedWindow -ne [IntPtr]::Zero) {
                $result.diagnostics.mismatchedWindowObserved = $true
                Complete-WindowResult `
                    -Status 'window_not_found' `
                    -Message 'A different endpoint window appeared; the exact target title was not verified and no further action was attempted.'
            }
        }
    }

    $position = $params.canvasPosition
    if ($null -eq $position) {
        Complete-WindowResult `
            -Status 'coordinate_missing' `
            -Message 'Topology canvas coordinates are required because no direct UIAutomation opener was available.'
    }
    $canvasX = [double]$position.x
    $canvasY = [double]$position.y
    if ([double]::IsNaN($canvasX) -or
        [double]::IsNaN($canvasY) -or
        [double]::IsInfinity($canvasX) -or
        [double]::IsInfinity($canvasY)) {
        Complete-WindowResult `
            -Status 'coordinate_missing' `
            -Message 'The topology canvas coordinates are not finite numbers.'
    }

    $mainWindow = Find-MainWindow
    if ($mainWindow -eq [IntPtr]::Zero -or
        -not [EnspEndpointOpenWindowNative]::IsWindowVisible($mainWindow)) {
        Complete-WindowResult `
            -Status 'gui_unsupported' `
            -Message 'The eNSP main window disappeared before coordinate dispatch.'
    }

    [string]$canvasClassName = ''
    $canvasWindow = [EnspEndpointOpenWindowNative]::FindCanvasChild(
        $mainWindow,
        [ref]$canvasClassName
    )
    $result.diagnostics.canvasClassName = $canvasClassName

    $dpi = [EnspEndpointOpenWindowNative]::GetDpiForWindowSafe($canvasWindow)
    $dpiScale = [double]$dpi / 96.0
    $result.diagnostics.dpi = [int]$dpi
    $result.diagnostics.dpiScale = [double]$dpiScale

    $clientWidth = 0
    $clientHeight = 0
    if (-not [EnspEndpointOpenWindowNative]::GetClientSize(
        $canvasWindow,
        [ref]$clientWidth,
        [ref]$clientHeight)) {
        Complete-WindowResult `
            -Status 'gui_unsupported' `
            -Message 'The eNSP canvas client rectangle is unavailable.'
    }
    $pointX = [int][Math]::Round($canvasX * $dpiScale)
    $pointY = [int][Math]::Round($canvasY * $dpiScale)
    if ($pointX -lt 0 -or
        $pointY -lt 0 -or
        $pointX -ge $clientWidth -or
        $pointY -ge $clientHeight) {
        Complete-WindowResult `
            -Status 'gui_unsupported' `
            -Message 'The topology canvas coordinate is outside the visible canvas; no click was sent.'
    }
    $result.diagnostics.coordinateInsideCanvas = $true

    $backgroundDelivered = [EnspEndpointOpenWindowNative]::PostCanvasDoubleClick(
        $canvasWindow,
        $pointX,
        $pointY
    )
    $result.diagnostics.backgroundMessageDelivered = [bool]$backgroundDelivered
    $waitBudget = Get-WaitBudget -PreferredMs 3000
    if ($backgroundDelivered -and $waitBudget -gt 0) {
        $openedWindow = Wait-ExactEndpointWindow `
            -ExpectedTitle $deviceTitle `
            -WaitMs $waitBudget `
            -BaselineHandles $baselineWindowHandles `
            -MismatchedWindow ([ref]$mismatchedWindow)
        if ($openedWindow -ne [IntPtr]::Zero) {
            Complete-WindowResult `
                -Status 'ok' `
                -Message 'The endpoint window was opened through a background canvas double-click message and verified by exact title.' `
                -Method 'background_message' `
                -Opened $true `
                -EndpointWindowFound $true
        }
        if ($mismatchedWindow -ne [IntPtr]::Zero) {
            $result.diagnostics.mismatchedWindowObserved = $true
            Complete-WindowResult `
                -Status 'window_not_found' `
                -Message 'A different endpoint window appeared after the background message; the exact target title was not verified and no precision click was attempted.'
        }
    }

    $mainWindow = Find-MainWindow
    if ($mainWindow -eq [IntPtr]::Zero -or
        -not [EnspEndpointOpenWindowNative]::IsWindowVisible($mainWindow)) {
        Complete-WindowResult `
            -Status 'gui_unsupported' `
            -Message 'The eNSP main window is unavailable for the controlled precision fallback.'
    }
    $foregroundConfirmed =
        [EnspEndpointOpenWindowNative]::SetWindowForeground($mainWindow)
    $result.diagnostics.foregroundConfirmed = [bool]$foregroundConfirmed
    if (-not $foregroundConfirmed) {
        Complete-WindowResult `
            -Status 'gui_unsupported' `
            -Message 'The eNSP main window could not be confirmed as foreground; no precision click was sent.'
    }

    $screenX = 0
    $screenY = 0
    if (-not [EnspEndpointOpenWindowNative]::TryGetScreenPoint(
        $canvasWindow,
        $pointX,
        $pointY,
        [ref]$screenX,
        [ref]$screenY) -or
        -not [EnspEndpointOpenWindowNative]::IsScreenPointInside(
            $mainWindow,
            $screenX,
            $screenY)) {
        Complete-WindowResult `
            -Status 'gui_unsupported' `
            -Message 'The converted precision click point is outside the verified eNSP window.'
    }

    $previousCursor = New-Object EnspEndpointOpenWindowNative+POINT
    if (-not [EnspEndpointOpenWindowNative]::GetCursorPos([ref]$previousCursor)) {
        Complete-WindowResult `
            -Status 'gui_unsupported' `
            -Message 'The original cursor position could not be read; no precision click was sent.'
    }

    $result.diagnostics.precisionDoubleClickAttempted = $true
    $precisionClickDelivered = $false
    try {
        $precisionClickDelivered =
            [EnspEndpointOpenWindowNative]::DoubleClickAt(
                $mainWindow,
                $screenX,
                $screenY
            )
        if ($precisionClickDelivered) {
            Start-Sleep -Milliseconds 100
        }
    } finally {
        [void][EnspEndpointOpenWindowNative]::SetCursorPos(
            $previousCursor.X,
            $previousCursor.Y
        )
        $restoredCursor = New-Object EnspEndpointOpenWindowNative+POINT
        if ([EnspEndpointOpenWindowNative]::GetCursorPos([ref]$restoredCursor)) {
            $result.diagnostics.cursorRestored =
                $restoredCursor.X -eq $previousCursor.X -and
                $restoredCursor.Y -eq $previousCursor.Y
        }
    }
    if (-not $precisionClickDelivered) {
        Complete-WindowResult `
            -Status 'gui_unsupported' `
            -Message 'The cursor could not be moved to the verified target point; no precision click was sent.'
    }

    $waitBudget = Get-WaitBudget -PreferredMs 5000
    if ($waitBudget -gt 0) {
        $openedWindow = Wait-ExactEndpointWindow `
            -ExpectedTitle $deviceTitle `
            -WaitMs $waitBudget `
            -BaselineHandles $baselineWindowHandles `
            -MismatchedWindow ([ref]$mismatchedWindow)
        if ($openedWindow -ne [IntPtr]::Zero) {
            Complete-WindowResult `
                -Status 'ok' `
                -Message 'The endpoint window was opened through the controlled precision double-click and verified by exact title.' `
                -Method 'precision_double_click' `
                -Opened $true `
                -EndpointWindowFound $true
        }
        if ($mismatchedWindow -ne [IntPtr]::Zero) {
            $result.diagnostics.mismatchedWindowObserved = $true
            Complete-WindowResult `
                -Status 'window_not_found' `
                -Message 'A different endpoint window appeared after the precision double-click; the exact target title was not verified.'
        }
    }

    Complete-WindowResult `
        -Status 'window_not_found' `
        -Message 'No exact-title endpoint window appeared after all allowed controlled opening methods.'
} catch {
    $result.status = 'error'
    $result.message = 'The endpoint window worker failed safely without retrying an arbitrary operation.'
    $result.diagnostics.endpointWindowFound =
        (Find-ExactEndpointWindow -ExpectedTitle $result.deviceTitle) -ne [IntPtr]::Zero
    Write-FinalResult
}
