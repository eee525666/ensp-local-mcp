import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { HuaweiConsoleClient } from "../dist/src/console.js";
import { createMcpServerEnvironment } from "../dist/src/runtime-environment.js";

const serviceRoot = resolve(import.meta.dirname, "..");
const labId = "campus-lifecycle-test";
const deviceName = "Aggregation01";
const vlanId = 998;
const vrid = 98;
const virtualIp = "198.18.98.254";
const vlanifIpAddress = "198.18.98.1";
const vlanifPrefixLength = 24;
const processId = 99;
const areaId = "0.0.0.0";
const ospfNetwork = "198.18.99.0";
const ospfPrefixLength = 24;
const authPassword = "Stage14-Live-Secret!";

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
  { name: "ensp-vrrp-and-ospf-auth-check", version: "1.0.0" },
  { capabilities: {} },
);

let connected = false;
let consolePort = null;
let expectedModel = null;
let beforeVlan;
let beforeSavedVlan;
let beforeVlanif;
let beforeSavedVlanif;
let preflightSaveStatus;
let beforeOspf;
let beforeSavedOspf;
let vlanPlan;
let vlanApply;
let vlanifPlan;
let vlanifApply;
let beforeVrrp;
let beforeSavedVrrp;
let vrrpPlan;
let vrrpApply;
let vrrpInspect;
let ospfPlan;
let ospfApply;
let beforeAuth;
let beforeSavedAuth;
let authPlan;
let authApply;
let afterAuth;
let afterSavedAuth;
let transactionJournal;
let cleanupRollbackVrrp;
let cleanupPersistenceVrrp;
let cleanupRollbackVlanif;
let cleanupPersistenceVlanif;
let cleanupRollbackVlan;
let cleanupPersistenceVlan;
let cleanupRollbackAuth;
let cleanupPersistenceAuth;
let cleanupRollbackOspf;
let cleanupPersistenceOspf;
let finalVlan;
let finalSavedVlan;
let finalVlanif;
let finalSavedVlanif;
let finalVrrp;
let finalSavedVrrp;
let finalOspf;
let finalSavedOspf;
let finalSaveStatus;
let vlanCreated = false;
let vlanifCreated = false;
let vrrpCreated = false;
let ospfCreated = false;
let authCreated = false;
let primaryError = null;
const cleanupErrors = [];

function structured(result, label) {
  if (result.isError) {
    throw new Error(
      `${label} failed: ${JSON.stringify(result.structuredContent)}`,
    );
  }
  return result.structuredContent;
}

function consoleInput() {
  return {
    port: consolePort,
    expectedModel,
  };
}

function assertSixStages(apply, label) {
  assert.equal(apply.status, "verified", `${label} did not verify.`);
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
    `${label} did not complete every transaction stage.`,
  );
}

async function planAndApply(change) {
  const plan = structured(
    await client.callTool({
      name: "plan_change",
      arguments: {
        labId,
        device: deviceName,
        change,
      },
    }),
    "plan_change",
  );
  assert.equal(plan.status, "planned");
  const apply = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: plan.planId },
    }),
    "apply_change",
  );
  assertSixStages(apply, String(change.kind));
  return { plan, apply };
}

function authObservation(configuration) {
  return (
    configuration.areas.find(
      (area) =>
        area.processId === processId &&
        area.areaId === areaId &&
        area.authMode !== null &&
        area.hasCipher,
    ) ?? null
  );
}

function authState(observation) {
  return observation === null
    ? null
    : {
        processId: observation.processId,
        areaId: observation.areaId,
        authMode: observation.authMode,
        keyId: observation.keyId,
        hasCipher: observation.hasCipher,
      };
}

function vrrpState(observation) {
  return {
    interfaceName: observation.interfaceName,
    vrid: observation.vrid,
    state: observation.state,
    type: observation.type,
    virtualIp: observation.virtualIp,
    priority: observation.priority,
    explicitPriority: observation.explicitPriority,
    exists: observation.exists,
  };
}

async function runCleanupStep(task, action) {
  try {
    return await action();
  } catch (error) {
    cleanupErrors.push({
      task,
      name: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : null,
    });
    return null;
  }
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
  assert.equal(deviceDetail.device.model, "S5700");
  assert.notEqual(deviceDetail.device.consolePort, null);
  consolePort = deviceDetail.device.consolePort;
  expectedModel = deviceDetail.device.model;

  beforeVlan = await directConsole.readVlan({
    ...consoleInput(),
    vlanId,
  });
  beforeVlanif = await directConsole.readVlanifIp({
    ...consoleInput(),
    vlanId,
  });
  beforeSavedVlanif = await directConsole.readSavedVlanifIp({
    ...consoleInput(),
    vlanId,
  });
  beforeOspf = await directConsole.readOspfConfiguration(consoleInput());
  beforeSavedOspf =
    await directConsole.readSavedOspfConfiguration(consoleInput());
  preflightSaveStatus = structured(
    await client.callTool({
      name: "inspect_device",
      arguments: {
        labId,
        device: deviceName,
        view: "save_status",
      },
    }),
    "inspect_device(save_status)",
  );
  assert.equal(preflightSaveStatus.facts?.inSync, true);
  beforeSavedVlan = beforeVlan;

  assert.equal(beforeVlan.exists, false, `VLAN ${vlanId} already exists.`);
  assert.equal(
    beforeSavedVlan.exists,
    false,
    `Saved VLAN ${vlanId} already exists.`,
  );
  assert.equal(
    beforeVlanif.exists,
    false,
    `Vlanif${vlanId} already exists.`,
  );
  assert.equal(
    beforeSavedVlanif.exists,
    false,
    `Saved Vlanif${vlanId} already exists.`,
  );
  assert.equal(
    beforeOspf.processIds.includes(processId),
    false,
    `OSPF ${processId} already exists in running configuration.`,
  );
  assert.equal(
    beforeSavedOspf.processIds.includes(processId),
    false,
    `OSPF ${processId} already exists in startup configuration.`,
  );

  const vlanResult = await planAndApply({
    kind: "create_vlan",
    vlanId,
    description: "MCP-STAGE14-TEST",
  });
  vlanPlan = vlanResult.plan;
  vlanApply = vlanResult.apply;
  vlanCreated = true;

  const vlanifResult = await planAndApply({
    kind: "configure_vlanif_ip",
    vlanId,
    ipAddress: vlanifIpAddress,
    prefixLength: vlanifPrefixLength,
  });
  vlanifPlan = vlanifResult.plan;
  vlanifApply = vlanifResult.apply;
  vlanifCreated = true;

  beforeVrrp = await directConsole.readVrrpGroup({
    ...consoleInput(),
    vlanId,
    vrid,
  });
  beforeSavedVrrp = await directConsole.readSavedVrrpGroup({
    ...consoleInput(),
    vlanId,
    vrid,
  });
  assert.equal(beforeVrrp.exists, false, `VRRP ${vrid} already exists.`);
  assert.equal(beforeSavedVrrp.exists, false, `Saved VRRP ${vrid} already exists.`);

  const vrrpResult = await planAndApply({
    kind: "configure_vrrp_group",
    operation: "create",
    vlanId,
    vrid,
    virtualIp,
    priority: 120,
  });
  vrrpPlan = vrrpResult.plan;
  vrrpApply = vrrpResult.apply;
  vrrpCreated = true;
  assert.equal(vrrpApply.after.exists, true);
  assert.equal(vrrpApply.after.virtualIp, virtualIp);
  assert.equal(vrrpApply.after.priority, 120);
  assert.equal(vrrpApply.persisted.exists, true);

  vrrpInspect = structured(
    await client.callTool({
      name: "inspect_device",
      arguments: {
        labId,
        device: deviceName,
        view: "vrrp",
      },
    }),
    "inspect_device(vrrp)",
  );
  assert.ok(
    (vrrpInspect.facts?.groups ?? []).some(
      (group) =>
        group.vrid === vrid &&
        group.interfaceName.toLowerCase() === `Vlanif${vlanId}`.toLowerCase() &&
        group.virtualIp === virtualIp,
    ),
    "inspect_device did not list the created VRRP group.",
  );

  const ospfResult = await planAndApply({
    kind: "configure_ospf_network",
    operation: "add",
    processId,
    areaId,
    network: ospfNetwork,
    prefixLength: ospfPrefixLength,
  });
  ospfPlan = ospfResult.plan;
  ospfApply = ospfResult.apply;
  ospfCreated = true;

  beforeAuth = await directConsole.readOspfConfiguration(consoleInput());
  beforeSavedAuth =
    await directConsole.readSavedOspfConfiguration(consoleInput());
  assert.equal(authObservation(beforeAuth), null);
  assert.equal(authObservation(beforeSavedAuth), null);

  const authResult = await planAndApply({
    kind: "configure_ospf_area_auth",
    operation: "set",
    processId,
    areaId,
    mode: "md5",
    keyId: 1,
    password: authPassword,
  });
  authPlan = authResult.plan;
  authApply = authResult.apply;
  authCreated = true;

  assert.equal(authApply.after.authMode, "md5");
  assert.equal(authApply.after.keyId, 1);
  assert.equal(authApply.after.hasCipher, true);
  assert.doesNotMatch(JSON.stringify(authPlan), new RegExp(authPassword));
  assert.doesNotMatch(JSON.stringify(authApply), new RegExp(authPassword));

  afterAuth = await directConsole.readOspfConfiguration(consoleInput());
  afterSavedAuth =
    await directConsole.readSavedOspfConfiguration(consoleInput());
  for (const [label, configuration] of [
    ["running", afterAuth],
    ["startup", afterSavedAuth],
  ]) {
    const observation = authObservation(configuration);
    assert.equal(observation?.authMode, "md5", `${label} auth mode mismatch.`);
    assert.equal(observation?.keyId, 1, `${label} auth key ID mismatch.`);
    assert.equal(
      observation?.hasCipher,
      true,
      `${label} did not expose encrypted authentication.`,
    );
  }

  transactionJournal = await readFile(authApply.transactionLogPath, "utf8");
  assert.doesNotMatch(transactionJournal, new RegExp(authPassword));
} catch (error) {
  primaryError = error;
} finally {
  if (connected && consolePort !== null && authCreated) {
    cleanupRollbackAuth = await runCleanupStep("rollbackOspfAreaAuth", () =>
      directConsole.rollbackOspfAreaAuth({
        ...consoleInput(),
        processId,
        areaId,
        restore: beforeAuth ? authObservation(beforeAuth) : null,
        restoreProcessExists: beforeOspf.processIds.includes(processId),
      }),
    );
    cleanupPersistenceAuth = await runCleanupStep("persistOspfAreaAuth", () =>
      directConsole.persistOspfAreaAuth({
        ...consoleInput(),
        processId,
        areaId,
        expectedAuth: beforeSavedAuth
          ? authObservation(beforeSavedAuth)
          : null,
        // The OSPF process is removed only by the next cleanup step.
        expectedProcessExists: true,
      }),
    );
  }
  if (connected && consolePort !== null && ospfCreated) {
    cleanupRollbackOspf = await runCleanupStep("rollbackOspfNetwork", () =>
      directConsole.rollbackOspfNetwork({
        ...consoleInput(),
        target: {
          processId,
          areaId,
          network: ospfNetwork,
          prefixLength: ospfPrefixLength,
        },
        restoreNetworkExists: beforeOspf?.processIds.includes(processId)
          ? beforeOspf.networks.some(
              (network) =>
                network.processId === processId &&
                network.areaId === areaId &&
                network.network === ospfNetwork &&
                network.prefixLength === ospfPrefixLength,
            )
          : false,
        restoreProcessExists:
          beforeOspf?.processIds.includes(processId) ?? false,
      }),
    );
    cleanupPersistenceOspf = await runCleanupStep("persistOspfNetwork", () =>
      directConsole.persistOspfNetwork({
        ...consoleInput(),
        target: {
          processId,
          areaId,
          network: ospfNetwork,
          prefixLength: ospfPrefixLength,
        },
        expectedExists: beforeSavedOspf?.processIds.includes(processId)
          ? beforeSavedOspf.networks.some(
              (network) =>
                network.processId === processId &&
                network.areaId === areaId &&
                network.network === ospfNetwork &&
                network.prefixLength === ospfPrefixLength,
            )
          : false,
        expectedProcessExists:
          beforeSavedOspf?.processIds.includes(processId) ?? false,
      }),
    );
  }
  if (connected && consolePort !== null && vrrpCreated) {
    cleanupRollbackVrrp = await runCleanupStep("rollbackVrrpGroup", () =>
      directConsole.rollbackVrrpGroup({
        ...consoleInput(),
        vlanId,
        vrid,
        restore: {
          exists: beforeVrrp?.exists ?? false,
          virtualIp: beforeVrrp?.virtualIp ?? null,
          priority: beforeVrrp?.priority ?? 100,
          explicitPriority: beforeVrrp?.explicitPriority ?? false,
        },
      }),
    );
    cleanupPersistenceVrrp = await runCleanupStep("persistVrrpGroup", () =>
      directConsole.persistVrrpGroup({
        ...consoleInput(),
        vlanId,
        vrid,
        expectedExists: beforeSavedVrrp?.exists ?? false,
        expectedVirtualIp: beforeSavedVrrp?.virtualIp ?? null,
        expectedPriority: beforeSavedVrrp?.priority ?? 100,
        expectedExplicitPriority: beforeSavedVrrp?.explicitPriority ?? false,
      }),
    );
    finalVrrp = await runCleanupStep("readVrrpGroup", () =>
      directConsole.readVrrpGroup({
        ...consoleInput(),
        vlanId,
        vrid,
      }),
    );
    finalSavedVrrp = await runCleanupStep("readSavedVrrpGroup", () =>
      directConsole.readSavedVrrpGroup({
        ...consoleInput(),
        vlanId,
        vrid,
      }),
    );
  }
  if (connected && consolePort !== null && vlanifCreated) {
    cleanupRollbackVlanif = await runCleanupStep("rollbackVlanifIp", () =>
      directConsole.rollbackVlanifIp({
        ...consoleInput(),
        vlanId,
        restore: { exists: beforeVlanif?.exists ?? false },
      }),
    );
    cleanupPersistenceVlanif = await runCleanupStep("persistVlanifIp", () =>
      directConsole.persistVlanifIp({
        ...consoleInput(),
        vlanId,
        expectedExists: beforeSavedVlanif?.exists ?? false,
        expectedIpAddress: beforeSavedVlanif?.ipAddress ?? null,
        expectedPrefixLength: beforeSavedVlanif?.prefixLength ?? null,
      }),
    );
  }
  if (connected && consolePort !== null && vlanCreated) {
    cleanupRollbackVlan = await runCleanupStep("rollbackVlan", () =>
      directConsole.rollbackVlan({
        ...consoleInput(),
        vlanId,
      }),
    );
    cleanupPersistenceVlan = await runCleanupStep("persistVlan", () =>
      directConsole.persistVlan({
        ...consoleInput(),
        vlanId,
        expectedExists: beforeSavedVlan?.exists ?? false,
        expectedDescription: beforeSavedVlan?.description ?? null,
      }),
    );
    finalSavedVlan = cleanupPersistenceVlan?.after ?? null;
  }
  if (connected && consolePort !== null) {
    finalVlan = await runCleanupStep("readVlan", () =>
      directConsole.readVlan({
        ...consoleInput(),
        vlanId,
      }),
    );
    finalVlanif = await runCleanupStep("readVlanifIp", () =>
      directConsole.readVlanifIp({
        ...consoleInput(),
        vlanId,
      }),
    );
    finalSavedVlanif = await runCleanupStep("readSavedVlanifIp", () =>
      directConsole.readSavedVlanifIp({
        ...consoleInput(),
        vlanId,
      }),
    );
    finalOspf = await runCleanupStep("readOspfConfiguration", () =>
      directConsole.readOspfConfiguration(consoleInput()),
    );
    finalSavedOspf = await runCleanupStep(
      "readSavedOspfConfiguration",
      () => directConsole.readSavedOspfConfiguration(consoleInput()),
    );
    finalSaveStatus = await runCleanupStep("readSaveStatus", async () =>
      structured(
        await client.callTool({
          name: "inspect_device",
          arguments: {
            labId,
            device: deviceName,
            view: "save_status",
          },
        }),
        "inspect_device(save_status)",
      ),
    );
  }
  if (connected) {
    await runCleanupStep("closeMcpClient", () => client.close());
  }
}

const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  device: deviceName,
  consolePort,
  expectedModel,
  desired: {
    vlanId,
    vlanifIpAddress,
    vlanifPrefixLength,
    vrid,
    virtualIp,
    processId,
    areaId,
    ospfNetwork,
    ospfPrefixLength,
    authMode: "md5",
    authKeyId: 1,
    authPassword: "[REDACTED]",
  },
  identity: authPlan?.identity ?? null,
  vrrp: {
    before: beforeVrrp ? vrrpState(beforeVrrp) : null,
    beforeSaved: beforeSavedVrrp ? vrrpState(beforeSavedVrrp) : null,
    plan: vrrpPlan ?? null,
    apply: vrrpApply ?? null,
    inspect: vrrpInspect ?? null,
    finalRunning: finalVrrp ? vrrpState(finalVrrp) : null,
    finalSaved: finalSavedVrrp ? vrrpState(finalSavedVrrp) : null,
  },
  ospfAuth: {
    before: beforeAuth
      ? authState(authObservation(beforeAuth))
      : null,
    beforeSaved: beforeSavedAuth
      ? authState(authObservation(beforeSavedAuth))
      : null,
    plan: authPlan ?? null,
    apply: authApply ?? null,
    running: afterAuth
      ? authState(authObservation(afterAuth))
      : null,
    startup: afterSavedAuth
      ? authState(authObservation(afterSavedAuth))
      : null,
    transactionLogPath: authApply?.transactionLogPath ?? null,
    transactionJournalSanitized:
      transactionJournal === undefined
        ? null
        : !String(transactionJournal).includes(authPassword),
  },
  prerequisiteTransactions: {
    vlan: { plan: vlanPlan ?? null, apply: vlanApply ?? null },
    vlanif: { plan: vlanifPlan ?? null, apply: vlanifApply ?? null },
    ospf: { plan: ospfPlan ?? null, apply: ospfApply ?? null },
  },
  cleanup: {
    vrrp: {
      rollback: cleanupRollbackVrrp,
      persistence: cleanupPersistenceVrrp,
    },
    vlanif: {
      rollback: cleanupRollbackVlanif,
      persistence: cleanupPersistenceVlanif,
    },
    vlan: {
      rollback: cleanupRollbackVlan,
      persistence: cleanupPersistenceVlan,
    },
    ospfAuth: {
      rollback: cleanupRollbackAuth,
      persistence: cleanupPersistenceAuth,
    },
    ospf: {
      rollback: cleanupRollbackOspf,
      persistence: cleanupPersistenceOspf,
    },
    final: {
      vrrpRunning: finalVrrp ? vrrpState(finalVrrp) : null,
      vrrpSaved: finalSavedVrrp ? vrrpState(finalSavedVrrp) : null,
      vlan: finalVlan ?? null,
      vlanSaved: finalSavedVlan ?? null,
      vlanif: finalVlanif ?? null,
      vlanifSaved: finalSavedVlanif ?? null,
      ospfRunning: finalOspf
        ? {
            processExists: finalOspf.processIds.includes(processId),
            auth: authState(authObservation(finalOspf)),
          }
        : null,
      ospfSaved: finalSavedOspf
        ? {
            processExists: finalSavedOspf.processIds.includes(processId),
            auth: authState(authObservation(finalSavedOspf)),
          }
        : null,
      saveStatus: finalSaveStatus ?? null,
    },
  },
  cleanupErrors,
  failure:
    primaryError === null
      ? null
      : {
          name:
            primaryError instanceof Error
              ? primaryError.name
              : "Error",
          message:
            primaryError instanceof Error
              ? primaryError.message
              : String(primaryError),
          stack:
            primaryError instanceof Error
              ? (primaryError.stack ?? null)
              : null,
        },
};
assert.doesNotMatch(JSON.stringify(evidence), new RegExp(authPassword));
const runtimeDirectory = resolve(serviceRoot, "var", "runtime");
await mkdir(runtimeDirectory, { recursive: true });
const evidencePath = resolve(
  runtimeDirectory,
  "vrrp-and-ospf-auth-check.json",
);
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");

if (primaryError !== null) {
  throw primaryError;
}
if (cleanupErrors.length > 0) {
  throw new Error(
    `VRRP/OSPF auth cleanup failed: ${JSON.stringify(cleanupErrors)}`,
  );
}

assert.equal(vlanCreated, true);
assert.equal(vlanifCreated, true);
assert.equal(vrrpCreated, true);
assert.equal(ospfCreated, true);
assert.equal(authCreated, true);
assert.notEqual(cleanupRollbackVrrp?.status, "failed");
assert.equal(cleanupPersistenceVrrp?.status, "verified");
assert.equal(finalVrrp?.exists, false);
assert.equal(finalSavedVrrp?.exists, false);
assert.notEqual(cleanupRollbackVlanif?.status, "failed");
assert.equal(cleanupPersistenceVlanif?.status, "verified");
assert.equal(finalVlanif?.exists, false);
assert.equal(finalSavedVlanif?.exists, false);
assert.notEqual(cleanupRollbackVlan?.status, "failed");
assert.equal(cleanupPersistenceVlan?.status, "verified");
assert.equal(finalVlan?.exists, false);
assert.equal(finalSavedVlan?.exists, false);
assert.notEqual(cleanupRollbackAuth?.status, "failed");
assert.equal(cleanupPersistenceAuth?.status, "verified");
assert.notEqual(cleanupRollbackOspf?.status, "failed");
assert.equal(cleanupPersistenceOspf?.status, "verified");
assert.equal(finalOspf?.processIds.includes(processId), false);
assert.equal(finalSavedOspf?.processIds.includes(processId), false);
assert.equal(finalSaveStatus?.facts?.inSync, true);
process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      vrrpPlanId: vrrpPlan.planId,
      vrrpApplyStatus: vrrpApply.status,
      vrrpTransactionLogPath: vrrpApply.transactionLogPath,
      authPlanId: authPlan.planId,
      authApplyStatus: authApply.status,
      authTransactionLogPath: authApply.transactionLogPath,
      final: evidence.cleanup.final,
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
