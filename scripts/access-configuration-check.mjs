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
const interfaceName =
  process.env.ENSP_ACCESS_TEST_INTERFACE?.trim() ||
  "GigabitEthernet0/0/24";
const vlanId = 998;
const directConsole = new HuaweiConsoleClient();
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
  { name: "ensp-access-configuration-check", version: "1.0.0" },
  { capabilities: {} },
);
let connected = false;
let beforeInterface;
let prerequisiteApply;
let prerequisitePersistence;
let prerequisiteCreated = false;
let plan;
let apply;
let readback;
let cleanupRollback;
let cleanupAccessPersistence;
let cleanupVlanRollback;
let cleanupVlanPersistence;
let finalReadback;

function structured(result, label) {
  if (result.isError) {
    throw new Error(`${label} failed: ${JSON.stringify(result.structuredContent)}`);
  }
  return result.structuredContent;
}

try {
  beforeInterface = await directConsole.readAccessVlan({
    port: consolePort,
    expectedModel,
    interfaceName,
  });
  assert.equal(beforeInterface.exists, true);
  if (beforeInterface.linkType !== "access") {
    throw new Error(
      `${interfaceName} is ${beforeInterface.linkType ?? "unknown"}, not access. ` +
        "This check never changes interface mode; select an already access-mode " +
        "test port with ENSP_ACCESS_TEST_INTERFACE and rerun.",
    );
  }
  assert.notEqual(beforeInterface.accessVlan, vlanId);

  const existingVlan = await directConsole.readVlan({
    port: consolePort,
    expectedModel,
    vlanId,
  });
  assert.equal(existingVlan.exists, false);
  prerequisiteApply = await directConsole.applyVlan({
    port: consolePort,
    expectedModel,
    vlanId,
    description: "ACCESS-TEST",
  });
  assert.equal(prerequisiteApply.status, "verified");
  prerequisiteCreated = true;
  prerequisitePersistence = await directConsole.persistVlan({
    port: consolePort,
    expectedModel,
    vlanId,
    expectedExists: true,
    expectedDescription: "ACCESS-TEST",
  });
  assert.equal(prerequisitePersistence.status, "verified");

  await client.connect(transport);
  connected = true;
  plan = structured(
    await client.callTool({
      name: "plan_change",
      arguments: {
        labId,
        device,
        change: {
          kind: "assign_access_vlan",
          interfaceName,
          vlanId,
        },
      },
    }),
    "plan_change",
  );
  assert.equal(plan.status, "planned");
  assert.equal(plan.change.kind, "assign_access_vlan");
  assert.equal(plan.before.interface.accessVlan, beforeInterface.accessVlan);

  apply = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: plan.planId },
    }),
    "apply_change",
  );
  assert.equal(apply.status, "verified");
  assert.equal(apply.transaction.status, "committed");
  assert.equal(apply.verification.accessVlan, vlanId);
  assert.match(String(apply.transactionLogPath ?? ""), /var[\\/]transactions/);

  readback = await directConsole.readAccessVlan({
    port: consolePort,
    expectedModel,
    interfaceName,
  });
  assert.equal(readback.linkType, "access");
  assert.equal(readback.accessVlan, vlanId);
} finally {
  if (beforeInterface) {
    cleanupRollback = await directConsole.rollbackAccessVlan({
      port: consolePort,
      expectedModel,
      interfaceName,
      restore: beforeInterface,
    });
    cleanupAccessPersistence = await directConsole.persistAccessVlan({
      port: consolePort,
      expectedModel,
      interfaceName,
      expectedVlan: beforeInterface.accessVlan ?? 1,
    });
  }
  if (prerequisiteCreated) {
    cleanupVlanRollback = await directConsole.rollbackVlan({
      port: consolePort,
      expectedModel,
      vlanId,
    });
    cleanupVlanPersistence = await directConsole.persistVlan({
      port: consolePort,
      expectedModel,
      vlanId,
      expectedExists: false,
      expectedDescription: null,
    });
  }
  if (beforeInterface) {
    finalReadback = await directConsole.readAccessVlan({
      port: consolePort,
      expectedModel,
      interfaceName,
    });
  }
  if (connected) {
    await client.close();
  }
}

assert.equal(cleanupAccessPersistence?.status, "verified");
assert.equal(cleanupVlanPersistence?.status, "verified");
assert.equal(finalReadback?.accessVlan, beforeInterface.accessVlan);

const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  device,
  consolePort,
  interfaceName,
  vlanId,
  identity: plan.identity,
  beforeInterface,
  prerequisiteApply,
  prerequisitePersistence,
  plan,
  apply,
  readback,
  cleanup: {
    rollback: cleanupRollback,
    accessPersistence: cleanupAccessPersistence,
    vlanRollback: cleanupVlanRollback,
    vlanPersistence: cleanupVlanPersistence,
    finalReadback,
  },
};
const runtimeDirectory = resolve(serviceRoot, "var", "runtime");
await mkdir(runtimeDirectory, { recursive: true });
const evidencePath = resolve(runtimeDirectory, "access-configuration-check.json");
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      planId: plan.planId,
      applyStatus: apply.status,
      transactionLogPath: apply.transactionLogPath,
      finalAccessVlan: finalReadback.accessVlan,
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
