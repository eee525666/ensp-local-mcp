import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureStpPriorityChangeRequest,
  StoredStpPriorityPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedStpPriorityObservation,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  StpPriorityApplyResult,
  StpPriorityObservation,
  StpPriorityPersistenceResult,
  StpPriorityRollbackResult,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface StpPriorityPrecheck {
  target: ExecutionTarget;
  currentPriority: StpPriorityObservation;
  currentSavedPriority: StpPriorityObservation;
}

interface StpPriorityRecovery {
  status: TransactionStatus;
  rollback: StpPriorityRollbackResult;
  persistence: StpPriorityPersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureStpPriority(
  request: ConfigureStpPriorityChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredStpPriorityPlan; result: Record<string, unknown> }> {
  assertStpPriority(request.change.priority);
  const beforePriority = await support.configurator.readStpPriority({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  if (beforePriority.priority === request.change.priority) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `STP bridge priority already equals ${request.change.priority}.`,
      { observed: normalizedStpPriorityObservation(beforePriority) },
    );
  }
  const beforeSavedPriority = await support.configurator.readSavedStpPriority({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  assertRunningAndSavedPriorityAgree(beforePriority, beforeSavedPriority);

  const createdAt = now();
  const plan: StoredStpPriorityPlan = {
    id: randomUUID(),
    kind: "configure_stp_priority",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    priority: request.change.priority,
    beforePriority,
    beforeSavedPriority,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return {
    plan,
    result: projectPlan(plan, target.topology.warnings),
  };
}

export async function applyConfigureStpPriority(
  plan: StoredStpPriorityPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const rollbackPriority = async (
    context: StpPriorityPrecheck,
  ): Promise<StpPriorityRollbackResult> => {
    try {
      return await configurator.rollbackStpPriority({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        restore: {
          priority: plan.beforePriority.priority,
          explicitPriority: plan.beforePriority.explicitPriority,
        },
      });
    } catch (error) {
      const appError = asAppError(error);
      return {
        status: "failed",
        before: plan.beforePriority,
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
    StpPriorityPrecheck,
    StpPriorityApplyResult,
    StpPriorityPersistenceResult,
    StpPriorityRollbackResult,
    StpPriorityRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: {
      kind: "configure_stp_priority",
      priority: plan.priority,
    },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const currentPriority = await configurator.readStpPriority({
        port: target.consolePort,
        expectedModel: target.device.model,
      });
      assertPriorityUnchanged(
        plan.beforePriority,
        currentPriority,
        plan.id,
        "running",
      );
      if (currentPriority.priority === plan.priority) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          `STP bridge priority already equals ${plan.priority}.`,
          { observed: normalizedStpPriorityObservation(currentPriority) },
        );
      }
      const currentSavedPriority =
        await configurator.readSavedStpPriority({
          port: target.consolePort,
          expectedModel: target.device.model,
        });
      assertPriorityUnchanged(
        plan.beforeSavedPriority,
        currentSavedPriority,
        plan.id,
        "saved",
      );
      assertRunningAndSavedPriorityAgree(
        currentPriority,
        currentSavedPriority,
      );
      return {
        context: {
          target,
          currentPriority,
          currentSavedPriority,
        },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          priority: normalizedStpPriorityObservation(currentPriority),
          savedPriority: normalizedStpPriorityObservation(
            currentSavedPriority,
          ),
          stpBrief: currentPriority.brief,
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
      return configurator.applyStpPriority({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        priority: plan.priority,
      });
    },
    applySucceeded(applied) {
      return applied.status === "verified";
    },
    applyDetails(applied) {
      return {
        mutationAttempted: applied.mutationAttempted,
        outputBytes: Buffer.byteLength(applied.output, "utf8"),
        after: applied.after
          ? normalizedStpPriorityObservation(applied.after)
          : null,
      };
    },
    applyError(applied) {
      return applied.error ?? null;
    },
    readback(_context, applied) {
      return {
        verified: stpPriorityMatches(applied.after, plan.priority),
        details: {
          observed: applied.after
            ? normalizedStpPriorityObservation(applied.after)
            : null,
          expectedPriority: plan.priority,
          stpBrief: applied.after?.brief ?? null,
        },
      };
    },
    async save(context) {
      return configurator.persistStpPriority({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        expectedPriority: plan.priority,
        expectedExplicitPriority: plan.priority !== 32768,
      });
    },
    saveSucceeded(saved) {
      return (
        saved.status === "verified" &&
        stpPriorityMatches(saved.after, plan.priority)
      );
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: saved.before
          ? normalizedStpPriorityObservation(saved.before)
          : null,
        savedAfter: saved.after
          ? normalizedStpPriorityObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readStpPriority({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
      });
      return {
        verified:
          stpPriorityMatches(running, plan.priority) &&
          stpPriorityMatches(saved.after, plan.priority),
        details: {
          running: normalizedStpPriorityObservation(running),
          saved: saved.after
            ? normalizedStpPriorityObservation(saved.after)
            : null,
          expectedPriority: plan.priority,
          stpBrief: running.brief,
        },
      };
    },
    async rollback(context) {
      return rollbackPriority(context);
    },
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        stpPriorityMatchesRestore(rollback.after, plan.beforePriority)
      );
    },
    async recover(context) {
      const rollback = await rollbackPriority(context);
      if (
        rollback.status === "failed" ||
        !stpPriorityMatchesRestore(rollback.after, plan.beforePriority)
      ) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistStpPriority({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          expectedPriority: plan.beforePriority.priority,
          expectedExplicitPriority: plan.beforePriority.explicitPriority,
        });
        return {
          status: stpPriorityMatchesRestore(
            persistence.after,
            plan.beforePriority,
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

function assertStpPriority(priority: number): void {
  if (
    !Number.isInteger(priority) ||
    priority < 0 ||
    priority > 61440 ||
    priority % 4096 !== 0
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "STP bridge priority must be a multiple of 4096 from 0 through 61440.",
    );
  }
}

function assertPriorityUnchanged(
  expected: StpPriorityObservation,
  observed: StpPriorityObservation,
  planId: string,
  state: "running" | "saved",
): void {
  if (
    expected.priority !== observed.priority ||
    expected.explicitPriority !== observed.explicitPriority
  ) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `The ${state} STP bridge priority changed after the plan was created.`,
      {
        planId,
        expected: normalizedStpPriorityObservation(expected),
        observed: normalizedStpPriorityObservation(observed),
      },
    );
  }
}

function assertRunningAndSavedPriorityAgree(
  running: StpPriorityObservation,
  saved: StpPriorityObservation,
): void {
  if (
    running.priority !== saved.priority ||
    running.explicitPriority !== saved.explicitPriority
  ) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "Running and startup configuration disagree about the STP bridge priority.",
      {
        running: normalizedStpPriorityObservation(running),
        saved: normalizedStpPriorityObservation(saved),
      },
    );
  }
}

function stpPriorityMatches(
  observation: StpPriorityObservation | null,
  expectedPriority: number,
): boolean {
  return (
    observation !== null &&
    observation.priority === expectedPriority &&
    observation.explicitPriority === (expectedPriority !== 32768)
  );
}

function stpPriorityMatchesRestore(
  observation: StpPriorityObservation | null,
  expected: Pick<StpPriorityObservation, "priority" | "explicitPriority">,
): boolean {
  return (
    observation !== null &&
    observation.priority === expected.priority &&
    observation.explicitPriority === expected.explicitPriority
  );
}

function stpPriorityCommand(
  priority: number,
  explicitPriority: boolean,
): string {
  return priority === 32768 && !explicitPriority
    ? "undo stp priority"
    : `stp priority ${priority}`;
}

function projectPlan(
  plan: StoredStpPriorityPlan,
  topologyWarnings: string[],
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: plan.kind,
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        priority: plan.priority,
        beforePriority: normalizedStpPriorityObservation(plan.beforePriority),
        beforeSavedPriority: normalizedStpPriorityObservation(
          plan.beforeSavedPriority,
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
      kind: "configure_stp_priority",
      priority: plan.priority,
    },
    before: {
      priority: normalizedStpPriorityObservation(plan.beforePriority),
      savedPriority: normalizedStpPriorityObservation(
        plan.beforeSavedPriority,
      ),
    },
    after: {
      priority: plan.priority,
      explicitPriority: plan.priority !== 32768,
    },
    difference: [
      {
        path: "/stp/priority",
        operation: "replace",
        before: plan.beforePriority.priority,
        after: plan.priority,
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify device model and fingerprint",
        "display current-configuration | include stp",
        "display stp brief",
        "system-view",
        stpPriorityCommand(plan.priority, plan.priority !== 32768),
        "return",
        "display current-configuration | include stp",
        "display stp brief",
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      kind: "restore_stp_priority",
      sequence: [
        "system-view",
        stpPriorityCommand(
          plan.beforePriority.priority,
          plan.beforePriority.explicitPriority,
        ),
        "return",
        "display current-configuration | include stp",
        "display stp brief",
        "save",
        "display saved-configuration",
      ],
      verification:
        "Original bridge priority restored in running and startup configuration",
    },
    preconditions: {
      targetDevice: "Huawei S-series switch with stable identity evidence",
      topologyRevision: "must remain unchanged",
      priority:
        "must be a 4096 multiple from 0 through 61440 and differ from the current value",
      runningAndSaved:
        "running and startup configurations must agree before planning and apply",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "The default priority 32768 is restored with 'undo stp priority'.",
      "Only the CIST/default instance priority is changed; other STP settings are not modified.",
    ],
  };
}

function projectOutcome(
  plan: StoredStpPriorityPlan,
  outcome: TransactionRunResult<
    StpPriorityApplyResult,
    StpPriorityPersistenceResult,
    StpPriorityRollbackResult,
    StpPriorityRecovery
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
        kind: "configure_stp_priority",
        priority: plan.priority,
      },
      before: {
        priority: normalizedStpPriorityObservation(applied.before),
      },
      after: applied.after
        ? normalizedStpPriorityObservation(applied.after)
        : null,
      stpBrief: applied.after?.brief ?? null,
      verification: {
        priority: applied.after?.priority ?? null,
        explicitPriority: applied.after?.explicitPriority ?? null,
        result: "verified",
      },
      persistence: "startup_configuration",
      snapshot: outcome.snapshot,
      persisted: outcome.persistence?.after
        ? normalizedStpPriorityObservation(outcome.persistence.after)
        : null,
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
        kind: "configure_stp_priority",
        priority: plan.priority,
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
      status:
        outcome.status === "rolled_back"
          ? "rolled_back"
          : outcome.status === "rollback_failed"
            ? "rollback_failed"
            : "failed",
      observedAt: now().toISOString(),
      labId: plan.labId,
      topologyRevision: plan.topologyRevision,
      device: deviceProjection(plan),
      change: {
        kind: "configure_stp_priority",
        priority: plan.priority,
      },
      before: normalizedStpPriorityObservation(applied.before),
      after: applied.after
        ? normalizedStpPriorityObservation(applied.after)
        : null,
      stpBrief: applied.after?.brief ?? applied.before.brief,
      appliedItems: applied.mutationAttempted
        ? [stpPriorityCommand(plan.priority, plan.priority !== 32768)]
        : [],
      applyError: applied.error ?? null,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            before: normalizedStpPriorityObservation(outcome.rollback.before),
            after: outcome.rollback.after
              ? normalizedStpPriorityObservation(outcome.rollback.after)
              : null,
            error: outcome.rollback.error ?? null,
            verifiedRestored: stpPriorityMatchesRestore(
              outcome.rollback.after,
              plan.beforePriority,
            ),
          }
        : {
            status: "not_attempted",
            reason: "No device mutation was attempted.",
          },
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
    throw new Error("Commit failure did not provide STP priority recovery details.");
  }
  return {
    planId: plan.id,
    status: recovery.status,
    observedAt: now().toISOString(),
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: "configure_stp_priority",
      priority: plan.priority,
    },
    before: normalizedStpPriorityObservation(applied.before),
    after: applied.after
      ? normalizedStpPriorityObservation(applied.after)
      : null,
    snapshot: outcome.snapshot,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: {
      status: recovery.status,
      rollback: {
        status: recovery.rollback.status,
        after: recovery.rollback.after
          ? normalizedStpPriorityObservation(recovery.rollback.after)
          : null,
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            after: recovery.persistence.after
              ? normalizedStpPriorityObservation(recovery.persistence.after)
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

function requireApplied<TApplied, TSaved, TRollback, TRecovery>(
  outcome: TransactionRunResult<TApplied, TSaved, TRollback, TRecovery>,
): TApplied {
  if (outcome.applied === null) {
    throw new Error("Transaction outcome did not include an apply result.");
  }
  return outcome.applied;
}
