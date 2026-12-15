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
const vlanId = 998;
const ipAddress = "198.18.98.1";
const prefixLength = 24;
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
  { name: "ensp-vlanif-configuration-check", version: "1.0.0" },
  { capabilities: {} },
);

let beforeVlan;
let beforeVlanif;
let beforeSavedVlanif;
let beforeIpInterfaces;
let prerequisiteApply;
let prerequisitePersistence;
let prerequisiteCreated = false;
let transactionStarted = false;
let plan;
let apply;
let runningReadback;
let savedReadback;
let cleanupRollback;
let cleanupPersistence;
let cleanupVlanRollback;
let cleanupVlanPersistence;
let finalRunningReadback;
let finalSavedReadback;
let finalVlan;
let connected = false;

function structured(result, label) {
  if (result.isError) {
    throw new Error(`${label} failed: ${JSON.stringify(result.structuredContent)}`);
  }
  return result.structuredContent;
}

try {
  beforeVlan = await directConsole.readVlan({
    port: consolePort,
    expectedModel,
    vlanId,
  });
  assert.equal(
    beforeVlan.exists,
    false,
    `VLAN ${vlanId} must not exist before the isolated Vlanif check.`,
  );
  beforeVlanif = await directConsole.readVlanifIp({
    port: consolePort,
    expectedModel,
    vlanId,
  });
  assert.equal(
    beforeVlanif.exists,
    false,
    `Vlanif${vlanId} must not exist before the isolated Vlanif check.`,
  );
  beforeSavedVlanif = await directConsole.readSavedVlanifIp({
    port: consolePort,
    expectedModel,
    vlanId,
  });
  assert.equal(
    beforeSavedVlanif.exists,
    false,
    `Saved configuration must not contain Vlanif${vlanId} before the check.`,
  );
  beforeIpInterfaces = await directConsole.readIpInterfaces({
    port: consolePort,
    expectedModel,
  });

  prerequisiteApply = await directConsole.applyVlan({
    port: consolePort,
    expectedModel,
    vlanId,
    description: "VLANIF-TEST",
  });
  assert.equal(prerequisiteApply.status, "verified");
  prerequisiteCreated = true;
  prerequisitePersistence = await directConsole.persistVlan({
    port: consolePort,
    expectedModel,
    vlanId,
    expectedExists: true,
    expectedDescription: "VLANIF-TEST",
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
          kind: "configure_vlanif_ip",
          vlanId,
          ipAddress,
          prefixLength,
        },
      },
    }),
    "plan_change",
  );
  assert.equal(plan.status, "planned");
  assert.equal(plan.change.kind, "configure_vlanif_ip");

  transactionStarted = true;
  apply = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: plan.planId },
    }),
    "apply_change",
  );
  assert.equal(apply.status, "verified");
  assert.equal(apply.transaction.status, "committed");
  assert.equal(apply.after.ipAddress, ipAddress);
  assert.equal(apply.after.prefixLength, prefixLength);
  assert.match(String(apply.transactionLogPath ?? ""), /var[\\/]transactions/);
  assert.deepEqual(
    apply.transaction.stages.map((stage) => `${stage.stage}:${stage.status}`),
    [
      "precheck:succeeded",
      "snapshot:succeeded",
      "apply:succeeded",
      "readback:succeeded",
      "save:succeeded",
      "final_verify:succeeded",
    ],
  );

  runningReadback = await directConsole.readVlanifIp({
    port: consolePort,
    expectedModel,
    vlanId,
  });
  savedReadback = await directConsole.readSavedVlanifIp({
    port: consolePort,
    expectedModel,
    vlanId,
  });
  assert.equal(runningReadback.ipAddress, ipAddress);
  assert.equal(runningReadback.prefixLength, prefixLength);
  assert.equal(savedReadback.ipAddress, ipAddress);
  assert.equal(savedReadback.prefixLength, prefixLength);
} finally {
  if (transactionStarted) {
    cleanupRollback = await directConsole.rollbackVlanifIp({
      port: consolePort,
      expectedModel,
      vlanId,
      restore: { exists: beforeVlanif.exists },
    });
    cleanupPersistence = await directConsole.persistVlanifIp({
      port: consolePort,
      expectedModel,
      vlanId,
      expectedExists: beforeVlanif.exists,
      expectedIpAddress: null,
      expectedPrefixLength: null,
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
  if (transactionStarted) {
    finalRunningReadback = await directConsole.readVlanifIp({
      port: consolePort,
      expectedModel,
      vlanId,
    });
    finalSavedReadback = await directConsole.readSavedVlanifIp({
      port: consolePort,
      expectedModel,
      vlanId,
    });
  }
  if (prerequisiteCreated) {
    finalVlan = await directConsole.readVlan({
      port: consolePort,
      expectedModel,
      vlanId,
    });
  }
  if (connected) {
    await client.close();
  }
}

assert.equal(cleanupPersistence?.status, "verified");
assert.equal(cleanupVlanPersistence?.status, "verified");
assert.equal(finalRunningReadback?.exists, beforeVlanif.exists);
assert.equal(finalRunningReadback?.ipAddress, null);
assert.equal(finalSavedReadback?.exists, beforeVlanif.exists);
assert.equal(finalSavedReadback?.ipAddress, null);
assert.equal(finalVlan?.exists, false);

const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  device,
  consolePort,
  vlanId,
  ipAddress,
  prefixLength,
  identity: plan.identity,
  beforeVlan,
  beforeVlanif,
  beforeSavedVlanif,
  beforeIpInterfaces,
  prerequisiteApply,
  prerequisitePersistence,
  plan,
  apply,
  runningReadback,
  savedReadback,
  cleanup: {
    rollback: cleanupRollback,
    persistence: cleanupPersistence,
    vlanRollback: cleanupVlanRollback,
    vlanPersistence: cleanupVlanPersistence,
    finalRunningReadback,
    finalSavedReadback,
    finalVlan,
  },
};
const runtimeDirectory = resolve(serviceRoot, "var", "runtime");
await mkdir(runtimeDirectory, { recursive: true });
const evidencePath = resolve(runtimeDirectory, "vlanif-configuration-check.json");
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      planId: plan.planId,
      applyStatus: apply.status,
      transactionLogPath: apply.transactionLogPath,
      finalVlanif: finalRunningReadback,
      finalVlanExists: finalVlan.exists,
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
