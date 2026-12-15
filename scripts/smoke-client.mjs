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
  { name: "ensp-mcp-smoke-client", version: "1.0.0" },
  { capabilities: {} },
);

try {
  await client.connect(transport);
  const tools = await client.listTools();
  const topology = await client.callTool({
    name: "get_topology",
    arguments: { labId: "campus" },
  });
  const runtime = await client.callTool({
    name: "get_runtime",
    arguments: { labId: "campus" },
  });
  process.stdout.write(
    `${JSON.stringify(
      {
        tools: tools.tools.map((tool) => tool.name),
        topology: {
          labId: topology.structuredContent.labId,
          revision: topology.structuredContent.revision,
          encoding: topology.structuredContent.encoding,
          counts: topology.structuredContent.counts,
          warnings: topology.structuredContent.warnings,
        },
        runtime: runtime.structuredContent,
      },
      null,
      2,
    )}\n`,
  );
} finally {
  await client.close();
}
