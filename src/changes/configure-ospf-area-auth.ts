import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureOspfAreaAuthChangeRequest,
  StoredOspfAreaAuthPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedOspfAreaAuthObservation,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  OspfAreaAuthApplyResult,
  OspfAreaAuthObservation,
  OspfAreaAuthPersistenceResult,
  OspfAreaAuthRollbackResult,
  OspfConfigurationObservation,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import { normalizeOspfAreaId } from "../ipv4.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface OspfAuthPrecheck {
  target: ExecutionTarget;
  currentConfiguration: OspfConfigurationObservation;
  currentAuthentication: OspfAreaAuthObservation | null;
}

interface OspfAuthRecovery {
  status: TransactionStatus;
  rollback: OspfAreaAuthRollbackResult;
  persistence: OspfAreaAuthPersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureOspfAreaAuth(
  request: ConfigureOspfAreaAuthChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredOspfAreaAuthPlan; result: Record<string, unknown> }> {
  const normalized = normalizeOspfAreaAuthRequest(request.change);
  validateOspfAreaAuthChange(normalized);

  const currentConfiguration =
    await support.configurator.readOspfConfiguration({
      port: target.consolePort,
      expectedModel: target.device.model,
    });
  support.assertOspfProcessExists(
    currentConfiguration,
    normalized.processId,
  );
  const currentAuthentication = findOspfAreaAuth(
    currentConfiguration,
    normalized.processId,
    normalized.areaId,
  );
  if (normalized.operation === "set") {
    support.assertOspfAreaAuthCanSet(currentAuthentication);
  } else {
    support.assertOspfAreaAuthCanRemove(currentAuthentication);
  }

  const savedConfiguration =
    await support.configurator.readSavedOspfConfiguration({
      port: target.consolePort,
      expectedModel: target.device.model,
    });
  support.assertOspfProcessExists(savedConfiguration, normalized.processId);
  const savedAuthentication = findOspfAreaAuth(
    savedConfiguration,
    normalized.processId,
    normalized.areaId,
  );
  if (normalized.operation === "set") {
    support.assertOspfAreaAuthCanSet(savedAuthentication);
  } else {
    support.assertOspfAreaAuthCanRemove(savedAuthentication);
  }
  assertRunningAndSavedAuthAgree(
    currentAuthentication,
    savedAuthentication,
  );

  const createdAt = now();
  const plan: StoredOspfAreaAuthPlan = {
    id: randomUUID(),
    kind: "configure_ospf_area_auth",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    operation: normalized.operation,
    processId: normalized.processId,
    areaId: normalized.areaId,
    mode: normalized.operation === "set" ? normalized.mode : "simple",
    keyId: normalized.operation === "set" ? normalized.keyId : null,
    password: normalized.operation === "set" ? normalized.password : "",
    beforeAuthentication: currentAuthentication,
    beforeSavedAuthentication: savedAuthentication,
    beforeProcessExists: true,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return {
    plan,
    result: projectPlan(plan, target.topology.warnings),
  };
}

export async function applyConfigureOspfAreaAuth(
  plan: StoredOspfAreaAuthPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const rollbackOspfAuth = async (
    context: OspfAuthPrecheck,
  ): Promise<OspfAreaAuthRollbackResult> => {
    try {
      return await configurator.rollbackOspfAreaAuth({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        processId: plan.processId,
        areaId: plan.areaId,
        restore: plan.beforeAuthentication,
        restoreProcessExists: plan.beforeProcessExists,
      });
    } catch (error) {
      const appError = asAppError(error);
      return {
        status: "failed",
        before: plan.beforeAuthentication,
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

  const result = await runner.run<
    OspfAuthPrecheck,
    OspfAreaAuthApplyResult,
    OspfAreaAuthPersistenceResult,
    OspfAreaAuthRollbackResult,
    OspfAuthRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: {
      kind: "configure_ospf_area_auth",
      operation: plan.operation,
      processId: plan.processId,
      areaId: plan.areaId,
      ...(plan.operation === "set"
        ? {
            mode: plan.mode,
            keyId: plan.keyId,
            password: "[REDACTED]",
          }
        : {}),
    },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const currentConfiguration =
        await configurator.readOspfConfiguration({
          port: target.consolePort,
          expectedModel: target.device.model,
        });
      support.assertOspfProcessExists(currentConfiguration, plan.processId);
      const currentAuthentication = findOspfAreaAuth(
        currentConfiguration,
        plan.processId,
        plan.areaId,
      );
      support.assertOspfAreaAuthObservationUnchanged(
        plan.beforeAuthentication,
        currentAuthentication,
        plan.id,
      );
      if (plan.operation === "set") {
        support.assertOspfAreaAuthCanSet(currentAuthentication);
      } else {
        support.assertOspfAreaAuthCanRemove(currentAuthentication);
      }
      const currentSavedConfiguration =
        await configurator.readSavedOspfConfiguration({
          port: target.consolePort,
          expectedModel: target.device.model,
        });
      support.assertOspfProcessExists(
        currentSavedConfiguration,
        plan.processId,
      );
      const currentSavedAuthentication = findOspfAreaAuth(
        currentSavedConfiguration,
        plan.processId,
        plan.areaId,
      );
      support.assertOspfAreaAuthObservationUnchanged(
        plan.beforeSavedAuthentication,
        currentSavedAuthentication,
        plan.id,
      );
      if (plan.operation === "set") {
        support.assertOspfAreaAuthCanSet(currentSavedAuthentication);
      } else {
        support.assertOspfAreaAuthCanRemove(currentSavedAuthentication);
      }
      assertRunningAndSavedAuthAgree(
        currentAuthentication,
        currentSavedAuthentication,
      );
      return {
        context: {
          target,
          currentConfiguration,
          currentAuthentication,
        },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          processExists: true,
          authentication: normalizedOspfAreaAuthObservation(
            currentAuthentication,
          ),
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
      return plan.operation === "set"
        ? configurator.applyOspfAreaAuth({
            port: context.target.consolePort,
            expectedModel: context.target.device.model,
            operation: "set",
            processId: plan.processId,
            areaId: plan.areaId,
            mode: plan.mode,
            keyId: plan.keyId,
            password: plan.password,
          })
        : configurator.applyOspfAreaAuth({
            port: context.target.consolePort,
            expectedModel: context.target.device.model,
            operation: "remove",
            processId: plan.processId,
            areaId: plan.areaId,
          });
    },
    applySucceeded(applied) {
      return applied.status === "verified";
    },
    applyDetails(applied) {
      return {
        mutationAttempted: applied.mutationAttempted,
        outputBytes: Buffer.byteLength(applied.output, "utf8"),
      };
    },
    applyError(applied) {
      return applied.error ?? null;
    },
    readback(_context, applied) {
      return {
        verified: ospfAreaAuthMatchesRequest(applied.after, plan),
        details: {
          observed: normalizedOspfAreaAuthObservation(applied.after),
          expected: expectedOspfAreaAuth(plan),
        },
      };
    },
    async save(context, applied) {
      return configurator.persistOspfAreaAuth({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        processId: plan.processId,
        areaId: plan.areaId,
        expectedAuth: plan.operation === "set" ? applied.after : null,
        expectedProcessExists: true,
      });
    },
    saveSucceeded(saved) {
      return (
        saved.status === "verified" &&
        ospfAreaAuthMatchesRequest(saved.after, plan)
      );
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: normalizedOspfAreaAuthObservation(saved.before),
        savedAfter: normalizedOspfAreaAuthObservation(saved.after),
      };
    },
    async finalVerify(context, _applied, saved) {
      const configuration = await configurator.readOspfConfiguration({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
      });
      const running = findOspfAreaAuth(
        configuration,
        plan.processId,
        plan.areaId,
      );
      return {
        verified:
          configuration.processIds.includes(plan.processId) &&
          ospfAreaAuthMatchesRequest(running, plan) &&
          ospfAreaAuthMatchesRequest(saved.after, plan),
        details: {
          processExists: configuration.processIds.includes(plan.processId),
          running: normalizedOspfAreaAuthObservation(running),
          saved: normalizedOspfAreaAuthObservation(saved.after),
          expected: expectedOspfAreaAuth(plan),
        },
      };
    },
    async rollback(context) {
      return rollbackOspfAuth(context);
    },
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        ospfAreaAuthMatchesRestore(
          rollback.after,
          plan.beforeAuthentication,
        )
      );
    },
    async recover(context) {
      const rollback = await rollbackOspfAuth(context);
      if (
        rollback.status === "failed" ||
        !ospfAreaAuthMatchesRestore(
          rollback.after,
          plan.beforeAuthentication,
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
        const persistence = await configurator.persistOspfAreaAuth({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          processId: plan.processId,
          areaId: plan.areaId,
          expectedAuth: plan.beforeSavedAuthentication,
          expectedProcessExists: plan.beforeProcessExists,
        });
        return {
          status: ospfAreaAuthMatchesRestore(
            persistence.after,
            plan.beforeSavedAuthentication,
          )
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

  return projectOutcome(plan, result, now);
}

function normalizeOspfAreaAuthRequest(
  change: ConfigureOspfAreaAuthChangeRequest["change"],
) {
  const areaId = normalizeOspfAreaId(change.areaId);
  if (areaId === null) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "OSPF area ID must be a 32-bit integer or dotted-decimal IPv4 address.",
      { areaId: change.areaId },
    );
  }
  if (change.operation === "set") {
    return {
      operation: "set" as const,
      processId: change.processId,
      areaId,
      mode: change.mode,
      keyId: change.mode === "simple" ? null : change.keyId ?? null,
      password: change.password,
    };
  }
  return {
    operation: "remove" as const,
    processId: change.processId,
    areaId,
  };
}

function validateOspfAreaAuthChange(
  change:
    | {
        operation: "set";
        processId: number;
        areaId: string;
        mode: "md5" | "hmac-md5" | "simple";
        keyId: number | null;
        password: string;
      }
    | {
        operation: "remove";
        processId: number;
        areaId: string;
      },
): void {
  if (
    !Number.isInteger(change.processId) ||
    change.processId < 1 ||
    change.processId > 65535
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "OSPF process ID must be an integer from 1 through 65535.",
    );
  }
  if (change.operation === "remove") {
    return;
  }
  if (!["md5", "hmac-md5", "simple"].includes(change.mode)) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "OSPF authentication mode is invalid.",
    );
  }
  if (
    (change.mode === "md5" || change.mode === "hmac-md5") &&
    (!Number.isInteger(change.keyId) ||
      (change.keyId as number) < 1 ||
      (change.keyId as number) > 255)
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "OSPF authentication key ID must be an integer from 1 through 255.",
    );
  }
  if (change.mode === "simple" && change.keyId !== null) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "OSPF simple authentication must not use a key ID.",
    );
  }
  if (!/^[!-~]{1,64}$/.test(change.password)) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "OSPF authentication password must be 1 through 64 visible ASCII characters.",
    );
  }
}

function findOspfAreaAuth(
  configuration: OspfConfigurationObservation,
  processId: number,
  areaId: string,
): OspfAreaAuthObservation | null {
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

function assertRunningAndSavedAuthAgree(
  running: OspfAreaAuthObservation | null,
  saved: OspfAreaAuthObservation | null,
): void {
  const runningKey = running ? projectAuthKey(running) : "";
  const savedKey = saved ? projectAuthKey(saved) : "";
  if (runningKey !== savedKey) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "Running and startup OSPF area authentication configurations disagree.",
      {
        running: normalizedOspfAreaAuthObservation(running),
        saved: normalizedOspfAreaAuthObservation(saved),
      },
    );
  }
}

function projectAuthKey(observation: OspfAreaAuthObservation): string {
  return `${observation.processId}:${observation.areaId}:${observation.authMode}:${observation.keyId}:${observation.hasCipher}`;
}

function ospfAreaAuthMatchesRequest(
  observation: OspfAreaAuthObservation | null,
  plan: StoredOspfAreaAuthPlan,
): boolean {
  if (plan.operation === "remove") {
    return observation === null;
  }
  return (
    observation !== null &&
    observation.processId === plan.processId &&
    observation.areaId === plan.areaId &&
    observation.authMode === plan.mode &&
    observation.keyId === plan.keyId &&
    observation.hasCipher
  );
}

function ospfAreaAuthMatchesRestore(
  observation: OspfAreaAuthObservation | null,
  restore: OspfAreaAuthObservation | null,
): boolean {
  if (restore === null) {
    return observation === null;
  }
  return (
    observation !== null &&
    observation.authMode === restore.authMode &&
    observation.keyId === restore.keyId &&
    observation.hasCipher === restore.hasCipher
  );
}

function expectedOspfAreaAuth(plan: StoredOspfAreaAuthPlan) {
  return plan.operation === "remove"
    ? null
    : {
        processId: plan.processId,
        areaId: plan.areaId,
        authMode: plan.mode,
        keyId: plan.keyId,
        hasCipher: true,
      };
}

function projectPlan(
  plan: StoredOspfAreaAuthPlan,
  warnings: string[],
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: plan.kind,
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        operation: plan.operation,
        processId: plan.processId,
        areaId: plan.areaId,
        mode: plan.mode,
        keyId: plan.keyId,
        beforeAuthentication: normalizedOspfAreaAuthObservation(
          plan.beforeAuthentication,
        ),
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
    change: {
      kind: "configure_ospf_area_auth",
      operation: plan.operation,
      processId: plan.processId,
      areaId: plan.areaId,
      ...(plan.operation === "set"
        ? {
            mode: plan.mode,
            keyId: plan.keyId,
            password: "[REDACTED]",
          }
        : {}),
    },
    before: normalizedOspfAreaAuthObservation(plan.beforeAuthentication),
    after:
      plan.operation === "remove"
        ? null
        : {
            processId: plan.processId,
            areaId: plan.areaId,
            authMode: plan.mode,
            keyId: plan.keyId,
            hasCipher: true,
          },
    difference: [
      {
        path: `/ospf/${plan.processId}/area/${plan.areaId}/authentication`,
        operation: plan.operation === "set" ? "add" : "remove",
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify device model and fingerprint",
        "display current-configuration configuration ospf",
        "system-view",
        `ospf ${plan.processId}`,
        `area ${plan.areaId}`,
        ...(plan.operation === "set"
          ? [
              plan.mode === "simple"
                ? "authentication-mode simple cipher [REDACTED]"
                : `authentication-mode ${plan.mode} ${plan.keyId} cipher [REDACTED]`,
            ]
          : ["undo authentication-mode"]),
        "return",
        "display current-configuration configuration ospf",
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      sequence:
        plan.beforeAuthentication === null
          ? [
              "system-view",
              `ospf ${plan.processId}`,
              `area ${plan.areaId}`,
              "undo authentication-mode",
              "return",
              "save",
            ]
          : [
              "system-view",
              `ospf ${plan.processId}`,
              `area ${plan.areaId}`,
              plan.beforeAuthentication.authMode === "simple"
                ? "authentication-mode simple cipher [REDACTED]"
                : `authentication-mode ${plan.beforeAuthentication.authMode} ${plan.beforeAuthentication.keyId} cipher [REDACTED]`,
              "return",
              "save",
            ],
      verification:
        "Original OSPF area authentication state restored without exposing plaintext passwords.",
    },
    preconditions: {
      targetDevice:
        "exact topology device id and available fingerprint evidence",
      processExistence:
        "target OSPF process must already exist and remain unchanged",
      areaAuthentication:
        plan.operation === "set"
          ? "target area must not already have authentication configured"
          : "target area must already have authentication configured",
    },
    identity: plan.identity,
    warnings: [
      ...warnings,
      "Plaintext OSPF authentication passwords are never returned or persisted in transaction logs.",
    ],
  };
}

function projectOutcome(
  plan: StoredOspfAreaAuthPlan,
  outcome: TransactionRunResult<
    OspfAreaAuthApplyResult,
    OspfAreaAuthPersistenceResult,
    OspfAreaAuthRollbackResult,
    OspfAuthRecovery
  >,
  now: () => Date,
): Record<string, unknown> {
  if (outcome.phase === "committed") {
    const applied = requireApplied(outcome);
    return {
      planId: plan.id,
      status: "verified",
      appliedAt: now().toISOString(),
      labId: plan.labId,
      topologyRevision: plan.topologyRevision,
      device: deviceProjection(plan),
      change: {
        kind: "configure_ospf_area_auth",
        operation: plan.operation,
        processId: plan.processId,
        areaId: plan.areaId,
        ...(plan.operation === "set"
          ? {
              mode: plan.mode,
              keyId: plan.keyId,
              password: "[REDACTED]",
            }
          : {}),
      },
      before: normalizedOspfAreaAuthObservation(applied.before),
      after: normalizedOspfAreaAuthObservation(applied.after),
      verification: {
        processExists: true,
        authentication: normalizedOspfAreaAuthObservation(applied.after),
        result: "verified",
      },
      persistence: "startup_configuration",
      snapshot: outcome.snapshot,
      persisted: normalizedOspfAreaAuthObservation(
        outcome.persistence?.after ?? null,
      ),
      transactionLogPath: outcome.transactionLogPath,
      transaction: outcome.transaction,
      identity: plan.identity,
    };
  }
  if (outcome.phase === "snapshot_failed") {
    return {
      planId: plan.id,
      status: "not_committed",
      observedAt: now().toISOString(),
      labId: plan.labId,
      topologyRevision: plan.topologyRevision,
      device: deviceProjection(plan),
      change: {
        kind: "configure_ospf_area_auth",
        operation: plan.operation,
        processId: plan.processId,
        areaId: plan.areaId,
      },
      snapshot: outcome.snapshot,
      snapshotError: outcome.error,
      persistence: "startup_configuration",
      transactionLogPath: outcome.transactionLogPath,
      transaction: outcome.transaction,
      identity: plan.identity,
    };
  }
  if (outcome.phase === "apply_failed") {
    const applied = requireApplied(outcome);
    return {
      planId: plan.id,
      status: outcome.status,
      observedAt: now().toISOString(),
      labId: plan.labId,
      topologyRevision: plan.topologyRevision,
      device: deviceProjection(plan),
      change: {
        kind: "configure_ospf_area_auth",
        operation: plan.operation,
        processId: plan.processId,
        areaId: plan.areaId,
      },
      before: normalizedOspfAreaAuthObservation(applied.before),
      after: normalizedOspfAreaAuthObservation(applied.after),
      appliedItems: applied.mutationAttempted
        ? [
            `${plan.operation === "set" ? "set" : "remove"} OSPF area ${plan.areaId} authentication on process ${plan.processId}`,
          ]
        : [],
      applyError: applied.error ?? null,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            before: normalizedOspfAreaAuthObservation(
              outcome.rollback.before,
            ),
            after: normalizedOspfAreaAuthObservation(outcome.rollback.after),
            error: outcome.rollback.error ?? null,
            verifiedRestored: ospfAreaAuthMatchesRestore(
              outcome.rollback.after,
              plan.beforeAuthentication,
            ),
          }
        : { status: "not_attempted" },
      persistence: "startup_configuration_unchanged",
      snapshot: outcome.snapshot,
      transactionLogPath: outcome.transactionLogPath,
      transaction: outcome.transaction,
      identity: plan.identity,
    };
  }

  const applied = requireApplied(outcome);
  const recovery = outcome.recovery;
  if (!recovery) {
    throw new Error(
      "Commit failure did not provide OSPF authentication recovery details.",
    );
  }
  return {
    planId: plan.id,
    status: recovery.status,
    observedAt: now().toISOString(),
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: "configure_ospf_area_auth",
      operation: plan.operation,
      processId: plan.processId,
      areaId: plan.areaId,
    },
    before: normalizedOspfAreaAuthObservation(applied.before),
    after: normalizedOspfAreaAuthObservation(applied.after),
    snapshot: outcome.snapshot,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: {
      status: recovery.status,
      rollback: {
        status: recovery.rollback.status,
        after: normalizedOspfAreaAuthObservation(
          recovery.rollback.after,
        ),
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            after: normalizedOspfAreaAuthObservation(
              recovery.persistence.after,
            ),
            error: recovery.persistence.error ?? null,
          }
        : {
            status: "failed",
            after: null,
            error:
              recovery.persistenceError === null
                ? null
                : asAppError(recovery.persistenceError),
          },
    },
    transaction: outcome.transaction,
    transactionLogPath: outcome.transactionLogPath,
    identity: plan.identity,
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
