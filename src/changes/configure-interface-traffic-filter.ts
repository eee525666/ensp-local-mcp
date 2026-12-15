import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureInterfaceTrafficFilterChangeRequest,
  StoredInterfaceTrafficFilterPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedTrafficFilterObservation,
} from "../configuration-contract.js";
import type { AclRuleTarget } from "../console.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  InterfaceTrafficFilterApplyResult,
  InterfaceTrafficFilterObservation,
  InterfaceTrafficFilterPersistenceResult,
  InterfaceTrafficFilterRollbackResult,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface TrafficFilterPrecheck {
  target: ExecutionTarget;
  current: InterfaceTrafficFilterObservation;
}

interface TrafficFilterRecovery {
  status: TransactionStatus;
  rollback: InterfaceTrafficFilterRollbackResult;
  persistence: InterfaceTrafficFilterPersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureInterfaceTrafficFilter(
  request: ConfigureInterfaceTrafficFilterChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{
  plan: StoredInterfaceTrafficFilterPlan;
  result: Record<string, unknown>;
}> {
  const readInput = {
    port: target.consolePort,
    expectedModel: target.device.model,
    interfaceName: request.change.interfaceName,
    direction: request.change.direction,
  };
  const before = await support.configurator.readTrafficFilter(readInput);
  const aclProbeTarget: AclRuleTarget = {
    aclNumber: request.change.aclNumber,
    ruleId: 0,
    action: "permit",
    protocol: "ip",
    source: { type: "any", network: null, prefixLength: null },
    destination: { type: "any", network: null, prefixLength: null },
    icmpType: null,
  };
  const aclProbe = await support.configurator.readAclRule({
    port: target.consolePort,
    expectedModel: target.device.model,
    target: aclProbeTarget,
  });
  if (!aclProbe.aclExists) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      `ACL ${request.change.aclNumber} must already exist before binding it to an interface.`,
      { aclNumber: request.change.aclNumber },
    );
  }
  support.assertTrafficFilterCanChange(
    before,
    request.change.operation,
    request.change.aclNumber,
  );
  const beforeSaved =
    await support.configurator.readSavedTrafficFilter(readInput);
  const createdAt = now();
  const plan: StoredInterfaceTrafficFilterPlan = {
    id: randomUUID(),
    kind: "configure_interface_traffic_filter",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
    operation: request.change.operation,
    interfaceName: request.change.interfaceName,
    direction: request.change.direction,
    aclNumber: request.change.aclNumber,
    before,
    beforeSaved,
  };
  return { plan, result: projectPlan(plan, target.topology.warnings) };
}

export async function applyConfigureInterfaceTrafficFilter(
  plan: StoredInterfaceTrafficFilterPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const rollbackFilter = async (
    context: TrafficFilterPrecheck,
  ): Promise<InterfaceTrafficFilterRollbackResult> => {
    try {
      return await configurator.rollbackTrafficFilter({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        direction: plan.direction,
        aclNumber: plan.aclNumber,
        restoreExists: plan.before.aclNumber !== null,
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
    TrafficFilterPrecheck,
    InterfaceTrafficFilterApplyResult,
    InterfaceTrafficFilterPersistenceResult,
    InterfaceTrafficFilterRollbackResult,
    TrafficFilterRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: {
      kind: "configure_interface_traffic_filter",
      operation: plan.operation,
      interfaceName: plan.interfaceName,
      direction: plan.direction,
      aclNumber: plan.aclNumber,
    },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const current = await configurator.readTrafficFilter({
        port: target.consolePort,
        expectedModel: target.device.model,
        interfaceName: plan.interfaceName,
        direction: plan.direction,
      });
      support.assertTrafficFilterObservationUnchanged(
        plan.before,
        current,
        plan.id,
      );
      return {
        context: { target, current },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          trafficFilter: normalizedTrafficFilterObservation(current),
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
      return configurator.applyTrafficFilter({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        operation: plan.operation,
        interfaceName: plan.interfaceName,
        direction: plan.direction,
        aclNumber: plan.aclNumber,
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
          plan.operation === "set"
            ? applied.after?.aclNumber === plan.aclNumber
            : applied.after?.aclNumber === null,
        details: {
          observed: applied.after
            ? normalizedTrafficFilterObservation(applied.after)
            : null,
        },
      };
    },
    async save(context) {
      return configurator.persistTrafficFilter({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        direction: plan.direction,
        aclNumber: plan.aclNumber,
        expectedExists: plan.operation === "set",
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
          ? normalizedTrafficFilterObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readTrafficFilter({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        direction: plan.direction,
      });
      const expectedAcl = plan.operation === "set" ? plan.aclNumber : null;
      return {
        verified:
          running.aclNumber === expectedAcl &&
          saved.after?.aclNumber === expectedAcl,
        details: {
          running: normalizedTrafficFilterObservation(running),
          saved: saved.after
            ? normalizedTrafficFilterObservation(saved.after)
            : null,
        },
      };
    },
    async rollback(context) {
      return rollbackFilter(context);
    },
    rollbackSucceeded(rollback) {
      return trafficFilterRestored(plan.before, rollback.after);
    },
    async recover(context) {
      const rollback = await rollbackFilter(context);
      if (!trafficFilterRestored(plan.before, rollback.after)) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistTrafficFilter({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          interfaceName: plan.interfaceName,
          direction: plan.direction,
          aclNumber: plan.aclNumber,
          expectedExists: plan.before.aclNumber !== null,
        });
        const savedRestored =
          persistence.status === "verified" &&
          persistence.after?.aclNumber === plan.before.aclNumber;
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

function trafficFilterRestored(
  before: InterfaceTrafficFilterObservation,
  after: InterfaceTrafficFilterObservation | null,
): boolean {
  return (
    after !== null &&
    after.interfaceName === before.interfaceName &&
    after.direction === before.direction &&
    after.aclNumber === before.aclNumber
  );
}

function projectPlan(
  plan: StoredInterfaceTrafficFilterPlan,
  topologyWarnings: string[],
): Record<string, unknown> {
  const target = trafficFilterTarget(plan);
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        operation: plan.operation,
        target,
        before: normalizedTrafficFilterObservation(plan.before),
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
      kind: "configure_interface_traffic_filter",
      operation: plan.operation,
      ...target,
    },
    before: normalizedTrafficFilterObservation(plan.before),
    beforeSaved: normalizedTrafficFilterObservation(plan.beforeSaved),
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify live AR2220 identity and interface",
        "verify target advanced ACL already exists",
        "display current-configuration",
        "system-view",
        `interface ${plan.interfaceName}`,
        plan.operation === "set"
          ? `traffic-filter ${plan.direction} acl ${plan.aclNumber}`
          : `undo traffic-filter ${plan.direction}`,
        "return",
        "display current-configuration",
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      kind: "configure_interface_traffic_filter",
      operation: plan.before.aclNumber === null ? "remove" : "set",
      ...target,
      restoreExists: plan.before.aclNumber !== null,
    },
    preconditions: {
      targetDevice: "live AR2220 verified from display version",
      topologyRevision: "must remain unchanged",
      interface: "must exist and remain unchanged",
      acl: "advanced ACL 3000..3999 must already exist",
      binding: "the selected direction must have no different existing binding",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "Only fixed inbound/outbound traffic-filter ACL bindings are supported.",
      "The ACL itself must be created separately with configure_acl_rule.",
      "The change is committed only after running and startup configuration verification.",
    ],
  };
}

function projectOutcome(
  plan: StoredInterfaceTrafficFilterPlan,
  outcome: TransactionRunResult<
    InterfaceTrafficFilterApplyResult,
    InterfaceTrafficFilterPersistenceResult,
    InterfaceTrafficFilterRollbackResult,
    TrafficFilterRecovery
  >,
  now: () => Date,
): Record<string, unknown> {
  const applied = outcome.applied;
  const target = trafficFilterTarget(plan);
  const common = {
    planId: plan.id,
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: "configure_interface_traffic_filter",
      operation: plan.operation,
      ...target,
    },
    before: applied
      ? normalizedTrafficFilterObservation(applied.before)
      : normalizedTrafficFilterObservation(plan.before),
    snapshot: outcome.snapshot,
    transactionLogPath: outcome.transactionLogPath,
    transaction: outcome.transaction,
    identity: plan.identity,
  };
  if (outcome.phase === "committed") {
    return {
      ...common,
      status: "verified",
      appliedAt: now().toISOString(),
      after: applied?.after
        ? normalizedTrafficFilterObservation(applied.after)
        : null,
      verification: {
        result: "verified",
        aclNumber:
          plan.operation === "set" ? plan.aclNumber : null,
      },
      persistence: "startup_configuration",
      persisted: outcome.persistence?.after
        ? normalizedTrafficFilterObservation(outcome.persistence.after)
        : null,
    };
  }
  if (outcome.phase === "snapshot_failed") {
    return {
      ...common,
      status: "not_committed",
      observedAt: now().toISOString(),
      snapshotError: outcome.error,
      persistence: "startup_configuration_unchanged",
    };
  }
  if (outcome.phase === "apply_failed") {
    return {
      ...common,
      status: outcome.status,
      observedAt: now().toISOString(),
      after: applied?.after
        ? normalizedTrafficFilterObservation(applied.after)
        : null,
      applyError: outcome.error,
      rollback: outcome.rollback,
      persistence: "startup_configuration_unchanged",
    };
  }
  const recovery = outcome.recovery;
  if (recovery === null) {
    throw new Error("Commit failure did not provide traffic-filter recovery details.");
  }
  return {
    ...common,
    status: recovery.status,
    observedAt: now().toISOString(),
    after: applied?.after
      ? normalizedTrafficFilterObservation(applied.after)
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
  };
}

function trafficFilterTarget(plan: StoredInterfaceTrafficFilterPlan) {
  return {
    interfaceName: plan.interfaceName,
    direction: plan.direction,
    aclNumber: plan.aclNumber,
  };
}
