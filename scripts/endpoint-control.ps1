param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('endpoint_inspect', 'endpoint_configure_ipv4', 'endpoint_connect_wlan')]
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

function New-EndpointResult {
    return [ordered]@{
        status = 'error'
        action = 'inspect'
        deviceTitle = ''
        endpointKind = 'pc'
        message = ''
        elapsedMs = 0
        window = [ordered]@{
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
        controls = [ordered]@{
            ipv4Settings = $false
            dhcpMode = $false
            staticMode = $false
            applyButton = $false
            commandLine = $false
            ssidList = $false
            connectButton = $false
            passwordInput = $false
        }
        ipv4 = $null
        before = $null
        after = $null
        wlan = $null
        applyClicked = $false
        changed = $false
        rollback = $null
        credentials = $null
    }
}

$result = New-EndpointResult
$startedAt = [DateTime]::UtcNow
$secret = ''

function Read-WorkerPayload {
    $encoded = [Console]::In.ReadToEnd()
    if ([string]::IsNullOrWhiteSpace($encoded)) {
        throw 'Endpoint control input is empty.'
    }
    try {
        $bytes = [Convert]::FromBase64String($encoded.Trim())
        $json = [Text.Encoding]::UTF8.GetString($bytes)
    } catch {
        throw 'Endpoint control input is not valid Base64-UTF8.'
    }
    if ([string]::IsNullOrWhiteSpace($json)) {
        throw 'Endpoint control input is empty.'
    }
    return $json
}

function ConvertTo-SafeText {
    param([object]$Value)
    $text = if ($null -eq $Value) { '' } else { [string]$Value }
    if (-not [string]::IsNullOrEmpty($secret)) {
        $text = $text.Replace($secret, '[REDACTED]')
    }
    return $text
}

function Write-EndpointResult {
    $result.elapsedMs = [int]([DateTime]::UtcNow - $startedAt).TotalMilliseconds
    $result.message = ConvertTo-SafeText $result.message
    $result | ConvertTo-Json -Compress -Depth 8
}

if ($Action -ceq 'endpoint_inspect') {
    $result.action = 'inspect'
} elseif ($Action -ceq 'endpoint_configure_ipv4') {
    $result.action = 'configure_ipv4'
} elseif ($Action -ceq 'endpoint_connect_wlan') {
    $result.action = 'connect_wlan'
} else {
    throw 'Unsupported endpoint control action.'
}

try {
    $inputText = Read-WorkerPayload
    $request = $inputText | ConvertFrom-Json
    $actionName = [string]$request.action
    $params = $request.params
    if ($actionName -cne $Action) {
        throw 'Endpoint control action mismatch.'
    }
    if ($Action -ceq 'endpoint_connect_wlan') {
        $secret = [string]$params.password
        $result.credentials = [ordered]@{ password = '[REDACTED]' }
    }

    $deviceTitle = [string]$params.deviceTitle
    $endpointKind = [string]$params.endpointKind
    $result.deviceTitle = $deviceTitle
    $result.endpointKind = $endpointKind
    if ([string]::IsNullOrWhiteSpace($deviceTitle) -or
        $deviceTitle.Length -gt 128 -or
        $deviceTitle -match '[\x00-\x1F\x7F]') {
        throw 'Endpoint device title is invalid.'
    }
    if ($endpointKind -notin @('pc', 'sta')) {
        throw 'Endpoint kind is invalid.'
    }

    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class EnspEndpointControlNative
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
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsWindowEnabled(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int command);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
    public static extern int GetWindowLong(IntPtr hWnd, int index);

    [DllImport("user32.dll")]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint message, IntPtr wParam, StringBuilder lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint message, IntPtr wParam, string lParam);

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
}
'@

    $processIds = @(
        Get-Process -Name 'eNSP_Client', 'eNSP_PCServer', 'eNSP_PCClient' -ErrorAction SilentlyContinue |
            ForEach-Object { [uint32]$_.Id }
    )
    if ($processIds.Count -eq 0) {
        $result.status = 'window_not_found'
        $result.message = 'No eNSP process is available for GUI automation.'
        Write-EndpointResult
        exit 0
    }

    [uint32]$windowProcessId = 0
    $window = [EnspEndpointControlNative]::FindTopWindow(
        $processIds,
        $deviceTitle,
        [ref]$windowProcessId
    )
    if ($window -eq [IntPtr]::Zero) {
        $result.status = 'window_not_found'
        $result.message = 'No exact-title eNSP endpoint window was found.'
        Write-EndpointResult
        exit 0
    }

    $processName = ''
    try {
        $processName = (Get-Process -Id $windowProcessId -ErrorAction Stop).ProcessName
    } catch {
        $processName = 'unknown'
    }
    $visibleBefore = [EnspEndpointControlNative]::IsWindowVisible($window)
    $minimizedBefore = [EnspEndpointControlNative]::IsIconic($window)
    [void][EnspEndpointControlNative]::ShowWindow($window, 9)
    [void][EnspEndpointControlNative]::BringWindowToTop($window)
    [void][EnspEndpointControlNative]::SetForegroundWindow($window)
    Start-Sleep -Milliseconds 150
    $visibleAfterRestore = [EnspEndpointControlNative]::IsWindowVisible($window)
    $result.window = [ordered]@{
        found = $true
        processId = [int]$windowProcessId
        processName = $processName
        title = [EnspEndpointControlNative]::GetWindowTextValue($window)
        handle = $window.ToInt64().ToString('X')
        visibleBefore = $visibleBefore
        minimizedBefore = $minimizedBefore
        restored = (-not $visibleBefore) -or $minimizedBefore
        visibleAfterRestore = $visibleAfterRestore
    }
    if (-not $visibleAfterRestore) {
        $result.status = 'gui_unsupported'
        $result.message = 'The endpoint window could not be restored to a visible state.'
        Write-EndpointResult
        exit 0
    }

    function Get-Children {
        return [EnspEndpointControlNative]::GetChildren($window)
    }

    function Get-Class {
        param([IntPtr]$Handle)
        return [EnspEndpointControlNative]::GetClassNameValue($Handle)
    }

    function Get-ControlText {
        param([IntPtr]$Handle)
        return [EnspEndpointControlNative]::GetControlText($Handle)
    }

    function Find-ControlById {
        param([int]$Id, [string[]]$Classes = @())
        foreach ($child in Get-Children) {
            if ([EnspEndpointControlNative]::GetDlgCtrlID($child) -ne $Id) {
                continue
            }
            if ($Classes.Count -gt 0 -and
                $Classes -notcontains [EnspEndpointControlNative]::GetClassNameValue($child)) {
                continue
            }
            return $child
        }
        return [IntPtr]::Zero
    }

    function Find-ControlByText {
        param([string]$Text, [string]$ClassName = 'Button')
        foreach ($child in Get-Children) {
            if ([EnspEndpointControlNative]::GetClassNameValue($child) -ine $ClassName) {
                continue
            }
            if ((Get-ControlText $child).Trim() -ieq $Text) {
                return $child
            }
        }
        return [IntPtr]::Zero
    }

    function Find-LargestClass {
        param([string]$ClassName)
        $selected = [IntPtr]::Zero
        [long]$selectedArea = -1
        foreach ($child in Get-Children) {
            if ([EnspEndpointControlNative]::GetClassNameValue($child) -ine $ClassName) {
                continue
            }
            $rect = New-Object EnspEndpointControlNative+RECT
            if (-not [EnspEndpointControlNative]::GetWindowRect($child, [ref]$rect)) {
                continue
            }
            $area =
                [Math]::Max(0, $rect.Right - $rect.Left) *
                [long][Math]::Max(0, $rect.Bottom - $rect.Top)
            if ($area -gt $selectedArea) {
                $selected = $child
                $selectedArea = $area
            }
        }
        return $selected
    }

    function Has-PasswordEdit {
        foreach ($child in Get-Children) {
            if ([EnspEndpointControlNative]::GetClassNameValue($child) -ine 'Edit') {
                continue
            }
            $style = [uint32][EnspEndpointControlNative]::GetWindowLong($child, -16)
            if (($style -band 0x00000020) -ne 0 -and
                [EnspEndpointControlNative]::IsWindowEnabled($child)) {
                return $true
            }
        }
        return $false
    }

    function Get-ControlFlags {
        $ip = Find-ControlById -Id 1004 -Classes @('SysIPAddress32')
        $mask = Find-ControlById -Id 1005 -Classes @('SysIPAddress32')
        $gateway = Find-ControlById -Id 1006 -Classes @('SysIPAddress32')
        $staticMode = Find-ControlById -Id 1001 -Classes @('Button')
        $dhcpMode = Find-ControlById -Id 1086 -Classes @('Button')
        $apply = Find-ControlById -Id 1026 -Classes @('Button')
        $commandLine = Find-LargestClass -ClassName 'RichEdit20A'
        if ($commandLine -eq [IntPtr]::Zero) {
            $commandLine = Find-LargestClass -ClassName 'RichEdit20W'
        }
        if ($commandLine -eq [IntPtr]::Zero) {
            $commandLine = Find-LargestClass -ClassName 'RICHEDIT50W'
        }
        $ssidList = Find-LargestClass -ClassName 'SysListView32'
        $connectText = [regex]::Unescape('\u8fde\u63a5')
        $connect = Find-ControlByText -Text 'Connect'
        if ($connect -eq [IntPtr]::Zero) {
            $connect = Find-ControlByText -Text $connectText
        }
        return [ordered]@{
            ipv4Settings =
                $ip -ne [IntPtr]::Zero -and
                $mask -ne [IntPtr]::Zero -and
                $gateway -ne [IntPtr]::Zero
            dhcpMode = $dhcpMode -ne [IntPtr]::Zero
            staticMode = $staticMode -ne [IntPtr]::Zero
            applyButton = $apply -ne [IntPtr]::Zero
            commandLine = $commandLine -ne [IntPtr]::Zero
            ssidList = $ssidList -ne [IntPtr]::Zero
            connectButton = $connect -ne [IntPtr]::Zero
            passwordInput = Has-PasswordEdit
        }
    }

    $result.controls = Get-ControlFlags

    function Get-Ipv4Mode {
        $staticMode = Find-ControlById -Id 1001 -Classes @('Button')
        $dhcpMode = Find-ControlById -Id 1086 -Classes @('Button')
        if ($staticMode -eq [IntPtr]::Zero -or $dhcpMode -eq [IntPtr]::Zero) {
            return @('unknown', 'unverified')
        }
        $staticStyle = [uint32][EnspEndpointControlNative]::GetWindowLong($staticMode, -16)
        $dhcpStyle = [uint32][EnspEndpointControlNative]::GetWindowLong($dhcpMode, -16)
        $staticSelected = ($staticStyle -band 0x00010000) -ne 0
        $dhcpSelected = ($dhcpStyle -band 0x00010000) -ne 0
        if ($staticSelected -and -not $dhcpSelected) {
            return @('static', 'button_style')
        }
        if ($dhcpSelected -and -not $staticSelected) {
            return @('dhcp', 'button_style')
        }
        return @('unknown', 'unverified')
    }

    function Read-Ipv4Snapshot {
        $ip = Find-ControlById -Id 1004 -Classes @('SysIPAddress32')
        $mask = Find-ControlById -Id 1005 -Classes @('SysIPAddress32')
        $gateway = Find-ControlById -Id 1006 -Classes @('SysIPAddress32')
        $mac = Find-ControlById -Id 1007 -Classes @('Edit')
        $dns1 = Find-ControlById -Id 1087 -Classes @('SysIPAddress32')
        $dns2 = Find-ControlById -Id 1088 -Classes @('SysIPAddress32')
        $modeInfo = Get-Ipv4Mode
        return [ordered]@{
            mode = [string]$modeInfo[0]
            modeSource = [string]$modeInfo[1]
            ipAddress = if ($ip -eq [IntPtr]::Zero) { $null } else { (Get-ControlText $ip).Trim() }
            subnetMask = if ($mask -eq [IntPtr]::Zero) { $null } else { (Get-ControlText $mask).Trim() }
            gateway = if ($gateway -eq [IntPtr]::Zero) { $null } else { (Get-ControlText $gateway).Trim() }
            macAddress = if ($mac -eq [IntPtr]::Zero) { $null } else { (Get-ControlText $mac).Trim() }
            dns1 = if ($dns1 -eq [IntPtr]::Zero) { $null } else { (Get-ControlText $dns1).Trim() }
            dns2 = if ($dns2 -eq [IntPtr]::Zero) { $null } else { (Get-ControlText $dns2).Trim() }
        }
    }

    function Get-ConnectionState {
        $connectedText = [regex]::Unescape('\u5df2\u8fde\u63a5')
        $disconnectedText = [regex]::Unescape('\u5df2\u65ad\u5f00')
        $connectingText = [regex]::Unescape('\u6b63\u5728\u8fde\u63a5')
        $state = 'unknown'
        foreach ($child in Get-Children) {
            $class = Get-Class $child
            if ($class -notin @('Static', 'Button')) {
                continue
            }
            $text = (Get-ControlText $child).Trim()
            if ($text -match '(?i)^Connected$|^Connected\.$' -or
                $text -eq $connectedText) {
                $state = 'connected'
                break
            }
            if ($text -match '(?i)^Connecting\.{0,3}$' -or
                $text -eq $connectingText) {
                $state = 'connecting'
                continue
            }
            if ($text -match '(?i)^Disconnected$' -or $text -eq $disconnectedText) {
                if ($state -eq 'unknown') {
                    $state = 'disconnected'
                }
            }
        }
        return $state
    }

    function Get-SelectedSsid {
        try {
            $root = [System.Windows.Automation.AutomationElement]::FromHandle($window)
            $all = $root.FindAll(
                [System.Windows.Automation.TreeScope]::Descendants,
                [System.Windows.Automation.Condition]::TrueCondition
            )
            for ($index = 0; $index -lt $all.Count; $index++) {
                $element = $all.Item($index)
                if ($null -eq $element -or
                    $element.Current.ControlType -ne
                        [System.Windows.Automation.ControlType]::ListItem) {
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
                    return $element.Current.Name
                }
            }
        } catch {
            return $null
        }
        return $null
    }

    function Get-ListViewCount {
        $list = Find-LargestClass -ClassName 'SysListView32'
        if ($list -eq [IntPtr]::Zero) {
            return $null
        }
        return [int][EnspEndpointControlNative]::SendMessage(
            $list,
            0x1004,
            [IntPtr]::Zero,
            [IntPtr]::Zero
        ).ToInt64()
    }

    function Get-SignalPercent {
        foreach ($child in Get-Children) {
            if ((Get-Class $child) -notin @('Static', 'Button')) {
                continue
            }
            $text = (Get-ControlText $child).Trim()
            $match = [regex]::Match($text, '(?<!\d)(\d{1,3})\s*%')
            if ($match.Success) {
                $value = [int]$match.Groups[1].Value
                if ($value -ge 0 -and $value -le 100) {
                    return $value
                }
            }
        }
        return $null
    }

    function Read-WlanEvidence {
        $list = Find-LargestClass -ClassName 'SysListView32'
        $connectText = [regex]::Unescape('\u8fde\u63a5')
        $connect = Find-ControlByText -Text 'Connect'
        if ($connect -eq [IntPtr]::Zero) {
            $connect = Find-ControlByText -Text $connectText
        }
        $supported = $list -ne [IntPtr]::Zero -and $connect -ne [IntPtr]::Zero
        $state = Get-ConnectionState
        $connected = if ($state -eq 'connected') {
            $true
        } elseif ($state -eq 'disconnected') {
            $false
        } else {
            $null
        }
        $ipv4 = Read-Ipv4Snapshot
        return [ordered]@{
            supported = $supported
            connected = $connected
            ssid = Get-SelectedSsid
            ssidListCount = Get-ListViewCount
            signalPercent = Get-SignalPercent
            dhcpEnabled = if ($ipv4.mode -eq 'dhcp') {
                $true
            } elseif ($ipv4.mode -eq 'static') {
                $false
            } else {
                $null
            }
            status = $state
            reason = if ($supported) { $null } else { 'wlan_controls_not_observed' }
        }
    }

    function Set-ControlText {
        param([IntPtr]$Control, [string]$Value)
        [void][EnspEndpointControlNative]::SendMessage(
            $Control,
            0x000C,
            [IntPtr]::Zero,
            $Value
        )
    }

    function Notify-ControlChanged {
        param([IntPtr]$Control)
        $parent = [EnspEndpointControlNative]::GetParent($Control)
        if ($parent -eq [IntPtr]::Zero) {
            return
        }
        $id = [EnspEndpointControlNative]::GetDlgCtrlID($Control)
        $wParam = [IntPtr](((0x0300 -shl 16) -bor ($id -band 0xFFFF)))
        [void][EnspEndpointControlNative]::SendMessage(
            $parent,
            0x0111,
            $wParam,
            $Control
        )
    }

    function Set-ControlEnabled {
        param([IntPtr]$Control)
        return [EnspEndpointControlNative]::IsWindowEnabled($Control)
    }

    function Wait-ApplyEnabled {
        param([IntPtr]$Apply, [int]$TimeoutMs = 2000)
        $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
        while ([DateTime]::UtcNow -lt $deadline) {
            if (Set-ControlEnabled $Apply) {
                return $true
            }
            Start-Sleep -Milliseconds 100
        }
        return (Set-ControlEnabled $Apply)
    }

    function Test-Ipv4Target {
        param([object]$Snapshot, [object]$Target)
        if ($Snapshot.mode -ne $Target.mode) {
            return $false
        }
        if ($Target.mode -eq 'dhcp') {
            return $true
        }
        return (
            $Snapshot.ipAddress -eq $Target.ipAddress -and
            $Snapshot.subnetMask -eq $Target.subnetMask -and
            $Snapshot.gateway -eq $Target.gateway -and
            ($null -eq $Target.dns1 -or $Snapshot.dns1 -eq $Target.dns1) -and
            ($null -eq $Target.dns2 -or $Snapshot.dns2 -eq $Target.dns2)
        )
    }

    function Invoke-Ipv4Application {
        param([object]$Target)
        $ip = Find-ControlById -Id 1004 -Classes @('SysIPAddress32')
        $mask = Find-ControlById -Id 1005 -Classes @('SysIPAddress32')
        $gateway = Find-ControlById -Id 1006 -Classes @('SysIPAddress32')
        $dns1 = Find-ControlById -Id 1087 -Classes @('SysIPAddress32')
        $dns2 = Find-ControlById -Id 1088 -Classes @('SysIPAddress32')
        $staticMode = Find-ControlById -Id 1001 -Classes @('Button')
        $dhcpMode = Find-ControlById -Id 1086 -Classes @('Button')
        $apply = Find-ControlById -Id 1026 -Classes @('Button')
        if ($ip -eq [IntPtr]::Zero -or
            $mask -eq [IntPtr]::Zero -or
            $gateway -eq [IntPtr]::Zero -or
            $staticMode -eq [IntPtr]::Zero -or
            $dhcpMode -eq [IntPtr]::Zero -or
            $apply -eq [IntPtr]::Zero) {
            return [ordered]@{
                ok = $false
                unsupported = $true
                message = 'The endpoint IPv4 settings control set is incomplete.'
                applyClicked = $false
                after = $null
            }
        }
        $settingsPage = [EnspEndpointControlNative]::GetParent($ip)
        $pageWasVisible = [EnspEndpointControlNative]::IsWindowVisible($settingsPage)
        try {
            if (-not $pageWasVisible) {
                [void][EnspEndpointControlNative]::ShowWindow($settingsPage, 5)
                Start-Sleep -Milliseconds 150
            }
            $modeButton = if ($Target.mode -eq 'static') { $staticMode } else { $dhcpMode }
            [void][EnspEndpointControlNative]::SendMessage(
                $modeButton,
                0x00F5,
                [IntPtr]::Zero,
                [IntPtr]::Zero
            )
            Start-Sleep -Milliseconds 150
            if ($Target.mode -eq 'static') {
                Set-ControlText $ip $Target.ipAddress
                Set-ControlText $mask $Target.subnetMask
                Set-ControlText $gateway $Target.gateway
                Notify-ControlChanged $ip
                Notify-ControlChanged $mask
                Notify-ControlChanged $gateway
                if ($null -ne $Target.dns1 -and $dns1 -ne [IntPtr]::Zero) {
                    Set-ControlText $dns1 $Target.dns1
                    Notify-ControlChanged $dns1
                }
                if ($null -ne $Target.dns2 -and $dns2 -ne [IntPtr]::Zero) {
                    Set-ControlText $dns2 $Target.dns2
                    Notify-ControlChanged $dns2
                }
            }
            Start-Sleep -Milliseconds 200
            $applyWasClicked = $false
            if (Wait-ApplyEnabled -Apply $apply -TimeoutMs 2000) {
                [void][EnspEndpointControlNative]::SendMessage(
                    $apply,
                    0x00F5,
                    [IntPtr]::Zero,
                    [IntPtr]::Zero
                )
                $applyWasClicked = $true
                Start-Sleep -Milliseconds 800
            }
            $after = Read-Ipv4Snapshot
            $ok = Test-Ipv4Target -Snapshot $after -Target $Target
            return [ordered]@{
                ok = $ok
                unsupported = $false
                message = if ($ok) { '' } else {
                    'The endpoint Apply action did not produce the requested IPv4 state.'
                }
                applyClicked = $applyWasClicked
                after = $after
            }
        } finally {
            if (-not $pageWasVisible) {
                [void][EnspEndpointControlNative]::ShowWindow($settingsPage, 0)
            }
        }
    }

    function Get-Ipv4Target {
        $target = [ordered]@{
            mode = [string]$params.mode
            modeSource = 'button_style'
            ipAddress = $null
            subnetMask = $null
            gateway = $null
            macAddress = $null
            dns1 = $null
            dns2 = $null
        }
        if ($target.mode -eq 'static') {
            $target.ipAddress = [string]$params.ipv4Address
            $target.subnetMask = [string]$params.subnetMask
            $target.gateway = [string]$params.gateway
            if ($null -ne $params.dns1) {
                $target.dns1 = [string]$params.dns1
            }
            if ($null -ne $params.dns2) {
                $target.dns2 = [string]$params.dns2
            }
        }
        return $target
    }

    function Select-Ssid {
        param([string]$Ssid)
        try {
            $root = [System.Windows.Automation.AutomationElement]::FromHandle($window)
            $all = $root.FindAll(
                [System.Windows.Automation.TreeScope]::Descendants,
                [System.Windows.Automation.Condition]::TrueCondition
            )
            for ($index = 0; $index -lt $all.Count; $index++) {
                $element = $all.Item($index)
                if ($null -eq $element -or
                    $element.Current.ControlType -ne
                        [System.Windows.Automation.ControlType]::ListItem -or
                    $element.Current.Name -cne $Ssid) {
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
                $pattern.Select()
                return $true
            }
        } catch {
            return $false
        }
        return $false
    }

    function Find-PasswordDialog {
        foreach ($top in [EnspEndpointControlNative]::GetTopWindows($processIds)) {
            if ($top -eq $window -or
                -not [EnspEndpointControlNative]::IsWindowVisible($top)) {
                continue
            }
            foreach ($child in [EnspEndpointControlNative]::GetChildren($top)) {
                if ([EnspEndpointControlNative]::GetClassNameValue($child) -ine 'Edit') {
                    continue
                }
                $style = [uint32][EnspEndpointControlNative]::GetWindowLong($child, -16)
                if (($style -band 0x00000020) -ne 0 -and
                    [EnspEndpointControlNative]::IsWindowVisible($child) -and
                    [EnspEndpointControlNative]::IsWindowEnabled($child)) {
                    return [pscustomobject]@{
                        window = $top
                        edit = $child
                    }
                }
            }
        }
        return $null
    }

    function Find-DialogConfirmButton {
        param([IntPtr]$Dialog)
        $names = @(
            'OK',
            'Confirm',
            'Connect',
            'Login',
            [regex]::Unescape('\u786e\u5b9a'),
            [regex]::Unescape('\u8fde\u63a5'),
            [regex]::Unescape('\u767b\u5f55')
        )
        foreach ($name in $names) {
            foreach ($child in [EnspEndpointControlNative]::GetChildren($Dialog)) {
                if ([EnspEndpointControlNative]::GetClassNameValue($child) -ine 'Button') {
                    continue
                }
                if ((Get-ControlText $child).Trim() -ieq $name -and
                    [EnspEndpointControlNative]::IsWindowEnabled($child)) {
                    return $child
                }
            }
        }
        return [IntPtr]::Zero
    }

    function Invoke-WlanConnection {
        $ssid = [string]$params.ssid
        $securityMode = [string]$params.securityMode
        $list = Find-LargestClass -ClassName 'SysListView32'
        $connectText = [regex]::Unescape('\u8fde\u63a5')
        $connect = Find-ControlByText -Text 'Connect'
        if ($connect -eq [IntPtr]::Zero) {
            $connect = Find-ControlByText -Text $connectText
        }
        if ($list -eq [IntPtr]::Zero -or $connect -eq [IntPtr]::Zero) {
            return [ordered]@{
                supported = $false
                ok = $false
                message = 'The STA window does not expose both a VAP list and Connect button.'
                applyClicked = $false
                before = Read-WlanEvidence
                after = Read-WlanEvidence
            }
        }
        $listPage = [EnspEndpointControlNative]::GetParent($list)
        $pageWasVisible = [EnspEndpointControlNative]::IsWindowVisible($listPage)
        try {
            if (-not $pageWasVisible) {
                [void][EnspEndpointControlNative]::ShowWindow($listPage, 5)
                Start-Sleep -Milliseconds 200
            }
            $before = Read-WlanEvidence
            if ($before.connected -eq $true -and
                -not [string]::IsNullOrEmpty($before.ssid) -and
                $before.ssid -cne $ssid) {
                return [ordered]@{
                    supported = $true
                    ok = $false
                    message = 'The STA is already connected to a different SSID; disconnect it manually first.'
                    applyClicked = $false
                    before = $before
                    after = $before
                }
            }
            if ($before.connected -eq $true -and $before.ssid -ceq $ssid) {
                return [ordered]@{
                    supported = $true
                    ok = $true
                    message = ''
                    applyClicked = $false
                    before = $before
                    after = $before
                }
            }
            if (-not (Select-Ssid -Ssid $ssid)) {
                return [ordered]@{
                    supported = $false
                    ok = $false
                    message = 'The requested SSID is not selectable through the verified STA list profile.'
                    applyClicked = $false
                    before = $before
                    after = Read-WlanEvidence
                }
            }

            if ($securityMode -eq 'wpa2-psk') {
                $existingPassword = Find-PasswordDialog
                if ($null -ne $existingPassword) {
                    Set-ControlText $existingPassword.edit $secret
                    $confirm = Find-DialogConfirmButton -Dialog $existingPassword.window
                    if ($confirm -ne [IntPtr]::Zero) {
                        [void][EnspEndpointControlNative]::SendMessage(
                            $confirm,
                            0x00F5,
                            [IntPtr]::Zero,
                            [IntPtr]::Zero
                        )
                    }
                }
            }

            [void][EnspEndpointControlNative]::SendMessage(
                $connect,
                0x00F5,
                [IntPtr]::Zero,
                [IntPtr]::Zero
            )
            $applyClicked = $true

            if ($securityMode -eq 'wpa2-psk') {
                $deadline = [DateTime]::UtcNow.AddMilliseconds(2500)
                while ([DateTime]::UtcNow -lt $deadline) {
                    Start-Sleep -Milliseconds 150
                    $dialog = Find-PasswordDialog
                    if ($null -eq $dialog) {
                        continue
                    }
                    Set-ControlText $dialog.edit $secret
                    $confirm = Find-DialogConfirmButton -Dialog $dialog.window
                    if ($confirm -ne [IntPtr]::Zero) {
                        [void][EnspEndpointControlNative]::SendMessage(
                            $confirm,
                            0x00F5,
                            [IntPtr]::Zero,
                            [IntPtr]::Zero
                        )
                    }
                    break
                }
            }

            $timeoutMs = [int]$params.timeoutMs
            $deadline = [DateTime]::UtcNow.AddMilliseconds($timeoutMs)
            $after = Read-WlanEvidence
            while ([DateTime]::UtcNow -lt $deadline) {
                Start-Sleep -Milliseconds 250
                $after = Read-WlanEvidence
                if ($after.connected -eq $true -and $after.ssid -ceq $ssid) {
                    break
                }
                if ($after.connected -eq $false -and
                    $after.status -eq 'disconnected' -and
                    $after.ssidListCount -eq 0) {
                    break
                }
            }
            $ok = $after.connected -eq $true
            return [ordered]@{
                supported = $true
                ok = $ok
                message = if ($ok) { '' } else {
                    'The STA did not expose verified Connected state for the requested SSID.'
                }
                applyClicked = $applyClicked
                before = $before
                after = $after
            }
        } finally {
            if (-not $pageWasVisible) {
                [void][EnspEndpointControlNative]::ShowWindow($listPage, 0)
            }
        }
    }

    if ($actionName -eq 'endpoint_inspect') {
        if ($result.controls.ipv4Settings -eq $false) {
            $result.wlan = Read-WlanEvidence
            if ($endpointKind -eq 'sta' -and $result.wlan.supported -eq $true) {
                $result.status = 'ok'
                $result.message = ''
            } else {
                $result.status = 'gui_unsupported'
                $result.message = 'The endpoint does not expose the verified IPv4 control set.'
            }
            Write-EndpointResult
            exit 0
        }
        $result.ipv4 = Read-Ipv4Snapshot
        $result.wlan = if ($endpointKind -eq 'sta') {
            Read-WlanEvidence
        } else {
            $null
        }
        $result.status = 'ok'
        $result.message = ''
        Write-EndpointResult
        exit 0
    }

    if ($actionName -eq 'endpoint_configure_ipv4') {
        if ($result.controls.ipv4Settings -eq $false -or
            $result.controls.applyButton -eq $false) {
            $result.status = 'gui_unsupported'
            $result.message = 'The endpoint IPv4 settings or Apply control is missing.'
            Write-EndpointResult
            exit 0
        }
        $before = Read-Ipv4Snapshot
        $target = Get-Ipv4Target
        $result.before = $before
        if (Test-Ipv4Target -Snapshot $before -Target $target) {
            $result.after = $before
            $result.status = 'ok'
            $result.changed = $false
            $result.message = ''
            Write-EndpointResult
            exit 0
        }
        $application = Invoke-Ipv4Application -Target $target
        $result.applyClicked = [bool]$application.applyClicked
        $result.after = $application.after
        if ($application.unsupported -eq $true) {
            $result.status = 'gui_unsupported'
            $result.message = [string]$application.message
            Write-EndpointResult
            exit 0
        }
        if ($application.ok -eq $true) {
            $result.status = 'ok'
            $result.changed = $true
            $result.message = ''
            Write-EndpointResult
            exit 0
        }

        $rollback = [ordered]@{
            attempted = $false
            status = 'not_possible'
            before = $before
            after = $null
        }
        if ($before.mode -in @('static', 'dhcp')) {
            $rollback.attempted = $true
            $rollbackAttempt = Invoke-Ipv4Application -Target $before
            $rollback.after = $rollbackAttempt.after
            if ($rollbackAttempt.ok -eq $true) {
                $rollback.status = 'verified'
            } else {
                $rollback.status = 'failed'
            }
        } else {
            $rollback.status = 'not_needed'
        }
        $result.rollback = $rollback
        $result.status = if ($rollback.status -eq 'failed') {
            'rollback_failed'
        } else {
            'verification_failed'
        }
        $result.message = [string]$application.message
        Write-EndpointResult
        exit 0
    }

    if ($actionName -eq 'endpoint_connect_wlan') {
        if ($endpointKind -ne 'sta') {
            $result.status = 'gui_unsupported'
            $result.message = 'WLAN connection is supported only for STA endpoints.'
            Write-EndpointResult
            exit 0
        }
        $connection = Invoke-WlanConnection
        $result.before = $null
        $result.after = $null
        $result.wlan = $connection.after
        $result.applyClicked = [bool]$connection.applyClicked
        if ($connection.supported -eq $false) {
            $result.status = 'gui_unsupported'
            $result.message = [string]$connection.message
            Write-EndpointResult
            exit 0
        }
        $result.changed = (
            $null -eq $connection.before -or
            $connection.before.ssid -cne $connection.after.ssid -or
            $connection.before.connected -ne $connection.after.connected
        )
        if ($connection.ok -eq $true) {
            $result.status = 'ok'
            $result.message = ''
        } else {
            $result.status = 'verification_failed'
            $result.message = [string]$connection.message
        }
        Write-EndpointResult
        exit 0
    }

    throw 'Endpoint control action was not handled.'
} catch {
    $result.status = 'error'
    $result.message = ConvertTo-SafeText $_.Exception.Message
    Write-EndpointResult
}
