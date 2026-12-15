import { createHash, randomUUID } from "node:crypto";
import type {
  StoredVlanPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import type { CreateVlanChangeRequest } from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedObservation,
  normalizedSavedObservation,
  transactionProjection,
} from "../configuration-contract.js";
import type {
  TransactionRunResult,
  ConfigurationTransactionRunner,
} from "../configuration-transaction-runner.js";
import type {
  VlanApplyResult,
  VlanObservation,
  VlanPersistenceResult,
  VlanRollbackResult,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface CreateVlanPrecheck {
  target: ExecutionTarget;
  current: VlanObservation;
}

interface CreateVlanRecovery {
  status: TransactionStatus;
  rollback: VlanRollbackResult;
  persistence: VlanPersistenceResult | null;
  persistenceError: unknown;
}

export async function planCreateVlan(
  request: CreateVlanChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredVlanPlan; result: Record<string, unknown> }> {
  const before = await support.configurator.readVlan({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
  });
  if (before.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `VLAN ${request.change.vlanId} already exists on ${target.device.name}.`,
      {
        labId: target.lab.id,
        device: {
          id: target.device.id,
          name: target.device.name,
          model: target.device.model,
          consolePort: target.consolePort,
        },
        before,
      },
    );
  }

  const createdAt = now();
  const plan: StoredVlanPlan = {
    id: randomUUID(),
    kind: "create_vlan",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    vlanId: request.change.vlanId,
    description: request.change.description,
    before,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return {
    plan,
    result: projectPlan(plan, target.topology.warnings),
  };
}

export async function applyCreateVlan(
  plan: StoredVlanPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const rollbackVlan = async (
    context: CreateVlanPrecheck,
  ): Promise<VlanRollbackResult> => {
    try {
      return await configurator.rollbackVlan({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        vlanId: plan.vlanId,
      });
    } catch (error) {
      const appError = asAppError(error);
      return {
        status: "failed",
        before: plan.before,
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
    CreateVlanPrecheck,
    VlanApplyResult,
    VlanPersistenceResult,
    VlanRollbackResult,
    CreateVlanRecovery
  >({
    plan,
    snapshotVlanId: plan.vlanId,
    change: {
      kind: "create_vlan",
      vlanId: plan.vlanId,
      description: plan.description,
    },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const current = await configurator.readVlan({
        port: target.consolePort,
        expectedModel: target.device.model,
        vlanId: plan.vlanId,
      });
      support.assertObservationUnchanged(plan.before, current, plan.id);
      return {
        context: { target, current },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          runningVlan: normalizedObservation(current),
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
      return configurator.applyVlan({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        vlanId: plan.vlanId,
        description: plan.description,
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
        verified:
          applied.after?.exists === true &&
          applied.after.description === plan.description,
        details: {
          observed: applied.after
            ? normalizedObservation(applied.after)
            : null,
        },
      };
    },
    async save(context) {
      return configurator.persistVlan({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        vlanId: plan.vlanId,
        expectedExists: true,
        expectedDescription: plan.description,
      });
    },
    saveSucceeded(saved) {
      return saved.status === "verified";
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: normalizedSavedObservation(saved.before),
        savedAfter: saved.after
          ? normalizedSavedObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readVlan({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        vlanId: plan.vlanId,
      });
      const startup = saved.after;
      return {
        verified:
          running.exists &&
          running.description === plan.description &&
          startup?.exists === true &&
          startup.description === plan.description,
        details: {
          running: normalizedObservation(running),
          saved: startup ? normalizedSavedObservation(startup) : null,
        },
      };
    },
    async rollback(context) {
      return rollbackVlan(context);
    },
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        rollback.after !== null &&
        !rollback.after.exists
      );
    },
    async recover(context) {
      const rollback = await rollbackVlan(context);
      if (
        rollback.status === "failed" ||
        (rollback.after !== null && rollback.after.exists)
      ) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistVlan({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          vlanId: plan.vlanId,
          expectedExists: false,
          expectedDescription: null,
        });
        const savedClear =
          persistence.status === "verified" &&
          persistence.after !== null &&
          !persistence.after.exists;
        return {
          status: savedClear ? "rolled_back" : "saved_not_rolled_back",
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

function projectOutcome(
  plan: StoredVlanPlan,
  outcome: TransactionRunResult<
    VlanApplyResult,
    VlanPersistenceResult,
    VlanRollbackResult,
    CreateVlanRecovery
  >,
  now: () => Date,
): Record<string, unknown> {
  if (outcome.phase === "committed") {
    const applied = requireApplied(outcome);
    return {
      ...projectApplyResult(plan, applied, now),
      persistence: "startup_configuration",
      snapshot: outcome.snapshot,
      transactionLogPath: outcome.transactionLogPath,
      persisted: outcome.persistence?.after
        ? normalizedSavedObservation(outcome.persistence.after)
        : null,
      transaction: outcome.transaction,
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
        kind: "create_vlan",
        vlanId: plan.vlanId,
        description: plan.description,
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
    const status =
      outcome.status === "rolled_back"
        ? "rolled_back"
        : outcome.status === "rollback_failed"
          ? "rollback_failed"
          : "failed";
    return {
      ...projectApplyFailure(plan, applied, outcome.rollback, status, now),
      snapshot: outcome.snapshot,
      transactionLogPath: outcome.transactionLogPath,
      persistence: "startup_configuration_unchanged",
      transaction: outcome.transaction,
    };
  }

  const applied = requireApplied(outcome);
  const recovery = outcome.recovery;
  if (!recovery) {
    throw new Error("Commit failure did not provide recovery details.");
  }
  return {
    planId: plan.id,
    status: recovery.status,
    observedAt: now().toISOString(),
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: "create_vlan",
      vlanId: plan.vlanId,
      description: plan.description,
    },
    before: normalizedObservation(applied.before),
    after: applied.after ? normalizedObservation(applied.after) : null,
    snapshot: outcome.snapshot,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: {
      status: recovery.status,
      rollback: {
        status: recovery.rollback.status,
        after: recovery.rollback.after
          ? normalizedObservation(recovery.rollback.after)
          : null,
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            before: normalizedSavedObservation(recovery.persistence.before),
            after: recovery.persistence.after
              ? normalizedSavedObservation(recovery.persistence.after)
              : null,
            error: recovery.persistence.error ?? null,
          }
        : {
            status: "failed",
            before: null,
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

function projectPlan(
  plan: StoredVlanPlan,
  topologyWarnings: string[],
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        deviceName: plan.deviceName,
        deviceModel: plan.deviceModel,
        consolePort: plan.consolePort,
        vlanId: plan.vlanId,
        description: plan.description,
        before: normalizedObservation(plan.before),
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
      kind: "create_vlan",
      vlanId: plan.vlanId,
      description: plan.description,
    },
    before: normalizedObservation(plan.before),
    after: {
      vlanId: plan.vlanId,
      exists: true,
      description: plan.description,
    },
    difference: [
      {
        path: "/vlan/exists",
        operation: "replace",
        before: plan.before.exists,
        after: true,
      },
      {
        path: "/vlan/description",
        operation: "replace",
        before: plan.before.description,
        after: plan.description,
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify device model",
        `display vlan ${plan.vlanId}`,
        "system-view",
        `vlan ${plan.vlanId}`,
        `description ${plan.description}`,
        "return",
        `display vlan ${plan.vlanId}`,
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      kind: "remove_vlan",
      vlanId: plan.vlanId,
      sequence: [
        "system-view",
        `undo vlan ${plan.vlanId}`,
        "return",
        "save",
        "display saved-configuration",
        `display vlan ${plan.vlanId}`,
      ],
      verification: "VLAN absent from running and startup configuration",
    },
    preconditions: {
      targetDevice: "exact topology device id",
      topologyRevision: "must remain unchanged",
      deviceConsole: "port listening and model verified over CLI",
      targetVlan: "must remain absent",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "The change is committed only after running and startup configuration verification.",
    ],
  };
}

function projectApplyResult(
  plan: StoredVlanPlan,
  applied: VlanApplyResult,
  now: () => Date,
): Record<string, unknown> {
  return {
    planId: plan.id,
    status: "verified",
    appliedAt: now().toISOString(),
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: "create_vlan",
      vlanId: plan.vlanId,
      description: plan.description,
    },
    before: normalizedObservation(applied.before),
    after: applied.after ? normalizedObservation(applied.after) : null,
    verification: {
      vlanExists: applied.after?.exists === true,
      descriptionMatches: applied.after?.description === plan.description,
      result: "verified",
    },
    persistence: "startup_configuration",
    identity: plan.identity,
  };
}

function projectApplyFailure(
  plan: StoredVlanPlan,
  applied: VlanApplyResult,
  rollback: VlanRollbackResult | null,
  status: "failed" | "rolled_back" | "rollback_failed",
  now: () => Date,
): Record<string, unknown> {
  return {
    planId: plan.id,
    status,
    observedAt: now().toISOString(),
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: "create_vlan",
      vlanId: plan.vlanId,
      description: plan.description,
    },
    before: normalizedObservation(applied.before),
    after: applied.after ? normalizedObservation(applied.after) : null,
    appliedItems: applied.mutationAttempted
      ? [`vlan ${plan.vlanId}`, `description ${plan.description}`]
      : [],
    applyError: applied.error ?? null,
    rollback: rollback
      ? {
          status: rollback.status,
          before: normalizedObservation(rollback.before),
          after: rollback.after ? normalizedObservation(rollback.after) : null,
          error: rollback.error ?? null,
          verifiedAbsent:
            rollback.after !== null &&
            !rollback.after.exists &&
            (rollback.status === "verified" ||
              rollback.status === "not_needed"),
        }
      : {
          status: "not_attempted",
          reason: "No device mutation was attempted.",
        },
    persistence: "startup_configuration_unchanged",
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
