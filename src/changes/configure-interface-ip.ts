import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureInterfaceIpChangeRequest,
  StoredInterfaceIpPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import { deviceProjection } from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  IpInterfaceAddressObservation,
  VlanifIpApplyResult,
  VlanifIpObservation,
  VlanifIpPersistenceResult,
  VlanifIpRollbackResult,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import {
  ipv4Network,
  ipv4NetworksOverlap,
  subnetMaskFromPrefix,
  validateUnicastIpv4ForPrefix,
} from "../ipv4.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface InterfaceIpPrecheck {
  target: ExecutionTarget;
  current: VlanifIpObservation;
  currentSaved: VlanifIpObservation;
  currentIpInterfaces: IpInterfaceAddressObservation[];
}

interface InterfaceIpRecovery {
  status: TransactionStatus;
  rollback: VlanifIpRollbackResult;
  persistence: VlanifIpPersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureInterfaceIp(
  request: ConfigureInterfaceIpChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredInterfaceIpPlan; result: Record<string, unknown> }> {
  validateInput(request.change);
  const beforeInterface = await support.configurator.readInterfaceIp({
    port: target.consolePort,
    expectedModel: target.device.model,
    interfaceName: request.change.interfaceName,
  });
  const beforeSavedInterface = await support.configurator.readSavedInterfaceIp({
    port: target.consolePort,
    expectedModel: target.device.model,
    interfaceName: request.change.interfaceName,
  });
  assertAddressableBeforeState(
    request.change.interfaceName,
    request.change.ipAddress,
    request.change.prefixLength,
    beforeInterface,
    beforeSavedInterface,
  );
  const beforeIpInterfaces = await support.configurator.readIpInterfaces({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  assertNoIpv4Conflict(
    request.change.interfaceName,
    request.change.ipAddress,
    request.change.prefixLength,
    beforeIpInterfaces,
  );

  const createdAt = now();
  const plan: StoredInterfaceIpPlan = {
    id: randomUUID(),
    kind: "configure_interface_ip",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    interfaceName: request.change.interfaceName,
    ipAddress: request.change.ipAddress,
    prefixLength: request.change.prefixLength,
    subnetMask: subnetMaskFromPrefix(request.change.prefixLength),
    beforeInterface,
    beforeSavedInterface,
    beforeIpInterfaces,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return { plan, result: projectPlan(plan, target.topology.warnings) };
}

export async function applyConfigureInterfaceIp(
  plan: StoredInterfaceIpPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const rollback = async (
    context: InterfaceIpPrecheck,
  ): Promise<VlanifIpRollbackResult> => {
    try {
      return await configurator.rollbackInterfaceIp({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        restore: {
          exists: plan.beforeInterface.exists,
          ipAddress: plan.beforeInterface.ipAddress,
          prefixLength: plan.beforeInterface.prefixLength,
          subnetMask: plan.beforeInterface.subnetMask,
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

  const outcome = await runner.run<
    InterfaceIpPrecheck,
    VlanifIpApplyResult,
    VlanifIpPersistenceResult,
    VlanifIpRollbackResult,
    InterfaceIpRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: {
      kind: "configure_interface_ip",
      interfaceName: plan.interfaceName,
      ipAddress: plan.ipAddress,
      prefixLength: plan.prefixLength,
    },
    async precheck() {
      const executionTarget = await support.precheckPlan(plan);
      const current = await configurator.readInterfaceIp({
        port: executionTarget.consolePort,
        expectedModel: executionTarget.device.model,
        interfaceName: plan.interfaceName,
      });
      const currentSaved = await configurator.readSavedInterfaceIp({
        port: executionTarget.consolePort,
        expectedModel: executionTarget.device.model,
        interfaceName: plan.interfaceName,
      });
      assertObservationUnchanged(
        plan.beforeInterface,
        current,
        plan.id,
        "running",
      );
      assertObservationUnchanged(
        plan.beforeSavedInterface,
        currentSaved,
        plan.id,
        "saved",
      );
      assertAddressableBeforeState(
        plan.interfaceName,
        plan.ipAddress,
        plan.prefixLength,
        current,
        currentSaved,
      );
      const currentIpInterfaces = await configurator.readIpInterfaces({
        port: executionTarget.consolePort,
        expectedModel: executionTarget.device.model,
      });
      assertNoIpv4Conflict(
        plan.interfaceName,
        plan.ipAddress,
        plan.prefixLength,
        currentIpInterfaces,
      );
      return {
        context: {
          target: executionTarget,
          current,
          currentSaved,
          currentIpInterfaces,
        },
        details: {
          topologyRevision: executionTarget.topology.revision,
          deviceId: executionTarget.device.id,
          consolePort: executionTarget.consolePort,
          interface: projectObservation(current),
          savedInterface: projectObservation(currentSaved),
          assignedIpInterfaces: currentIpInterfaces.map(projectIpInterface),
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
      return configurator.applyInterfaceIp({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        ipAddress: plan.ipAddress,
        prefixLength: plan.prefixLength,
        subnetMask: plan.subnetMask,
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
        verified: observationMatchesRequest(applied.after, plan),
        details: {
          observed: applied.after ? projectObservation(applied.after) : null,
          expected: projectExpected(plan),
        },
      };
    },
    async save(context) {
      return configurator.persistInterfaceIp({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
        expectedExists: true,
        expectedIpAddress: plan.ipAddress,
        expectedPrefixLength: plan.prefixLength,
      });
    },
    saveSucceeded(saved) {
      return saved.status === "verified" && observationMatchesRequest(saved.after, plan);
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: saved.before ? projectObservation(saved.before) : null,
        savedAfter: saved.after ? projectObservation(saved.after) : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readInterfaceIp({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        interfaceName: plan.interfaceName,
      });
      return {
        verified:
          observationMatchesRequest(running, plan) &&
          observationMatchesRequest(saved.after, plan),
        details: {
          running: projectObservation(running),
          saved: saved.after ? projectObservation(saved.after) : null,
          expected: projectExpected(plan),
        },
      };
    },
    async rollback(context) {
      return rollback(context);
    },
    rollbackSucceeded(result) {
      return (
        result.status !== "failed" &&
        result.after !== null &&
        result.after.exists === plan.beforeInterface.exists &&
        result.after.ipAddress === plan.beforeInterface.ipAddress &&
        result.after.prefixLength === plan.beforeInterface.prefixLength
      );
    },
    async recover(context) {
      const rollbackResult = await rollback(context);
      if (rollbackResult.status === "failed") {
        return {
          status: "rollback_failed",
          rollback: rollbackResult,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistInterfaceIp({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          interfaceName: plan.interfaceName,
          expectedExists: plan.beforeSavedInterface.exists,
          expectedIpAddress: plan.beforeInterface.ipAddress,
          expectedPrefixLength: plan.beforeInterface.prefixLength,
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

function validateInput(
  change: ConfigureInterfaceIpChangeRequest["change"],
): void {
  const addressError = validateUnicastIpv4ForPrefix(
    change.ipAddress,
    change.prefixLength,
  );
  if (addressError) {
    throw new AppError("INVALID_ARGUMENT", addressError, {
      interfaceName: change.interfaceName,
      ipAddress: change.ipAddress,
      prefixLength: change.prefixLength,
    });
  }
}

function assertAddressableBeforeState(
  interfaceName: string,
  ipAddress: string,
  prefixLength: number,
  running: VlanifIpObservation,
  saved: VlanifIpObservation,
): void {
  if (!running.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `Interface ${interfaceName} does not exist.`,
      { interfaceName, observed: projectObservation(running) },
    );
  }
  const runningMatchesRequest =
    running.ipAddress === ipAddress &&
    running.prefixLength === prefixLength;
  if (runningMatchesRequest) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `Interface ${interfaceName} already has the requested IPv4 address.`,
      {
        interfaceName,
        running: projectObservation(running),
        saved: projectObservation(saved),
      },
    );
  }
  if (running.ipAddress !== null || saved.ipAddress !== null) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      `Interface ${interfaceName} already has an IPv4 address.`,
      {
        interfaceName,
        running: projectObservation(running),
        saved: projectObservation(saved),
      },
    );
  }
}

function assertObservationUnchanged(
  expected: VlanifIpObservation,
  observed: VlanifIpObservation,
  planId: string,
  state: "running" | "saved",
): void {
  if (
    expected.exists !== observed.exists ||
    expected.ipAddress !== observed.ipAddress ||
    expected.prefixLength !== observed.prefixLength
  ) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `The ${state} interface state changed after planning.`,
      {
        planId,
        expected: projectObservation(expected),
        observed: projectObservation(observed),
      },
    );
  }
}

function assertNoIpv4Conflict(
  interfaceName: string,
  ipAddress: string,
  prefixLength: number,
  existingInterfaces: IpInterfaceAddressObservation[],
): void {
  const requested = ipv4Network(ipAddress, prefixLength);
  const conflict = existingInterfaces.find((entry) => {
    if (
      entry.interfaceName.toLowerCase() === interfaceName.toLowerCase()
    ) {
      return false;
    }
    return ipv4NetworksOverlap(
      requested,
      ipv4Network(entry.ipAddress, entry.prefixLength),
    );
  });
  if (conflict) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `Requested address ${ipAddress}/${prefixLength} overlaps ${conflict.interfaceName} ${conflict.ipAddress}/${conflict.prefixLength}.`,
      {
        requested,
        existing: projectIpInterface(conflict),
      },
    );
  }
}

function observationMatchesRequest(
  observation: VlanifIpObservation | null,
  plan: StoredInterfaceIpPlan,
): boolean {
  return (
    observation !== null &&
    observation.exists &&
    observation.ipAddress === plan.ipAddress &&
    observation.prefixLength === plan.prefixLength
  );
}

function projectObservation(observation: VlanifIpObservation): Record<string, unknown> {
  return {
    interfaceName: observation.interfaceName,
    exists: observation.exists,
    ipAddress: observation.ipAddress,
    prefixLength: observation.prefixLength,
    subnetMask: observation.subnetMask,
  };
}

function projectIpInterface(entry: IpInterfaceAddressObservation): Record<string, unknown> {
  return {
    interfaceName: entry.interfaceName,
    ipAddress: entry.ipAddress,
    prefixLength: entry.prefixLength,
    subnetMask: entry.subnetMask,
  };
}

function projectExpected(plan: StoredInterfaceIpPlan): Record<string, unknown> {
  return {
    interfaceName: plan.interfaceName,
    ipAddress: plan.ipAddress,
    prefixLength: plan.prefixLength,
    subnetMask: plan.subnetMask,
  };
}

function projectPlan(
  plan: StoredInterfaceIpPlan,
  topologyWarnings: string[],
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: plan.kind,
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        interfaceName: plan.interfaceName,
        ipAddress: plan.ipAddress,
        prefixLength: plan.prefixLength,
        beforeInterface: projectObservation(plan.beforeInterface),
        beforeSavedInterface: projectObservation(plan.beforeSavedInterface),
        beforeIpInterfaces: plan.beforeIpInterfaces.map(projectIpInterface),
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
      interfaceName: plan.interfaceName,
      ipAddress: plan.ipAddress,
      prefixLength: plan.prefixLength,
    },
    before: {
      interface: projectObservation(plan.beforeInterface),
      savedInterface: projectObservation(plan.beforeSavedInterface),
      assignedIpInterfaces: plan.beforeIpInterfaces.map(projectIpInterface),
    },
    after: {
      interface: projectExpected(plan),
    },
    difference: [
      {
        path: `/interface/${plan.interfaceName}/ipAddress`,
        operation: "replace",
        before: null,
        after: plan.ipAddress,
      },
      {
        path: `/interface/${plan.interfaceName}/prefixLength`,
        operation: "replace",
        before: null,
        after: plan.prefixLength,
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify device model, interface, and unchanged addressless state",
        "system-view",
        `interface ${plan.interfaceName}`,
        `ip address ${plan.ipAddress} ${plan.subnetMask}`,
        "return",
        "display current-configuration",
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      sequence: [
        "system-view",
        `interface ${plan.interfaceName}`,
        "undo ip address",
        "return",
        "save",
      ],
      verification: "Original addressless interface state restored",
    },
    preconditions: {
      targetDevice: "Huawei AR-series router with verified identity",
      interface: "must exist in running and startup configuration",
      address: "must be an unused unicast IPv4 network",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "This fixed adapter never overwrites an existing physical-interface IPv4 address.",
    ],
  };
}

function projectOutcome(
  plan: StoredInterfaceIpPlan,
  outcome: TransactionRunResult<
    VlanifIpApplyResult,
    VlanifIpPersistenceResult,
    VlanifIpRollbackResult,
    InterfaceIpRecovery
  >,
  now: () => Date,
): Record<string, unknown> {
  const common = {
    planId: plan.id,
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: plan.kind,
      interfaceName: plan.interfaceName,
      ipAddress: plan.ipAddress,
      prefixLength: plan.prefixLength,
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
      before: outcome.applied
        ? projectObservation(outcome.applied.before)
        : null,
      after: outcome.applied?.after
        ? projectObservation(outcome.applied.after)
        : null,
      persisted: outcome.persistence?.after
        ? projectObservation(outcome.persistence.after)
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
      before: outcome.applied
        ? projectObservation(outcome.applied.before)
        : null,
      after: outcome.applied?.after
        ? projectObservation(outcome.applied.after)
        : null,
      applyError: outcome.applied?.error ?? outcome.error,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            after: outcome.rollback.after
              ? projectObservation(outcome.rollback.after)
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
    before: outcome.applied
      ? projectObservation(outcome.applied.before)
      : null,
    after: outcome.applied?.after
      ? projectObservation(outcome.applied.after)
      : null,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: outcome.recovery
      ? {
          status: outcome.recovery.status,
          rollback: {
            status: outcome.recovery.rollback.status,
            after: outcome.recovery.rollback.after
              ? projectObservation(outcome.recovery.rollback.after)
              : null,
            error: outcome.recovery.rollback.error ?? null,
          },
          save: outcome.recovery.persistence
            ? {
                status: outcome.recovery.persistence.status,
                after: outcome.recovery.persistence.after
                  ? projectObservation(outcome.recovery.persistence.after)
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
