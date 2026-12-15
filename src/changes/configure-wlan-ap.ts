import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureWlanApChange,
  ConfigureWlanApChangeRequest,
  StoredWlanApPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedWlanApObservation,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  WlanApApplyResult,
  WlanApConfigObservation,
  WlanApGroupObservation,
  WlanApPersistenceResult,
  WlanApRollbackResult,
} from "../console.js";
import { normalizeMacAddress } from "../console.js";
import { AppError, asAppError } from "../errors.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface WlanApPrecheck {
  target: ExecutionTarget;
  current: WlanApConfigObservation;
  currentSaved: WlanApConfigObservation;
  currentRegistry: WlanApConfigObservation[];
  currentSavedRegistry: WlanApConfigObservation[];
  currentGroups: WlanApGroupObservation;
}

interface WlanApRecovery {
  status: TransactionStatus;
  rollback: WlanApRollbackResult;
  persistence: WlanApPersistenceResult | null;
  persistenceError: unknown;
}

type WlanApExpected = Pick<
  WlanApConfigObservation,
  "exists" | "macAddress" | "name" | "group"
>;

export async function planConfigureWlanAp(
  request: ConfigureWlanApChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredWlanApPlan; result: Record<string, unknown> }> {
  const normalized = normalizeChange(request.change);
  const configurator = support.configurator;
  const currentRegistry = await configurator.readWlanApRegistry({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  const currentSavedRegistry = await configurator.readSavedWlanApRegistry({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  const current = findAp(currentRegistry, normalized.apId);
  const currentSaved = findAp(currentSavedRegistry, normalized.apId);
  const currentGroups = await configurator.readWlanApGroups({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  assertCanChange(
    normalized,
    current,
    currentSaved,
    currentRegistry,
    currentSavedRegistry,
    currentGroups,
  );

  const createdAt = now();
  const plan: StoredWlanApPlan = {
    id: randomUUID(),
    kind: "configure_wlan_ap",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    operation: normalized.operation,
    apId: normalized.apId,
    apMac: normalized.operation === "register" ? normalized.apMac : null,
    apName: normalized.operation === "register" ? normalized.apName : null,
    apGroup:
      normalized.operation === "register" ? normalized.apGroup : null,
    before: current,
    beforeSaved: currentSaved,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return {
    plan,
    result: projectPlan(plan, target.topology.warnings),
  };
}

export async function applyConfigureWlanAp(
  plan: StoredWlanApPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const expected = expectedWlanAp(plan);
  const rollbackAp = async (
    context: WlanApPrecheck,
  ): Promise<WlanApRollbackResult> => {
    try {
      return await configurator.rollbackWlanAp({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        apId: plan.apId,
        restore: wlanApExpectedFromObservation(plan.before),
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
    WlanApPrecheck,
    WlanApApplyResult,
    WlanApPersistenceResult,
    WlanApRollbackResult,
    WlanApRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: projectChange(plan),
    async precheck() {
      const target = await support.precheckPlan(plan);
      const currentRegistry = await configurator.readWlanApRegistry({
        port: target.consolePort,
        expectedModel: target.device.model,
      });
      const current = findAp(currentRegistry, plan.apId);
      if (
        !wlanApMatchesExpected(
          current,
          wlanApExpectedFromObservation(plan.before),
        )
      ) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The target running WLAN AP registration changed after planning.",
          {
            planId: plan.id,
            expected: normalizedWlanApObservation(plan.before),
            observed: normalizedWlanApObservation(current),
          },
        );
      }
      const currentSavedRegistry =
        await configurator.readSavedWlanApRegistry({
          port: target.consolePort,
          expectedModel: target.device.model,
        });
      const currentSaved = findAp(currentSavedRegistry, plan.apId);
      if (
        !wlanApMatchesExpected(
          currentSaved,
          wlanApExpectedFromObservation(plan.beforeSaved),
        )
      ) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The target startup WLAN AP registration changed after planning.",
          {
            planId: plan.id,
            expected: normalizedWlanApObservation(plan.beforeSaved),
            observed: normalizedWlanApObservation(currentSaved),
          },
        );
      }
      const currentGroups = await configurator.readWlanApGroups({
        port: target.consolePort,
        expectedModel: target.device.model,
      });
      assertCanChange(
        normalizedPlanChange(plan),
        current,
        currentSaved,
        currentRegistry,
        currentSavedRegistry,
        currentGroups,
      );
      return {
        context: {
          target,
          current,
          currentSaved,
          currentRegistry,
          currentSavedRegistry,
          currentGroups,
        },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          running: normalizedWlanApObservation(current),
          saved: normalizedWlanApObservation(currentSaved),
          apGroups: currentGroups.groups,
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
      return plan.operation === "register"
        ? configurator.applyWlanAp({
            port: context.target.consolePort,
            expectedModel: context.target.device.model,
            operation: "register",
            apId: plan.apId,
            apMac: plan.apMac as string,
            apName: plan.apName as string,
            apGroup: plan.apGroup as string,
          })
        : configurator.applyWlanAp({
            port: context.target.consolePort,
            expectedModel: context.target.device.model,
            operation: "remove",
            apId: plan.apId,
          });
    },
    applySucceeded(applied) {
      return applied.status === "verified";
    },
    applyDetails(applied) {
      return {
        mutationAttempted: applied.mutationAttempted,
        outputBytes: Buffer.byteLength(applied.output, "utf8"),
        before: normalizedWlanApObservation(applied.before),
        after: applied.after
          ? normalizedWlanApObservation(applied.after)
          : null,
      };
    },
    applyError(applied) {
      return applied.error ?? null;
    },
    readback(_context, applied) {
      return {
        verified: wlanApMatchesExpected(applied.after, expected),
        details: {
          expected,
          observed: applied.after
            ? normalizedWlanApObservation(applied.after)
            : null,
        },
      };
    },
    async save(context) {
      return configurator.persistWlanAp({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        apId: plan.apId,
        expected,
      });
    },
    saveSucceeded(saved) {
      return (
        saved.status === "verified" &&
        wlanApMatchesExpected(saved.after, expected)
      );
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: saved.before
          ? normalizedWlanApObservation(saved.before)
          : null,
        savedAfter: saved.after
          ? normalizedWlanApObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readWlanApRegistration({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        apId: plan.apId,
      });
      return {
        verified:
          wlanApMatchesExpected(running, expected) &&
          wlanApMatchesExpected(saved.after, expected),
        details: {
          running: normalizedWlanApObservation(running),
          saved: saved.after
            ? normalizedWlanApObservation(saved.after)
            : null,
          expected,
        },
      };
    },
    rollback: rollbackAp,
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        wlanApMatchesExpected(
          rollback.after,
          wlanApExpectedFromObservation(plan.before),
        )
      );
    },
    async recover(context) {
      const rollback = await rollbackAp(context);
      if (
        rollback.status === "failed" ||
        !wlanApMatchesExpected(
          rollback.after,
          wlanApExpectedFromObservation(plan.before),
        )
      ) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const expectedSaved = wlanApExpectedFromObservation(plan.beforeSaved);
        const persistence = await configurator.persistWlanAp({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          apId: plan.apId,
          expected: expectedSaved,
        });
        return {
          status: wlanApMatchesExpected(persistence.after, expectedSaved)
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

function normalizeChange(change: ConfigureWlanApChange) {
  if (!Number.isInteger(change.apId) || change.apId < 0 || change.apId > 8191) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN AP ID must be an integer from 0 through 8191.",
    );
  }
  if (change.operation === "remove") {
    return {
      operation: "remove" as const,
      apId: change.apId,
    };
  }
  const apMac = normalizeWlanApMac(change.apMac);
  if (apMac === null) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN AP MAC must be a non-zero, non-broadcast unicast address.",
    );
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(change.apName)) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN AP name must be 1..32 safe ASCII characters.",
    );
  }
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(change.apGroup) ||
    change.apGroup.toLowerCase() === "default"
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN AP group must be 1..32 safe ASCII characters and must not be default.",
    );
  }
  return {
    operation: "register" as const,
    apId: change.apId,
    apMac,
    apName: change.apName,
    apGroup: change.apGroup,
  };
}

function normalizeWlanApMac(value: string): string | null {
  if (
    !/^(?:[0-9A-Fa-f]{4}(?:[-:][0-9A-Fa-f]{4}){2}|[0-9A-Fa-f]{2}(?:[-:][0-9A-Fa-f]{2}){5})$/.test(
      value,
    )
  ) {
    return null;
  }
  const normalized = normalizeMacAddress(value);
  if (
    normalized === null ||
    normalized === "000000000000" ||
    normalized === "FFFFFFFFFFFF" ||
    (Number.parseInt(normalized.slice(0, 2), 16) & 1) === 1
  ) {
    return null;
  }
  return normalized
    .toLowerCase()
    .replace(/^(.{4})(.{4})(.{4})$/, "$1-$2-$3");
}

function assertCanChange(
  change: ReturnType<typeof normalizeChange>,
  current: WlanApConfigObservation,
  currentSaved: WlanApConfigObservation,
  currentRegistry: WlanApConfigObservation[],
  currentSavedRegistry: WlanApConfigObservation[],
  currentGroups: WlanApGroupObservation,
): void {
  if (change.operation === "register") {
    if (!currentGroups.groups.includes(change.apGroup)) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        `WLAN AP group ${change.apGroup} must exist before registering an AP.`,
        { apGroup: change.apGroup, groups: currentGroups.groups },
      );
    }
    for (const [state, registry] of [
      ["running", currentRegistry],
      ["startup", currentSavedRegistry],
    ] as const) {
      const idCollision = registry.find((entry) => entry.apId === change.apId);
      if (idCollision) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          `WLAN AP ID ${change.apId} already exists in the ${state} configuration.`,
          { apId: change.apId, observed: normalizedWlanApObservation(idCollision) },
        );
      }
      const macCollision = registry.find(
        (entry) =>
          normalizeMacAddress(entry.macAddress) ===
          normalizeMacAddress(change.apMac),
      );
      if (macCollision) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          `WLAN AP MAC ${change.apMac} is already used by AP ${macCollision.apId} in the ${state} configuration.`,
          {
            apMac: change.apMac,
            observed: normalizedWlanApObservation(macCollision),
          },
        );
      }
      const nameCollision = registry.find(
        (entry) => entry.name === change.apName,
      );
      if (nameCollision) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          `WLAN AP name ${change.apName} is already used by AP ${nameCollision.apId} in the ${state} configuration.`,
          {
            apName: change.apName,
            observed: normalizedWlanApObservation(nameCollision),
          },
        );
      }
    }
    return;
  }
  if (!current.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `WLAN AP ID ${change.apId} does not exist in the running configuration.`,
      { observed: normalizedWlanApObservation(current) },
    );
  }
  if (!currentSaved.exists) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      `WLAN AP ID ${change.apId} is missing from the startup configuration.`,
      { observed: normalizedWlanApObservation(currentSaved) },
    );
  }
  if (
    !wlanApMatchesExpected(
      currentSaved,
      wlanApExpectedFromObservation(current),
    )
  ) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "Running and startup WLAN AP registrations disagree.",
      {
        running: normalizedWlanApObservation(current),
        saved: normalizedWlanApObservation(currentSaved),
      },
    );
  }
}

function findAp(
  registry: WlanApConfigObservation[],
  apId: number,
): WlanApConfigObservation {
  return (
    registry.find((entry) => entry.apId === apId) ?? {
      apId,
      exists: false,
      macAddress: null,
      name: null,
      group: null,
      prompt: "<Huawei>",
      output: "",
    }
  );
}

function wlanApRegistryMatches(
  observed: WlanApConfigObservation[],
  expected: WlanApConfigObservation[],
): boolean {
  if (observed.length !== expected.length) {
    return false;
  }
  const byId = new Map(observed.map((entry) => [entry.apId, entry]));
  return expected.every((entry) => {
    const candidate = byId.get(entry.apId);
    return (
      candidate !== undefined &&
      wlanApMatchesExpected(
        candidate,
        wlanApExpectedFromObservation(entry),
      )
    );
  });
}

function wlanApMatchesExpected(
  observation: WlanApConfigObservation | null,
  expected: WlanApExpected,
): boolean {
  if (observation === null || observation.exists !== expected.exists) {
    return false;
  }
  if (!expected.exists) {
    return (
      observation.macAddress === null &&
      observation.name === null &&
      observation.group === null
    );
  }
  return (
    normalizeMacAddress(observation.macAddress) ===
      normalizeMacAddress(expected.macAddress) &&
    observation.name === expected.name &&
    observation.group === expected.group
  );
}

function expectedWlanAp(plan: StoredWlanApPlan): WlanApExpected {
  return plan.operation === "register"
    ? {
        exists: true,
        macAddress: plan.apMac,
        name: plan.apName,
        group: plan.apGroup,
      }
    : {
        exists: false,
        macAddress: null,
        name: null,
        group: null,
      };
}

function wlanApExpectedFromObservation(
  observation: WlanApConfigObservation,
): WlanApExpected {
  return {
    exists: observation.exists,
    macAddress: observation.macAddress,
    name: observation.name,
    group: observation.group,
  };
}

function normalizedPlanChange(
  plan: StoredWlanApPlan,
): ReturnType<typeof normalizeChange> {
  return plan.operation === "register"
    ? {
        operation: "register",
        apId: plan.apId,
        apMac: plan.apMac as string,
        apName: plan.apName as string,
        apGroup: plan.apGroup as string,
      }
    : { operation: "remove", apId: plan.apId };
}

function projectChange(plan: StoredWlanApPlan) {
  return plan.operation === "register"
    ? {
        kind: "configure_wlan_ap",
        operation: "register",
        apId: plan.apId,
        apMac: plan.apMac,
        apName: plan.apName,
        apGroup: plan.apGroup,
      }
    : {
        kind: "configure_wlan_ap",
        operation: "remove",
        apId: plan.apId,
      };
}

function projectPlan(
  plan: StoredWlanApPlan,
  warnings: string[],
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: plan.kind,
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        operation: plan.operation,
        apId: plan.apId,
        apMac: plan.apMac,
        apName: plan.apName,
        apGroup: plan.apGroup,
        before: normalizedWlanApObservation(plan.before),
        beforeSaved: normalizedWlanApObservation(plan.beforeSaved),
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
      running: normalizedWlanApObservation(plan.before),
      saved: normalizedWlanApObservation(plan.beforeSaved),
    },
    after: expectedWlanAp(plan),
    difference: [
      {
        path: `/wlan/ap/${plan.apId}`,
        operation: plan.operation === "register" ? "add" : "remove",
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence:
        plan.operation === "register"
          ? [
              "display current-configuration",
              "display saved-configuration",
              "system-view",
              "wlan",
              `ap-id ${plan.apId} ap-mac ${plan.apMac}`,
              `ap-name ${plan.apName}`,
              `ap-group ${plan.apGroup}`,
              "quit",
              "return",
              "display current-configuration",
              "save",
              "display saved-configuration",
            ]
          : [
              "display current-configuration",
              "display saved-configuration",
              "system-view",
              "wlan",
              `undo ap ap-id ${plan.apId}`,
              "return",
              "display current-configuration",
              "save",
              "display saved-configuration",
            ],
    },
    inverse: {
      kind: "restore_wlan_ap",
      sequence: plan.before.exists
        ? [
            "system-view",
            "wlan",
            `ap-id ${plan.before.apId} ap-mac ${plan.before.macAddress}`,
            `ap-name ${plan.before.name}`,
            `ap-group ${plan.before.group ?? "default"}`,
            "quit",
            "return",
            "save",
          ]
        : [
            "system-view",
            "wlan",
            `undo ap ap-id ${plan.apId}`,
            "return",
            "save",
          ],
    },
    preconditions: {
      targetDevice: "Huawei AC6005/AC6605 with V200R007+ WLAN commands",
      apGroup: "target AP group must already exist",
      uniqueness:
        "AP ID, MAC, and name must be absent from running and startup configurations",
      runningAndSaved:
        "the target AP registration must agree across running and startup configuration before apply",
    },
    identity: plan.identity,
    warnings: [
      ...warnings,
      "WLAN AP registration uses only fixed AC commands and never accepts arbitrary CLI passthrough.",
      "Existing AP IDs, MAC addresses, and names are never overwritten.",
    ],
  };
}

function projectOutcome(
  plan: StoredWlanApPlan,
  outcome: TransactionRunResult<
    WlanApApplyResult,
    WlanApPersistenceResult,
    WlanApRollbackResult,
    WlanApRecovery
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
      before: normalizedWlanApObservation(applied.before),
      after: applied.after
        ? normalizedWlanApObservation(applied.after)
        : null,
      persistence: "startup_configuration",
      snapshot: outcome.snapshot,
      persisted: outcome.persistence?.after
        ? normalizedWlanApObservation(outcome.persistence.after)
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
      before: normalizedWlanApObservation(applied.before),
      after: applied.after
        ? normalizedWlanApObservation(applied.after)
        : null,
      applyError: applied.error ?? outcome.error,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            after: outcome.rollback.after
              ? normalizedWlanApObservation(outcome.rollback.after)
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
    throw new Error("Commit failure did not provide WLAN AP recovery details.");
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
          ? normalizedWlanApObservation(recovery.rollback.after)
          : null,
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            after: recovery.persistence.after
              ? normalizedWlanApObservation(recovery.persistence.after)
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
