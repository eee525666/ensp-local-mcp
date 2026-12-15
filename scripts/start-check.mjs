import { mkdir, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createMcpServerEnvironment } from "../dist/src/runtime-environment.js";

const serviceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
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
  { name: "ensp-mcp-start-check", version: "1.0.0" },
  { capabilities: {} },
);

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

try {
  await client.connect(transport);
  const startedResponse = await client.callTool({
    name: "start_lab",
    arguments: { labId: "campus-lifecycle-test" },
  });
  if (startedResponse.isError) {
    throw new Error(JSON.stringify(startedResponse.structuredContent));
  }
  const operationId = startedResponse.structuredContent.operation.id;
  const deadline = Date.now() + 150_000;
  let operation;
  while (Date.now() < deadline) {
    const current = await client.callTool({
      name: "get_operation",
      arguments: { operationId },
    });
    operation = current.structuredContent;
    if (["succeeded", "failed", "timed_out", "partially_ready"].includes(operation.status)) {
      break;
    }
    await delay(1_000);
  }
  if (!operation) {
    throw new Error("No operation result was returned.");
  }
  const output = `${JSON.stringify(operation, null, 2)}\n`;
  const evidenceDirectory = resolve(serviceRoot, "var/runtime");
  await mkdir(evidenceDirectory, { recursive: true });
  await writeFile(resolve(evidenceDirectory, "start-check.json"), output, "utf8");
  process.stdout.write(output);
  if (operation.status !== "succeeded") {
    process.exitCode = 1;
  }
} finally {
  await client.close();
}
