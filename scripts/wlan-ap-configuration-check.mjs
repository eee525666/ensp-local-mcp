import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { HuaweiConsoleClient } from "../dist/src/console.js";
import { createMcpServerEnvironment } from "../dist/src/runtime-environment.js";

const serviceRoot = resolve(import.meta.dirname, "..");
const labId = "campus-lifecycle-test";
const apId = 99;
const apMac = "0200-5e00-0099";
const apName = "MCP-TEST-AP99";
const preferredApGroup = "mcp_ap_group";
const temporaryVlanId = 997;
const temporaryProfileName = "mcp_ap_registration_test";
const temporarySsid = "MCP-AP-REGISTRATION-TEST";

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
  { name: "ensp-wlan-ap-configuration-check", version: "1.0.0" },
  { capabilities: {} },
);
const directConsole = new HuaweiConsoleClient();

let connected = false;
let ac = null;
let targetApGroup = null;
let beforeAp = null;
let beforeSavedAp = null;
let beforeVlan = null;
let beforeSavedVlan = null;
let beforeWlan = null;
let beforeSavedWlan = null;
let preflightSaveStatus = null;
let apPlan = null;
let apApply = null;
let apInspection = null;
let vlanPlan = null;
let vlanApply = null;
let servicePlan = null;
let serviceApply = null;
let cleanupApRollback = null;
let cleanupApPersistence = null;
let cleanupServiceRollback = null;
let cleanupServicePersistence = null;
let cleanupVlanRollback = null;
let cleanupVlanPersistence = null;
let finalAp = null;
let finalSavedAp = null;
let finalWlan = null;
let finalSavedWlan = null;
let finalVlan = null;
let finalSavedVlan = null;
let finalSaveStatus = null;
let vlanAttempted = false;
let serviceAttempted = false;
let apAttempted = false;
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
    port: ac.consolePort,
    expectedModel: ac.model,
  };
}

function apState(observation) {
  return observation
    ? {
        apId: observation.apId,
        exists: observation.exists,
        macAddress: observation.macAddress,
        name: observation.name,
        group: observation.group,
      }
    : null;
}

function vlanState(observation) {
  return observation
    ? {
        vlanId: observation.vlanId,
        exists: observation.exists,
        description: observation.description,
      }
    : null;
}

function wlanState(observation) {
  return observation
    ? {
        exists: observation.exists,
        apGroupExists: observation.apGroupExists,
        securityProfileExists: observation.securityProfileExists,
        ssidProfileExists: observation.ssidProfileExists,
        vapProfileExists: observation.vapProfileExists,
        bindingExists: observation.bindingExists,
        ssid: observation.ssid,
        serviceVlanId: observation.serviceVlanId,
        forwardMode: observation.forwardMode,
        securityMode: observation.securityMode,
        hasCipher: observation.hasCipher,
      }
    : null;
}

function wlanExpected(observation) {
  return {
    apGroupExists: observation.apGroupExists,
    securityProfileExists: observation.securityProfileExists,
    ssidProfileExists: observation.ssidProfileExists,
    vapProfileExists: observation.vapProfileExists,
    bindingExists: observation.bindingExists,
    ssid: observation.ssid,
    serviceVlanId: observation.serviceVlanId,
    forwardMode: observation.forwardMode,
    securityMode: observation.securityMode,
    hasCipher: observation.hasCipher,
  };
}

function assertSixStages(apply, label) {
  assert.equal(apply.status, "verified", `${label} did not verify.`);
  assert.equal(apply.transaction.status, "committed");
  assert.match(String(apply.transactionLogPath ?? ""), /var[\\/]transactions/);
  assert.match(
    String(apply.snapshot?.configurationPath ?? ""),
    /var[\\/]snapshots/,
  );
  assert.match(String(apply.snapshot?.sha256 ?? ""), /^[0-9a-f]{64}$/);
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

async function planAndApply(change, label, beforeApply) {
  const plan = structured(
    await client.callTool({
      name: "plan_change",
      arguments: { labId, device: ac.name, change },
    }),
    `plan_change:${label}`,
  );
  assert.equal(plan.status, "planned");
  beforeApply();
  const apply = structured(
    await client.callTool({
      name: "apply_change",
      arguments: { planId: plan.planId },
    }),
    `apply_change:${label}`,
  );
  assertSixStages(apply, label);
  return { plan, apply };
}

async function runCleanupStep(task, action) {
  try {
    return await action();
  } catch (error) {
    cleanupErrors.push({
      task,
      name: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? (error.stack ?? null) : null,
    });
    return null;
  }
}

try {
  await client.connect(transport);
  connected = true;

  const topology = structured(
    await client.callTool({
      name: "get_topology",
      arguments: { labId },
    }),
    "get_topology",
  );
  const candidates = topology.devices.filter(
    (device) => /^AC\d+/i.test(device.model) && device.consolePort !== null,
  );
  assert.equal(
    candidates.length,
    1,
    `Expected one console-enabled AC device, found ${candidates.length}.`,
  );
  ac = candidates[0];
  assert.equal(ac.name, "AC1");
  assert.equal(ac.model, "AC6005");

  preflightSaveStatus = structured(
    await client.callTool({
      name: "inspect_device",
      arguments: { labId, device: ac.name, view: "save_status" },
    }),
    "inspect_device:save_status",
  );
  assert.ok(
    preflightSaveStatus.facts?.savedFileExists === false ||
      preflightSaveStatus.facts?.inSync === true,
    "Preflight requires either no saved-configuration file or an in-sync baseline.",
  );

  const groups = await directConsole.readWlanApGroups(consoleInput());
  targetApGroup =
    groups.groups.find(
      (group) => group.toLowerCase() === preferredApGroup.toLowerCase(),
    ) ??
    groups.groups.find((group) => group.toLowerCase() !== "default") ??
    preferredApGroup;

  if (!groups.groups.includes(targetApGroup)) {
    beforeVlan = await directConsole.readVlan({
      ...consoleInput(),
      vlanId: temporaryVlanId,
    });
    beforeSavedVlan = await directConsole.readSavedVlan({
      ...consoleInput(),
      vlanId: temporaryVlanId,
    });
    if (!beforeVlan.exists) {
      const createdVlan = await planAndApply(
        {
          kind: "create_vlan",
          vlanId: temporaryVlanId,
          description: "MCP-AP-REGISTRATION",
        },
        "temporary VLAN",
        () => {
          vlanAttempted = true;
        },
      );
      vlanPlan = createdVlan.plan;
      vlanApply = createdVlan.apply;
    }

    const wlanIdentity = {
      profileName: temporaryProfileName,
      apGroup: targetApGroup,
      wlanId: 1,
      radio: "all",
    };
    beforeWlan = await directConsole.readWlanService({
      ...consoleInput(),
      ...wlanIdentity,
    });
    beforeSavedWlan = await directConsole.readSavedWlanService({
      ...consoleInput(),
      ...wlanIdentity,
    });
    assert.equal(
      beforeWlan.exists,
      false,
      "Temporary WLAN profile already exists.",
    );
    assert.equal(
      beforeSavedWlan.exists,
      false,
      "Temporary saved WLAN profile already exists.",
    );

    const createdService = await planAndApply(
      {
        kind: "configure_wlan_service",
        operation: "create",
        ...wlanIdentity,
        ssid: temporarySsid,
        serviceVlanId: temporaryVlanId,
        forwardMode: "direct-forward",
        securityMode: "open",
      },
      "temporary WLAN AP group",
      () => {
        serviceAttempted = true;
      },
    );
    servicePlan = createdService.plan;
    serviceApply = createdService.apply;
    const groupsAfterCreate =
      await directConsole.readWlanApGroups(consoleInput());
    assert.equal(
      groupsAfterCreate.groups.includes(targetApGroup),
      true,
      `AP group ${targetApGroup} was not created.`,
    );
  }

  const runningRegistry =
    await directConsole.readWlanApRegistry(consoleInput());
  const savedRegistry =
    await directConsole.readSavedWlanApRegistry(consoleInput());
  beforeAp =
    runningRegistry.find((entry) => entry.apId === apId) ??
    (await directConsole.readWlanApRegistration({
      ...consoleInput(),
      apId,
    }));
  beforeSavedAp =
    savedRegistry.find((entry) => entry.apId === apId) ??
    (await directConsole.readSavedWlanApRegistration({
      ...consoleInput(),
      apId,
    }));
  assert.equal(beforeAp.exists, false, `AP ID ${apId} already exists.`);
  assert.equal(
    beforeSavedAp.exists,
    false,
    `Saved AP ID ${apId} already exists.`,
  );
  for (const [state, registry] of [
    ["running", runningRegistry],
    ["startup", savedRegistry],
  ]) {
    assert.equal(
      registry.some(
        (entry) =>
          entry.macAddress?.toLowerCase() === apMac.toLowerCase() ||
          entry.name === apName,
      ),
      false,
      `The test AP identity is already used in ${state} configuration.`,
    );
  }

  const registered = await planAndApply(
    {
      kind: "configure_wlan_ap",
      operation: "register",
      apId,
      apMac,
      apName,
      apGroup: targetApGroup,
    },
    "WLAN AP registration",
    () => {
      apAttempted = true;
    },
  );
  apPlan = registered.plan;
  apApply = registered.apply;
  assert.deepEqual(registerStateFromApply(apApply.after), {
    apId,
    exists: true,
    macAddress: apMac,
    name: apName,
    group: targetApGroup,
  });

  apInspection = structured(
    await client.callTool({
      name: "inspect_device",
      arguments: { labId, device: ac.name, view: "wlan_ap" },
    }),
    "inspect_device:wlan_ap",
  );
  assert.equal(
    apInspection.facts?.entries?.some(
      (entry) => entry.apId === apId && entry.name === apName,
    ),
    true,
    "inspect_device(wlan_ap) did not report the registered AP.",
  );
} catch (error) {
  primaryError = error;
} finally {
  if (connected && ac !== null && apAttempted) {
    cleanupApRollback = await runCleanupStep("rollbackWlanAp", () =>
      directConsole.rollbackWlanAp({
        ...consoleInput(),
        apId,
        restore: {
          exists: beforeAp.exists,
          macAddress: beforeAp.macAddress,
          name: beforeAp.name,
          group: beforeAp.group,
        },
      }),
    );
    cleanupApPersistence = await runCleanupStep("persistWlanAp", () =>
      directConsole.persistWlanAp({
        ...consoleInput(),
        apId,
        expected: {
          exists: beforeSavedAp.exists,
          macAddress: beforeSavedAp.macAddress,
          name: beforeSavedAp.name,
          group: beforeSavedAp.group,
        },
      }),
    );
    finalAp = await runCleanupStep("readWlanAp", () =>
      directConsole.readWlanApRegistration({
        ...consoleInput(),
        apId,
      }),
    );
    finalSavedAp = await runCleanupStep("readSavedWlanAp", () =>
      directConsole.readSavedWlanApRegistration({
        ...consoleInput(),
        apId,
      }),
    );
  }
  if (connected && ac !== null && serviceAttempted) {
    const wlanIdentity = {
      profileName: temporaryProfileName,
      apGroup: targetApGroup,
      wlanId: 1,
      radio: "all",
    };
    cleanupServiceRollback = await runCleanupStep(
      "rollbackWlanService",
      () =>
        directConsole.rollbackWlanService({
          ...consoleInput(),
          ...wlanIdentity,
          restore: wlanExpected(beforeWlan),
        }),
    );
    cleanupServicePersistence = await runCleanupStep(
      "persistWlanService",
      () =>
        directConsole.persistWlanService({
          ...consoleInput(),
          ...wlanIdentity,
          expected: wlanExpected(beforeSavedWlan),
        }),
    );
    finalWlan = await runCleanupStep("readWlanService", () =>
      directConsole.readWlanService({
        ...consoleInput(),
        ...wlanIdentity,
      }),
    );
    finalSavedWlan = await runCleanupStep("readSavedWlanService", () =>
      directConsole.readSavedWlanService({
        ...consoleInput(),
        ...wlanIdentity,
      }),
    );
  }
  if (connected && ac !== null && vlanAttempted) {
    cleanupVlanRollback = await runCleanupStep("rollbackVlan", () =>
      directConsole.rollbackVlan({
        ...consoleInput(),
        vlanId: temporaryVlanId,
      }),
    );
    cleanupVlanPersistence = await runCleanupStep("persistVlan", () =>
      directConsole.persistVlan({
        ...consoleInput(),
        vlanId: temporaryVlanId,
        expectedExists: beforeSavedVlan.exists,
        expectedDescription: beforeSavedVlan.description,
      }),
    );
    finalVlan = await runCleanupStep("readVlan", () =>
      directConsole.readVlan({
        ...consoleInput(),
        vlanId: temporaryVlanId,
      }),
    );
    finalSavedVlan = await runCleanupStep("readSavedVlan", () =>
      directConsole.readSavedVlan({
        ...consoleInput(),
        vlanId: temporaryVlanId,
      }),
    );
  }
  if (connected && ac !== null) {
    finalSaveStatus = await runCleanupStep("readSaveStatus", async () =>
      structured(
        await client.callTool({
          name: "inspect_device",
          arguments: { labId, device: ac.name, view: "save_status" },
        }),
        "inspect_device:save_status",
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
  ac: ac
    ? {
        deviceId: ac.id,
        deviceName: ac.name,
        model: ac.model,
        consolePort: ac.consolePort,
        topologySystemMac: ac.systemMac,
      }
    : null,
  desired: {
    apId,
    apMac,
    apName,
    apGroup: targetApGroup,
    temporaryVlanId,
    temporaryProfileName,
    temporarySsid,
  },
  before: {
    ap: apState(beforeAp),
    savedAp: apState(beforeSavedAp),
    vlan: vlanState(beforeVlan),
    savedVlan: vlanState(beforeSavedVlan),
    wlan: wlanState(beforeWlan),
    savedWlan: wlanState(beforeSavedWlan),
    saveStatus: preflightSaveStatus,
  },
  transactions: {
    temporaryVlan: { plan: vlanPlan, apply: vlanApply },
    temporaryWlanService: { plan: servicePlan, apply: serviceApply },
    wlanAp: {
      plan: apPlan,
      apply: apApply,
      inspection: apInspection,
    },
  },
  cleanup: {
    wlanAp: {
      rollback: cleanupApRollback,
      persistence: cleanupApPersistence,
      final: apState(finalAp),
      finalSaved: apState(finalSavedAp),
    },
    wlanService: {
      rollback: cleanupServiceRollback,
      persistence: cleanupServicePersistence,
      final: wlanState(finalWlan),
      finalSaved: wlanState(finalSavedWlan),
    },
    vlan: {
      rollback: cleanupVlanRollback,
      persistence: cleanupVlanPersistence,
      final: vlanState(finalVlan),
      finalSaved: vlanState(finalSavedVlan),
    },
    saveStatus: finalSaveStatus,
    errors: cleanupErrors,
  },
  failure:
    primaryError === null
      ? null
      : {
          name: primaryError instanceof Error ? primaryError.name : "Error",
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

const runtimeDirectory = resolve(serviceRoot, "var", "runtime");
await mkdir(runtimeDirectory, { recursive: true });
const evidencePath = resolve(
  runtimeDirectory,
  "wlan-ap-configuration-check.json",
);
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");

if (primaryError !== null) {
  throw primaryError;
}
if (cleanupErrors.length > 0) {
  throw new Error(`WLAN AP cleanup failed: ${JSON.stringify(cleanupErrors)}`);
}

assert.equal(apAttempted, true);
if (serviceAttempted) {
  assert.notEqual(cleanupServiceRollback?.status, "failed");
  assert.equal(cleanupServicePersistence?.status, "verified");
  assert.deepEqual(wlanState(finalWlan), wlanState(beforeWlan));
  assert.deepEqual(wlanState(finalSavedWlan), wlanState(beforeSavedWlan));
}
if (vlanAttempted) {
  assert.notEqual(cleanupVlanRollback?.status, "failed");
  assert.equal(cleanupVlanPersistence?.status, "verified");
  assert.deepEqual(vlanState(finalVlan), vlanState(beforeVlan));
  assert.deepEqual(vlanState(finalSavedVlan), vlanState(beforeSavedVlan));
}
assert.notEqual(cleanupApRollback?.status, "failed");
assert.equal(cleanupApPersistence?.status, "verified");
assert.deepEqual(apState(finalAp), apState(beforeAp));
assert.deepEqual(apState(finalSavedAp), apState(beforeSavedAp));
assert.equal(finalSaveStatus?.facts?.inSync, true);
assert.equal(
  finalSaveStatus?.facts?.currentSha256,
  preflightSaveStatus?.facts?.currentSha256,
  "Final running configuration must match the original preflight baseline.",
);

process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      ac: evidence.ac,
      apGroup: targetApGroup,
      planId: apPlan.planId,
      applyStatus: apApply.status,
      transactionLogPath: apApply.transactionLogPath,
      snapshot: apApply.snapshot,
      final: evidence.cleanup,
      evidencePath,
    },
    null,
    2,
  )}\n`,
);

function registerStateFromApply(observation) {
  return observation
    ? {
        apId: observation.apId,
        exists: observation.exists,
        macAddress: observation.macAddress,
        name: observation.name,
        group: observation.group,
      }
    : null;
}
