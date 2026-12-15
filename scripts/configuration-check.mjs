import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { HuaweiConsoleClient } from "../dist/src/console.js";
import { createMcpServerEnvironment } from "../dist/src/runtime-environment.js";

const serviceRoot = resolve(import.meta.dirname, "..");
const labId = "campus-lifecycle-test";
const device = "Aggregation01";
const expectedModel = "S5700";
const consolePort = 2000;
const vlanId = 999;
const description = "MCP-TEST";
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
  { name: "ensp-configuration-check", version: "1.0.0" },
  { capabilities: {} },
);
const directConsole = new HuaweiConsoleClient();
let planResult;
let applyResult;
let cleanupResult;
let cleanupPersistence;
let verifiedReadback;
let finalReadback;
let replayCheck;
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
  const labs = structured(await client.callTool({ name: "list_labs", arguments: {} }), "list_labs");
  const lab = labs.labs.find((candidate) => candidate.id === labId);
  assert.equal(lab?.capabilities.configuration, true);

  planResult = structured(
    await client.callTool({
      name: "plan_change",
      arguments: {
        labId,
        device,
        change: { kind: "create_vlan", vlanId, description },
      },
    }),
    "plan_change",
  );
  assert.equal(planResult.status, "planned");
  assert.equal(planResult.before.exists, false);
  assert.match(String(planResult.planId), /^[0-9a-f-]{36}$/);

  applyResult = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: planResult.planId },
    }),
    "apply_change",
  );
  assert.equal(applyResult.status, "verified");
  assert.equal(applyResult.verification.descriptionMatches, true);
  assert.equal(applyResult.persistence, "startup_configuration");
  assert.equal(applyResult.transaction.status, "committed");
  assert.deepEqual(
    applyResult.transaction.stages.map((stage) => `${stage.stage}:${stage.status}`),
    [
      "precheck:succeeded",
      "snapshot:succeeded",
      "apply:succeeded",
      "readback:succeeded",
      "save:succeeded",
      "final_verify:succeeded",
    ],
  );
  assert.match(String(applyResult.snapshot?.configurationPath ?? ""), /var[\\/]snapshots/);
  assert.match(String(applyResult.snapshot?.sha256 ?? ""), /^[0-9a-f]{64}$/);
  replayCheck = await client.callTool({
    name: "apply_change",
    arguments: { planId: planResult.planId },
  });
  assert.equal(replayCheck.isError, true);
  assert.equal(replayCheck.structuredContent.error.code, "CHANGE_PLAN_NOT_FOUND");

  verifiedReadback = structured(
    await client.callTool({
      name: "inspect_device",
      arguments: { labId, device, view: "vlans" },
    }),
    "inspect_device after apply",
  );
  assert.equal(verifiedReadback.facts.vlanCount, 2);
  assert.match(verifiedReadback.output, new RegExp(`\\b${vlanId}\\b`));
  assert.match(verifiedReadback.output, new RegExp(description));
} finally {
  cleanupResult = await directConsole.rollbackVlan({
    port: consolePort,
    expectedModel,
    vlanId,
  });
  cleanupPersistence = await directConsole.persistVlan({
    port: consolePort,
    expectedModel,
    vlanId,
    expectedExists: false,
    expectedDescription: null,
  });
  if (connected) {
    try {
      finalReadback = structured(
        await client.callTool({
          name: "inspect_device",
          arguments: { labId, device, view: "vlans" },
        }),
        "inspect_device after rollback",
      );
    } catch (error) {
      finalReadback = {
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  await client.close();
}

assert.ok(
  cleanupResult.status === "verified" || cleanupResult.status === "not_needed",
  `cleanup failed: ${JSON.stringify(cleanupResult)}`,
);
assert.equal(cleanupPersistence.status, "verified");
assert.equal(cleanupPersistence.after?.exists, false);
assert.equal(finalReadback?.facts?.vlanCount, 1);
assert.doesNotMatch(finalReadback.output, new RegExp(`\\b${vlanId}\\b`));

const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  device,
  consolePort,
  plan: planResult,
  apply: applyResult,
  replayCheck: replayCheck.structuredContent,
  verifiedReadback: {
    topologyRevision: verifiedReadback.topologyRevision,
    facts: verifiedReadback.facts,
  },
  cleanup: cleanupResult,
  cleanupPersistence,
  finalReadback: {
    topologyRevision: finalReadback.topologyRevision,
    facts: finalReadback.facts,
  },
};
const runtimeDirectory = resolve(serviceRoot, "var", "runtime");
await mkdir(runtimeDirectory, { recursive: true });
const evidencePath = resolve(runtimeDirectory, "configuration-check.json");
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      planId: planResult.planId,
      applyStatus: applyResult.status,
      cleanupStatus: cleanupResult.status,
      cleanupPersistenceStatus: cleanupPersistence.status,
      finalVlanCount: finalReadback.facts.vlanCount,
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
