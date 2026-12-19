import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { afterEach, describe, test } from "node:test";
import {
  NamedPipeHelperClient,
  helperCallTimeoutMs,
} from "../src/helper-client.js";
import { AppError } from "../src/errors.js";
import {
  helperPipePath,
  helperVersion,
} from "../src/helper-protocol.js";

const serviceRoot = resolve(process.cwd());
const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

describe("named-pipe helper client", () => {
  test("extends the client deadline for endpoint ping requests", () => {
    assert.equal(helperCallTimeoutMs("ping"), 10_000);
    assert.equal(
      helperCallTimeoutMs("endpoint_ping", { timeoutMs: 15_000 }),
      20_000,
    );
    assert.equal(
      helperCallTimeoutMs("endpoint_ping", { timeoutMs: 30_000 }),
      35_000,
    );
    assert.equal(
      helperCallTimeoutMs("endpoint_open_window", { timeoutMs: 15_000 }),
      35_000,
    );
    assert.equal(
      helperCallTimeoutMs("endpoint_inspect", { timeoutMs: 15_000 }),
      25_000,
    );
    assert.equal(
      helperCallTimeoutMs("endpoint_configure_ipv4", { timeoutMs: 20_000 }),
      35_000,
    );
    assert.equal(
      helperCallTimeoutMs("endpoint_connect_wlan", { timeoutMs: 30_000 }),
      45_000,
    );
    assert.equal(
      helperCallTimeoutMs("endpoint_server_service", { timeoutMs: 20_000 }),
      35_000,
    );
    assert.equal(
      helperCallTimeoutMs("endpoint_client_request", { timeoutMs: 60_000 }),
      75_000,
    );
    assert.equal(
      helperCallTimeoutMs("endpoint_read_logs", { timeoutMs: 15_000 }),
      25_000,
    );
  });

  test("sends one fixed request and parses the matching response", async () => {
    const directory = await mkdtemp(join(serviceRoot, ".test-tmp-"));
    temporaryDirectories.push(directory);
    const tokenPath = join(directory, "token.txt");
    const token = "a".repeat(64);
    await writeFile(tokenPath, token, "utf8");
    const pipeName = `ensp-mcp-test-${process.pid}-${randomUUID()}`;
    const server = createServer((socket) => {
      let data = "";
      socket.setEncoding("utf8");
      socket.on("data", (chunk: string) => {
        data += chunk;
        const newline = data.indexOf("\n");
        if (newline < 0) {
          return;
        }
        const request = JSON.parse(data.slice(0, newline)) as {
          token: string;
          requestId: string;
          action: string;
        };
        assert.equal(request.token, token);
        assert.equal(request.action, "ping");
        socket.end(
          `${JSON.stringify({
            protocol: "ensp-local-mcp",
            version: helperVersion,
            requestId: request.requestId,
            ok: true,
            result: { helper: "mock", integrityLevel: "high" },
          })}\n`,
        );
      });
    });
    await new Promise<void>((resolveListen, reject) => {
      server.once("error", reject);
      server.listen(helperPipePath(pipeName), resolveListen);
    });
    try {
      const client = new NamedPipeHelperClient(serviceRoot, {
        pipeName,
        tcpPort: 65530,
        tokenPath,
        operationTimeoutMs: 120_000,
      });
      assert.deepEqual(await client.ping(), {
        helper: "mock",
        integrityLevel: "high",
      });
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  });

  test("preserves structured endpoint helper errors", async () => {
    const directory = await mkdtemp(join(serviceRoot, ".test-tmp-"));
    temporaryDirectories.push(directory);
    const tokenPath = join(directory, "token.txt");
    const token = "b".repeat(64);
    await writeFile(tokenPath, token, "utf8");
    const pipeName = `ensp-mcp-test-${process.pid}-${randomUUID()}`;
    const server = createServer((socket) => {
      let data = "";
      socket.setEncoding("utf8");
      socket.on("data", (chunk: string) => {
        data += chunk;
        const newline = data.indexOf("\n");
        if (newline < 0) {
          return;
        }
        const request = JSON.parse(data.slice(0, newline)) as {
          requestId: string;
        };
        socket.end(
          `${JSON.stringify({
            protocol: "ensp-local-mcp",
            version: helperVersion,
            requestId: request.requestId,
            ok: false,
            error: {
              code: "ENDPOINT_WINDOW_NOT_FOUND",
              message: "window missing",
              details: { deviceTitle: "PC1" },
            },
          })}\n`,
        );
      });
    });
    await new Promise<void>((resolveListen, reject) => {
      server.once("error", reject);
      server.listen(helperPipePath(pipeName), resolveListen);
    });
    try {
      const client = new NamedPipeHelperClient(serviceRoot, {
        pipeName,
        tcpPort: 65531,
        tokenPath,
        operationTimeoutMs: 120_000,
      });
      await assert.rejects(
        () =>
          client.call("endpoint_ping", {
            deviceTitle: "PC1",
            targetIp: "10.1.2.2",
            count: 4,
            timeoutMs: 15_000,
          }),
        (error: unknown) =>
          error instanceof AppError &&
          error.code === "ENDPOINT_WINDOW_NOT_FOUND" &&
          error.details.deviceTitle === "PC1",
      );
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  });

  test("preserves structured Server service, Client request, and log failures", async () => {
    const directory = await mkdtemp(join(serviceRoot, ".test-tmp-"));
    temporaryDirectories.push(directory);
    const tokenPath = join(directory, "token.txt");
    const token = "c".repeat(64);
    await writeFile(tokenPath, token, "utf8");
    const pipeName = `ensp-mcp-test-${process.pid}-${randomUUID()}`;
    const failures = new Map<string, { code: string; message: string }>([
      [
        "endpoint_server_service",
        { code: "ENDPOINT_SERVICE_FAILED", message: "service state mismatch" },
      ],
      [
        "endpoint_client_request",
        { code: "ENDPOINT_REQUEST_FAILED", message: "request output missing" },
      ],
      [
        "endpoint_read_logs",
        { code: "ENDPOINT_LOG_FAILED", message: "log area unreadable" },
      ],
      [
        "endpoint_open_window",
        {
          code: "ENDPOINT_WINDOW_OPEN_FAILED",
          message: "exact title was not observed",
        },
      ],
    ]);
    const server = createServer((socket) => {
      let data = "";
      socket.setEncoding("utf8");
      socket.on("data", (chunk: string) => {
        data += chunk;
        const newline = data.indexOf("\n");
        if (newline < 0) {
          return;
        }
        const request = JSON.parse(data.slice(0, newline)) as {
          requestId: string;
          action: string;
        };
        const failure = failures.get(request.action);
        assert.ok(failure);
        socket.end(
          `${JSON.stringify({
            protocol: "ensp-local-mcp",
            version: helperVersion,
            requestId: request.requestId,
            ok: false,
            error: {
              code: failure.code,
              message: failure.message,
              details: { action: request.action },
            },
          })}\n`,
        );
      });
    });
    await new Promise<void>((resolveListen, reject) => {
      server.once("error", reject);
      server.listen(helperPipePath(pipeName), resolveListen);
    });
    try {
      const client = new NamedPipeHelperClient(serviceRoot, {
        pipeName,
        tcpPort: 65532,
        tokenPath,
        operationTimeoutMs: 120_000,
      });
      const calls = [
        {
          action: "endpoint_server_service",
          params: {
            deviceTitle: "Server1",
            endpointRole: "server",
            service: "http",
            action: "start",
            timeoutMs: 20_000,
          },
        },
        {
          action: "endpoint_client_request",
          params: {
            deviceTitle: "Client1",
            endpointRole: "client",
            protocol: "http",
            url: "http://198.18.89.10/index.html",
            timeoutMs: 20_000,
          },
        },
        {
          action: "endpoint_read_logs",
          params: {
            deviceTitle: "Server1",
            endpointRole: "server",
            timeoutMs: 15_000,
          },
        },
        {
          action: "endpoint_open_window",
          params: {
            deviceTitle: "PC1",
            canvasPosition: { x: 449, y: 86 },
            timeoutMs: 15_000,
          },
        },
      ] as const;
      for (const call of calls) {
        const expected = failures.get(call.action);
        assert.ok(expected);
        await assert.rejects(
          () =>
            client.call(call.action, call.params as unknown as Record<string, unknown>),
          (error: unknown) =>
            error instanceof AppError &&
            error.code === expected.code &&
            error.details.action === call.action,
        );
      }
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  });
});
