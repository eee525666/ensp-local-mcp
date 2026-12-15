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
const poolName = "MCP_TEST_POOL";
const desiredPool = {
  poolName,
  network: "198.18.97.0",
  prefixLength: 24,
  subnetMask: "255.255.255.0",
  gateway: "198.18.97.1",
  dnsList: ["198.18.97.53"],
};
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
  { name: "ensp-dhcp-pool-configuration-check", version: "1.0.0" },
  { capabilities: {} },
);

let before;
let beforeSaved;
let plan;
let apply;
let runtimeReadback;
let savedReadback;
let inspectReadback;
let transactionStarted = false;
let cleanupRollback;
let cleanupPersistence;
let finalRunning;
let finalSaved;
let connected = false;

function structured(result, label) {
  if (result.isError) {
    throw new Error(`${label} failed: ${JSON.stringify(result.structuredContent)}`);
  }
  return result.structuredContent;
}

function poolState(observation) {
  return {
    poolName: observation.poolName,
    exists: observation.exists,
    dhcpEnabled: observation.dhcpEnabled,
    network: observation.network,
    prefixLength: observation.prefixLength,
    subnetMask: observation.subnetMask,
    gateway: observation.gateway,
    dnsList: [...observation.dnsList],
    pools: observation.pools.map((pool) => ({
      ...pool,
      dnsList: [...pool.dnsList],
    })),
  };
}

try {
  await client.connect(transport);
  connected = true;

  before = await directConsole.readDhcpPool({
    port: consolePort,
    expectedModel,
    poolName,
  });
  beforeSaved = await directConsole.readSavedDhcpPool({
    port: consolePort,
    expectedModel,
    poolName,
  });
  assert.equal(before.exists, false, `DHCP pool ${poolName} already exists.`);
  assert.equal(beforeSaved.exists, false, `Saved DHCP pool ${poolName} already exists.`);
  assert.equal(before.dhcpEnabled, beforeSaved.dhcpEnabled);
  assert.deepEqual(before.pools, beforeSaved.pools);

  plan = structured(
    await client.callTool({
      name: "plan_change",
      arguments: {
        labId,
        device,
        change: {
          kind: "configure_dhcp_pool",
          operation: "create",
          poolName,
          network: desiredPool.network,
          prefixLength: desiredPool.prefixLength,
          gateway: desiredPool.gateway,
          dnsList: desiredPool.dnsList,
        },
      },
    }),
    "plan_change",
  );
  assert.equal(plan.status, "planned");
  assert.equal(plan.change.kind, "configure_dhcp_pool");
  assert.equal(plan.change.poolName, poolName);
  assert.equal(plan.change.network, desiredPool.network);
  assert.equal(plan.change.gateway, desiredPool.gateway);
  assert.deepEqual(plan.change.dnsList, desiredPool.dnsList);

  transactionStarted = true;
  apply = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: plan.planId },
    }),
    "apply_change",
  );
  assert.equal(apply.status, "verified");
  assert.equal(apply.after.exists, true);
  assert.equal(apply.after.dhcpEnabled, true);
  assert.equal(apply.after.network, desiredPool.network);
  assert.equal(apply.after.gateway, desiredPool.gateway);
  assert.deepEqual(apply.after.dnsList, desiredPool.dnsList);
  assert.equal(apply.transaction.status, "committed");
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

  runtimeReadback = await directConsole.readDhcpPool({
    port: consolePort,
    expectedModel,
    poolName,
  });
  savedReadback = await directConsole.readSavedDhcpPool({
    port: consolePort,
    expectedModel,
    poolName,
  });
  assert.equal(runtimeReadback.exists, true);
  assert.equal(savedReadback.exists, true);
  assert.equal(runtimeReadback.network, desiredPool.network);
  assert.equal(savedReadback.network, desiredPool.network);

  inspectReadback = structured(
    await client.callTool({
      name: "inspect_device",
      arguments: {
        labId,
        device,
        view: "dhcp_pool",
      },
    }),
    "inspect_device(dhcp_pool)",
  );
  const inspectedPool = (inspectReadback.facts?.pools ?? []).find(
    (pool) => pool.name?.toUpperCase() === poolName,
  );
  assert.ok(inspectedPool, "inspect_device did not list MCP_TEST_POOL.");
} finally {
  if (transactionStarted) {
    cleanupRollback = await directConsole.rollbackDhcpPool({
      port: consolePort,
      expectedModel,
      poolName,
      restorePool: null,
      restoreDhcpEnabled: before.dhcpEnabled,
    });
    cleanupPersistence = await directConsole.persistDhcpPool({
      port: consolePort,
      expectedModel,
      poolName,
      expectedPool: null,
      expectedDhcpEnabled: before.dhcpEnabled,
    });
    finalRunning = await directConsole.readDhcpPool({
      port: consolePort,
      expectedModel,
      poolName,
    });
    finalSaved = await directConsole.readSavedDhcpPool({
      port: consolePort,
      expectedModel,
      poolName,
    });
  }
  if (connected) {
    await client.close();
  }
}

assert.notEqual(cleanupRollback?.status, "failed");
assert.equal(cleanupPersistence?.status, "verified");
assert.equal(finalRunning?.exists, false);
assert.equal(finalSaved?.exists, false);
assert.equal(finalRunning?.dhcpEnabled, before.dhcpEnabled);
assert.equal(finalSaved?.dhcpEnabled, before.dhcpEnabled);

const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  device,
  consolePort,
  desiredPool,
  identity: plan.identity,
  before: poolState(before),
  beforeSaved: poolState(beforeSaved),
  plan,
  apply,
  runtimeReadback: poolState(runtimeReadback),
  savedReadback: poolState(savedReadback),
  inspectReadback,
  cleanup: {
    rollback: cleanupRollback,
    persistence: cleanupPersistence,
    finalRunning: poolState(finalRunning),
    finalSaved: poolState(finalSaved),
  },
};
const runtimeDirectory = resolve(serviceRoot, "var", "runtime");
await mkdir(runtimeDirectory, { recursive: true });
const evidencePath = resolve(
  runtimeDirectory,
  "dhcp-pool-configuration-check.json",
);
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      planId: plan.planId,
      applyStatus: apply.status,
      transactionLogPath: apply.transactionLogPath,
      snapshot: apply.snapshot,
      originalDhcpEnabled: before.dhcpEnabled,
      finalRunning: poolState(finalRunning),
      finalSaved: poolState(finalSaved),
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
