import assert from "node:assert/strict";
import { createServer, type Server } from "node:net";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  createMcpServerEnvironment,
  windowsPowerShellExecutable,
} from "../src/runtime-environment.js";
import { WindowsRuntimeObserver } from "../src/runtime.js";

const serviceRoot = resolve(process.cwd());

async function listenOnAvailableTestPort(): Promise<{
  port: number;
  server: Server;
}> {
  for (let port = 2000; port <= 2020; port += 1) {
    const server = createServer();
    try {
      await new Promise<void>((resolveListen, rejectListen) => {
        server.once("error", rejectListen);
        server.listen(port, "0.0.0.0", () => {
          server.off("error", rejectListen);
          resolveListen();
        });
      });
      return { port, server };
    } catch {
      server.close();
    }
  }
  throw new Error("No port from 2000 through 2020 was available for the test listener.");
}

describe("minimal MCP client environment", () => {
  test("adds SystemRoot and System32 paths to a minimal MCP environment", () => {
    const environment = createMcpServerEnvironment({
      PATH: "",
    });
    assert.equal(environment.SystemRoot, "C:\\Windows");
    assert.match(String(environment.PATH), /C:\\Windows\\System32/i);
    assert.match(
      windowsPowerShellExecutable(environment),
      /C:\\Windows\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i,
    );
  });

  test("observes integrity and listeners without inherited SystemRoot or PATH", async () => {
    const { port, server } = await listenOnAvailableTestPort();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [resolve(serviceRoot, "dist/src/index.js")],
      cwd: serviceRoot,
      env: {
        PATH: "",
        ENSP_MCP_CONFIG: resolve(serviceRoot, "test/fixtures/config/labs.test.json"),
      },
      stderr: "pipe",
    });
    const client = new Client(
      { name: "ensp-minimal-environment-test", version: "1.0.0" },
      { capabilities: {} },
    );

    try {
      const directSnapshot = await new WindowsRuntimeObserver(
        resolve(serviceRoot, "scripts/runtime-snapshot.ps1"),
        { PATH: "" },
      ).observe();
      assert.ok(
        directSnapshot.listeners.some((listener) => listener.localPort === port),
        `Direct observer did not see listener ${port}.`,
      );
      await client.connect(transport);
      const runtime = await client.callTool({
        name: "get_runtime",
        arguments: { labId: "campus-lifecycle-test" },
      });
      assert.equal(
        runtime.isError,
        undefined,
        JSON.stringify(runtime.structuredContent),
      );
      const snapshot = runtime.structuredContent as {
        application: { observerIntegrityLevel: string };
        devices: { listenerSignals: Array<{ localPort: number }> };
      };
      assert.notEqual(
        snapshot.application.observerIntegrityLevel,
        "unknown",
        JSON.stringify(runtime.structuredContent),
      );
      assert.ok(Array.isArray(snapshot.devices.listenerSignals));
    } finally {
      await client.close();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  });
});
