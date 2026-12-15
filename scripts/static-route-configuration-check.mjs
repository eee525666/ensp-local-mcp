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
  destination: "198.18.99.0",
  prefixLength: 24,
  nextHop: "198.18.98.254",
  preference: 100,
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
  { name: "ensp-static-route-configuration-check", version: "1.0.0" },
  { capabilities: {} },
);

let beforeRoutes;
let beforeSavedRoutes;
let transactionStarted = false;
let plan;
let apply;
let runningReadback;
let savedReadback;
let cleanupRollback;
let cleanupPersistence;
let finalRunningRoutes;
let finalSavedRoutes;
let connected = false;

function structured(result, label) {
  if (result.isError) {
    throw new Error(`${label} failed: ${JSON.stringify(result.structuredContent)}`);
  }
  return result.structuredContent;
}

function matchingRoutes(table) {
  return table.routes.filter(
    (route) =>
      route.destination === target.destination &&
      route.prefixLength === target.prefixLength,
  );
}

try {
  beforeRoutes = await directConsole.readStaticRoutes({
    port: consolePort,
    expectedModel,
  });
  assert.deepEqual(
    matchingRoutes(beforeRoutes),
    [],
    `${target.destination}/${target.prefixLength} must not exist before the isolated static-route check.`,
  );
  beforeSavedRoutes = await directConsole.readSavedStaticRoutes({
    port: consolePort,
    expectedModel,
  });
  assert.deepEqual(
    matchingRoutes(beforeSavedRoutes),
    [],
    `Saved configuration must not contain ${target.destination}/${target.prefixLength} before the check.`,
  );

  await client.connect(transport);
  connected = true;
  plan = structured(
    await client.callTool({
      name: "plan_change",
      arguments: {
        labId,
        device,
        change: {
          kind: "configure_static_route",
          operation: "add",
          ...target,
        },
      },
    }),
    "plan_change",
  );
  assert.equal(plan.status, "planned");
  assert.equal(plan.change.kind, "configure_static_route");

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
  assert.equal(apply.after.destination, target.destination);
  assert.equal(apply.after.prefixLength, target.prefixLength);
  assert.equal(apply.after.nextHop, target.nextHop);
  assert.equal(apply.after.effectivePreference, target.preference);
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

  runningReadback = await directConsole.readStaticRoutes({
    port: consolePort,
    expectedModel,
  });
  savedReadback = await directConsole.readSavedStaticRoutes({
    port: consolePort,
    expectedModel,
  });
  assert.equal(
    matchingRoutes(runningReadback).some(
      (route) =>
        route.nextHop === target.nextHop &&
        route.effectivePreference === target.preference,
    ),
    true,
  );
  assert.equal(
    matchingRoutes(savedReadback).some(
      (route) =>
        route.nextHop === target.nextHop &&
        route.effectivePreference === target.preference,
    ),
    true,
  );
} finally {
  if (transactionStarted) {
    cleanupRollback = await directConsole.rollbackStaticRoute({
      port: consolePort,
      expectedModel,
      route: target,
      restoreExists: false,
    });
    cleanupPersistence = await directConsole.persistStaticRoute({
      port: consolePort,
      expectedModel,
      expectedExists: false,
      route: target,
    });
    finalRunningRoutes = await directConsole.readStaticRoutes({
      port: consolePort,
      expectedModel,
    });
    finalSavedRoutes = await directConsole.readSavedStaticRoutes({
      port: consolePort,
      expectedModel,
    });
  }
  if (connected) {
    await client.close();
  }
}

assert.equal(cleanupPersistence?.status, "verified");
assert.equal(matchingRoutes(finalRunningRoutes).length, 0);
assert.equal(matchingRoutes(finalSavedRoutes).length, 0);

const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  device,
  consolePort,
  target,
  identity: plan.identity,
  beforeRoutes,
  beforeSavedRoutes,
  plan,
  apply,
  runningReadback,
  savedReadback,
  cleanup: {
    rollback: cleanupRollback,
    persistence: cleanupPersistence,
    finalRunningRoutes,
    finalSavedRoutes,
  },
};
const runtimeDirectory = resolve(serviceRoot, "var", "runtime");
await mkdir(runtimeDirectory, { recursive: true });
const evidencePath = resolve(runtimeDirectory, "static-route-configuration-check.json");
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      planId: plan.planId,
      applyStatus: apply.status,
      transactionLogPath: apply.transactionLogPath,
      finalRouteCount: matchingRoutes(finalRunningRoutes).length,
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
