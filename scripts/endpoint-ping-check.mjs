import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createMcpServerEnvironment } from "../dist/src/runtime-environment.js";

const serviceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const labId = process.env.ENSP_ENDPOINT_LAB ?? "campus-lifecycle-test";
const device = process.env.ENSP_ENDPOINT_DEVICE ?? "";
const targetIp = process.env.ENSP_ENDPOINT_TARGET_IP ?? "";
const count = Number(process.env.ENSP_ENDPOINT_COUNT ?? "4");
const timeoutMs = Number(process.env.ENSP_ENDPOINT_TIMEOUT_MS ?? "15000");
const evidencePath = resolve(serviceRoot, "var/runtime/endpoint-ping-check.json");
const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  device,
  targetIp,
  count,
  timeoutMs,
  serverInfo: null,
  result: null,
  failure: null,
};
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [resolve(serviceRoot, "dist/src/index.js")],
  cwd: serviceRoot,
  env: createMcpServerEnvironment({
    ENSP_MCP_CONFIG: resolve(serviceRoot, "config/labs.json"),
  }),
  stderr: "pipe",
});
const client = new Client(
  { name: "ensp-endpoint-ping-check", version: "1.0.0" },
  { capabilities: {} },
);
let connected = false;

function structured(result, label) {
  if (result.isError) {
    throw new Error(`${label} failed: ${JSON.stringify(result.structuredContent)}`);
  }
  return result.structuredContent;
}

try {
  if (device === "") {
    throw new Error("ENSP_ENDPOINT_DEVICE is required.");
  }
  if (targetIp === "") {
    throw new Error("ENSP_ENDPOINT_TARGET_IP is required.");
  }
  await client.connect(transport);
  connected = true;
  const serverInfo = structured(
    await client.callTool({ name: "get_server_info", arguments: {} }),
    "get_server_info",
  );
  assert.equal(Array.isArray(serverInfo.tools), true);
  assert.equal(serverInfo.tools.length, 14);
  assert.equal(serverInfo.tools.includes("ping_endpoint"), true);
  evidence.serverInfo = {
    name: serverInfo.name,
    version: serverInfo.version,
    tools: serverInfo.tools,
    inspectViewCount: serverInfo.inspectViews.length,
    supportedChangeKindCount: serverInfo.supportedChangeKinds.length,
  };
  evidence.result = structured(
    await client.callTool({
      name: "ping_endpoint",
      arguments: {
        labId,
        device,
        targetIp,
        count,
        timeoutMs,
      },
    }),
    "ping_endpoint",
  );
} catch (error) {
  evidence.failure = {
    name: error instanceof Error ? error.name : "Error",
    message: error instanceof Error ? error.message : String(error),
    details:
      error !== null && typeof error === "object" && "details" in error
        ? error.details
        : null,
  };
} finally {
  if (connected) {
    await client.close();
  }
  await mkdir(dirname(evidencePath), { recursive: true });
  await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
}

process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
if (evidence.failure !== null) {
  process.exitCode = 1;
}
