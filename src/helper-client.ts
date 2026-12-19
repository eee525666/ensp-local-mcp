import { randomUUID, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { resolve } from "node:path";
import type { ServerConfig } from "./config.js";
import { AppError, type ErrorCode } from "./errors.js";
import {
  helperPipePath,
  helperRequestSchema,
  helperResponseSchema,
  helperVersion,
  type HelperAction,
  type HelperResponse,
} from "./helper-protocol.js";

export interface HelperClient {
  call(action: HelperAction, params?: Record<string, unknown>): Promise<unknown>;
  ping(): Promise<unknown>;
}

const ENDPOINT_HELPER_ERROR_CODES = new Set<ErrorCode>([
  "ENDPOINT_WINDOW_NOT_FOUND",
  "ENDPOINT_WINDOW_OPEN_FAILED",
  "ENDPOINT_CONSOLE_UNSUPPORTED",
  "ENDPOINT_GUI_UNSUPPORTED",
  "ENDPOINT_INSPECT_FAILED",
  "ENDPOINT_PING_FAILED",
  "ENDPOINT_PING_TIMEOUT",
  "ENDPOINT_IPV4_FAILED",
  "ENDPOINT_WLAN_UNSUPPORTED",
  "ENDPOINT_WLAN_FAILED",
  "ENDPOINT_SERVICE_FAILED",
  "ENDPOINT_REQUEST_FAILED",
  "ENDPOINT_LOG_FAILED",
]);

export function helperCallTimeoutMs(
  action: HelperAction,
  params: Record<string, unknown> = {},
): number {
  const requested = Number(params.timeoutMs);
  if (action === "endpoint_ping") {
    const timeoutMs =
      Number.isSafeInteger(requested) && requested >= 3_000 && requested <= 30_000
        ? requested
        : 15_000;
    return timeoutMs + 5_000;
  }
  if (action === "endpoint_open_window") {
    const timeoutMs =
      Number.isSafeInteger(requested) && requested >= 3_000 && requested <= 30_000
        ? requested
        : 15_000;
    return timeoutMs + 20_000;
  }
  if (action === "endpoint_inspect") {
    const timeoutMs =
      Number.isSafeInteger(requested) && requested >= 3_000 && requested <= 30_000
        ? requested
        : 15_000;
    return timeoutMs + 10_000;
  }
  if (
    action === "endpoint_configure_ipv4" ||
    action === "endpoint_connect_wlan"
  ) {
    const timeoutMs =
      Number.isSafeInteger(requested) && requested >= 5_000 && requested <= 60_000
        ? requested
        : 30_000;
    return timeoutMs + 15_000;
  }
  if (
    action === "endpoint_server_service" ||
    action === "endpoint_client_request"
  ) {
    const timeoutMs =
      Number.isSafeInteger(requested) && requested >= 5_000 && requested <= 60_000
        ? requested
        : 20_000;
    return timeoutMs + 15_000;
  }
  if (action === "endpoint_read_logs") {
    const timeoutMs =
      Number.isSafeInteger(requested) && requested >= 3_000 && requested <= 30_000
        ? requested
        : 15_000;
    return timeoutMs + 10_000;
  }
  return 10_000;
}

export class NamedPipeHelperClient implements HelperClient {
  readonly #serviceRoot: string;
  readonly #config: ServerConfig["helper"];

  constructor(serviceRoot: string, config: ServerConfig["helper"]) {
    this.#serviceRoot = serviceRoot;
    this.#config = config;
  }

  async ping(): Promise<unknown> {
    return this.call("ping");
  }

  async call(action: HelperAction, params: Record<string, unknown> = {}): Promise<unknown> {
    let token: string;
    try {
      token = (await readFile(resolve(this.#serviceRoot, this.#config.tokenPath), "utf8")).trim();
    } catch (error) {
      throw new AppError(
        "HELPER_UNAVAILABLE",
        "The elevated eNSP helper is not running or its token file is unavailable.",
        { tokenPath: this.#config.tokenPath },
        { cause: error },
      );
    }
    if (token.length < 32) {
      throw new AppError("HELPER_UNAUTHORIZED", "The helper token file is invalid.");
    }

    const requestId = randomUUID();
    const request = helperRequestSchema.parse({
      protocol: "ensp-local-mcp",
      version: helperVersion,
      requestId,
      token,
      action,
      params,
    });

    const requestLine = `${JSON.stringify(request)}\n`;
    const timeoutMs = helperCallTimeoutMs(action, params);
    try {
      return await this.#send({
        socketOptions: { path: helperPipePath(this.#config.pipeName) },
        requestId,
        requestLine,
        timeoutMs,
      });
    } catch (error) {
      const appError = error instanceof AppError ? error : null;
      if (appError?.details.connectionFailure !== true) {
        throw error;
      }
    }
    return this.#send({
      socketOptions: { host: "127.0.0.1", port: this.#config.tcpPort },
      requestId,
      requestLine,
      timeoutMs,
    });
  }

  async #send(input: {
    socketOptions: { path: string } | { host: string; port: number };
    requestId: string;
    requestLine: string;
    timeoutMs: number;
  }): Promise<unknown> {
    return new Promise<unknown>((resolvePromise, reject) => {
      let settled = false;
      let responseText = "";
      let connected = false;
      const socket = createConnection(input.socketOptions);
      const finish = (error?: Error, value?: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeout);
        socket.destroy();
        if (error) {
          reject(error);
        } else {
          resolvePromise(value);
        }
      };
      const timeout = setTimeout(() => {
        finish(
          new AppError("HELPER_UNAVAILABLE", "Timed out waiting for the elevated eNSP helper."),
        );
      }, input.timeoutMs);

      socket.setEncoding("utf8");
      socket.once("connect", () => {
        connected = true;
        socket.write(input.requestLine);
      });
      socket.on("data", (chunk: string) => {
        responseText += chunk;
        if (responseText.length > 2 * 1024 * 1024) {
          finish(new AppError("HELPER_UNAVAILABLE", "Helper response exceeded the size limit."));
          return;
        }
        const newline = responseText.indexOf("\n");
        if (newline < 0) {
          return;
        }
        let parsedResponse: unknown;
        try {
          parsedResponse = JSON.parse(responseText.slice(0, newline)) as unknown;
        } catch (error) {
          finish(
            new AppError(
              "HELPER_UNAVAILABLE",
              "The elevated helper returned invalid JSON.",
              {},
              { cause: error },
            ),
          );
          return;
        }
        const responseResult = helperResponseSchema.safeParse(parsedResponse);
        if (!responseResult.success) {
          finish(
            new AppError(
              "HELPER_UNAVAILABLE",
              "The elevated helper returned an incompatible protocol response.",
              {
                issues: responseResult.error.issues.map((issue) => ({
                  path: issue.path.join("."),
                  message: issue.message,
                })),
              },
            ),
          );
          return;
        }
        const response: HelperResponse = responseResult.data;
        const responseRequestId = Buffer.from(response.requestId ?? "", "utf8");
        const expectedRequestId = Buffer.from(input.requestId, "utf8");
        if (
          responseRequestId.length !== expectedRequestId.length ||
          !timingSafeEqual(responseRequestId, expectedRequestId)
        ) {
          finish(new AppError("HELPER_UNAUTHORIZED", "Helper response request id did not match."));
          return;
        }
        if (!response.ok) {
          const helperCode = response.error?.code ?? "UNKNOWN";
          const details = {
            helperCode,
            ...(response.error?.details ?? {}),
          };
          if (
            ENDPOINT_HELPER_ERROR_CODES.has(helperCode as ErrorCode)
          ) {
            finish(
              new AppError(
                helperCode as ErrorCode,
                response.error?.message ??
                  "The elevated helper rejected the endpoint request.",
                details,
              ),
            );
            return;
          }
          finish(
            new AppError(
              "HELPER_UNAVAILABLE",
              response.error?.message ?? "The elevated helper rejected the request.",
              details,
            ),
          );
          return;
        }
        finish(undefined, response.result);
      });
      socket.once("error", (error) => {
        finish(
          new AppError(
            "HELPER_UNAVAILABLE",
            "Cannot connect to the elevated eNSP helper.",
            {
              pipeName: this.#config.pipeName,
              tcpPort: this.#config.tcpPort,
              connectionFailure: !connected,
            },
            { cause: error },
          ),
        );
      });
      socket.once("close", () => {
        if (!settled) {
          finish(new AppError("HELPER_UNAVAILABLE", "The elevated eNSP helper closed early."));
        }
      });
    });
  }
}
