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
  { name: "ensp-mcp-lifecycle-check", version: "1.0.0" },
  { capabilities: {} },
);

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

async function waitForOperation(operationId, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    const result = await client.callTool({
      name: "get_operation",
      arguments: { operationId },
    });
    if (result.isError) {
      throw new Error(JSON.stringify(result.structuredContent));
    }
    last = result.structuredContent;
    if (["succeeded", "failed", "timed_out", "partially_ready"].includes(last.status)) {
      return last;
    }
    await delay(1_000);
  }
  throw new Error(`Operation ${operationId} did not settle in time: ${JSON.stringify(last)}`);
}

try {
  await client.connect(transport);
  const openedResponse = await client.callTool({
    name: "open_lab",
    arguments: { labId: "campus-lifecycle-test" },
  });
  if (openedResponse.isError) {
    throw new Error(JSON.stringify(openedResponse.structuredContent));
  }
  const opened = await waitForOperation(
    openedResponse.structuredContent.operation.id,
    90_000,
  );
  if (opened.status !== "succeeded") {
    throw new Error(JSON.stringify(opened));
  }

  const startedResponse = await client.callTool({
    name: "start_lab",
    arguments: { labId: "campus-lifecycle-test" },
  });
  if (startedResponse.isError) {
    throw new Error(JSON.stringify(startedResponse.structuredContent));
  }
  const started = await waitForOperation(
    startedResponse.structuredContent.operation.id,
    150_000,
  );
  const evidence = { opened, started };
  const evidenceDirectory = resolve(serviceRoot, "var/runtime");
  await mkdir(evidenceDirectory, { recursive: true });
  const output = `${JSON.stringify(evidence, null, 2)}\n`;
  await writeFile(resolve(evidenceDirectory, "lifecycle-check.json"), output, "utf8");
  process.stdout.write(output);
  if (started.status !== "succeeded") {
    process.exitCode = 1;
  }
} finally {
  await client.close();
}
