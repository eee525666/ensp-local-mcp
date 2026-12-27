import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureNatStaticChangeRequest,
  StoredNatStaticPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import { deviceProjection } from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  NatStaticApplyResult,
  NatStaticEntry,
  NatStaticObservation,
  NatStaticPersistenceResult,
  NatStaticRollbackResult,
  NatTableObservation,
} from "../console.js";
import { parseNatConfiguration } from "../console.js";
import { AppError, asAppError } from "../errors.js";
import {
  ipv4Network,
  ipv4NetworksOverlap,
  ipv4PrefixFromMask,
  validateUnicastIpv4Address,
} from "../ipv4.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";
import {
  configurationDeclaresInterface,
  hasAssignedIpv4Interface,
} from "./support.js";

interface NatStaticTarget {
  interfaceName: string;
  globalIp: string;
  insideIp: string;
  netmask: string;
}

interface NatStaticPrecheck {
  target: ExecutionTarget;
  current: NatStaticObservation;
  table: NatTableObservation;
}

interface NatStaticRecovery {
  status: TransactionStatus;
  rollback: NatStaticRollbackResult;
  persistence: NatStaticPersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureNatStatic(
  request: ConfigureNatStaticChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredNatStaticPlan; result: Record<string, unknown> }> {
  const requested = natStaticTarget(request.change);
  assertNatStaticRequest(requested);
  const interfaces = await support.configurator.readIpInterfaces({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  const snapshot = await support.configurator.readRunningConfiguration({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  if (
    !hasAssignedIpv4Interface(interfaces, requested.interfaceName) &&
    !configurationDeclaresInterface(snapshot.output, requested.interfaceName)
  ) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The requested static NAT interface does not exist.",
      { interfaceName: requested.interfaceName },
    );
  }
  const table = parseNatConfiguration(snapshot.output, snapshot.prompt);
  const before =
    findStatic(table, requested) ??
    absentStatic(requested, table.prompt, table.output);
  if (request.change.operation === "add") {
    if (before.exists) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The same static NAT mapping already exists.",
        { expected: requested },
      );
    }
    const conflict = findStaticConflict(table, requested);
    if (conflict !== null) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The requested static NAT mapping conflicts with an existing mapping on the interface.",
        { expected: requested, conflict },
      );
    }
  } else if (!before.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The exact static NAT mapping to remove does not exist.",
      { expected: requested },
    );
  }
  const beforeSaved = await support.configurator.readSavedNatStatic({
    port: target.consolePort,
    expectedModel: target.device.model,
    ...requested,
  });
  const createdAt = now();
  const plan: StoredNatStaticPlan = {
    id: randomUUID(),
    kind: "configure_nat_static",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    operation: request.change.operation,
    ...requested,
    before,
    beforeSaved,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return { plan, result: projectPlan(plan, target.topology.warnings) };
}

export async function applyConfigureNatStatic(
  plan: StoredNatStaticPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const target = planTarget(plan);
  const rollback = async (
    context: NatStaticPrecheck,
  ): Promise<NatStaticRollbackResult> => {
    try {
      return await configurator.rollbackNatStatic({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        ...target,
        restoreExists: plan.before.exists,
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

  const outcome = await runner.run<
    NatStaticPrecheck,
    NatStaticApplyResult,
    NatStaticPersistenceResult,
    NatStaticRollbackResult,
    NatStaticRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: {
      kind: "configure_nat_static",
      operation: plan.operation,
      ...projectTarget(target),
    },
    async precheck() {
      const executionTarget = await support.precheckPlan(plan);
      const interfaces = await configurator.readIpInterfaces({
        port: executionTarget.consolePort,
        expectedModel: executionTarget.device.model,
      });
      const snapshot = await configurator.readRunningConfiguration({
        port: executionTarget.consolePort,
        expectedModel: executionTarget.device.model,
      });
      if (
        !hasAssignedIpv4Interface(interfaces, plan.interfaceName) &&
        !configurationDeclaresInterface(snapshot.output, plan.interfaceName)
      ) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The planned static NAT interface no longer exists.",
          { interfaceName: plan.interfaceName },
        );
      }
      const table = parseNatConfiguration(snapshot.output, snapshot.prompt);
      const current =
        findStatic(table, target) ??
        absentStatic(target, table.prompt, table.output);
      if (plan.operation === "add") {
        if (current.exists) {
          throw new AppError(
            "CHANGE_PRECONDITION_FAILED",
            "The static NAT mapping appeared after planning.",
            { observed: projectStatic(current) },
          );
        }
        const conflict = findStaticConflict(table, target);
        if (conflict !== null) {
          throw new AppError(
            "CHANGE_PRECONDITION_FAILED",
            "The static NAT mapping now conflicts with another mapping.",
            { expected: projectTarget(target), conflict },
          );
        }
      } else if (!current.exists) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The planned static NAT mapping disappeared after planning.",
          { expected: projectTarget(target) },
        );
      }
      return {
        context: { target: executionTarget, current, table },
        details: {
          topologyRevision: executionTarget.topology.revision,
          deviceId: executionTarget.device.id,
          consolePort: executionTarget.consolePort,
          current: projectStatic(current),
          deviceIdentity: executionTarget.identity,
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
      return configurator.applyNatStatic({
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
        verified: staticMatchesExpected(
          applied.after,
          plan.operation === "add",
        ),
        details: {
          operation: plan.operation,
          observed: applied.after ? projectStatic(applied.after) : null,
          expected: projectTarget(target),
        },
      };
    },
    async save(context) {
      return configurator.persistNatStatic({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        expectedExists: plan.operation === "add",
        ...target,
      });
    },
    saveSucceeded(saved) {
      return (
        saved.status === "verified" &&
        staticMatchesExpected(saved.after, plan.operation === "add")
      );
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: saved.before ? projectStatic(saved.before) : null,
        savedAfter: saved.after ? projectStatic(saved.after) : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const snapshot = await configurator.readRunningConfiguration({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
      });
      const table = parseNatConfiguration(snapshot.output, snapshot.prompt);
      const running =
        findStatic(table, target) ??
        absentStatic(target, table.prompt, table.output);
      return {
        verified:
          staticMatchesExpected(running, plan.operation === "add") &&
          staticMatchesExpected(saved.after, plan.operation === "add"),
        details: {
          running: projectStatic(running),
          saved: saved.after ? projectStatic(saved.after) : null,
          expected: projectTarget(target),
        },
      };
    },
    async rollback(context) {
      return rollback(context);
    },
    rollbackSucceeded(rollbackResult) {
      return (
        rollbackResult.status !== "failed" &&
        staticMatchesExpected(rollbackResult.after, plan.before.exists)
      );
    },
    async recover(context) {
      const rollbackResult = await rollback(context);
      if (
        rollbackResult.status === "failed" ||
        !staticMatchesExpected(rollbackResult.after, plan.before.exists)
      ) {
        return {
          status: "rollback_failed",
          rollback: rollbackResult,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistNatStatic({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          expectedExists: plan.before.exists,
          ...planTarget({
            ...plan,
            ...(plan.before.exists
              ? {
                  interfaceName: plan.before.interfaceName,
                  globalIp: plan.before.globalIp,
                  insideIp: plan.before.insideIp,
                  netmask: plan.before.netmask,
                }
              : {}),
          }),
        });
        return {
          status:
            persistence.status === "verified"
              ? "rolled_back"
              : "saved_not_rolled_back",
          rollback: rollbackResult,
          persistence,
          persistenceError: null,
        };
      } catch (error) {
        return {
          status: "saved_not_rolled_back",
          rollback: rollbackResult,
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

function natStaticTarget(
  change: ConfigureNatStaticChangeRequest["change"],
): NatStaticTarget {
  return {
    interfaceName: change.interfaceName,
    globalIp: change.globalIp,
    insideIp: change.insideIp,
    netmask: change.netmask ?? "255.255.255.255",
  };
}

function planTarget(plan: StoredNatStaticPlan): NatStaticTarget {
  return {
    interfaceName: plan.interfaceName,
    globalIp: plan.globalIp,
    insideIp: plan.insideIp,
    netmask: plan.netmask,
  };
}

function assertNatStaticRequest(target: NatStaticTarget): void {
  if (
    !/^(?:GigabitEthernet|XGigabitEthernet|Ethernet)\d+(?:\/\d+){1,3}(?:\.\d+)?$/i.test(
      target.interfaceName,
    )
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Static NAT requires a full Huawei AR physical or subinterface name.",
    );
  }
  for (const [name, address] of [
    ["globalIp", target.globalIp],
    ["insideIp", target.insideIp],
  ] as const) {
    const error = validateUnicastIpv4Address(address);
    if (error) {
      throw new AppError("INVALID_ARGUMENT", `Static NAT ${name} is invalid.`, {
        [name]: address,
        error,
      });
    }
  }
  if (ipv4PrefixFromMask(target.netmask) === null) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Static NAT netmask must be a contiguous IPv4 subnet mask from /1 through /32.",
      { netmask: target.netmask },
    );
  }
}

function findStatic(
  table: NatTableObservation,
  target: NatStaticTarget,
): NatStaticObservation | undefined {
  const entry = table.staticEntries.find((candidate) =>
    sameStatic(candidate, target),
  );
  return entry
    ? {
        ...entry,
        exists: true,
        prompt: table.prompt,
        output: table.output,
      }
    : undefined;
}

function findStaticConflict(
  table: NatTableObservation,
  target: NatStaticTarget,
): NatStaticEntry | null {
  const prefix = ipv4PrefixFromMask(target.netmask);
  if (prefix === null) {
    return null;
  }
  const targetGlobal = ipv4Network(target.globalIp, prefix);
  const targetInside = ipv4Network(target.insideIp, prefix);
  for (const existing of table.staticEntries) {
    if (
      existing.interfaceName.toLowerCase() !==
      target.interfaceName.toLowerCase()
    ) {
      continue;
    }
    const existingPrefix = ipv4PrefixFromMask(existing.netmask);
    if (existingPrefix === null) {
      continue;
    }
    const existingGlobal = ipv4Network(existing.globalIp, existingPrefix);
    const existingInside = ipv4Network(existing.insideIp, existingPrefix);
    if (
      ipv4NetworksOverlap(targetGlobal, existingGlobal) ||
      ipv4NetworksOverlap(targetGlobal, existingInside) ||
      ipv4NetworksOverlap(targetInside, existingGlobal) ||
      ipv4NetworksOverlap(targetInside, existingInside)
    ) {
      return existing;
    }
  }
  return null;
}

function absentStatic(
  target: NatStaticTarget,
  prompt: string,
  output: string,
): NatStaticObservation {
  return { ...target, exists: false, prompt, output };
}

function sameStatic(
  left: NatStaticTarget,
  right: NatStaticTarget,
): boolean {
  return (
    left.interfaceName.toLowerCase() === right.interfaceName.toLowerCase() &&
    left.globalIp === right.globalIp &&
    left.insideIp === right.insideIp &&
    left.netmask === right.netmask
  );
}

function staticMatchesExpected(
  observation: NatStaticObservation | null,
  expectedExists: boolean,
): boolean {
  return observation !== null && observation.exists === expectedExists;
}

function projectTarget(target: NatStaticTarget): Record<string, unknown> {
  return {
    interfaceName: target.interfaceName,
    globalIp: target.globalIp,
    insideIp: target.insideIp,
    netmask: target.netmask,
  };
}

function projectStatic(
  observation: NatStaticObservation,
): Record<string, unknown> {
  return {
    ...projectTarget(observation),
    exists: observation.exists,
  };
}

function projectPlan(
  plan: StoredNatStaticPlan,
  topologyWarnings: string[],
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
        before: projectStatic(plan.before),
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
      kind: plan.kind,
      operation: plan.operation,
      ...projectTarget(target),
    },
    before: {
      staticNat: projectStatic(plan.before),
      savedStaticNat: projectStatic(plan.beforeSaved),
    },
    after: {
      staticNat: {
        ...projectTarget(target),
        exists: plan.operation === "add",
      },
    },
    difference: [
      {
        path: "/nat/static/exists",
        operation: "replace",
        before: plan.before.exists,
        after: plan.operation === "add",
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "system-view",
        `interface ${plan.interfaceName}`,
        natStaticCommand(plan.operation, target),
        "return",
        "display current-configuration",
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      operation: plan.operation === "add" ? "remove" : "add",
      sequence: [
        "system-view",
        `interface ${plan.interfaceName}`,
        natStaticCommand(plan.operation === "add" ? "remove" : "add", target),
        "return",
        "save",
        "display saved-configuration",
      ],
      verification:
        "Exact static NAT mapping restored in running and startup state",
    },
    preconditions: {
      targetDevice: "Huawei AR/router with fingerprint/model evidence",
      interface: "must already exist",
      exactMapping:
        "must not duplicate or overlap an existing mapping on the interface",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "Static NAT changes use an exact forward/undo command and never remove unrelated mappings.",
    ],
  };
}

function natStaticCommand(
  operation: "add" | "remove",
  target: NatStaticTarget,
): string {
  const prefix = operation === "remove" ? "undo " : "";
  const netmask =
    target.netmask === "255.255.255.255"
      ? ""
      : ` netmask ${target.netmask}`;
  return `${prefix}nat static global ${target.globalIp} inside ${target.insideIp}${netmask}`;
}

function projectOutcome(
  plan: StoredNatStaticPlan,
  outcome: TransactionRunResult<
    NatStaticApplyResult,
    NatStaticPersistenceResult,
    NatStaticRollbackResult,
    NatStaticRecovery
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
      kind: plan.kind,
      operation: plan.operation,
      ...projectTarget(planTarget(plan)),
    },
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
      before: applied?.before ? projectStatic(applied.before) : null,
      after: applied?.after ? projectStatic(applied.after) : null,
      persisted: outcome.persistence?.after
        ? projectStatic(outcome.persistence.after)
        : null,
      persistence: "startup_configuration",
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
      before: applied?.before ? projectStatic(applied.before) : null,
      after: applied?.after ? projectStatic(applied.after) : null,
      applyError: applied?.error ?? null,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            after: outcome.rollback.after
              ? projectStatic(outcome.rollback.after)
              : null,
            error: outcome.rollback.error ?? null,
          }
        : null,
      persistence: "startup_configuration_unchanged",
    };
  }
  return {
    ...common,
    status: outcome.status,
    observedAt: now().toISOString(),
    before: applied?.before ? projectStatic(applied.before) : null,
    after: applied?.after ? projectStatic(applied.after) : null,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: outcome.recovery
      ? {
          status: outcome.recovery.status,
          rollback: {
            status: outcome.recovery.rollback.status,
            after: outcome.recovery.rollback.after
              ? projectStatic(outcome.recovery.rollback.after)
              : null,
            error: outcome.recovery.rollback.error ?? null,
          },
          save: outcome.recovery.persistence
            ? {
                status: outcome.recovery.persistence.status,
                after: outcome.recovery.persistence.after
                  ? projectStatic(outcome.recovery.persistence.after)
                  : null,
                error: outcome.recovery.persistence.error ?? null,
              }
            : {
                status: "failed",
                after: null,
                error:
                  outcome.recovery.persistenceError === null
                    ? null
                    : asAppError(outcome.recovery.persistenceError),
              },
        }
      : null,
  };
}
