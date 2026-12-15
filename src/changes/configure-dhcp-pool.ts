import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureDhcpPoolChangeRequest,
  StoredDhcpPoolPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import {
  deviceProjection,
  normalizedDhcpPoolObservation,
} from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  DhcpPoolApplyResult,
  DhcpPoolDefinition,
  DhcpPoolObservation,
  DhcpPoolPersistenceResult,
  DhcpPoolRollbackResult,
  DhcpPoolUsageObservation,
} from "../console.js";
import { AppError, asAppError } from "../errors.js";
import {
  ipv4Network,
  ipv4NetworksOverlap,
  subnetMaskFromPrefix,
  validateIpv4NetworkAddress,
  validateUnicastIpv4Address,
  validateUnicastIpv4ForPrefix,
} from "../ipv4.js";
import type {
  ConfigurationChangeSupport,
  ExecutionTarget,
  PlanningTarget,
} from "./support.js";

interface DhcpPoolPrecheck {
  target: ExecutionTarget;
  current: DhcpPoolObservation;
  currentSaved: DhcpPoolObservation;
  currentUsage: DhcpPoolUsageObservation | null;
}

interface DhcpPoolRecovery {
  status: TransactionStatus;
  rollback: DhcpPoolRollbackResult;
  persistence: DhcpPoolPersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureDhcpPool(
  request: ConfigureDhcpPoolChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredDhcpPoolPlan; result: Record<string, unknown> }> {
  const desiredPool = desiredPoolFromRequest(request);
  const before = await support.configurator.readDhcpPool({
    port: target.consolePort,
    expectedModel: target.device.model,
    poolName: request.change.poolName,
  });
  const beforeSaved = await support.configurator.readSavedDhcpPool({
    port: target.consolePort,
    expectedModel: target.device.model,
    poolName: request.change.poolName,
  });
  assertRunningAndSavedAgree(before, beforeSaved);

  let beforeUsage: DhcpPoolUsageObservation;
  if (request.change.operation === "create") {
    assertCanCreate(before, desiredPool as DhcpPoolDefinition);
    beforeUsage = {
      poolName: request.change.poolName,
      exists: false,
      used: null,
      total: null,
      prompt: before.prompt,
      output: "",
    };
  } else {
    if (!before.exists) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        `DHCP pool ${request.change.poolName} does not exist.`,
        { observed: normalizedDhcpPoolObservation(before) },
      );
    }
    beforeUsage = await support.configurator.readDhcpPoolUsage({
      port: target.consolePort,
      expectedModel: target.device.model,
      poolName: request.change.poolName,
    });
    assertPoolHasNoActiveLeases(beforeUsage);
  }

  const createdAt = now();
  const plan: StoredDhcpPoolPlan = {
    id: randomUUID(),
    kind: "configure_dhcp_pool",
    labId: target.lab.id,
    topologyRevision: target.topology.revision,
    deviceId: target.device.id,
    deviceName: target.device.name,
    deviceModel: target.device.model,
    consolePort: target.consolePort,
    operation: request.change.operation,
    poolName: request.change.poolName,
    desiredPool,
    before,
    beforeSaved,
    beforeUsage,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return {
    plan,
    result: projectPlan(plan, target.topology.warnings),
  };
}

export async function applyConfigureDhcpPool(
  plan: StoredDhcpPoolPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const beforePool = poolFromObservation(plan.before, plan.poolName);
  const expectedDhcpEnabled = dhcpEnabledAfterApply(plan);

  const rollbackPool = async (
    context: DhcpPoolPrecheck,
  ): Promise<DhcpPoolRollbackResult> => {
    try {
      return await configurator.rollbackDhcpPool({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        poolName: plan.poolName,
        restorePool: beforePool,
        restoreDhcpEnabled: plan.before.dhcpEnabled,
      });
    } catch (error) {
      const appError = asAppError(error);
      return {
        status: "failed",
        before: context.current,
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
    DhcpPoolPrecheck,
    DhcpPoolApplyResult,
    DhcpPoolPersistenceResult,
    DhcpPoolRollbackResult,
    DhcpPoolRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: plan.desiredPool
      ? {
          kind: "configure_dhcp_pool",
          operation: "create",
          ...plan.desiredPool,
        }
      : {
          kind: "configure_dhcp_pool",
          operation: "remove",
          poolName: plan.poolName,
        },
    async precheck() {
      const target = await support.precheckPlan(plan);
      const current = await configurator.readDhcpPool({
        port: target.consolePort,
        expectedModel: target.device.model,
        poolName: plan.poolName,
      });
      const currentSaved = await configurator.readSavedDhcpPool({
        port: target.consolePort,
        expectedModel: target.device.model,
        poolName: plan.poolName,
      });
      assertDhcpObservationUnchanged(
        plan.before,
        current,
        plan.id,
        "running",
      );
      assertDhcpObservationUnchanged(
        plan.beforeSaved,
        currentSaved,
        plan.id,
        "saved",
      );
      assertRunningAndSavedAgree(current, currentSaved);

      let currentUsage: DhcpPoolUsageObservation | null = null;
      if (plan.operation === "create") {
        assertCanCreate(current, plan.desiredPool as DhcpPoolDefinition);
      } else {
        if (!current.exists) {
          throw new AppError(
            "CHANGE_PRECONDITION_FAILED",
            `DHCP pool ${plan.poolName} disappeared after planning.`,
            { observed: normalizedDhcpPoolObservation(current) },
          );
        }
        currentUsage = await configurator.readDhcpPoolUsage({
          port: target.consolePort,
          expectedModel: target.device.model,
          poolName: plan.poolName,
        });
        assertPoolHasNoActiveLeases(currentUsage);
      }

      return {
        context: {
          target,
          current,
          currentSaved,
          currentUsage,
        },
        details: {
          topologyRevision: target.topology.revision,
          deviceId: target.device.id,
          consolePort: target.consolePort,
          operation: plan.operation,
          poolName: plan.poolName,
          running: normalizedDhcpPoolObservation(current),
          saved: normalizedDhcpPoolObservation(currentSaved),
          usage: currentUsage,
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
      if (plan.desiredPool) {
        return configurator.applyDhcpPool({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          operation: "create",
          poolName: plan.desiredPool.poolName,
          network: plan.desiredPool.network,
          prefixLength: plan.desiredPool.prefixLength,
          subnetMask: plan.desiredPool.subnetMask,
          gateway: plan.desiredPool.gateway as string,
          dnsList: plan.desiredPool.dnsList,
          option43IpList: plan.desiredPool.option43IpList ?? [],
        });
      }
      return configurator.applyDhcpPool({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        operation: "remove",
        poolName: plan.poolName,
      });
    },
    applySucceeded(applied) {
      return applied.status === "verified";
    },
    applyDetails(applied) {
      return {
        mutationAttempted: applied.mutationAttempted,
        outputBytes: Buffer.byteLength(applied.output, "utf8"),
        before: normalizedDhcpPoolObservation(applied.before),
        after: applied.after
          ? normalizedDhcpPoolObservation(applied.after)
          : null,
      };
    },
    applyError(applied) {
      return applied.error ?? null;
    },
    readback(_context, applied) {
      return {
        verified:
          applied.after !== null &&
          dhcpObservationMatchesTargetState(
            applied.after,
            plan.poolName,
            plan.desiredPool,
            expectedDhcpEnabled,
          ) &&
          samePoolSets(
            applied.after.pools,
            expectedPoolsAfterApply(plan),
          ),
        details: {
          observed: applied.after
            ? normalizedDhcpPoolObservation(applied.after)
            : null,
          expectedPool: plan.desiredPool,
          expectedDhcpEnabled,
          expectedPools: expectedPoolsAfterApply(plan),
        },
      };
    },
    async save(context) {
      return configurator.persistDhcpPool({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        poolName: plan.poolName,
        expectedPool: plan.desiredPool,
        expectedDhcpEnabled,
      });
    },
    saveSucceeded(saved) {
      return (
        saved.status === "verified" &&
        saved.after !== null &&
        dhcpObservationMatchesTargetState(
          saved.after,
          plan.poolName,
          plan.desiredPool,
          expectedDhcpEnabled,
        ) &&
        samePoolSets(saved.after.pools, expectedPoolsAfterApply(plan))
      );
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: saved.before
          ? normalizedDhcpPoolObservation(saved.before)
          : null,
        savedAfter: saved.after
          ? normalizedDhcpPoolObservation(saved.after)
          : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const running = await configurator.readDhcpPool({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        poolName: plan.poolName,
      });
      return {
        verified:
          saved.after !== null &&
          dhcpObservationMatchesTargetState(
            running,
            plan.poolName,
            plan.desiredPool,
            expectedDhcpEnabled,
          ) &&
          samePoolSets(running.pools, expectedPoolsAfterApply(plan)) &&
          dhcpObservationMatchesTargetState(
            saved.after,
            plan.poolName,
            plan.desiredPool,
            expectedDhcpEnabled,
          ) &&
          samePoolSets(saved.after.pools, expectedPoolsAfterApply(plan)),
        details: {
          running: normalizedDhcpPoolObservation(running),
          saved: saved.after
            ? normalizedDhcpPoolObservation(saved.after)
            : null,
          expectedPool: plan.desiredPool,
          expectedDhcpEnabled,
        },
      };
    },
    async rollback(context) {
      return rollbackPool(context);
    },
    rollbackSucceeded(rollback) {
      return (
        rollback.status !== "failed" &&
        rollback.after !== null &&
        dhcpObservationMatchesBefore(rollback.after, plan)
      );
    },
    async recover(context) {
      const rollback = await rollbackPool(context);
      if (
        rollback.status === "failed" ||
        rollback.after === null ||
        !dhcpObservationMatchesBefore(rollback.after, plan)
      ) {
        return {
          status: "rollback_failed",
          rollback,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistDhcpPool({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          poolName: plan.poolName,
          expectedPool: beforePool,
          expectedDhcpEnabled: plan.before.dhcpEnabled,
        });
        return {
          status:
            persistence.after !== null &&
            dhcpObservationMatchesBefore(persistence.after, plan)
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

function desiredPoolFromRequest(
  request: ConfigureDhcpPoolChangeRequest,
): DhcpPoolDefinition | null {
  const change = request.change;
  assertDhcpPoolName(change.poolName);
  if (change.operation === "remove") {
    return null;
  }
  const networkError = validateIpv4NetworkAddress(
    change.network,
    change.prefixLength,
  );
  if (networkError) {
    throw new AppError("INVALID_ARGUMENT", networkError, {
      network: change.network,
      prefixLength: change.prefixLength,
    });
  }
  if (
    !Number.isInteger(change.prefixLength) ||
    change.prefixLength < 8 ||
    change.prefixLength > 30
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "DHCP prefixLength must be an integer from 8 through 30.",
    );
  }
  const gatewayError = validateUnicastIpv4ForPrefix(
    change.gateway,
    change.prefixLength,
  );
  const requestedNetwork = ipv4Network(
    change.network,
    change.prefixLength,
  );
  const gatewayNetwork = ipv4Network(
    change.gateway,
    change.prefixLength,
  );
  if (gatewayError || gatewayNetwork.network !== requestedNetwork.network) {
    throw new AppError(
      "INVALID_ARGUMENT",
      gatewayError ?? "DHCP gateway must be inside the requested pool network.",
      {
        gateway: change.gateway,
        prefixLength: change.prefixLength,
      },
    );
  }
  const originalDnsList = change.dnsList ?? [];
  const dnsList = [...new Set(change.dnsList ?? [])].sort();
  const requestedOption43IpList = change.option43IpList ?? [];
  const option43IpList = [...new Set(requestedOption43IpList)].sort();
  if (
    dnsList.length > 2 ||
    originalDnsList.length > 2 ||
    new Set(originalDnsList).size !== originalDnsList.length ||
    dnsList.some((address) => validateUnicastIpv4Address(address) !== null)
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "DHCP dnsList must contain one or two distinct unicast IPv4 addresses.",
    );
  }
  if (
    option43IpList.length > 2 ||
    requestedOption43IpList.length > 2 ||
    new Set(requestedOption43IpList).size !==
      requestedOption43IpList.length ||
    option43IpList.some(
      (address) => validateUnicastIpv4Address(address) !== null,
    )
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "DHCP option43IpList must contain one or two distinct unicast IPv4 addresses.",
    );
  }
  return {
    poolName: change.poolName,
    network: change.network,
    prefixLength: change.prefixLength,
    subnetMask: subnetMaskFromPrefix(change.prefixLength),
    gateway: change.gateway,
    dnsList,
    option43IpList,
  };
}

function assertDhcpPoolName(poolName: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(poolName)) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "DHCP pool name must be 1..64 ASCII letters, digits, dots, underscores, or hyphens and start with a letter or digit.",
    );
  }
}

function assertCanCreate(
  observation: DhcpPoolObservation,
  desired: DhcpPoolDefinition,
): void {
  if (observation.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `DHCP pool ${desired.poolName} already exists.`,
      { observed: normalizedDhcpPoolObservation(observation) },
    );
  }
  const desiredNetwork = ipv4Network(desired.network, desired.prefixLength);
  const overlapping = observation.pools.filter((pool) =>
    ipv4NetworksOverlap(
      desiredNetwork,
      ipv4Network(pool.network, pool.prefixLength),
    ),
  );
  if (overlapping.length > 0) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "The requested DHCP pool network overlaps an existing DHCP pool.",
      {
        desired,
        overlappingPools: overlapping,
      },
    );
  }
}

function assertPoolHasNoActiveLeases(
  observation: DhcpPoolUsageObservation,
): void {
  if (!observation.exists || observation.used !== 0) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "DHCP pool removal requires a verified active-lease count of zero.",
      {
        poolName: observation.poolName,
        exists: observation.exists,
        used: observation.used,
        total: observation.total,
      },
    );
  }
}

function assertRunningAndSavedAgree(
  running: DhcpPoolObservation,
  saved: DhcpPoolObservation,
): void {
  if (!sameDhcpObservationState(running, saved)) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "Running and startup configuration disagree about DHCP pools.",
      {
        running: normalizedDhcpPoolObservation(running),
        saved: normalizedDhcpPoolObservation(saved),
      },
    );
  }
}

function assertDhcpObservationUnchanged(
  expected: DhcpPoolObservation,
  observed: DhcpPoolObservation,
  planId: string,
  state: "running" | "saved",
): void {
  if (!sameDhcpObservationState(expected, observed)) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `The ${state} DHCP pool state changed after the plan was created.`,
      {
        planId,
        expected: normalizedDhcpPoolObservation(expected),
        observed: normalizedDhcpPoolObservation(observed),
      },
    );
  }
}

function sameDhcpObservationState(
  left: DhcpPoolObservation,
  right: DhcpPoolObservation,
): boolean {
  return (
    left.dhcpEnabled === right.dhcpEnabled &&
    samePoolSets(left.pools, right.pools)
  );
}

function poolFromObservation(
  observation: DhcpPoolObservation,
  poolName: string,
): DhcpPoolDefinition | null {
  return (
    observation.pools.find(
      (pool) => pool.poolName.toLowerCase() === poolName.toLowerCase(),
    ) ?? null
  );
}

function expectedPoolsAfterApply(plan: StoredDhcpPoolPlan): DhcpPoolDefinition[] {
  const otherPools = plan.before.pools.filter(
    (pool) => pool.poolName.toLowerCase() !== plan.poolName.toLowerCase(),
  );
  return plan.desiredPool === null
    ? otherPools
    : [...otherPools, plan.desiredPool];
}

function dhcpEnabledAfterApply(plan: StoredDhcpPoolPlan): boolean {
  return plan.operation === "create" ? true : plan.before.dhcpEnabled;
}

function dhcpObservationMatchesTargetState(
  observation: DhcpPoolObservation,
  poolName: string,
  expectedPool: DhcpPoolDefinition | null,
  expectedDhcpEnabled: boolean,
): boolean {
  return (
    observation.dhcpEnabled === expectedDhcpEnabled &&
    definitionsMatch(
      poolFromObservation(observation, poolName),
      expectedPool,
    )
  );
}

function dhcpObservationMatchesBefore(
  observation: DhcpPoolObservation,
  plan: StoredDhcpPoolPlan,
): boolean {
  return sameDhcpObservationState(observation, plan.before);
}

function definitionsMatch(
  left: DhcpPoolDefinition | null,
  right: DhcpPoolDefinition | null,
): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  return (
    left.poolName.toLowerCase() === right.poolName.toLowerCase() &&
    left.network === right.network &&
    left.prefixLength === right.prefixLength &&
    left.subnetMask === right.subnetMask &&
    left.gateway === right.gateway &&
    sameStringSet(left.dnsList, right.dnsList) &&
    sameStringSet(
      left.option43IpList ?? [],
      right.option43IpList ?? [],
    )
  );
}

function samePoolSets(
  left: DhcpPoolDefinition[],
  right: DhcpPoolDefinition[],
): boolean {
  if (left.length !== right.length) {
    return false;
  }
  const rightByName = new Map(
    right.map((pool) => [pool.poolName.toLowerCase(), pool]),
  );
  return left.every((pool) =>
    definitionsMatch(
      pool,
      rightByName.get(pool.poolName.toLowerCase()) ?? null,
    ),
  );
}

function sameStringSet(left: string[], right: string[]): boolean {
  const leftSet = [...new Set(left)].sort();
  const rightSet = [...new Set(right)].sort();
  return (
    leftSet.length === rightSet.length &&
    leftSet.every((value, index) => value === rightSet[index])
  );
}

function dhcpForwardCommands(plan: StoredDhcpPoolPlan): string[] {
  if (plan.desiredPool === null) {
    return [
      "system-view",
      `undo ip pool ${plan.poolName}`,
      "return",
      "display current-configuration",
      "save",
      "display saved-configuration",
    ];
  }
  return [
    "system-view",
    ...(plan.before.dhcpEnabled ? [] : ["dhcp enable"]),
    `ip pool ${plan.desiredPool.poolName}`,
    `network ${plan.desiredPool.network} mask ${plan.desiredPool.subnetMask}`,
    `gateway-list ${plan.desiredPool.gateway}`,
    ...(plan.desiredPool.dnsList.length === 0
      ? []
      : [`dns-list ${plan.desiredPool.dnsList.join(" ")}`]),
    ...((plan.desiredPool.option43IpList ?? []).length === 0
      ? []
      : [
          `option 43 sub-option 2 ip-address ${(plan.desiredPool.option43IpList ?? []).join(" ")}`,
        ]),
    "quit",
    "return",
    "display current-configuration",
    "save",
    "display saved-configuration",
  ];
}

function dhcpInverseCommands(plan: StoredDhcpPoolPlan): string[] {
  const beforePool = poolFromObservation(plan.before, plan.poolName);
  const commands = ["system-view"];
  if (beforePool === null) {
    commands.push(`undo ip pool ${plan.poolName}`);
    if (!plan.before.dhcpEnabled && plan.before.pools.length === 0) {
      commands.push("undo dhcp enable");
    }
  } else {
    if (!plan.before.dhcpEnabled) {
      commands.push("dhcp enable");
    }
    commands.push(
      `ip pool ${beforePool.poolName}`,
      `network ${beforePool.network} mask ${beforePool.subnetMask}`,
      ...(beforePool.gateway === null
        ? []
        : [`gateway-list ${beforePool.gateway}`]),
      ...(beforePool.dnsList.length === 0
        ? []
        : [`dns-list ${beforePool.dnsList.join(" ")}`]),
      ...((beforePool.option43IpList ?? []).length === 0
        ? []
        : [
            `option 43 sub-option 2 ip-address ${(beforePool.option43IpList ?? []).join(" ")}`,
          ]),
      "quit",
    );
  }
  commands.push(
    "return",
    "display current-configuration",
    "save",
    "display saved-configuration",
  );
  return commands;
}

function projectPlan(
  plan: StoredDhcpPoolPlan,
  topologyWarnings: string[],
): Record<string, unknown> {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: plan.kind,
        topologyRevision: plan.topologyRevision,
        deviceId: plan.deviceId,
        operation: plan.operation,
        poolName: plan.poolName,
        desiredPool: plan.desiredPool,
        before: normalizedDhcpPoolObservation(plan.before),
        beforeSaved: normalizedDhcpPoolObservation(plan.beforeSaved),
        beforeUsage: plan.beforeUsage,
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
    change:
      plan.desiredPool === null
        ? {
            kind: "configure_dhcp_pool",
            operation: "remove",
            poolName: plan.poolName,
          }
        : {
            kind: "configure_dhcp_pool",
            operation: "create",
            ...plan.desiredPool,
          },
    before: {
      running: normalizedDhcpPoolObservation(plan.before),
      saved: normalizedDhcpPoolObservation(plan.beforeSaved),
      usage: plan.beforeUsage,
    },
    after: {
      pool: plan.desiredPool,
      dhcpEnabled: dhcpEnabledAfterApply(plan),
      pools: expectedPoolsAfterApply(plan),
    },
    difference:
      plan.desiredPool === null
        ? [
            {
              path: `/dhcp/pools/${plan.poolName}`,
              operation: "remove",
              before: poolFromObservation(plan.before, plan.poolName),
              after: null,
            },
          ]
        : [
            {
              path: `/dhcp/pools/${plan.poolName}`,
              operation: "add",
              before: null,
              after: plan.desiredPool,
            },
            ...(plan.before.dhcpEnabled
              ? []
              : [
                  {
                    path: "/dhcp/enabled",
                    operation: "replace",
                    before: false,
                    after: true,
                  },
                ]),
          ],
    persistence: "startup_configuration",
    forward: {
      sequence: dhcpForwardCommands(plan),
      persistence: "startup_configuration",
    },
    inverse: {
      kind: "restore_dhcp_pool_state",
      sequence: dhcpInverseCommands(plan),
      verification:
        "Original DHCP pool fields and global dhcp enable state restored in running and startup configuration",
    },
    preconditions: {
      targetDevice: "Huawei S-series switch or AR-series router with stable identity evidence",
      topologyRevision: "must remain unchanged",
      create:
        "pool name must be absent and its network must not overlap any existing DHCP pool",
      remove:
        "the exact pool must exist and display ip pool must report used equal to zero",
      runningAndSaved:
        "running and startup configurations must agree before planning and apply",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "Global dhcp enable is added when required by a new pool and is not removed while other pools exist.",
      "The operation uses only fixed DHCP pool commands; arbitrary CLI passthrough is not supported.",
    ],
  };
}

function projectOutcome(
  plan: StoredDhcpPoolPlan,
  outcome: TransactionRunResult<
    DhcpPoolApplyResult,
    DhcpPoolPersistenceResult,
    DhcpPoolRollbackResult,
    DhcpPoolRecovery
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
      change: projectChange(plan),
      before: {
        running: normalizedDhcpPoolObservation(applied.before),
      },
      after: applied.after
        ? normalizedDhcpPoolObservation(applied.after)
        : null,
      persistence: "startup_configuration",
      snapshot: outcome.snapshot,
      persisted: outcome.persistence?.after
        ? normalizedDhcpPoolObservation(outcome.persistence.after)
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
      change: projectChange(plan),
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
      status:
        outcome.status === "rolled_back"
          ? "rolled_back"
          : outcome.status === "rollback_failed"
            ? "rollback_failed"
            : "failed",
      observedAt: now().toISOString(),
      labId: plan.labId,
      topologyRevision: plan.topologyRevision,
      device: deviceProjection(plan),
      change: projectChange(plan),
      before: normalizedDhcpPoolObservation(applied.before),
      after: applied.after
        ? normalizedDhcpPoolObservation(applied.after)
        : null,
      appliedItems: applied.mutationAttempted
        ? dhcpForwardCommands(plan)
        : [],
      applyError: applied.error ?? null,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            before: normalizedDhcpPoolObservation(outcome.rollback.before),
            after: outcome.rollback.after
              ? normalizedDhcpPoolObservation(outcome.rollback.after)
              : null,
            error: outcome.rollback.error ?? null,
            verifiedRestored: outcome.rollback.after
              ? dhcpObservationMatchesBefore(outcome.rollback.after, plan)
              : false,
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
    throw new Error("Commit failure did not provide DHCP pool recovery details.");
  }
  return {
    planId: plan.id,
    status: recovery.status,
    observedAt: now().toISOString(),
    labId: plan.labId,
    topologyRevision: plan.topologyRevision,
    device: deviceProjection(plan),
    change: projectChange(plan),
    before: normalizedDhcpPoolObservation(applied.before),
    after: applied.after
      ? normalizedDhcpPoolObservation(applied.after)
      : null,
    snapshot: outcome.snapshot,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: {
      status: recovery.status,
      rollback: {
        status: recovery.rollback.status,
        after: recovery.rollback.after
          ? normalizedDhcpPoolObservation(recovery.rollback.after)
          : null,
        error: recovery.rollback.error ?? null,
      },
      save: recovery.persistence
        ? {
            status: recovery.persistence.status,
            after: recovery.persistence.after
              ? normalizedDhcpPoolObservation(recovery.persistence.after)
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

function projectChange(plan: StoredDhcpPoolPlan) {
  return plan.desiredPool === null
    ? {
        kind: "configure_dhcp_pool",
        operation: "remove",
        poolName: plan.poolName,
      }
    : {
        kind: "configure_dhcp_pool",
        operation: "create",
        ...plan.desiredPool,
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
