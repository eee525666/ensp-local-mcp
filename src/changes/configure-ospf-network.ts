import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureOspfNetworkChangeRequest,
  StoredOspfNetworkPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedOspfNetworkObservation,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  OspfConfigurationObservation,
  OspfNetworkApplyResult,
  OspfNetworkObservation,
  OspfNetworkPersistenceResult,
  OspfNetworkRollbackResult,
  OspfNetworkTarget,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import {
  normalizeOspfAreaId,
  validateIpv4NetworkAddress,
  wildcardFromPrefix,
} from "../ipv4.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface OspfPrecheck {
  target: ExecutionTarget;
  current: OspfNetworkObservation;
}

interface OspfRecovery {
  status: TransactionStatus;
  rollback: OspfNetworkRollbackResult;
  persistence: OspfNetworkPersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureOspfNetwork(
  request: ConfigureOspfNetworkChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredOspfNetworkPlan; result: Record<string, unknown> }> {
  const routeTarget = normalizedTarget(request.change);
  assertOspfTarget(routeTarget);
  const configuration = await support.configurator.readOspfConfiguration({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  const current = observation(configuration, routeTarget);
  if (request.change.operation === "add" && current.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The exact OSPF network declaration already exists.",
      { observed: normalizedOspfNetworkObservation(current) },
    );
  }
  if (request.change.operation === "remove" && !current.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The exact OSPF network declaration to remove does not exist.",
      { expected: projectTarget(routeTarget) },
    );
  }

  const createdAt = now();
  const plan: StoredOspfNetworkPlan = {
    id: randomUUID(),
    kind: "configure_ospf_network",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    operation: request.change.operation,
    ...routeTarget,
    wildcard: wildcardFromPrefix(routeTarget.prefixLength),
    beforeNetwork: current,
    beforeProcessExists: current.processExists,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return {
    plan,
    result: projectPlan(plan, target.topology.warnings),
  };
}

export async function applyConfigureOspfNetwork(
  plan: StoredOspfNetworkPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const target = planTarget(plan);
  const rollbackNetwork = async (
    context: OspfPrecheck,
  ): Promise<OspfNetworkRollbackResult> => {
    try {
      return await configurator.rollbackOspfNetwork({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        target,
        restoreNetworkExists: plan.beforeNetwork.exists,
        restoreProcessExists: plan.beforeProcessExists,
      });
    } catch (error) {
      const appError = asAppError(error);
      return {
        status: "failed",
        before: plan.beforeNetwork,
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
    OspfPrecheck,
    OspfNetworkApplyResult,
    OspfNetworkPersistenceResult,
    OspfNetworkRollbackResult,
    OspfRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: {
      kind: "configure_ospf_network",
      operation: plan.operation,
      ...projectTarget(target),
    },
    async precheck() {
      const checkedTarget = await support.precheckPlan(plan);
      const configuration = await configurator.readOspfConfiguration({
        port: checkedTarget.consolePort,
        expectedModel: checkedTarget.device.model,
      });
      const current = observation(configuration, target);
      if (
        current.processExists !== plan.beforeProcessExists ||
        (plan.operation === "add" ? current.exists : !current.exists)
      ) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The OSPF process or target network changed after planning.",
          {
            expected: {
              processExists: plan.beforeProcessExists,
              networkExists: plan.beforeNetwork.exists,
            },
            observed: normalizedOspfNetworkObservation(current),
          },
        );
      }
      return {
        context: { target: checkedTarget, current },
        details: {
          topologyRevision: checkedTarget.topology.revision,
          deviceId: checkedTarget.device.id,
          consolePort: checkedTarget.consolePort,
          ospf: normalizedOspfNetworkObservation(current),
          deviceIdentity: checkedTarget.identity,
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
      return configurator.applyOspfNetwork({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        operation: plan.operation,
        ...target,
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
        verified: stateMatches(
          applied.after,
          plan.operation === "add",
          true,
        ),
        details: {
          observed: applied.after
            ? normalizedOspfNetworkObservation(applied.after)
            : null,
          expectedExists: plan.operation === "add",
          expectedProcessExists: true,
        },
      };
    },
    async save(context) {
      return configurator.persistOspfNetwork({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        target,
        expectedExists: plan.operation === "add",
        expectedProcessExists: true,
      });
    },
    saveSucceeded(saved) {
      return (
        saved.status === "verified" &&
        stateMatches(saved.after, plan.operation === "add", true)
      );
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: saved.before
          ? normalizedOspfNetworkObservation(saved.before)
          : null,
        savedAfter: saved.after
          ? normalizedOspfNetworkObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const configuration = await configurator.readOspfConfiguration({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
      });
      const running = observation(configuration, target);
      return {
        verified:
          stateMatches(running, plan.operation === "add", true) &&
          stateMatches(saved.after, plan.operation === "add", true),
        details: {
          running: normalizedOspfNetworkObservation(running),
          saved: saved.after
            ? normalizedOspfNetworkObservation(saved.after)
            : null,
          expectedExists: plan.operation === "add",
          expectedProcessExists: true,
        },
      };
    },
    async rollback(context) {
      return rollbackNetwork(context);
    },
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        stateMatches(
          rollback.after,
          plan.beforeNetwork.exists,
          plan.beforeProcessExists,
        )
      );
    },
    async recover(context) {
      const rollback = await rollbackNetwork(context);
      if (
        rollback.status === "failed" ||
        !stateMatches(
          rollback.after,
          plan.beforeNetwork.exists,
          plan.beforeProcessExists,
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
        const persistence = await configurator.persistOspfNetwork({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          target,
          expectedExists: plan.beforeNetwork.exists,
          expectedProcessExists: plan.beforeProcessExists,
        });
        return {
          status: stateMatches(
            persistence.after,
            plan.beforeNetwork.exists,
            plan.beforeProcessExists,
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

function normalizedTarget(
  change: ConfigureOspfNetworkChangeRequest["change"],
): OspfNetworkTarget {
  return {
    processId: change.processId,
    areaId: normalizeOspfAreaId(change.areaId) ?? "",
    network: change.network,
    prefixLength: change.prefixLength,
  };
}

function assertOspfTarget(target: OspfNetworkTarget): void {
  if (
    !Number.isInteger(target.processId) ||
    target.processId < 1 ||
    target.processId > 65535 ||
    normalizeOspfAreaId(target.areaId) !== target.areaId ||
    validateIpv4NetworkAddress(target.network, target.prefixLength) !== null
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "OSPF process, area, or network declaration is invalid.",
      { expected: projectTarget(target) },
    );
  }
}

function planTarget(plan: StoredOspfNetworkPlan): OspfNetworkTarget {
  return {
    processId: plan.processId,
    areaId: plan.areaId,
    network: plan.network,
    prefixLength: plan.prefixLength,
  };
}

function observation(
  configuration: OspfConfigurationObservation,
  target: OspfNetworkTarget,
): OspfNetworkObservation {
  return {
    ...target,
    wildcard: wildcardFromPrefix(target.prefixLength),
    exists: configuration.networks.some(
      (network) =>
        network.processId === target.processId &&
        network.areaId === target.areaId &&
        network.network === target.network &&
        network.prefixLength === target.prefixLength,
    ),
    processExists: configuration.processIds.includes(target.processId),
    prompt: configuration.prompt,
    output: configuration.output,
  };
}

function stateMatches(
  observation: OspfNetworkObservation | null,
  exists: boolean,
  processExists: boolean,
): boolean {
  return (
    observation !== null &&
    observation.exists === exists &&
    observation.processExists === processExists
  );
}

function projectTarget(target: OspfNetworkTarget) {
  return {
    processId: target.processId,
    areaId: target.areaId,
    network: target.network,
    prefixLength: target.prefixLength,
    wildcard: wildcardFromPrefix(target.prefixLength),
  };
}

function projectPlan(
  plan: StoredOspfNetworkPlan,
  warnings: string[],
): Record<string, unknown> {
  const target = planTarget(plan);
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: plan.kind,
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        operation: plan.operation,
        target: projectTarget(target),
        before: normalizedOspfNetworkObservation(plan.beforeNetwork),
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
      kind: "configure_ospf_network",
      operation: plan.operation,
      ...projectTarget(target),
    },
    before: normalizedOspfNetworkObservation(plan.beforeNetwork),
    after: {
      ...projectTarget(target),
      exists: plan.operation === "add",
      processExists: true,
    },
    difference: [
      {
        path: "/ospfNetwork/exists",
        operation: "replace",
        before: plan.beforeNetwork.exists,
        after: plan.operation === "add",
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
        `${plan.operation === "remove" ? "undo " : ""}network ${plan.network} ${plan.wildcard}`,
        "return",
        "display current-configuration configuration ospf",
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      cleanupProcess:
        !plan.beforeProcessExists && !plan.beforeNetwork.exists,
      verification:
        "Original OSPF process and network declaration state restored in running and startup configuration",
    },
    preconditions: {
      targetDevice:
        "exact topology device id and available fingerprint evidence",
      route:
        plan.operation === "add"
          ? "the exact process, area, network, and wildcard declaration must not already exist"
          : "the exact process, area, network, and wildcard declaration must already exist",
      processExistence: "must remain unchanged after planning",
      defaultRoute: "0.0.0.0/0 is rejected",
    },
    identity: plan.identity,
    warnings: [
      ...warnings,
      "Removing a network never deletes an existing OSPF process; only rollback of a process created by this change may run undo ospf <id>.",
    ],
  };
}

function projectOutcome(
  plan: StoredOspfNetworkPlan,
  outcome: TransactionRunResult<
    OspfNetworkApplyResult,
    OspfNetworkPersistenceResult,
    OspfNetworkRollbackResult,
    OspfRecovery
  >,
  now: () => Date,
): Record<string, unknown> {
  const target = planTarget(plan);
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
        kind: "configure_ospf_network",
        operation: plan.operation,
        ...projectTarget(target),
      },
      before: normalizedOspfNetworkObservation(applied.before),
      after: applied.after
        ? normalizedOspfNetworkObservation(applied.after)
        : null,
      verification: {
        networkExists: applied.after?.exists ?? null,
        processExists: applied.after?.processExists ?? null,
        result: "verified",
      },
      persistence: "startup_configuration",
      snapshot: outcome.snapshot,
      persisted: outcome.persistence?.after
        ? normalizedOspfNetworkObservation(outcome.persistence.after)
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
        kind: "configure_ospf_network",
        operation: plan.operation,
        ...projectTarget(target),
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
        kind: "configure_ospf_network",
        operation: plan.operation,
        ...projectTarget(target),
      },
      before: normalizedOspfNetworkObservation(applied.before),
      after: applied.after
        ? normalizedOspfNetworkObservation(applied.after)
        : null,
      appliedItems: applied.mutationAttempted
        ? [`${plan.operation === "remove" ? "undo " : ""}network ${plan.network} ${plan.wildcard}`]
        : [],
      applyError: applied.error ?? null,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            before: normalizedOspfNetworkObservation(outcome.rollback.before),
            after: outcome.rollback.after
              ? normalizedOspfNetworkObservation(outcome.rollback.after)
              : null,
            error: outcome.rollback.error ?? null,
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
    throw new Error("Commit failure did not provide OSPF recovery details.");
  }
  return {
    planId: plan.id,
    status: recovery.status,
    observedAt: now().toISOString(),
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: "configure_ospf_network",
      operation: plan.operation,
      ...projectTarget(target),
    },
    before: normalizedOspfNetworkObservation(applied.before),
    after: applied.after
      ? normalizedOspfNetworkObservation(applied.after)
      : null,
    snapshot: outcome.snapshot,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: {
      status: recovery.status,
      rollback: {
        status: recovery.rollback.status,
        after: recovery.rollback.after
          ? normalizedOspfNetworkObservation(recovery.rollback.after)
          : null,
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            after: recovery.persistence.after
              ? normalizedOspfNetworkObservation(recovery.persistence.after)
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
