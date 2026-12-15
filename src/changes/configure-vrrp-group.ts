import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureVrrpGroupChangeRequest,
  StoredVrrpGroupPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedObservation,
  normalizedVlanifObservation,
  normalizedVrrpGroupObservation,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  VlanifIpObservation,
  VlanObservation,
  VrrpGroupApplyResult,
  VrrpGroupObservation,
  VrrpGroupPersistenceResult,
  VrrpGroupRollbackResult,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import {
  ipv4Network,
  validateUnicastIpv4Address,
  validateUnicastIpv4ForPrefix,
} from "../ipv4.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface VrrpPrecheck {
  target: ExecutionTarget;
  currentVlan: VlanObservation;
  currentVlanif: VlanifIpObservation;
  currentGroup: VrrpGroupObservation;
}

interface VrrpRecovery {
  status: TransactionStatus;
  rollback: VrrpGroupRollbackResult;
  persistence: VrrpGroupPersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureVrrpGroup(
  request: ConfigureVrrpGroupChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredVrrpGroupPlan; result: Record<string, unknown> }> {
  validateVrrpGroupInput(request.change);
  const beforeVlan = await support.configurator.readVlan({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
  });
  if (!beforeVlan.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `VLAN ${request.change.vlanId} must exist before configuring a VRRP group.`,
      { vlan: normalizedObservation(beforeVlan) },
    );
  }
  const beforeVlanif = await support.configurator.readVlanifIp({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
  });
  if (!beforeVlanif.exists || beforeVlanif.ipAddress === null || beforeVlanif.prefixLength === null) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      `Vlanif${request.change.vlanId} must exist and have an IPv4 address.`,
      { interface: normalizedVlanifObservation(beforeVlanif) },
    );
  }
  const beforeSavedVlanif = await support.configurator.readSavedVlanifIp({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
  });
  assertRunningAndSavedVlanifAgree(beforeVlanif, beforeSavedVlanif);
  if (request.change.operation === "create") {
    assertVirtualIpInsideVlanif(
      request.change.virtualIp,
      beforeVlanif.ipAddress,
      beforeVlanif.prefixLength,
    );
  }
  const beforeGroup = await support.configurator.readVrrpGroup({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
    vrid: request.change.vrid,
  });
  support.assertVrrpGroupCanChange(beforeGroup, request.change.operation);
  const beforeSavedGroup = await support.configurator.readSavedVrrpGroup({
    port: target.consolePort,
    expectedModel: target.device.model,
    vlanId: request.change.vlanId,
    vrid: request.change.vrid,
  });
  support.assertVrrpGroupCanChange(beforeSavedGroup, request.change.operation);
  assertRunningAndSavedGroupAgree(beforeGroup, beforeSavedGroup);

  const createdAt = now();
  const plan: StoredVrrpGroupPlan = {
    id: randomUUID(),
    kind: "configure_vrrp_group",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    operation: request.change.operation,
    vlanId: request.change.vlanId,
    vrid: request.change.vrid,
    virtualIp:
      request.change.operation === "create" ? request.change.virtualIp : null,
    priority:
      request.change.operation === "create"
        ? request.change.priority ?? 100
        : beforeGroup.priority,
    explicitPriority:
      request.change.operation === "create"
        ? request.change.priority !== undefined
        : beforeGroup.explicitPriority,
    beforeVlan,
    beforeVlanif,
    beforeSavedVlanif,
    beforeGroup,
    beforeSavedGroup,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return {
    plan,
    result: projectPlan(plan, target.topology.warnings),
  };
}

export async function applyConfigureVrrpGroup(
  plan: StoredVrrpGroupPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const rollbackVrrp = async (
    context: VrrpPrecheck,
  ): Promise<VrrpGroupRollbackResult> => {
    try {
      return await configurator.rollbackVrrpGroup({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        vlanId: plan.vlanId,
        vrid: plan.vrid,
        restore: {
          exists: plan.beforeGroup.exists,
          virtualIp: plan.beforeGroup.virtualIp,
          priority: plan.beforeGroup.priority,
          explicitPriority: plan.beforeGroup.explicitPriority,
        },
      });
    } catch (error) {
      const appError = asAppError(error);
      return {
        status: "failed",
        before: plan.beforeGroup,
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
    VrrpPrecheck,
    VrrpGroupApplyResult,
    VrrpGroupPersistenceResult,
    VrrpGroupRollbackResult,
    VrrpRecovery
  >({
    plan,
    snapshotVlanId: plan.vlanId,
    change: {
      kind: "configure_vrrp_group",
      operation: plan.operation,
      vlanId: plan.vlanId,
      vrid: plan.vrid,
      ...(plan.operation === "create"
        ? {
            virtualIp: plan.virtualIp,
            priority: plan.priority,
            explicitPriority: plan.explicitPriority,
          }
        : {}),
    },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const currentVlan = await configurator.readVlan({
        port: target.consolePort,
        expectedModel: target.device.model,
        vlanId: plan.vlanId,
      });
      support.assertObservationUnchanged(plan.beforeVlan, currentVlan, plan.id);
      const currentVlanif = await configurator.readVlanifIp({
        port: target.consolePort,
        expectedModel: target.device.model,
        vlanId: plan.vlanId,
      });
      support.assertVlanifObservationUnchanged(
        plan.beforeVlanif,
        currentVlanif,
        plan.id,
      );
      const currentSavedVlanif = await configurator.readSavedVlanifIp({
        port: target.consolePort,
        expectedModel: target.device.model,
        vlanId: plan.vlanId,
      });
      support.assertVlanifObservationUnchanged(
        plan.beforeSavedVlanif,
        currentSavedVlanif,
        plan.id,
      );
      assertRunningAndSavedVlanifAgree(currentVlanif, currentSavedVlanif);
      if (plan.operation === "create") {
        assertVirtualIpInsideVlanif(
          plan.virtualIp as string,
          currentVlanif.ipAddress as string,
          currentVlanif.prefixLength as number,
        );
      }
      const currentGroup = await configurator.readVrrpGroup({
        port: target.consolePort,
        expectedModel: target.device.model,
        vlanId: plan.vlanId,
        vrid: plan.vrid,
      });
      support.assertVrrpGroupObservationUnchanged(
        plan.beforeGroup,
        currentGroup,
        plan.id,
      );
      support.assertVrrpGroupCanChange(currentGroup, plan.operation);
      const currentSavedGroup = await configurator.readSavedVrrpGroup({
        port: target.consolePort,
        expectedModel: target.device.model,
        vlanId: plan.vlanId,
        vrid: plan.vrid,
      });
      support.assertVrrpGroupObservationUnchanged(
        plan.beforeSavedGroup,
        currentSavedGroup,
        plan.id,
      );
      support.assertVrrpGroupCanChange(currentSavedGroup, plan.operation);
      assertRunningAndSavedGroupAgree(currentGroup, currentSavedGroup);
      return {
        context: {
          target,
          currentVlan,
          currentVlanif,
          currentGroup,
        },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          vlan: normalizedObservation(currentVlan),
          vlanif: normalizedVlanifObservation(currentVlanif),
          group: normalizedVrrpGroupObservation(currentGroup),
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
      return configurator.applyVrrpGroup(
        plan.operation === "create"
          ? {
              port: context.target.consolePort,
              expectedModel: context.target.device.model,
              operation: "create",
              vlanId: plan.vlanId,
              vrid: plan.vrid,
              virtualIp: plan.virtualIp as string,
              priority: plan.explicitPriority ? plan.priority : null,
            }
          : {
              port: context.target.consolePort,
              expectedModel: context.target.device.model,
              operation: "remove",
              vlanId: plan.vlanId,
              vrid: plan.vrid,
            },
      );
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
        verified: vrrpMatchesRequest(applied.after, plan),
        details: {
          observed: normalizedVrrpGroupObservation(applied.after),
          expected: expectedVrrpState(plan),
          brief: applied.after?.brief ?? null,
        },
      };
    },
    async save(context) {
      return configurator.persistVrrpGroup({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        vlanId: plan.vlanId,
        vrid: plan.vrid,
        expectedExists: plan.operation === "create",
        expectedVirtualIp:
          plan.operation === "create" ? plan.virtualIp : null,
        expectedPriority: plan.priority,
        expectedExplicitPriority: plan.explicitPriority,
      });
    },
    saveSucceeded(saved) {
      return (
        saved.status === "verified" &&
        vrrpMatchesRequest(saved.after, plan)
      );
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: normalizedVrrpGroupObservation(saved.before),
        savedAfter: normalizedVrrpGroupObservation(saved.after),
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readVrrpGroup({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        vlanId: plan.vlanId,
        vrid: plan.vrid,
      });
      return {
        verified:
          vrrpMatchesRequest(running, plan) &&
          vrrpMatchesRequest(saved.after, plan),
        details: {
          running: normalizedVrrpGroupObservation(running),
          saved: normalizedVrrpGroupObservation(saved.after),
          expected: expectedVrrpState(plan),
          brief: running.brief,
        },
      };
    },
    async rollback(context) {
      return rollbackVrrp(context);
    },
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        vrrpMatchesRestore(rollback.after, plan.beforeGroup)
      );
    },
    async recover(context) {
      const rollback = await rollbackVrrp(context);
      if (
        rollback.status === "failed" ||
        !vrrpMatchesRestore(rollback.after, plan.beforeGroup)
      ) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistVrrpGroup({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          vlanId: plan.vlanId,
          vrid: plan.vrid,
          expectedExists: plan.beforeSavedGroup.exists,
          expectedVirtualIp: plan.beforeSavedGroup.virtualIp,
          expectedPriority: plan.beforeSavedGroup.priority,
          expectedExplicitPriority:
            plan.beforeSavedGroup.explicitPriority,
        });
        return {
          status: vrrpMatchesRestore(persistence.after, plan.beforeSavedGroup)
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

function validateVrrpGroupInput(
  change: ConfigureVrrpGroupChangeRequest["change"],
): void {
  if (
    !Number.isInteger(change.vlanId) ||
    change.vlanId < 2 ||
    change.vlanId > 4094
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "VRRP VLAN ID must be an integer from 2 through 4094.",
    );
  }
  if (
    !Number.isInteger(change.vrid) ||
    change.vrid < 1 ||
    change.vrid > 255
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "VRRP group ID must be an integer from 1 through 255.",
    );
  }
  if (change.operation === "create") {
    const addressError = validateUnicastIpv4Address(change.virtualIp);
    if (addressError) {
      throw new AppError("INVALID_ARGUMENT", addressError, {
        virtualIp: change.virtualIp,
      });
    }
    if (
      change.priority !== undefined &&
      (!Number.isInteger(change.priority) ||
        change.priority < 1 ||
        change.priority > 254)
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "VRRP priority must be an integer from 1 through 254.",
      );
    }
  }
}

function assertVirtualIpInsideVlanif(
  virtualIp: string,
  vlanifIp: string,
  prefixLength: number,
): void {
  const hostError = validateUnicastIpv4ForPrefix(virtualIp, prefixLength);
  if (hostError) {
    throw new AppError("INVALID_ARGUMENT", hostError, {
      virtualIp,
      prefixLength,
    });
  }
  if (
    ipv4Network(virtualIp, prefixLength).network !==
    ipv4Network(vlanifIp, prefixLength).network
  ) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "VRRP virtual IP must be inside the target Vlanif subnet.",
      { virtualIp, vlanifIp, prefixLength },
    );
  }
}

function assertRunningAndSavedVlanifAgree(
  running: VlanifIpObservation,
  saved: VlanifIpObservation,
): void {
  if (
    running.exists !== saved.exists ||
    running.ipAddress !== saved.ipAddress ||
    running.prefixLength !== saved.prefixLength
  ) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "Running and startup Vlanif configurations disagree.",
      {
        running: normalizedVlanifObservation(running),
        saved: normalizedVlanifObservation(saved),
      },
    );
  }
}

function assertRunningAndSavedGroupAgree(
  running: VrrpGroupObservation,
  saved: VrrpGroupObservation,
): void {
  if (!vrrpStateEquals(running, saved)) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "Running and startup VRRP group configurations disagree.",
      {
        running: normalizedVrrpGroupObservation(running),
        saved: normalizedVrrpGroupObservation(saved),
      },
    );
  }
}

function vrrpStateEquals(
  left: VrrpGroupObservation,
  right: VrrpGroupObservation,
): boolean {
  return (
    left.exists === right.exists &&
    (!left.exists ||
      (left.virtualIp === right.virtualIp &&
        left.priority === right.priority &&
        left.explicitPriority === right.explicitPriority))
  );
}

function expectedVrrpState(plan: StoredVrrpGroupPlan) {
  return {
    exists: plan.operation === "create",
    vlanId: plan.vlanId,
    vrid: plan.vrid,
    virtualIp: plan.operation === "create" ? plan.virtualIp : null,
    priority: plan.priority,
    explicitPriority: plan.explicitPriority,
  };
}

function vrrpMatchesRequest(
  observation: VrrpGroupObservation | null,
  plan: StoredVrrpGroupPlan,
): boolean {
  return (
    observation !== null &&
    (plan.operation === "remove"
      ? !observation.exists
      : observation.exists &&
        observation.virtualIp === plan.virtualIp &&
        observation.priority === plan.priority &&
        observation.explicitPriority === plan.explicitPriority)
  );
}

function vrrpMatchesRestore(
  observation: VrrpGroupObservation | null,
  restore: VrrpGroupObservation,
): boolean {
  return (
    observation !== null &&
    observation.exists === restore.exists &&
    (!restore.exists ||
      (observation.virtualIp === restore.virtualIp &&
        observation.priority === restore.priority &&
        observation.explicitPriority === restore.explicitPriority))
  );
}

function projectPlan(
  plan: StoredVrrpGroupPlan,
  topologyWarnings: string[],
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: plan.kind,
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        operation: plan.operation,
        vlanId: plan.vlanId,
        vrid: plan.vrid,
        virtualIp: plan.virtualIp,
        priority: plan.priority,
        explicitPriority: plan.explicitPriority,
        beforeGroup: normalizedVrrpGroupObservation(plan.beforeGroup),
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
      kind: "configure_vrrp_group",
      operation: plan.operation,
      vlanId: plan.vlanId,
      vrid: plan.vrid,
      ...(plan.operation === "create"
        ? {
            virtualIp: plan.virtualIp,
            priority: plan.priority,
            explicitPriority: plan.explicitPriority,
          }
        : {}),
    },
    before: {
      vlanif: normalizedVlanifObservation(plan.beforeVlanif),
      savedVlanif: normalizedVlanifObservation(plan.beforeSavedVlanif),
      group: normalizedVrrpGroupObservation(plan.beforeGroup),
      savedGroup: normalizedVrrpGroupObservation(plan.beforeSavedGroup),
    },
    after:
      plan.operation === "create"
        ? {
            interfaceName: `Vlanif${plan.vlanId}`,
            vrid: plan.vrid,
            exists: true,
            virtualIp: plan.virtualIp,
            priority: plan.priority,
            explicitPriority: plan.explicitPriority,
          }
        : {
            interfaceName: `Vlanif${plan.vlanId}`,
            vrid: plan.vrid,
            exists: false,
          },
    difference: [
      {
        path: `/interface/Vlanif${plan.vlanId}/vrrp/${plan.vrid}`,
        operation: plan.operation === "create" ? "add" : "remove",
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify device model and fingerprint",
        `display vlan ${plan.vlanId}`,
        `display current-configuration interface Vlanif${plan.vlanId}`,
        "system-view",
        `interface Vlanif${plan.vlanId}`,
        ...(plan.operation === "create"
          ? [
              `vrrp vrid ${plan.vrid} virtual-ip ${plan.virtualIp}`,
              ...(plan.explicitPriority
                ? [`vrrp vrid ${plan.vrid} priority ${plan.priority}`]
                : []),
            ]
          : [`undo vrrp vrid ${plan.vrid}`]),
        "return",
        `display vrrp brief`,
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      kind: plan.beforeGroup.exists
        ? "restore_vrrp_group"
        : "remove_vrrp_group",
      sequence: [
        "system-view",
        `interface Vlanif${plan.vlanId}`,
        `undo vrrp vrid ${plan.vrid}`,
        ...(plan.beforeGroup.exists
          ? [
              `vrrp vrid ${plan.vrid} virtual-ip ${plan.beforeGroup.virtualIp}`,
              ...(plan.beforeGroup.explicitPriority
                ? [
                    `vrrp vrid ${plan.vrid} priority ${plan.beforeGroup.priority}`,
                  ]
                : []),
            ]
          : []),
        "return",
        "save",
      ],
      verification:
        "Original VRRP group existence, virtual IP, and priority restored.",
    },
    preconditions: {
      targetDevice:
        "exact topology device id and available fingerprint evidence",
      targetVlan: "must exist and remain unchanged",
      targetVlanif:
        "must exist with an IPv4 address in running and startup configuration",
      targetGroup:
        plan.operation === "create"
          ? "must not already exist"
          : "must already exist",
      virtualIp:
        "must be a unicast IPv4 host inside the target Vlanif subnet",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "Vlanif1 is excluded; only VLAN IDs 2 through 4094 are supported.",
      "The fixed adapter never changes existing VRRP groups implicitly.",
    ],
  };
}

function projectOutcome(
  plan: StoredVrrpGroupPlan,
  outcome: TransactionRunResult<
    VrrpGroupApplyResult,
    VrrpGroupPersistenceResult,
    VrrpGroupRollbackResult,
    VrrpRecovery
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
        kind: "configure_vrrp_group",
        operation: plan.operation,
        vlanId: plan.vlanId,
        vrid: plan.vrid,
      },
      before: normalizedVrrpGroupObservation(applied.before),
      after: normalizedVrrpGroupObservation(applied.after),
      verification: {
        exists: applied.after?.exists ?? null,
        virtualIp: applied.after?.virtualIp ?? null,
        priority: applied.after?.priority ?? null,
        explicitPriority: applied.after?.explicitPriority ?? null,
        brief: applied.after?.brief ?? null,
        result: "verified",
      },
      persistence: "startup_configuration",
      snapshot: outcome.snapshot,
      persisted: normalizedVrrpGroupObservation(outcome.persistence?.after ?? null),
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
        kind: "configure_vrrp_group",
        operation: plan.operation,
        vlanId: plan.vlanId,
        vrid: plan.vrid,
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
        kind: "configure_vrrp_group",
        operation: plan.operation,
        vlanId: plan.vlanId,
        vrid: plan.vrid,
      },
      before: normalizedVrrpGroupObservation(applied.before),
      after: normalizedVrrpGroupObservation(applied.after),
      appliedItems: applied.mutationAttempted
        ? [`${plan.operation} VRRP ${plan.vrid} on Vlanif${plan.vlanId}`]
        : [],
      applyError: applied.error ?? null,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            before: normalizedVrrpGroupObservation(outcome.rollback.before),
            after: normalizedVrrpGroupObservation(outcome.rollback.after),
            error: outcome.rollback.error ?? null,
            verifiedRestored: vrrpMatchesRestore(
              outcome.rollback.after,
              plan.beforeGroup,
            ),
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
    throw new Error("Commit failure did not provide VRRP recovery details.");
  }
  return {
    planId: plan.id,
    status: recovery.status,
    observedAt: now().toISOString(),
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: "configure_vrrp_group",
      operation: plan.operation,
      vlanId: plan.vlanId,
      vrid: plan.vrid,
    },
    before: normalizedVrrpGroupObservation(applied.before),
    after: normalizedVrrpGroupObservation(applied.after),
    snapshot: outcome.snapshot,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: {
      status: recovery.status,
      rollback: {
        status: recovery.rollback.status,
        after: normalizedVrrpGroupObservation(recovery.rollback.after),
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            after: normalizedVrrpGroupObservation(
              recovery.persistence.after,
            ),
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
