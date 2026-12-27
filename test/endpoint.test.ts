import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import { AppError } from "../src/errors.js";
import {
  endpointClientRequestWorkerResultSchema,
  endpointControlWorkerResultSchema,
  endpointLogsWorkerResultSchema,
  endpointPingWorkerResultSchema,
  endpointServerServiceWorkerResultSchema,
  encodePowerShellWorkerJson,
  parseEndpointPingOutput,
  parseEndpointServiceWorkerResult,
  runEndpointControlWorker,
  runEndpointPingWorker,
  runEndpointServiceWorker,
  redactEndpointSecretValue,
} from "../src/endpoint.js";
import {
  endpointOpenWindowWorkerResultSchema,
  runEndpointOpenWindowWorker,
} from "../src/endpoint-window.js";

const serviceRoot = resolve(process.cwd());

type PowerShellOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
};

function runPowerShell(
  args: string[],
  options: PowerShellOptions = {},
): Promise<{ stdout: string; stderr: string }> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  return new Promise((resolvePromise, reject) => {
    const child = spawn("powershell.exe", args, {
      cwd: options.cwd ?? serviceRoot,
      env: options.env ?? process.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (complete: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      complete();
    };
    timer = setTimeout(() => {
      child.kill();
      finish(() =>
        reject(
          new Error(
            `Windows PowerShell did not finish within ${timeoutMs} ms.`,
          ),
        ),
      );
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", (error) => {
      finish(() => reject(error));
    });
    child.once("close", (code, signal) => {
      finish(() => {
        if (code === 0) {
          resolvePromise({ stdout, stderr });
          return;
        }
        reject(
          new Error(
            `Windows PowerShell failed (code=${String(code)}, signal=${String(signal)}): ${stderr || stdout}`,
          ),
        );
      });
    });
  });
}

describe("eNSP endpoint ping parsing", () => {
  test("keeps the endpoint worker ASCII-only for Windows PowerShell 5.1", async () => {
    const script = await readFile(
      resolve(serviceRoot, "scripts", "endpoint-ping.ps1"),
      "utf8",
    );

    assert.doesNotMatch(script, /[^\x00-\x7F]/);
    assert.match(script, /\\u53d1\\u9001/);
    assert.match(script, /\\u63a5\\u6536/);
    assert.match(script, /\\u672a\\u914d/);
    assert.match(script, /ValidateSet\('endpoint_ping'\)/);
    assert.match(script, /\[Console\]::InputEncoding/);
  });

  test("selects the command tab through UIAutomation without coordinates", async () => {
    const script = await readFile(
      resolve(serviceRoot, "scripts", "endpoint-ping.ps1"),
      "utf8",
    );

    assert.doesNotMatch(script, /TCM_GETITEMRECT|GetTabRect|0x130A|AllocHGlobal/);
    assert.doesNotMatch(
      script,
      /GetTabClickPoints|AddTabClickPoint|0x0201|0x0202|SetCursorPos|mouse_event|SendInput/,
    );
    assert.match(script, /function Select-UiaConsoleTab/);
    assert.match(script, /AutomationElement\]::FromHandle/);
    assert.match(script, /ControlType\]::TabItem/);
    assert.match(script, /SelectionItemPattern/);
    assert.match(script, /selection\.Select\(\)/);
    assert.match(script, /\\u547d\\u4ee4\\u884c/);
  });

  test("finds visible RichEdit variants and safely enters the fixed command", async () => {
    const script = await readFile(
      resolve(serviceRoot, "scripts", "endpoint-ping.ps1"),
      "utf8",
    );

    assert.match(script, /RichEdit20A/);
    assert.match(script, /RichEdit20W/);
    assert.match(script, /RICHEDIT50W/);
    assert.match(script, /FindVisibleConsoleControl/);
    assert.match(
      script,
      /Get-Process -Name 'eNSP_Client', 'eNSP_PCServer', 'eNSP_PCClient'/,
    );
    assert.match(script, /IsWindowVisible/);
    assert.doesNotMatch(script, /0x00C2|EM_REPLACESEL/);
    assert.match(script, /SendMessage\(control, 0x0102,/);
    assert.match(script, /Thread\.Sleep\(10\)/);
    assert.match(script, /SubmitConsoleCommand/);
    assert.match(script, /\$command = "ping \$targetIp"/);
    assert.doesNotMatch(script, /ping -n/);
  });

  test("does not require a pending WM_CHAR command to appear in RichEdit text", async () => {
    const script = await readFile(
      resolve(serviceRoot, "scripts", "endpoint-ping.ps1"),
      "utf8",
    );
    const functionStart = script.indexOf("public static bool SendCommandText");
    const functionEnd = script.indexOf(
      "public static void SubmitConsoleCommand",
      functionStart,
    );

    assert.notEqual(functionStart, -1);
    assert.notEqual(functionEnd, -1);
    const sendCommandText = script.slice(functionStart, functionEnd);
    assert.match(sendCommandText, /SendMessage\(control, 0x0102,/);
    assert.doesNotMatch(sendCommandText, /EndsWith\(command|GetControlText\(control\)/);
    assert.match(sendCommandText, /return true;/);
  });

  test("activates the top-level endpoint window before sending the command", async () => {
    const script = await readFile(
      resolve(serviceRoot, "scripts", "endpoint-ping.ps1"),
      "utf8",
    );

    assert.match(script, /ShowWindow\(\$window, 9\)/);
    assert.match(script, /BringWindowToTop\(\$window\)/);
    assert.match(script, /SetForegroundWindow\(\$window\)/);
  });

  test("prefers the PC simulator control and restores a hidden endpoint dialog", async () => {
    const script = await readFile(
      resolve(serviceRoot, "scripts", "endpoint-ping.ps1"),
      "utf8",
    );
    const findTopStart = script.indexOf("public static IntPtr FindTopWindow");
    const findTopEnd = script.indexOf(
      "public static IntPtr[] GetChildren",
      findTopStart,
    );

    assert.notEqual(findTopStart, -1);
    assert.notEqual(findTopEnd, -1);
    const findTopWindow = script.slice(findTopStart, findTopEnd);
    assert.match(findTopWindow, /hiddenDialog/);
    assert.match(findTopWindow, /#32770/);
    assert.doesNotMatch(
      findTopWindow,
      /!ids\.Contains\(owner\) \|\| !IsWindowVisible/,
    );
    assert.match(script, /FindControlById\(\$window, 1084\)/);
    assert.match(script, /Select-UiaConsoleTab -Window \$window/);
    assert.match(script, /FindVisibleConsoleControl/);
    assert.match(script, /preferredVisible/);
    assert.match(script, /GetDlgCtrlID\(\$control\) -eq 1084/);
    assert.match(script, /GetDlgCtrlID\(\$candidate\) -eq 1084/);
  });

  test("resolves elevated-helper config paths independently of the caller cwd", async () => {
    const script = await readFile(
      resolve(serviceRoot, "scripts", "start-elevated-helper.ps1"),
      "utf8",
    );
    assert.match(script, /function Resolve-ServicePath/);
    assert.match(script, /Resolve-ServicePath \$ConfigPath/);
    assert.match(script, /Resolve-ServicePath \$tokenRelativePath/);
    assert.doesNotMatch(script, /GetFullPath\(\$ConfigPath\)/);
  });

  test("keeps the endpoint GUI bridge ASCII-only and coordinate-free", async () => {
    const script = await readFile(
      resolve(serviceRoot, "scripts", "endpoint-control.ps1"),
      "utf8",
    );
    assert.doesNotMatch(script, /[^\x00-\x7F]/);
    assert.doesNotMatch(script, /SetCursorPos|mouse_event|Invoke-Expression|Start-Process|cmd\.exe/i);
    assert.match(script, /\[Console\]::In\.ReadToEnd\(\)/);
    assert.match(
      script,
      /Get-Process -Name 'eNSP_Client', 'eNSP_PCServer', 'eNSP_PCClient'/,
    );
    assert.match(script, /Find-ControlById -Id 1004/);
    assert.match(script, /Find-ControlById -Id 1005/);
    assert.match(script, /Find-ControlById -Id 1006/);
    assert.match(script, /Find-ControlById -Id 1007/);
    assert.match(script, /Find-ControlById -Id 1026/);
    assert.match(script, /SelectionItemPattern/);
    assert.match(script, /\[REDACTED\]/);
    assert.match(
      script,
      /ValidateSet\('endpoint_inspect', 'endpoint_configure_ipv4', 'endpoint_connect_wlan'\)/,
    );
    assert.match(script, /\[Convert\]::FromBase64String/);
    assert.match(script, /\$actionName -cne \$Action/);
  });

  test("keeps the Server/Client GUI bridge pure ASCII, coordinate-free, and PowerShell 5.1 parseable", async () => {
    const scriptPath = resolve(serviceRoot, "scripts", "endpoint-services.ps1");
    const script = await readFile(scriptPath, "utf8");
    assert.doesNotMatch(script, /[^\x00-\x7F]/);
    assert.doesNotMatch(
      script,
      /SetCursorPos|mouse_event|SendInput|Invoke-Expression|Start-Process|cmd\.exe|TCM_GETITEMRECT|GetTabRect/i,
    );
    assert.match(
      script,
      /Get-Process -Name 'eNSP_Client', 'eNSP_PCServer', 'eNSP_PCClient'/,
    );
    assert.match(script, /ShowWindow\(\$window, 9\)/);
    assert.doesNotMatch(script, /TCM_SETCURSEL|0x130E/);
    assert.match(script, /Select-UiaSelectionByPatterns/);
    assert.match(script, /GetTabCountValue/);
    assert.match(script, /GetClientWidthValue/);
    assert.match(script, /ClickControlPoint/);
    assert.match(script, /0x0201/);
    assert.match(script, /0x0202/);
    assert.match(script, /\\u670d\\u52a1\\u5668\\u4fe1\\u606f/);
    assert.match(script, /\\u5ba2\\u6237\\u7aef/);
    assert.match(script, /\\u65e5\\u5fd7\\u4fe1\\u606f/);
    assert.match(script, /Find-NativeControlHandle -Id 163/);
    assert.match(script, /Test-VisibleButtonIdText -Id 1010/);
    assert.match(script, /Test-VisibleButtonIdText -Id 3010/);
    assert.match(script, /Find-NativeControlHandle -Id 1006/);
    assert.match(script, /Find-NativeControlHandle -Id 3007/);
    assert.match(script, /Find-NativeControlHandle -Id 4000/);
    assert.match(script, /Find-NativeControlHandle -Id 4001/);
    assert.match(script, /Find-NativeControlHandle -Id 4003/);
    assert.match(script, /Find-NativeControlHandle -Id 7001/);
    assert.match(script, /Find-NativeControlHandle -Id 7002/);
    assert.match(script, /Find-NativeControlHandle -Id 7003/);
    assert.match(script, /Find-NativeControlHandle -Id 7004/);
    assert.match(script, /Find-NativeControlHandle -Id 7011/);
    assert.match(script, /Find-NativeControlHandle -Id 7012/);
    assert.match(script, /Find-NativeControlHandle -Id 7031/);
    assert.match(script, /Find-NativeControlHandle -Id 7101/);
    assert.match(script, /BM_CLICK/);
    assert.match(script, /WM_SETTEXT/);
    assert.match(script, /SelectionItemPattern/);
    assert.match(script, /InvokePattern/);
    assert.match(script, /ValuePattern/);
    assert.match(script, /\[Console\]::In\.ReadToEnd\(\)/);
    assert.match(script, /Protect-SensitiveText/);
    assert.match(script, /\[REDACTED\]/);
    assert.doesNotMatch(script, /SetForegroundWindow/);
    assert.match(
      script,
      /ValidateSet\('endpoint_server_service', 'endpoint_client_request', 'endpoint_read_logs'\)/,
    );
    assert.match(script, /\[Convert\]::FromBase64String/);
    assert.match(script, /\$actionName -cne \$Action/);
    const authorizationPattern = script.indexOf(
      "authorization\\s*:\\s*(?:basic|bearer)\\s+",
    );
    const genericCredentialPattern = script.indexOf(
      "(password|passwd|pwd|secret|token)",
    );
    assert.notEqual(authorizationPattern, -1);
    assert.notEqual(genericCredentialPattern, -1);
    assert.ok(authorizationPattern < genericCredentialPattern);
    assert.match(script, /ftp:\/\/\[\^\/\\s:@\]\+:/);

    const powershell = await runPowerShell(
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$tokens=$null; $errors=$null; " +
          "[void][System.Management.Automation.Language.Parser]::ParseFile(" +
          "$env:ENSP_ENDPOINT_SCRIPT_PATH,[ref]$tokens,[ref]$errors); " +
          "if ($errors.Count -gt 0) { $errors | ForEach-Object { $_.Message }; exit 1 }; " +
          "Write-Output 'AST_OK'",
      ],
      {
        cwd: serviceRoot,
        env: {
          ...process.env,
          ENSP_ENDPOINT_SCRIPT_PATH: scriptPath,
        },
      },
    );
    assert.match(powershell.stdout, /AST_OK/);
  });

  test("recognizes visible Server service pages when UIA exposes no descendants", async () => {
    const scriptPath = resolve(serviceRoot, "scripts", "endpoint-services.ps1");
    const script = await readFile(scriptPath, "utf8");
    assert.match(script, /function Test-VisibleServiceControls/);
    assert.match(
      script,
      /\$ids = if \(\$Service -eq 'http'\) \{\s+@\(3010, 3007, 3012\)\s+\} else \{\s+@\(1010, 1006, 1015\)\s+\}/,
    );
    assert.match(
      script,
      /Find-NativeControlHandle -Id \$id -Classes @\('Button'\) -VisibleOnly/,
    );
    const testServicePageStart = script.indexOf("function Test-ServicePage");
    const testServicePageEnd = script.indexOf(
      "function Select-ServiceTab",
      testServicePageStart,
    );
    assert.notEqual(testServicePageStart, -1);
    assert.ok(testServicePageEnd > testServicePageStart);
    const testServicePage = script.slice(
      testServicePageStart,
      testServicePageEnd,
    );
    assert.match(
      testServicePage,
      /Test-VisibleServiceControls -Service \$Service/,
    );
    assert.match(script, /Select-ListBoxItemByScan -ListId 163/);
    assert.doesNotMatch(script, /stage28Probe|\$probe[A-Z]/);
  });

  test("keeps all four endpoint workers ASCII-only and Windows PowerShell 5.1 parseable", async () => {
    const scriptPaths = [
      "endpoint-control.ps1",
      "endpoint-open-window.ps1",
      "endpoint-ping.ps1",
      "endpoint-services.ps1",
    ].map((name) => resolve(serviceRoot, "scripts", name));

    for (const scriptPath of scriptPaths) {
      assert.doesNotMatch(await readFile(scriptPath, "utf8"), /[^\x00-\x7F]/);
    }

    const powershell = await runPowerShell(
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$paths=@($env:ENSP_ENDPOINT_WORKERS.Split(';')); " +
          "foreach ($path in $paths) { $tokens=$null; $errors=$null; " +
          "[void][System.Management.Automation.Language.Parser]::ParseFile(" +
          "$path,[ref]$tokens,[ref]$errors); if ($errors.Count -gt 0) { " +
          "$errors | ForEach-Object { $_.Message }; exit 1 } }; " +
          "Write-Output 'AST_OK'",
      ],
      {
        cwd: serviceRoot,
        env: {
          ...process.env,
          ENSP_ENDPOINT_WORKERS: scriptPaths.join(";"),
        },
      },
    );
    assert.match(powershell.stdout, /AST_OK/);
  });

  test("keeps the automatic window opener ASCII-only, fixed-action, and safety-gated", async () => {
    const scriptPath = resolve(
      serviceRoot,
      "scripts",
      "endpoint-open-window.ps1",
    );
    const script = await readFile(scriptPath, "utf8");

    assert.doesNotMatch(script, /[^\x00-\x7F]/);
    assert.doesNotMatch(
      script,
      /Invoke-Expression|Start-Process|cmd\.exe|TCM_GETITEMRECT|GetTabRect/i,
    );
    assert.doesNotMatch(script, /payload\.params\.command/i);
    assert.match(script, /ValidateSet\('endpoint_open_window'\)/);
    assert.match(
      script,
      /Get-Process -Name 'eNSP_Client', 'eNSP_PCServer', 'eNSP_PCClient'/,
    );
    assert.match(script, /\[Convert\]::FromBase64String/);
    assert.match(script, /\[Text\.UTF8Encoding\]::new\(\$false\)/);
    assert.match(script, /Try-Invoke-UiaEndpoint/);
    assert.match(script, /InvokePattern/);
    assert.match(script, /\$selectedCount -eq 1/);
    assert.match(script, /FindCanvasChild/);
    assert.match(script, /PostCanvasDoubleClick/);
    assert.match(script, /0x0203/);
    assert.match(script, /GetDpiForWindowSafe/);
    assert.match(script, /GetClientSize/);
    assert.match(script, /outside the visible canvas; no click was sent/);
    assert.match(script, /SetCursorPos/);
    assert.match(script, /previousCursor/);
    assert.match(script, /cursorRestored/);
    assert.match(script, /GetCursorPos\(out actual\)/);
    assert.match(script, /GetForegroundWindow\(\) != expectedForeground/);
    assert.match(script, /if \(-not \$precisionClickDelivered\)/);
    assert.match(script, /no precision click was sent/);
    assert.match(script, /SetWindowForeground/);
    assert.match(script, /foregroundConfirmed/);
    assert.match(script, /Wait-ExactEndpointWindow/);
    assert.match(script, /GetWindowTextValue\(\$Handle\) -ceq \$ExpectedTitle/);
    assert.match(script, /Find-NewMismatchedEndpointWindow/);
    assert.match(script, /mismatchedWindowObserved = \$true/);
    assert.match(script, /no precision click was attempted/);

    const mainWindowStart = script.indexOf("function Find-MainWindow");
    const mainWindowEnd = script.indexOf(
      "function Get-WaitBudget",
      mainWindowStart,
    );
    assert.notEqual(mainWindowStart, -1);
    assert.notEqual(mainWindowEnd, -1);
    const mainWindow = script.slice(mainWindowStart, mainWindowEnd);
    assert.match(mainWindow, /Get-Process -Name 'eNSP_Client'/);
    assert.doesNotMatch(mainWindow, /eNSP_PCServer|eNSP_PCClient/);

    const powershell = await runPowerShell(
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$tokens=$null; $errors=$null; " +
          "[void][System.Management.Automation.Language.Parser]::ParseFile(" +
          "$env:ENSP_ENDPOINT_SCRIPT_PATH,[ref]$tokens,[ref]$errors); " +
          "if ($errors.Count -gt 0) { $errors | ForEach-Object { $_.Message }; exit 1 }; " +
          "Write-Output 'AST_OK'",
      ],
      {
        cwd: serviceRoot,
        env: {
          ...process.env,
          ENSP_ENDPOINT_SCRIPT_PATH: scriptPath,
        },
      },
    );
    assert.match(powershell.stdout, /AST_OK/);
  });

  test("validates structured window-open evidence and all allowed methods", () => {
    const base = {
      status: "ok",
      action: "open_window",
      deviceTitle: "PC1",
      elapsedMs: 120,
      opened: true,
      alreadyOpen: false,
      method: "background_message",
      message: "exact title verified",
      diagnostics: {
        endpointWindowFound: true,
        mainWindowFound: true,
        mainWindowClassName: "eNSP_Client",
        canvasClassName: "CanvasHost",
        dpi: 96,
        dpiScale: 1,
        coordinateInsideCanvas: true,
        uiaInvokeAttempted: false,
        backgroundMessageDelivered: true,
        precisionDoubleClickAttempted: false,
        foregroundConfirmed: false,
        cursorRestored: false,
        mismatchedWindowObserved: false,
      },
    };
    assert.deepEqual(endpointOpenWindowWorkerResultSchema.parse(base), base);
    for (const method of [
      "existing_window",
      "uia_invoke",
      "background_message",
      "precision_double_click",
    ]) {
      assert.equal(
        endpointOpenWindowWorkerResultSchema.safeParse({
          ...base,
          method,
        }).success,
        true,
      );
    }
    assert.equal(
      endpointOpenWindowWorkerResultSchema.safeParse({
        ...base,
        action: "read_logs",
      }).success,
      false,
    );
  });

  test("keeps autostart management and double-click launch safe and ASCII-only", async () => {
    const managePath = resolve(
      serviceRoot,
      "scripts",
      "manage-helper-autostart.ps1",
    );
    const manage = await readFile(managePath, "utf8");
    const launcher = await readFile(
      resolve(serviceRoot, "scripts", "start-elevated-helper.ps1"),
      "utf8",
    );
    const command = await readFile(
      resolve(serviceRoot, "scripts", "start-helper.cmd"),
      "utf8",
    );
    const packageJson = JSON.parse(
      await readFile(resolve(serviceRoot, "package.json"), "utf8"),
    ) as { scripts: Record<string, string> };

    assert.doesNotMatch(manage, /[^\x00-\x7F]/);
    assert.doesNotMatch(launcher, /[^\x00-\x7F]/);
    assert.doesNotMatch(command, /[^\x00-\x7F]/);
    assert.match(manage, /ValidateSet\('install', 'uninstall', 'status'\)/);
    assert.match(manage, /New-ScheduledTaskTrigger -AtLogOn/);
    assert.match(manage, /-LogonType Interactive/);
    assert.match(manage, /-RunLevel Highest/);
    assert.match(manage, /-NoElevationRequest/);
    assert.match(manage, /-WindowStyle Hidden/);
    assert.match(manage, /Test-LoopbackTcpPort/);
    assert.match(manage, /helperReachable/);
    assert.match(launcher, /\[switch\]\$NoElevationRequest/);
    assert.match(launcher, /if \(-not \$NoElevationRequest\)/);
    assert.doesNotMatch(launcher, /\[Convert\]::ToHexString/);
    assert.match(launcher, /'\{0:x2\}' -f \$_/);
    assert.match(command, /%~dp0start-elevated-helper\.ps1/);
    assert.match(
      packageJson.scripts["helper:install-autostart"] ?? "",
      /manage-helper-autostart\.ps1 -Action install/,
    );
    assert.match(
      packageJson.scripts["helper:uninstall-autostart"] ?? "",
      /manage-helper-autostart\.ps1 -Action uninstall/,
    );
    assert.match(
      packageJson.scripts["helper:autostart-status"] ?? "",
      /manage-helper-autostart\.ps1 -Action status/,
    );
    assert.doesNotMatch(
      `${manage}\n${launcher}\n${command}`,
      /[A-Za-z]:\\Users\\|\\Desktop\\/i,
    );

    const powershell = await runPowerShell(
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$paths=@($env:ENSP_AUTOSTART_AND_LAUNCHER.Split(';')); " +
          "foreach ($path in $paths) { $tokens=$null; $errors=$null; " +
          "[void][System.Management.Automation.Language.Parser]::ParseFile(" +
          "$path,[ref]$tokens,[ref]$errors); if ($errors.Count -gt 0) { " +
          "$errors | ForEach-Object { $_.Message }; exit 1 } }; " +
          "Write-Output 'AST_OK'",
      ],
      {
        cwd: serviceRoot,
        env: {
          ...process.env,
          ENSP_AUTOSTART_AND_LAUNCHER: `${managePath};${resolve(
            serviceRoot,
            "scripts",
            "start-elevated-helper.ps1",
          )}`,
        },
      },
    );
    assert.match(powershell.stdout, /AST_OK/);
  });

  test("returns deterministic structured autostart status for installed and missing tasks", async () => {
    const managePath = resolve(
      serviceRoot,
      "scripts",
      "manage-helper-autostart.ps1",
    );
    const probePath = resolve(
      serviceRoot,
      "test",
      "fixtures",
      "autostart-status-probe.ps1",
    );
    async function probe(mockState: "installed" | "missing") {
      const result = await runPowerShell(
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          probePath,
          "-ManageScriptPath",
          managePath,
          "-MockState",
          mockState,
        ],
        { cwd: serviceRoot },
      );
      return JSON.parse(result.stdout.trim()) as {
        action: string;
        taskName: string;
        installed: boolean;
        state: string;
        runLevel: string | null;
        userId: string | null;
        lastRunTime: string | null;
        lastTaskResult: number | null;
        helperReachable: boolean;
        pipeExists: boolean;
        helperProtocolVersion: number;
      };
    }

    const installed = await probe("installed");
    assert.equal(installed.action, "autostart_status");
    assert.equal(installed.taskName, "eNSP Local MCP Helper");
    assert.equal(installed.installed, true);
    assert.equal(installed.state, "Ready");
    assert.equal(installed.runLevel, "Highest");
    assert.equal(installed.userId, "TEST\\User");
    assert.match(installed.lastRunTime ?? "", /^2026-01-02T03:04:05/);
    assert.equal(installed.lastTaskResult, 0);
    assert.equal(installed.helperReachable, true);
    assert.equal(installed.pipeExists, true);
    assert.equal(installed.helperProtocolVersion, 1);

    const missing = await probe("missing");
    assert.equal(missing.installed, false);
    assert.equal(missing.state, "not_installed");
    assert.equal(missing.runLevel, null);
    assert.equal(missing.userId, null);
    assert.equal(missing.lastRunTime, null);
    assert.equal(missing.lastTaskResult, null);
    assert.equal(missing.helperReachable, false);
    assert.equal(missing.pipeExists, false);
  });

  test("encodes PowerShell worker JSON as pure ASCII Base64 UTF-8", () => {
    const payload = {
      action: "endpoint_read_logs",
      params: {
        deviceTitle: "FTP服务器",
        endpointRole: "server",
        timeoutMs: 15_000,
      },
    };
    const encoded = encodePowerShellWorkerJson(payload);
    assert.match(encoded, /^[A-Za-z0-9+/]+={0,2}$/);
    assert.equal(
      Buffer.from(encoded, "base64").toString("utf8"),
      JSON.stringify(payload),
    );
  });

  test("keeps Chinese device names and action contracts across real PowerShell worker paths", async () => {
    // The unique Chinese title cannot match any real eNSP window; each worker
    // therefore exits through its structured window_not_found path.
    const unavailableTitle = `阶段26中文端点不存在-${process.pid}-${Date.now()}`;

    const inspect = await runEndpointControlWorker(serviceRoot, {
      action: "endpoint_inspect",
      params: {
        deviceTitle: unavailableTitle,
        endpointKind: "pc",
        timeoutMs: 3_000,
      },
    });
    assert.equal(inspect.status, "window_not_found");
    assert.equal(inspect.action, "inspect");
    assert.equal(inspect.deviceTitle, unavailableTitle);

    const configured = await runEndpointControlWorker(serviceRoot, {
      action: "endpoint_configure_ipv4",
      params: {
        deviceTitle: unavailableTitle,
        endpointKind: "pc",
        mode: "dhcp",
        timeoutMs: 5_000,
      },
    });
    assert.equal(configured.status, "window_not_found");
    assert.equal(configured.action, "configure_ipv4");
    assert.equal(configured.deviceTitle, unavailableTitle);

    const connected = await runEndpointControlWorker(serviceRoot, {
      action: "endpoint_connect_wlan",
      params: {
        deviceTitle: unavailableTitle,
        endpointKind: "sta",
        ssid: "STAGE26-TEST",
        securityMode: "open",
        timeoutMs: 5_000,
      },
    });
    assert.equal(connected.status, "window_not_found");
    assert.equal(connected.action, "connect_wlan");
    assert.equal(connected.deviceTitle, unavailableTitle);
    assert.deepEqual(connected.credentials, { password: "[REDACTED]" });

    const service = await runEndpointServiceWorker(serviceRoot, {
      action: "endpoint_server_service",
      params: {
        deviceTitle: unavailableTitle,
        endpointRole: "server",
        service: "http",
        action: "start",
        timeoutMs: 5_000,
      },
    });
    assert.equal(service.status, "window_not_found");
    assert.equal(service.action, "server_service");
    assert.equal(service.deviceTitle, unavailableTitle);
    assert.equal(service.service, "http");
    assert.equal(service.requestedAction, "start");

    const client = await runEndpointServiceWorker(serviceRoot, {
      action: "endpoint_client_request",
      params: {
        deviceTitle: unavailableTitle,
        endpointRole: "client",
        protocol: "http",
        url: "http://198.18.89.10/index.html",
        timeoutMs: 5_000,
      },
    });
    assert.equal(client.status, "window_not_found");
    assert.equal(client.action, "client_request");
    assert.equal(client.deviceTitle, unavailableTitle);
    assert.equal(client.protocol, "http");
    assert.equal(client.requestAction, "request");

    const ftpSecret = ["stage28", "ftp", "redaction"].join("-");
    const ftp = await runEndpointServiceWorker(serviceRoot, {
      action: "endpoint_client_request",
      params: {
        deviceTitle: unavailableTitle,
        endpointRole: "client",
        protocol: "ftp",
        host: "198.18.89.10",
        port: 2121,
        action: "get",
        username: "stage28-user",
        password: ftpSecret,
        remotePath: "health.txt",
        timeoutMs: 5_000,
      },
    });
    assert.equal(ftp.status, "window_not_found");
    assert.equal(ftp.action, "client_request");
    assert.equal(ftp.deviceTitle, unavailableTitle);
    assert.equal(ftp.protocol, "ftp");
    assert.equal(ftp.requestAction, "get");
    assert.deepEqual(ftp.credentials, { password: "[REDACTED]" });
    assert.equal(JSON.stringify(ftp).includes(ftpSecret), false);

    const logs = await runEndpointServiceWorker(serviceRoot, {
      action: "endpoint_read_logs",
      params: {
        deviceTitle: unavailableTitle,
        endpointRole: "server",
        timeoutMs: 3_000,
      },
    });
    assert.equal(logs.status, "window_not_found");
    assert.equal(logs.action, "read_logs");
    assert.equal(logs.deviceTitle, unavailableTitle);
    assert.equal(logs.collectionSource, "server_log_tab");

    const ping = await runEndpointPingWorker(serviceRoot, {
      deviceTitle: unavailableTitle,
      targetIp: "198.18.89.10",
      count: 4,
      timeoutMs: 3_000,
    });
    assert.equal(ping.status, "window_not_found");
    assert.equal(ping.deviceTitle, unavailableTitle);
    assert.equal(ping.targetIp, "198.18.89.10");

    // No canvas coordinates are supplied, so even an interactive eNSP desktop
    // cannot enter the precision-click fallback during the self-contained test.
    const opened = await runEndpointOpenWindowWorker(serviceRoot, {
      deviceTitle: unavailableTitle,
      canvasPosition: null,
      timeoutMs: 3_000,
    });
    assert.ok(
      opened.status === "coordinate_missing" ||
        opened.status === "window_not_found",
    );
    assert.equal(opened.action, "open_window");
    assert.equal(opened.deviceTitle, unavailableTitle);
    assert.equal(opened.diagnostics.precisionDoubleClickAttempted, false);
    assert.equal(opened.opened, false);
  });

  test("redacts a Client password from every returned worker string", () => {
    const secret = Buffer.from(
      "c3RhZ2UtMjYtcmVkYWN0aW9uLXRlc3Q=",
      "base64",
    ).toString("utf8");
    const redacted = redactEndpointSecretValue(
      {
        message: `login failed for ${secret}`,
        output: [`password=${secret}`, { repeated: `${secret}:${secret}` }],
        credentials: { password: "[REDACTED]" },
      },
      secret,
    );
    assert.equal(JSON.stringify(redacted).includes(secret), false);
    assert.match(JSON.stringify(redacted), /\[REDACTED\]/);
  });

  test("validates structured Server service, Client request, and log worker results", () => {
    const window = {
      found: true,
      processId: 101,
      processName: "eNSP_PCServer",
      title: "Server1",
      handle: "100",
      visibleBefore: true,
      minimizedBefore: false,
      restored: false,
      visibleAfterRestore: true,
    };
    const service = {
      status: "ok",
      action: "server_service",
      deviceTitle: "Server1",
      endpointRole: "server",
      message: "",
      elapsedMs: 20,
      window,
      controls: {
        httpTab: true,
        ftpTab: true,
        startButton: true,
        stopButton: false,
        statusRegion: true,
      },
      service: "http",
      requestedAction: "start",
      tabSelected: true,
      beforeState: "stopped",
      afterState: "running",
      invoked: true,
      changed: true,
    };
    assert.deepEqual(
      endpointServerServiceWorkerResultSchema.parse(service),
      service,
    );
    const client = {
      status: "ok",
      action: "client_request",
      deviceTitle: "Client1",
      endpointRole: "client",
      message: "",
      elapsedMs: 30,
      window,
      controls: {
        httpTab: true,
        ftpTab: true,
        hostInput: true,
        portInput: true,
        pathInput: false,
        usernameInput: true,
        passwordInput: true,
        remotePathInput: true,
        loginButton: true,
        listButton: true,
        getButton: true,
        requestButton: false,
        outputArea: true,
      },
      protocol: "ftp",
      requestAction: "get",
      tabSelected: true,
      loginInvoked: true,
      actionInvoked: true,
      output: "226 Transfer complete",
      outputLineCount: 1,
      changed: true,
      credentials: { password: "[REDACTED]" },
    };
    assert.deepEqual(
      endpointClientRequestWorkerResultSchema.parse(client),
      client,
    );
    const ftpSecret = ["stage28", "ftp", "redaction"].join("-");
    const clientRequest = {
      action: "endpoint_client_request" as const,
      params: {
        deviceTitle: "Client1",
        endpointRole: "client" as const,
        protocol: "ftp" as const,
        host: "198.18.89.10",
        port: 21,
        action: "get" as const,
        username: "stage28-user",
        password: ftpSecret,
        remotePath: "health.txt",
        timeoutMs: 5_000,
      },
    };
    const sanitizedClient = parseEndpointServiceWorkerResult(
      clientRequest,
      {
        ...client,
        message: `login failed for ${ftpSecret}`,
        output: `226 Transfer complete; password=${ftpSecret}`,
        credentials: { password: "[REDACTED]" },
      },
      ftpSecret,
    );
    assert.ok(sanitizedClient.action === "client_request");
    assert.equal(sanitizedClient.protocol, "ftp");
    assert.equal(sanitizedClient.requestAction, "get");
    assert.match(sanitizedClient.message, /\[REDACTED\]/);
    assert.equal(JSON.stringify(sanitizedClient).includes(ftpSecret), false);
    assert.throws(
      () =>
        parseEndpointServiceWorkerResult(
          clientRequest,
          {
            ...client,
            protocol: "http",
            requestAction: "request",
          },
          ftpSecret,
        ),
      (error: unknown) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.code, "ENDPOINT_REQUEST_FAILED");
        assert.equal(error.details.requestedProtocol, "ftp");
        assert.equal(error.details.returnedProtocol, "http");
        assert.equal(error.details.requestedRequestAction, "get");
        assert.equal(error.details.returnedRequestAction, "request");
        return true;
      },
    );
    assert.equal(
      endpointClientRequestWorkerResultSchema.safeParse({
        ...client,
        credentials: { password: "not-redacted" },
      }).success,
      false,
    );
    const logs = {
      status: "ok",
      action: "read_logs",
      deviceTitle: "Server1",
      endpointRole: "server",
      message: "",
      elapsedMs: 10,
      window,
      controls: { logTab: true, outputArea: true },
      collectionSource: "server_log_tab",
      tabSelected: true,
      lines: ["HTTP service started", "Authorization: Bearer [REDACTED]"],
      lineCount: 2,
      truncated: false,
      redactionApplied: true,
    };
    assert.deepEqual(endpointLogsWorkerResultSchema.parse(logs), logs);
  });

  test("validates structured endpoint control worker results and redaction", () => {
    const result = {
      status: "ok",
      action: "connect_wlan",
      deviceTitle: "STA1",
      endpointKind: "sta",
      message: "",
      elapsedMs: 25,
      window: {
        found: true,
        processId: 101,
        processName: "eNSP_Client",
        title: "STA1",
        handle: "100",
        visibleBefore: true,
        minimizedBefore: false,
        restored: false,
        visibleAfterRestore: true,
      },
      controls: {
        ipv4Settings: true,
        dhcpMode: true,
        staticMode: true,
        applyButton: true,
        commandLine: true,
        ssidList: true,
        connectButton: true,
        passwordInput: true,
      },
      ipv4: null,
      before: null,
      after: null,
      wlan: {
        supported: true,
        connected: true,
        ssid: "CAMPUS-WLAN",
        ssidListCount: 1,
        signalPercent: 80,
        dhcpEnabled: true,
        status: "connected",
        reason: null,
      },
      applyClicked: true,
      changed: true,
      rollback: null,
      credentials: { password: "[REDACTED]" },
    };
    assert.deepEqual(endpointControlWorkerResultSchema.parse(result), result);
    assert.equal(
      endpointControlWorkerResultSchema.safeParse({
        ...result,
        credentials: { password: "plaintext" },
      }).success,
      false,
    );
  });

  test("parses a successful four-packet PC ping", () => {
    const output = [
      "Ping 10.1.2.2: 32 data bytes",
      "Reply from 10.1.2.2: bytes=32 time=15ms TTL=127",
      "Reply from 10.1.2.2: bytes=32 time=16ms TTL=127",
      "Reply from 10.1.2.2: bytes=32 time=16ms TTL=127",
      "Reply from 10.1.2.2: bytes=32 time=16ms TTL=127",
      "",
      "Ping statistics for 10.1.2.2:",
      "    Packets: Sent = 4, Received = 4, Lost = 0 (0% loss),",
      "Approximate round trip times in milli-seconds:",
      "    Minimum = 15ms, Maximum = 16ms, Average = 16ms",
      "",
      "PC1>",
    ].join("\r\n");
    const parsed = parseEndpointPingOutput(output, "10.1.2.2");
    assert.equal(parsed.reachable, true);
    assert.equal(parsed.transmitted, 4);
    assert.equal(parsed.received, 4);
    assert.equal(parsed.lossPercent, 0);
    assert.equal(parsed.minRttMs, 15);
    assert.equal(parsed.avgRttMs, 16);
    assert.equal(parsed.maxRttMs, 16);
    assert.match(parsed.rawExcerpt, /Received = 4/);
  });

  test("parses full packet loss without throwing", () => {
    const output = [
      "Ping 10.1.2.99: 32 data bytes",
      "Request timeout!",
      "Request timeout!",
      "Request timeout!",
      "Request timeout!",
      "",
      "Ping statistics for 10.1.2.99:",
      "    Packets: Sent = 4, Received = 0, Lost = 4 (100% loss),",
      "PC1>",
    ].join("\r\n");
    const parsed = parseEndpointPingOutput(output, "10.1.2.99");
    assert.equal(parsed.reachable, false);
    assert.equal(parsed.transmitted, 4);
    assert.equal(parsed.received, 0);
    assert.equal(parsed.lossPercent, 100);
    assert.equal(parsed.minRttMs, null);
    assert.equal(parsed.avgRttMs, null);
    assert.equal(parsed.maxRttMs, null);
  });

  test("parses the compact eNSP packet statistics and RTT format", () => {
    const output = [
      "Ping 10.1.1.100: 32 data bytes",
      "Reply from 10.1.1.100: bytes=32 time=15ms TTL=127",
      "Reply from 10.1.1.100: bytes=32 time=16ms TTL=127",
      "Reply from 10.1.1.100: bytes=32 time=16ms TTL=127",
      "Reply from 10.1.1.100: bytes=32 time=16ms TTL=127",
      "",
      "4 packet(s) transmitted",
      "4 packet(s) received",
      "0.00% packet loss",
      "round-trip min/avg/max = 15/16/16 ms",
      "PC6>",
    ].join("\r\n");
    const parsed = parseEndpointPingOutput(output, "10.1.1.100");
    assert.equal(parsed.reachable, true);
    assert.equal(parsed.transmitted, 4);
    assert.equal(parsed.received, 4);
    assert.equal(parsed.lossPercent, 0);
    assert.equal(parsed.minRttMs, 15);
    assert.equal(parsed.avgRttMs, 16);
    assert.equal(parsed.maxRttMs, 16);
  });

  test("rejects an unconfigured-IP endpoint response", () => {
    assert.throws(
      () => parseEndpointPingOutput("未配 IP，无法执行 ping", "10.1.2.2"),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "ENDPOINT_PING_FAILED" &&
        error.details.reason === "unconfigured_ip",
    );
  });

  test("rejects an invalid endpoint response", () => {
    assert.throws(
      () => parseEndpointPingOutput("Invalid command.", "10.1.2.2"),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "ENDPOINT_PING_FAILED" &&
        error.details.reason === "invalid_command",
    );
  });

  test("validates helper endpoint worker metadata", () => {
    const value = {
      status: "ok",
      deviceTitle: "PC1",
      targetIp: "10.1.2.2",
      count: 4,
      command: "ping 10.1.2.2",
      output: "4 packet(s) transmitted",
      pingCompleted: true,
      controlId: 1084,
      tabSelected: true,
      elapsedMs: 100,
    };
    assert.deepEqual(endpointPingWorkerResultSchema.parse(value), value);
    assert.equal(
      endpointPingWorkerResultSchema.safeParse({
        ...value,
        elapsedMs: -1,
      }).success,
      false,
    );
  });
});
