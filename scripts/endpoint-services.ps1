param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('endpoint_server_service', 'endpoint_client_request', 'endpoint_read_logs')]
    [string]$Action
)

$ErrorActionPreference = 'Stop'
try {
    [Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
} catch {
}
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$script:startedAt = [DateTime]::UtcNow
$script:secret = ''
$script:redactionApplied = $false
$script:maxLogLines = 200

function Read-WorkerPayload {
    $encoded = [Console]::In.ReadToEnd()
    if ([string]::IsNullOrWhiteSpace($encoded)) {
        throw 'Endpoint service input is empty.'
    }
    try {
        $bytes = [Convert]::FromBase64String($encoded.Trim())
        $json = [Text.Encoding]::UTF8.GetString($bytes)
    } catch {
        throw 'Endpoint service input is not valid Base64-UTF8.'
    }
    if ([string]::IsNullOrWhiteSpace($json)) {
        throw 'Endpoint service input is empty.'
    }
    return $json
}

function New-WindowEvidence {
    return [ordered]@{
        found = $false
        processId = $null
        processName = $null
        title = $null
        handle = $null
        visibleBefore = $false
        minimizedBefore = $false
        restored = $false
        visibleAfterRestore = $false
    }
}

function New-ServiceResult {
    return [ordered]@{
        status = 'error'
        action = 'server_service'
        deviceTitle = ''
        endpointRole = 'server'
        message = ''
        elapsedMs = 0
        window = New-WindowEvidence
        controls = [ordered]@{
            httpTab = $false
            ftpTab = $false
            startButton = $false
            stopButton = $false
            statusRegion = $false
        }
        service = 'http'
        requestedAction = 'start'
        tabSelected = $false
        beforeState = 'unknown'
        afterState = 'unknown'
        invoked = $false
        changed = $false
    }
}

function New-ClientRequestResult {
    return [ordered]@{
        status = 'error'
        action = 'client_request'
        deviceTitle = ''
        endpointRole = 'client'
        message = ''
        elapsedMs = 0
        window = New-WindowEvidence
        controls = [ordered]@{
            httpTab = $false
            ftpTab = $false
            hostInput = $false
            portInput = $false
            pathInput = $false
            usernameInput = $false
            passwordInput = $false
            remotePathInput = $false
            loginButton = $false
            listButton = $false
            getButton = $false
            requestButton = $false
            outputArea = $false
        }
        protocol = 'http'
        requestAction = 'request'
        tabSelected = $false
        loginInvoked = $false
        actionInvoked = $false
        output = ''
        outputLineCount = 0
        changed = $false
        credentials = $null
    }
}

function New-LogsResult {
    return [ordered]@{
        status = 'error'
        action = 'read_logs'
        deviceTitle = ''
        endpointRole = 'server'
        message = ''
        elapsedMs = 0
        window = New-WindowEvidence
        controls = [ordered]@{
            logTab = $false
            outputArea = $false
        }
        collectionSource = 'server_log_tab'
        tabSelected = $false
        lines = @()
        lineCount = 0
        truncated = $false
        redactionApplied = $false
    }
}

function Protect-SensitiveText {
    param([string]$Text)
    if ($null -eq $Text) {
        return ''
    }
    $before = $Text
    $Text = [regex]::Replace(
        $Text,
        '(?i)(authorization\s*:\s*(?:basic|bearer)\s+)\S+',
        '$1[REDACTED]'
    )
    $Text = [regex]::Replace(
        $Text,
        '(?i)(password|passwd|pwd|secret|token)(\s*[:=]\s*)(?:"[^"]*"|''[^'']*''|\S+)',
        '$1$2[REDACTED]'
    )
    $Text = [regex]::Replace(
        $Text,
        '(?i)(authorization)(\s*[:=]\s*)(?:"[^"]*"|''[^'']*''|\S+)',
        '$1$2[REDACTED]'
    )
    $Text = [regex]::Replace(
        $Text,
        '(?i)(ftp://[^/\s:@]+:)[^@\s/]+@',
        '$1[REDACTED]@'
    )
    if ($Text -cne $before) {
        $script:redactionApplied = $true
    }
    return $Text
}

function ConvertTo-SafeText {
    param([object]$Value)
    $text = if ($null -eq $Value) { '' } else { [string]$Value }
    if (-not [string]::IsNullOrEmpty($script:secret)) {
        $text = $text.Replace($script:secret, '[REDACTED]')
    }
    return $text
}

function Get-SafeOutputText {
    param([string]$Text, [int]$Limit = 8000)
    if ($null -eq $Text) {
        return ''
    }
    $safe = Protect-SensitiveText (ConvertTo-SafeText $Text)
    $safe = $safe.Replace("`r`n", "`n").Replace("`r", "`n").Trim()
    if ($safe.Length -gt $Limit) {
        $safe = $safe.Substring($safe.Length - $Limit)
    }
    return $safe
}

function Write-WorkerResult {
    param([object]$Result)
    $Result.elapsedMs = [int]([DateTime]::UtcNow - $script:startedAt).TotalMilliseconds
    $Result.message = ConvertTo-SafeText $Result.message
    if ($Result.action -eq 'client_request') {
        if ($Result.protocol -eq 'ftp') {
            $Result.credentials = [ordered]@{ password = '[REDACTED]' }
        } else {
            $Result.credentials = $null
        }
    }
    if ($Result.action -eq 'read_logs') {
        $Result.redactionApplied = [bool]$script:redactionApplied
    }
    $Result | ConvertTo-Json -Compress -Depth 8
}

if ($Action -ceq 'endpoint_server_service') {
    $result = New-ServiceResult
} elseif ($Action -ceq 'endpoint_client_request') {
    $result = New-ClientRequestResult
} elseif ($Action -ceq 'endpoint_read_logs') {
    $result = New-LogsResult
} else {
    throw 'Unsupported endpoint service action.'
}

try {
    $inputText = Read-WorkerPayload
    $request = $inputText | ConvertFrom-Json
    $actionName = [string]$request.action
    $params = $request.params
    if ($Action -ceq 'endpoint_client_request' -and $null -ne $params) {
        $requestedProtocol = [string]$params.protocol
        if ($requestedProtocol -in @('http', 'ftp')) {
            $result.protocol = $requestedProtocol
        }
        if ($result.protocol -eq 'ftp') {
            $requestedRequestAction = [string]$params.action
            if ($requestedRequestAction -in @('login', 'list', 'get')) {
                $result.requestAction = $requestedRequestAction
            }
        } else {
            $result.requestAction = 'request'
        }
    }
    if ($actionName -cne $Action) {
        throw 'Endpoint service action mismatch.'
    }

    if ($Action -ceq 'endpoint_server_service') {
        $result.service = [string]$params.service
        $result.requestedAction = [string]$params.action
    } elseif ($Action -ceq 'endpoint_client_request') {
        $result.protocol = [string]$params.protocol
        if ($result.protocol -eq 'ftp') {
            $result.requestAction = [string]$params.action
            $script:secret = [string]$params.password
        } else {
            $result.requestAction = 'request'
        }
    } elseif ($Action -ceq 'endpoint_read_logs') {
        $role = [string]$params.endpointRole
        $result.endpointRole = $role
        $result.collectionSource = if ($role -eq 'client') {
            'client_output'
        } else {
            'server_log_tab'
        }
    }

    $deviceTitle = [string]$params.deviceTitle
    $result.deviceTitle = $deviceTitle
    if ([string]::IsNullOrWhiteSpace($deviceTitle) -or
        $deviceTitle.Length -gt 128 -or
        $deviceTitle -match '[\x00-\x1F\x7F]') {
        throw 'Endpoint device title is invalid.'
    }
    $timeoutMs = [int]$params.timeoutMs
    if ($timeoutMs -lt 3000 -or $timeoutMs -gt 60000) {
        throw 'Endpoint timeout is outside the supported range.'
    }

    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class EnspEndpointServicesNative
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
    public static extern int GetDlgCtrlID(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetParent(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern int GetWindowLong(IntPtr hWnd, int index);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsWindowEnabled(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int command);

    [DllImport("user32.dll")]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint message, IntPtr wParam, StringBuilder lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint message, IntPtr wParam, string lParam);

    public static int GetClientWidthValue(IntPtr hWnd)
    {
        RECT rect;
        if (!GetClientRect(hWnd, out rect))
        {
            return 0;
        }
        return Math.Max(0, rect.Right - rect.Left);
    }

    public static int GetClientHeightValue(IntPtr hWnd)
    {
        RECT rect;
        if (!GetClientRect(hWnd, out rect))
        {
            return 0;
        }
        return Math.Max(0, rect.Bottom - rect.Top);
    }

    public static bool ClickControlPoint(IntPtr hWnd, int x, int y)
    {
        if (hWnd == IntPtr.Zero || !IsWindowVisible(hWnd) || !IsWindowEnabled(hWnd))
        {
            return false;
        }
        IntPtr position = (IntPtr)((y << 16) | (x & 0xFFFF));
        // Background control messages only; no foreground cursor or synthetic input API.
        SendMessage(hWnd, 0x0201, (IntPtr)1, position);
        SendMessage(hWnd, 0x0202, IntPtr.Zero, position);
        return true;
    }

    public static int GetTabCountValue(IntPtr hWnd)
    {
        return (int)SendMessage(hWnd, 0x1304, IntPtr.Zero, IntPtr.Zero).ToInt64();
    }

    public static int GetTabSelectedIndexValue(IntPtr hWnd)
    {
        return (int)SendMessage(hWnd, 0x130B, IntPtr.Zero, IntPtr.Zero).ToInt64();
    }

    public static int GetListBoxCountValue(IntPtr hWnd)
    {
        return (int)SendMessage(hWnd, 0x018B, IntPtr.Zero, IntPtr.Zero).ToInt64();
    }

    public static int GetListBoxItemHeightValue(IntPtr hWnd)
    {
        int height = (int)SendMessage(hWnd, 0x01A1, IntPtr.Zero, IntPtr.Zero).ToInt64();
        if (height < 8)
        {
            return 18;
        }
        return Math.Min(height, 64);
    }

    public static string GetWindowTextValue(IntPtr hWnd)
    {
        var text = new StringBuilder(1024);
        GetWindowText(hWnd, text, text.Capacity);
        return text.ToString();
    }

    public static string GetClassNameValue(IntPtr hWnd)
    {
        var text = new StringBuilder(256);
        GetClassName(hWnd, text, text.Capacity);
        return text.ToString();
    }

    public static string GetControlText(IntPtr hWnd)
    {
        int length = (int)SendMessage(hWnd, 0x000E, IntPtr.Zero, IntPtr.Zero).ToInt64();
        if (length <= 0)
        {
            return GetWindowTextValue(hWnd);
        }
        var text = new StringBuilder(length + 2);
        SendMessage(hWnd, 0x000D, (IntPtr)text.Capacity, text);
        return text.ToString();
    }

    public static bool SendButtonClick(IntPtr hWnd)
    {
        if (hWnd == IntPtr.Zero || !IsWindowEnabled(hWnd))
        {
            return false;
        }
        // BM_CLICK is a fixed, pointer-free control message.
        SendMessage(hWnd, 0x00F5, IntPtr.Zero, IntPtr.Zero);
        return true;
    }

    public static bool SetControlText(IntPtr hWnd, string value)
    {
        if (hWnd == IntPtr.Zero || !IsWindowEnabled(hWnd))
        {
            return false;
        }
        // WM_SETTEXT is a pointer-free configured-control message.
        SendMessage(hWnd, 0x000C, IntPtr.Zero, value);
        return true;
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
                !string.Equals(GetWindowTextValue(hWnd), title, StringComparison.Ordinal))
            {
                return true;
            }
            bool visible = IsWindowVisible(hWnd);
            bool dialog = string.Equals(
                GetClassNameValue(hWnd),
                "#32770",
                StringComparison.OrdinalIgnoreCase
            );
            RECT rect;
            bool sized =
                GetWindowRect(hWnd, out rect) &&
                rect.Right - rect.Left >= 200 &&
                rect.Bottom - rect.Top >= 150;
            if (dialog && sized && visible)
            {
                visibleDialog = hWnd;
                visibleDialogOwner = windowOwner;
                return false;
            }
            if (dialog && sized && hiddenDialog == IntPtr.Zero)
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
}
'@

    $processIds = @(
        Get-Process -Name 'eNSP_Client', 'eNSP_PCServer', 'eNSP_PCClient' -ErrorAction SilentlyContinue |
            ForEach-Object { [uint32]$_.Id }
    )
    if ($processIds.Count -eq 0) {
        $result.status = 'window_not_found'
        $result.message = 'No eNSP process is available for GUI automation.'
        Write-WorkerResult $result
        exit 0
    }

    [uint32]$windowProcessId = 0
    $window = [EnspEndpointServicesNative]::FindTopWindow(
        $processIds,
        $deviceTitle,
        [ref]$windowProcessId
    )
    if ($window -eq [IntPtr]::Zero) {
        $result.status = 'window_not_found'
        $result.message = 'No exact-title eNSP endpoint window was found.'
        Write-WorkerResult $result
        exit 0
    }

    $processName = ''
    try {
        $processName = (Get-Process -Id $windowProcessId -ErrorAction Stop).ProcessName
    } catch {
        $processName = 'unknown'
    }
    $visibleBefore = [EnspEndpointServicesNative]::IsWindowVisible($window)
    $minimizedBefore = [EnspEndpointServicesNative]::IsIconic($window)
    if ($minimizedBefore) {
        [void][EnspEndpointServicesNative]::ShowWindow($window, 9)
    } elseif (-not $visibleBefore) {
        [void][EnspEndpointServicesNative]::ShowWindow($window, 5)
    }
    Start-Sleep -Milliseconds 150
    $visibleAfterRestore = [EnspEndpointServicesNative]::IsWindowVisible($window)
    $result.window = [ordered]@{
        found = $true
        processId = [int]$windowProcessId
        processName = $processName
        title = [EnspEndpointServicesNative]::GetWindowTextValue($window)
        handle = $window.ToInt64().ToString('X')
        visibleBefore = $visibleBefore
        minimizedBefore = $minimizedBefore
        restored = (-not $visibleBefore) -or $minimizedBefore
        visibleAfterRestore = $visibleAfterRestore
    }
    if (-not $visibleAfterRestore) {
        $result.status = 'gui_unsupported'
        $result.message = 'The endpoint window could not be restored to a visible state.'
        Write-WorkerResult $result
        exit 0
    }

    function Get-UiaDescendants {
        param([System.Windows.Automation.AutomationElement]$Root)
        return $Root.FindAll(
            [System.Windows.Automation.TreeScope]::Descendants,
            [System.Windows.Automation.Condition]::TrueCondition
        )
    }

    function Test-NamePatterns {
        param([string]$Text, [string[]]$Patterns)
        if ([string]::IsNullOrWhiteSpace($Text)) {
            return $false
        }
        foreach ($pattern in $Patterns) {
            if ($Text -imatch $pattern) {
                return $true
            }
        }
        return $false
    }

    function Get-EndpointChildren {
        return [EnspEndpointServicesNative]::GetChildren($window)
    }

    function Find-NativeControlHandle {
        param(
            [int]$Id = 0,
            [string[]]$Classes = @(),
            [switch]$VisibleOnly,
            [switch]$EnabledOnly
        )
        foreach ($child in Get-EndpointChildren) {
            if ($Id -gt 0 -and
                [EnspEndpointServicesNative]::GetDlgCtrlID($child) -ne $Id) {
                continue
            }
            if ($Classes.Count -gt 0 -and
                $Classes -notcontains [EnspEndpointServicesNative]::GetClassNameValue($child)) {
                continue
            }
            if ($VisibleOnly -and
                -not [EnspEndpointServicesNative]::IsWindowVisible($child)) {
                continue
            }
            if ($EnabledOnly -and
                -not [EnspEndpointServicesNative]::IsWindowEnabled($child)) {
                continue
            }
            return $child
        }
        return [IntPtr]::Zero
    }

    function Find-VisibleButtonHandle {
        param([string[]]$Patterns)
        foreach ($child in Get-EndpointChildren) {
            if ([EnspEndpointServicesNative]::GetClassNameValue($child) -ine 'Button' -or
                -not [EnspEndpointServicesNative]::IsWindowVisible($child)) {
                continue
            }
            $text = ([EnspEndpointServicesNative]::GetControlText($child)).Trim()
            if (Test-NamePatterns -Text $text -Patterns $Patterns) {
                return $child
            }
        }
        return [IntPtr]::Zero
    }

    function Test-VisibleButtonIdText {
        param([int]$Id, [string[]]$Patterns)
        foreach ($child in Get-EndpointChildren) {
            if ([EnspEndpointServicesNative]::GetClassNameValue($child) -ine 'Button' -or
                -not [EnspEndpointServicesNative]::IsWindowVisible($child) -or
                [EnspEndpointServicesNative]::GetDlgCtrlID($child) -ne $Id) {
                continue
            }
            $text = ([EnspEndpointServicesNative]::GetControlText($child)).Trim()
            if (Test-NamePatterns -Text $text -Patterns $Patterns) {
                return $true
            }
        }
        return $false
    }

    function Get-AutomationElementFromHandle {
        param([IntPtr]$Handle)
        if ($Handle -eq [IntPtr]::Zero) {
            return $null
        }
        try {
            return [System.Windows.Automation.AutomationElement]::FromHandle($Handle)
        } catch {
            return $null
        }
    }

    function Find-UiaElement {
        param(
            [System.Windows.Automation.AutomationElement]$Root,
            [string[]]$Patterns,
            [System.Windows.Automation.ControlType[]]$ControlTypes,
            [switch]$EnabledOnly
        )
        $all = Get-UiaDescendants $Root
        for ($index = 0; $index -lt $all.Count; $index++) {
            $element = $all.Item($index)
            if ($null -eq $element) {
                continue
            }
            try {
                $current = $element.Current
                if ($current.IsOffscreen -or
                    ($ControlTypes.Count -gt 0 -and
                        $ControlTypes -notcontains $current.ControlType)) {
                    continue
                }
                if ($EnabledOnly -and -not $current.IsEnabled) {
                    continue
                }
                $text = @(
                    [string]$current.Name,
                    [string]$current.AutomationId,
                    [string]$current.HelpText
                )
                $matched = $false
                foreach ($entry in $text) {
                    if (Test-NamePatterns -Text $entry -Patterns $Patterns) {
                        $matched = $true
                        break
                    }
                }
                if ($matched) {
                    return $element
                }
            } catch {
                continue
            }
        }
        return $null
    }

    function Get-RectMetrics {
        param([System.Windows.Automation.AutomationElement]$Element)
        $rect = $Element.Current.BoundingRectangle
        if ($rect.IsEmpty -or
            $rect.Width -lt 0 -or
            $rect.Height -lt 0 -or
            $rect.Width -gt 10000 -or
            $rect.Height -gt 10000) {
            return $null
        }
        return [pscustomobject]@{
            left = [double]$rect.Left
            top = [double]$rect.Top
            right = [double]$rect.Right
            bottom = [double]$rect.Bottom
            width = [double]$rect.Width
            height = [double]$rect.Height
        }
    }

    function Get-ElementDistance {
        param([object]$Label, [object]$Candidate)
        if ($null -eq $Label -or $null -eq $Candidate) {
            return [double]::PositiveInfinity
        }
        $labelCenterY = ($Label.top + $Label.bottom) / 2.0
        $candidateCenterY = ($Candidate.top + $Candidate.bottom) / 2.0
        $labelCenterX = ($Label.left + $Label.right) / 2.0
        $candidateCenterX = ($Candidate.left + $Candidate.right) / 2.0
        $rowTolerance = [Math]::Max(18.0, [Math]::Max($Label.height, $Candidate.height))
        $horizontalGap = $Candidate.left - $Label.right
        if ([Math]::Abs($candidateCenterY - $labelCenterY) -le $rowTolerance -and
            $horizontalGap -ge -4 -and $horizontalGap -le 280) {
            return [Math]::Abs($horizontalGap) + [Math]::Abs($candidateCenterY - $labelCenterY)
        }
        $verticalGap = $Candidate.top - $Label.bottom
        if ($verticalGap -ge -4 -and
            $verticalGap -le 100 -and
            [Math]::Abs($candidateCenterX - $labelCenterX) -le 180) {
            return 500.0 + [Math]::Abs($verticalGap) + [Math]::Abs($candidateCenterX - $labelCenterX)
        }
        return [double]::PositiveInfinity
    }

    function Find-UiaInput {
        param(
            [System.Windows.Automation.AutomationElement]$Root,
            [string[]]$Patterns,
            [switch]$AllowPassword
        )
        $types = @(
            [System.Windows.Automation.ControlType]::Edit,
            [System.Windows.Automation.ControlType]::ComboBox,
            [System.Windows.Automation.ControlType]::Spinner
        )
        $all = Get-UiaDescendants $Root
        for ($index = 0; $index -lt $all.Count; $index++) {
            $element = $all.Item($index)
            if ($null -eq $element) {
                continue
            }
            try {
                $current = $element.Current
                if ($current.IsOffscreen -or
                    -not $current.IsEnabled -or
                    $types -notcontains $current.ControlType -or
                    ((-not $AllowPassword) -and $current.IsPassword)) {
                    continue
                }
                $text = @(
                    [string]$current.Name,
                    [string]$current.AutomationId,
                    [string]$current.HelpText
                )
                foreach ($entry in $text) {
                    if (Test-NamePatterns -Text $entry -Patterns $Patterns) {
                        return $element
                    }
                }
            } catch {
                continue
            }
        }

        for ($labelIndex = 0; $labelIndex -lt $all.Count; $labelIndex++) {
            $label = $all.Item($labelIndex)
            if ($null -eq $label) {
                continue
            }
            try {
                if ($label.Current.IsOffscreen -or
                    $label.Current.ControlType -ne
                        [System.Windows.Automation.ControlType]::Text -or
                    -not (Test-NamePatterns -Text ([string]$label.Current.Name) -Patterns $Patterns)) {
                    continue
                }
            } catch {
                continue
            }
            $labelMetrics = Get-RectMetrics $label
            $bestCandidate = $null
            [double]$bestDistance = [double]::PositiveInfinity
            for ($candidateIndex = 0; $candidateIndex -lt $all.Count; $candidateIndex++) {
                $candidate = $all.Item($candidateIndex)
                if ($null -eq $candidate) {
                    continue
                }
                try {
                    $current = $candidate.Current
                    if ($current.IsOffscreen -or
                        -not $current.IsEnabled -or
                        $types -notcontains $current.ControlType -or
                        ((-not $AllowPassword) -and $current.IsPassword)) {
                        continue
                    }
                    $labeledBy = $current.LabeledBy
                    if ($null -ne $labeledBy -and $labeledBy.Equals($label)) {
                        return $candidate
                    }
                    $candidateMetrics = Get-RectMetrics $candidate
                    if ($null -ne $labelMetrics -and $null -ne $candidateMetrics) {
                        $distance = Get-ElementDistance $labelMetrics $candidateMetrics
                        if ($distance -lt $bestDistance) {
                            $bestCandidate = $candidate
                            $bestDistance = $distance
                        }
                    }
                } catch {
                    continue
                }
            }
            if ($null -ne $bestCandidate) {
                return $bestCandidate
            }
        }
        return $null
    }

    function Set-UiaElementValue {
        param(
            [System.Windows.Automation.AutomationElement]$Element,
            [string]$Value
        )
        if ($null -eq $Element) {
            return $false
        }
        try {
            $patternObject = $null
            if ($Element.TryGetCurrentPattern(
                [System.Windows.Automation.ValuePattern]::Pattern,
                [ref]$patternObject
            )) {
                $pattern = [System.Windows.Automation.ValuePattern]$patternObject
                $pattern.SetValue($Value)
                return $true
            }
        } catch {
            $patternObject = $null
        }
        try {
            $handleValue = [int]$Element.Current.NativeWindowHandle
            if ($handleValue -ne 0) {
                return [EnspEndpointServicesNative]::SetControlText(
                    [IntPtr]$handleValue,
                    $Value
                )
            }
        } catch {
            return $false
        }
        return $false
    }

    function Invoke-UiaElement {
        param([System.Windows.Automation.AutomationElement]$Element)
        if ($null -eq $Element) {
            return $false
        }
        try {
            $patternObject = $null
            if ($Element.TryGetCurrentPattern(
                [System.Windows.Automation.InvokePattern]::Pattern,
                [ref]$patternObject
            )) {
                $pattern = [System.Windows.Automation.InvokePattern]$patternObject
                $pattern.Invoke()
                return $true
            }
        } catch {
            $patternObject = $null
        }
        try {
            $handleValue = [int]$Element.Current.NativeWindowHandle
            if ($handleValue -ne 0) {
                return [EnspEndpointServicesNative]::SendButtonClick([IntPtr]$handleValue)
            }
        } catch {
            return $false
        }
        return $false
    }

    function Select-UiaSelectionByPatterns {
        param(
            [System.Windows.Automation.AutomationElement]$Root,
            [string[]]$Patterns,
            [System.Windows.Automation.ControlType[]]$ControlTypes = @()
        )
        $allowedTypes = if ($ControlTypes.Count -gt 0) {
            $ControlTypes
        } else {
            @(
                [System.Windows.Automation.ControlType]::TabItem,
                [System.Windows.Automation.ControlType]::ListItem,
                [System.Windows.Automation.ControlType]::RadioButton
            )
        }
        $all = Get-UiaDescendants $Root
        for ($index = 0; $index -lt $all.Count; $index++) {
            $element = $all.Item($index)
            if ($null -eq $element) {
                continue
            }
            try {
                $current = $element.Current
                if ($current.IsOffscreen -or
                    $allowedTypes -notcontains $current.ControlType -or
                    -not (Test-NamePatterns -Text ([string]$current.Name) -Patterns $Patterns)) {
                    continue
                }
                $patternObject = $null
                if ($element.TryGetCurrentPattern(
                    [System.Windows.Automation.SelectionItemPattern]::Pattern,
                    [ref]$patternObject
                )) {
                    $pattern = [System.Windows.Automation.SelectionItemPattern]$patternObject
                    $pattern.Select()
                    Start-Sleep -Milliseconds 180
                    return $true
                }
            } catch {
                continue
            }
        }
        return $false
    }

    function Select-UiaTabByPatterns {
        param(
            [System.Windows.Automation.AutomationElement]$Root,
            [string[]]$Patterns
        )
        return (Select-UiaSelectionByPatterns -Root $Root -Patterns $Patterns -ControlTypes @(
            [System.Windows.Automation.ControlType]::TabItem
        ))
    }

    function Get-UiaSelectedNames {
        param([System.Windows.Automation.AutomationElement]$Root)
        $names = New-Object System.Collections.Generic.List[string]
        $types = @(
            [System.Windows.Automation.ControlType]::TabItem,
            [System.Windows.Automation.ControlType]::ListItem,
            [System.Windows.Automation.ControlType]::RadioButton
        )
        $all = Get-UiaDescendants $Root
        for ($index = 0; $index -lt $all.Count; $index++) {
            $element = $all.Item($index)
            if ($null -eq $element) {
                continue
            }
            try {
                if ($types -notcontains $element.Current.ControlType) {
                    continue
                }
                $patternObject = $null
                if (-not $element.TryGetCurrentPattern(
                    [System.Windows.Automation.SelectionItemPattern]::Pattern,
                    [ref]$patternObject
                )) {
                    continue
                }
                $pattern = [System.Windows.Automation.SelectionItemPattern]$patternObject
                if ($pattern.Current.IsSelected) {
                    $name = ([string]$element.Current.Name).Trim()
                    if (-not [string]::IsNullOrWhiteSpace($name)) {
                        $names.Add($name)
                    }
                }
            } catch {
                continue
            }
        }
        return $names.ToArray()
    }

    function Get-SelectedTabName {
        param([System.Windows.Automation.AutomationElement]$Root)
        return ((Get-UiaSelectedNames $Root) -join "`n")
    }

    $root = [System.Windows.Automation.AutomationElement]::FromHandle($window)

    function Get-HostPatterns {
        return @(
            '(?i)^(?:Host|Hostname|Server Address|Server IP|Server IP Address|IP Address|Address)\s*:?$',
            '^(?:\u670d\u52a1\u5668\u5730\u5740|\u670d\u52a1\u5668IP|\u4e3b\u673a\u5730\u5740|\u5730\u5740)\s*:?$'
        )
    }

    function Get-PortPatterns {
        return @(
            '(?i)^(?:Port|Server Port|Port Number)\s*:?$',
            '^(?:\u7aef\u53e3|\u670d\u52a1\u5668\u7aef\u53e3)\s*:?$'
        )
    }

    function Get-PathPatterns {
        return @(
            '(?i)^(?:URL|Request URL|Path|Request Path|File Path|Request File|Resource Path|File Name)\s*:?$',
            '^(?:URL\u5730\u5740|\u8def\u5f84|\u8bf7\u6c42\u8def\u5f84|\u6587\u4ef6\u8def\u5f84)\s*:?$'
        )
    }

    function Get-UsernamePatterns {
        return @(
            '(?i)^(?:User|Username|User Name|Login Name)\s*:?$',
            '^(?:\u7528\u6237|\u7528\u6237\u540d|\u767b\u5f55\u540d)\s*:?$'
        )
    }

    function Get-PasswordPatterns {
        return @(
            '(?i)^(?:Password|Passwd)\s*:?$',
            '^(?:\u5bc6\u7801|\u53e3\u4ee4)\s*:?$'
        )
    }

    function Get-RemotePathPatterns {
        return @(
            '(?i)^(?:Remote File|Remote Path|Remote Filename|Filename|File Name)\s*:?$',
            '^(?:\u8fdc\u7a0b\u6587\u4ef6|\u8fdc\u7a0b\u8def\u5f84|\u6587\u4ef6\u540d)\s*:?$'
        )
    }

    function Get-StopPatterns {
        return @(
            '(?i)^Stop(?:\s+(?:Service|Server))?$',
            '^\u505c\u6b62(?:\u670d\u52a1|\u670d\u52a1\u5668)?$'
        )
    }

    function Get-StartPatterns {
        return @(
            '(?i)^Start(?:\s+(?:Service|Server))?$',
            '^\u542f\u52a8(?:\u670d\u52a1|\u670d\u52a1\u5668)?$'
        )
    }

    function Get-RequestPatterns {
        return @(
            '(?i)^(?:Request|Send|Run|Go|HTTP Request|Request Resource)$',
            '^(?:\u8bf7\u6c42|\u53d1\u9001)$'
        )
    }

    function Get-LoginPatterns {
        return @(
            '(?i)^(?:Login|Log In|Connect)$',
            '^(?:\u767b\u5f55|\u8fde\u63a5)$'
        )
    }

    function Get-ListPatterns {
        return @(
            '(?i)^(?:List|Dir|Directory)$',
            '^(?:\u5217\u8868|\u76ee\u5f55)$'
        )
    }

    function Get-GetPatterns {
        return @(
            '(?i)^(?:Get|Download|<<)$',
            '^(?:\u83b7\u53d6|\u4e0b\u8f7d)$'
        )
    }

    function Get-ServerInfoTabPatterns {
        return @(
            '(?i)^(?:Server(?:\s+(?:Information|Info))?|ServerInfo)$',
            '^\u670d\u52a1\u5668\u4fe1\u606f$'
        )
    }

    function Get-ClientInfoTabPatterns {
        return @(
            '(?i)^(?:Client(?:\s+(?:Information|Info))?|ClientInfo)$',
            '^\u5ba2\u6237\u7aef(?:\u4fe1\u606f)?$'
        )
    }

    function Get-LogTabPatterns {
        return @(
            '(?i)^Logs?(?:\s+(?:Information|Info))?$',
            '^\u65e5\u5fd7$',
            '^\u65e5\u5fd7\u4fe1\u606f$',
            '^\u7cfb\u7edf\u65e5\u5fd7$',
            '^\u4e8b\u4ef6\u65e5\u5fd7$'
        )
    }

    function Get-ServiceProtocolPatterns {
        param([string]$Service)
        if ($Service -eq 'http') {
            return @(
                '(?i)^HTTP(?:\s*(?:Server|Service))?$',
                '(?i)HTTP.*(?:Server|Service)',
                '^HTTP\u670d\u52a1\u5668$'
            )
        }
        return @(
            '(?i)^FTP(?:\s*(?:Server|Service))?$',
            '(?i)FTP.*(?:Server|Service)',
            '^FTP\u670d\u52a1\u5668$'
        )
    }

    function Get-ClientProtocolPatterns {
        param([string]$Protocol)
        if ($Protocol -eq 'http') {
            return @(
                '(?i)^HTTP(?:\s*Client)?$',
                '(?i)HTTP.*Client',
                '^HTTP\u5ba2\u6237\u7aef$'
            )
        }
        return @(
            '(?i)^FTP(?:\s*Client)?$',
            '(?i)FTP.*Client',
            '^FTP\u5ba2\u6237\u7aef$'
        )
    }

    function Get-ServiceSubPagePatterns {
        return @(
            '(?i)^Service$',
            '^\u670d\u52a1$'
        )
    }

    function Get-TopTabControlHandle {
        foreach ($child in Get-EndpointChildren) {
            if ([EnspEndpointServicesNative]::GetParent($child) -eq $window -and
                [EnspEndpointServicesNative]::GetClassNameValue($child) -ieq
                    'SysTabControl32') {
                return $child
            }
        }
        return [IntPtr]::Zero
    }

    function Get-TopTabClickPoints {
        param(
            [IntPtr]$Tab,
            [int]$TabCount
        )
        $points = New-Object System.Collections.Generic.List[object]
        $seen = New-Object System.Collections.Generic.List[string]
        $width = [EnspEndpointServicesNative]::GetClientWidthValue($Tab)
        $height = [EnspEndpointServicesNative]::GetClientHeightValue($Tab)
        if ($width -le 0 -or $height -le 0) {
            return @()
        }
        $y = [Math]::Min(12, [Math]::Max(0, $height - 1))
        $addPoint = {
            param([int]$X, [int]$Y)
            if ($X -lt 1 -or $X -ge $width -or $Y -lt 0 -or $Y -ge $height) {
                return
            }
            $key = "$X,$Y"
            if (-not $seen.Contains($key)) {
                $seen.Add($key)
                $points.Add([pscustomobject]@{ x = $X; y = $Y })
            }
        }
        if ($TabCount -gt 0) {
            for ($index = 0; $index -lt $TabCount; $index++) {
                $x = [int][Math]::Floor((($index + 0.5) * $width) / $TabCount)
                & $addPoint $x $y
            }
        }
        if ($width -gt 184 -and $height -gt 12) {
            & $addPoint 184 12
        }
        $step = [int][Math]::Floor($width / 24)
        if ($step -lt 16) {
            $step = 16
        } elseif ($step -gt 40) {
            $step = 40
        }
        for ($x = $step; $x -lt $width; $x += $step) {
            & $addPoint $x $y
        }
        return $points.ToArray()
    }

    function Select-TopTabByPatterns {
        param(
            [string[]]$Patterns,
            [scriptblock]$PageReady
        )
        if ($null -ne $PageReady -and (& $PageReady)) {
            return $true
        }
        if (Select-UiaTabByPatterns -Root $root -Patterns $Patterns) {
            Start-Sleep -Milliseconds 220
            if ($null -eq $PageReady -or (& $PageReady)) {
                return $true
            }
        }
        $tab = Get-TopTabControlHandle
        if ($tab -eq [IntPtr]::Zero) {
            return $false
        }
        $tabCount = [EnspEndpointServicesNative]::GetTabCountValue($tab)
        foreach ($point in (Get-TopTabClickPoints -Tab $tab -TabCount $tabCount)) {
            if (-not [EnspEndpointServicesNative]::ClickControlPoint(
                $tab,
                [int]$point.x,
                [int]$point.y
            )) {
                continue
            }
            Start-Sleep -Milliseconds 150
            if ($null -eq $PageReady -or (& $PageReady)) {
                return $true
            }
        }
        return $false
    }

    function Test-InfoPageReady {
        return (Find-NativeControlHandle -Id 163 -Classes @('ListBox') -VisibleOnly) -ne
            [IntPtr]::Zero
    }

    function Test-LogsPageReady {
        return (Find-NativeControlHandle -Id 3010 -Classes @(
            'RichEdit20A',
            'RichEdit20W',
            'RICHEDIT50W'
        ) -VisibleOnly) -ne [IntPtr]::Zero
    }

    function Select-ListBoxItemByScan {
        param(
            [int]$ListId,
            [scriptblock]$SelectedCheck,
            [object]$CheckArgument = $null
        )
        $list = Find-NativeControlHandle -Id $ListId -Classes @('ListBox') -VisibleOnly
        if ($list -eq [IntPtr]::Zero) {
            return $false
        }
        $count = [EnspEndpointServicesNative]::GetListBoxCountValue($list)
        $width = [EnspEndpointServicesNative]::GetClientWidthValue($list)
        if ($count -le 0 -or $width -le 0) {
            return $false
        }
        $itemHeight = [EnspEndpointServicesNative]::GetListBoxItemHeightValue($list)
        $x = [Math]::Min(12, [Math]::Max(2, [int][Math]::Floor($width / 2)))
        for ($index = 0; $index -lt $count; $index++) {
            $y = ($index * $itemHeight) + [int][Math]::Floor($itemHeight / 2)
            if (-not [EnspEndpointServicesNative]::ClickControlPoint($list, $x, $y)) {
                continue
            }
            Start-Sleep -Milliseconds 180
            if (& $SelectedCheck $CheckArgument) {
                return $true
            }
        }
        return $false
    }

    function Get-UiaVisibleText {
        param(
            [System.Windows.Automation.AutomationElement]$AutomationRoot,
            [System.Windows.Automation.ControlType[]]$ControlTypes
        )
        $values = New-Object System.Collections.Generic.List[string]
        $all = Get-UiaDescendants $AutomationRoot
        for ($index = 0; $index -lt $all.Count; $index++) {
            $element = $all.Item($index)
            if ($null -eq $element) {
                continue
            }
            try {
                if ($element.Current.IsOffscreen -or
                    $ControlTypes -notcontains $element.Current.ControlType) {
                    continue
                }
                $name = ([string]$element.Current.Name).Trim()
                if (-not [string]::IsNullOrWhiteSpace($name)) {
                    $values.Add($name)
                }
            } catch {
                continue
            }
        }
        return ($values.ToArray() -join "`n")
    }

    function Test-VisibleServiceControls {
        param([string]$Service)
        $ids = if ($Service -eq 'http') {
            @(3010, 3007, 3012)
        } else {
            @(1010, 1006, 1015)
        }
        foreach ($id in $ids) {
            if ((Find-NativeControlHandle -Id $id -Classes @('Button') -VisibleOnly) -ne
                [IntPtr]::Zero) {
                return $true
            }
        }
        return $false
    }

    function Test-ServicePage {
        param([string]$Service)
        $selected = Get-SelectedTabName $root
        foreach ($pattern in (Get-ServiceProtocolPatterns $Service)) {
            if ($selected -imatch $pattern) {
                return $true
            }
        }
        if (Test-VisibleServiceControls -Service $Service) {
            return $true
        }
        if ($Service -eq 'http') {
            if (Test-VisibleButtonIdText -Id 3010 -Patterns (Get-ServiceSubPagePatterns)) {
                return $true
            }
        } else {
            if (Test-VisibleButtonIdText -Id 1010 -Patterns (Get-ServiceSubPagePatterns)) {
                return $true
            }
        }
        $text = Get-UiaVisibleText -AutomationRoot $root -ControlTypes @(
            [System.Windows.Automation.ControlType]::Text,
            [System.Windows.Automation.ControlType]::StatusBar
        )
        return (Test-NamePatterns -Text $text -Patterns (Get-ServiceProtocolPatterns $Service))
    }

    function Select-ServiceTab {
        param([string]$Service)
        if (-not (Select-TopTabByPatterns -Patterns (Get-ServerInfoTabPatterns) -PageReady {
            Test-InfoPageReady
        })) {
            return $false
        }
        if (Test-ServicePage -Service $Service) {
            return $true
        }
        if (Select-UiaSelectionByPatterns -Root $root -Patterns (
            Get-ServiceProtocolPatterns $Service
        )) {
            Start-Sleep -Milliseconds 220
            if (Test-ServicePage -Service $Service) {
                return $true
            }
        }
        if (Select-ListBoxItemByScan -ListId 163 -SelectedCheck {
            param($RequestedService)
            Test-ServicePage -Service $RequestedService
        } -CheckArgument $Service) {
            return (Test-ServicePage -Service $Service)
        }
        return (Test-ServicePage -Service $Service)
    }

    function Read-ServiceState {
        $startHandle = Find-VisibleButtonHandle -Patterns (Get-StartPatterns)
        $stopHandle = Find-VisibleButtonHandle -Patterns (Get-StopPatterns)
        $startButton = if ($startHandle -ne [IntPtr]::Zero) {
            Get-AutomationElementFromHandle $startHandle
        } else {
            Find-UiaElement -Root $root -Patterns (Get-StartPatterns) -ControlTypes @(
                [System.Windows.Automation.ControlType]::Button
            )
        }
        $stopButton = if ($stopHandle -ne [IntPtr]::Zero) {
            Get-AutomationElementFromHandle $stopHandle
        } else {
            Find-UiaElement -Root $root -Patterns (Get-StopPatterns) -ControlTypes @(
                [System.Windows.Automation.ControlType]::Button
            )
        }
        $startEnabled = $false
        $stopEnabled = $false
        if ($startHandle -ne [IntPtr]::Zero) {
            $startEnabled = [bool][EnspEndpointServicesNative]::IsWindowEnabled($startHandle)
        } elseif ($null -ne $startButton) {
            $startEnabled = [bool]$startButton.Current.IsEnabled
        }
        if ($stopHandle -ne [IntPtr]::Zero) {
            $stopEnabled = [bool][EnspEndpointServicesNative]::IsWindowEnabled($stopHandle)
        } elseif ($null -ne $stopButton) {
            $stopEnabled = [bool]$stopButton.Current.IsEnabled
        }
        $text = Get-UiaVisibleText -AutomationRoot $root -ControlTypes @(
            [System.Windows.Automation.ControlType]::Text,
            [System.Windows.Automation.ControlType]::StatusBar
        )
        $nativeText = New-Object System.Collections.Generic.List[string]
        foreach ($child in Get-EndpointChildren) {
            if (-not [EnspEndpointServicesNative]::IsWindowVisible($child)) {
                continue
            }
            $className = [EnspEndpointServicesNative]::GetClassNameValue($child)
            if ($className -notin @('Static', 'StatusBar')) {
                continue
            }
            $value = ([EnspEndpointServicesNative]::GetControlText($child)).Trim()
            if (-not [string]::IsNullOrWhiteSpace($value)) {
                $nativeText.Add($value)
            }
        }
        if ($nativeText.Count -gt 0) {
            $text = $text + "`n" + ($nativeText.ToArray() -join "`n")
        }
        $state = 'unknown'
        if ($text -imatch '(?im)\b(?:Stopped|Not Running|Closed)\b' -or
            $text -imatch '(?:\u5df2\u505c\u6b62|\u672a\u8fd0\u884c)') {
            $state = 'stopped'
        } elseif ($text -imatch '(?im)\b(?:Running|Started|Active)\b' -or
            $text -imatch '(?:\u5df2\u542f\u52a8|\u8fd0\u884c\u4e2d)') {
            $state = 'running'
        }
        if ($state -eq 'unknown') {
            if ($stopEnabled -and -not $startEnabled) {
                $state = 'running'
            } elseif ($startEnabled -and -not $stopEnabled) {
                $state = 'stopped'
            }
        }
        return [pscustomobject]@{
            state = $state
            startButton = $startButton
            stopButton = $stopButton
            startEnabled = $startEnabled
            stopEnabled = $stopEnabled
            statusRegion = -not [string]::IsNullOrWhiteSpace($text)
            startHandle = $startHandle
            stopHandle = $stopHandle
        }
    }

    function Ensure-ServiceView {
        $state = Read-ServiceState
        if ($state.startHandle -ne [IntPtr]::Zero -or
            $state.stopHandle -ne [IntPtr]::Zero) {
            return $state
        }
        $serviceButton = Find-VisibleButtonHandle -Patterns (Get-ServiceSubPagePatterns)
        if ($serviceButton -ne [IntPtr]::Zero) {
            [void][EnspEndpointServicesNative]::SendButtonClick($serviceButton)
            Start-Sleep -Milliseconds 220
        }
        return Read-ServiceState
    }

    function Get-OutputArea {
        param(
            [int[]]$PreferredIds = @(),
            [string[]]$PreferredClasses = @()
        )
        foreach ($preferredId in $PreferredIds) {
            $handle = Find-NativeControlHandle -Id $preferredId `
                -Classes $PreferredClasses -VisibleOnly
            if ($handle -eq [IntPtr]::Zero) {
                continue
            }
            $element = Get-AutomationElementFromHandle $handle
            if ($null -eq $element) {
                continue
            }
            return [pscustomobject]@{
                element = $element
                kind = [EnspEndpointServicesNative]::GetClassNameValue($handle)
                area = 0
                handle = $handle
            }
        }
        $candidates = @(
            [System.Windows.Automation.ControlType]::Document,
            [System.Windows.Automation.ControlType]::List,
            [System.Windows.Automation.ControlType]::DataGrid,
            [System.Windows.Automation.ControlType]::Edit
        )
        $fieldPatterns = @(Get-HostPatterns) +
            @(Get-PortPatterns) +
            @(Get-PathPatterns) +
            @(Get-UsernamePatterns) +
            @(Get-PasswordPatterns) +
            @(Get-RemotePathPatterns)
        $all = Get-UiaDescendants $root
        $best = $null
        [double]$bestScore = -1
        for ($index = 0; $index -lt $all.Count; $index++) {
            $element = $all.Item($index)
            if ($null -eq $element) {
                continue
            }
            try {
                $current = $element.Current
                if ($current.IsOffscreen -or
                    $candidates -notcontains $current.ControlType -or
                    ($current.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and
                        $current.IsPassword)) {
                    continue
                }
                if ($current.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and
                    -not $current.IsReadOnly -and
                    (Test-NamePatterns -Text ([string]$current.Name) -Patterns $fieldPatterns)) {
                    continue
                }
                $metrics = Get-RectMetrics $element
                if ($null -eq $metrics) {
                    continue
                }
                $area = [double]$metrics.width * [double]$metrics.height
                $score = $area
                if ($current.ControlType -eq [System.Windows.Automation.ControlType]::Document) {
                    $score += 100000000
                } elseif ($current.ControlType -eq [System.Windows.Automation.ControlType]::List -or
                    $current.ControlType -eq [System.Windows.Automation.ControlType]::DataGrid) {
                    $score += 50000000
                } elseif ($current.IsReadOnly) {
                    $score += 20000000
                }
                if ($score -gt $bestScore) {
                    $best = [pscustomobject]@{
                        element = $element
                        kind = [string]$current.ControlType.ProgrammaticName
                        area = $area
                        handle = [IntPtr]$current.NativeWindowHandle
                    }
                    $bestScore = $score
                }
            } catch {
                continue
            }
        }
        return $best
    }

    function Read-OutputAreaText {
        param([System.Windows.Automation.AutomationElement]$Element)
        if ($null -eq $Element) {
            return ''
        }
        try {
            $patternObject = $null
            if ($Element.TryGetCurrentPattern(
                [System.Windows.Automation.TextPattern]::Pattern,
                [ref]$patternObject
            )) {
                $pattern = [System.Windows.Automation.TextPattern]$patternObject
                $value = $pattern.DocumentRange.GetText(16000)
                if (-not [string]::IsNullOrWhiteSpace($value)) {
                    return $value
                }
            }
        } catch {
            $patternObject = $null
        }
        try {
            $patternObject = $null
            if ($Element.TryGetCurrentPattern(
                [System.Windows.Automation.ValuePattern]::Pattern,
                [ref]$patternObject
            )) {
                $pattern = [System.Windows.Automation.ValuePattern]$patternObject
                $value = [string]$pattern.Current.Value
                if (-not [string]::IsNullOrWhiteSpace($value)) {
                    return $value
                }
            }
        } catch {
            $patternObject = $null
        }
        try {
            $items = $Element.FindAll(
                [System.Windows.Automation.TreeScope]::Descendants,
                [System.Windows.Automation.Condition]::TrueCondition
            )
            $lines = New-Object System.Collections.Generic.List[string]
            for ($index = 0; $index -lt $items.Count; $index++) {
                $item = $items.Item($index)
                if ($null -eq $item) {
                    continue
                }
                if ($item.Current.ControlType -eq
                    [System.Windows.Automation.ControlType]::ListItem) {
                    $name = ([string]$item.Current.Name).Trim()
                    if (-not [string]::IsNullOrWhiteSpace($name)) {
                        $lines.Add($name)
                    }
                }
            }
            if ($lines.Count -gt 0) {
                return ($lines.ToArray() -join "`n")
            }
        } catch {
        }
        try {
            $handleValue = [int]$Element.Current.NativeWindowHandle
            if ($handleValue -ne 0) {
                return [EnspEndpointServicesNative]::GetControlText([IntPtr]$handleValue)
            }
        } catch {
        }
        return ''
    }

    function Test-ClientPage {
        param([string]$Protocol)
        $selected = Get-SelectedTabName $root
        foreach ($pattern in (Get-ClientProtocolPatterns $Protocol)) {
            if ($selected -imatch $pattern) {
                return $true
            }
        }
        if ($Protocol -eq 'http') {
            $address = Find-NativeControlHandle -Id 4000 -Classes @('Edit') -VisibleOnly
            $goButton = Find-NativeControlHandle -Id 4001 -Classes @('Button') -VisibleOnly
            if ($address -ne [IntPtr]::Zero -and $goButton -ne [IntPtr]::Zero) {
                return $true
            }
        } else {
            $serverAddress = Find-NativeControlHandle -Id 7101 `
                -Classes @('SysIPAddress32') -VisibleOnly
            $loginButton = Find-NativeControlHandle -Id 7004 `
                -Classes @('Button') -VisibleOnly
            if ($serverAddress -ne [IntPtr]::Zero -and
                $loginButton -ne [IntPtr]::Zero) {
                return $true
            }
        }
        $hasPath = $null -ne (Find-UiaInput -Root $root -Patterns (Get-PathPatterns))
        $hasPassword = $null -ne (Find-UiaInput -Root $root -Patterns (Get-PasswordPatterns) -AllowPassword)
        if ($Protocol -eq 'http') {
            return ($hasPath -and -not $hasPassword)
        }
        return ($hasPassword -and
            $null -ne (Find-UiaInput -Root $root -Patterns (Get-UsernamePatterns)))
    }

    function Select-ClientProtocolTab {
        param([string]$Protocol)
        if (-not (Select-TopTabByPatterns -Patterns (Get-ClientInfoTabPatterns) -PageReady {
            Test-InfoPageReady
        })) {
            return $false
        }
        if (Test-ClientPage -Protocol $Protocol) {
            return $true
        }
        if (Select-UiaSelectionByPatterns -Root $root -Patterns (
            Get-ClientProtocolPatterns $Protocol
        )) {
            Start-Sleep -Milliseconds 220
            if (Test-ClientPage -Protocol $Protocol) {
                return $true
            }
        }
        if (Select-ListBoxItemByScan -ListId 163 -SelectedCheck {
            param($RequestedProtocol)
            Test-ClientPage -Protocol $RequestedProtocol
        } -CheckArgument $Protocol) {
            return (Test-ClientPage -Protocol $Protocol)
        }
        return (Test-ClientPage -Protocol $Protocol)
    }

    function Get-LineCount {
        param([string]$Text)
        $lines = @(
            $Text -split "`r?`n" |
                ForEach-Object { $_.Trim() } |
                Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
        )
        return $lines.Count
    }

    function Wait-ClientOutput {
        param(
            [System.Windows.Automation.AutomationElement]$Area,
            [string]$Before,
            [DateTime]$Deadline
        )
        $last = $Before
        $stable = 0
        $changed = $false
        while ([DateTime]::UtcNow -lt $Deadline) {
            Start-Sleep -Milliseconds 250
            $current = [string](Read-OutputAreaText $Area)
            if ($current -cne $last) {
                $changed = $true
                $stable = 0
                $last = $current
            } else {
                $stable++
            }
            if ($current -imatch '(?i)\b(?:failed|failure|error|refused|denied|invalid|timeout|cannot|unable|not found|unreachable)\b' -or
                $current -imatch '(?:\u5931\u8d25|\u9519\u8bef|\u62d2\u7edd|\u8d85\u65f6|\u65e0\u6cd5|\u672a\u627e\u5230)') {
                return [pscustomobject]@{
                    ok = $false
                    completed = $true
                    changed = $changed
                    output = $current
                }
            }
            if ($current -imatch '(?i)(?:HTTP/1\.[01]\s+\d{3}|200 OK|\b226\b|\b250\b|login successful|connected|transfer complete|download complete|bytes received)' -or
                $current -imatch '(?:\u767b\u5f55\u6210\u529f|\u8fde\u63a5\u6210\u529f|\u4e0b\u8f7d\u5b8c\u6210)') {
                return [pscustomobject]@{
                    ok = $true
                    completed = $true
                    changed = $true
                    output = $current
                }
            }
            if ($changed -and $stable -ge 4) {
                return [pscustomobject]@{
                    ok = $true
                    completed = $true
                    changed = $true
                    output = $current
                }
            }
        }
        return [pscustomobject]@{
            ok = $false
            completed = $false
            changed = $changed
            output = $last
        }
    }

    function Set-NativeControlText {
        param([IntPtr]$Handle, [string]$Value)
        if ($Handle -eq [IntPtr]::Zero -or
            -not [EnspEndpointServicesNative]::IsWindowEnabled($Handle)) {
            return $false
        }
        return [EnspEndpointServicesNative]::SetControlText($Handle, $Value)
    }

    function Set-Ipv4ControlText {
        param([IntPtr]$Handle, [string]$Address)
        if ($Handle -eq [IntPtr]::Zero -or
            -not [EnspEndpointServicesNative]::IsWindowEnabled($Handle)) {
            return $false
        }
        if ([EnspEndpointServicesNative]::SetControlText($Handle, $Address)) {
            Start-Sleep -Milliseconds 40
            if (([EnspEndpointServicesNative]::GetControlText($Handle)).Trim() -eq $Address) {
                return $true
            }
        }
        $octets = @($Address.Split('.'))
        if ($octets.Count -ne 4) {
            return $false
        }
        $parts = New-Object System.Collections.Generic.List[object]
        foreach ($child in [EnspEndpointServicesNative]::GetChildren($Handle)) {
            if ([EnspEndpointServicesNative]::GetParent($child) -ne $Handle -or
                [EnspEndpointServicesNative]::GetClassNameValue($child) -ine 'Edit') {
                continue
            }
            $rect = New-Object EnspEndpointServicesNative+RECT
            if (-not [EnspEndpointServicesNative]::GetWindowRect($child, [ref]$rect)) {
                continue
            }
            $parts.Add([pscustomobject]@{
                handle = $child
                left = [int]$rect.Left
            })
        }
        $ordered = @($parts | Sort-Object left)
        if ($ordered.Count -ne 4) {
            return $false
        }
        for ($index = 0; $index -lt 4; $index++) {
            if (-not [EnspEndpointServicesNative]::SetControlText(
                [IntPtr]$ordered[$index].handle,
                $octets[$index]
            )) {
                return $false
            }
        }
        Start-Sleep -Milliseconds 40
        if (([EnspEndpointServicesNative]::GetControlText($Handle)).Trim() -eq $Address) {
            return $true
        }
        for ($index = 0; $index -lt 4; $index++) {
            if (([EnspEndpointServicesNative]::GetControlText(
                [IntPtr]$ordered[$index].handle
            )).Trim() -ne $octets[$index]) {
                return $false
            }
        }
        return $true
    }

    function Get-NativeVisibleText {
        $values = New-Object System.Collections.Generic.List[string]
        foreach ($child in Get-EndpointChildren) {
            if (-not [EnspEndpointServicesNative]::IsWindowVisible($child)) {
                continue
            }
            $className = [EnspEndpointServicesNative]::GetClassNameValue($child)
            if ($className -notin @('Static', 'StatusBar')) {
                continue
            }
            $value = ([EnspEndpointServicesNative]::GetControlText($child)).Trim()
            if (-not [string]::IsNullOrWhiteSpace($value) -and
                -not $values.Contains($value)) {
                $values.Add($value)
            }
        }
        return ($values.ToArray() -join "`n")
    }

    function Get-NewTextSince {
        param([string]$Before, [string]$After)
        if ($After -ceq $Before) {
            return ''
        }
        if ($Before.Length -gt 0 -and
            $After.StartsWith($Before, [StringComparison]::Ordinal)) {
            return $After.Substring($Before.Length).Trim()
        }
        return $After.Trim()
    }

    function Get-NewVisibleLinesSince {
        param([string]$Before, [string]$After)
        $beforeLines = @(
            $Before -split "`r?`n" |
                Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
        )
        return (@(
            $After -split "`r?`n" |
                Where-Object {
                    -not [string]::IsNullOrWhiteSpace($_) -and
                    $beforeLines -notcontains $_
                }
        ) -join "`n")
    }

    function Get-ListControlItems {
        param([IntPtr]$Handle)
        $items = New-Object System.Collections.Generic.List[object]
        if ($Handle -eq [IntPtr]::Zero) {
            return $items.ToArray()
        }
        $element = Get-AutomationElementFromHandle $Handle
        if ($null -eq $element) {
            return $items.ToArray()
        }
        try {
            $all = $element.FindAll(
                [System.Windows.Automation.TreeScope]::Descendants,
                [System.Windows.Automation.Condition]::TrueCondition
            )
            for ($index = 0; $index -lt $all.Count; $index++) {
                $item = $all.Item($index)
                if ($null -eq $item -or
                    $item.Current.ControlType -ne
                        [System.Windows.Automation.ControlType]::ListItem) {
                    continue
                }
                $name = ([string]$item.Current.Name).Trim()
                if (-not [string]::IsNullOrWhiteSpace($name)) {
                    $items.Add([pscustomobject]@{
                        name = $name
                        element = $item
                    })
                }
            }
        } catch {
        }
        return $items.ToArray()
    }

    function Select-ListControlItemByName {
        param([IntPtr]$Handle, [string]$Name)
        foreach ($item in @(Get-ListControlItems -Handle $Handle)) {
            if (-not [string]::Equals($item.name, $Name, [StringComparison]::OrdinalIgnoreCase)) {
                continue
            }
            try {
                $patternObject = $null
                if ($item.element.TryGetCurrentPattern(
                    [System.Windows.Automation.SelectionItemPattern]::Pattern,
                    [ref]$patternObject
                )) {
                    $pattern = [System.Windows.Automation.SelectionItemPattern]$patternObject
                    $pattern.Select()
                    Start-Sleep -Milliseconds 150
                    return $true
                }
            } catch {
                continue
            }
        }
        return $false
    }

    function Wait-NativeOutputText {
        param(
            [IntPtr]$Handle,
            [string]$Before,
            [DateTime]$Deadline
        )
        if ($Handle -eq [IntPtr]::Zero) {
            return [pscustomobject]@{
                ok = $false
                completed = $false
                changed = $false
                output = $Before
            }
        }
        $last = $Before
        $stable = 0
        $changed = $false
        while ([DateTime]::UtcNow -lt $Deadline) {
            Start-Sleep -Milliseconds 250
            $current = [string][EnspEndpointServicesNative]::GetControlText($Handle)
            if ($current -cne $last) {
                $changed = $true
                $stable = 0
                $last = $current
            } else {
                $stable++
            }
            if ($current -imatch '(?i)\b(?:failed|failure|error|refused|denied|invalid|timeout|cannot|unable|not found|unreachable)\b' -or
                $current -imatch '(?:\u5931\u8d25|\u9519\u8bef|\u62d2\u7edd|\u8d85\u65f6|\u65e0\u6cd5|\u672a\u627e\u5230)') {
                return [pscustomobject]@{
                    ok = $false
                    completed = $true
                    changed = $changed
                    output = $current
                }
            }
            if ($changed -and ($current -imatch '(?i)(?:HTTP/1\.[01]\s+\d{3}|200 OK|\b226\b|\b250\b|login successful|connected|transfer complete|download complete|bytes received)' -or
                $current -imatch '(?:\u767b\u5f55\u6210\u529f|\u8fde\u63a5\u6210\u529f|\u4e0b\u8f7d\u5b8c\u6210)')) {
                return [pscustomobject]@{
                    ok = $true
                    completed = $true
                    changed = $true
                    output = $current
                }
            }
            if ($changed -and $stable -ge 4) {
                return [pscustomobject]@{
                    ok = $true
                    completed = $true
                    changed = $true
                    output = $current
                }
            }
        }
        return [pscustomobject]@{
            ok = $false
            completed = $false
            changed = $changed
            output = $last
        }
    }

    if ($actionName -eq 'endpoint_server_service') {
        $endpointRole = [string]$params.endpointRole
        $service = [string]$params.service
        $requestedAction = [string]$params.action
        if ($endpointRole -ne 'server' -or
            $service -notin @('http', 'ftp') -or
            $requestedAction -notin @('start', 'stop')) {
            throw 'Server service parameters are invalid.'
        }
        $result.tabSelected = Select-ServiceTab -Service $service
        if (-not (Test-ServicePage -Service $service)) {
            $result.status = 'gui_unsupported'
            $result.message = 'The Server service tab could not be selected or verified.'
            Write-WorkerResult $result
            exit 0
        }
        $result.controls.httpTab =
            (Find-NativeControlHandle -Id 1006 -Classes @('Button')) -ne [IntPtr]::Zero
        $result.controls.ftpTab =
            (Find-NativeControlHandle -Id 3007 -Classes @('Button')) -ne [IntPtr]::Zero
        $before = Ensure-ServiceView
        $result.controls.startButton =
            $before.startHandle -ne [IntPtr]::Zero -or $null -ne $before.startButton
        $result.controls.stopButton =
            $before.stopHandle -ne [IntPtr]::Zero -or $null -ne $before.stopButton
        $result.controls.statusRegion = [bool]$before.statusRegion
        $result.beforeState = [string]$before.state
        $desiredState = if ($requestedAction -eq 'start') {
            'running'
        } else {
            'stopped'
        }
        if ($result.beforeState -eq $desiredState) {
            $result.afterState = $result.beforeState
            $result.status = 'ok'
            $result.message = ''
            Write-WorkerResult $result
            exit 0
        }
        $targetButton = if ($requestedAction -eq 'start') {
            $before.startButton
        } else {
            $before.stopButton
        }
        $targetHandle = if ($requestedAction -eq 'start') {
            $before.startHandle
        } else {
            $before.stopHandle
        }
        $targetEnabled = if ($targetHandle -ne [IntPtr]::Zero) {
            [EnspEndpointServicesNative]::IsWindowEnabled($targetHandle)
        } elseif ($null -ne $targetButton) {
            [bool]$targetButton.Current.IsEnabled
        } else {
            $false
        }
        if (-not $targetEnabled) {
            $result.status = 'gui_unsupported'
            $result.message = 'The requested Server service action control is missing or disabled.'
            Write-WorkerResult $result
            exit 0
        }
        $result.invoked = if ($targetHandle -ne [IntPtr]::Zero) {
            [EnspEndpointServicesNative]::SendButtonClick($targetHandle)
        } else {
            Invoke-UiaElement $targetButton
        }
        if (-not $result.invoked) {
            $result.status = 'gui_unsupported'
            $result.message = 'The Server service action control could not be invoked.'
            Write-WorkerResult $result
            exit 0
        }
        $deadline = [DateTime]::UtcNow.AddMilliseconds($timeoutMs)
        $after = Read-ServiceState
        while ([DateTime]::UtcNow -lt $deadline) {
            Start-Sleep -Milliseconds 250
            $after = Read-ServiceState
            if ($after.state -eq $desiredState) {
                break
            }
        }
        $result.afterState = [string]$after.state
        $result.changed = $result.beforeState -ne $result.afterState
        if ($result.afterState -eq $desiredState) {
            $result.status = 'ok'
            $result.message = ''
        } else {
            $result.status = 'verification_failed'
            $result.message = 'The Server service state did not reach the requested state.'
        }
        Write-WorkerResult $result
        exit 0
    }

    if ($actionName -eq 'endpoint_client_request') {
        $endpointRole = [string]$params.endpointRole
        $protocol = [string]$params.protocol
        if ($endpointRole -ne 'client' -or $protocol -notin @('http', 'ftp')) {
            throw 'Client request parameters are invalid.'
        }
        $result.tabSelected = Select-ClientProtocolTab -Protocol $protocol
        if (-not (Test-ClientPage -Protocol $protocol)) {
            $result.status = 'gui_unsupported'
            $result.message = 'The Client application tab could not be selected or verified.'
            Write-WorkerResult $result
            exit 0
        }
        $result.controls.httpTab =
            (Find-NativeControlHandle -Id 4000 -Classes @('Edit')) -ne [IntPtr]::Zero
        $result.controls.ftpTab =
            (Find-NativeControlHandle -Id 7101 -Classes @('SysIPAddress32')) -ne
                [IntPtr]::Zero

        if ($protocol -eq 'http') {
            $httpAddressHandle = Find-NativeControlHandle -Id 4000 `
                -Classes @('Edit') -VisibleOnly
            $httpGoHandle = Find-NativeControlHandle -Id 4001 `
                -Classes @('Button') -VisibleOnly
            $httpOutputHandle = Find-NativeControlHandle -Id 4003 `
                -Classes @('Edit') -VisibleOnly
            if ($httpAddressHandle -ne [IntPtr]::Zero -and
                $httpGoHandle -ne [IntPtr]::Zero -and
                $httpOutputHandle -ne [IntPtr]::Zero) {
                $result.controls.hostInput = $false
                $result.controls.portInput = $false
                $result.controls.pathInput = $true
                $result.controls.requestButton = $true
                $result.controls.outputArea = $true

                $requestUrl = [string]$params.url
                if ($requestUrl -notmatch '^http://') {
                    $requestHost = [string]$params.host
                    $requestPort = if ($null -eq $params.port) {
                        80
                    } else {
                        [int]$params.port
                    }
                    $authority = $requestHost
                    if ($requestPort -ne 80) {
                        $authority = $authority + ':' + [string]$requestPort
                    }
                    $requestUrl = 'http://' + $authority + $requestUrl
                }
                if (-not (Set-NativeControlText $httpAddressHandle $requestUrl)) {
                    $result.status = 'gui_unsupported'
                    $result.message = 'The HTTP URL control could not be populated.'
                    Write-WorkerResult $result
                    exit 0
                }
                $initialOutput = [string][EnspEndpointServicesNative]::GetControlText(
                    $httpOutputHandle
                )
                if (-not [EnspEndpointServicesNative]::IsWindowEnabled($httpGoHandle) -or
                    -not [EnspEndpointServicesNative]::SendButtonClick($httpGoHandle)) {
                    $result.status = 'gui_unsupported'
                    $result.message = 'The HTTP Go button could not be invoked.'
                    Write-WorkerResult $result
                    exit 0
                }
                $result.actionInvoked = $true
                $deadline = [DateTime]::UtcNow.AddMilliseconds($timeoutMs)
                $outcome = Wait-NativeOutputText -Handle $httpOutputHandle `
                    -Before $initialOutput -Deadline $deadline
                $result.output = Get-SafeOutputText ([string]$outcome.output) 12000
                $result.outputLineCount = Get-LineCount $result.output
                $result.changed = [bool]$outcome.changed
                $result.status = if ($outcome.ok) {
                    'ok'
                } else {
                    'verification_failed'
                }
                $result.message = if ($outcome.ok) {
                    ''
                } elseif ($outcome.completed) {
                    'The HTTP client reported an error or failure.'
                } else {
                    'The HTTP client did not produce verified output before the timeout.'
                }
                Write-WorkerResult $result
                exit 0
            }
        }

        if ($protocol -eq 'ftp') {
            $ftpHostHandle = Find-NativeControlHandle -Id 7101 `
                -Classes @('SysIPAddress32') -VisibleOnly
            $ftpPortHandle = Find-NativeControlHandle -Id 7001 `
                -Classes @('Edit') -VisibleOnly
            $ftpUsernameHandle = Find-NativeControlHandle -Id 7002 `
                -Classes @('Edit') -VisibleOnly
            $ftpPasswordHandle = Find-NativeControlHandle -Id 7003 `
                -Classes @('Edit') -VisibleOnly
            $ftpLoginHandle = Find-NativeControlHandle -Id 7004 `
                -Classes @('Button') -VisibleOnly
            $ftpLogoutHandle = Find-NativeControlHandle -Id 7005 `
                -Classes @('Button') -VisibleOnly
            if ($ftpHostHandle -ne [IntPtr]::Zero -and
                $ftpPortHandle -ne [IntPtr]::Zero -and
                $ftpUsernameHandle -ne [IntPtr]::Zero -and
                $ftpPasswordHandle -ne [IntPtr]::Zero -and
                $ftpLoginHandle -ne [IntPtr]::Zero -and
                $ftpLogoutHandle -ne [IntPtr]::Zero) {
                $ftpLocalListHandle = Find-NativeControlHandle -Id 7011 `
                    -Classes @('SysListView32') -VisibleOnly
                $ftpServerListHandle = Find-NativeControlHandle -Id 7012 `
                    -Classes @('SysListView32') -VisibleOnly
                $ftpDownloadHandle = Find-NativeControlHandle -Id 7031 `
                    -Classes @('Button') -VisibleOnly
                $ftpLogHandle = Find-NativeControlHandle -Id 3010 -Classes @(
                    'RichEdit20A',
                    'RichEdit20W',
                    'RICHEDIT50W'
                )
                $requestAction = [string]$params.action
                if ($requestAction -notin @('login', 'list', 'get')) {
                    throw 'The FTP request action is invalid.'
                }

                $result.controls.hostInput = $true
                $result.controls.portInput = $true
                $result.controls.usernameInput = $true
                $result.controls.passwordInput = $true
                $result.controls.loginButton = $true
                $result.controls.getButton = $ftpDownloadHandle -ne [IntPtr]::Zero
                $result.controls.outputArea =
                    $ftpServerListHandle -ne [IntPtr]::Zero -or
                    $ftpLogHandle -ne [IntPtr]::Zero

                if ([EnspEndpointServicesNative]::IsWindowEnabled($ftpLogoutHandle) -and
                    -not [EnspEndpointServicesNative]::IsWindowEnabled($ftpLoginHandle)) {
                    [void][EnspEndpointServicesNative]::SendButtonClick($ftpLogoutHandle)
                    $logoutDeadline = [DateTime]::UtcNow.AddMilliseconds(
                        [Math]::Min(5000, $timeoutMs)
                    )
                    while ([DateTime]::UtcNow -lt $logoutDeadline) {
                        Start-Sleep -Milliseconds 150
                        if ([EnspEndpointServicesNative]::IsWindowEnabled($ftpLoginHandle) -and
                            -not [EnspEndpointServicesNative]::IsWindowEnabled($ftpLogoutHandle)) {
                            break
                        }
                    }
                }

                $ftpPort = if ($null -eq $params.port) { 21 } else { [int]$params.port }
                if (-not (Set-Ipv4ControlText $ftpHostHandle ([string]$params.host)) -or
                    -not (Set-NativeControlText $ftpPortHandle ([string]$ftpPort)) -or
                    -not (Set-NativeControlText $ftpUsernameHandle ([string]$params.username)) -or
                    -not (Set-NativeControlText $ftpPasswordHandle ([string]$params.password))) {
                    $result.status = 'gui_unsupported'
                    $result.message = 'The FTP connection controls could not be populated.'
                    Write-WorkerResult $result
                    exit 0
                }

                $initialLogText = if ($ftpLogHandle -ne [IntPtr]::Zero) {
                    [string][EnspEndpointServicesNative]::GetControlText($ftpLogHandle)
                } else {
                    ''
                }
                $initialVisibleText = [string](Get-NativeVisibleText)

                if (-not [EnspEndpointServicesNative]::IsWindowEnabled($ftpLoginHandle) -or
                    -not [EnspEndpointServicesNative]::SendButtonClick($ftpLoginHandle)) {
                    $result.status = 'gui_unsupported'
                    $result.message = 'The FTP Login button is missing or disabled.'
                    Write-WorkerResult $result
                    exit 0
                }
                $result.loginInvoked = $true
                $operationDeadline = [DateTime]::UtcNow.AddMilliseconds($timeoutMs)
                $loginObservedText = ''
                $loggedIn = $false
                $failureObserved = $false
                while ([DateTime]::UtcNow -lt $operationDeadline) {
                    Start-Sleep -Milliseconds 250
                    $loginEnabled =
                        [EnspEndpointServicesNative]::IsWindowEnabled($ftpLoginHandle)
                    $logoutEnabled =
                        [EnspEndpointServicesNative]::IsWindowEnabled($ftpLogoutHandle)
                    $currentLogText = if ($ftpLogHandle -ne [IntPtr]::Zero) {
                        [string][EnspEndpointServicesNative]::GetControlText($ftpLogHandle)
                    } else {
                        ''
                    }
                    $currentVisibleText = [string](Get-NativeVisibleText)
                    $loginObservedText =
                        (Get-NewVisibleLinesSince $initialVisibleText $currentVisibleText) +
                        "`n" +
                        (Get-NewTextSince $initialLogText $currentLogText)
                    if ($loginObservedText -imatch '(?i)\b(?:failed|failure|error|refused|denied|invalid|timeout|cannot|unable|unreachable)\b|(?:\u5931\u8d25|\u9519\u8bef|\u62d2\u7edd|\u8d85\u65f6|\u65e0\u6cd5)') {
                        $failureObserved = $true
                        break
                    }
                    if ((-not $loginEnabled -and $logoutEnabled) -or
                        $loginObservedText -imatch '(?i)\b(?:login successful|logged in|connected|230)\b|(?:\u767b\u5f55\u6210\u529f|\u8fde\u63a5\u6210\u529f)') {
                        $loggedIn = $true
                        break
                    }
                }
                if (-not $loggedIn) {
                    $result.output = Get-SafeOutputText $loginObservedText 12000
                    $result.outputLineCount = Get-LineCount $result.output
                    $result.status = if ($failureObserved) {
                        'verification_failed'
                    } else {
                        'verification_failed'
                    }
                    $result.message = if ($failureObserved) {
                        'The FTP client reported a login error.'
                    } else {
                        'The FTP login did not complete before the timeout.'
                    }
                    Write-WorkerResult $result
                    exit 0
                }

                $postLoginLogText = if ($ftpLogHandle -ne [IntPtr]::Zero) {
                    [string][EnspEndpointServicesNative]::GetControlText($ftpLogHandle)
                } else {
                    ''
                }
                $postLoginVisibleText = [string](Get-NativeVisibleText)

                if ($requestAction -eq 'login') {
                    $result.actionInvoked = $true
                } elseif ($requestAction -eq 'list') {
                    $result.actionInvoked = $true
                    $listDeadline = [DateTime]::UtcNow.AddMilliseconds(
                        [Math]::Min(3000, $timeoutMs)
                    )
                    while ([DateTime]::UtcNow -lt $listDeadline) {
                        if (@(Get-ListControlItems -Handle $ftpServerListHandle).Count -gt 0) {
                            break
                        }
                        Start-Sleep -Milliseconds 200
                    }
                } else {
                    if ($ftpServerListHandle -eq [IntPtr]::Zero -or
                        $ftpDownloadHandle -eq [IntPtr]::Zero) {
                        $result.status = 'gui_unsupported'
                        $result.message = 'The FTP server file list or download control is missing.'
                        Write-WorkerResult $result
                        exit 0
                    }
                    $remoteName = @(([string]$params.remotePath) -split '[\\/]')[-1]
                    $selected = $false
                    while ([DateTime]::UtcNow -lt $operationDeadline) {
                        if (Select-ListControlItemByName -Handle $ftpServerListHandle `
                            -Name $remoteName) {
                            $selected = $true
                            break
                        }
                        Start-Sleep -Milliseconds 250
                    }
                    if (-not $selected) {
                        $serverNames = @(
                            Get-ListControlItems -Handle $ftpServerListHandle |
                                ForEach-Object { $_.name }
                        )
                        $result.output = Get-SafeOutputText ($serverNames -join "`n") 12000
                        $result.outputLineCount = Get-LineCount $result.output
                        $result.status = 'verification_failed'
                        $result.message = 'The requested FTP remote file was not found in the server file list.'
                        Write-WorkerResult $result
                        exit 0
                    }
                    $buttonDeadline = [DateTime]::UtcNow.AddMilliseconds(
                        [Math]::Min(3000, $timeoutMs)
                    )
                    while ([DateTime]::UtcNow -lt $buttonDeadline) {
                        if ([EnspEndpointServicesNative]::IsWindowEnabled($ftpDownloadHandle)) {
                            break
                        }
                        Start-Sleep -Milliseconds 150
                    }
                    if (-not [EnspEndpointServicesNative]::IsWindowEnabled($ftpDownloadHandle) -or
                        -not [EnspEndpointServicesNative]::SendButtonClick($ftpDownloadHandle)) {
                        $result.status = 'gui_unsupported'
                        $result.message = 'The FTP download button is missing or disabled.'
                        Write-WorkerResult $result
                        exit 0
                    }
                    $result.actionInvoked = $true
                    $downloaded = $false
                    $downloadFailure = $false
                    while ([DateTime]::UtcNow -lt $operationDeadline) {
                        if ($ftpLocalListHandle -ne [IntPtr]::Zero) {
                            $localNames = @(
                                Get-ListControlItems -Handle $ftpLocalListHandle |
                                    ForEach-Object { $_.name }
                            )
                            if ($localNames -contains $remoteName) {
                                $downloaded = $true
                                break
                            }
                        }
                        $currentLogText = if ($ftpLogHandle -ne [IntPtr]::Zero) {
                            [string][EnspEndpointServicesNative]::GetControlText($ftpLogHandle)
                        } else {
                            ''
                        }
                        $currentVisibleText = [string](Get-NativeVisibleText)
                        $observed =
                            (Get-NewVisibleLinesSince $postLoginVisibleText $currentVisibleText) +
                            "`n" +
                            (Get-NewTextSince $postLoginLogText $currentLogText)
                        if ($observed -imatch '(?i)\b(?:failed|failure|error|refused|denied|invalid|unable|unreachable)\b|(?:\u5931\u8d25|\u9519\u8bef|\u62d2\u7edd|\u65e0\u6cd5)') {
                            $downloadFailure = $true
                            break
                        }
                        if ($observed -imatch '(?i)\b(?:download complete|transfer complete|226)\b|(?:\u4e0b\u8f7d\u5b8c\u6210)') {
                            $downloaded = $true
                            break
                        }
                        Start-Sleep -Milliseconds 250
                    }
                    if (-not $downloaded) {
                        $result.status = 'verification_failed'
                        $result.message = if ($downloadFailure) {
                            'The FTP client reported a download error.'
                        } else {
                            'The FTP download did not produce verified local output before the timeout.'
                        }
                        Write-WorkerResult $result
                        exit 0
                    }
                }

                $finalLogText = if ($ftpLogHandle -ne [IntPtr]::Zero) {
                    [string][EnspEndpointServicesNative]::GetControlText($ftpLogHandle)
                } else {
                    ''
                }
                $logDelta = Get-NewTextSince $initialLogText $finalLogText
                $outputParts = New-Object System.Collections.Generic.List[string]
                if (-not [string]::IsNullOrWhiteSpace($logDelta)) {
                    $outputParts.Add($logDelta)
                }
                $finalVisibleText = [string](Get-NativeVisibleText)
                $newVisibleText = Get-NewVisibleLinesSince $initialVisibleText $finalVisibleText
                foreach ($line in @(
                    $newVisibleText -split "`r?`n" |
                        Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
                )) {
                    if (-not $outputParts.Contains($line)) {
                        $outputParts.Add($line)
                    }
                }
                foreach ($item in @(Get-ListControlItems -Handle $ftpServerListHandle)) {
                    if (-not [string]::IsNullOrWhiteSpace($item.name) -and
                        -not $outputParts.Contains($item.name)) {
                        $outputParts.Add($item.name)
                    }
                }
                if ($requestAction -eq 'get') {
                    foreach ($item in @(Get-ListControlItems -Handle $ftpLocalListHandle)) {
                        if (-not [string]::IsNullOrWhiteSpace($item.name) -and
                            -not $outputParts.Contains($item.name)) {
                            $outputParts.Add($item.name)
                        }
                    }
                }
                $result.output = Get-SafeOutputText (
                    $outputParts.ToArray() -join "`n"
                ) 12000
                $result.outputLineCount = Get-LineCount $result.output
                $result.changed = $true
                $result.status = 'ok'
                $result.message = ''
                Write-WorkerResult $result
                exit 0
            }
        }

        $hostInput = Find-UiaInput -Root $root -Patterns (Get-HostPatterns)
        $portInput = Find-UiaInput -Root $root -Patterns (Get-PortPatterns)
        $pathInput = Find-UiaInput -Root $root -Patterns (Get-PathPatterns)
        $usernameInput = Find-UiaInput -Root $root -Patterns (Get-UsernamePatterns)
        $passwordInput = Find-UiaInput -Root $root -Patterns (Get-PasswordPatterns) -AllowPassword
        $remoteInput = Find-UiaInput -Root $root -Patterns (Get-RemotePathPatterns)
        $requestButton = Find-UiaElement -Root $root -Patterns (Get-RequestPatterns) -ControlTypes @(
            [System.Windows.Automation.ControlType]::Button
        ) -EnabledOnly
        $loginButton = Find-UiaElement -Root $root -Patterns (Get-LoginPatterns) -ControlTypes @(
            [System.Windows.Automation.ControlType]::Button
        ) -EnabledOnly
        $listButton = Find-UiaElement -Root $root -Patterns (Get-ListPatterns) -ControlTypes @(
            [System.Windows.Automation.ControlType]::Button
        ) -EnabledOnly
        $getButton = Find-UiaElement -Root $root -Patterns (Get-GetPatterns) -ControlTypes @(
            [System.Windows.Automation.ControlType]::Button
        ) -EnabledOnly
        $outputArea = Get-OutputArea

        $result.controls.hostInput = $null -ne $hostInput
        $result.controls.portInput = $null -ne $portInput
        $result.controls.pathInput = $null -ne $pathInput
        $result.controls.usernameInput = $null -ne $usernameInput
        $result.controls.passwordInput = $null -ne $passwordInput
        $result.controls.remotePathInput = $null -ne $remoteInput
        $result.controls.loginButton = $null -ne $loginButton
        $result.controls.listButton = $null -ne $listButton
        $result.controls.getButton = $null -ne $getButton
        $result.controls.requestButton = $null -ne $requestButton
        $result.controls.outputArea = $null -ne $outputArea

        if ($null -eq $outputArea) {
            $result.status = 'gui_unsupported'
            $result.message = 'The Client window has no verified readable output area.'
            Write-WorkerResult $result
            exit 0
        }

        $initialOutput = [string](Read-OutputAreaText $outputArea.element)
        $operationBaseline = $initialOutput
        if ($protocol -eq 'http') {
            $requestHost = [string]$params.host
            $requestPort = if ($null -eq $params.port) { 80 } else { [int]$params.port }
            $requestPath = [string]$params.url
            if ($requestPath -imatch '^http://') {
                $uri = [Uri]$requestPath
                $requestHost = $uri.Host
                $requestPort = if ($uri.IsDefaultPort) { 80 } else { $uri.Port }
                $requestPath = $uri.PathAndQuery
            }
            if ([string]::IsNullOrWhiteSpace($requestPath)) {
                $requestPath = '/'
            }
            if ($null -ne $hostInput) {
                if (-not (Set-UiaElementValue $hostInput $requestHost) -or
                    -not (Set-UiaElementValue $pathInput $requestPath)) {
                    $result.status = 'gui_unsupported'
                    $result.message = 'The HTTP request address controls could not be populated.'
                    Write-WorkerResult $result
                    exit 0
                }
                if ($null -ne $portInput) {
                    if (-not (Set-UiaElementValue $portInput ([string]$requestPort))) {
                        $result.status = 'gui_unsupported'
                        $result.message = 'The HTTP request port control could not be populated.'
                        Write-WorkerResult $result
                        exit 0
                    }
                } elseif ($requestPort -ne 80) {
                    $result.status = 'gui_unsupported'
                    $result.message = 'A non-default HTTP port requires a verified port input.'
                    Write-WorkerResult $result
                    exit 0
                }
            } else {
                $fullUrl = if ([string]$params.url -imatch '^http://') {
                    [string]$params.url
                } else {
                    $authority = $requestHost
                    if ($requestPort -ne 80) {
                        $authority = $authority + ':' + [string]$requestPort
                    }
                    'http://' + $authority + $requestPath
                }
                if (-not (Set-UiaElementValue $pathInput $fullUrl)) {
                    $result.status = 'gui_unsupported'
                    $result.message = 'The HTTP URL control could not be populated.'
                    Write-WorkerResult $result
                    exit 0
                }
            }
            if ($null -eq $requestButton) {
                $result.status = 'gui_unsupported'
                $result.message = 'The HTTP Request button is missing or disabled.'
                Write-WorkerResult $result
                exit 0
            }
            $result.actionInvoked = Invoke-UiaElement $requestButton
            if (-not $result.actionInvoked) {
                $result.status = 'gui_unsupported'
                $result.message = 'The HTTP Request button could not be invoked.'
                Write-WorkerResult $result
                exit 0
            }
        } else {
            $requestAction = [string]$params.action
            if ($requestAction -notin @('login', 'list', 'get') -or
                $null -eq $hostInput -or
                $null -eq $usernameInput -or
                $null -eq $passwordInput) {
                $result.status = 'gui_unsupported'
                $result.message = 'The FTP host, username, or password controls are incomplete.'
                Write-WorkerResult $result
                exit 0
            }
            $ftpPort = if ($null -eq $params.port) { 21 } else { [int]$params.port }
            if (-not (Set-UiaElementValue $hostInput ([string]$params.host)) -or
                -not (Set-UiaElementValue $usernameInput ([string]$params.username)) -or
                -not (Set-UiaElementValue $passwordInput ([string]$params.password))) {
                $result.status = 'gui_unsupported'
                $result.message = 'The FTP connection controls could not be populated.'
                Write-WorkerResult $result
                exit 0
            }
            if ($null -ne $portInput) {
                if (-not (Set-UiaElementValue $portInput ([string]$ftpPort))) {
                    $result.status = 'gui_unsupported'
                    $result.message = 'The FTP port control could not be populated.'
                    Write-WorkerResult $result
                    exit 0
                }
            } elseif ($ftpPort -ne 21) {
                $result.status = 'gui_unsupported'
                $result.message = 'A non-default FTP port requires a verified port input.'
                Write-WorkerResult $result
                exit 0
            }
            if ($requestAction -eq 'get') {
                if ($null -eq $remoteInput -or
                    -not (Set-UiaElementValue $remoteInput ([string]$params.remotePath))) {
                    $result.status = 'gui_unsupported'
                    $result.message = 'The FTP remote file control is missing or could not be populated.'
                    Write-WorkerResult $result
                    exit 0
                }
            }
            if ($null -ne $loginButton) {
                $result.loginInvoked = Invoke-UiaElement $loginButton
                if (-not $result.loginInvoked) {
                    $result.status = 'gui_unsupported'
                    $result.message = 'The FTP Login button could not be invoked.'
                    Write-WorkerResult $result
                    exit 0
                }
                if ($requestAction -ne 'login') {
                    $loginBudget = [Math]::Min(5000, $timeoutMs)
                    $loginDeadline = [DateTime]::UtcNow.AddMilliseconds($loginBudget)
                    $loginOutcome = Wait-ClientOutput -Area $outputArea.element -Before $initialOutput -Deadline $loginDeadline
                    $operationBaseline = [string]$loginOutcome.output
                    if ($loginOutcome.completed -and -not $loginOutcome.ok) {
                        $result.output = Get-SafeOutputText $operationBaseline
                        $result.outputLineCount = Get-LineCount $result.output
                        $result.changed = $operationBaseline -cne $initialOutput
                        $result.status = 'verification_failed'
                        $result.message = 'The FTP login produced an error output.'
                        Write-WorkerResult $result
                        exit 0
                    }
                }
            } elseif ($requestAction -eq 'login') {
                $result.status = 'gui_unsupported'
                $result.message = 'The FTP Login button is missing or disabled.'
                Write-WorkerResult $result
                exit 0
            }
            $actionButton = if ($requestAction -eq 'list') {
                $listButton
            } elseif ($requestAction -eq 'get') {
                $getButton
            } else {
                $null
            }
            if ($requestAction -ne 'login') {
                if ($null -eq $actionButton) {
                    $result.status = 'gui_unsupported'
                    $result.message = 'The requested FTP action button is missing or disabled.'
                    Write-WorkerResult $result
                    exit 0
                }
                $result.actionInvoked = Invoke-UiaElement $actionButton
                if (-not $result.actionInvoked) {
                    $result.status = 'gui_unsupported'
                    $result.message = 'The requested FTP action button could not be invoked.'
                    Write-WorkerResult $result
                    exit 0
                }
            } else {
                $result.actionInvoked = $result.loginInvoked
            }
        }

        $deadline = [DateTime]::UtcNow.AddMilliseconds($timeoutMs)
        $outcome = Wait-ClientOutput -Area $outputArea.element -Before $operationBaseline -Deadline $deadline
        $result.output = Get-SafeOutputText ([string]$outcome.output)
        $result.outputLineCount = Get-LineCount $result.output
        $result.changed = [bool]$outcome.changed -or
            ([string]$outcome.output -cne $initialOutput)
        $result.status = if ($outcome.ok) {
            'ok'
        } else {
            'verification_failed'
        }
        $result.message = if ($outcome.ok) {
            ''
        } elseif ($outcome.completed) {
            'The Client application reported an error or failure.'
        } else {
            'The Client application did not produce verified output before the timeout.'
        }
        Write-WorkerResult $result
        exit 0
    }

    if ($actionName -eq 'endpoint_read_logs') {
        $endpointRole = [string]$params.endpointRole
        if ($endpointRole -notin @('server', 'client')) {
            throw 'Endpoint log role is invalid.'
        }
        if ($endpointRole -eq 'server') {
            $logPatterns = Get-LogTabPatterns
            $result.controls.logTab = $null -ne (
                Find-UiaElement -Root $root -Patterns $logPatterns -ControlTypes @(
                    [System.Windows.Automation.ControlType]::TabItem
                )
            )
            $result.tabSelected = Select-TopTabByPatterns -Patterns $logPatterns -PageReady {
                Test-LogsPageReady
            }
            $selected = Get-SelectedTabName $root
            $result.controls.logTab =
                $result.controls.logTab -or
                $result.tabSelected -or
                (Test-LogsPageReady)
            if (-not $result.tabSelected -and
                -not (Test-NamePatterns -Text $selected -Patterns $logPatterns) -and
                -not (Test-LogsPageReady)) {
                $result.status = 'gui_unsupported'
                $result.message = 'The Server log tab could not be selected or verified.'
                Write-WorkerResult $result
                exit 0
            }
        } else {
            $result.tabSelected = $false
        }

        $outputArea = if ($endpointRole -eq 'server') {
            Get-OutputArea -PreferredIds @(3010) -PreferredClasses @(
                'RichEdit20A',
                'RichEdit20W',
                'RICHEDIT50W'
            )
        } else {
            Get-OutputArea
        }
        $result.controls.outputArea = $null -ne $outputArea
        if ($null -eq $outputArea) {
            $result.status = 'gui_unsupported'
            $result.message = 'The endpoint window has no verified readable Log or Client output area.'
            Write-WorkerResult $result
            exit 0
        }

        $rawOutput = [string](Read-OutputAreaText $outputArea.element)
        $rawLines = @(
            $rawOutput -split "`r?`n" |
                ForEach-Object { $_.Trim() } |
                Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
        )
        $result.lineCount = $rawLines.Count
        $result.truncated = $rawLines.Count -gt $script:maxLogLines
        $selectedLines = if ($result.truncated) {
            $rawLines | Select-Object -Last $script:maxLogLines
        } else {
            $rawLines
        }
        $safeLines = New-Object System.Collections.Generic.List[string]
        foreach ($line in $selectedLines) {
            $safeLine = ConvertTo-SafeText $line
            $safeLines.Add((Protect-SensitiveText $safeLine))
        }
        $result.lines = $safeLines.ToArray()
        $result.redactionApplied = [bool]$script:redactionApplied
        $result.status = 'ok'
        $result.message = ''
        Write-WorkerResult $result
        exit 0
    }

    throw 'Endpoint service action was not handled.'
} catch {
    $result.status = 'error'
    $result.message = ConvertTo-SafeText $_.Exception.Message
    Write-WorkerResult $result
}
