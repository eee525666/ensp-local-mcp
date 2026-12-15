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
  process.env.ENSP_TRUNK_TEST_INTERFACE?.trim() ||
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
  { name: "ensp-trunk-configuration-check", version: "1.0.0" },
  { capabilities: {} },
);

let beforeInterface;
let beforeVlan;
let prerequisiteApply;
let prerequisitePersistence;
let prerequisiteCreated = false;
let trunkChangeStarted = false;
let plan;
let apply;
let readback;
let cleanupRollback;
let cleanupPersistence;
let cleanupVlanRollback;
let cleanupVlanPersistence;
let finalReadback;
let connected = false;

function structured(result, label) {
  if (result.isError) {
    throw new Error(`${label} failed: ${JSON.stringify(result.structuredContent)}`);
  }
  return result.structuredContent;
}

try {
  beforeInterface = await directConsole.readTrunkVlan({
    port: consolePort,
    expectedModel,
    interfaceName,
  });
  assert.equal(beforeInterface.exists, true);
  if (
    beforeInterface.linkType !== "trunk" ||
    beforeInterface.allowsAll
  ) {
    throw new Error(
      `${interfaceName} must already be trunk with a finite allow list. ` +
        "This check never changes interface mode or an unrestricted allow list.",
    );
  }
  assert.equal(beforeInterface.allowedVlans.includes(vlanId), false);

  beforeVlan = await directConsole.readVlan({
    port: consolePort,
    expectedModel,
    vlanId,
  });
  assert.equal(beforeVlan.exists, false);
  prerequisiteApply = await directConsole.applyVlan({
    port: consolePort,
    expectedModel,
    vlanId,
    description: "TRUNK-TEST",
  });
  assert.equal(prerequisiteApply.status, "verified");
  prerequisiteCreated = true;
  prerequisitePersistence = await directConsole.persistVlan({
    port: consolePort,
    expectedModel,
    vlanId,
    expectedExists: true,
    expectedDescription: "TRUNK-TEST",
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
          kind: "allow_trunk_vlans",
          interfaceName,
          operation: "add",
          vlanIds: [vlanId],
        },
      },
    }),
    "plan_change",
  );
  assert.equal(plan.status, "planned");
  assert.equal(plan.change.kind, "allow_trunk_vlans");

  trunkChangeStarted = true;
  apply = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: plan.planId },
    }),
    "apply_change",
  );
  assert.equal(apply.status, "verified");
  assert.equal(apply.transaction.status, "committed");
  assert.equal(apply.verification.allowedVlans.includes(vlanId), true);
  assert.match(String(apply.transactionLogPath ?? ""), /var[\\/]transactions/);

  readback = await directConsole.readTrunkVlan({
    port: consolePort,
    expectedModel,
    interfaceName,
  });
  assert.equal(readback.linkType, "trunk");
  assert.equal(readback.allowedVlans.includes(vlanId), true);
} finally {
  if (beforeInterface && trunkChangeStarted) {
    cleanupRollback = await directConsole.rollbackTrunkVlan({
      port: consolePort,
      expectedModel,
      interfaceName,
      restore: {
        allowedVlans: beforeInterface.allowedVlans,
        allowsAll: beforeInterface.allowsAll,
        explicitAllowedConfig: beforeInterface.explicitAllowedConfig,
      },
    });
    cleanupPersistence = await directConsole.persistTrunkVlan({
      port: consolePort,
      expectedModel,
      interfaceName,
      expectedVlanIds: beforeInterface.allowedVlans,
      expectedAllowsAll: false,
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
  if (beforeInterface && trunkChangeStarted) {
    finalReadback = await directConsole.readTrunkVlan({
      port: consolePort,
      expectedModel,
      interfaceName,
    });
  }
  if (connected) {
    await client.close();
  }
}

assert.equal(cleanupPersistence?.status, "verified");
assert.equal(cleanupVlanPersistence?.status, "verified");
assert.deepEqual(
  finalReadback?.allowedVlans,
  beforeInterface.allowedVlans,
);

const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  device,
  consolePort,
  interfaceName,
  vlanId,
  identity: plan.identity,
  beforeInterface,
  beforeVlan,
  prerequisiteApply,
  prerequisitePersistence,
  plan,
  apply,
  readback,
  cleanup: {
    rollback: cleanupRollback,
    persistence: cleanupPersistence,
    vlanRollback: cleanupVlanRollback,
    vlanPersistence: cleanupVlanPersistence,
    finalReadback,
  },
};
const runtimeDirectory = resolve(serviceRoot, "var", "runtime");
await mkdir(runtimeDirectory, { recursive: true });
const evidencePath = resolve(runtimeDirectory, "trunk-configuration-check.json");
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      planId: plan.planId,
      applyStatus: apply.status,
      transactionLogPath: apply.transactionLogPath,
      finalAllowedVlans: finalReadback.allowedVlans,
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
