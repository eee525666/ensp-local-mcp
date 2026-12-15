import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureNatServerChangeRequest,
  StoredNatServerPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import { deviceProjection } from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  NatServerApplyResult,
  NatServerObservation,
  NatServerPersistenceResult,
  NatServerRollbackResult,
  NatTableObservation,
} from "../console.js";
import { parseNatConfiguration } from "../console.js";
import { AppError, asAppError } from "../errors.js";
import { validateUnicastIpv4Address } from "../ipv4.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";
import {
  configurationDeclaresInterface,
  hasAssignedIpv4Interface,
} from "./support.js";

interface NatServerTarget {
  interfaceName: string;
  protocol: "tcp" | "udp";
  globalAddress: string;
  globalPort: number;
  insideIp: string;
  insidePort: number;
}

interface NatServerPrecheck {
  target: ExecutionTarget;
  current: NatServerObservation;
  table: NatTableObservation;
}

interface NatServerRecovery {
  status: TransactionStatus;
  rollback: NatServerRollbackResult;
  persistence: NatServerPersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureNatServer(
  request: ConfigureNatServerChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredNatServerPlan; result: Record<string, unknown> }> {
  const requested = natServerTarget(request.change);
  assertNatServerRequest(requested);
  const interfaces = await support.configurator.readIpInterfaces({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  const snapshot = await support.configurator.readRunningConfiguration({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  const interfaceHasAddress = hasAssignedIpv4Interface(
    interfaces,
    requested.interfaceName,
  );
  if (
    !interfaceHasAddress &&
    !configurationDeclaresInterface(snapshot.output, requested.interfaceName)
  ) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The requested NAT server interface does not exist.",
      { interfaceName: requested.interfaceName },
    );
  }
  if (requested.globalAddress === "current-interface" && !interfaceHasAddress) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "A NAT server current-interface global address requires an interface IPv4 address.",
      { interfaceName: requested.interfaceName },
    );
  }
  const table = parseNatConfiguration(snapshot.output, snapshot.prompt);
  const before =
    findServer(table, requested) ??
    absentServer(requested, table.prompt, table.output);
  if (request.change.operation === "add" && before.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The same NAT server entry already exists.",
      { expected: requested },
    );
  }
  if (request.change.operation === "remove" && !before.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The exact NAT server entry to remove does not exist.",
      { expected: requested },
    );
  }
  const beforeSaved = await support.configurator.readSavedNatServer({
    port: target.consolePort,
    expectedModel: target.device.model,
    ...requested,
  });
  const createdAt = now();
  const plan: StoredNatServerPlan = {
    id: randomUUID(),
    kind: "configure_nat_server",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    operation: request.change.operation,
    interfaceName: requested.interfaceName,
    protocol: requested.protocol,
    globalIp: requested.globalAddress,
    globalPort: requested.globalPort,
    insideIp: requested.insideIp,
    insidePort: requested.insidePort,
    before,
    beforeSaved,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return { plan, result: projectPlan(plan, target.topology.warnings) };
}

export async function applyConfigureNatServer(
  plan: StoredNatServerPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const target = planTarget(plan);
  const rollback = async (
    context: NatServerPrecheck,
  ): Promise<NatServerRollbackResult> => {
    try {
      return await configurator.rollbackNatServer({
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
    NatServerPrecheck,
    NatServerApplyResult,
    NatServerPersistenceResult,
    NatServerRollbackResult,
    NatServerRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: {
      kind: "configure_nat_server",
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
      const interfaceHasAddress = hasAssignedIpv4Interface(
        interfaces,
        plan.interfaceName,
      );
      if (
        !interfaceHasAddress &&
        !configurationDeclaresInterface(snapshot.output, plan.interfaceName)
      ) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The planned NAT server interface no longer exists.",
          { interfaceName: plan.interfaceName },
        );
      }
      if (target.globalAddress === "current-interface" && !interfaceHasAddress) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The planned NAT server current-interface no longer has an IPv4 address.",
          { interfaceName: plan.interfaceName },
        );
      }
      const table = parseNatConfiguration(snapshot.output, snapshot.prompt);
      const current =
        findServer(table, target) ??
        absentServer(target, table.prompt, table.output);
      if (plan.operation === "add" && current.exists) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The NAT server entry appeared after planning.",
          { observed: projectServer(current) },
        );
      }
      if (plan.operation === "remove" && !current.exists) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The planned NAT server entry disappeared after planning.",
          { expected: projectTarget(target) },
        );
      }
      return {
        context: { target: executionTarget, current, table },
        details: {
          topologyRevision: executionTarget.topology.revision,
          deviceId: executionTarget.device.id,
          consolePort: executionTarget.consolePort,
          current: projectServer(current),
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
      return configurator.applyNatServer({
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
        verified: serverMatchesExpected(applied.after, plan.operation === "add"),
        details: {
          operation: plan.operation,
          observed: applied.after ? projectServer(applied.after) : null,
          expected: projectTarget(target),
        },
      };
    },
    async save(context) {
      return configurator.persistNatServer({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        expectedExists: plan.operation === "add",
        ...target,
      });
    },
    saveSucceeded(saved) {
      return (
        saved.status === "verified" &&
        serverMatchesExpected(saved.after, plan.operation === "add")
      );
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: saved.before ? projectServer(saved.before) : null,
        savedAfter: saved.after ? projectServer(saved.after) : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const snapshot = await configurator.readRunningConfiguration({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
      });
      const table = parseNatConfiguration(snapshot.output, snapshot.prompt);
      const running =
        findServer(table, target) ??
        absentServer(target, table.prompt, table.output);
      return {
        verified:
          serverMatchesExpected(running, plan.operation === "add") &&
          serverMatchesExpected(saved.after, plan.operation === "add"),
        details: {
          running: projectServer(running),
          saved: saved.after ? projectServer(saved.after) : null,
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
        serverMatchesExpected(rollbackResult.after, plan.before.exists)
      );
    },
    async recover(context) {
      const rollbackResult = await rollback(context);
      if (
        rollbackResult.status === "failed" ||
        !serverMatchesExpected(rollbackResult.after, plan.before.exists)
      ) {
        return {
          status: "rollback_failed",
          rollback: rollbackResult,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistNatServer({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          expectedExists: plan.before.exists,
          ...planTarget({
            ...plan,
            ...(plan.before.exists
              ? {
                  interfaceName: plan.before.interfaceName,
                  protocol: plan.before.protocol,
                  globalIp: plan.before.globalAddress,
                  globalPort: plan.before.globalPort,
                  insideIp: plan.before.insideIp,
                  insidePort: plan.before.insidePort,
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

function natServerTarget(
  change: ConfigureNatServerChangeRequest["change"],
): NatServerTarget {
  return {
    interfaceName: change.interfaceName,
    protocol: change.protocol,
    globalAddress: change.globalIp,
    globalPort: change.globalPort,
    insideIp: change.insideIp,
    insidePort: change.insidePort,
  };
}

function planTarget(plan: StoredNatServerPlan): NatServerTarget {
  return {
    interfaceName: plan.interfaceName,
    protocol: plan.protocol,
    globalAddress: plan.globalIp,
    globalPort: plan.globalPort,
    insideIp: plan.insideIp,
    insidePort: plan.insidePort,
  };
}

function assertNatServerRequest(target: NatServerTarget): void {
  if (
    target.globalAddress !== "current-interface" &&
    validateUnicastIpv4Address(target.globalAddress) !== null
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "NAT server global address must be current-interface or a valid unicast IPv4 address.",
    );
  }
  const insideError = validateUnicastIpv4Address(target.insideIp);
  if (insideError) {
    throw new AppError("INVALID_ARGUMENT", "NAT server inside IPv4 is invalid.", {
      insideError,
    });
  }
  for (const [name, port] of [
    ["globalPort", target.globalPort],
    ["insidePort", target.insidePort],
  ] as const) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new AppError(
        "INVALID_ARGUMENT",
        `NAT server ${name} must be an integer from 1 through 65535.`,
      );
    }
  }
}

function findServer(
  table: NatTableObservation,
  target: NatServerTarget,
): NatServerObservation | undefined {
  const entry = table.serverEntries.find((candidate) =>
    sameServer(candidate, target),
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

function absentServer(
  target: NatServerTarget,
  prompt: string,
  output: string,
): NatServerObservation {
  return { ...target, exists: false, prompt, output };
}

function sameServer(
  left: NatServerTarget,
  right: NatServerTarget,
): boolean {
  return (
    left.interfaceName === right.interfaceName &&
    left.protocol === right.protocol &&
    left.globalAddress === right.globalAddress &&
    left.globalPort === right.globalPort &&
    left.insideIp === right.insideIp &&
    left.insidePort === right.insidePort
  );
}

function serverMatchesExpected(
  observation: NatServerObservation | null,
  expectedExists: boolean,
): boolean {
  return observation !== null && observation.exists === expectedExists;
}

function projectTarget(target: NatServerTarget): Record<string, unknown> {
  return {
    interfaceName: target.interfaceName,
    protocol: target.protocol,
    globalIp: target.globalAddress,
    globalPort: target.globalPort,
    insideIp: target.insideIp,
    insidePort: target.insidePort,
  };
}

function projectServer(observation: NatServerObservation): Record<string, unknown> {
  return {
    ...projectTarget(observation),
    exists: observation.exists,
  };
}

function projectPlan(
  plan: StoredNatServerPlan,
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
        before: projectServer(plan.before),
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
      server: projectServer(plan.before),
      savedServer: projectServer(plan.beforeSaved),
    },
    after: {
      server: {
        ...projectTarget(target),
        exists: plan.operation === "add",
      },
    },
    difference: [
      {
        path: "/nat/server/exists",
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
        natServerCommand(plan.operation, target),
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
        natServerCommand(plan.operation === "add" ? "remove" : "add", target),
        "return",
        "save",
        "display saved-configuration",
      ],
      verification: "Exact NAT server entry restored in running and startup state",
    },
    preconditions: {
      targetDevice: "Huawei AR-series router with fingerprint/model evidence",
      interface:
        "must already exist; current-interface requires an assigned IPv4 address",
      exactEntry: "must not duplicate an existing NAT server translation",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "NAT server changes use an exact forward/undo command and never scan or overwrite unrelated entries.",
    ],
  };
}

function natServerCommand(
  operation: "add" | "remove",
  target: NatServerTarget,
): string {
  const prefix = operation === "remove" ? "undo " : "";
  return `${prefix}nat server protocol ${target.protocol} global ${target.globalAddress} ${target.globalPort} inside ${target.insideIp} ${target.insidePort}`;
}

function projectOutcome(
  plan: StoredNatServerPlan,
  outcome: TransactionRunResult<
    NatServerApplyResult,
    NatServerPersistenceResult,
    NatServerRollbackResult,
    NatServerRecovery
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
      before: applied?.before ? projectServer(applied.before) : null,
      after: applied?.after ? projectServer(applied.after) : null,
      persisted: outcome.persistence?.after
        ? projectServer(outcome.persistence.after)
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
      before: applied?.before ? projectServer(applied.before) : null,
      after: applied?.after ? projectServer(applied.after) : null,
      applyError: applied?.error ?? null,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            after: outcome.rollback.after
              ? projectServer(outcome.rollback.after)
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
    before: applied?.before ? projectServer(applied.before) : null,
    after: applied?.after ? projectServer(applied.after) : null,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: outcome.recovery
      ? {
          status: outcome.recovery.status,
          rollback: {
            status: outcome.recovery.rollback.status,
            after: outcome.recovery.rollback.after
              ? projectServer(outcome.recovery.rollback.after)
              : null,
            error: outcome.recovery.rollback.error ?? null,
          },
          save: outcome.recovery.persistence
            ? {
                status: outcome.recovery.persistence.status,
                after: outcome.recovery.persistence.after
                  ? projectServer(outcome.recovery.persistence.after)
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
