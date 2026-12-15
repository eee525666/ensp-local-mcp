import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureWlanServiceChange,
  ConfigureWlanServiceChangeRequest,
  StoredWlanServicePlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedObservation,
  normalizedWlanServiceObservation,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  VlanObservation,
  WlanServiceApplyResult,
  WlanServiceObservation,
  WlanServicePersistenceResult,
  WlanServiceRollbackResult,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface WlanServicePrecheck {
  target: ExecutionTarget;
  currentVlan: VlanObservation;
  current: WlanServiceObservation;
  currentSaved: WlanServiceObservation;
}

interface WlanServiceRecovery {
  status: TransactionStatus;
  rollback: WlanServiceRollbackResult;
  persistence: WlanServicePersistenceResult | null;
  persistenceError: unknown;
}

type WlanServiceIdentity = {
  profileName: string;
  apGroup: string;
  wlanId: number;
  radio: 0 | 1 | "all";
};

export async function planConfigureWlanService(
  request: ConfigureWlanServiceChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredWlanServicePlan; result: Record<string, unknown> }> {
  const normalized = normalizeChange(request.change);
  const serviceVlanId =
    normalized.operation === "create" ? normalized.serviceVlanId : null;
  let beforeVlan: VlanObservation | null = null;
  if (serviceVlanId !== null) {
    beforeVlan = await support.configurator.readVlan({
      port: target.consolePort,
      expectedModel: target.device.model,
      vlanId: serviceVlanId,
    });
    if (!beforeVlan.exists) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        `Service VLAN ${serviceVlanId} must exist before creating a WLAN service.`,
        { vlan: normalizedObservation(beforeVlan) },
      );
    }
  }
  const before = await support.configurator.readWlanService({
    port: target.consolePort,
    expectedModel: target.device.model,
    ...normalized,
  });
  const beforeSaved = await support.configurator.readSavedWlanService({
    port: target.consolePort,
    expectedModel: target.device.model,
    ...normalized,
  });
  assertWlanStateAgree(before, beforeSaved);
  assertWlanCanChange(before, normalized.operation);

  const createdAt = now();
  const plan: StoredWlanServicePlan = {
    id: randomUUID(),
    kind: "configure_wlan_service",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    operation: normalized.operation,
    profileName: normalized.profileName,
    apGroup: normalized.apGroup,
    wlanId: normalized.wlanId,
    radio: normalized.radio,
    ssid: normalized.operation === "create" ? normalized.ssid : null,
    serviceVlanId,
    forwardMode:
      normalized.operation === "create"
        ? normalized.forwardMode
        : "direct-forward",
    securityMode:
      normalized.operation === "create" ? normalized.securityMode : null,
    passphrase:
      normalized.operation === "create" ? normalized.passphrase ?? "" : "",
    before,
    beforeSaved,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return {
    plan,
    result: projectPlan(plan, target.topology.warnings, beforeVlan),
  };
}

export async function applyConfigureWlanService(
  plan: StoredWlanServicePlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const common = {
    profileName: plan.profileName,
    apGroup: plan.apGroup,
    wlanId: plan.wlanId,
    radio: plan.radio,
  };
  const rollbackService = async (
    context: WlanServicePrecheck,
  ): Promise<WlanServiceRollbackResult> => {
    try {
      return await configurator.rollbackWlanService({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        ...common,
        restore: restoreState(plan.before),
      });
    } catch (error) {
      const appError = asAppError(error);
      return {
        status: "failed",
        before: context.current,
        after: null,
        output: "",
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  };

  const outcome = await runner.run<
    WlanServicePrecheck,
    WlanServiceApplyResult,
    WlanServicePersistenceResult,
    WlanServiceRollbackResult,
    WlanServiceRecovery
  >({
    plan,
    snapshotVlanId: plan.serviceVlanId ?? 1,
    change: projectChange(plan),
    async precheck() {
      const target = await support.precheckPlan(plan);
      let currentVlan: VlanObservation;
      if (plan.serviceVlanId === null) {
        currentVlan = {
          vlanId: 1,
          exists: true,
          description: null,
          prompt: "<Huawei>",
          output: "",
        };
      } else {
        currentVlan = await configurator.readVlan({
          port: target.consolePort,
          expectedModel: target.device.model,
          vlanId: plan.serviceVlanId,
        });
        if (!currentVlan.exists) {
          throw new AppError(
            "CHANGE_PRECONDITION_FAILED",
            `Service VLAN ${plan.serviceVlanId} disappeared after planning.`,
            { vlan: normalizedObservation(currentVlan) },
          );
        }
      }
      const current = await configurator.readWlanService({
        port: target.consolePort,
        expectedModel: target.device.model,
        ...common,
      });
      const currentSaved = await configurator.readSavedWlanService({
        port: target.consolePort,
        expectedModel: target.device.model,
        ...common,
      });
      assertWlanStateUnchanged(plan.before, current, plan.id, "running");
      assertWlanStateUnchanged(plan.beforeSaved, currentSaved, plan.id, "saved");
      assertWlanStateAgree(current, currentSaved);
      assertWlanCanChange(current, plan.operation);
      return {
        context: { target, currentVlan, current, currentSaved },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          serviceVlan: normalizedObservation(currentVlan),
          running: normalizedWlanServiceObservation(current),
          saved: normalizedWlanServiceObservation(currentSaved),
          deviceIdentity: target.identity,
        },
      };
    },
    async readRunningConfiguration(context) {
      return configurator.readRunningConfiguration({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
      });
    },
    async apply(context) {
      return plan.operation === "create"
        ? configurator.applyWlanService({
            port: context.target.consolePort,
            expectedModel: context.target.device.model,
            operation: "create",
            ...common,
            ssid: plan.ssid as string,
            serviceVlanId: plan.serviceVlanId as number,
            forwardMode: plan.forwardMode,
            securityMode: plan.securityMode as "wpa2-psk-aes" | "open",
            passphrase:
              plan.securityMode === "wpa2-psk-aes" ? plan.passphrase : null,
          })
        : configurator.applyWlanService({
            port: context.target.consolePort,
            expectedModel: context.target.device.model,
            operation: "remove",
            ...common,
          });
    },
    applySucceeded(applied) {
      return applied.status === "verified";
    },
    applyDetails(applied) {
      return {
        mutationAttempted: applied.mutationAttempted,
        outputBytes: Buffer.byteLength(applied.output, "utf8"),
        before: normalizedWlanServiceObservation(applied.before),
        after: applied.after
          ? normalizedWlanServiceObservation(applied.after)
          : null,
      };
    },
    applyError(applied) {
      return applied.error ?? null;
    },
    readback(_context, applied) {
      return {
        verified: wlanMatchesTarget(applied.after, plan),
        details: {
          expected: expectedWlanState(plan),
          observed: applied.after
            ? normalizedWlanServiceObservation(applied.after)
            : null,
        },
      };
    },
    async save(context) {
      return configurator.persistWlanService({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        ...common,
        expected: expectedWlanState(plan),
      });
    },
    saveSucceeded(saved) {
      return (
        saved.status === "verified" &&
        wlanMatchesExpected(saved.after, expectedWlanState(plan))
      );
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: saved.before
          ? normalizedWlanServiceObservation(saved.before)
          : null,
        savedAfter: saved.after
          ? normalizedWlanServiceObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readWlanService({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        ...common,
      });
      const expected = expectedWlanState(plan);
      return {
        verified:
          wlanMatchesExpected(running, expected) &&
          wlanMatchesExpected(saved.after, expected),
        details: {
          running: normalizedWlanServiceObservation(running),
          saved: saved.after
            ? normalizedWlanServiceObservation(saved.after)
            : null,
          expected,
        },
      };
    },
    rollback: rollbackService,
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        rollback.after !== null &&
        wlanMatchesRestore(rollback.after, plan.before)
      );
    },
    async recover(context) {
      const rollback = await rollbackService(context);
      if (
        rollback.status === "failed" ||
        rollback.after === null ||
        !wlanMatchesRestore(rollback.after, plan.before)
      ) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistWlanService({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          ...common,
          expected: expectedWlanStateFromObservation(plan.beforeSaved),
        });
        return {
          status:
            persistence.after !== null &&
            wlanMatchesRestore(persistence.after, plan.beforeSaved)
              ? "rolled_back"
              : "saved_not_rolled_back",
          rollback,
          persistence,
          persistenceError: null,
        };
      } catch (error) {
        return {
          status: "saved_not_rolled_back",
          rollback,
          persistence: null,
          persistenceError: error,
        };
      }
    },
    recoveryStatus(recovery) {
      return recovery.status;
    },
  });

  return projectOutcome(plan, outcome, now);
}

function normalizeChange(change: ConfigureWlanServiceChange) {
  const radio = change.radio ?? "all";
  if (radio !== 0 && radio !== 1 && radio !== "all") {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN radio must be 0, 1, or all.",
    );
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(change.profileName)) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN profileName must be 1..32 safe ASCII characters.",
    );
  }
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(change.apGroup) ||
    change.apGroup.toLowerCase() === "default"
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN apGroup must be 1..32 safe ASCII characters and must not be default.",
    );
  }
  if (
    !Number.isInteger(change.wlanId) ||
    change.wlanId < 1 ||
    change.wlanId > 16
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN ID must be an integer from 1 through 16.",
    );
  }
  if (change.operation === "remove") {
    return {
      operation: "remove" as const,
      profileName: change.profileName,
      apGroup: change.apGroup,
      wlanId: change.wlanId,
      radio,
    };
  }
  if (!/^[\x21-\x7e]{1,32}$/.test(change.ssid)) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN SSID must be 1..32 visible ASCII characters without whitespace.",
    );
  }
  if (
    !Number.isInteger(change.serviceVlanId) ||
    change.serviceVlanId < 2 ||
    change.serviceVlanId > 4094
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN service VLAN ID must be an integer from 2 through 4094.",
    );
  }
  const forwardMode = change.forwardMode ?? "direct-forward";
  if (forwardMode !== "direct-forward" && forwardMode !== "tunnel") {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN forwardMode must be direct-forward or tunnel.",
    );
  }
  if (change.securityMode === "wpa2-psk-aes") {
    if (
      change.passphrase === undefined ||
      !/^[\x21-\x7e]{8,63}$/.test(change.passphrase)
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "WPA2 passphrase must be 8..63 visible ASCII characters without whitespace.",
      );
    }
  } else if (change.securityMode === "open") {
    if (change.passphrase !== undefined) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "Open WLAN security must not include a passphrase.",
      );
    }
  } else {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN securityMode must be wpa2-psk-aes or open.",
    );
  }
  return {
    operation: "create" as const,
    profileName: change.profileName,
    apGroup: change.apGroup,
    wlanId: change.wlanId,
    radio,
    ssid: change.ssid,
    serviceVlanId: change.serviceVlanId,
    forwardMode,
    securityMode: change.securityMode,
    passphrase: change.passphrase,
  };
}

function assertWlanCanChange(
  observation: WlanServiceObservation,
  operation: "create" | "remove",
): void {
  if (operation === "create") {
    if (
      observation.securityProfileExists ||
      observation.ssidProfileExists ||
      observation.vapProfileExists ||
      observation.bindingExists
    ) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "A WLAN profile or AP-group binding with the requested name already exists.",
        { observation: normalizedWlanServiceObservation(observation) },
      );
    }
    return;
  }
  if (
    !observation.apGroupExists ||
    !observation.securityProfileExists ||
    !observation.ssidProfileExists ||
    !observation.vapProfileExists ||
    !observation.bindingExists
  ) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The complete WLAN service profiles and AP-group binding do not exist.",
      { observation: normalizedWlanServiceObservation(observation) },
    );
  }
}

function assertWlanStateAgree(
  running: WlanServiceObservation,
  saved: WlanServiceObservation,
): void {
  if (!wlanMatchesRestore(running, saved)) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "Running and startup WLAN service configurations disagree.",
      {
        running: normalizedWlanServiceObservation(running),
        saved: normalizedWlanServiceObservation(saved),
      },
    );
  }
}

function assertWlanStateUnchanged(
  expected: WlanServiceObservation,
  observed: WlanServiceObservation,
  planId: string,
  state: "running" | "saved",
): void {
  if (!wlanMatchesRestore(expected, observed)) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `The ${state} WLAN service state changed after planning.`,
      {
        planId,
        expected: normalizedWlanServiceObservation(expected),
        observed: normalizedWlanServiceObservation(observed),
      },
    );
  }
}

function expectedWlanState(plan: StoredWlanServicePlan) {
  if (plan.operation === "remove") {
    return {
      apGroupExists: false,
      securityProfileExists: false,
      ssidProfileExists: false,
      vapProfileExists: false,
      bindingExists: false,
      ssid: null,
      serviceVlanId: null,
      forwardMode: null,
      securityMode: null,
      hasCipher: false,
    } as const;
  }
  return {
    apGroupExists: true,
    securityProfileExists: true,
    ssidProfileExists: true,
    vapProfileExists: true,
    bindingExists: true,
    ssid: plan.ssid,
    serviceVlanId: plan.serviceVlanId,
    forwardMode: plan.forwardMode,
    securityMode: plan.securityMode,
    hasCipher: plan.securityMode === "wpa2-psk-aes",
  };
}

function expectedWlanStateFromObservation(observation: WlanServiceObservation) {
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

function restoreState(
  observation: WlanServiceObservation,
): Pick<
  WlanServiceObservation,
  | "apGroupExists"
  | "securityProfileExists"
  | "ssidProfileExists"
  | "vapProfileExists"
  | "bindingExists"
  | "ssid"
  | "serviceVlanId"
  | "forwardMode"
  | "securityMode"
  | "hasCipher"
  | "cipher"
> {
  return {
    ...expectedWlanStateFromObservation(observation),
    cipher: observation.cipher,
  };
}

function wlanMatchesTarget(
  observation: WlanServiceObservation | null,
  plan: StoredWlanServicePlan,
): boolean {
  return wlanMatchesExpected(observation, expectedWlanState(plan));
}

function wlanMatchesExpected(
  observation: WlanServiceObservation | null,
  expected: ReturnType<typeof expectedWlanState> | ReturnType<typeof expectedWlanStateFromObservation>,
): boolean {
  return (
    observation !== null &&
    observation.apGroupExists === expected.apGroupExists &&
    observation.securityProfileExists === expected.securityProfileExists &&
    observation.ssidProfileExists === expected.ssidProfileExists &&
    observation.vapProfileExists === expected.vapProfileExists &&
    observation.bindingExists === expected.bindingExists &&
    observation.ssid === expected.ssid &&
    observation.serviceVlanId === expected.serviceVlanId &&
    observation.forwardMode === expected.forwardMode &&
    observation.securityMode === expected.securityMode &&
    observation.hasCipher === expected.hasCipher
  );
}

function wlanMatchesRestore(
  observation: WlanServiceObservation,
  restore: Pick<
    WlanServiceObservation,
    | "apGroupExists"
    | "securityProfileExists"
    | "ssidProfileExists"
    | "vapProfileExists"
    | "bindingExists"
    | "ssid"
    | "serviceVlanId"
    | "forwardMode"
    | "securityMode"
    | "hasCipher"
  >,
): boolean {
  return wlanMatchesExpected(observation, restore);
}

function projectChange(plan: StoredWlanServicePlan) {
  return plan.operation === "remove"
    ? {
        kind: "configure_wlan_service",
        operation: "remove",
        profileName: plan.profileName,
        apGroup: plan.apGroup,
        wlanId: plan.wlanId,
        radio: plan.radio,
      }
    : {
        kind: "configure_wlan_service",
        operation: "create",
        profileName: plan.profileName,
        apGroup: plan.apGroup,
        wlanId: plan.wlanId,
        radio: plan.radio,
        ssid: plan.ssid,
        serviceVlanId: plan.serviceVlanId,
        forwardMode: plan.forwardMode,
        securityMode: plan.securityMode,
        passphrase: "[REDACTED]",
      };
}

function projectPlan(
  plan: StoredWlanServicePlan,
  warnings: string[],
  serviceVlan: VlanObservation | null,
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: plan.kind,
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        operation: plan.operation,
        profileName: plan.profileName,
        apGroup: plan.apGroup,
        wlanId: plan.wlanId,
        radio: plan.radio,
        ssid: plan.ssid,
        serviceVlanId: plan.serviceVlanId,
        forwardMode: plan.forwardMode,
        securityMode: plan.securityMode,
        before: normalizedWlanServiceObservation(plan.before),
        beforeSaved: normalizedWlanServiceObservation(plan.beforeSaved),
        identity: plan.identity,
      }),
    )
    .digest("hex");
  return {
    planId: plan.id,
    status: "planned",
    createdAt: plan.createdAt.toISOString(),
    expiresAt: plan.expiresAt.toISOString(),
    planFingerprint: fingerprint,
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: projectChange(plan),
    before: {
      running: normalizedWlanServiceObservation(plan.before),
      saved: normalizedWlanServiceObservation(plan.beforeSaved),
      serviceVlan: serviceVlan ? normalizedObservation(serviceVlan) : null,
    },
    after: expectedWlanState(plan),
    difference: [
      {
        path: `/wlan/service/${plan.profileName}`,
        operation: plan.operation === "create" ? "add" : "remove",
        binding: {
          apGroup: plan.apGroup,
          wlanId: plan.wlanId,
          radio: plan.radio,
        },
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence:
        plan.operation === "create"
          ? [
              "system-view",
              "wlan",
              `security-profile name ${plan.profileName}`,
              plan.securityMode === "open"
                ? "security open"
                : "security wpa2 psk pass-phrase [REDACTED] aes",
              "quit",
              `ssid-profile name ${plan.profileName}`,
              `ssid ${plan.ssid}`,
              "quit",
              `vap-profile name ${plan.profileName}`,
              `forward-mode ${plan.forwardMode}`,
              `service-vlan vlan-id ${plan.serviceVlanId}`,
              `ssid-profile ${plan.profileName}`,
              `security-profile ${plan.profileName}`,
              "quit",
              `ap-group name ${plan.apGroup}`,
              `vap-profile ${plan.profileName} wlan ${plan.wlanId} radio ${plan.radio}`,
              "quit",
              "quit",
              "return",
              "display current-configuration",
              "save",
              "display saved-configuration",
            ]
          : [
              "system-view",
              "wlan",
              `ap-group name ${plan.apGroup}`,
              `undo vap-profile ${plan.profileName} wlan ${plan.wlanId} radio ${plan.radio}`,
              "quit",
              `undo vap-profile name ${plan.profileName}`,
              `undo ssid-profile name ${plan.profileName}`,
              `undo security-profile name ${plan.profileName}`,
              "quit",
              "return",
              "display current-configuration",
              "save",
              "display saved-configuration",
            ],
    },
    inverse: {
      kind: "restore_wlan_service",
      sequence: [
        "unbind the exact AP-group radio slot",
        "delete vap/ssid/security profiles in reverse order",
        `restore AP group existence: ${plan.before.apGroupExists}`,
        "restore saved configuration and verify running/startup state",
      ],
    },
    preconditions: {
      targetDevice: "Huawei AC-series controller with V200R007+ WLAN templates",
      profileUniqueness:
        "security, SSID, VAP profile names and AP-group binding must be absent for create and complete for remove",
      serviceVlan:
        "service VLAN must already exist on the AC",
      runningAndSaved:
        "running and startup WLAN configuration must agree before planning and apply",
    },
    identity: plan.identity,
    warnings: [
      ...warnings,
      "Plaintext WLAN passphrases are never returned, persisted in transaction logs, or included in evidence.",
      "WLAN changes use only fixed AC template commands and never invoke arbitrary CLI passthrough.",
    ],
  };
}

function projectOutcome(
  plan: StoredWlanServicePlan,
  outcome: TransactionRunResult<
    WlanServiceApplyResult,
    WlanServicePersistenceResult,
    WlanServiceRollbackResult,
    WlanServiceRecovery
  >,
  now: () => Date,
): Record<string, unknown> {
  const base = {
    planId: plan.id,
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: projectChange(plan),
    identity: plan.identity,
  };
  if (outcome.phase === "committed") {
    const applied = requireApplied(outcome);
    return {
      ...base,
      status: "verified",
      appliedAt: now().toISOString(),
      before: normalizedWlanServiceObservation(applied.before),
      after: applied.after
        ? normalizedWlanServiceObservation(applied.after)
        : null,
      persistence: "startup_configuration",
      snapshot: outcome.snapshot,
      persisted: outcome.persistence?.after
        ? normalizedWlanServiceObservation(outcome.persistence.after)
        : null,
      transactionLogPath: outcome.transactionLogPath,
      transaction: outcome.transaction,
    };
  }
  if (outcome.phase === "snapshot_failed") {
    return {
      ...base,
      status: "not_committed",
      observedAt: now().toISOString(),
      snapshot: outcome.snapshot,
      snapshotError: outcome.error,
      persistence: "startup_configuration",
      transactionLogPath: outcome.transactionLogPath,
      transaction: outcome.transaction,
    };
  }
  if (outcome.phase === "apply_failed") {
    const applied = requireApplied(outcome);
    return {
      ...base,
      status:
        outcome.status === "rolled_back"
          ? "rolled_back"
          : "rollback_failed",
      observedAt: now().toISOString(),
      before: normalizedWlanServiceObservation(applied.before),
      after: applied.after
        ? normalizedWlanServiceObservation(applied.after)
        : null,
      applyError: applied.error ?? outcome.error,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            after: outcome.rollback.after
              ? normalizedWlanServiceObservation(outcome.rollback.after)
              : null,
            error: outcome.rollback.error ?? null,
          }
        : null,
      snapshot: outcome.snapshot,
      transactionLogPath: outcome.transactionLogPath,
      transaction: outcome.transaction,
    };
  }
  const recovery = outcome.recovery;
  if (!recovery) {
    throw new Error("Commit failure did not provide WLAN recovery details.");
  }
  return {
    ...base,
    status: recovery.status,
    observedAt: now().toISOString(),
    snapshot: outcome.snapshot,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: {
      status: recovery.status,
      rollback: {
        status: recovery.rollback.status,
        after: recovery.rollback.after
          ? normalizedWlanServiceObservation(recovery.rollback.after)
          : null,
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            after: recovery.persistence.after
              ? normalizedWlanServiceObservation(recovery.persistence.after)
              : null,
            error: recovery.persistence.error ?? null,
          }
        : {
            status: "failed",
            error:
              recovery.persistenceError === null
                ? null
                : asAppError(recovery.persistenceError),
          },
    },
    transactionLogPath: outcome.transactionLogPath,
    transaction: outcome.transaction,
  };
}

function requireApplied<TApplied, TSaved, TRollback, TRecovery>(
  outcome: TransactionRunResult<TApplied, TSaved, TRollback, TRecovery>,
): TApplied {
  if (outcome.applied === null) {
    throw new Error("Transaction outcome did not include an apply result.");
  }
  return outcome.applied;
}
