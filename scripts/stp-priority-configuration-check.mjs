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
const targetPriority = 4096;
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
  { name: "ensp-stp-priority-configuration-check", version: "1.0.0" },
  { capabilities: {} },
);

let before;
let beforeSaved;
let plan;
let apply;
let runningReadback;
let savedReadback;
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

function priorityState(observation) {
  return {
    priority: observation.priority,
    explicitPriority: observation.explicitPriority,
    discardingPorts: observation.brief?.discardingPorts ?? null,
  };
}

try {
  await client.connect(transport);
  connected = true;

  before = await directConsole.readStpPriority({
    port: consolePort,
    expectedModel,
  });
  beforeSaved = await directConsole.readSavedStpPriority({
    port: consolePort,
    expectedModel,
  });
  assert.equal(before.priority, beforeSaved.priority);
  assert.equal(before.explicitPriority, beforeSaved.explicitPriority);
  assert.notEqual(
    before.priority,
    targetPriority,
    `STP priority is already ${targetPriority}; refusing a no-op acceptance test.`,
  );

  plan = structured(
    await client.callTool({
      name: "plan_change",
      arguments: {
        labId,
        device,
        change: {
          kind: "configure_stp_priority",
          priority: targetPriority,
        },
      },
    }),
    "plan_change",
  );
  assert.equal(plan.status, "planned");
  assert.equal(plan.change.kind, "configure_stp_priority");
  assert.equal(plan.change.priority, targetPriority);
  assert.deepEqual(
    plan.before.priority.brief.discardingPorts,
    before.brief.discardingPorts,
  );

  transactionStarted = true;
  apply = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: plan.planId },
    }),
    "apply_change",
  );
  assert.equal(apply.status, "verified");
  assert.equal(apply.after.priority, targetPriority);
  assert.equal(apply.after.explicitPriority, true);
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

  runningReadback = await directConsole.readStpPriority({
    port: consolePort,
    expectedModel,
  });
  savedReadback = await directConsole.readSavedStpPriority({
    port: consolePort,
    expectedModel,
  });
  assert.equal(runningReadback.priority, targetPriority);
  assert.equal(runningReadback.explicitPriority, true);
  assert.equal(savedReadback.priority, targetPriority);
  assert.equal(savedReadback.explicitPriority, true);
} finally {
  if (transactionStarted) {
    cleanupRollback = await directConsole.rollbackStpPriority({
      port: consolePort,
      expectedModel,
      restore: {
        priority: before.priority,
        explicitPriority: before.explicitPriority,
      },
    });
    cleanupPersistence = await directConsole.persistStpPriority({
      port: consolePort,
      expectedModel,
      expectedPriority: before.priority,
      expectedExplicitPriority: before.explicitPriority,
    });
    finalRunning = await directConsole.readStpPriority({
      port: consolePort,
      expectedModel,
    });
    finalSaved = await directConsole.readSavedStpPriority({
      port: consolePort,
      expectedModel,
    });
  }
  if (connected) {
    await client.close();
  }
}

assert.equal(cleanupPersistence?.status, "verified");
assert.equal(finalRunning?.priority, before.priority);
assert.equal(finalRunning?.explicitPriority, before.explicitPriority);
assert.equal(finalSaved?.priority, before.priority);
assert.equal(finalSaved?.explicitPriority, before.explicitPriority);

const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  device,
  consolePort,
  targetPriority,
  identity: plan.identity,
  before: priorityState(before),
  beforeSaved: {
    priority: beforeSaved.priority,
    explicitPriority: beforeSaved.explicitPriority,
  },
  plan,
  apply,
  runningReadback: priorityState(runningReadback),
  savedReadback: {
    priority: savedReadback.priority,
    explicitPriority: savedReadback.explicitPriority,
  },
  cleanup: {
    rollback: cleanupRollback,
    persistence: cleanupPersistence,
    finalRunning: priorityState(finalRunning),
    finalSaved: {
      priority: finalSaved.priority,
      explicitPriority: finalSaved.explicitPriority,
    },
  },
};
const runtimeDirectory = resolve(serviceRoot, "var", "runtime");
await mkdir(runtimeDirectory, { recursive: true });
const evidencePath = resolve(
  runtimeDirectory,
  "stp-priority-configuration-check.json",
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
      originalPriority: before.priority,
      finalRunning: priorityState(finalRunning),
      finalSaved: {
        priority: finalSaved.priority,
        explicitPriority: finalSaved.explicitPriority,
      },
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
