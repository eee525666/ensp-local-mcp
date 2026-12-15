import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createMcpServerEnvironment } from "../dist/src/runtime-environment.js";

const serviceRoot = resolve(import.meta.dirname, "..");
const labId = "campus-lifecycle-test";
const device = "Aggregation01";
const evidencePath = resolve(
  serviceRoot,
  "var",
  "runtime",
  "diagnostics-check.json",
);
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
  { name: "ensp-diagnostics-check", version: "1.0.0" },
  { capabilities: {} },
);

const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  device,
  toolResults: {},
  consoleMapping: null,
  failure: null,
};
let connected = false;

function structured(result, label) {
  if (result.isError) {
    throw new Error(`${label} failed: ${JSON.stringify(result.structuredContent)}`);
  }
  return result.structuredContent;
}

try {
  await client.connect(transport);
  connected = true;

  for (const view of ["stp", "arp", "dhcp_pool", "save_status"]) {
    const result = structured(
      await client.callTool({
        name: "inspect_device",
        arguments: {
          labId,
          device,
          view,
        },
      }),
      `inspect_device:${view}`,
    );
    assert.equal(result.view, view);
    assert.equal(result.facts?.kind, view);
    evidence.toolResults[view] = result;
  }

  const saveStatus = evidence.toolResults.save_status.facts;
  assert.equal(typeof saveStatus.savedFileExists, "boolean");
  assert.equal(typeof saveStatus.inSync, "boolean");
  assert.match(String(saveStatus.currentSha256), /^[a-f0-9]{64}$/);
  assert.doesNotMatch(
    String(evidence.toolResults.save_status.output),
    /sysname|password|secret/i,
  );

  const mapping = structured(
    await client.callTool({
      name: "verify_console_mapping",
      arguments: { labId },
    }),
    "verify_console_mapping",
  );
  evidence.consoleMapping = mapping;
  const aggregation = mapping.matched.find(
    (entry) =>
      entry.deviceName === device &&
      entry.declaredPort === 2000 &&
      entry.observedPort === 2000,
  );
  assert.ok(
    aggregation,
    `Aggregation01 was not fingerprint-matched: ${JSON.stringify({
      matched: mapping.matched,
      drifted: mapping.drifted,
      offline: mapping.offline,
      unverified: mapping.unverified,
    })}`,
  );
  assert.equal(aggregation.identity, "fingerprint_verified");
} catch (error) {
  evidence.failure = error instanceof Error ? error.message : String(error);
} finally {
  if (connected) {
    await client.close();
  }
  await mkdir(resolve(serviceRoot, "var", "runtime"), { recursive: true });
  await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
}

if (evidence.failure !== null) {
  throw new Error(evidence.failure);
}

process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      readOnly: true,
      views: Object.keys(evidence.toolResults),
      saveStatus: evidence.toolResults.save_status.facts,
      consoleMapping: {
        matched: evidence.consoleMapping.matched.length,
        drifted: evidence.consoleMapping.drifted.length,
        offline: evidence.consoleMapping.offline.length,
        unverified: evidence.consoleMapping.unverified.length,
      },
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
