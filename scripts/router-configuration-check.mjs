import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { HuaweiConsoleClient } from "../dist/src/console.js";
import { createMcpServerEnvironment } from "../dist/src/runtime-environment.js";

const serviceRoot = resolve(import.meta.dirname, "..");
const labId = "campus-lifecycle-test";
const deviceName = "core01";
const expectedRouterModel = "AR2220";
const pingTarget = "198.18.98.254";
const staticRouteTarget = {
  destination: "198.18.99.0",
  prefixLength: 24,
  nextHop: "198.18.98.254",
  preference: 100,
};
const ospfTarget = {
  processId: 99,
  areaId: "0.0.0.0",
  network: "198.18.99.0",
  prefixLength: 24,
};
const dhcpPoolName = "MCP_ROUTER_TEST_POOL";
const dhcpPoolTarget = {
  poolName: dhcpPoolName,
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
  { name: "ensp-router-configuration-check", version: "1.0.0" },
  { capabilities: {} },
);

const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  deviceName,
  expectedRouterModel,
  device: null,
  consolePort: null,
  expectedModel: null,
  readOnly: null,
  staticRoute: null,
  ospf: null,
  dhcpPool: null,
  cleanup: {},
  cleanupErrors: [],
  failure: null,
};
const cleanupTasks = [];
let primaryError = null;
let connected = false;

function structured(result, label) {
  if (result.isError) {
    throw new Error(`${label} failed: ${JSON.stringify(result.structuredContent)}`);
  }
  return result.structuredContent;
}

function consoleInput() {
  return {
    port: evidence.consolePort,
    expectedModel: evidence.expectedModel,
  };
}

function assertCommitted(apply, label) {
  assert.equal(apply.status, "verified", `${label} did not reach verified.`);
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
    `${label} did not complete all six transaction stages.`,
  );
}

function staticRouteRows(table) {
  return table.routes.filter(
    (route) =>
      route.destination === staticRouteTarget.destination &&
      route.prefixLength === staticRouteTarget.prefixLength,
  );
}

function exactStaticRoute(table) {
  return staticRouteRows(table).find(
    (route) =>
      route.nextHop === staticRouteTarget.nextHop &&
      route.effectivePreference === staticRouteTarget.preference,
  );
}

function ospfState(configuration) {
  return {
    processExists: configuration.processIds.includes(ospfTarget.processId),
    networkExists: configuration.networks.some(
      (network) =>
        network.processId === ospfTarget.processId &&
        network.areaId === ospfTarget.areaId &&
        network.network === ospfTarget.network &&
        network.prefixLength === ospfTarget.prefixLength,
    ),
  };
}

function dhcpState(observation) {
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

async function cleanupStaticRoute(before) {
  const running = await directConsole.readStaticRoutes(consoleInput());
  const saved = await directConsole.readSavedStaticRoutes(consoleInput());
  const details = {
    rollback: null,
    persistence: null,
    finalRunning: running,
    finalSaved: saved,
  };
  evidence.cleanup.staticRoute = details;
  const needsCleanup =
    exactStaticRoute(running) !== undefined ||
    exactStaticRoute(saved) !== undefined;
  if (!needsCleanup) {
    return details;
  }
  details.rollback = await directConsole.rollbackStaticRoute({
    ...consoleInput(),
    route: staticRouteTarget,
    restoreExists: before.exists,
  });
  details.persistence = await directConsole.persistStaticRoute({
    ...consoleInput(),
    expectedExists: before.exists,
    route: before.route,
  });
  details.finalRunning = await directConsole.readStaticRoutes(consoleInput());
  details.finalSaved = await directConsole.readSavedStaticRoutes(consoleInput());
  assert.equal(exactStaticRoute(details.finalRunning), undefined);
  assert.equal(exactStaticRoute(details.finalSaved), undefined);
  return details;
}

async function cleanupOspf(before) {
  const running = await directConsole.readOspfConfiguration(consoleInput());
  const saved = await directConsole.readSavedOspfConfiguration(consoleInput());
  const details = {
    rollback: null,
    persistence: null,
    finalRunning: running,
    finalSaved: saved,
  };
  evidence.cleanup.ospf = details;
  const currentState = ospfState(running);
  const savedState = ospfState(saved);
  const needsCleanup =
    currentState.processExists ||
    currentState.networkExists ||
    savedState.processExists ||
    savedState.networkExists;
  if (!needsCleanup) {
    return details;
  }
  details.rollback = await directConsole.rollbackOspfNetwork({
    ...consoleInput(),
    target: ospfTarget,
    restoreNetworkExists: before.networkExists,
    restoreProcessExists: before.processExists,
  });
  details.persistence = await directConsole.persistOspfNetwork({
    ...consoleInput(),
    target: ospfTarget,
    expectedExists: before.networkExists,
    expectedProcessExists: before.processExists,
  });
  details.finalRunning = await directConsole.readOspfConfiguration(consoleInput());
  details.finalSaved = await directConsole.readSavedOspfConfiguration(consoleInput());
  assert.deepEqual(ospfState(details.finalRunning), before);
  assert.deepEqual(ospfState(details.finalSaved), before);
  return details;
}

async function cleanupDhcpPool(before) {
  const running = await directConsole.readDhcpPool({
    ...consoleInput(),
    poolName: dhcpPoolName,
  });
  const saved = await directConsole.readSavedDhcpPool({
    ...consoleInput(),
    poolName: dhcpPoolName,
  });
  const details = {
    rollback: null,
    persistence: null,
    finalRunning: running,
    finalSaved: saved,
  };
  evidence.cleanup.dhcpPool = details;
  const needsCleanup =
    running.exists ||
    saved.exists ||
    running.dhcpEnabled !== before.dhcpEnabled ||
    saved.dhcpEnabled !== before.dhcpEnabled;
  if (!needsCleanup) {
    return details;
  }
  details.rollback = await directConsole.rollbackDhcpPool({
    ...consoleInput(),
    poolName: dhcpPoolName,
    restorePool: before.pool,
    restoreDhcpEnabled: before.dhcpEnabled,
  });
  details.persistence = await directConsole.persistDhcpPool({
    ...consoleInput(),
    poolName: dhcpPoolName,
    expectedPool: before.pool,
    expectedDhcpEnabled: before.dhcpEnabled,
  });
  details.finalRunning = await directConsole.readDhcpPool({
    ...consoleInput(),
    poolName: dhcpPoolName,
  });
  details.finalSaved = await directConsole.readSavedDhcpPool({
    ...consoleInput(),
    poolName: dhcpPoolName,
  });
  assert.equal(details.finalRunning.exists, before.exists);
  assert.equal(details.finalSaved.exists, before.exists);
  assert.equal(details.finalRunning.dhcpEnabled, before.dhcpEnabled);
  assert.equal(details.finalSaved.dhcpEnabled, before.dhcpEnabled);
  return details;
}

try {
  await client.connect(transport);
  connected = true;

  const deviceDetail = structured(
    await client.callTool({
      name: "get_device",
      arguments: {
        labId,
        device: deviceName,
      },
    }),
    "get_device",
  );
  assert.equal(deviceDetail.device.name, deviceName);
  assert.equal(deviceDetail.device.model, expectedRouterModel);
  assert.notEqual(deviceDetail.device.consolePort, null);
  evidence.device = deviceDetail.device;
  evidence.consolePort = deviceDetail.device.consolePort;
  evidence.expectedModel = deviceDetail.device.model;

  const inspectResults = {};
  for (const view of ["routes", "arp", "dhcp_pool", "save_status"]) {
    inspectResults[view] = structured(
      await client.callTool({
        name: "inspect_device",
        arguments: {
          labId,
          device: deviceName,
          view,
        },
      }),
      `inspect_device(${view})`,
    );
  }
  assert.equal(typeof inspectResults.save_status.facts.inSync, "boolean");

  const ping = structured(
    await client.callTool({
      name: "ping_device",
      arguments: {
        labId,
        device: deviceName,
        targetIp: pingTarget,
        count: 1,
        timeoutMs: 500,
      },
    }),
    "ping_device",
  );
  assert.equal(typeof ping.reachable, "boolean");
  assert.equal(ping.transmitted, 1);
  assert.match(String(ping.command), /^ping -c 1 -t 500 198\.18\.98\.254$/);
  evidence.readOnly = {
    inspect: inspectResults,
    ping,
  };

  const beforeRoutes = await directConsole.readStaticRoutes(consoleInput());
  const beforeSavedRoutes = await directConsole.readSavedStaticRoutes(
    consoleInput(),
  );
  assert.equal(exactStaticRoute(beforeRoutes), undefined);
  assert.equal(exactStaticRoute(beforeSavedRoutes), undefined);
  const routeBaseline = { exists: false, route: staticRouteTarget };
  cleanupTasks.push({
    name: "staticRoute",
    run: () => cleanupStaticRoute(routeBaseline),
  });

  const staticPlan = structured(
    await client.callTool({
      name: "plan_change",
      arguments: {
        labId,
        device: deviceName,
        change: {
          kind: "configure_static_route",
          operation: "add",
          ...staticRouteTarget,
        },
      },
    }),
    "plan_change(staticRoute)",
  );
  assert.equal(staticPlan.device.model, expectedRouterModel);
  const staticApply = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: staticPlan.planId },
    }),
    "apply_change(staticRoute)",
  );
  assertCommitted(staticApply, "static route");
  const staticRunning = await directConsole.readStaticRoutes(consoleInput());
  const staticSaved = await directConsole.readSavedStaticRoutes(consoleInput());
  assert.notEqual(exactStaticRoute(staticRunning), undefined);
  assert.notEqual(exactStaticRoute(staticSaved), undefined);
  evidence.staticRoute = {
    before: beforeRoutes,
    beforeSaved: beforeSavedRoutes,
    plan: staticPlan,
    apply: staticApply,
    runningReadback: staticRunning,
    savedReadback: staticSaved,
  };

  const beforeOspf = ospfState(
    await directConsole.readOspfConfiguration(consoleInput()),
  );
  const beforeSavedOspf = ospfState(
    await directConsole.readSavedOspfConfiguration(consoleInput()),
  );
  assert.deepEqual(beforeOspf, {
    processExists: false,
    networkExists: false,
  });
  assert.deepEqual(beforeSavedOspf, beforeOspf);
  cleanupTasks.push({
    name: "ospf",
    run: () => cleanupOspf(beforeOspf),
  });

  const ospfPlan = structured(
    await client.callTool({
      name: "plan_change",
      arguments: {
        labId,
        device: deviceName,
        change: {
          kind: "configure_ospf_network",
          operation: "add",
          ...ospfTarget,
        },
      },
    }),
    "plan_change(ospf)",
  );
  assert.equal(ospfPlan.device.model, expectedRouterModel);
  const ospfApply = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: ospfPlan.planId },
    }),
    "apply_change(ospf)",
  );
  assertCommitted(ospfApply, "OSPF");
  const ospfRunning = ospfState(
    await directConsole.readOspfConfiguration(consoleInput()),
  );
  const ospfSaved = ospfState(
    await directConsole.readSavedOspfConfiguration(consoleInput()),
  );
  assert.deepEqual(ospfRunning, {
    processExists: true,
    networkExists: true,
  });
  assert.deepEqual(ospfSaved, ospfRunning);
  evidence.ospf = {
    before: beforeOspf,
    beforeSaved: beforeSavedOspf,
    plan: ospfPlan,
    apply: ospfApply,
    runningReadback: ospfRunning,
    savedReadback: ospfSaved,
  };

  const beforeDhcp = await directConsole.readDhcpPool({
    ...consoleInput(),
    poolName: dhcpPoolName,
  });
  const beforeSavedDhcp = await directConsole.readSavedDhcpPool({
    ...consoleInput(),
    poolName: dhcpPoolName,
  });
  assert.equal(beforeDhcp.exists, false);
  assert.equal(beforeSavedDhcp.exists, false);
  assert.equal(beforeDhcp.dhcpEnabled, beforeSavedDhcp.dhcpEnabled);
  assert.deepEqual(beforeDhcp.pools, beforeSavedDhcp.pools);
  const existingPool = beforeDhcp.pools.find(
    (pool) => pool.poolName.toLowerCase() === dhcpPoolName.toLowerCase(),
  );
  assert.equal(existingPool, undefined);
  cleanupTasks.push({
    name: "dhcpPool",
    run: () =>
      cleanupDhcpPool({
        exists: false,
        pool: null,
        dhcpEnabled: beforeDhcp.dhcpEnabled,
      }),
  });

  const dhcpPlan = structured(
    await client.callTool({
      name: "plan_change",
      arguments: {
        labId,
        device: deviceName,
        change: {
          kind: "configure_dhcp_pool",
          operation: "create",
          poolName: dhcpPoolTarget.poolName,
          network: dhcpPoolTarget.network,
          prefixLength: dhcpPoolTarget.prefixLength,
          gateway: dhcpPoolTarget.gateway,
          dnsList: dhcpPoolTarget.dnsList,
        },
      },
    }),
    "plan_change(dhcpPool)",
  );
  assert.equal(dhcpPlan.device.model, expectedRouterModel);
  const dhcpApply = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: dhcpPlan.planId },
    }),
    "apply_change(dhcpPool)",
  );
  assertCommitted(dhcpApply, "DHCP pool");
  const dhcpRunning = await directConsole.readDhcpPool({
    ...consoleInput(),
    poolName: dhcpPoolName,
  });
  const dhcpSaved = await directConsole.readSavedDhcpPool({
    ...consoleInput(),
    poolName: dhcpPoolName,
  });
  assert.equal(dhcpRunning.exists, true);
  assert.equal(dhcpSaved.exists, true);
  assert.equal(dhcpRunning.network, dhcpPoolTarget.network);
  assert.equal(dhcpSaved.network, dhcpPoolTarget.network);
  const inspectAfterDhcp = structured(
    await client.callTool({
      name: "inspect_device",
      arguments: {
        labId,
        device: deviceName,
        view: "dhcp_pool",
      },
    }),
    "inspect_device(dhcp_pool after create)",
  );
  evidence.dhcpPool = {
    before: dhcpState(beforeDhcp),
    beforeSaved: dhcpState(beforeSavedDhcp),
    plan: dhcpPlan,
    apply: dhcpApply,
    runningReadback: dhcpState(dhcpRunning),
    savedReadback: dhcpState(dhcpSaved),
    inspectAfterCreate: inspectAfterDhcp,
  };
} catch (error) {
  primaryError = error;
  evidence.failure = {
    name: error instanceof Error ? error.name : "Error",
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : null,
  };
} finally {
  for (const task of cleanupTasks.reverse()) {
    try {
      evidence.cleanup[task.name] = await task.run();
    } catch (error) {
      evidence.cleanupErrors.push({
        task: task.name,
        name: error instanceof Error ? error.name : "Error",
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : null,
      });
    }
  }
  if (connected) {
    await client.close();
  }
}

evidence.checkedAt = new Date().toISOString();
const runtimeDirectory = resolve(serviceRoot, "var", "runtime");
await mkdir(runtimeDirectory, { recursive: true });
const evidencePath = resolve(runtimeDirectory, "router-configuration-check.json");
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");

if (primaryError !== null) {
  throw primaryError;
}
if (evidence.cleanupErrors.length > 0) {
  throw new Error(
    `Router cleanup failed: ${JSON.stringify(evidence.cleanupErrors)}`,
  );
}

process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      device: evidence.device,
      consolePort: evidence.consolePort,
      pingReachable: evidence.readOnly.ping.reachable,
      staticRoute: {
        planId: evidence.staticRoute.plan.planId,
        applyStatus: evidence.staticRoute.apply.status,
        transactionLogPath: evidence.staticRoute.apply.transactionLogPath,
      },
      ospf: {
        planId: evidence.ospf.plan.planId,
        applyStatus: evidence.ospf.apply.status,
        transactionLogPath: evidence.ospf.apply.transactionLogPath,
      },
      dhcpPool: {
        planId: evidence.dhcpPool.plan.planId,
        applyStatus: evidence.dhcpPool.apply.status,
        transactionLogPath: evidence.dhcpPool.apply.transactionLogPath,
      },
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
