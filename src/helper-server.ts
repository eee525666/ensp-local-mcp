import { timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { defaultConfigPath, loadConfig } from "./config.js";
import { AppError, asAppError } from "./errors.js";
import {
  endpointConfigureIpv4ParamsSchema,
  endpointConnectWlanParamsSchema,
  endpointInspectParamsSchema,
  endpointPingParamsSchema,
  helperPipePath,
  helperRequestSchema,
  helperVersion,
  type HelperRequest,
  type HelperResponse,
} from "./helper-protocol.js";
import {
  runEndpointControlWorker,
  runEndpointPingWorker,
} from "./endpoint.js";
import { LifecycleManager } from "./lifecycle.js";
import { createLogger } from "./logger.js";
import { WindowsRuntimeObserver } from "./runtime.js";

const serviceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MAX_REQUEST_BYTES = 64 * 1024;
const LAB_PARAMS = z.object({ labId: z.string().min(1) }).strict();
const OPERATION_PARAMS = z.object({ operationId: z.string().uuid() }).strict();

function parseConfigArgument(): string {
  const index = process.argv.indexOf("--config");
  if (index >= 0 && process.argv[index + 1]) {
    return resolve(process.argv[index + 1] as string);
  }
  return defaultConfigPath(serviceRoot);
}

function tokensMatch(actual: string, expected: string): boolean {
  const actualBytes = Buffer.from(actual, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return (
    actualBytes.length === expectedBytes.length &&
    timingSafeEqual(actualBytes, expectedBytes)
  );
}

function sendResponse(socket: Socket, response: HelperResponse): void {
  socket.end(`${JSON.stringify(response)}\n`);
}

async function main(): Promise<void> {
  if (process.platform !== "win32") {
    throw new AppError("HELPER_UNAVAILABLE", "The eNSP helper requires Windows.");
  }

  const configPath = parseConfigArgument();
  const loaded = await loadConfig(configPath);
  const tokenPath = resolve(serviceRoot, loaded.config.helper.tokenPath);
  const expectedToken = (await readFile(tokenPath, "utf8")).trim();
  if (expectedToken.length < 32) {
    throw new AppError("HELPER_UNAUTHORIZED", "The helper token file is invalid.");
  }
  const logger = createLogger(serviceRoot, loaded.config.logging.directory);
  const runtimeObserver = new WindowsRuntimeObserver(
    resolve(serviceRoot, "scripts", "runtime-snapshot.ps1"),
  );
  const lifecycle = new LifecycleManager(
    loaded.config,
    serviceRoot,
    runtimeObserver,
    dirname(configPath),
  );

  async function healthSnapshot(): Promise<Record<string, unknown>> {
    const snapshot = await runtimeObserver.observe();
    return {
      helper: "ensp-local-mcp",
      version: helperVersion,
      protocolVersion: helperVersion,
      pid: process.pid,
      integrityLevel: snapshot.observerIntegrityLevel,
      interactiveDesktopConfirmed: snapshot.explorerSessionIds.includes(
        snapshot.observerSessionId,
      ),
      observerSessionId: snapshot.observerSessionId,
      explorerSessionIds: snapshot.explorerSessionIds,
      listening: {
        namedPipe: pipeServer.listening,
        tcpLoopback: tcpServer.listening,
      },
      guiBridge: {
        supported: true,
        version: 1,
        perRequestWindowEnumeration: true,
        credentialRedaction: true,
      },
    };
  }

  async function handleRequest(request: HelperRequest): Promise<unknown> {
    switch (request.action) {
      case "ping":
      case "health":
        return healthSnapshot();
      case "runtime_snapshot":
        return runtimeObserver.observe();
      case "get_operation": {
        const params = OPERATION_PARAMS.parse(request.params);
        return lifecycle.getOperation(params.operationId);
      }
      case "open_lab": {
        await requireHighIntegrity(runtimeObserver);
        const params = LAB_PARAMS.parse(request.params);
        return lifecycle.beginOpen(params.labId);
      }
      case "start_lab": {
        await requireHighIntegrity(runtimeObserver);
        const params = LAB_PARAMS.parse(request.params);
        return lifecycle.beginStart(params.labId);
      }
      case "endpoint_ping": {
        await requireEndpointGuiBridge(runtimeObserver);
        const params = endpointPingParamsSchema.parse(request.params);
        const result = await runEndpointPingWorker(serviceRoot, params);
        if (result.status === "window_not_found") {
          throw new AppError(
            "ENDPOINT_WINDOW_NOT_FOUND",
            "No open eNSP endpoint window matched the exact device title.",
            {
              deviceTitle: params.deviceTitle,
            },
          );
        }
        if (result.status === "console_unsupported") {
          throw new AppError(
            "ENDPOINT_CONSOLE_UNSUPPORTED",
            "The endpoint window has no supported RichEdit command-line control. Open its command-line tab or use a supported PC endpoint.",
            {
              deviceTitle: params.deviceTitle,
              controlId: result.controlId,
              commandLineControl: false,
              outputExcerpt: result.output.slice(0, 4_000),
            },
          );
        }
        if (result.status === "timeout") {
          throw new AppError(
            "ENDPOINT_PING_TIMEOUT",
            "The endpoint ping did not complete before the timeout.",
            {
              deviceTitle: params.deviceTitle,
              targetIp: params.targetIp,
              outputExcerpt: result.output.slice(0, 4_000),
            },
          );
        }
        if (result.status === "error") {
          throw new AppError(
            "ENDPOINT_PING_FAILED",
            result.message ?? "The elevated endpoint ping failed.",
            {
              deviceTitle: params.deviceTitle,
              targetIp: params.targetIp,
            },
          );
        }
        return result;
      }
      case "endpoint_inspect": {
        await requireEndpointGuiBridge(runtimeObserver);
        const params = endpointInspectParamsSchema.parse(request.params);
        const result = await runEndpointControlWorker(serviceRoot, {
          action: "endpoint_inspect",
          params,
        });
        if (result.status === "window_not_found") {
          throw new AppError(
            "ENDPOINT_WINDOW_NOT_FOUND",
            "No open eNSP endpoint window matched the exact device title.",
            {
              deviceTitle: params.deviceTitle,
              endpointKind: params.endpointKind,
            },
          );
        }
        if (result.status === "gui_unsupported") {
          throw new AppError(
            "ENDPOINT_GUI_UNSUPPORTED",
            "The endpoint window lacks the supported read-only GUI control set.",
            {
              deviceTitle: params.deviceTitle,
              endpointKind: params.endpointKind,
              controls: result.controls,
              message: result.message,
            },
          );
        }
        if (result.status !== "ok") {
          throw new AppError(
            "ENDPOINT_INSPECT_FAILED",
            result.message || "The endpoint GUI inspection failed.",
            {
              deviceTitle: params.deviceTitle,
              endpointKind: params.endpointKind,
              controls: result.controls,
            },
          );
        }
        return result;
      }
      case "endpoint_configure_ipv4": {
        await requireEndpointGuiBridge(runtimeObserver);
        const params = endpointConfigureIpv4ParamsSchema.parse(request.params);
        const result = await runEndpointControlWorker(serviceRoot, {
          action: "endpoint_configure_ipv4",
          params,
        });
        if (result.status === "window_not_found") {
          throw new AppError(
            "ENDPOINT_WINDOW_NOT_FOUND",
            "No open eNSP endpoint window matched the exact device title.",
            {
              deviceTitle: params.deviceTitle,
              endpointKind: params.endpointKind,
            },
          );
        }
        if (result.status === "gui_unsupported") {
          throw new AppError(
            "ENDPOINT_GUI_UNSUPPORTED",
            "The endpoint window lacks the supported IPv4 configuration controls.",
            {
              deviceTitle: params.deviceTitle,
              endpointKind: params.endpointKind,
              controls: result.controls,
              message: result.message,
            },
          );
        }
        if (result.status !== "ok") {
          throw new AppError(
            "ENDPOINT_IPV4_FAILED",
            result.message || "The endpoint IPv4 configuration failed verification.",
            {
              deviceTitle: params.deviceTitle,
              endpointKind: params.endpointKind,
              before: result.before,
              after: result.after,
              applyClicked: result.applyClicked,
              rollback: result.rollback,
            },
          );
        }
        return result;
      }
      case "endpoint_connect_wlan": {
        await requireEndpointGuiBridge(runtimeObserver);
        const params = endpointConnectWlanParamsSchema.parse(request.params);
        const result = await runEndpointControlWorker(serviceRoot, {
          action: "endpoint_connect_wlan",
          params,
        });
        if (result.status === "window_not_found") {
          throw new AppError(
            "ENDPOINT_WINDOW_NOT_FOUND",
            "No open eNSP STA window matched the exact device title.",
            {
              deviceTitle: params.deviceTitle,
              endpointKind: params.endpointKind,
            },
          );
        }
        if (result.status === "gui_unsupported") {
          throw new AppError(
            "ENDPOINT_WLAN_UNSUPPORTED",
            "The STA window does not expose a reliable SSID/password/connect control set.",
            {
              deviceTitle: params.deviceTitle,
              controls: result.controls,
              message: result.message,
            },
          );
        }
        if (result.status !== "ok") {
          throw new AppError(
            "ENDPOINT_WLAN_FAILED",
            result.message || "The STA WLAN connection failed verification.",
            {
              deviceTitle: params.deviceTitle,
              ssid: params.ssid,
              securityMode: params.securityMode,
              wlan: result.wlan,
              password: "[REDACTED]",
            },
          );
        }
        return result;
      }
      case "shutdown": {
        await lifecycle.shutdown();
        setTimeout(() => {
          pipeServer.close();
          tcpServer.close(() => {
            process.exitCode = 0;
          });
        }, 50);
        return { shutdown: "accepted" };
      }
    }
  }

  async function requireHighIntegrity(observer: WindowsRuntimeObserver): Promise<void> {
    const snapshot = await observer.observe();
    if (snapshot.observerIntegrityLevel !== "high" && snapshot.observerIntegrityLevel !== "system") {
      throw new AppError(
        "LIFECYCLE_NOT_SAFE",
        "The helper must run with administrator integrity for lifecycle actions.",
        { observedIntegrityLevel: snapshot.observerIntegrityLevel },
      );
    }
  }

  async function requireEndpointElevation(
    observer: WindowsRuntimeObserver,
  ): Promise<void> {
    const snapshot = await observer.observe();
    if (
      snapshot.observerIntegrityLevel !== "high" &&
      snapshot.observerIntegrityLevel !== "system"
    ) {
      throw new AppError(
        "HELPER_UNAVAILABLE",
        "Endpoint GUI automation requires the elevated eNSP helper.",
        { observedIntegrityLevel: snapshot.observerIntegrityLevel },
      );
    }
  }

  async function requireEndpointGuiBridge(
    observer: WindowsRuntimeObserver,
  ): Promise<void> {
    await requireEndpointElevation(observer);
    const snapshot = await observer.observe();
    if (
      !snapshot.explorerSessionIds.includes(snapshot.observerSessionId)
    ) {
      throw new AppError(
        "ENDPOINT_GUI_UNSUPPORTED",
        "The elevated helper is not attached to the interactive desktop session.",
        {
          observerSessionId: snapshot.observerSessionId,
          explorerSessionIds: snapshot.explorerSessionIds,
          integrityLevel: snapshot.observerIntegrityLevel,
        },
      );
    }
  }

  function handleConnection(socket: Socket): void {
    let input = "";
    let handled = false;
    let timer = setTimeout(() => socket.destroy(), 10_000);
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      input += chunk;
      if (input.length > MAX_REQUEST_BYTES) {
        clearTimeout(timer);
        socket.destroy();
        return;
      }
      const newline = input.indexOf("\n");
      if (newline < 0 || handled) {
        return;
      }
      handled = true;
      const line = input.slice(0, newline);
      void (async () => {
        let requestId = "unknown";
        try {
          const parsed = helperRequestSchema.parse(JSON.parse(line) as unknown);
          requestId = parsed.requestId;
          clearTimeout(timer);
          if (
            parsed.action === "endpoint_ping" ||
            parsed.action === "endpoint_inspect" ||
            parsed.action === "endpoint_configure_ipv4" ||
            parsed.action === "endpoint_connect_wlan"
          ) {
            const requestedTimeout = Number(
              (parsed.params as { timeoutMs?: unknown }).timeoutMs,
            );
            const minimum =
              parsed.action === "endpoint_configure_ipv4" ||
              parsed.action === "endpoint_connect_wlan"
                ? 5_000
                : 3_000;
            const maximum =
              parsed.action === "endpoint_configure_ipv4" ||
              parsed.action === "endpoint_connect_wlan"
                ? 60_000
                : 30_000;
            const fallback =
              parsed.action === "endpoint_configure_ipv4" ||
              parsed.action === "endpoint_connect_wlan"
                ? 30_000
                : 15_000;
            const endpointTimeout =
              Number.isSafeInteger(requestedTimeout) &&
              requestedTimeout >= minimum &&
              requestedTimeout <= maximum
                ? requestedTimeout
                : fallback;
            timer = setTimeout(
              () => socket.destroy(),
              endpointTimeout + 20_000,
            );
          }
          if (!tokensMatch(parsed.token, expectedToken)) {
            throw new AppError("HELPER_UNAUTHORIZED", "The helper token was rejected.");
          }
          const result = await handleRequest(parsed);
          clearTimeout(timer);
          sendResponse(socket, {
            protocol: "ensp-local-mcp",
            version: helperVersion,
            requestId,
            ok: true,
            result,
          });
          logger.info("helper_request", { action: parsed.action, requestId, ok: true });
        } catch (error) {
          clearTimeout(timer);
          const appError = error instanceof z.ZodError
            ? new AppError("INVALID_ARGUMENT", "Helper request failed validation.", {
                issues: error.issues.map((issue) => ({
                  path: issue.path.join("."),
                  message: issue.message,
                })),
              })
            : asAppError(error);
          sendResponse(socket, {
            protocol: "ensp-local-mcp",
            version: helperVersion,
            requestId,
            ok: false,
            error: {
              code: appError.code,
              message: appError.message,
              details: appError.details,
            },
          });
          logger.error("helper_request", {
            requestId,
            code: appError.code,
            ok: false,
          });
        }
      })();
    });
    socket.on("error", () => {
      clearTimeout(timer);
    });
  }

  const pipePath = helperPipePath(loaded.config.helper.pipeName);
  const pipeServer = createServer(handleConnection);
  const tcpServer = createServer(handleConnection);
  pipeServer.listen(pipePath, () => {
    logger.info("helper_started", {
      pipePath,
      tcpPort: loaded.config.helper.tcpPort,
      configPath,
      pid: process.pid,
    });
  });
  tcpServer.listen(loaded.config.helper.tcpPort, "127.0.0.1", () => {
    logger.info("helper_tcp_listening", {
      address: "127.0.0.1",
      port: loaded.config.helper.tcpPort,
    });
  });
  pipeServer.on("error", (error) => {
    logger.error("helper_server_error", { message: error.message });
    process.stderr.write(`eNSP helper failed: ${error.message}\n`);
    process.exitCode = 1;
  });
  tcpServer.on("error", (error) => {
    logger.error("helper_tcp_error", { message: error.message });
    process.stderr.write(`eNSP helper TCP fallback failed: ${error.message}\n`);
    process.exitCode = 1;
  });
  process.on("SIGINT", () => {
    pipeServer.close();
    tcpServer.close();
  });
  process.on("SIGTERM", () => {
    pipeServer.close();
    tcpServer.close();
  });
}

main().catch((error: unknown) => {
  const appError = asAppError(error);
  process.stderr.write(
    `${JSON.stringify({
      event: "helper_start_failed",
      code: appError.code,
      message: appError.message,
      details: appError.details,
    })}\n`,
  );
  process.exitCode = 1;
});
