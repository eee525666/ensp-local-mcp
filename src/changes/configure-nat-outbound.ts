import { createHash, randomUUID } from "node:crypto";
import type {
  ConfigureNatOutboundChangeRequest,
  StoredNatOutboundPlan,
  TransactionStatus,
} from "../configuration-contract.js";
import { deviceProjection } from "../configuration-contract.js";
import type {
  ConfigurationTransactionRunner,
  TransactionRunResult,
} from "../configuration-transaction-runner.js";
import type {
  NatAddressGroupEntry,
  NatAclEntry,
  NatOutboundApplyResult,
  NatOutboundObservation,
  NatOutboundPersistenceResult,
  NatOutboundRollbackResult,
  NatTableObservation,
} from "../console.js";
import { parseNatConfiguration } from "../console.js";
import { AppError, asAppError } from "../errors.js";
import {
  validateIpv4NetworkAddress,
  validateUnicastIpv4Address,
  wildcardFromPrefix,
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

interface NatOutboundTarget {
  interfaceName: string;
  aclNumber: number;
  mode: "easy_ip" | "address_group";
  sourceNetworks: { network: string; prefixLength: number }[];
  addressGroupId: number | null;
  startIp: string | null;
  endIp: string | null;
  noPat: boolean;
}

interface NatOutboundPrecheck {
  target: ExecutionTarget;
  current: NatOutboundObservation;
  table: NatTableObservation;
  acl: NatAclEntry | null;
  addressGroup: NatAddressGroupEntry | null;
}

interface NatOutboundRecovery {
  status: TransactionStatus;
  rollback: NatOutboundRollbackResult;
  persistence: NatOutboundPersistenceResult | null;
  persistenceError: unknown;
}

export async function planConfigureNatOutbound(
  request: ConfigureNatOutboundChangeRequest,
  target: PlanningTarget,
  support: ConfigurationChangeSupport,
  now: () => Date,
  planTtlMs: number,
): Promise<{ plan: StoredNatOutboundPlan; result: Record<string, unknown> }> {
  const requested = natOutboundTarget(request.change);
  assertNatOutboundRequest(requested, request.change.operation);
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
      "The requested NAT outbound interface does not exist.",
      { interfaceName: requested.interfaceName },
    );
  }
  const table = parseNatConfiguration(snapshot.output, snapshot.prompt);
  const binding = findOutbound(table, requested.interfaceName);
  const before =
    binding ??
    absentOutbound(requested.interfaceName, table.prompt, table.output);
  if (request.change.operation === "set" && before.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The interface already has a NAT outbound binding.",
      { interfaceName: requested.interfaceName, before },
    );
  }
  if (request.change.operation === "remove" && !before.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The exact NAT outbound binding to remove does not exist.",
      { interfaceName: requested.interfaceName },
    );
  }
  if (
    request.change.operation === "remove" &&
    (before.aclNumber !== requested.aclNumber ||
      before.mode !== requested.mode ||
      before.addressGroupId !== requested.addressGroupId ||
      before.noPat !== requested.noPat)
  ) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The requested NAT outbound removal does not match the existing binding.",
      { expected: requested, observed: before },
    );
  }
  const acl = table.aclEntries.find(
    (entry) => entry.aclNumber === requested.aclNumber,
  ) ?? null;
  const addressGroup =
    requested.addressGroupId === null
      ? null
      : table.addressGroupEntries.find(
          (entry) => entry.groupId === requested.addressGroupId,
        ) ?? null;
  if (
    requested.mode === "address_group" &&
    addressGroup !== null &&
    (addressGroup.startIp !== requested.startIp ||
      addressGroup.endIp !== requested.endIp)
  ) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      "The NAT address-group already exists with a different address range.",
      { expected: requested, observed: addressGroup },
    );
  }
  const beforeSaved = await support.configurator.readSavedNatOutbound({
    port: target.consolePort,
    expectedModel: target.device.model,
    interfaceName: requested.interfaceName,
  });
  const createdAt = now();
  const plan: StoredNatOutboundPlan = {
    id: randomUUID(),
    kind: "configure_nat_outbound",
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
    beforeAcl: acl,
    beforeAddressGroup: addressGroup,
    identity: target.identity,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + planTtlMs),
  };
  return { plan, result: projectPlan(plan, target.topology.warnings) };
}

export async function applyConfigureNatOutbound(
  plan: StoredNatOutboundPlan,
  runner: ConfigurationTransactionRunner,
  support: ConfigurationChangeSupport,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const configurator = support.configurator;
  const target = planTarget(plan);
  const rollbackTarget = plan.before.exists
    ? {
        interfaceName: plan.before.interfaceName,
        aclNumber: plan.before.aclNumber,
        mode: plan.before.mode,
        addressGroupId: plan.before.addressGroupId,
        startIp: plan.beforeAddressGroup?.startIp ?? null,
        endIp: plan.beforeAddressGroup?.endIp ?? null,
        noPat: plan.before.noPat,
        sourceNetworks:
          plan.beforeAcl?.rules.map((rule) => ({
            network: rule.sourceNetwork ?? "",
            prefixLength: wildcardToPrefixLength(rule.sourceWildcard),
          })) ?? [],
      }
    : {
        ...target,
        sourceNetworks: plan.sourceNetworks,
      };
  const rollback = async (
    context: NatOutboundPrecheck,
  ): Promise<NatOutboundRollbackResult> => {
    try {
      return await configurator.rollbackNatOutbound({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        ...rollbackTarget,
        restoreExists: plan.before.exists,
        beforeSourceNetworks:
          plan.beforeAcl?.rules.map((rule) => ({
            network: rule.sourceNetwork ?? "",
            prefixLength: wildcardToPrefixLength(rule.sourceWildcard),
          })) ?? [],
        beforeAclExists: plan.beforeAcl !== null,
        beforeAcl: plan.beforeAcl,
        beforeAddressGroupExists: plan.beforeAddressGroup !== null,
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
    NatOutboundPrecheck,
    NatOutboundApplyResult,
    NatOutboundPersistenceResult,
    NatOutboundRollbackResult,
    NatOutboundRecovery
  >({
    plan,
    snapshotVlanId: 1,
    change: {
      kind: "configure_nat_outbound",
      ...projectTarget(target),
      operation: plan.operation,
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
          "The planned NAT outbound interface no longer exists.",
          { interfaceName: plan.interfaceName },
        );
      }
      const table = parseNatConfiguration(snapshot.output, snapshot.prompt);
      const current =
        findOutbound(table, plan.interfaceName) ??
        absentOutbound(plan.interfaceName, table.prompt, table.output);
      if (plan.operation === "set" && current.exists) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "A NAT outbound binding appeared after planning.",
          { observed: current },
        );
      }
      if (plan.operation === "remove" && !current.exists) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The planned NAT outbound binding disappeared after planning.",
          { interfaceName: plan.interfaceName },
        );
      }
      if (
        plan.operation === "remove" &&
        !outboundMatchesTarget(current, rollbackTarget, true)
      ) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The planned NAT outbound binding changed after planning.",
          { expected: projectTarget(rollbackTarget), observed: current },
        );
      }
      const acl =
        table.aclEntries.find((entry) => entry.aclNumber === plan.aclNumber) ??
        null;
      const addressGroup =
        plan.addressGroupId === null
          ? null
          : table.addressGroupEntries.find(
              (entry) => entry.groupId === plan.addressGroupId,
            ) ?? null;
      return {
        context: { target: executionTarget, current, table, acl, addressGroup },
        details: {
          topologyRevision: executionTarget.topology.revision,
          deviceId: executionTarget.device.id,
          consolePort: executionTarget.consolePort,
          current: projectOutbound(current),
          acl: acl ? projectAcl(acl) : null,
          addressGroup,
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
      return configurator.applyNatOutbound({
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
        verified: outboundMatchesTarget(
          applied.after,
          target,
          plan.operation === "set",
        ),
        details: {
          operation: plan.operation,
          observed: applied.after ? projectOutbound(applied.after) : null,
          expected: projectTarget(target),
        },
      };
    },
    async save(context) {
      return configurator.persistNatOutbound({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
        expectedExists: plan.operation === "set",
        ...target,
      });
    },
    saveSucceeded(saved) {
      return (
        saved.status === "verified" &&
        outboundMatchesTarget(saved.after, target, plan.operation === "set")
      );
    },
    saveError(saved) {
      return saved.error ?? null;
    },
    saveDetails(saved) {
      return {
        savedBefore: saved.before ? projectOutbound(saved.before) : null,
        savedAfter: saved.after ? projectOutbound(saved.after) : null,
      };
    },
    async finalVerify(context, _applied, saved) {
      const snapshot = await configurator.readRunningConfiguration({
        port: context.target.consolePort,
        expectedModel: context.target.device.model,
      });
      const table = parseNatConfiguration(snapshot.output, snapshot.prompt);
      const running =
        findOutbound(table, plan.interfaceName) ??
        absentOutbound(plan.interfaceName, table.prompt, table.output);
      return {
        verified:
          outboundMatchesTarget(running, target, plan.operation === "set") &&
          outboundMatchesTarget(saved.after, target, plan.operation === "set"),
        details: {
          running: projectOutbound(running),
          saved: saved.after ? projectOutbound(saved.after) : null,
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
        outboundMatchesTarget(
          rollbackResult.after,
          rollbackTarget,
          plan.before.exists,
        )
      );
    },
    async recover(context) {
      const rollbackResult = await rollback(context);
      if (
        rollbackResult.status === "failed" ||
        !outboundMatchesTarget(
          rollbackResult.after,
          rollbackTarget,
          plan.before.exists,
        )
      ) {
        return {
          status: "rollback_failed",
          rollback: rollbackResult,
          persistence: null,
          persistenceError: null,
        };
      }
      try {
        const persistence = await configurator.persistNatOutbound({
          port: context.target.consolePort,
          expectedModel: context.target.device.model,
          expectedExists: plan.before.exists,
          interfaceName: plan.interfaceName,
          aclNumber: plan.before.exists ? plan.before.aclNumber : plan.aclNumber,
          mode: plan.before.exists ? plan.before.mode : plan.mode,
          addressGroupId: plan.before.exists
            ? plan.before.addressGroupId
            : plan.addressGroupId,
          startIp: plan.before.exists ? null : plan.startIp,
          endIp: plan.before.exists ? null : plan.endIp,
          noPat: plan.before.exists ? plan.before.noPat : plan.noPat,
          sourceNetworks:
            plan.before.exists && plan.beforeAcl
              ? plan.beforeAcl.rules.map((rule) => ({
                  network: rule.sourceNetwork ?? "",
                  prefixLength: wildcardToPrefixLength(rule.sourceWildcard),
                }))
              : [],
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

function natOutboundTarget(
  change: ConfigureNatOutboundChangeRequest["change"],
): NatOutboundTarget {
  const common = {
    interfaceName: change.interfaceName,
    aclNumber: change.aclNumber,
    mode: change.mode,
  };
  if (change.operation === "remove") {
    return {
      ...common,
      sourceNetworks: [],
      addressGroupId: change.addressGroupId ?? null,
      startIp: null,
      endIp: null,
      noPat: change.noPat ?? false,
    };
  }
  return {
    ...common,
    sourceNetworks: change.sourceNetworks ?? [],
    addressGroupId: change.addressGroupId ?? null,
    startIp: change.startIp ?? null,
    endIp: change.endIp ?? null,
    noPat: change.noPat ?? false,
  };
}

function planTarget(plan: StoredNatOutboundPlan): NatOutboundTarget {
  return {
    interfaceName: plan.interfaceName,
    aclNumber: plan.aclNumber,
    mode: plan.mode,
    sourceNetworks: plan.sourceNetworks,
    addressGroupId: plan.addressGroupId,
    startIp: plan.startIp,
    endIp: plan.endIp,
    noPat: plan.noPat,
  };
}

function assertNatOutboundRequest(
  target: NatOutboundTarget,
  operation: "set" | "remove",
): void {
  if (
    !Number.isInteger(target.aclNumber) ||
    target.aclNumber < 2000 ||
    target.aclNumber > 2999
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "NAT outbound basic ACL number must be an integer from 2000 through 2999.",
    );
  }
  for (const network of target.sourceNetworks) {
    const error = validateIpv4NetworkAddress(
      network.network,
      network.prefixLength,
    );
    if (error) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "NAT outbound source network is invalid.",
        { network, error },
      );
    }
  }
  if (target.mode === "address_group") {
    if (
      target.addressGroupId === null ||
      target.addressGroupId < 0 ||
      target.addressGroupId > 7
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "NAT address-group mode requires an addressGroupId from 0 through 7.",
      );
    }
    if (operation === "set" && (target.startIp === null || target.endIp === null)) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "NAT address-group creation requires startIp and endIp.",
      );
    }
    if (operation === "remove") {
      return;
    }
    if (target.startIp === null || target.endIp === null) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "NAT address-group creation requires startIp and endIp.",
      );
    }
    const startError = validateUnicastIpv4Address(target.startIp);
    const endError = validateUnicastIpv4Address(target.endIp);
    if (startError || endError || ipv4Value(target.startIp) > ipv4Value(target.endIp)) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "NAT address-group startIp/endIp must be ordered unicast IPv4 addresses.",
        { startError, endError },
      );
    }
  } else if (target.addressGroupId !== null) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "NAT easy-IP mode must not include addressGroupId.",
    );
  }
}

function findOutbound(
  table: NatTableObservation,
  interfaceName: string,
): NatOutboundObservation | undefined {
  const entry = table.outboundEntries.find(
    (candidate) => candidate.interfaceName === interfaceName,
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

function absentOutbound(
  interfaceName: string,
  prompt: string,
  output: string,
): NatOutboundObservation {
  return {
    interfaceName,
    aclNumber: 0,
    mode: "easy_ip",
    addressGroupId: null,
    noPat: false,
    exists: false,
    prompt,
    output,
  };
}

function outboundMatchesTarget(
  observation: NatOutboundObservation | null,
  target: NatOutboundTarget,
  expectedExists: boolean,
): boolean {
  if (observation === null || observation.exists !== expectedExists) {
    return false;
  }
  if (!expectedExists) {
    return true;
  }
  return (
    observation.interfaceName === target.interfaceName &&
    observation.aclNumber === target.aclNumber &&
    observation.mode === target.mode &&
    observation.addressGroupId === target.addressGroupId &&
    observation.noPat === target.noPat
  );
}

function projectTarget(target: NatOutboundTarget): Record<string, unknown> {
  return {
    interfaceName: target.interfaceName,
    aclNumber: target.aclNumber,
    mode: target.mode,
    sourceNetworks: target.sourceNetworks.map((network) => ({
      ...network,
      wildcard: wildcardFromPrefix(network.prefixLength),
    })),
    addressGroupId: target.addressGroupId,
    startIp: target.startIp,
    endIp: target.endIp,
    noPat: target.noPat,
  };
}

function projectOutbound(observation: NatOutboundObservation): Record<string, unknown> {
  return {
    ...projectTarget({
      interfaceName: observation.interfaceName,
      aclNumber: observation.aclNumber,
      mode: observation.mode,
      sourceNetworks: [],
      addressGroupId: observation.addressGroupId,
      startIp: null,
      endIp: null,
      noPat: observation.noPat,
    }),
    exists: observation.exists,
  };
}

function projectAcl(acl: NatAclEntry): Record<string, unknown> {
  return {
    aclNumber: acl.aclNumber,
    type: acl.type,
    ruleCount: acl.ruleCount,
    rules: acl.rules,
    exists: acl.exists,
  };
}

function projectPlan(
  plan: StoredNatOutboundPlan,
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
        before: projectOutbound(plan.before),
        beforeAcl: plan.beforeAcl,
        beforeAddressGroup: plan.beforeAddressGroup,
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
      outbound: projectOutbound(plan.before),
      savedOutbound: projectOutbound(plan.beforeSaved),
      acl: plan.beforeAcl ? projectAcl(plan.beforeAcl) : null,
      addressGroup: plan.beforeAddressGroup,
    },
    after: {
      outbound:
        plan.operation === "set"
          ? { ...projectTarget(target), exists: true }
          : { interfaceName: plan.interfaceName, exists: false },
    },
    difference: [
      {
        path: "/nat/outbound/exists",
        operation: "replace",
        before: plan.before.exists,
        after: plan.operation === "set",
      },
    ],
    persistence: "startup_configuration",
    forward: {
      sequence: natOutboundForwardSequence(plan),
      persistence: "startup_configuration",
    },
    inverse: {
      operation: plan.operation === "set" ? "remove" : "set",
      sequence: natOutboundInverseSequence(plan),
      verification:
        "Original NAT outbound binding and any pre-existing ACL/address-group state restored",
    },
    preconditions: {
      targetDevice: "Huawei AR-series router with fingerprint/model evidence",
      interface: "must already exist in display ip interface brief",
      binding: "the target interface must not already have the requested binding",
      addressGroup:
        "an existing address-group must not have a different address range",
    },
    identity: plan.identity,
    warnings: [
      ...topologyWarnings,
      "NAT changes never remove ACLs or address-groups that existed before this transaction.",
    ],
  };
}

function natOutboundForwardSequence(plan: StoredNatOutboundPlan): string[] {
  const sequence = ["system-view"];
  if (plan.operation === "set" && plan.sourceNetworks.length > 0) {
    sequence.push(`acl number ${plan.aclNumber}`);
    for (const network of plan.sourceNetworks) {
      sequence.push(
        `rule permit source ${network.network} ${wildcardFromPrefix(network.prefixLength)}`,
      );
    }
    sequence.push("quit");
  }
  if (
    plan.operation === "set" &&
    plan.mode === "address_group" &&
    plan.addressGroupId !== null
  ) {
    sequence.push(
      `nat address-group ${plan.addressGroupId} ${plan.startIp} ${plan.endIp}`,
    );
  }
  sequence.push(`interface ${plan.interfaceName}`);
  sequence.push(natOutboundCommand(plan.operation, plan));
  sequence.push("return");
  sequence.push("display current-configuration");
  sequence.push("save");
  sequence.push("display saved-configuration");
  return sequence;
}

function natOutboundInverseSequence(plan: StoredNatOutboundPlan): string[] {
  return [
    "system-view",
    `interface ${plan.interfaceName}`,
    natOutboundCommand(plan.operation === "set" ? "remove" : "set", plan),
    "return",
    "save",
    "display saved-configuration",
  ];
}

function natOutboundCommand(
  operation: "set" | "remove",
  plan: StoredNatOutboundPlan,
): string {
  const prefix = operation === "remove" ? "undo " : "";
  const group =
    plan.mode === "address_group"
      ? ` address-group ${plan.addressGroupId}${plan.noPat ? " no-pat" : ""}`
      : "";
  return `${prefix}nat outbound ${plan.aclNumber}${group}`;
}

function projectOutcome(
  plan: StoredNatOutboundPlan,
  outcome: TransactionRunResult<
    NatOutboundApplyResult,
    NatOutboundPersistenceResult,
    NatOutboundRollbackResult,
    NatOutboundRecovery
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
      before: outcome.applied?.before ? projectOutbound(outcome.applied.before) : null,
      after: outcome.applied?.after ? projectOutbound(outcome.applied.after) : null,
      persisted: outcome.persistence?.after
        ? projectOutbound(outcome.persistence.after)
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
      before: applied?.before ? projectOutbound(applied.before) : null,
      after: applied?.after ? projectOutbound(applied.after) : null,
      applyError: applied?.error ?? null,
      rollback: outcome.rollback
        ? {
            status: outcome.rollback.status,
            after: outcome.rollback.after
              ? projectOutbound(outcome.rollback.after)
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
    before: applied?.before ? projectOutbound(applied.before) : null,
    after: applied?.after ? projectOutbound(applied.after) : null,
    [outcome.errorField ?? "saveError"]: outcome.error,
    persistence: "startup_configuration_recovery_attempted",
    recovery: outcome.recovery
      ? {
          status: outcome.recovery.status,
          rollback: {
            status: outcome.recovery.rollback.status,
            after: outcome.recovery.rollback.after
              ? projectOutbound(outcome.recovery.rollback.after)
              : null,
            error: outcome.recovery.rollback.error ?? null,
          },
          save: outcome.recovery.persistence
            ? {
                status: outcome.recovery.persistence.status,
                after: outcome.recovery.persistence.after
                  ? projectOutbound(outcome.recovery.persistence.after)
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

function wildcardToPrefixLength(wildcard: string | null): number {
  if (wildcard === null) {
    return 0;
  }
  const octets = wildcard.split(".").map(Number);
  const bits = octets.reduce(
    (sum, octet) => sum + (255 - octet).toString(2).replace(/0/g, "").length,
    0,
  );
  return bits;
}

function ipv4Value(value: string): number {
  return value
    .split(".")
    .reduce((total, octet) => (total << 8) + Number(octet), 0) >>> 0;
}
