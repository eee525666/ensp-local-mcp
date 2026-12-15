import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, writeFile } from "node:fs/promises";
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
  { name: "ensp-mcp-live-check", version: "1.0.0" },
  { capabilities: {} },
);

try {
  await client.connect(transport);
  const requests = [
    { device: "core01", view: "interfaces" },
    { device: "core01", view: "routes" },
    { device: "core01", view: "ospf_neighbors" },
    { device: "Aggregation01", view: "interfaces" },
    { device: "Aggregation01", view: "vlans" },
  ];
  const results = [];
  for (const request of requests) {
    const result = await client.callTool({
      name: "inspect_device",
      arguments: { labId: "campus", ...request },
    });
    results.push({
      request,
      isError: result.isError ?? false,
      result: result.structuredContent,
    });
  }
  const output = `${JSON.stringify({ results }, null, 2)}\n`;
  const evidenceDirectory = resolve(serviceRoot, "var/runtime");
  await mkdir(evidenceDirectory, { recursive: true });
  await writeFile(resolve(evidenceDirectory, "live-check.json"), output, "utf8");
  process.stdout.write(output);
} finally {
  await client.close();
}
