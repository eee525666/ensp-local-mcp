import { createHash, randomUUID } from "node:crypto";
import type {
  AssignAccessVlanChangeRequest,
  StoredAccessVlanPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedAccessObservation,
  normalizedObservation,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  AccessVlanApplyResult,
  AccessVlanObservation,
  AccessVlanPersistenceResult,
  AccessVlanRollbackResult,
  VlanObservation,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface AccessVlanPrecheck {
  target: ExecutionTarget;
  currentVlan: VlanObservation;
  currentInterface: AccessVlanObservation;
}

interface AccessVlanRecovery {
  status: TransactionStatus;
  rollback: AccessVlanRollbackResult;
  persistence: AccessVlanPersistenceResult | null;
  persistenceError: unknown;
}

export async function planAssignAccessVlan(
  request: AssignAccessVlanChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredAccessVlanPlan; result: Record<string, unknown> }> {
  const targetVlan = await support.configurator.readVlan({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
  });
  if (!targetVlan.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `Access VLAN ${request.change.vlanId} does not exist on ${target.device.name}.`,
      { labId: target.lab.id, vlan: normalizedObservation(targetVlan) },
    );
  }
  const beforeInterface = await support.configurator.readAccessVlan({
    port: target.consolePort,
    expectedModel: target.device.model,
    interfaceName: request.change.interfaceName,
  });
  support.assertAccessInterfaceCanChange(
    beforeInterface,
    request.change.vlanId,
  );

  const createdAt = now();
  const plan: StoredAccessVlanPlan = {
    id: randomUUID(),
    kind: "assign_access_vlan",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    interfaceName: request.change.interfaceName,
    vlanId: request.change.vlanId,
    beforeVlan: targetVlan,
    beforeInterface,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return {
    plan,
    result: projectPlan(plan, target.topology.warnings),
  };
}

export async function applyAssignAccessVlan(
  plan: StoredAccessVlanPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const rollbackAccess = async (
    context: AccessVlanPrecheck,
  ): Promise<AccessVlanRollbackResult> => {
    try {
      return await configurator.rollbackAccessVlan({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        restore: {
          linkType: plan.beforeInterface.linkType,
          accessVlan: plan.beforeInterface.accessVlan,
          explicitDefaultVlan: plan.beforeInterface.explicitDefaultVlan,
        },
      });
    } catch (error) {
      const appError = asAppError(error);
      return {
        status: "failed",
        before: plan.beforeInterface,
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
    AccessVlanPrecheck,
    AccessVlanApplyResult,
    AccessVlanPersistenceResult,
    AccessVlanRollbackResult,
    AccessVlanRecovery
  >({
    plan,
    snapshotVlanId: plan.vlanId,
    change: {
      kind: "assign_access_vlan",
      interfaceName: plan.interfaceName,
      vlanId: plan.vlanId,
    },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const currentVlan = await configurator.readVlan({
        port: target.consolePort,
        expectedModel: target.device.model,
        vlanId: plan.vlanId,
      });
      if (
        currentVlan.exists !== plan.beforeVlan.exists ||
        currentVlan.description !== plan.beforeVlan.description
      ) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The target VLAN state changed after the plan was created.",
          {
            planId: plan.id,
            expected: normalizedObservation(plan.beforeVlan),
            observed: normalizedObservation(currentVlan),
          },
        );
      }
      if (!currentVlan.exists) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          `Access VLAN ${plan.vlanId} no longer exists.`,
          { planId: plan.id },
        );
      }
      const currentInterface = await configurator.readAccessVlan({
        port: target.consolePort,
        expectedModel: target.device.model,
        interfaceName: plan.interfaceName,
      });
      support.assertAccessObservationUnchanged(
        plan.beforeInterface,
        currentInterface,
        plan.id,
      );
      return {
        context: { target, currentVlan, currentInterface },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          vlan: normalizedObservation(currentVlan),
          interface: normalizedAccessObservation(currentInterface),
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
      return configurator.applyAccessVlan({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        vlanId: plan.vlanId,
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
          applied.after?.linkType === "access" &&
          applied.after.accessVlan === plan.vlanId,
        details: {
          observed: applied.after
            ? normalizedAccessObservation(applied.after)
            : null,
        },
      };
    },
    async save(context) {
      return configurator.persistAccessVlan({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        expectedVlan: plan.vlanId,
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
        savedAfter: saved.after
          ? normalizedAccessObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readAccessVlan({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
      });
      const startup = saved.after;
      return {
        verified:
          running.linkType === "access" &&
          running.accessVlan === plan.vlanId &&
          startup?.linkType === "access" &&
          startup.accessVlan === plan.vlanId,
        details: {
          running: normalizedAccessObservation(running),
          saved: startup ? normalizedAccessObservation(startup) : null,
        },
      };
    },
    async rollback(context) {
      return rollbackAccess(context);
    },
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        rollback.after !== null &&
        rollback.after.linkType === plan.beforeInterface.linkType &&
        rollback.after.accessVlan === plan.beforeInterface.accessVlan
      );
    },
    async recover(context) {
      const rollback = await rollbackAccess(context);
      if (
        rollback.status === "failed" ||
        rollback.after === null ||
        rollback.after.linkType !== plan.beforeInterface.linkType ||
        rollback.after.accessVlan !== plan.beforeInterface.accessVlan
      ) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistAccessVlan({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          interfaceName: plan.interfaceName,
          expectedVlan: plan.beforeInterface.accessVlan ?? 1,
        });
        const savedRestored =
          persistence.status === "verified" &&
          persistence.after?.linkType === "access" &&
          persistence.after.accessVlan ===
            (plan.beforeInterface.accessVlan ?? 1);
        return {
          status: savedRestored ? "rolled_back" : "saved_not_rolled_back",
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
  plan: StoredAccessVlanPlan,
  outcome: TransactionRunResult<
    AccessVlanApplyResult,
    AccessVlanPersistenceResult,
    AccessVlanRollbackResult,
    AccessVlanRecovery
  >,
  now: () => Date,
): Record<string, unknown> {
  if (outcome.phase === "committed") {
    const applied = requireApplied(outcome);
    return {
      ...projectApplyResult(plan, applied, now),
      snapshot: outcome.snapshot,
      persisted: outcome.persistence?.after
        ? normalizedAccessObservation(outcome.persistence.after)
        : null,
      transactionLogPath: outcome.transactionLogPath,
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
        kind: "assign_access_vlan",
        interfaceName: plan.interfaceName,
        vlanId: plan.vlanId,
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
      kind: "assign_access_vlan",
      interfaceName: plan.interfaceName,
      vlanId: plan.vlanId,
    },
    before: normalizedAccessObservation(applied.before),
    after: applied.after ? normalizedAccessObservation(applied.after) : null,
    snapshot: outcome.snapshot,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: {
      status: recovery.status,
      rollback: {
        status: recovery.rollback.status,
        after: recovery.rollback.after
          ? normalizedAccessObservation(recovery.rollback.after)
          : null,
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            after: recovery.persistence.after
              ? normalizedAccessObservation(recovery.persistence.after)
              : null,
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

function projectPlan(
  plan: StoredAccessVlanPlan,
  topologyWarnings: string[],
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: plan.kind,
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        interfaceName: plan.interfaceName,
        vlanId: plan.vlanId,
        beforeVlan: normalizedObservation(plan.beforeVlan),
        beforeInterface: normalizedAccessObservation(plan.beforeInterface),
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
      kind: "assign_access_vlan",
      interfaceName: plan.interfaceName,
      vlanId: plan.vlanId,
    },
    before: {
      vlan: normalizedObservation(plan.beforeVlan),
      interface: normalizedAccessObservation(plan.beforeInterface),
    },
    after: {
      interface: {
        interfaceName: plan.interfaceName,
        linkType: "access",
        accessVlan: plan.vlanId,
      },
    },
    difference: [
      {
        path: "/interface/accessVlan",
        operation: "replace",
        before: plan.beforeInterface.accessVlan,
        after: plan.vlanId,
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify device model and fingerprint",
        `display vlan ${plan.vlanId}`,
        `display port vlan ${plan.interfaceName}`,
        `display current-configuration interface ${plan.interfaceName}`,
        "system-view",
        `interface ${plan.interfaceName}`,
        "port link-type access",
        `port default vlan ${plan.vlanId}`,
        "return",
        `display port vlan ${plan.interfaceName}`,
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      kind: "restore_access_vlan",
      interfaceName: plan.interfaceName,
      restore: {
        linkType: plan.beforeInterface.linkType,
        accessVlan: plan.beforeInterface.accessVlan,
        explicitDefaultVlan: plan.beforeInterface.explicitDefaultVlan,
      },
      verification:
        "Original access VLAN restored in running and startup configuration",
    },
    preconditions: {
      targetDevice:
        "exact topology device id and available fingerprint evidence",
      topologyRevision: "must remain unchanged",
      targetVlan: "must exist",
      interface: "must exist and remain in access mode with unchanged PVID",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "Access VLAN changes are limited to an existing interface already in access mode.",
    ],
  };
}

function projectApplyResult(
  plan: StoredAccessVlanPlan,
  applied: AccessVlanApplyResult,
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
      kind: "assign_access_vlan",
      interfaceName: plan.interfaceName,
      vlanId: plan.vlanId,
    },
    before: {
      vlan: normalizedObservation(plan.beforeVlan),
      interface: normalizedAccessObservation(applied.before),
    },
    after: applied.after
      ? normalizedAccessObservation(applied.after)
      : null,
    verification: {
      interfaceExists: applied.after?.exists === true,
      linkType: applied.after?.linkType ?? null,
      accessVlan: applied.after?.accessVlan ?? null,
      result: "verified",
    },
    persistence: "startup_configuration",
    identity: plan.identity,
  };
}

function projectApplyFailure(
  plan: StoredAccessVlanPlan,
  applied: AccessVlanApplyResult,
  rollback: AccessVlanRollbackResult | null,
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
      kind: "assign_access_vlan",
      interfaceName: plan.interfaceName,
      vlanId: plan.vlanId,
    },
    before: normalizedAccessObservation(applied.before),
    after: applied.after
      ? normalizedAccessObservation(applied.after)
      : null,
    appliedItems: applied.mutationAttempted
      ? [
          `interface ${plan.interfaceName}`,
          "port link-type access",
          `port default vlan ${plan.vlanId}`,
        ]
      : [],
    applyError: applied.error ?? null,
    rollback: rollback
      ? {
          status: rollback.status,
          before: normalizedAccessObservation(rollback.before),
          after: rollback.after
            ? normalizedAccessObservation(rollback.after)
            : null,
          error: rollback.error ?? null,
          verifiedRestored:
            rollback.after !== null &&
            rollback.after.linkType === plan.beforeInterface.linkType &&
            rollback.after.accessVlan === plan.beforeInterface.accessVlan &&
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
