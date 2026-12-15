import { createHash, randomUUID } from "node:crypto";
import type {
  AllowTrunkVlansChangeRequest,
  StoredTrunkVlanPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedObservation,
  normalizedTrunkObservation,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  TrunkVlanApplyResult,
  TrunkVlanObservation,
  TrunkVlanPersistenceResult,
  TrunkVlanRollbackResult,
  VlanObservation,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface TrunkVlanPrecheck {
  target: ExecutionTarget;
  currentInterface: TrunkVlanObservation;
  currentTargetVlans: VlanObservation[];
  expectedVlans: number[];
}

interface TrunkVlanRecovery {
  status: TransactionStatus;
  rollback: TrunkVlanRollbackResult;
  persistence: TrunkVlanPersistenceResult | null;
  persistenceError: unknown;
}

export async function planAllowTrunkVlans(
  request: AllowTrunkVlansChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredTrunkVlanPlan; result: Record<string, unknown> }> {
  const vlanIds = normalizeVlanIds(request.change.vlanIds);
  const beforeTargetVlans: VlanObservation[] = [];
  if (request.change.operation === "add") {
    for (const vlanId of vlanIds) {
      beforeTargetVlans.push(
        await support.configurator.readVlan({
          port: target.consolePort,
          expectedModel: target.device.model,
          vlanId,
        }),
      );
    }
  }
  const missing = beforeTargetVlans.find((vlan) => !vlan.exists);
  if (missing) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `VLAN ${missing.vlanId} does not exist on ${target.device.name}.`,
      {
        labId: target.lab.id,
        vlan: normalizedObservation(missing),
      },
    );
  }
  const beforeInterface = await support.configurator.readTrunkVlan({
    port: target.consolePort,
    expectedModel: target.device.model,
    interfaceName: request.change.interfaceName,
  });
  support.assertTrunkInterfaceCanChange(
    beforeInterface,
    vlanIds,
    request.change.operation,
  );

  const createdAt = now();
  const plan: StoredTrunkVlanPlan = {
    id: randomUUID(),
    kind: "allow_trunk_vlans",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    interfaceName: request.change.interfaceName,
    operation: request.change.operation,
    vlanIds,
    beforeInterface,
    beforeTargetVlans,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return {
    plan,
    result: projectPlan(plan, target.topology.warnings),
  };
}

export async function applyAllowTrunkVlans(
  plan: StoredTrunkVlanPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const expectedVlans = applyOperation(
    plan.beforeInterface.allowedVlans,
    plan.operation,
    plan.vlanIds,
  );
  const rollbackTrunk = async (
    context: TrunkVlanPrecheck,
  ): Promise<TrunkVlanRollbackResult> => {
    try {
      return await configurator.rollbackTrunkVlan({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        restore: {
          allowedVlans: plan.beforeInterface.allowedVlans,
          allowsAll: false,
          explicitAllowedConfig:
            plan.beforeInterface.explicitAllowedConfig,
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
    TrunkVlanPrecheck,
    TrunkVlanApplyResult,
    TrunkVlanPersistenceResult,
    TrunkVlanRollbackResult,
    TrunkVlanRecovery
  >({
    plan,
    snapshotVlanId: plan.vlanIds[0] ?? 1,
    change: {
      kind: "allow_trunk_vlans",
      interfaceName: plan.interfaceName,
      operation: plan.operation,
      vlanIds: plan.vlanIds,
    },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const currentTargetVlans: VlanObservation[] = [];
      if (plan.operation === "add") {
        for (const expected of plan.beforeTargetVlans) {
          const observed = await configurator.readVlan({
            port: target.consolePort,
            expectedModel: target.device.model,
            vlanId: expected.vlanId,
          });
          support.assertObservationUnchanged(expected, observed, plan.id);
          currentTargetVlans.push(observed);
        }
      }
      const currentInterface = await configurator.readTrunkVlan({
        port: target.consolePort,
        expectedModel: target.device.model,
        interfaceName: plan.interfaceName,
      });
      support.assertTrunkObservationUnchanged(
        plan.beforeInterface,
        currentInterface,
        plan.id,
      );
      return {
        context: {
          target,
          currentInterface,
          currentTargetVlans,
          expectedVlans,
        },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          interface: normalizedTrunkObservation(currentInterface),
          targetVlans: currentTargetVlans.map(normalizedObservation),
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
      return configurator.applyTrunkVlan({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        operation: plan.operation,
        vlanIds: plan.vlanIds,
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
    readback(context, applied) {
      return {
        verified:
          applied.after?.linkType === "trunk" &&
          !applied.after.allowsAll &&
          sameVlanSet(applied.after.allowedVlans, context.expectedVlans),
        details: {
          observed: applied.after
            ? normalizedTrunkObservation(applied.after)
            : null,
          expectedVlans: context.expectedVlans,
        },
      };
    },
    async save(context) {
      return configurator.persistTrunkVlan({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        expectedVlanIds: context.expectedVlans,
        expectedAllowsAll: false,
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
        savedBefore: saved.before
          ? normalizedTrunkObservation(saved.before)
          : null,
        savedAfter: saved.after
          ? normalizedTrunkObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readTrunkVlan({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
      });
      const startup = saved.after;
      return {
        verified:
          running.linkType === "trunk" &&
          !running.allowsAll &&
          sameVlanSet(running.allowedVlans, context.expectedVlans) &&
          startup?.linkType === "trunk" &&
          !startup.allowsAll &&
          sameVlanSet(startup.allowedVlans, context.expectedVlans),
        details: {
          running: normalizedTrunkObservation(running),
          saved: startup ? normalizedTrunkObservation(startup) : null,
          expectedVlans: context.expectedVlans,
        },
      };
    },
    async rollback(context) {
      return rollbackTrunk(context);
    },
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        rollback.after !== null &&
        rollback.after.linkType === "trunk" &&
        !rollback.after.allowsAll &&
        sameVlanSet(
          rollback.after.allowedVlans,
          plan.beforeInterface.allowedVlans,
        )
      );
    },
    async recover(context) {
      const rollback = await rollbackTrunk(context);
      if (
        rollback.status === "failed" ||
        rollback.after === null ||
        rollback.after.linkType !== "trunk" ||
        rollback.after.allowsAll ||
        !sameVlanSet(
          rollback.after.allowedVlans,
          plan.beforeInterface.allowedVlans,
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
        const persistence = await configurator.persistTrunkVlan({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          interfaceName: plan.interfaceName,
          expectedVlanIds: plan.beforeInterface.allowedVlans,
          expectedAllowsAll: false,
        });
        const savedRestored =
          persistence.status === "verified" &&
          persistence.after?.linkType === "trunk" &&
          !persistence.after.allowsAll &&
          sameVlanSet(
            persistence.after.allowedVlans,
            plan.beforeInterface.allowedVlans,
          );
        return {
          status: savedRestored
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

function projectPlan(
  plan: StoredTrunkVlanPlan,
  topologyWarnings: string[],
): Record<string, unknown> {
  const expectedVlans = applyOperation(
    plan.beforeInterface.allowedVlans,
    plan.operation,
    plan.vlanIds,
  );
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: plan.kind,
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        interfaceName: plan.interfaceName,
        operation: plan.operation,
        vlanIds: plan.vlanIds,
        beforeInterface: normalizedTrunkObservation(plan.beforeInterface),
        beforeTargetVlans: plan.beforeTargetVlans.map(normalizedObservation),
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
      kind: "allow_trunk_vlans",
      interfaceName: plan.interfaceName,
      operation: plan.operation,
      vlanIds: plan.vlanIds,
    },
    before: {
      interface: normalizedTrunkObservation(plan.beforeInterface),
      targetVlans: plan.beforeTargetVlans.map(normalizedObservation),
    },
    after: {
      interface: {
        interfaceName: plan.interfaceName,
        linkType: "trunk",
        allowedVlans: expectedVlans,
        allowsAll: false,
      },
    },
    difference: [
      {
        path: "/interface/allowedVlans",
        operation: "replace",
        before: plan.beforeInterface.allowedVlans,
        after: expectedVlans,
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify device model and fingerprint",
        `display port vlan ${plan.interfaceName}`,
        `display current-configuration interface ${plan.interfaceName}`,
        "system-view",
        `interface ${plan.interfaceName}`,
        `${plan.operation === "remove" ? "undo " : ""}port trunk allow-pass vlan ${plan.vlanIds.join(" ")}`,
        "return",
        `display port vlan ${plan.interfaceName}`,
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      kind: "restore_trunk_allowed_vlans",
      interfaceName: plan.interfaceName,
      restore: {
        allowedVlans: plan.beforeInterface.allowedVlans,
        allowsAll: plan.beforeInterface.allowsAll,
        explicitAllowedConfig:
          plan.beforeInterface.explicitAllowedConfig,
      },
      verification:
        "Original trunk allowed VLAN set restored in running and startup configuration",
    },
    preconditions: {
      targetDevice:
        "exact topology device id and available fingerprint evidence",
      topologyRevision: "must remain unchanged",
      targetVlans:
        plan.operation === "add"
          ? "must exist and remain unchanged"
          : "not required for removal",
      interface:
        "must exist and remain in trunk mode with an unchanged finite allow list",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "Trunk changes never convert access or hybrid interfaces and reject unrestricted allow lists.",
    ],
  };
}

function projectOutcome(
  plan: StoredTrunkVlanPlan,
  outcome: TransactionRunResult<
    TrunkVlanApplyResult,
    TrunkVlanPersistenceResult,
    TrunkVlanRollbackResult,
    TrunkVlanRecovery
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
        kind: "allow_trunk_vlans",
        interfaceName: plan.interfaceName,
        operation: plan.operation,
        vlanIds: plan.vlanIds,
      },
      before: {
        interface: normalizedTrunkObservation(applied.before),
        targetVlans: plan.beforeTargetVlans.map(normalizedObservation),
      },
      after: applied.after
        ? normalizedTrunkObservation(applied.after)
        : null,
      verification: {
        linkType: applied.after?.linkType ?? null,
        allowedVlans: applied.after?.allowedVlans ?? null,
        result: "verified",
      },
      persistence: "startup_configuration",
      snapshot: outcome.snapshot,
      persisted: outcome.persistence?.after
        ? normalizedTrunkObservation(outcome.persistence.after)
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
        kind: "allow_trunk_vlans",
        interfaceName: plan.interfaceName,
        operation: plan.operation,
        vlanIds: plan.vlanIds,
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
      planId: plan.id,
      status,
      observedAt: now().toISOString(),
      labId: plan.labId,
      topologyRevision: plan.topologyRevision,
      device: deviceProjection(plan),
      change: {
        kind: "allow_trunk_vlans",
        interfaceName: plan.interfaceName,
        operation: plan.operation,
        vlanIds: plan.vlanIds,
      },
      before: normalizedTrunkObservation(applied.before),
      after: applied.after
        ? normalizedTrunkObservation(applied.after)
        : null,
      appliedItems: applied.mutationAttempted
        ? [
            `${plan.operation === "remove" ? "undo " : ""}port trunk allow-pass vlan ${plan.vlanIds.join(" ")}`,
          ]
        : [],
      applyError: applied.error ?? null,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            before: normalizedTrunkObservation(outcome.rollback.before),
            after: outcome.rollback.after
              ? normalizedTrunkObservation(outcome.rollback.after)
              : null,
            error: outcome.rollback.error ?? null,
            verifiedRestored:
              outcome.rollback.after !== null &&
              sameVlanSet(
                outcome.rollback.after.allowedVlans,
                plan.beforeInterface.allowedVlans,
              ) &&
              (outcome.rollback.status === "verified" ||
                outcome.rollback.status === "not_needed"),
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
      kind: "allow_trunk_vlans",
      interfaceName: plan.interfaceName,
      operation: plan.operation,
      vlanIds: plan.vlanIds,
    },
    before: normalizedTrunkObservation(applied.before),
    after: applied.after
      ? normalizedTrunkObservation(applied.after)
      : null,
    snapshot: outcome.snapshot,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: {
      status: recovery.status,
      rollback: {
        status: recovery.rollback.status,
        after: recovery.rollback.after
          ? normalizedTrunkObservation(recovery.rollback.after)
          : null,
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            after: recovery.persistence.after
              ? normalizedTrunkObservation(recovery.persistence.after)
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

function normalizeVlanIds(vlanIds: number[]): number[] {
  if (
    vlanIds.length === 0 ||
    vlanIds.some(
      (vlanId) =>
        !Number.isInteger(vlanId) || vlanId < 2 || vlanId > 4094,
    )
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Trunk VLAN IDs must contain integers from 2 through 4094.",
    );
  }
  return [...new Set(vlanIds)].sort((left, right) => left - right);
}

function applyOperation(
  current: number[],
  operation: "add" | "remove",
  vlanIds: number[],
): number[] {
  const values = new Set(current);
  for (const vlanId of vlanIds) {
    if (operation === "add") {
      values.add(vlanId);
    } else {
      values.delete(vlanId);
    }
  }
  return [...values].sort((left, right) => left - right);
}

function sameVlanSet(left: number[], right: number[]): boolean {
  return (
    left.length === right.length &&
    left.every((vlanId, index) => vlanId === right[index])
  );
}

function requireApplied<TApplied, TSaved, TRollback, TRecovery>(
  outcome: TransactionRunResult<TApplied, TSaved, TRollback, TRecovery>,
): TApplied {
  if (outcome.applied === null) {
    throw new Error("Transaction outcome did not include an apply result.");
  }
  return outcome.applied;
}
