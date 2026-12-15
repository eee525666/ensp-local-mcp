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
const sourceNetwork = {
  network: "198.18.88.0",
  prefixLength: 24,
};
const insideIp = "198.18.89.10";
const insidePort = 80;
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
  { name: "ensp-nat-configuration-check", version: "1.0.0" },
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
  interfaceName: null,
  interfaceHadAssignedAddress: null,
  aclNumber: null,
  natServerGlobalIp: null,
  natServerTarget: null,
  readOnly: null,
  natOutbound: null,
  natServer: null,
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

async function inspect(view, device = deviceName) {
  return structured(
    await client.callTool({
      name: "inspect_device",
      arguments: {
        labId,
        device,
        view,
      },
    }),
    `inspect_device(${view})`,
  );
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

function exactOutbound(facts, interfaceName, aclNumber) {
  return facts.outboundEntries.find(
    (entry) =>
      entry.interfaceName === interfaceName &&
      entry.aclNumber === aclNumber &&
      entry.mode === "easy_ip",
  );
}

function exactAcl(facts, aclNumber) {
  return facts.acls.find((entry) => entry.aclNumber === aclNumber);
}

function sameNatServer(left, right) {
  return (
    left.interfaceName === right.interfaceName &&
    left.protocol === right.protocol &&
    left.globalAddress === right.globalAddress &&
    left.globalPort === right.globalPort &&
    left.insideIp === right.insideIp &&
    left.insidePort === right.insidePort
  );
}

function exactNatServer(facts, target) {
  return facts.serverEntries.find((entry) => sameNatServer(entry, target));
}

function compactNat(facts) {
  return {
    outboundCount: facts.outboundCount,
    serverCount: facts.serverCount,
    outboundEntries: facts.outboundEntries,
    serverEntries: facts.serverEntries,
  };
}

function compactAcl(facts) {
  return {
    aclCount: facts.aclCount,
    acls: facts.acls,
  };
}

async function cleanupNatOutbound(input) {
  const details = {
    rollback: null,
    persistence: null,
    finalRunning: null,
    finalSaved: null,
    finalNat: null,
    finalAcl: null,
    finalSaveStatus: null,
  };
  evidence.cleanup.natOutbound = details;
  const running = await directConsole.readNatOutbound({
    ...consoleInput(),
    interfaceName: input.interfaceName,
  });
  const saved = await directConsole.readSavedNatOutbound({
    ...consoleInput(),
    interfaceName: input.interfaceName,
  });
  const acl = await inspect("acl");
  const needsCleanup =
    running.exists ||
    saved.exists ||
    exactAcl(acl.facts, input.aclNumber) !== undefined;
  if (!needsCleanup) {
    details.finalRunning = running;
    details.finalSaved = saved;
    details.finalNat = compactNat((await inspect("nat")).facts);
    details.finalAcl = compactAcl(acl.facts);
    details.finalSaveStatus = (await inspect("save_status")).facts;
    return details;
  }
  details.rollback = await directConsole.rollbackNatOutbound({
    ...consoleInput(),
    interfaceName: input.interfaceName,
    aclNumber: input.aclNumber,
    mode: "easy_ip",
    addressGroupId: null,
    startIp: null,
    endIp: null,
    noPat: false,
    sourceNetworks: [sourceNetwork],
    restoreExists: false,
    beforeSourceNetworks: [],
    beforeAclExists: input.beforeAclExists,
    beforeAddressGroupExists: false,
  });
  details.persistence = await directConsole.persistNatOutbound({
    ...consoleInput(),
    expectedExists: false,
    interfaceName: input.interfaceName,
    aclNumber: input.aclNumber,
    mode: "easy_ip",
    addressGroupId: null,
    startIp: null,
    endIp: null,
    noPat: false,
    sourceNetworks: [sourceNetwork],
  });
  details.finalRunning = await directConsole.readNatOutbound({
    ...consoleInput(),
    interfaceName: input.interfaceName,
  });
  details.finalSaved = await directConsole.readSavedNatOutbound({
    ...consoleInput(),
    interfaceName: input.interfaceName,
  });
  details.finalNat = compactNat((await inspect("nat")).facts);
  details.finalAcl = compactAcl((await inspect("acl")).facts);
  details.finalSaveStatus = (await inspect("save_status")).facts;
  assert.equal(details.finalRunning.exists, false);
  assert.equal(details.finalSaved.exists, false);
  assert.equal(exactAcl(details.finalAcl, input.aclNumber), undefined);
  assert.equal(details.finalSaveStatus.inSync, true);
  return details;
}

async function cleanupNatServer(target) {
  const details = {
    rollback: null,
    persistence: null,
    finalRunning: null,
    finalSaved: null,
    finalNat: null,
    finalSaveStatus: null,
  };
  evidence.cleanup.natServer = details;
  const running = await directConsole.readNatServer({
    ...consoleInput(),
    ...target,
  });
  const saved = await directConsole.readSavedNatServer({
    ...consoleInput(),
    ...target,
  });
  const nat = await inspect("nat");
  const needsCleanup =
    running.exists ||
    saved.exists ||
    exactNatServer(nat.facts, target) !== undefined;
  if (!needsCleanup) {
    details.finalRunning = running;
    details.finalSaved = saved;
    details.finalNat = compactNat(nat.facts);
    details.finalSaveStatus = (await inspect("save_status")).facts;
    return details;
  }
  details.rollback = await directConsole.rollbackNatServer({
    ...consoleInput(),
    ...target,
    restoreExists: false,
  });
  details.persistence = await directConsole.persistNatServer({
    ...consoleInput(),
    ...target,
    expectedExists: false,
  });
  details.finalRunning = await directConsole.readNatServer({
    ...consoleInput(),
    ...target,
  });
  details.finalSaved = await directConsole.readSavedNatServer({
    ...consoleInput(),
    ...target,
  });
  details.finalNat = compactNat((await inspect("nat")).facts);
  details.finalSaveStatus = (await inspect("save_status")).facts;
  assert.equal(details.finalRunning.exists, false);
  assert.equal(details.finalSaved.exists, false);
  assert.equal(exactNatServer(details.finalNat, target), undefined);
  assert.equal(details.finalSaveStatus.inSync, true);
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
  for (const view of ["interfaces", "routes", "arp", "dhcp_pool", "nat", "acl", "save_status"]) {
    inspectResults[view] = await inspect(view);
  }
  for (const [view, result] of Object.entries(inspectResults)) {
    assert.equal(
      result.device.model,
      expectedRouterModel,
      `inspect_device(${view}) returned an unexpected device model.`,
    );
  }
  assert.equal(typeof inspectResults.save_status.facts.inSync, "boolean");
  assert.equal(inspectResults.save_status.facts.inSync, true);

  const physicalInterfaces = inspectResults.interfaces.facts.interfaces.filter(
    (entry) =>
      /^(?:GigabitEthernet|XGigabitEthernet|Ethernet)\d+(?:\/\d+){1,3}$/i.test(
        entry.name,
      ),
  );
  assert.ok(physicalInterfaces.length > 0);
  const interfaceCandidates = [
    ...physicalInterfaces.filter(
      (entry) => entry.ipAddressMask !== "unassigned",
    ),
    ...physicalInterfaces.filter(
      (entry) => entry.ipAddressMask === "unassigned",
    ),
  ];
  assert.ok(interfaceCandidates.length > 0);

  let selected = null;
  for (const candidate of interfaceCandidates) {
    const running = await directConsole.readNatOutbound({
      ...consoleInput(),
      interfaceName: candidate.name,
    });
    const saved = await directConsole.readSavedNatOutbound({
      ...consoleInput(),
      interfaceName: candidate.name,
    });
    if (!running.exists && !saved.exists) {
      selected = candidate;
      break;
    }
  }
  assert.notEqual(
    selected,
    null,
    "No AR physical interface is free of NAT outbound.",
  );
  evidence.interfaceName = selected.name;
  const interfaceHasAssignedAddress =
    selected.ipAddressMask !== "unassigned";
  evidence.interfaceHadAssignedAddress = interfaceHasAssignedAddress;

  const usedAclNumbers = new Set(
    inspectResults.acl.facts.acls.map((entry) => entry.aclNumber),
  );
  const aclNumber = Array.from({ length: 1000 }, (_, index) => 2999 - index).find(
    (candidate) => !usedAclNumbers.has(candidate),
  );
  assert.notEqual(aclNumber, undefined);
  evidence.aclNumber = aclNumber;

  const natServerGlobalIp = interfaceHasAssignedAddress
    ? "current-interface"
    : "198.18.100.10";
  evidence.natServerGlobalIp = natServerGlobalIp;
  const usedServerEndpoints = new Set(
    inspectResults.nat.facts.serverEntries
      .filter(
        (entry) =>
          entry.interfaceName === selected.name &&
          entry.protocol === "tcp" &&
          entry.globalAddress === natServerGlobalIp,
      )
      .map((entry) => entry.globalPort),
  );
  const globalPort = Array.from({ length: 1000 }, (_, index) => 18080 + index).find(
    (candidate) => !usedServerEndpoints.has(candidate),
  );
  assert.notEqual(globalPort, undefined);
  const natServerTarget = {
    interfaceName: selected.name,
    protocol: "tcp",
    globalAddress: natServerGlobalIp,
    globalPort,
    insideIp,
    insidePort,
  };
  evidence.natServerTarget = natServerTarget;
  evidence.readOnly = inspectResults;

  const beforeOutbound = await directConsole.readNatOutbound({
    ...consoleInput(),
    interfaceName: selected.name,
  });
  const beforeSavedOutbound = await directConsole.readSavedNatOutbound({
    ...consoleInput(),
    interfaceName: selected.name,
  });
  const beforeAcl = exactAcl(inspectResults.acl.facts, aclNumber);
  assert.equal(beforeOutbound.exists, false);
  assert.equal(beforeSavedOutbound.exists, false);
  assert.equal(beforeAcl, undefined);
  cleanupTasks.push({
    name: "natOutbound",
    run: () =>
      cleanupNatOutbound({
        interfaceName: selected.name,
        aclNumber,
        beforeAclExists: false,
      }),
  });

  const natServerPlan = structured(
    await client.callTool({
      name: "plan_change",
      arguments: {
        labId,
        device: deviceName,
        change: {
          kind: "configure_nat_server",
          operation: "add",
          interfaceName: selected.name,
          protocol: "tcp",
          globalIp: natServerGlobalIp,
          globalPort,
          insideIp,
          insidePort,
        },
      },
    }),
    "plan_change(natServer)",
  );
  assert.equal(natServerPlan.device.model, expectedRouterModel);
  const natServerApply = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: natServerPlan.planId },
    }),
    "apply_change(natServer)",
  );
  assertCommitted(natServerApply, "NAT server");
  const natServerRunning = await directConsole.readNatServer({
    ...consoleInput(),
    ...natServerTarget,
  });
  const natServerSaved = await directConsole.readSavedNatServer({
    ...consoleInput(),
    ...natServerTarget,
  });
  const natAfterServer = await inspect("nat");
  assert.equal(natServerRunning.exists, true);
  assert.equal(natServerSaved.exists, true);
  assert.notEqual(exactNatServer(natAfterServer.facts, natServerTarget), undefined);
  evidence.natServer = {
    before: natServerPlan.before,
    plan: natServerPlan,
    apply: natServerApply,
    runningReadback: natServerRunning,
    savedReadback: natServerSaved,
    inspectAfterAdd: compactNat(natAfterServer.facts),
  };
  cleanupTasks.push({
    name: "natServer",
    run: () => cleanupNatServer(natServerTarget),
  });

  const natOutboundPlan = structured(
    await client.callTool({
      name: "plan_change",
      arguments: {
        labId,
        device: deviceName,
        change: {
          kind: "configure_nat_outbound",
          operation: "set",
          interfaceName: selected.name,
          aclNumber,
          mode: "easy_ip",
          sourceNetworks: [sourceNetwork],
        },
      },
    }),
    "plan_change(natOutbound)",
  );
  assert.equal(natOutboundPlan.device.model, expectedRouterModel);
  const natOutboundApply = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: natOutboundPlan.planId },
    }),
    "apply_change(natOutbound)",
  );
  assertCommitted(natOutboundApply, "NAT outbound Easy IP");
  const natOutboundRunning = await directConsole.readNatOutbound({
    ...consoleInput(),
    interfaceName: selected.name,
  });
  const natOutboundSaved = await directConsole.readSavedNatOutbound({
    ...consoleInput(),
    interfaceName: selected.name,
  });
  assert.equal(natOutboundRunning.exists, true);
  assert.equal(natOutboundSaved.exists, true);
  const natAfterOutbound = await inspect("nat");
  const aclAfterOutbound = await inspect("acl");
  assert.notEqual(
    exactOutbound(natAfterOutbound.facts, selected.name, aclNumber),
    undefined,
  );
  assert.notEqual(exactAcl(aclAfterOutbound.facts, aclNumber), undefined);
  evidence.natOutbound = {
    before: natOutboundPlan.before,
    plan: natOutboundPlan,
    apply: natOutboundApply,
    runningReadback: natOutboundRunning,
    savedReadback: natOutboundSaved,
    inspectAfterSet: compactNat(natAfterOutbound.facts),
    aclAfterSet: compactAcl(aclAfterOutbound.facts),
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
const evidencePath = resolve(runtimeDirectory, "nat-configuration-check.json");
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");

if (primaryError !== null) {
  throw primaryError;
}
if (evidence.cleanupErrors.length > 0) {
  throw new Error(
    `NAT cleanup failed: ${JSON.stringify(evidence.cleanupErrors)}`,
  );
}

process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      device: evidence.device,
      consolePort: evidence.consolePort,
      interfaceName: evidence.interfaceName,
      aclNumber: evidence.aclNumber,
      natOutbound: {
        planId: evidence.natOutbound.plan.planId,
        applyStatus: evidence.natOutbound.apply.status,
        transactionLogPath: evidence.natOutbound.apply.transactionLogPath,
      },
      natServer: {
        planId: evidence.natServer.plan.planId,
        applyStatus: evidence.natServer.apply.status,
        transactionLogPath: evidence.natServer.apply.transactionLogPath,
      },
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
