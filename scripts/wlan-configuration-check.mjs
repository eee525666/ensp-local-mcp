import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { HuaweiConsoleClient } from "../dist/src/console.js";
import { createMcpServerEnvironment } from "../dist/src/runtime-environment.js";

const serviceRoot = resolve(import.meta.dirname, "..");
const labId = "campus-lifecycle-test";
const managementVlanId = 996;
const serviceVlanId = 997;
const vlanifIpAddress = "198.18.96.1";
const vlanifPrefixLength = 24;
const profileName = "mcp_wlan_test";
const apGroup = "mcp_ap_group";
const wlanId = 1;
const ssid = "MCP-TEST-WIFI";
const passphrase = `Stage16-${randomBytes(18).toString("base64url")}`;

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
  { name: "ensp-wlan-configuration-check", version: "1.0.0" },
  { capabilities: {} },
);
const directConsole = new HuaweiConsoleClient();

let connected = false;
let ac = null;
let beforeManagementVlan;
let beforeSavedManagementVlan;
let beforeServiceVlan;
let beforeSavedServiceVlan;
let beforeVlanif;
let beforeSavedVlanif;
let beforeCapwap;
let beforeSavedCapwap;
let beforeWlan;
let beforeSavedWlan;
let preflightSaveStatus;
let managementVlanPlan;
let managementVlanApply;
let serviceVlanPlan;
let serviceVlanApply;
let vlanifPlan;
let vlanifApply;
let capwapPlan;
let capwapApply;
let wlanPlan;
let wlanApply;
let wlanJournalSanitized;
let cleanupWlanRollback;
let cleanupWlanPersistence;
let cleanupCapwapRollback;
let cleanupCapwapPersistence;
let cleanupVlanifRollback;
let cleanupVlanifPersistence;
let cleanupServiceVlanRollback;
let cleanupServiceVlanPersistence;
let cleanupManagementVlanRollback;
let cleanupManagementVlanPersistence;
let finalWlan;
let finalSavedWlan;
let finalCapwap;
let finalSavedCapwap;
let finalVlanif;
let finalSavedVlanif;
let finalServiceVlan;
let finalSavedServiceVlan;
let finalManagementVlan;
let finalSavedManagementVlan;
let finalSaveStatus;
let managementVlanAttempted = false;
let serviceVlanAttempted = false;
let vlanifAttempted = false;
let capwapAttempted = false;
let wlanAttempted = false;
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

function wlanIdentity() {
  return {
    profileName,
    apGroup,
    wlanId,
    radio: "all",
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
      arguments: {
        labId,
        device: ac.name,
        change,
      },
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

function vlanState(observation) {
  return {
    vlanId: observation.vlanId,
    exists: observation.exists,
    description: observation.description,
  };
}

function vlanifState(observation) {
  return {
    vlanId: observation.vlanId,
    exists: observation.exists,
    ipAddress: observation.ipAddress,
    prefixLength: observation.prefixLength,
    subnetMask: observation.subnetMask,
  };
}

function capwapState(observation) {
  return {
    exists: observation.exists,
    vlanId: observation.vlanId,
  };
}

function wlanState(observation) {
  return {
    exists: observation.exists,
    profileName: observation.profileName,
    apGroup: observation.apGroup,
    wlanId: observation.wlanId,
    radio: observation.radio,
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

function expectedWlanStateFrom(observation) {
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

  beforeManagementVlan = await directConsole.readVlan({
    ...consoleInput(),
    vlanId: managementVlanId,
  });
  beforeSavedManagementVlan = await directConsole.readSavedVlan({
    ...consoleInput(),
    vlanId: managementVlanId,
  });
  beforeServiceVlan = await directConsole.readVlan({
    ...consoleInput(),
    vlanId: serviceVlanId,
  });
  beforeSavedServiceVlan = await directConsole.readSavedVlan({
    ...consoleInput(),
    vlanId: serviceVlanId,
  });
  beforeVlanif = await directConsole.readVlanifIp({
    ...consoleInput(),
    vlanId: managementVlanId,
  });
  beforeSavedVlanif = await directConsole.readSavedVlanifIp({
    ...consoleInput(),
    vlanId: managementVlanId,
  });
  beforeCapwap = await directConsole.readCapwapSource(consoleInput());
  beforeSavedCapwap =
    await directConsole.readSavedCapwapSource(consoleInput());
  beforeWlan = await directConsole.readWlanService({
    ...consoleInput(),
    ...wlanIdentity(),
  });
  beforeSavedWlan = await directConsole.readSavedWlanService({
    ...consoleInput(),
    ...wlanIdentity(),
  });

  for (const [label, observation] of [
    [`VLAN ${managementVlanId}`, beforeManagementVlan],
    [`saved VLAN ${managementVlanId}`, beforeSavedManagementVlan],
    [`VLAN ${serviceVlanId}`, beforeServiceVlan],
    [`saved VLAN ${serviceVlanId}`, beforeSavedServiceVlan],
    [`Vlanif${managementVlanId}`, beforeVlanif],
    [`saved Vlanif${managementVlanId}`, beforeSavedVlanif],
  ]) {
    assert.equal(observation.exists, false, `${label} already exists.`);
  }
  assert.equal(beforeCapwap.exists, false, "CAPWAP source already exists.");
  assert.equal(beforeSavedCapwap.exists, false, "Saved CAPWAP source already exists.");
  assert.equal(beforeWlan.exists, false, "WLAN service already exists.");
  assert.equal(beforeSavedWlan.exists, false, "Saved WLAN service already exists.");
  assert.equal(beforeManagementVlan.exists, beforeSavedManagementVlan.exists);
  assert.equal(beforeServiceVlan.exists, beforeSavedServiceVlan.exists);
  assert.deepEqual(vlanifState(beforeVlanif), vlanifState(beforeSavedVlanif));
  assert.deepEqual(capwapState(beforeCapwap), capwapState(beforeSavedCapwap));
  assert.deepEqual(wlanState(beforeWlan), wlanState(beforeSavedWlan));

  const managementVlanResult = await planAndApply(
    {
      kind: "create_vlan",
      vlanId: managementVlanId,
      description: "MCP-WLAN-MGMT",
    },
    "management VLAN",
    () => {
      managementVlanAttempted = true;
    },
  );
  managementVlanPlan = managementVlanResult.plan;
  managementVlanApply = managementVlanResult.apply;

  const serviceVlanResult = await planAndApply(
    {
      kind: "create_vlan",
      vlanId: serviceVlanId,
      description: "MCP-WLAN-SERVICE",
    },
    "service VLAN",
    () => {
      serviceVlanAttempted = true;
    },
  );
  serviceVlanPlan = serviceVlanResult.plan;
  serviceVlanApply = serviceVlanResult.apply;

  const vlanifResult = await planAndApply(
    {
      kind: "configure_vlanif_ip",
      vlanId: managementVlanId,
      ipAddress: vlanifIpAddress,
      prefixLength: vlanifPrefixLength,
    },
    "management Vlanif",
    () => {
      vlanifAttempted = true;
    },
  );
  vlanifPlan = vlanifResult.plan;
  vlanifApply = vlanifResult.apply;

  const capwapResult = await planAndApply(
    {
      kind: "configure_capwap_source",
      operation: "set",
      vlanId: managementVlanId,
    },
    "CAPWAP source",
    () => {
      capwapAttempted = true;
    },
  );
  capwapPlan = capwapResult.plan;
  capwapApply = capwapResult.apply;
  assert.deepEqual(capwapApply.after, { exists: true, vlanId: managementVlanId });

  const wlanResult = await planAndApply(
    {
      kind: "configure_wlan_service",
      operation: "create",
      profileName,
      apGroup,
      wlanId,
      radio: "all",
      ssid,
      serviceVlanId,
      forwardMode: "direct-forward",
      securityMode: "wpa2-psk-aes",
      passphrase,
    },
    "WLAN service",
    () => {
      wlanAttempted = true;
    },
  );
  wlanPlan = wlanResult.plan;
  wlanApply = wlanResult.apply;
  assert.equal(wlanApply.after?.bindingExists, true);
  assert.equal(wlanApply.after?.securityProfileExists, true);
  assert.equal(wlanApply.after?.ssidProfileExists, true);
  assert.equal(wlanApply.after?.vapProfileExists, true);
  assert.equal(wlanApply.after?.hasCipher, true);

  assert.doesNotMatch(JSON.stringify(wlanPlan), new RegExp(passphrase));
  assert.doesNotMatch(JSON.stringify(wlanApply), new RegExp(passphrase));
  const journalText = await readFile(wlanApply.transactionLogPath, "utf8");
  wlanJournalSanitized = !journalText.includes(passphrase);
  assert.equal(wlanJournalSanitized, true);
} catch (error) {
  primaryError = error;
} finally {
  if (connected && ac !== null && wlanAttempted) {
    cleanupWlanRollback = await runCleanupStep("rollbackWlanService", () =>
      directConsole.rollbackWlanService({
        ...consoleInput(),
        ...wlanIdentity(),
        restore: {
          ...expectedWlanStateFrom(beforeWlan),
          cipher: beforeWlan.cipher,
        },
      }),
    );
    cleanupWlanPersistence = await runCleanupStep("persistWlanService", () =>
      directConsole.persistWlanService({
        ...consoleInput(),
        ...wlanIdentity(),
        expected: expectedWlanStateFrom(beforeSavedWlan),
      }),
    );
    finalWlan = await runCleanupStep("readWlanService", () =>
      directConsole.readWlanService({
        ...consoleInput(),
        ...wlanIdentity(),
      }),
    );
    finalSavedWlan = await runCleanupStep("readSavedWlanService", () =>
      directConsole.readSavedWlanService({
        ...consoleInput(),
        ...wlanIdentity(),
      }),
    );
  }
  if (connected && ac !== null && capwapAttempted) {
    cleanupCapwapRollback = await runCleanupStep("rollbackCapwapSource", () =>
      directConsole.rollbackCapwapSource({
        ...consoleInput(),
        restoreVlanId: beforeCapwap.vlanId,
      }),
    );
    cleanupCapwapPersistence = await runCleanupStep("persistCapwapSource", () =>
      directConsole.persistCapwapSource({
        ...consoleInput(),
        expectedVlanId: beforeSavedCapwap.vlanId,
      }),
    );
    finalCapwap = await runCleanupStep("readCapwapSource", () =>
      directConsole.readCapwapSource(consoleInput()),
    );
    finalSavedCapwap = await runCleanupStep("readSavedCapwapSource", () =>
      directConsole.readSavedCapwapSource(consoleInput()),
    );
  }
  if (connected && ac !== null && vlanifAttempted) {
    cleanupVlanifRollback = await runCleanupStep("rollbackVlanifIp", () =>
      directConsole.rollbackVlanifIp({
        ...consoleInput(),
        vlanId: managementVlanId,
        restore: { exists: beforeVlanif.exists },
      }),
    );
    cleanupVlanifPersistence = await runCleanupStep("persistVlanifIp", () =>
      directConsole.persistVlanifIp({
        ...consoleInput(),
        vlanId: managementVlanId,
        expectedExists: beforeSavedVlanif.exists,
        expectedIpAddress: beforeSavedVlanif.ipAddress,
        expectedPrefixLength: beforeSavedVlanif.prefixLength,
      }),
    );
    finalVlanif = await runCleanupStep("readVlanifIp", () =>
      directConsole.readVlanifIp({
        ...consoleInput(),
        vlanId: managementVlanId,
      }),
    );
    finalSavedVlanif = await runCleanupStep("readSavedVlanifIp", () =>
      directConsole.readSavedVlanifIp({
        ...consoleInput(),
        vlanId: managementVlanId,
      }),
    );
  }
  if (connected && ac !== null && serviceVlanAttempted) {
    cleanupServiceVlanRollback = await runCleanupStep("rollbackServiceVlan", () =>
      directConsole.rollbackVlan({
        ...consoleInput(),
        vlanId: serviceVlanId,
      }),
    );
    cleanupServiceVlanPersistence = await runCleanupStep(
      "persistServiceVlan",
      () =>
        directConsole.persistVlan({
          ...consoleInput(),
          vlanId: serviceVlanId,
          expectedExists: beforeSavedServiceVlan.exists,
          expectedDescription: beforeSavedServiceVlan.description,
        }),
    );
    finalServiceVlan = await runCleanupStep("readServiceVlan", () =>
      directConsole.readVlan({
        ...consoleInput(),
        vlanId: serviceVlanId,
      }),
    );
    finalSavedServiceVlan = await runCleanupStep("readSavedServiceVlan", () =>
      directConsole.readSavedVlan({
        ...consoleInput(),
        vlanId: serviceVlanId,
      }),
    );
  }
  if (connected && ac !== null && managementVlanAttempted) {
    cleanupManagementVlanRollback = await runCleanupStep(
      "rollbackManagementVlan",
      () =>
        directConsole.rollbackVlan({
          ...consoleInput(),
          vlanId: managementVlanId,
        }),
    );
    cleanupManagementVlanPersistence = await runCleanupStep(
      "persistManagementVlan",
      () =>
        directConsole.persistVlan({
          ...consoleInput(),
          vlanId: managementVlanId,
          expectedExists: beforeSavedManagementVlan.exists,
          expectedDescription: beforeSavedManagementVlan.description,
        }),
    );
    finalManagementVlan = await runCleanupStep("readManagementVlan", () =>
      directConsole.readVlan({
        ...consoleInput(),
        vlanId: managementVlanId,
      }),
    );
    finalSavedManagementVlan = await runCleanupStep(
      "readSavedManagementVlan",
      () =>
        directConsole.readSavedVlan({
          ...consoleInput(),
          vlanId: managementVlanId,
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
    managementVlanId,
    serviceVlanId,
    vlanifIpAddress,
    vlanifPrefixLength,
    profileName,
    apGroup,
    wlanId,
    radio: "all",
    ssid,
    forwardMode: "direct-forward",
    securityMode: "wpa2-psk-aes",
    passphrase: "[REDACTED]",
  },
  identity: wlanPlan?.identity ?? capwapPlan?.identity ?? null,
  before: {
    managementVlan: beforeManagementVlan
      ? vlanState(beforeManagementVlan)
      : null,
    managementVlanSaved: beforeSavedManagementVlan
      ? vlanState(beforeSavedManagementVlan)
      : null,
    serviceVlan: beforeServiceVlan ? vlanState(beforeServiceVlan) : null,
    serviceVlanSaved: beforeSavedServiceVlan
      ? vlanState(beforeSavedServiceVlan)
      : null,
    vlanif: beforeVlanif ? vlanifState(beforeVlanif) : null,
    vlanifSaved: beforeSavedVlanif ? vlanifState(beforeSavedVlanif) : null,
    capwap: beforeCapwap ? capwapState(beforeCapwap) : null,
    capwapSaved: beforeSavedCapwap
      ? capwapState(beforeSavedCapwap)
      : null,
    wlan: beforeWlan ? wlanState(beforeWlan) : null,
    wlanSaved: beforeSavedWlan ? wlanState(beforeSavedWlan) : null,
    saveStatus: preflightSaveStatus ?? null,
  },
  transactions: {
    managementVlan: {
      plan: managementVlanPlan ?? null,
      apply: managementVlanApply ?? null,
    },
    serviceVlan: {
      plan: serviceVlanPlan ?? null,
      apply: serviceVlanApply ?? null,
    },
    vlanif: { plan: vlanifPlan ?? null, apply: vlanifApply ?? null },
    capwap: { plan: capwapPlan ?? null, apply: capwapApply ?? null },
    wlan: {
      plan: wlanPlan ?? null,
      apply: wlanApply ?? null,
      transactionJournalSanitized: wlanJournalSanitized ?? null,
    },
  },
  cleanup: {
    wlan: {
      rollback: cleanupWlanRollback ?? null,
      persistence: cleanupWlanPersistence ?? null,
    },
    capwap: {
      rollback: cleanupCapwapRollback ?? null,
      persistence: cleanupCapwapPersistence ?? null,
    },
    vlanif: {
      rollback: cleanupVlanifRollback ?? null,
      persistence: cleanupVlanifPersistence ?? null,
    },
    serviceVlan: {
      rollback: cleanupServiceVlanRollback ?? null,
      persistence: cleanupServiceVlanPersistence ?? null,
    },
    managementVlan: {
      rollback: cleanupManagementVlanRollback ?? null,
      persistence: cleanupManagementVlanPersistence ?? null,
    },
    final: {
      wlanRunning: finalWlan ? wlanState(finalWlan) : null,
      wlanSaved: finalSavedWlan ? wlanState(finalSavedWlan) : null,
      capwapRunning: finalCapwap ? capwapState(finalCapwap) : null,
      capwapSaved: finalSavedCapwap ? capwapState(finalSavedCapwap) : null,
      vlanifRunning: finalVlanif ? vlanifState(finalVlanif) : null,
      vlanifSaved: finalSavedVlanif ? vlanifState(finalSavedVlanif) : null,
      serviceVlanRunning: finalServiceVlan
        ? vlanState(finalServiceVlan)
        : null,
      serviceVlanSaved: finalSavedServiceVlan
        ? vlanState(finalSavedServiceVlan)
        : null,
      managementVlanRunning: finalManagementVlan
        ? vlanState(finalManagementVlan)
        : null,
      managementVlanSaved: finalSavedManagementVlan
        ? vlanState(finalSavedManagementVlan)
        : null,
      saveStatus: finalSaveStatus ?? null,
    },
  },
  cleanupErrors,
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

assert.doesNotMatch(JSON.stringify(evidence), new RegExp(passphrase));
const runtimeDirectory = resolve(serviceRoot, "var", "runtime");
await mkdir(runtimeDirectory, { recursive: true });
const evidencePath = resolve(
  runtimeDirectory,
  "wlan-configuration-check.json",
);
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");

if (primaryError !== null) {
  throw primaryError;
}
if (cleanupErrors.length > 0) {
  throw new Error(`WLAN cleanup failed: ${JSON.stringify(cleanupErrors)}`);
}

assert.equal(managementVlanAttempted, true);
assert.equal(serviceVlanAttempted, true);
assert.equal(vlanifAttempted, true);
assert.equal(capwapAttempted, true);
assert.equal(wlanAttempted, true);
for (const [label, cleanup] of [
  ["WLAN", cleanupWlanRollback],
  ["CAPWAP", cleanupCapwapRollback],
  ["Vlanif", cleanupVlanifRollback],
  ["service VLAN", cleanupServiceVlanRollback],
  ["management VLAN", cleanupManagementVlanRollback],
]) {
  assert.notEqual(cleanup?.status, "failed", `${label} rollback failed.`);
}
for (const [label, persistence] of [
  ["WLAN", cleanupWlanPersistence],
  ["CAPWAP", cleanupCapwapPersistence],
  ["Vlanif", cleanupVlanifPersistence],
  ["service VLAN", cleanupServiceVlanPersistence],
  ["management VLAN", cleanupManagementVlanPersistence],
]) {
  assert.equal(persistence?.status, "verified", `${label} persistence failed.`);
}
assert.equal(finalWlan?.exists, beforeWlan.exists);
assert.equal(finalSavedWlan?.exists, beforeSavedWlan.exists);
assert.deepEqual(capwapState(finalCapwap), capwapState(beforeCapwap));
assert.deepEqual(capwapState(finalSavedCapwap), capwapState(beforeSavedCapwap));
assert.deepEqual(vlanifState(finalVlanif), vlanifState(beforeVlanif));
assert.deepEqual(vlanifState(finalSavedVlanif), vlanifState(beforeSavedVlanif));
assert.equal(finalServiceVlan?.exists, beforeServiceVlan.exists);
assert.equal(finalSavedServiceVlan?.exists, beforeSavedServiceVlan.exists);
assert.equal(finalManagementVlan?.exists, beforeManagementVlan.exists);
assert.equal(
  finalSavedManagementVlan?.exists,
  beforeSavedManagementVlan.exists,
);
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
      capwapPlanId: capwapPlan.planId,
      wlanPlanId: wlanPlan.planId,
      wlanApplyStatus: wlanApply.status,
      transactionLogPath: wlanApply.transactionLogPath,
      snapshot: wlanApply.snapshot,
      passphraseRedacted: true,
      final: evidence.cleanup.final,
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
