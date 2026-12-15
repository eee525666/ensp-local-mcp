import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureCapwapSourceChangeRequest,
  StoredCapwapSourcePlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedCapwapSourceObservation,
  normalizedObservation,
  normalizedVlanifObservation,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  CapwapSourceApplyResult,
  CapwapSourceObservation,
  CapwapSourcePersistenceResult,
  CapwapSourceRollbackResult,
  VlanifIpObservation,
  VlanObservation,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface CapwapPrecheck {
  target: ExecutionTarget;
  currentVlan: VlanObservation;
  currentVlanif: VlanifIpObservation;
  currentSavedVlanif: VlanifIpObservation;
  currentSource: CapwapSourceObservation;
}

interface CapwapRecovery {
  status: TransactionStatus;
  rollback: CapwapSourceRollbackResult;
  persistence: CapwapSourcePersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureCapwapSource(
  request: ConfigureCapwapSourceChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredCapwapSourcePlan; result: Record<string, unknown> }> {
  assertVlanId(request.change.vlanId);
  if (request.change.operation !== "set" && request.change.operation !== "remove") {
    throw new AppError("INVALID_ARGUMENT", "CAPWAP source operation is invalid.");
  }
  const beforeVlan = await support.configurator.readVlan({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
  });
  if (!beforeVlan.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `VLAN ${request.change.vlanId} must exist before configuring CAPWAP.`,
      { vlan: normalizedObservation(beforeVlan) },
    );
  }
  const beforeVlanif = await support.configurator.readVlanifIp({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
  });
  if (
    !beforeVlanif.exists ||
    beforeVlanif.ipAddress === null ||
    beforeVlanif.prefixLength === null
  ) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      `Vlanif${request.change.vlanId} must exist and have an IPv4 address.`,
      { interface: normalizedVlanifObservation(beforeVlanif) },
    );
  }
  const beforeSavedVlanif = await support.configurator.readSavedVlanifIp({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
  });
  assertVlanifAgree(beforeVlanif, beforeSavedVlanif);
  const beforeSource = await support.configurator.readCapwapSource({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  const beforeSavedSource = await support.configurator.readSavedCapwapSource({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  assertSourceAgree(beforeSource, beforeSavedSource);
  assertCanChangeSource(
    beforeSource,
    request.change.operation,
    request.change.vlanId,
  );

  const createdAt = now();
  const plan: StoredCapwapSourcePlan = {
    id: randomUUID(),
    kind: "configure_capwap_source",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    operation: request.change.operation,
    vlanId: request.change.vlanId,
    beforeVlan,
    beforeVlanif,
    beforeSavedVlanif,
    beforeSource,
    beforeSavedSource,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return { plan, result: projectPlan(plan, target.topology.warnings) };
}

export async function applyConfigureCapwapSource(
  plan: StoredCapwapSourcePlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const expectedVlanId = plan.operation === "set" ? plan.vlanId : null;
  const rollbackSource = async (
    context: CapwapPrecheck,
  ): Promise<CapwapSourceRollbackResult> => {
    try {
      return await configurator.rollbackCapwapSource({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        restoreVlanId: plan.beforeSource.vlanId,
      });
    } catch (error) {
      const appError = asAppError(error);
      return {
        status: "failed",
        before: context.currentSource,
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
    CapwapPrecheck,
    CapwapSourceApplyResult,
    CapwapSourcePersistenceResult,
    CapwapSourceRollbackResult,
    CapwapRecovery
  >({
    plan,
    snapshotVlanId: plan.vlanId,
    change: {
      kind: "configure_capwap_source",
      operation: plan.operation,
      vlanId: plan.vlanId,
    },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const currentVlan = await configurator.readVlan({
        port: target.consolePort,
        expectedModel: target.device.model,
        vlanId: plan.vlanId,
      });
      support.assertObservationUnchanged(plan.beforeVlan, currentVlan, plan.id);
      const currentVlanif = await configurator.readVlanifIp({
        port: target.consolePort,
        expectedModel: target.device.model,
        vlanId: plan.vlanId,
      });
      support.assertVlanifObservationUnchanged(
        plan.beforeVlanif,
        currentVlanif,
        plan.id,
      );
      const currentSavedVlanif = await configurator.readSavedVlanifIp({
        port: target.consolePort,
        expectedModel: target.device.model,
        vlanId: plan.vlanId,
      });
      support.assertVlanifObservationUnchanged(
        plan.beforeSavedVlanif,
        currentSavedVlanif,
        plan.id,
      );
      assertVlanifAgree(currentVlanif, currentSavedVlanif);
      const currentSource = await configurator.readCapwapSource({
        port: target.consolePort,
        expectedModel: target.device.model,
      });
      assertSourceUnchanged(plan.beforeSource, currentSource, plan.id);
      assertCanChangeSource(currentSource, plan.operation, plan.vlanId);
      return {
        context: {
          target,
          currentVlan,
          currentVlanif,
          currentSavedVlanif,
          currentSource,
        },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          vlan: normalizedObservation(currentVlan),
          vlanif: normalizedVlanifObservation(currentVlanif),
          savedVlanif: normalizedVlanifObservation(currentSavedVlanif),
          source: normalizedCapwapSourceObservation(currentSource),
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
        ? configurator.applyCapwapSource({
            port: context.target.consolePort,
            expectedModel: context.target.device.model,
            operation: "set",
            vlanId: plan.vlanId,
          })
        : configurator.applyCapwapSource({
            port: context.target.consolePort,
            expectedModel: context.target.device.model,
            operation: "remove",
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
        verified: sourceMatches(applied.after, expectedVlanId),
        details: {
          expectedVlanId,
          observed: applied.after
            ? normalizedCapwapSourceObservation(applied.after)
            : null,
        },
      };
    },
    async save(context) {
      return configurator.persistCapwapSource({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        expectedVlanId,
      });
    },
    saveSucceeded(saved) {
      return saved.status === "verified" && sourceMatches(saved.after, expectedVlanId);
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: saved.before
          ? normalizedCapwapSourceObservation(saved.before)
          : null,
        savedAfter: saved.after
          ? normalizedCapwapSourceObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readCapwapSource({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
      });
      return {
        verified:
          sourceMatches(running, expectedVlanId) &&
          sourceMatches(saved.after, expectedVlanId),
        details: {
          running: normalizedCapwapSourceObservation(running),
          saved: saved.after
            ? normalizedCapwapSourceObservation(saved.after)
            : null,
          expectedVlanId,
        },
      };
    },
    rollback: rollbackSource,
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        sourceMatches(rollback.after, plan.beforeSource.vlanId)
      );
    },
    async recover(context) {
      const rollback = await rollbackSource(context);
      if (
        rollback.status === "failed" ||
        !sourceMatches(rollback.after, plan.beforeSource.vlanId)
      ) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistCapwapSource({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          expectedVlanId: plan.beforeSavedSource.vlanId,
        });
        return {
          status: sourceMatches(
            persistence.after,
            plan.beforeSavedSource.vlanId,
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

  return projectOutcome(plan, outcome, now);
}

function assertVlanId(vlanId: number): void {
  if (!Number.isInteger(vlanId) || vlanId < 2 || vlanId > 4094) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "CAPWAP source VLAN ID must be an integer from 2 through 4094.",
    );
  }
}

function assertVlanifAgree(
  running: VlanifIpObservation,
  saved: VlanifIpObservation,
): void {
  if (
    running.exists !== saved.exists ||
    running.ipAddress !== saved.ipAddress ||
    running.prefixLength !== saved.prefixLength
  ) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "Running and startup configurations disagree about the CAPWAP source Vlanif.",
      {
        running: normalizedVlanifObservation(running),
        saved: normalizedVlanifObservation(saved),
      },
    );
  }
}

function assertSourceAgree(
  running: CapwapSourceObservation,
  saved: CapwapSourceObservation,
): void {
  if (running.vlanId !== saved.vlanId) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "Running and startup configurations disagree about the CAPWAP source interface.",
      {
        running: normalizedCapwapSourceObservation(running),
        saved: normalizedCapwapSourceObservation(saved),
      },
    );
  }
}

function assertSourceUnchanged(
  expected: CapwapSourceObservation,
  observed: CapwapSourceObservation,
  planId: string,
): void {
  if (expected.vlanId !== observed.vlanId) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The CAPWAP source state changed after the plan was created.",
      {
        planId,
        expected: normalizedCapwapSourceObservation(expected),
        observed: normalizedCapwapSourceObservation(observed),
      },
    );
  }
}

function assertCanChangeSource(
  source: CapwapSourceObservation,
  operation: "set" | "remove",
  vlanId: number,
): void {
  if (operation === "set") {
    if (source.vlanId === vlanId) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        `CAPWAP already uses Vlanif${vlanId}.`,
        { source: normalizedCapwapSourceObservation(source) },
      );
    }
    if (source.exists) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        "A different CAPWAP source interface is already configured and will not be overwritten.",
        { source: normalizedCapwapSourceObservation(source) },
      );
    }
    return;
  }
  if (!source.exists || source.vlanId !== vlanId) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `CAPWAP source Vlanif${vlanId} is not configured.`,
      { source: normalizedCapwapSourceObservation(source) },
    );
  }
}

function sourceMatches(
  observation: CapwapSourceObservation | null,
  expectedVlanId: number | null,
): boolean {
  return observation !== null &&
    (expectedVlanId === null
      ? !observation.exists && observation.vlanId === null
      : observation.exists && observation.vlanId === expectedVlanId);
}

function projectPlan(
  plan: StoredCapwapSourcePlan,
  warnings: string[],
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: plan.kind,
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        operation: plan.operation,
        vlanId: plan.vlanId,
        beforeSource: normalizedCapwapSourceObservation(plan.beforeSource),
        beforeVlanif: normalizedVlanifObservation(plan.beforeVlanif),
        identity: plan.identity,
      }),
    )
    .digest("hex");
  const expected = plan.operation === "set" ? plan.vlanId : null;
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
      kind: "configure_capwap_source",
      operation: plan.operation,
      vlanId: plan.vlanId,
    },
    before: {
      source: normalizedCapwapSourceObservation(plan.beforeSource),
      savedSource: normalizedCapwapSourceObservation(plan.beforeSavedSource),
      vlanif: normalizedVlanifObservation(plan.beforeVlanif),
      savedVlanif: normalizedVlanifObservation(plan.beforeSavedVlanif),
    },
    after: { sourceVlanId: expected },
    difference: [
      {
        path: "/wlan/capwapSourceInterface",
        operation:
          expected === null
            ? "remove"
            : plan.beforeSource.exists
              ? "replace"
              : "add",
        before: plan.beforeSource.vlanId,
        after: expected,
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify AC model, fingerprint, VLAN and Vlanif",
        "display current-configuration | include capwap source interface",
        "system-view",
        ...(expected === null
          ? [`undo capwap source interface vlanif ${plan.vlanId}`]
          : [`capwap source interface vlanif ${expected}`]),
        "return",
        "display current-configuration | include capwap source interface",
        "save",
        "display saved-configuration",
      ],
    },
    inverse: {
      kind: "restore_capwap_source",
      sequence: [
        "system-view",
        ...(plan.beforeSource.vlanId === null
          ? [`undo capwap source interface vlanif ${plan.vlanId}`]
          : [`capwap source interface vlanif ${plan.beforeSource.vlanId}`]),
        "return",
        "save",
      ],
    },
    preconditions: {
      targetDevice: "Huawei AC-series controller",
      vlanif: "target Vlanif must exist with a usable IPv4 address",
      source:
        plan.operation === "set"
          ? "no other CAPWAP source interface may be configured"
          : "the requested CAPWAP source interface must already be configured",
    },
    identity: plan.identity,
    warnings: [
      ...warnings,
      "CAPWAP changes use only fixed AC commands and preserve running/startup agreement.",
    ],
  };
}

function projectOutcome(
  plan: StoredCapwapSourcePlan,
  outcome: TransactionRunResult<
    CapwapSourceApplyResult,
    CapwapSourcePersistenceResult,
    CapwapSourceRollbackResult,
    CapwapRecovery
  >,
  now: () => Date,
): Record<string, unknown> {
  const base = {
    planId: plan.id,
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: "configure_capwap_source",
      operation: plan.operation,
      vlanId: plan.vlanId,
    },
    identity: plan.identity,
  };
  if (outcome.phase === "committed") {
    const applied = requireApplied(outcome);
    return {
      ...base,
      status: "verified",
      appliedAt: now().toISOString(),
      before: normalizedCapwapSourceObservation(applied.before),
      after: applied.after
        ? normalizedCapwapSourceObservation(applied.after)
        : null,
      persistence: "startup_configuration",
      snapshot: outcome.snapshot,
      persisted: outcome.persistence?.after
        ? normalizedCapwapSourceObservation(outcome.persistence.after)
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
      before: normalizedCapwapSourceObservation(applied.before),
      after: applied.after
        ? normalizedCapwapSourceObservation(applied.after)
        : null,
      applyError: applied.error ?? outcome.error,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            after: outcome.rollback.after
              ? normalizedCapwapSourceObservation(outcome.rollback.after)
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
    throw new Error("Commit failure did not provide CAPWAP recovery details.");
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
          ? normalizedCapwapSourceObservation(recovery.rollback.after)
          : null,
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            after: recovery.persistence.after
              ? normalizedCapwapSourceObservation(recovery.persistence.after)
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
