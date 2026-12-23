import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { z } from "zod";
import { AppError } from "./errors.js";
import {
  endpointClientRequestParamsSchema,
  endpointConfigureIpv4ParamsSchema,
  endpointConnectWlanParamsSchema,
  endpointInspectParamsSchema,
  endpointPingParamsSchema,
  endpointReadLogsParamsSchema,
  endpointServerServiceParamsSchema,
  type EndpointClientRequestParams,
  type EndpointConfigureIpv4Params,
  type EndpointConnectWlanParams,
  type EndpointInspectParams,
  type EndpointPingParams,
  type EndpointReadLogsParams,
  type EndpointServerServiceParams,
} from "./helper-protocol.js";

const MAX_WORKER_STDOUT_BYTES = 2 * 1024 * 1024;
const MAX_WORKER_STDERR_BYTES = 64 * 1024;

export function encodePowerShellWorkerJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64");
}

export const endpointPingWorkerResultSchema = z
  .object({
    status: z.enum([
      "ok",
      "window_not_found",
      "console_unsupported",
      "timeout",
      "error",
    ]),
    deviceTitle: z.string(),
    targetIp: z.string(),
    count: z.number().int(),
    command: z.string(),
    output: z.string(),
    pingCompleted: z.boolean(),
    controlId: z.number().int().nullable(),
    tabSelected: z.boolean(),
    elapsedMs: z.number().int().nonnegative(),
    message: z.string().optional(),
  })
  .strict();

export type EndpointPingWorkerResult = z.infer<
  typeof endpointPingWorkerResultSchema
>;

const endpointWindowEvidenceSchema = z
  .object({
    found: z.boolean(),
    processId: z.number().int().positive().nullable(),
    processName: z.string().nullable(),
    title: z.string().nullable(),
    handle: z.string().nullable(),
    visibleBefore: z.boolean(),
    minimizedBefore: z.boolean(),
    restored: z.boolean(),
    visibleAfterRestore: z.boolean(),
  })
  .strict();

export const endpointIpv4SnapshotSchema = z
  .object({
    mode: z.enum(["dhcp", "static", "unknown"]),
    modeSource: z.enum(["button_style", "unverified"]),
    ipAddress: z.string().nullable(),
    subnetMask: z.string().nullable(),
    gateway: z.string().nullable(),
    macAddress: z.string().nullable(),
    dns1: z.string().nullable(),
    dns2: z.string().nullable(),
  })
  .strict();

const endpointWlanEvidenceSchema = z
  .object({
    supported: z.boolean(),
    connected: z.boolean().nullable(),
    ssid: z.string().nullable(),
    ssidListCount: z.number().int().nonnegative().nullable(),
    signalPercent: z.number().int().min(0).max(100).nullable(),
    dhcpEnabled: z.boolean().nullable(),
    status: z.enum(["connected", "disconnected", "connecting", "unknown"]),
    reason: z.string().nullable(),
  })
  .strict();

const endpointControlsSchema = z
  .object({
    ipv4Settings: z.boolean(),
    dhcpMode: z.boolean(),
    staticMode: z.boolean(),
    applyButton: z.boolean(),
    commandLine: z.boolean(),
    ssidList: z.boolean(),
    connectButton: z.boolean(),
    passwordInput: z.boolean(),
  })
  .strict();

const endpointRollbackSchema = z
  .object({
    attempted: z.boolean(),
    status: z.enum(["verified", "not_needed", "not_possible", "failed"]),
    before: endpointIpv4SnapshotSchema.nullable(),
    after: endpointIpv4SnapshotSchema.nullable(),
  })
  .strict();

export const endpointControlWorkerResultSchema = z
  .object({
    status: z.enum([
      "ok",
      "window_not_found",
      "gui_unsupported",
      "verification_failed",
      "rollback_failed",
      "error",
      "timeout",
    ]),
    action: z.enum(["inspect", "configure_ipv4", "connect_wlan"]),
    deviceTitle: z.string(),
    endpointKind: z.enum(["pc", "sta"]),
    message: z.string(),
    elapsedMs: z.number().int().nonnegative(),
    window: endpointWindowEvidenceSchema,
    controls: endpointControlsSchema,
    ipv4: endpointIpv4SnapshotSchema.nullable(),
    before: endpointIpv4SnapshotSchema.nullable(),
    after: endpointIpv4SnapshotSchema.nullable(),
    wlan: endpointWlanEvidenceSchema.nullable(),
    applyClicked: z.boolean(),
    changed: z.boolean(),
    rollback: endpointRollbackSchema.nullable(),
    credentials: z
      .object({
        password: z.literal("[REDACTED]"),
      })
      .strict()
      .nullable(),
  })
  .strict();

export type EndpointControlWorkerResult = z.infer<
  typeof endpointControlWorkerResultSchema
>;

const endpointServiceWorkerStatusSchema = z.enum([
  "ok",
  "window_not_found",
  "gui_unsupported",
  "verification_failed",
  "error",
]);

const endpointServiceStateSchema = z.enum(["running", "stopped", "unknown"]);

const endpointServerServiceControlsSchema = z
  .object({
    httpTab: z.boolean(),
    ftpTab: z.boolean(),
    startButton: z.boolean(),
    stopButton: z.boolean(),
    statusRegion: z.boolean(),
  })
  .strict();

export const endpointServerServiceWorkerResultSchema = z
  .object({
    status: endpointServiceWorkerStatusSchema,
    action: z.literal("server_service"),
    deviceTitle: z.string(),
    endpointRole: z.literal("server"),
    message: z.string(),
    elapsedMs: z.number().int().nonnegative(),
    window: endpointWindowEvidenceSchema,
    controls: endpointServerServiceControlsSchema,
    service: z.enum(["http", "ftp"]),
    requestedAction: z.enum(["start", "stop"]),
    tabSelected: z.boolean(),
    beforeState: endpointServiceStateSchema,
    afterState: endpointServiceStateSchema,
    invoked: z.boolean(),
    changed: z.boolean(),
  })
  .strict();

const endpointClientRequestControlsSchema = z
  .object({
    httpTab: z.boolean(),
    ftpTab: z.boolean(),
    hostInput: z.boolean(),
    portInput: z.boolean(),
    pathInput: z.boolean(),
    usernameInput: z.boolean(),
    passwordInput: z.boolean(),
    remotePathInput: z.boolean(),
    loginButton: z.boolean(),
    listButton: z.boolean(),
    getButton: z.boolean(),
    requestButton: z.boolean(),
    outputArea: z.boolean(),
  })
  .strict();

export const endpointClientRequestWorkerResultSchema = z
  .object({
    status: endpointServiceWorkerStatusSchema,
    action: z.literal("client_request"),
    deviceTitle: z.string(),
    endpointRole: z.literal("client"),
    message: z.string(),
    elapsedMs: z.number().int().nonnegative(),
    window: endpointWindowEvidenceSchema,
    controls: endpointClientRequestControlsSchema,
    protocol: z.enum(["http", "ftp"]),
    requestAction: z.enum(["request", "login", "list", "get"]),
    tabSelected: z.boolean(),
    loginInvoked: z.boolean(),
    actionInvoked: z.boolean(),
    output: z.string().max(16_000),
    outputLineCount: z.number().int().nonnegative(),
    changed: z.boolean(),
    credentials: z
      .object({
        password: z.literal("[REDACTED]"),
      })
      .strict()
      .nullable(),
  })
  .strict();

const endpointLogsControlsSchema = z
  .object({
    logTab: z.boolean(),
    outputArea: z.boolean(),
  })
  .strict();

export const endpointLogsWorkerResultSchema = z
  .object({
    status: endpointServiceWorkerStatusSchema,
    action: z.literal("read_logs"),
    deviceTitle: z.string(),
    endpointRole: z.enum(["server", "client"]),
    message: z.string(),
    elapsedMs: z.number().int().nonnegative(),
    window: endpointWindowEvidenceSchema,
    controls: endpointLogsControlsSchema,
    collectionSource: z.enum(["server_log_tab", "client_output"]),
    tabSelected: z.boolean(),
    lines: z.array(z.string().max(4_000)).max(200),
    lineCount: z.number().int().nonnegative(),
    truncated: z.boolean(),
    redactionApplied: z.boolean(),
  })
  .strict();

export type EndpointServerServiceWorkerResult = z.infer<
  typeof endpointServerServiceWorkerResultSchema
>;
export type EndpointClientRequestWorkerResult = z.infer<
  typeof endpointClientRequestWorkerResultSchema
>;
export type EndpointLogsWorkerResult = z.infer<
  typeof endpointLogsWorkerResultSchema
>;
export type EndpointServiceWorkerResult =
  | EndpointServerServiceWorkerResult
  | EndpointClientRequestWorkerResult
  | EndpointLogsWorkerResult;

export type EndpointControlWorkerRequest =
  | {
      action: "endpoint_inspect";
      params: EndpointInspectParams;
    }
  | {
      action: "endpoint_configure_ipv4";
      params: EndpointConfigureIpv4Params;
    }
  | {
      action: "endpoint_connect_wlan";
      params: EndpointConnectWlanParams;
    };

export type EndpointServiceWorkerRequest =
  | {
      action: "endpoint_server_service";
      params: EndpointServerServiceParams;
    }
  | {
      action: "endpoint_client_request";
      params: EndpointClientRequestParams;
    }
  | {
      action: "endpoint_read_logs";
      params: EndpointReadLogsParams;
    };

export interface EndpointPingObservation {
  reachable: boolean;
  transmitted: number;
  received: number;
  lossPercent: number;
  minRttMs: number | null;
  avgRttMs: number | null;
  maxRttMs: number | null;
  rawExcerpt: string;
}

function rawExcerpt(output: string): string {
  const normalized = output.replace(/\r\n?/g, "\n").trim();
  return normalized.slice(0, 4_000);
}

function pingFailure(
  targetIp: string,
  output: string,
  reason: string,
): AppError {
  return new AppError(
    "ENDPOINT_PING_FAILED",
    "Could not parse the eNSP endpoint ping result.",
    {
      targetIp,
      reason,
      rawExcerpt: rawExcerpt(output),
    },
  );
}

export function parseEndpointPingOutput(
  output: string,
  targetIp: string,
): EndpointPingObservation {
  const normalized = output.replace(/\r\n?/g, "\n").trim();
  if (
    /(?:IP address is not configured|IP address not configured|No IP address|未配(?:置)?\s*IP|请先配置\s*IP)/i.test(
      normalized,
    )
  ) {
    throw pingFailure(targetIp, normalized, "unconfigured_ip");
  }
  if (
    /(?:Invalid|Bad IP address|Unrecognized command|无法识别|错误)/i.test(
      normalized,
    )
  ) {
    throw pingFailure(targetIp, normalized, "invalid_command");
  }

  let transmitted: number | null = null;
  let received: number | null = null;
  let lossPercent: number | null = null;

  const englishPackets =
    /(\d+)\s+packet\(s\)\s+transmitted[\s\S]*?(\d+)\s+packet\(s\)\s+received[\s\S]*?([\d.]+)%\s+packet\s+loss/i.exec(
      normalized,
    );
  if (englishPackets) {
    transmitted = Number(englishPackets[1]);
    received = Number(englishPackets[2]);
    lossPercent = Number(englishPackets[3]);
  }
  if (transmitted === null) {
    const englishSent =
      /Sent\s*=\s*(\d+),\s*Received\s*=\s*(\d+),\s*Lost\s*=\s*\d+\s*\(([\d.]+)%\s*loss\)/i.exec(
        normalized,
      );
    if (englishSent) {
      transmitted = Number(englishSent[1]);
      received = Number(englishSent[2]);
      lossPercent = Number(englishSent[3]);
    }
  }
  if (transmitted === null) {
    const chineseStats =
      /发送\s*=\s*(\d+)[\s\S]*?接收\s*=\s*(\d+)[\s\S]*?丢失\s*=\s*\d+\s*\(([\d.]+)%/.exec(
        normalized,
      );
    if (chineseStats) {
      transmitted = Number(chineseStats[1]);
      received = Number(chineseStats[2]);
      lossPercent = Number(chineseStats[3]);
    }
  }
  if (transmitted === null || received === null || lossPercent === null) {
    throw pingFailure(targetIp, normalized, "statistics_not_found");
  }

  let minRttMs: number | null = null;
  let avgRttMs: number | null = null;
  let maxRttMs: number | null = null;
  const compactRtt =
    /round-trip\s+min\/avg\/max\s*=\s*([\d.]+)(?:ms)?\/([\d.]+)(?:ms)?\/([\d.]+)(?:ms)?/i.exec(
      normalized,
    );
  if (compactRtt) {
    minRttMs = Number(compactRtt[1]);
    avgRttMs = Number(compactRtt[2]);
    maxRttMs = Number(compactRtt[3]);
  } else {
    const englishRtt =
      /Minimum\s*=\s*([\d.]+)ms,\s*Maximum\s*=\s*([\d.]+)ms,\s*Average\s*=\s*([\d.]+)ms/i.exec(
        normalized,
      );
    if (englishRtt) {
      minRttMs = Number(englishRtt[1]);
      maxRttMs = Number(englishRtt[2]);
      avgRttMs = Number(englishRtt[3]);
    } else {
      const chineseRtt =
        /最短\s*=\s*([\d.]+)ms[，,]\s*最长\s*=\s*([\d.]+)ms[，,]\s*平均\s*=\s*([\d.]+)ms/i.exec(
          normalized,
        );
      if (chineseRtt) {
        minRttMs = Number(chineseRtt[1]);
        maxRttMs = Number(chineseRtt[2]);
        avgRttMs = Number(chineseRtt[3]);
      }
    }
  }

  return {
    reachable: received > 0 && lossPercent < 100,
    transmitted,
    received,
    lossPercent,
    minRttMs,
    avgRttMs,
    maxRttMs,
    rawExcerpt: rawExcerpt(normalized),
  };
}

export function redactEndpointSecretText(
  text: string,
  secret: string | undefined,
): string {
  if (!secret) {
    return text;
  }
  return text.split(secret).join("[REDACTED]");
}

export function redactEndpointSecretValue(
  value: unknown,
  secret: string | undefined,
): unknown {
  if (!secret) {
    return value;
  }
  if (typeof value === "string") {
    return redactEndpointSecretText(value, secret);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => redactEndpointSecretValue(entry, secret));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        redactEndpointSecretValue(entry, secret),
      ]),
    );
  }
  return value;
}

function endpointControlFailureCode(
  action: EndpointControlWorkerRequest["action"],
): "ENDPOINT_INSPECT_FAILED" | "ENDPOINT_IPV4_FAILED" | "ENDPOINT_WLAN_FAILED" {
  if (action === "endpoint_inspect") {
    return "ENDPOINT_INSPECT_FAILED";
  }
  if (action === "endpoint_configure_ipv4") {
    return "ENDPOINT_IPV4_FAILED";
  }
  return "ENDPOINT_WLAN_FAILED";
}

function parseEndpointControlWorkerRequest(
  request: EndpointControlWorkerRequest,
): EndpointControlWorkerRequest {
  if (request.action === "endpoint_inspect") {
    return {
      action: request.action,
      params: endpointInspectParamsSchema.parse(request.params),
    };
  }
  if (request.action === "endpoint_configure_ipv4") {
    return {
      action: request.action,
      params: endpointConfigureIpv4ParamsSchema.parse(request.params),
    };
  }
  return {
    action: request.action,
    params: endpointConnectWlanParamsSchema.parse(request.params),
  };
}

export async function runEndpointControlWorker(
  serviceRoot: string,
  rawRequest: EndpointControlWorkerRequest,
): Promise<EndpointControlWorkerResult> {
  const request = parseEndpointControlWorkerRequest(rawRequest);
  const secret =
    request.action === "endpoint_connect_wlan"
      ? request.params.password
      : undefined;
  const scriptPath = resolve(serviceRoot, "scripts", "endpoint-control.ps1");
  return new Promise<EndpointControlWorkerResult>((resolvePromise, reject) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;
    const finish = (
      error?: Error,
      value?: EndpointControlWorkerResult,
    ): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(killTimer);
      if (error) {
        reject(error);
      } else if (value !== undefined) {
        resolvePromise(value);
      }
    };
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        "-Action",
        request.action,
      ],
      {
        cwd: serviceRoot,
        windowsHide: true,
      },
    );
    killTimer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, request.params.timeoutMs + 20_000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      if (Buffer.byteLength(stdout, "utf8") > MAX_WORKER_STDOUT_BYTES) {
        child.kill();
        finish(
          new AppError(
            endpointControlFailureCode(request.action),
            "The endpoint GUI worker exceeded the output limit.",
          ),
        );
      }
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      if (Buffer.byteLength(stderr, "utf8") > MAX_WORKER_STDERR_BYTES) {
        stderr = stderr.slice(0, MAX_WORKER_STDERR_BYTES);
      }
    });
    child.once("error", (error) => {
      finish(
        new AppError(
          endpointControlFailureCode(request.action),
          "Could not start the elevated endpoint GUI worker.",
          { reason: "spawn_failed" },
          { cause: error },
        ),
      );
    });
    child.once("close", (code) => {
      if (timedOut) {
        finish(
          new AppError(
            endpointControlFailureCode(request.action),
            "The endpoint GUI worker did not finish within its deadline.",
            {
              deviceTitle: request.params.deviceTitle,
              outputExcerpt: redactEndpointSecretText(stdout, secret).slice(0, 4_000),
            },
          ),
        );
        return;
      }
      if (code !== 0) {
        finish(
          new AppError(
            endpointControlFailureCode(request.action),
            "The endpoint GUI worker failed.",
            {
              exitCode: code,
              stderrExcerpt: redactEndpointSecretText(stderr, secret).slice(0, 4_000),
            },
          ),
        );
        return;
      }
      const line = stdout
        .trim()
        .split(/\r?\n/)
        .filter((entry) => entry.trim() !== "")
        .at(-1);
      if (line === undefined) {
        finish(
          new AppError(
            endpointControlFailureCode(request.action),
            "The endpoint GUI worker returned no result.",
            {
              stderrExcerpt: redactEndpointSecretText(stderr, secret).slice(0, 4_000),
            },
          ),
        );
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(line) as unknown;
      } catch (error) {
        finish(
          new AppError(
            endpointControlFailureCode(request.action),
            "The endpoint GUI worker returned invalid JSON.",
            {
              stdoutExcerpt: redactEndpointSecretText(line, secret).slice(0, 4_000),
            },
            { cause: error },
          ),
        );
        return;
      }
      const result = endpointControlWorkerResultSchema.safeParse(parsed);
      if (!result.success) {
        finish(
          new AppError(
            endpointControlFailureCode(request.action),
            "The endpoint GUI worker returned an invalid result.",
            {
              issues: result.error.issues.map((issue) => ({
                path: issue.path.join("."),
                message: issue.message,
              })),
            },
          ),
        );
        return;
      }
      finish(undefined, result.data);
    });
    child.stdin.end(`${encodePowerShellWorkerJson(request)}\n`);
  });
}

export async function runEndpointPingWorker(
  serviceRoot: string,
  rawParams: EndpointPingParams,
): Promise<EndpointPingWorkerResult> {
  const params = endpointPingParamsSchema.parse(rawParams);
  const scriptPath = resolve(serviceRoot, "scripts", "endpoint-ping.ps1");
  return new Promise<EndpointPingWorkerResult>((resolvePromise, reject) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;
    const finish = (error?: Error, value?: EndpointPingWorkerResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(killTimer);
      if (error) {
        reject(error);
      } else if (value !== undefined) {
        resolvePromise(value);
      }
    };
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        "-Action",
        "endpoint_ping",
      ],
      {
        cwd: serviceRoot,
        windowsHide: true,
        env: {
          ...process.env,
          ENSP_ENDPOINT_TITLE: params.deviceTitle,
          ENSP_ENDPOINT_TARGET_IP: params.targetIp,
          ENSP_ENDPOINT_COUNT: String(params.count),
          ENSP_ENDPOINT_TIMEOUT_MS: String(params.timeoutMs),
        },
      },
    );
    killTimer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, params.timeoutMs + 15_000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      if (Buffer.byteLength(stdout, "utf8") > MAX_WORKER_STDOUT_BYTES) {
        child.kill();
        finish(
          new AppError(
            "ENDPOINT_PING_FAILED",
            "The endpoint ping worker exceeded the output limit.",
          ),
        );
      }
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      if (Buffer.byteLength(stderr, "utf8") > MAX_WORKER_STDERR_BYTES) {
        stderr = stderr.slice(0, MAX_WORKER_STDERR_BYTES);
      }
    });
    child.stdin.end();
    child.once("error", (error) => {
      finish(
        new AppError(
          "ENDPOINT_PING_FAILED",
          "Could not start the elevated endpoint ping worker.",
          { reason: "spawn_failed" },
          { cause: error },
        ),
      );
    });
    child.once("close", (code) => {
      if (timedOut) {
        finish(
          new AppError(
            "ENDPOINT_PING_TIMEOUT",
            "The endpoint ping worker did not finish within its deadline.",
            {
              deviceTitle: params.deviceTitle,
              targetIp: params.targetIp,
              outputExcerpt: stdout.slice(0, 4_000),
            },
          ),
        );
        return;
      }
      if (code !== 0) {
        finish(
          new AppError(
            "ENDPOINT_PING_FAILED",
            "The endpoint ping worker failed.",
            {
              exitCode: code,
              stderrExcerpt: stderr.slice(0, 4_000),
            },
          ),
        );
        return;
      }
      const line = stdout
        .trim()
        .split(/\r?\n/)
        .filter((entry) => entry.trim() !== "")
        .at(-1);
      if (line === undefined) {
        finish(
          new AppError(
            "ENDPOINT_PING_FAILED",
            "The endpoint ping worker returned no result.",
            { stderrExcerpt: stderr.slice(0, 4_000) },
          ),
        );
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(line) as unknown;
      } catch (error) {
        finish(
          new AppError(
            "ENDPOINT_PING_FAILED",
            "The endpoint ping worker returned invalid JSON.",
            { stdoutExcerpt: line.slice(0, 4_000) },
            { cause: error },
          ),
        );
        return;
      }
      const result = endpointPingWorkerResultSchema.safeParse(parsed);
      if (!result.success) {
        finish(
          new AppError(
            "ENDPOINT_PING_FAILED",
            "The endpoint ping worker returned an invalid result.",
            {
              issues: result.error.issues.map((issue) => ({
                path: issue.path.join("."),
                message: issue.message,
              })),
            },
          ),
        );
        return;
      }
      finish(undefined, result.data);
    });
  });
}

function parseEndpointServiceWorkerRequest(
  request: EndpointServiceWorkerRequest,
): EndpointServiceWorkerRequest {
  switch (request.action) {
    case "endpoint_server_service":
      return {
        action: request.action,
        params: endpointServerServiceParamsSchema.parse(request.params),
      };
    case "endpoint_client_request":
      return {
        action: request.action,
        params: endpointClientRequestParamsSchema.parse(request.params),
      };
    case "endpoint_read_logs":
      return {
        action: request.action,
        params: endpointReadLogsParamsSchema.parse(request.params),
      };
  }
}

function endpointServiceFailureCode(
  action: EndpointServiceWorkerRequest["action"],
):
  | "ENDPOINT_SERVICE_FAILED"
  | "ENDPOINT_REQUEST_FAILED"
  | "ENDPOINT_LOG_FAILED" {
  if (action === "endpoint_server_service") {
    return "ENDPOINT_SERVICE_FAILED";
  }
  if (action === "endpoint_client_request") {
    return "ENDPOINT_REQUEST_FAILED";
  }
  return "ENDPOINT_LOG_FAILED";
}

export function parseEndpointServiceWorkerResult(
  request: EndpointServiceWorkerRequest,
  rawResult: unknown,
  secret: string | undefined,
): EndpointServiceWorkerResult {
  const sanitized = redactEndpointSecretValue(rawResult, secret);
  const parsed =
    request.action === "endpoint_server_service"
      ? endpointServerServiceWorkerResultSchema.safeParse(sanitized)
      : request.action === "endpoint_client_request"
        ? endpointClientRequestWorkerResultSchema.safeParse(sanitized)
        : endpointLogsWorkerResultSchema.safeParse(sanitized);
  if (!parsed.success) {
    throw new AppError(
      endpointServiceFailureCode(request.action),
      "The endpoint service worker returned an invalid result.",
      {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    );
  }
  const result = parsed.data;
  if (request.action === "endpoint_client_request") {
    if (result.action !== "client_request") {
      throw new AppError(
        "ENDPOINT_REQUEST_FAILED",
        "The endpoint service worker returned a mismatched action.",
      );
    }
    const expectedRequestAction =
      request.params.protocol === "http" ? "request" : request.params.action;
    if (
      expectedRequestAction === undefined ||
      result.protocol !== request.params.protocol ||
      result.requestAction !== expectedRequestAction
    ) {
      throw new AppError(
        "ENDPOINT_REQUEST_FAILED",
        "The endpoint service worker returned a mismatched Client protocol or request action.",
        {
          requestedProtocol: request.params.protocol,
          returnedProtocol: result.protocol,
          requestedRequestAction: expectedRequestAction ?? null,
          returnedRequestAction: result.requestAction,
        },
      );
    }
  }
  return result;
}

export async function runEndpointServiceWorker(
  serviceRoot: string,
  rawRequest: EndpointServiceWorkerRequest,
): Promise<EndpointServiceWorkerResult> {
  const request = parseEndpointServiceWorkerRequest(rawRequest);
  const secret =
    request.action === "endpoint_client_request"
      ? request.params.password
      : undefined;
  const scriptPath = resolve(serviceRoot, "scripts", "endpoint-services.ps1");
  return new Promise<EndpointServiceWorkerResult>((resolvePromise, reject) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;
    const failureCode = endpointServiceFailureCode(request.action);
    const finish = (
      error?: Error,
      value?: EndpointServiceWorkerResult,
    ): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(killTimer);
      if (error) {
        reject(error);
      } else if (value !== undefined) {
        resolvePromise(value);
      }
    };
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        "-Action",
        request.action,
      ],
      {
        cwd: serviceRoot,
        windowsHide: true,
      },
    );
    killTimer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, request.params.timeoutMs + 20_000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      if (Buffer.byteLength(stdout, "utf8") > MAX_WORKER_STDOUT_BYTES) {
        child.kill();
        finish(
          new AppError(
            failureCode,
            "The endpoint service worker exceeded the output limit.",
          ),
        );
      }
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      if (Buffer.byteLength(stderr, "utf8") > MAX_WORKER_STDERR_BYTES) {
        stderr = stderr.slice(0, MAX_WORKER_STDERR_BYTES);
      }
    });
    child.once("error", (error) => {
      finish(
        new AppError(
          failureCode,
          "Could not start the elevated endpoint service worker.",
          { reason: "spawn_failed" },
          { cause: error },
        ),
      );
    });
    child.once("close", (code) => {
      if (timedOut) {
        finish(
          new AppError(
            failureCode,
            "The endpoint service worker did not finish within its deadline.",
            {
              deviceTitle: request.params.deviceTitle,
              outputExcerpt: redactEndpointSecretText(stdout, secret).slice(0, 4_000),
            },
          ),
        );
        return;
      }
      if (code !== 0) {
        finish(
          new AppError(
            failureCode,
            "The endpoint service worker failed.",
            {
              exitCode: code,
              stderrExcerpt: redactEndpointSecretText(stderr, secret).slice(0, 4_000),
            },
          ),
        );
        return;
      }
      const line = stdout
        .trim()
        .split(/\r?\n/)
        .filter((entry) => entry.trim() !== "")
        .at(-1);
      if (line === undefined) {
        finish(
          new AppError(
            failureCode,
            "The endpoint service worker returned no result.",
            {
              stderrExcerpt: redactEndpointSecretText(stderr, secret).slice(0, 4_000),
            },
          ),
        );
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(line) as unknown;
      } catch (error) {
        finish(
          new AppError(
            failureCode,
            "The endpoint service worker returned invalid JSON.",
            {
              stdoutExcerpt: redactEndpointSecretText(line, secret).slice(0, 4_000),
            },
            { cause: error },
          ),
        );
        return;
      }
      try {
        finish(
          undefined,
          parseEndpointServiceWorkerResult(request, parsed, secret),
        );
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
    child.stdin.end(`${encodePowerShellWorkerJson(request)}\n`);
  });
}
