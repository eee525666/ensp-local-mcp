import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import { AppError } from "../src/errors.js";
import {
  endpointControlWorkerResultSchema,
  endpointPingWorkerResultSchema,
  parseEndpointPingOutput,
} from "../src/endpoint.js";

const serviceRoot = resolve(process.cwd());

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
  });

  test("does not pass a process-local tab rectangle pointer across processes", async () => {
    const script = await readFile(
      resolve(serviceRoot, "scripts", "endpoint-ping.ps1"),
      "utf8",
    );

    assert.doesNotMatch(script, /TCM_GETITEMRECT|GetTabRect|0x130A|AllocHGlobal/);
    assert.match(script, /GetClientRect/);
    assert.match(script, /GetTabClickPoints/);
    assert.match(script, /AddTabClickPoint\(points, 184, 12\)/);
    assert.match(script, /SendMessage\(tab, 0x0201/);
    assert.match(script, /SendMessage\(tab, 0x0202/);
    assert.match(script, /tabCount=\$tabCount; controls=/);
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
    assert.match(script, /eNSP_PCServer/);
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
    assert.match(script, /GetParent\(\$preferredControl\)/);
    assert.match(script, /controlId = 1084/);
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
    assert.match(script, /Get-Process -Name 'eNSP_Client', 'eNSP_PCServer'/);
    assert.match(script, /Find-ControlById -Id 1004/);
    assert.match(script, /Find-ControlById -Id 1005/);
    assert.match(script, /Find-ControlById -Id 1006/);
    assert.match(script, /Find-ControlById -Id 1007/);
    assert.match(script, /Find-ControlById -Id 1026/);
    assert.match(script, /SelectionItemPattern/);
    assert.match(script, /\[REDACTED\]/);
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
