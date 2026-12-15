import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureStaticRouteChangeRequest,
  StoredStaticRoutePlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedStaticRouteObservation,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  StaticRouteApplyResult,
  StaticRouteObservation,
  StaticRoutePersistenceResult,
  StaticRouteRollbackResult,
  StaticRouteTableObservation,
  StaticRouteTarget,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import {
  subnetMaskFromPrefix,
  validateIpv4NetworkAddress,
  validateUnicastIpv4Address,
} from "../ipv4.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface StaticRoutePrecheck {
  target: ExecutionTarget;
  currentRoute: StaticRouteObservation;
  conflictingRoutes: StaticRouteObservation[];
}

interface StaticRouteRecovery {
  status: TransactionStatus;
  rollback: StaticRouteRollbackResult;
  persistence: StaticRoutePersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureStaticRoute(
  request: ConfigureStaticRouteChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredStaticRoutePlan; result: Record<string, unknown> }> {
  const requested = staticRouteTarget(request.change);
  assertStaticRouteRequest(requested);
  const beforeTable = await support.configurator.readStaticRoutes({
    port: target.consolePort,
    expectedModel: target.device.model,
  });
  const matching = findMatchingRoutes(beforeTable, requested);
  const beforeRoute = matching[0] ?? absentRoute(beforeTable, requested);
  if (request.change.operation === "add" && matching.length > 0) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      matching[0]?.exists
        ? "The requested static route already exists."
        : "Another static route already uses the same destination and prefix.",
      {
        operation: request.change.operation,
        destination: requested.destination,
        prefixLength: requested.prefixLength,
        existingRoutes: matching.map(normalizedStaticRouteObservation),
      },
    );
  }
  if (request.change.operation === "remove" && !exactRoute(
    beforeTable.routes,
    requested,
  )) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The exact static route to remove does not exist.",
      {
        expected: projectStaticRoute(requested),
        observed: beforeTable.routes.map(normalizedStaticRouteObservation),
      },
    );
  }
  const exactBefore =
    exactRoute(beforeTable.routes, requested) ?? beforeRoute;
  const commandPreference =
    request.change.operation === "remove"
      ? exactBefore.preference
      : requested.preference;
  const commandTarget: StaticRouteTarget = {
    ...requested,
    preference: commandPreference,
  };

  const createdAt = now();
  const plan: StoredStaticRoutePlan = {
    id: randomUUID(),
    kind: "configure_static_route",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    operation: request.change.operation,
    ...commandTarget,
    subnetMask: subnetMaskFromPrefix(commandTarget.prefixLength),
    effectivePreference: commandTarget.preference ?? 60,
    beforeRoute: exactBefore,
    beforeConflictingRoutes: matching,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return {
    plan,
    result: projectPlan(plan, target.topology.warnings),
  };
}

export async function applyConfigureStaticRoute(
  plan: StoredStaticRoutePlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const target = planTarget(plan);
  const rollbackRoute = async (
    context: StaticRoutePrecheck,
  ): Promise<StaticRouteRollbackResult> => {
    try {
      return await configurator.rollbackStaticRoute({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        route: target,
        restoreExists: plan.beforeRoute.exists,
      });
    } catch (error) {
      const appError = asAppError(error);
      return {
        status: "failed",
        before: plan.beforeRoute,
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
    StaticRoutePrecheck,
    StaticRouteApplyResult,
    StaticRoutePersistenceResult,
    StaticRouteRollbackResult,
    StaticRouteRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: {
      kind: "configure_static_route",
      operation: plan.operation,
      destination: plan.destination,
      prefixLength: plan.prefixLength,
      subnetMask: plan.subnetMask,
      nextHop: plan.nextHop,
      preference: plan.preference,
    },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const table = await configurator.readStaticRoutes({
        port: target.consolePort,
        expectedModel: target.device.model,
      });
      const currentRoute =
        exactRoute(table.routes, planTarget(plan)) ??
        absentRoute(table, planTarget(plan));
      const conflictingRoutes = findMatchingRoutes(table, planTarget(plan));
      if (plan.operation === "add" && conflictingRoutes.length > 0) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "A static route using the planned destination and prefix appeared after planning.",
          {
            expected: projectStaticRoute(planTarget(plan)),
            observed: conflictingRoutes.map(normalizedStaticRouteObservation),
          },
        );
      }
      if (plan.operation === "remove" && !currentRoute.exists) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The planned static route no longer exists.",
          {
            expected: projectStaticRoute(planTarget(plan)),
            observed: table.routes.map(normalizedStaticRouteObservation),
          },
        );
      }
      return {
        context: { target, currentRoute, conflictingRoutes },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          currentRoute: normalizedStaticRouteObservation(currentRoute),
          conflictingRoutes: conflictingRoutes.map(
            normalizedStaticRouteObservation,
          ),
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
      return configurator.applyStaticRoute({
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
        verified: routeMatchesExpected(applied.after, plan.operation === "add"),
        details: {
          operation: plan.operation,
          observed: applied.after
            ? normalizedStaticRouteObservation(applied.after)
            : null,
          expected: projectStaticRoute(target),
        },
      };
    },
    async save(context) {
      return configurator.persistStaticRoute({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        expectedExists: plan.operation === "add",
        route: target,
      });
    },
    saveSucceeded(saved) {
      return (
        saved.status === "verified" &&
        routeMatchesExpected(saved.after, plan.operation === "add")
      );
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: saved.before
          ? normalizedStaticRouteObservation(saved.before)
          : null,
        savedAfter: saved.after
          ? normalizedStaticRouteObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const table = await configurator.readStaticRoutes({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
      });
      const running =
        exactRoute(table.routes, target) ?? absentRoute(table, target);
      return {
        verified:
          routeMatchesExpected(running, plan.operation === "add") &&
          routeMatchesExpected(saved.after, plan.operation === "add"),
        details: {
          running: normalizedStaticRouteObservation(running),
          saved: saved.after
            ? normalizedStaticRouteObservation(saved.after)
            : null,
          expected: projectStaticRoute(target),
        },
      };
    },
    async rollback(context) {
      return rollbackRoute(context);
    },
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        routeMatchesExpected(rollback.after, plan.beforeRoute.exists)
      );
    },
    async recover(context) {
      const rollback = await rollbackRoute(context);
      if (
        rollback.status === "failed" ||
        !routeMatchesExpected(rollback.after, plan.beforeRoute.exists)
      ) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistStaticRoute({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          expectedExists: plan.beforeRoute.exists,
          route: target,
        });
        return {
          status: routeMatchesExpected(
            persistence.after,
            plan.beforeRoute.exists,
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

function staticRouteTarget(
  change: ConfigureStaticRouteChangeRequest["change"],
): StaticRouteTarget {
  return {
    destination: change.destination,
    prefixLength: change.prefixLength,
    nextHop: change.nextHop,
    preference: change.preference ?? null,
  };
}

function assertStaticRouteRequest(target: StaticRouteTarget): void {
  const destinationError = validateIpv4NetworkAddress(
    target.destination,
    target.prefixLength,
  );
  const nextHopError = validateUnicastIpv4Address(target.nextHop);
  if (destinationError || nextHopError) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Static-route destination or next hop is invalid.",
      { ...projectStaticRoute(target), destinationError, nextHopError },
    );
  }
  if (
    target.preference !== null &&
    (!Number.isInteger(target.preference) ||
      target.preference < 1 ||
      target.preference > 255)
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Static-route preference must be an integer from 1 through 255.",
      { preference: target.preference },
    );
  }
}

function planTarget(plan: StoredStaticRoutePlan): StaticRouteTarget {
  return {
    destination: plan.destination,
    prefixLength: plan.prefixLength,
    nextHop: plan.nextHop,
    preference: plan.preference,
  };
}

function findMatchingRoutes(
  table: StaticRouteTableObservation,
  target: StaticRouteTarget,
): StaticRouteObservation[] {
  return table.routes.filter(
    (route) =>
      route.destination === target.destination &&
      route.prefixLength === target.prefixLength,
  );
}

function exactRoute(
  routes: StaticRouteObservation[],
  target: StaticRouteTarget,
): StaticRouteObservation | undefined {
  return routes.find(
    (route) =>
      route.destination === target.destination &&
      route.prefixLength === target.prefixLength &&
      route.nextHop === target.nextHop &&
      route.effectivePreference === (target.preference ?? 60),
  );
}

function absentRoute(
  table: StaticRouteTableObservation,
  target: StaticRouteTarget,
): StaticRouteObservation {
  return {
    ...target,
    exists: false,
    subnetMask: subnetMaskFromPrefix(target.prefixLength),
    effectivePreference: target.preference ?? 60,
    prompt: table.prompt,
    output: table.output,
  };
}

function routeMatchesExpected(
  observation: StaticRouteObservation | null,
  expectedExists: boolean,
): boolean {
  return observation !== null && observation.exists === expectedExists;
}

function projectStaticRoute(target: StaticRouteTarget) {
  return {
    destination: target.destination,
    prefixLength: target.prefixLength,
    subnetMask: subnetMaskFromPrefix(target.prefixLength),
    nextHop: target.nextHop,
    preference: target.preference,
    effectivePreference: target.preference ?? 60,
  };
}

function projectPlan(
  plan: StoredStaticRoutePlan,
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
        route: projectStaticRoute(target),
        beforeRoute: normalizedStaticRouteObservation(plan.beforeRoute),
        beforeConflictingRoutes: plan.beforeConflictingRoutes.map(
          normalizedStaticRouteObservation,
        ),
        identity: plan.identity,
      }),
    )
    .digest("hex");
  const inverseOperation = plan.operation === "add" ? "remove" : "add";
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
      kind: "configure_static_route",
      operation: plan.operation,
      ...projectStaticRoute(target),
    },
    before: {
      route: normalizedStaticRouteObservation(plan.beforeRoute),
      conflictingRoutes: plan.beforeConflictingRoutes.map(
        normalizedStaticRouteObservation,
      ),
    },
    after: {
      route: {
        ...projectStaticRoute(target),
        exists: plan.operation === "add",
      },
    },
    difference: [
      {
        path: "/staticRoute/exists",
        operation: "replace",
        before: plan.beforeRoute.exists,
        after: plan.operation === "add",
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence: [
        "verify device model and fingerprint",
        "display current-configuration | include ip route-static",
        "system-view",
        staticRouteCommand(plan.operation, target),
        "return",
        "display current-configuration | include ip route-static",
        "save",
        "display saved-configuration",
      ],
      persistence: "startup_configuration",
    },
    inverse: {
      operation: inverseOperation,
      sequence: [
        "system-view",
        staticRouteCommand(inverseOperation, target),
        "return",
        "save",
        "display saved-configuration",
      ],
      verification:
        "Original static-route existence and exact fields restored in running and startup configuration",
    },
    preconditions: {
      targetDevice:
        "exact topology device id and available fingerprint evidence",
      topologyRevision: "must remain unchanged",
      route:
        plan.operation === "add"
          ? "destination and prefix must be unused; the exact route must not already exist"
          : "the exact destination, prefix, next hop, and effective preference must already exist",
      defaults: "0.0.0.0/0 default-route changes are not supported",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "Static-route changes never create ECMP and reject any existing route for the same destination and prefix.",
    ],
  };
}

function projectOutcome(
  plan: StoredStaticRoutePlan,
  outcome: TransactionRunResult<
    StaticRouteApplyResult,
    StaticRoutePersistenceResult,
    StaticRouteRollbackResult,
    StaticRouteRecovery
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
        kind: "configure_static_route",
        operation: plan.operation,
        ...projectStaticRoute(target),
      },
      before: normalizedStaticRouteObservation(applied.before),
      after: applied.after
        ? normalizedStaticRouteObservation(applied.after)
        : null,
      verification: {
        exists: applied.after?.exists ?? null,
        nextHop: applied.after?.nextHop ?? null,
        effectivePreference: applied.after?.effectivePreference ?? null,
        result: "verified",
      },
      persistence: "startup_configuration",
      snapshot: outcome.snapshot,
      persisted: outcome.persistence?.after
        ? normalizedStaticRouteObservation(outcome.persistence.after)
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
        kind: "configure_static_route",
        operation: plan.operation,
        ...projectStaticRoute(target),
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
        kind: "configure_static_route",
        operation: plan.operation,
        ...projectStaticRoute(target),
      },
      before: normalizedStaticRouteObservation(applied.before),
      after: applied.after
        ? normalizedStaticRouteObservation(applied.after)
        : null,
      appliedItems: applied.mutationAttempted
        ? [staticRouteCommand(plan.operation, target)]
        : [],
      applyError: applied.error ?? null,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            before: normalizedStaticRouteObservation(outcome.rollback.before),
            after: outcome.rollback.after
              ? normalizedStaticRouteObservation(outcome.rollback.after)
              : null,
            error: outcome.rollback.error ?? null,
            verifiedRestored: routeMatchesExpected(
              outcome.rollback.after,
              plan.beforeRoute.exists,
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
    throw new Error("Commit failure did not provide static-route recovery details.");
  }
  return {
    planId: plan.id,
    status: recovery.status,
    observedAt: now().toISOString(),
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: {
      kind: "configure_static_route",
      operation: plan.operation,
      ...projectStaticRoute(target),
    },
    before: normalizedStaticRouteObservation(applied.before),
    after: applied.after
      ? normalizedStaticRouteObservation(applied.after)
      : null,
    snapshot: outcome.snapshot,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: {
      status: recovery.status,
      rollback: {
        status: recovery.rollback.status,
        after: recovery.rollback.after
          ? normalizedStaticRouteObservation(recovery.rollback.after)
          : null,
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            after: recovery.persistence.after
              ? normalizedStaticRouteObservation(recovery.persistence.after)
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

function staticRouteCommand(
  operation: "add" | "remove",
  target: StaticRouteTarget,
): string {
  const prefix = operation === "remove" ? "undo " : "";
  const preference =
    target.preference === null ? "" : ` preference ${target.preference}`;
  return `${prefix}ip route-static ${target.destination} ${subnetMaskFromPrefix(target.prefixLength)} ${target.nextHop}${preference}`;
}

function requireApplied<TApplied, TSaved, TRollback, TRecovery>(
  outcome: TransactionRunResult<TApplied, TSaved, TRollback, TRecovery>,
): TApplied {
  if (outcome.applied === null) {
    throw new Error("Transaction outcome did not include an apply result.");
  }
  return outcome.applied;
}
