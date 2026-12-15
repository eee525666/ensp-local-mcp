import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigurePortIsolationChangeRequest,
  StoredPortIsolationPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedPortIsolationObservation,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  PortIsolationApplyResult,
  PortIsolationObservation,
  PortIsolationPersistenceResult,
  PortIsolationRollbackResult,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface PortIsolationPrecheck {
  target: ExecutionTarget;
  currentInterface: PortIsolationObservation;
}

interface PortIsolationRecovery {
  status: TransactionStatus;
  rollback: PortIsolationRollbackResult;
  persistence: PortIsolationPersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigurePortIsolation(
  request: ConfigurePortIsolationChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{
  plan: StoredPortIsolationPlan;
  result: Record<string, unknown>;
}> {
  const beforeInterface = await support.configurator.readPortIsolation({
    port: target.consolePort,
    expectedModel: target.device.model,
    interfaceName: request.change.interfaceName,
  });
  support.assertPortIsolationCanChange(beforeInterface);

  const createdAt = now();
  const plan: StoredPortIsolationPlan = {
    id: randomUUID(),
    kind: "configure_port_isolation",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    interfaceName: request.change.interfaceName,
    groupId: request.change.groupId,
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

export async function applyConfigurePortIsolation(
  plan: StoredPortIsolationPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const rollbackIsolation = async (
    context: PortIsolationPrecheck,
  ): Promise<PortIsolationRollbackResult> => {
    try {
      return await configurator.rollbackPortIsolation({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        restore: {
          enabled: plan.beforeInterface.enabled,
          groupId: plan.beforeInterface.groupId,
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
    PortIsolationPrecheck,
    PortIsolationApplyResult,
    PortIsolationPersistenceResult,
    PortIsolationRollbackResult,
    PortIsolationRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: {
      kind: "configure_port_isolation",
      interfaceName: plan.interfaceName,
      groupId: plan.groupId,
    },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const currentInterface = await configurator.readPortIsolation({
        port: target.consolePort,
        expectedModel: target.device.model,
        interfaceName: plan.interfaceName,
      });
      support.assertPortIsolationObservationUnchanged(
        plan.beforeInterface,
        currentInterface,
        plan.id,
      );
      return {
        context: { target, currentInterface },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          interface: normalizedPortIsolationObservation(currentInterface),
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
      return configurator.applyPortIsolation({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        groupId: plan.groupId,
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
          applied.after?.enabled === true &&
          applied.after.groupId === plan.groupId,
        details: {
          observed: applied.after
            ? normalizedPortIsolationObservation(applied.after)
            : null,
        },
      };
    },
    async save(context) {
      return configurator.persistPortIsolation({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        expectedEnabled: true,
        expectedGroupId: plan.groupId,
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
          ? normalizedPortIsolationObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readPortIsolation({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
      });
      return {
        verified:
          running.enabled &&
          running.groupId === plan.groupId &&
          saved.after?.enabled === true &&
          saved.after.groupId === plan.groupId,
        details: {
          running: normalizedPortIsolationObservation(running),
          saved: saved.after
            ? normalizedPortIsolationObservation(saved.after)
            : null,
        },
      };
    },
    async rollback(context) {
      return rollbackIsolation(context);
    },
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        rollback.after !== null &&
        rollback.after.enabled === plan.beforeInterface.enabled &&
        rollback.after.groupId === plan.beforeInterface.groupId
      );
    },
    async recover(context) {
      const rollback = await rollbackIsolation(context);
      if (
        rollback.status === "failed" ||
        rollback.after === null ||
        rollback.after.enabled !== plan.beforeInterface.enabled ||
        rollback.after.groupId !== plan.beforeInterface.groupId
      ) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistPortIsolation({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          interfaceName: plan.interfaceName,
          expectedEnabled: plan.beforeInterface.enabled,
          expectedGroupId: plan.beforeInterface.groupId,
        });
        const savedRestored =
          persistence.status === "verified" &&
          persistence.after?.enabled === plan.beforeInterface.enabled &&
          persistence.after.groupId === plan.beforeInterface.groupId;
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

function projectPlan(
  plan: StoredPortIsolationPlan,
  topologyWarnings: string[],
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        interfaceName: plan.interfaceName,
        groupId: plan.groupId,
        before: normalizedPortIsolationObservation(plan.beforeInterface),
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
      kind: "configure_port_isolation",
      interfaceName: plan.interfaceName,
      groupId: plan.groupId,
    },
    before: normalizedPortIsolationObservation(plan.beforeInterface),
    after: {
      interfaceName: plan.interfaceName,
      enabled: true,
      groupId: plan.groupId,
    },
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify device model",
        `display port vlan ${plan.interfaceName}`,
        `display current-configuration interface ${plan.interfaceName}`,
        "system-view",
        `interface ${plan.interfaceName}`,
        `port-isolate enable group ${plan.groupId}`,
        "return",
        `display current-configuration interface ${plan.interfaceName}`,
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      kind: "configure_port_isolation",
      interfaceName: plan.interfaceName,
      groupId: plan.beforeInterface.groupId,
      enabled: plan.beforeInterface.enabled,
      verification: "restore original port-isolation state",
    },
    preconditions: {
      targetDevice: "exact topology device id",
      topologyRevision: "must remain unchanged",
      deviceConsole: "port listening and model verified over CLI",
      targetInterface: "must remain present and unchanged",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "The change is committed only after running and startup configuration verification.",
    ],
  };
}

function projectOutcome(
  plan: StoredPortIsolationPlan,
  outcome: TransactionRunResult<
    PortIsolationApplyResult,
    PortIsolationPersistenceResult,
    PortIsolationRollbackResult,
    PortIsolationRecovery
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
        kind: "configure_port_isolation",
        interfaceName: plan.interfaceName,
        groupId: plan.groupId,
      },
      before: normalizedPortIsolationObservation(applied.before),
      after: applied.after
        ? normalizedPortIsolationObservation(applied.after)
        : null,
      verification: {
        enabled: applied.after?.enabled === true,
        groupId: applied.after?.groupId === plan.groupId,
        result: "verified",
      },
      persistence: "startup_configuration",
      persisted: outcome.persistence?.after
        ? normalizedPortIsolationObservation(outcome.persistence.after)
        : null,
      snapshot: outcome.snapshot,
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
        kind: "configure_port_isolation",
        interfaceName: plan.interfaceName,
        groupId: plan.groupId,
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
        kind: "configure_port_isolation",
        interfaceName: plan.interfaceName,
        groupId: plan.groupId,
      },
      before: normalizedPortIsolationObservation(applied.before),
      after: applied.after
        ? normalizedPortIsolationObservation(applied.after)
        : null,
      applyError: applied.error ?? null,
      rollback: outcome.rollback,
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
      kind: "configure_port_isolation",
      interfaceName: plan.interfaceName,
      groupId: plan.groupId,
    },
    before: normalizedPortIsolationObservation(applied.before),
    after: applied.after
      ? normalizedPortIsolationObservation(applied.after)
      : null,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: {
      status: recovery.status,
      rollback: recovery.rollback,
      save: recovery.persistence,
      persistenceError:
        recovery.persistenceError === null
          ? null
          : asAppError(recovery.persistenceError),
    },
    snapshot: outcome.snapshot,
    transactionLogPath: outcome.transactionLogPath,
    transaction: outcome.transaction,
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
