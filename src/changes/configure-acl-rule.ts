import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureAclRuleChangeRequest,
  StoredAclRulePlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedAclRuleObservation,
  normalizedAclRuleTarget,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  AclRuleApplyResult,
  AclRuleObservation,
  AclRulePersistenceResult,
  AclRuleRollbackResult,
  AclRuleTarget,
} from "../console.js";
import { asAppError } from "../errors.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface AclRulePrecheck {
  target: ExecutionTarget;
  current: AclRuleObservation;
}

interface AclRuleRecovery {
  status: TransactionStatus;
  rollback: AclRuleRollbackResult;
  persistence: AclRulePersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureAclRule(
  request: ConfigureAclRuleChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredAclRulePlan; result: Record<string, unknown> }> {
  const targetInput = normalizeAclTarget(request.change.target);
  const readInput = {
    port: target.consolePort,
    expectedModel: target.device.model,
    target: targetInput,
  };
  const before = await support.configurator.readAclRule(readInput);
  support.assertAclRuleCanChange(before, request.change.operation);
  const beforeSaved = await support.configurator.readSavedAclRule(readInput);
  const createdAt = now();
  const plan: StoredAclRulePlan = {
    id: randomUUID(),
    kind: "configure_acl_rule",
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
    target: targetInput,
    before,
    beforeSaved,
  };
  return { plan, result: projectPlan(plan, target.topology.warnings) };
}

function normalizeAclTarget(target: AclRuleTarget): AclRuleTarget {
  return {
    ...target,
    source: {
      type: target.source.type,
      network: target.source.network ?? null,
      prefixLength: target.source.prefixLength ?? null,
    },
    destination:
      target.destination === null
        ? null
        : {
            type: target.destination.type,
            network: target.destination.network ?? null,
            prefixLength: target.destination.prefixLength ?? null,
          },
    icmpType: target.icmpType ?? null,
    destinationPort: target.destinationPort ?? null,
  };
}

export async function applyConfigureAclRule(
  plan: StoredAclRulePlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const rollbackRule = async (
    context: AclRulePrecheck,
  ): Promise<AclRuleRollbackResult> => {
    try {
      return await configurator.rollbackAclRule({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        target: plan.target,
        restoreRule: plan.before.rule,
        restoreAclExists: plan.before.aclExists,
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
    AclRulePrecheck,
    AclRuleApplyResult,
    AclRulePersistenceResult,
    AclRuleRollbackResult,
    AclRuleRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: {
      kind: "configure_acl_rule",
      operation: plan.operation,
      target: normalizedAclRuleTarget(plan.target),
    },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const current = await configurator.readAclRule({
        port: target.consolePort,
        expectedModel: target.device.model,
        target: plan.target,
      });
      support.assertAclRuleObservationUnchanged(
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
          aclRule: normalizedAclRuleObservation(current),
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
      return configurator.applyAclRule({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        operation: plan.operation,
        target: plan.target,
        beforeAclExists: plan.before.aclExists,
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
          plan.operation === "add"
            ? applied.after?.exists === true
            : applied.after?.sequenceExists === false,
        details: {
          observed: applied.after
            ? normalizedAclRuleObservation(applied.after)
            : null,
        },
      };
    },
    async save(context) {
      return configurator.persistAclRule({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        target: plan.target,
        expectedExists: plan.operation === "add",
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
          ? normalizedAclRuleObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readAclRule({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        target: plan.target,
      });
      const expectedExists = plan.operation === "add";
      return {
        verified:
          (expectedExists
            ? running.exists
            : !running.sequenceExists) &&
          (expectedExists
            ? saved.after?.exists === true
            : saved.after?.sequenceExists === false),
        details: {
          running: normalizedAclRuleObservation(running),
          saved: saved.after
            ? normalizedAclRuleObservation(saved.after)
            : null,
        },
      };
    },
    async rollback(context) {
      return rollbackRule(context);
    },
    rollbackSucceeded(rollback) {
      return aclRuleRestored(plan.before, rollback.after);
    },
    async recover(context) {
      const rollback = await rollbackRule(context);
      if (!aclRuleRestored(plan.before, rollback.after)) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistAclRule({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          target: plan.target,
          expectedExists: plan.before.exists,
        });
        const savedRestored =
          persistence.status === "verified" &&
          (plan.before.exists
            ? persistence.after?.exists === true
            : persistence.after?.sequenceExists === false);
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

function aclRuleRestored(
  before: AclRuleObservation,
  after: AclRuleObservation | null,
): boolean {
  if (after === null) {
    return false;
  }
  if (before.sequenceExists) {
    return after.exists;
  }
  return !after.sequenceExists && after.aclExists === before.aclExists;
}

function projectPlan(
  plan: StoredAclRulePlan,
  topologyWarnings: string[],
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        operation: plan.operation,
        target: normalizedAclRuleTarget(plan.target),
        before: normalizedAclRuleObservation(plan.before),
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
      kind: "configure_acl_rule",
      operation: plan.operation,
      target: normalizedAclRuleTarget(plan.target),
    },
    before: normalizedAclRuleObservation(plan.before),
    beforeSaved: normalizedAclRuleObservation(plan.beforeSaved),
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify Huawei S-series or AR/Router identity",
        "display current-configuration",
        "system-view",
        `acl number ${plan.target.aclNumber}`,
        plan.operation === "add"
          ? `rule ${plan.target.ruleId} ${plan.target.action} ...`
          : `undo rule ${plan.target.ruleId}`,
        "return",
        "display current-configuration",
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      kind: "configure_acl_rule",
      operation: plan.operation === "add" ? "remove" : "add",
      target: normalizedAclRuleTarget(plan.target),
      restoreRule: plan.before.rule,
      restoreAclExists: plan.before.aclExists,
    },
    preconditions: {
      targetDevice: "exact topology device id",
      topologyRevision: "must remain unchanged",
      deviceConsole: "port listening and model verified over CLI",
      targetAclRule: "sequence and exact rule content must remain unchanged",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "ACL rules are limited to structured IPv4 source/destination, optional ICMP type, and TCP/UDP destinationPort fields.",
      "The change is committed only after running and startup configuration verification.",
    ],
  };
}

function projectOutcome(
  plan: StoredAclRulePlan,
  outcome: TransactionRunResult<
    AclRuleApplyResult,
    AclRulePersistenceResult,
    AclRuleRollbackResult,
    AclRuleRecovery
  >,
  now: () => Date,
): Record<string, unknown> {
  const applied = outcome.applied;
  const common = {
    planId: plan.id,
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: "configure_acl_rule",
      operation: plan.operation,
      target: normalizedAclRuleTarget(plan.target),
    },
    before: applied
      ? normalizedAclRuleObservation(applied.before)
      : normalizedAclRuleObservation(plan.before),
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
        ? normalizedAclRuleObservation(applied.after)
        : null,
      verification: {
        result: "verified",
        exists: plan.operation === "add",
      },
      persistence: "startup_configuration",
      persisted: outcome.persistence?.after
        ? normalizedAclRuleObservation(outcome.persistence.after)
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
        ? normalizedAclRuleObservation(applied.after)
        : null,
      applyError: outcome.error,
      rollback: outcome.rollback,
      persistence: "startup_configuration_unchanged",
    };
  }
  const recovery = outcome.recovery;
  if (recovery === null) {
    throw new Error("Commit failure did not provide ACL recovery details.");
  }
  return {
    ...common,
    status: recovery.status,
    observedAt: now().toISOString(),
    after: applied?.after
      ? normalizedAclRuleObservation(applied.after)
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
