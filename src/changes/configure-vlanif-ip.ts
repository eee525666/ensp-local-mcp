import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureVlanifIpChangeRequest,
  StoredVlanifIpPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedObservation,
  normalizedVlanifObservation,
} from "../configuration-contract.js";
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
  VlanObservation,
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

interface VlanifIpPrecheck {
  target: ExecutionTarget;
  currentVlan: VlanObservation;
  currentInterface: VlanifIpObservation;
  currentIpInterfaces: IpInterfaceAddressObservation[];
}

interface VlanifIpRecovery {
  status: TransactionStatus;
  rollback: VlanifIpRollbackResult;
  persistence: VlanifIpPersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureVlanifIp(
  request: ConfigureVlanifIpChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredVlanifIpPlan; result: Record<string, unknown> }> {
  validateVlanifIpInput(request.change);
  const beforeVlan = await support.configurator.readVlan({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
  });
  if (!beforeVlan.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `VLAN ${request.change.vlanId} must exist before configuring its Vlanif interface.`,
      { vlan: normalizedObservation(beforeVlan) },
    );
  }
  const beforeInterface = await support.configurator.readVlanifIp({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
  });
  support.assertVlanifCanConfigure(beforeInterface, request.change.vlanId);
  const beforeSavedInterface = await support.configurator.readSavedVlanifIp({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
  });
  support.assertVlanifCanConfigure(
    beforeSavedInterface,
    request.change.vlanId,
  );
  assertRunningAndSavedVlanifAgree(beforeInterface, beforeSavedInterface);
  const beforeIpInterfaces = await support.configurator.readIpInterfaces({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  assertNoIpv4Conflict(
    request.change.ipAddress,
    request.change.prefixLength,
    beforeIpInterfaces,
  );

  const createdAt = now();
  const plan: StoredVlanifIpPlan = {
    id: randomUUID(),
    kind: "configure_vlanif_ip",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    vlanId: request.change.vlanId,
    ipAddress: request.change.ipAddress,
    prefixLength: request.change.prefixLength,
    subnetMask: subnetMaskFromPrefix(request.change.prefixLength),
    beforeVlan,
    beforeInterface,
    beforeSavedInterface,
    beforeIpInterfaces,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return {
    plan,
    result: projectPlan(plan, target.topology.warnings),
  };
}

export async function applyConfigureVlanifIp(
  plan: StoredVlanifIpPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const rollbackVlanif = async (
    context: VlanifIpPrecheck,
  ): Promise<VlanifIpRollbackResult> => {
    try {
      return await configurator.rollbackVlanifIp({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        vlanId: plan.vlanId,
        restore: { exists: plan.beforeInterface.exists },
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
    VlanifIpPrecheck,
    VlanifIpApplyResult,
    VlanifIpPersistenceResult,
    VlanifIpRollbackResult,
    VlanifIpRecovery
  >({
    plan,
    snapshotVlanId: plan.vlanId,
    change: {
      kind: "configure_vlanif_ip",
      vlanId: plan.vlanId,
      ipAddress: plan.ipAddress,
      prefixLength: plan.prefixLength,
    },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const currentVlan = await configurator.readVlan({
        port: target.consolePort,
        expectedModel: target.device.model,
        vlanId: plan.vlanId,
      });
      support.assertObservationUnchanged(plan.beforeVlan, currentVlan, plan.id);
      const currentInterface = await configurator.readVlanifIp({
        port: target.consolePort,
        expectedModel: target.device.model,
        vlanId: plan.vlanId,
      });
      support.assertVlanifObservationUnchanged(
        plan.beforeInterface,
        currentInterface,
        plan.id,
      );
      support.assertVlanifCanConfigure(currentInterface, plan.vlanId);
      const currentSavedInterface =
        await configurator.readSavedVlanifIp({
          port: target.consolePort,
          expectedModel: target.device.model,
          vlanId: plan.vlanId,
        });
      support.assertVlanifObservationUnchanged(
        plan.beforeSavedInterface,
        currentSavedInterface,
        plan.id,
      );
      support.assertVlanifCanConfigure(currentSavedInterface, plan.vlanId);
      assertRunningAndSavedVlanifAgree(
        currentInterface,
        currentSavedInterface,
      );
      const currentIpInterfaces = await configurator.readIpInterfaces({
        port: target.consolePort,
        expectedModel: target.device.model,
      });
      assertNoIpv4Conflict(
        plan.ipAddress,
        plan.prefixLength,
        currentIpInterfaces,
      );
      return {
        context: {
          target,
          currentVlan,
          currentInterface,
          currentIpInterfaces,
        },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          vlan: normalizedObservation(currentVlan),
          interface: normalizedVlanifObservation(currentInterface),
          savedInterface: normalizedVlanifObservation(currentSavedInterface),
          assignedIpInterfaces: currentIpInterfaces.map(projectIpInterface),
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
      return configurator.applyVlanifIp({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        vlanId: plan.vlanId,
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
        verified: vlanifMatchesRequest(applied.after, plan),
        details: {
          observed: applied.after
            ? normalizedVlanifObservation(applied.after)
            : null,
          expected: {
            ipAddress: plan.ipAddress,
            prefixLength: plan.prefixLength,
            subnetMask: plan.subnetMask,
          },
        },
      };
    },
    async save(context) {
      return configurator.persistVlanifIp({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        vlanId: plan.vlanId,
        expectedExists: true,
        expectedIpAddress: plan.ipAddress,
        expectedPrefixLength: plan.prefixLength,
      });
    },
    saveSucceeded(saved) {
      return (
        saved.status === "verified" &&
        vlanifMatchesRequest(saved.after, plan)
      );
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: saved.before
          ? normalizedVlanifObservation(saved.before)
          : null,
        savedAfter: saved.after
          ? normalizedVlanifObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readVlanifIp({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        vlanId: plan.vlanId,
      });
      return {
        verified:
          vlanifMatchesRequest(running, plan) &&
          vlanifMatchesRequest(saved.after, plan),
        details: {
          running: normalizedVlanifObservation(running),
          saved: saved.after
            ? normalizedVlanifObservation(saved.after)
            : null,
          expected: {
            ipAddress: plan.ipAddress,
            prefixLength: plan.prefixLength,
            subnetMask: plan.subnetMask,
          },
        },
      };
    },
    async rollback(context) {
      return rollbackVlanif(context);
    },
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        vlanifMatchesRestore(rollback.after, plan.beforeInterface.exists)
      );
    },
    async recover(context) {
      const rollback = await rollbackVlanif(context);
      if (
        rollback.status === "failed" ||
        !vlanifMatchesRestore(rollback.after, plan.beforeInterface.exists)
      ) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistVlanifIp({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          vlanId: plan.vlanId,
          expectedExists: plan.beforeSavedInterface.exists,
          expectedIpAddress: null,
          expectedPrefixLength: null,
        });
        return {
          status: vlanifMatchesRestore(
            persistence.after,
            plan.beforeInterface.exists,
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

function validateVlanifIpInput(
  change: ConfigureVlanifIpChangeRequest["change"],
): void {
  if (
    !Number.isInteger(change.vlanId) ||
    change.vlanId < 2 ||
    change.vlanId > 4094
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Vlanif VLAN ID must be an integer from 2 through 4094.",
    );
  }
  const addressError = validateUnicastIpv4ForPrefix(
    change.ipAddress,
    change.prefixLength,
  );
  if (addressError) {
    throw new AppError("INVALID_ARGUMENT", addressError, {
      ipAddress: change.ipAddress,
      prefixLength: change.prefixLength,
    });
  }
}

function assertNoIpv4Conflict(
  ipAddress: string,
  prefixLength: number,
  existingInterfaces: IpInterfaceAddressObservation[],
): void {
  const requested = ipv4Network(ipAddress, prefixLength);
  const conflict = existingInterfaces.find((entry) => {
    const existing = ipv4Network(entry.ipAddress, entry.prefixLength);
    return ipv4NetworksOverlap(requested, existing);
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

function assertRunningAndSavedVlanifAgree(
  running: VlanifIpObservation,
  saved: VlanifIpObservation,
): void {
  if (running.exists !== saved.exists) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "Running and startup configuration disagree about whether the target Vlanif exists.",
      {
        running: normalizedVlanifObservation(running),
        saved: normalizedVlanifObservation(saved),
      },
    );
  }
}

function projectIpInterface(entry: IpInterfaceAddressObservation) {
  return {
    interfaceName: entry.interfaceName,
    ipAddress: entry.ipAddress,
    prefixLength: entry.prefixLength,
    subnetMask: entry.subnetMask,
  };
}

function vlanifMatchesRequest(
  observation: VlanifIpObservation | null,
  plan: StoredVlanifIpPlan,
): boolean {
  return (
    observation !== null &&
    observation.exists &&
    observation.ipAddress === plan.ipAddress &&
    observation.prefixLength === plan.prefixLength
  );
}

function vlanifMatchesRestore(
  observation: VlanifIpObservation | null,
  expectedExists: boolean,
): boolean {
  return (
    observation !== null &&
    observation.ipAddress === null &&
    observation.exists === expectedExists
  );
}

function projectPlan(
  plan: StoredVlanifIpPlan,
  topologyWarnings: string[],
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: plan.kind,
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        vlanId: plan.vlanId,
        ipAddress: plan.ipAddress,
        prefixLength: plan.prefixLength,
        beforeVlan: normalizedObservation(plan.beforeVlan),
        beforeInterface: normalizedVlanifObservation(plan.beforeInterface),
        beforeSavedInterface: normalizedVlanifObservation(
          plan.beforeSavedInterface,
        ),
        beforeIpInterfaces: plan.beforeIpInterfaces.map(projectIpInterface),
        identity: plan.identity,
      }),
    )
    .digest("hex");
  const inverseCommands = plan.beforeInterface.exists
    ? [
        "system-view",
        `interface Vlanif${plan.vlanId}`,
        "undo ip address",
        "return",
      ]
    : [
        "system-view",
        `undo interface Vlanif${plan.vlanId}`,
        "return",
      ];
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
      kind: "configure_vlanif_ip",
      vlanId: plan.vlanId,
      ipAddress: plan.ipAddress,
      prefixLength: plan.prefixLength,
    },
    before: {
      vlan: normalizedObservation(plan.beforeVlan),
      interface: normalizedVlanifObservation(plan.beforeInterface),
      savedInterface: normalizedVlanifObservation(plan.beforeSavedInterface),
      assignedIpInterfaces: plan.beforeIpInterfaces.map(projectIpInterface),
    },
    after: {
      interface: {
        interfaceName: `Vlanif${plan.vlanId}`,
        exists: true,
        ipAddress: plan.ipAddress,
        prefixLength: plan.prefixLength,
        subnetMask: plan.subnetMask,
      },
    },
    difference: [
      {
        path: `/interface/Vlanif${plan.vlanId}/ipAddress`,
        operation: "replace",
        before: plan.beforeInterface.ipAddress,
        after: plan.ipAddress,
      },
      {
        path: `/interface/Vlanif${plan.vlanId}/prefixLength`,
        operation: "replace",
        before: plan.beforeInterface.prefixLength,
        after: plan.prefixLength,
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify device model and fingerprint",
        `display vlan ${plan.vlanId}`,
        `display current-configuration interface Vlanif${plan.vlanId}`,
        "display ip interface brief",
        "system-view",
        `interface Vlanif${plan.vlanId}`,
        `ip address ${plan.ipAddress} ${plan.subnetMask}`,
        "return",
        `display current-configuration interface Vlanif${plan.vlanId}`,
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      kind: plan.beforeInterface.exists
        ? "remove_vlanif_ip"
        : "remove_vlanif_interface",
      vlanId: plan.vlanId,
      sequence: [...inverseCommands, "save", "display saved-configuration"],
      verification:
        "Original Vlanif existence and addressless state restored in running and startup configuration",
    },
    preconditions: {
      targetDevice:
        "exact topology device id and available fingerprint evidence",
      topologyRevision: "must remain unchanged",
      targetVlan: "must exist and remain unchanged",
      targetVlanif:
        "must have no IPv4 address; existing addresses are never overwritten",
      address:
        "must be an unused unicast IPv4 subnet that does not overlap any assigned interface",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "Vlanif1 is excluded; only VLAN IDs 2 through 4094 are supported.",
      "The fixed adapter never changes an existing IPv4 address or removes secondary addresses implicitly.",
    ],
  };
}

function projectOutcome(
  plan: StoredVlanifIpPlan,
  outcome: TransactionRunResult<
    VlanifIpApplyResult,
    VlanifIpPersistenceResult,
    VlanifIpRollbackResult,
    VlanifIpRecovery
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
        kind: "configure_vlanif_ip",
        vlanId: plan.vlanId,
        ipAddress: plan.ipAddress,
        prefixLength: plan.prefixLength,
      },
      before: {
        vlan: normalizedObservation(plan.beforeVlan),
        interface: normalizedVlanifObservation(applied.before),
      },
      after: applied.after
        ? normalizedVlanifObservation(applied.after)
        : null,
      verification: {
        ipAddress: applied.after?.ipAddress ?? null,
        prefixLength: applied.after?.prefixLength ?? null,
        result: "verified",
      },
      persistence: "startup_configuration",
      snapshot: outcome.snapshot,
      persisted: outcome.persistence?.after
        ? normalizedVlanifObservation(outcome.persistence.after)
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
        kind: "configure_vlanif_ip",
        vlanId: plan.vlanId,
        ipAddress: plan.ipAddress,
        prefixLength: plan.prefixLength,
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
        kind: "configure_vlanif_ip",
        vlanId: plan.vlanId,
        ipAddress: plan.ipAddress,
        prefixLength: plan.prefixLength,
      },
      before: normalizedVlanifObservation(applied.before),
      after: applied.after
        ? normalizedVlanifObservation(applied.after)
        : null,
      appliedItems: applied.mutationAttempted
        ? [`ip address ${plan.ipAddress} ${plan.subnetMask}`]
        : [],
      applyError: applied.error ?? null,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            before: normalizedVlanifObservation(outcome.rollback.before),
            after: outcome.rollback.after
              ? normalizedVlanifObservation(outcome.rollback.after)
              : null,
            error: outcome.rollback.error ?? null,
            verifiedRestored: vlanifMatchesRestore(
              outcome.rollback.after,
              plan.beforeInterface.exists,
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
    throw new Error("Commit failure did not provide Vlanif recovery details.");
  }
  return {
    planId: plan.id,
    status: recovery.status,
    observedAt: now().toISOString(),
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: "configure_vlanif_ip",
      vlanId: plan.vlanId,
      ipAddress: plan.ipAddress,
      prefixLength: plan.prefixLength,
    },
    before: normalizedVlanifObservation(applied.before),
    after: applied.after
      ? normalizedVlanifObservation(applied.after)
      : null,
    snapshot: outcome.snapshot,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: {
      status: recovery.status,
      rollback: {
        status: recovery.rollback.status,
        after: recovery.rollback.after
          ? normalizedVlanifObservation(recovery.rollback.after)
          : null,
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            after: recovery.persistence.after
              ? normalizedVlanifObservation(recovery.persistence.after)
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
