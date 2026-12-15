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
const target = {
  processId: 99,
  areaId: "0.0.0.0",
  network: "198.18.99.0",
  prefixLength: 24,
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
  { name: "ensp-ospf-and-ping-check", version: "1.0.0" },
  { capabilities: {} },
);

let beforeOspf;
let beforeSavedOspf;
let ping;
let plan;
let apply;
let runningReadback;
let savedReadback;
let transactionStarted = false;
let cleanupRollback;
let cleanupPersistence;
let finalRunningOspf;
let finalSavedOspf;
let connected = false;

function structured(result, label) {
  if (result.isError) {
    throw new Error(`${label} failed: ${JSON.stringify(result.structuredContent)}`);
  }
  return result.structuredContent;
}

function observation(configuration) {
  return {
    processExists: configuration.processIds.includes(target.processId),
    networkExists: configuration.networks.some(
      (network) =>
        network.processId === target.processId &&
        network.areaId === target.areaId &&
        network.network === target.network &&
        network.prefixLength === target.prefixLength,
    ),
  };
}

try {
  await client.connect(transport);
  connected = true;

  ping = structured(
    await client.callTool({
      name: "ping_device",
      arguments: {
        labId,
        device,
        targetIp: "198.18.98.254",
        count: 1,
        timeoutMs: 500,
      },
    }),
    "ping_device",
  );
  assert.equal(typeof ping.reachable, "boolean");
  assert.equal(ping.transmitted, 1);
  assert.match(String(ping.command), /^ping -c 1 -t 500 198\.18\.98\.254$/);

  beforeOspf = await directConsole.readOspfConfiguration({
    port: consolePort,
    expectedModel,
  });
  beforeSavedOspf = await directConsole.readSavedOspfConfiguration({
    port: consolePort,
    expectedModel,
  });
  assert.deepEqual(observation(beforeOspf), {
    processExists: false,
    networkExists: false,
  });
  assert.deepEqual(observation(beforeSavedOspf), {
    processExists: false,
    networkExists: false,
  });

  plan = structured(
    await client.callTool({
      name: "plan_change",
      arguments: {
        labId,
        device,
        change: {
          kind: "configure_ospf_network",
          operation: "add",
          ...target,
        },
      },
    }),
    "plan_change",
  );
  assert.equal(plan.status, "planned");
  assert.equal(plan.change.kind, "configure_ospf_network");
  assert.equal(plan.change.areaId, "0.0.0.0");
  assert.equal(plan.change.wildcard, "0.0.0.255");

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
  assert.equal(apply.after.processExists, true);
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

  runningReadback = await directConsole.readOspfConfiguration({
    port: consolePort,
    expectedModel,
  });
  savedReadback = await directConsole.readSavedOspfConfiguration({
    port: consolePort,
    expectedModel,
  });
  assert.deepEqual(observation(runningReadback), {
    processExists: true,
    networkExists: true,
  });
  assert.deepEqual(observation(savedReadback), {
    processExists: true,
    networkExists: true,
  });
} finally {
  if (transactionStarted) {
    cleanupRollback = await directConsole.rollbackOspfNetwork({
      port: consolePort,
      expectedModel,
      target,
      restoreNetworkExists: false,
      restoreProcessExists: false,
    });
    cleanupPersistence = await directConsole.persistOspfNetwork({
      port: consolePort,
      expectedModel,
      target,
      expectedExists: false,
      expectedProcessExists: false,
    });
    finalRunningOspf = await directConsole.readOspfConfiguration({
      port: consolePort,
      expectedModel,
    });
    finalSavedOspf = await directConsole.readSavedOspfConfiguration({
      port: consolePort,
      expectedModel,
    });
  }
  if (connected) {
    await client.close();
  }
}

assert.equal(cleanupPersistence?.status, "verified");
assert.deepEqual(observation(finalRunningOspf), {
  processExists: false,
  networkExists: false,
});
assert.deepEqual(observation(finalSavedOspf), {
  processExists: false,
  networkExists: false,
});

const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  device,
  consolePort,
  ping,
  target,
  identity: plan.identity,
  beforeOspf,
  beforeSavedOspf,
  plan,
  apply,
  runningReadback,
  savedReadback,
  cleanup: {
    rollback: cleanupRollback,
    persistence: cleanupPersistence,
    finalRunningOspf,
    finalSavedOspf,
  },
};
const runtimeDirectory = resolve(serviceRoot, "var", "runtime");
await mkdir(runtimeDirectory, { recursive: true });
const evidencePath = resolve(runtimeDirectory, "ospf-and-ping-check.json");
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      pingReachable: ping.reachable,
      planId: plan.planId,
      applyStatus: apply.status,
      transactionLogPath: apply.transactionLogPath,
      finalOspf: {
        running: observation(finalRunningOspf),
        saved: observation(finalSavedOspf),
      },
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
