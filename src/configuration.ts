import type { ServerConfig } from "./config.js";
import {
  DEFAULT_PLAN_TTL_MS,
  type AllowTrunkVlansChangeRequest,
  type AssignAccessVlanChangeRequest,
  type BatchPlanAndApplyRequest,
  type ConfigurePortIsolationChangeRequest,
  type ConfigureVlanifIpChangeRequest,
  type ConfigureInterfaceIpChangeRequest,
  type ConfigureStaticRouteChangeRequest,
  type ConfigureOspfNetworkChangeRequest,
  type ConfigureOspfAreaAuthChangeRequest,
  type ConfigureStpPriorityChangeRequest,
  type ConfigureNatOutboundChangeRequest,
  type ConfigureNatServerChangeRequest,
  type ConfigureNatStaticChangeRequest,
  type ConfigureAclRuleChangeRequest,
  type ConfigureInterfaceTrafficFilterChangeRequest,
  type ConfigureDhcpPoolChangeRequest,
  type ConfigureVrrpGroupChangeRequest,
  type ConfigureCapwapSourceChangeRequest,
  type ConfigureWlanServiceChangeRequest,
  type ConfigureWlanApChangeRequest,
  type CreateVlanChangeRequest,
  type PersistPolicy,
  type SaveDeviceConfigRequest,
  type StoredConfigurationPlan,
  type StoredNatStaticPlan,
  type VlanChangeRequest,
} from "./configuration-contract.js";
import {
  normalizedSaveStatus,
} from "./configuration-contract.js";
import type { ConfigurationSnapshotWriter } from "./configuration-snapshot.js";
import type { ConfigurationTransactionJournal } from "./configuration-journal.js";
import type { ConfigurationTransactionRunnerOptions } from "./configuration-transaction-runner.js";
import {
  CapturingConfigurationTransactionRunner,
  ConfigurationTransactionRunner,
} from "./configuration-transaction-runner.js";
import type { DeviceConfigurator } from "./console.js";
import { AppError, asAppError } from "./errors.js";
import type { ProcessSnapshot } from "./runtime.js";
import type { TopologyStore } from "./topology.js";
import {
  applyAssignAccessVlan,
  planAssignAccessVlan,
} from "./changes/assign-access-vlan.js";
import {
  applyAllowTrunkVlans,
  planAllowTrunkVlans,
} from "./changes/allow-trunk-vlans.js";
import {
  applyConfigurePortIsolation,
  planConfigurePortIsolation,
} from "./changes/configure-port-isolation.js";
import {
  applyConfigureVlanifIp,
  planConfigureVlanifIp,
} from "./changes/configure-vlanif-ip.js";
import {
  applyConfigureInterfaceIp,
  planConfigureInterfaceIp,
} from "./changes/configure-interface-ip.js";
import {
  applyConfigureStaticRoute,
  planConfigureStaticRoute,
} from "./changes/configure-static-route.js";
import {
  applyConfigureOspfNetwork,
  planConfigureOspfNetwork,
} from "./changes/configure-ospf-network.js";
import {
  applyConfigureOspfAreaAuth,
  planConfigureOspfAreaAuth,
} from "./changes/configure-ospf-area-auth.js";
import {
  applyConfigureStpPriority,
  planConfigureStpPriority,
} from "./changes/configure-stp-priority.js";
import {
  applyConfigureNatOutbound,
  planConfigureNatOutbound,
} from "./changes/configure-nat-outbound.js";
import {
  applyConfigureNatServer,
  planConfigureNatServer,
} from "./changes/configure-nat-server.js";
import {
  applyConfigureNatStatic,
  planConfigureNatStatic,
} from "./changes/configure-nat-static.js";
import {
  applyConfigureAclRule,
  planConfigureAclRule,
} from "./changes/configure-acl-rule.js";
import {
  applyConfigureInterfaceTrafficFilter,
  planConfigureInterfaceTrafficFilter,
} from "./changes/configure-interface-traffic-filter.js";
import {
  applyConfigureDhcpPool,
  planConfigureDhcpPool,
} from "./changes/configure-dhcp-pool.js";
import {
  applyConfigureVrrpGroup,
  planConfigureVrrpGroup,
} from "./changes/configure-vrrp-group.js";
import {
  applyConfigureCapwapSource,
  planConfigureCapwapSource,
} from "./changes/configure-capwap-source.js";
import {
  applyConfigureWlanService,
  planConfigureWlanService,
} from "./changes/configure-wlan-service.js";
import {
  applyConfigureWlanAp,
  planConfigureWlanAp,
} from "./changes/configure-wlan-ap.js";
import {
  applyCreateVlan,
  planCreateVlan,
} from "./changes/create-vlan.js";
import { ConfigurationChangeSupport } from "./changes/support.js";

export type {
  AssignAccessVlanChangeRequest,
  AllowTrunkVlansChangeRequest,
  ConfigurePortIsolationChangeRequest,
  ConfigureVlanifIpChangeRequest,
  ConfigureInterfaceIpChangeRequest,
  ConfigureStaticRouteChangeRequest,
  ConfigureOspfNetworkChangeRequest,
  ConfigureOspfAreaAuthChangeRequest,
  ConfigureStpPriorityChangeRequest,
  ConfigureNatOutboundChangeRequest,
  ConfigureNatServerChangeRequest,
  ConfigureNatStaticChangeRequest,
  ConfigureAclRuleChangeRequest,
  ConfigureInterfaceTrafficFilterChangeRequest,
  ConfigureDhcpPoolChangeRequest,
  ConfigureVrrpGroupChangeRequest,
  ConfigureCapwapSourceChangeRequest,
  ConfigureWlanServiceChangeRequest,
  ConfigureWlanApChangeRequest,
  CreateVlanChangeRequest,
  PersistPolicy,
  SaveDeviceConfigRequest,
  StoredTrunkVlanPlan,
  StoredVlanifIpPlan,
  StoredInterfaceIpPlan,
  StoredStaticRoutePlan,
  StoredOspfNetworkPlan,
  StoredOspfAreaAuthPlan,
  StoredStpPriorityPlan,
  StoredNatOutboundPlan,
  StoredNatServerPlan,
  StoredNatStaticPlan,
  StoredAclRulePlan,
  StoredInterfaceTrafficFilterPlan,
  StoredDhcpPoolPlan,
  StoredVrrpGroupPlan,
  StoredCapwapSourcePlan,
  StoredWlanServicePlan,
  StoredWlanApPlan,
  StoredConfigurationPlan,
  StoredAccessVlanPlan,
  StoredPortIsolationPlan,
  StoredVlanPlan,
  VlanChangeRequest,
} from "./configuration-contract.js";

export interface ConfigurationManagerOptions {
  now?: () => Date;
  planTtlMs?: number;
  snapshotWriter?: ConfigurationSnapshotWriter;
  transactionJournal?: ConfigurationTransactionJournal;
}

interface BatchAppliedItem {
  index: number;
  plan: StoredConfigurationPlan;
  runner: CapturingConfigurationTransactionRunner;
  result: Record<string, unknown>;
}

type RuntimeGuard = () => Promise<ProcessSnapshot>;

export class ConfigurationManager {
  readonly #support: ConfigurationChangeSupport;
  readonly #now: () => Date;
  readonly #planTtlMs: number;
  readonly #runnerOptions: ConfigurationTransactionRunnerOptions;
  readonly #plans = new Map<string, StoredConfigurationPlan>();
  #activePlanId: string | null = null;
  #applyInProgress = false;
  #planning = false;

  constructor(
    config: ServerConfig,
    topologyStore: TopologyStore,
    configurator: DeviceConfigurator,
    observeRuntime: RuntimeGuard,
    options: ConfigurationManagerOptions = {},
  ) {
    this.#support = new ConfigurationChangeSupport(
      config,
      topologyStore,
      configurator,
      observeRuntime,
    );
    this.#now = options.now ?? (() => new Date());
    this.#planTtlMs = options.planTtlMs ?? DEFAULT_PLAN_TTL_MS;
    this.#runnerOptions = {
      now: this.#now,
      ...(options.snapshotWriter
        ? { snapshotWriter: options.snapshotWriter }
        : {}),
      ...(options.transactionJournal
        ? { transactionJournal: options.transactionJournal }
        : {}),
    };
  }

  async saveDeviceConfig(
    request: SaveDeviceConfigRequest,
  ): Promise<Record<string, unknown>> {
    const target = await this.#support.preparePlanningTarget(
      request.labId,
      request.deviceId,
      true,
      true,
      true,
    );
    const result = await this.#support.configurator.saveConfiguration({
      port: target.consolePort,
      expectedModel: target.device.model,
    });
    return {
      labId: target.lab.id,
      source: "live_console" as const,
      observedAt: this.#now().toISOString(),
      topologyRevision: target.topology.revision,
      device: {
        id: target.device.id,
        name: target.device.name,
        model: target.device.model,
        consolePort: target.consolePort,
      },
      identity: target.identity,
      command: "save",
      status: result.status,
      before: normalizedSaveStatus(result.before),
      after: result.after ? normalizedSaveStatus(result.after) : null,
      attempts: result.attempts,
      saved: result.saved,
      inSync: result.inSync,
      outputExcerpt: result.output.slice(0, 2_000),
      error: result.error ?? null,
      persistence: "startup_configuration",
    };
  }

  async batchPlanAndApply(
    request: BatchPlanAndApplyRequest,
  ): Promise<Record<string, unknown>> {
    if (
      request.changes.length < 1 ||
      request.changes.length > 25
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "Batch configuration requires between 1 and 25 changes.",
      );
    }
    if (this.#applyInProgress || this.#planning || this.#activePlanId) {
      throw new AppError(
        "CHANGE_PLAN_CONFLICT",
        "Another configuration plan or application is currently active.",
        { planId: this.#activePlanId },
      );
    }

    const dryRun = request.dryRun ?? false;
    const saveAtEnd = request.saveAtEnd ?? true;
    const rollbackOnFailure = request.rollbackOnFailure ?? true;
    this.#pruneExpiredPlans();
    this.#planning = true;
    this.#applyInProgress = true;
    const reports: Array<Record<string, unknown>> = [];
    const applied: BatchAppliedItem[] = [];
    let failedIndex: number | null = null;
    let failureError: Record<string, unknown> | null = null;

    try {
      await this.#support.preflightBatchTarget(
        request.labId,
        request.deviceId,
        request.changes.map((change) => change.kind),
      );

      for (const [index, change] of request.changes.entries()) {
        try {
          const preparedResult = await this.#preparePlan({
            labId: request.labId,
            device: request.deviceId,
            change,
          });
          const planId = String(preparedResult.planId ?? "");
          const plan = this.#detachPreparedPlan(planId);
          if (dryRun) {
            reports.push(
              batchItemReport({
                index,
                kind: change.kind,
                planId,
                status: "planned",
                result: preparedResult,
                rollbackStatus: "not_needed",
              }),
            );
            continue;
          }

          const runner = new CapturingConfigurationTransactionRunner({
            ...this.#runnerOptions,
            persistPolicy: "apply_without_save",
          });
          const result = await this.#applyStoredPlan(
            plan,
            "apply_without_save",
            runner,
          );
          if (result.status !== "verified" || !runner.hasCapturedRollback()) {
            reports.push(
              batchItemReport({
                index,
                kind: change.kind,
                planId,
                status: "failed",
                result,
                rollbackStatus: rollbackStatusFromResult(result),
                error: resultError(result),
              }),
            );
            failedIndex = index;
            failureError = resultError(result);
            break;
          }
          reports.push(
            batchItemReport({
              index,
              kind: change.kind,
              planId,
              status: "applied",
              result,
              rollbackStatus: "not_attempted",
            }),
          );
          applied.push({ index, plan, runner, result });
        } catch (error) {
          const appError = asAppError(error);
          const errorSummary = batchError(appError);
          reports.push(
            batchItemReport({
              index,
              kind: change.kind,
              planId: null,
              status: "failed",
              result: null,
              rollbackStatus: "not_attempted",
              error: errorSummary,
            }),
          );
          if (dryRun) {
            continue;
          }
          failedIndex = index;
          failureError = errorSummary;
          break;
        }
      }

      if (dryRun) {
        const failed = reports.some((item) => item.status === "failed");
        return {
          labId: request.labId,
          deviceId: request.deviceId,
          dryRun: true,
          saveAtEnd,
          rollbackOnFailure,
          status: failed ? "dry_run_failed" : "planned",
          total: request.changes.length,
          items: reports,
          finalSaveStatus: {
            status: "skipped",
            reason: "dryRun",
          },
          rollback: {
            requested: rollbackOnFailure,
            attempted: false,
            status: "not_needed",
            items: [],
          },
        };
      }

      if (failedIndex !== null) {
        const rollback = await this.#rollbackBatch(
          applied,
          reports,
          rollbackOnFailure,
        );
        return {
          labId: request.labId,
          deviceId: request.deviceId,
          dryRun: false,
          saveAtEnd,
          rollbackOnFailure,
          status:
            rollback.status === "rolled_back"
              ? "rolled_back"
              : rollback.status === "rollback_failed"
                ? "rollback_failed"
                : "failed_partial",
          total: request.changes.length,
          failedIndex,
          error: failureError,
          items: reports.map((item) => ({
            ...item,
            rollbackStatus: batchRedactValue(item.rollbackStatus),
          })),
          finalSaveStatus: {
            status: "skipped",
            reason: "item_failure",
          },
          rollback,
        };
      }

      let finalSaveStatus: Record<string, unknown> = {
        status: "skipped",
        reason: saveAtEnd ? "no_save_required" : "saveAtEnd=false",
        saved: false,
        inSync: false,
      };
      let saveFailed = false;
      let saveError: Record<string, unknown> | null = null;
      if (saveAtEnd) {
        try {
          const saved = await this.saveDeviceConfig({
            labId: request.labId,
            deviceId: request.deviceId,
          });
          finalSaveStatus = summarizeBatchSave(saved);
          saveFailed =
            saved.status !== "verified" ||
            saved.saved !== true ||
            saved.inSync !== true;
          if (saveFailed) {
            saveError = finalSaveStatus.error as
              | Record<string, unknown>
              | null;
          }
        } catch (error) {
          saveFailed = true;
          const appError = asAppError(error);
          saveError = batchError(appError);
          finalSaveStatus = {
            status: "failed",
            saved: false,
            inSync: false,
            error: saveError,
          };
        }
      }

      if (saveFailed) {
        const rollback = await this.#rollbackBatch(
          applied,
          reports,
          rollbackOnFailure,
        );
        let recoverySave: Record<string, unknown> = {
          status: "skipped",
          reason:
            rollback.status === "rolled_back"
              ? "rollbackOnFailure=false"
              : "rollback_incomplete",
          saved: false,
          inSync: false,
        };
        if (rollback.status === "rolled_back") {
          try {
            const restored = await this.saveDeviceConfig({
              labId: request.labId,
              deviceId: request.deviceId,
            });
            recoverySave = summarizeBatchSave(restored);
          } catch (error) {
            recoverySave = {
              status: "failed",
              saved: false,
              inSync: false,
              error: batchError(asAppError(error)),
            };
          }
        }
        return {
          labId: request.labId,
          deviceId: request.deviceId,
          dryRun: false,
          saveAtEnd,
          rollbackOnFailure,
          status:
            rollback.status === "rolled_back"
              ? "rolled_back"
              : rollback.status === "rollback_failed"
                ? "rollback_failed"
                : "failed_partial",
          total: request.changes.length,
          failedIndex: "final_save",
          error: saveError,
          items: reports,
          finalSaveStatus,
          rollback: {
            ...rollback,
            startupRestore: recoverySave,
          },
        };
      }

      const completedItems = reports.map((item) => ({
        ...item,
        rollbackStatus: "not_needed",
      }));
      return {
        labId: request.labId,
        deviceId: request.deviceId,
        dryRun: false,
        saveAtEnd,
        rollbackOnFailure,
        status: saveAtEnd ? "verified" : "verified_unsaved",
        total: request.changes.length,
        saved: saveAtEnd,
        inSync: saveAtEnd,
        items: completedItems,
        finalSaveStatus,
        rollback: {
          requested: rollbackOnFailure,
          attempted: false,
          status: "not_needed",
          items: [],
        },
      };
    } finally {
      if (this.#activePlanId !== null) {
        this.#plans.delete(this.#activePlanId);
        this.#activePlanId = null;
      }
      this.#planning = false;
      this.#applyInProgress = false;
    }
  }

  #detachPreparedPlan(planId: string): StoredConfigurationPlan {
    const plan = this.#plans.get(planId);
    if (!plan) {
      throw new AppError(
        "CHANGE_PLAN_NOT_FOUND",
        "The batch planner did not retain the prepared plan.",
        { planId },
      );
    }
    this.#plans.delete(planId);
    if (this.#activePlanId === planId) {
      this.#activePlanId = null;
    }
    return plan;
  }

  async #rollbackBatch(
    applied: BatchAppliedItem[],
    reports: Array<Record<string, unknown>>,
    rollbackOnFailure: boolean,
  ): Promise<Record<string, unknown>> {
    const rollbackItems: Array<Record<string, unknown>> = [];
    if (!rollbackOnFailure) {
      for (const item of applied) {
        reports[item.index]!.rollbackStatus = "skipped";
      }
      return {
        requested: false,
        attempted: false,
        status: "skipped",
        items: rollbackItems,
      };
    }
    let attempted = 0;
    let verified = 0;
    let failed = 0;
    for (const item of [...applied].reverse()) {
      attempted += 1;
      try {
        const rollback = await item.runner.rollbackCaptured();
        const rollbackStatus = rollback.verified ? "rolled_back" : "failed";
        reports[item.index]!.rollbackStatus = rollbackStatus;
        if (rollback.verified) {
          verified += 1;
          rollbackItems.push({
            index: item.index,
            kind: item.plan.kind,
            planId: item.plan.id,
            status: rollbackStatus,
          });
        } else {
          failed += 1;
          const error = summarizeRollbackResult(rollback.result);
          reports[item.index]!.rollbackError = error;
          rollbackItems.push({
            index: item.index,
            kind: item.plan.kind,
            planId: item.plan.id,
            status: rollbackStatus,
            error,
          });
        }
      } catch (error) {
        failed += 1;
        reports[item.index]!.rollbackStatus = "failed";
        const summary = batchError(asAppError(error));
        reports[item.index]!.rollbackError = summary;
        rollbackItems.push({
          index: item.index,
          kind: item.plan.kind,
          planId: item.plan.id,
          status: "failed",
          error: summary,
        });
      }
    }
    return {
      requested: true,
      attempted: true,
      status: failed === 0 ? "rolled_back" : "rollback_failed",
      attemptedCount: attempted,
      verifiedCount: verified,
      failedCount: failed,
      items: rollbackItems,
    };
  }

  async planChange(request: VlanChangeRequest): Promise<Record<string, unknown>> {
    if (this.#applyInProgress) {
      throw new AppError(
        "CHANGE_PLAN_CONFLICT",
        "Another planned configuration change is currently being applied.",
      );
    }
    this.#pruneExpiredPlans();
    if (this.#planning || this.#activePlanId) {
      throw new AppError(
        "CHANGE_PLAN_CONFLICT",
        "A configuration plan is being prepared or is still active.",
        { planId: this.#activePlanId },
      );
    }

    this.#planning = true;
    try {
      return await this.#preparePlan(request);
    } finally {
      this.#planning = false;
    }
  }

  async #preparePlan(request: VlanChangeRequest): Promise<Record<string, unknown>> {
    const acOnlyChange =
      request.change.kind === "configure_capwap_source" ||
      request.change.kind === "configure_wlan_service" ||
      request.change.kind === "configure_wlan_ap";
    const routerOnlyChange =
      request.change.kind === "configure_nat_outbound" ||
      request.change.kind === "configure_nat_server" ||
      request.change.kind === "configure_nat_static" ||
      request.change.kind === "configure_interface_ip" ||
      request.change.kind === "configure_interface_traffic_filter";
    const aclRuleChange = request.change.kind === "configure_acl_rule";
    const acPhysicalChange =
      request.change.kind === "assign_access_vlan" ||
      request.change.kind === "allow_trunk_vlans" ||
      request.change.kind === "configure_port_isolation";
    const target = await this.#support.preparePlanningTarget(
      request.labId,
      request.device,
      request.change.kind === "configure_static_route" ||
        request.change.kind === "configure_ospf_network" ||
        request.change.kind === "configure_dhcp_pool" ||
        request.change.kind === "configure_ospf_area_auth" ||
        routerOnlyChange ||
        aclRuleChange,
      request.change.kind === "create_vlan" ||
        request.change.kind === "configure_vlanif_ip" ||
        acOnlyChange ||
        acPhysicalChange,
      !acOnlyChange && !routerOnlyChange,
    );
    if (request.change.kind === "configure_nat_outbound") {
      const planned = await planConfigureNatOutbound(
        asConfigureNatOutboundRequest(request),
        target,
        this.#support,
        this.#now,
        this.#planTtlMs,
      );
      this.#plans.set(planned.plan.id, planned.plan);
      this.#activePlanId = planned.plan.id;
      return planned.result;
    }
    if (request.change.kind === "configure_nat_server") {
      const planned = await planConfigureNatServer(
        asConfigureNatServerRequest(request),
        target,
        this.#support,
        this.#now,
        this.#planTtlMs,
      );
      this.#plans.set(planned.plan.id, planned.plan);
      this.#activePlanId = planned.plan.id;
      return planned.result;
    }
    if (request.change.kind === "configure_nat_static") {
      const planned = await planConfigureNatStatic(
        asConfigureNatStaticRequest(request),
        target,
        this.#support,
        this.#now,
        this.#planTtlMs,
      );
      this.#plans.set(planned.plan.id, planned.plan);
      this.#activePlanId = planned.plan.id;
      return planned.result;
    }
    if (request.change.kind === "configure_acl_rule") {
      const planned = await planConfigureAclRule(
        request as ConfigureAclRuleChangeRequest,
        target,
        this.#support,
        this.#now,
        this.#planTtlMs,
      );
      this.#plans.set(planned.plan.id, planned.plan);
      this.#activePlanId = planned.plan.id;
      return planned.result;
    }
    if (request.change.kind === "configure_interface_traffic_filter") {
      const planned = await planConfigureInterfaceTrafficFilter(
        request as ConfigureInterfaceTrafficFilterChangeRequest,
        target,
        this.#support,
        this.#now,
        this.#planTtlMs,
      );
      this.#plans.set(planned.plan.id, planned.plan);
      this.#activePlanId = planned.plan.id;
      return planned.result;
    }
    if (request.change.kind === "configure_interface_ip") {
      const planned = await planConfigureInterfaceIp(
        asConfigureInterfaceIpRequest(request),
        target,
        this.#support,
        this.#now,
        this.#planTtlMs,
      );
      this.#plans.set(planned.plan.id, planned.plan);
      this.#activePlanId = planned.plan.id;
      return planned.result;
    }
    if (request.change.kind === "configure_port_isolation") {
      const planned = await planConfigurePortIsolation(
        request as ConfigurePortIsolationChangeRequest,
        target,
        this.#support,
        this.#now,
        this.#planTtlMs,
      );
      this.#plans.set(planned.plan.id, planned.plan);
      this.#activePlanId = planned.plan.id;
      return planned.result;
    }
    const planned = await (request.change.kind === "assign_access_vlan"
      ? planAssignAccessVlan(
          asAssignAccessRequest(request),
          target,
          this.#support,
          this.#now,
          this.#planTtlMs,
        )
      : request.change.kind === "allow_trunk_vlans"
        ? planAllowTrunkVlans(
            asAllowTrunkRequest(request),
            target,
            this.#support,
            this.#now,
            this.#planTtlMs,
          )
        : request.change.kind === "configure_vlanif_ip"
          ? planConfigureVlanifIp(
              asConfigureVlanifIpRequest(request),
              target,
              this.#support,
              this.#now,
              this.#planTtlMs,
            )
          : request.change.kind === "configure_static_route"
            ? planConfigureStaticRoute(
                asConfigureStaticRouteRequest(request),
                target,
                this.#support,
                this.#now,
                this.#planTtlMs,
              )
            : request.change.kind === "configure_ospf_network"
              ? planConfigureOspfNetwork(
                  asConfigureOspfNetworkRequest(request),
                  target,
                  this.#support,
                  this.#now,
                  this.#planTtlMs,
                )
              : request.change.kind === "configure_ospf_area_auth"
                ? planConfigureOspfAreaAuth(
                    asConfigureOspfAreaAuthRequest(request),
                    target,
                    this.#support,
                    this.#now,
                    this.#planTtlMs,
                  )
              : request.change.kind === "configure_stp_priority"
                ? planConfigureStpPriority(
                    asConfigureStpPriorityRequest(request),
                    target,
                    this.#support,
                    this.#now,
                    this.#planTtlMs,
                  )
                : request.change.kind === "configure_dhcp_pool"
                  ? planConfigureDhcpPool(
                      asConfigureDhcpPoolRequest(request),
                      target,
                      this.#support,
                      this.#now,
                      this.#planTtlMs,
                    )
                  : request.change.kind === "configure_vrrp_group"
                    ? planConfigureVrrpGroup(
                        asConfigureVrrpGroupRequest(request),
                        target,
                        this.#support,
                        this.#now,
                        this.#planTtlMs,
                      )
                    : request.change.kind === "configure_capwap_source"
                      ? planConfigureCapwapSource(
                          asConfigureCapwapSourceRequest(request),
                          target,
                          this.#support,
                          this.#now,
                          this.#planTtlMs,
                        )
                      : request.change.kind === "configure_wlan_service"
                        ? planConfigureWlanService(
                            asConfigureWlanServiceRequest(request),
                            target,
                            this.#support,
                            this.#now,
                            this.#planTtlMs,
                          )
                      : request.change.kind === "configure_wlan_ap"
                        ? planConfigureWlanAp(
                            asConfigureWlanApRequest(request),
                            target,
                            this.#support,
                            this.#now,
                            this.#planTtlMs,
                          )
                      : planCreateVlan(
                        asCreateVlanRequest(request),
                        target,
                        this.#support,
                        this.#now,
                        this.#planTtlMs,
                      ));
    this.#plans.set(planned.plan.id, planned.plan);
    this.#activePlanId = planned.plan.id;
    return planned.result;
  }

  async applyChange(
    planId: string,
    options: { persistPolicy?: PersistPolicy } = {},
  ): Promise<Record<string, unknown>> {
    const plan = this.#plans.get(planId);
    if (!plan) {
      throw new AppError(
        "CHANGE_PLAN_NOT_FOUND",
        `Unknown configuration plan: ${planId}`,
        { planId },
      );
    }
    this.#plans.delete(planId);
    if (this.#activePlanId === planId) {
      this.#activePlanId = null;
    }
    if (this.#now().getTime() > plan.expiresAt.getTime()) {
      throw new AppError(
        "CHANGE_PLAN_EXPIRED",
        "The configuration plan has expired.",
        {
          planId,
          expiresAt: plan.expiresAt.toISOString(),
        },
      );
    }
    if (this.#applyInProgress) {
      throw new AppError(
        "CHANGE_PLAN_CONFLICT",
        "Another planned configuration change is currently being applied.",
        { planId },
      );
    }

    this.#applyInProgress = true;
    try {
      const persistPolicy = options.persistPolicy ?? "save_or_rollback";
      const runner = new ConfigurationTransactionRunner({
        ...this.#runnerOptions,
        persistPolicy,
      });
      return await this.#applyStoredPlan(plan, persistPolicy, runner);
    } finally {
      this.#applyInProgress = false;
    }
  }

  async #applyStoredPlan(
    plan: StoredConfigurationPlan,
    persistPolicy: PersistPolicy,
    runner: ConfigurationTransactionRunner,
  ): Promise<Record<string, unknown>> {
    const finish = (value: Record<string, unknown>) =>
      this.#finalizeApplyResult(value, plan, persistPolicy);
    if (plan.kind === "configure_nat_outbound") {
      return finish(await applyConfigureNatOutbound(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_nat_server") {
      return finish(await applyConfigureNatServer(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_nat_static") {
      return finish(await applyConfigureNatStatic(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_acl_rule") {
      return finish(await applyConfigureAclRule(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_interface_traffic_filter") {
      return finish(await applyConfigureInterfaceTrafficFilter(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_interface_ip") {
      return finish(await applyConfigureInterfaceIp(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_port_isolation") {
      return finish(await applyConfigurePortIsolation(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "assign_access_vlan") {
      return finish(await applyAssignAccessVlan(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "allow_trunk_vlans") {
      return finish(await applyAllowTrunkVlans(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_vlanif_ip") {
      return finish(await applyConfigureVlanifIp(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_static_route") {
      return finish(await applyConfigureStaticRoute(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_ospf_network") {
      return finish(await applyConfigureOspfNetwork(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_ospf_area_auth") {
      return finish(await applyConfigureOspfAreaAuth(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_stp_priority") {
      return finish(await applyConfigureStpPriority(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_dhcp_pool") {
      return finish(await applyConfigureDhcpPool(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_vrrp_group") {
      return finish(await applyConfigureVrrpGroup(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_capwap_source") {
      return finish(await applyConfigureCapwapSource(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_wlan_service") {
      return finish(await applyConfigureWlanService(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    if (plan.kind === "configure_wlan_ap") {
      return finish(await applyConfigureWlanAp(
        plan,
        runner,
        this.#support,
        this.#now,
      ));
    }
    return finish(
      await applyCreateVlan(plan, runner, this.#support, this.#now),
    );
  }

  #finalizeApplyResult(
    value: Record<string, unknown>,
    plan: StoredConfigurationPlan,
    persistPolicy: PersistPolicy,
  ): Record<string, unknown> {
    const transaction = value.transaction as
      | {
          persistence?: {
            policy?: PersistPolicy;
            saved?: boolean;
            inSync?: boolean;
          };
        }
      | undefined;
    const saved = transaction?.persistence?.saved === true;
    const inSync = transaction?.persistence?.inSync === true;
    return {
      ...value,
      persistPolicy,
      saved,
      inSync,
      ...(saved
        ? {}
        : {
            suggestedSave: {
              tool: "save_device_config",
              labId: plan.labId,
              deviceId: plan.deviceId,
            },
          }),
    };
  }

  #pruneExpiredPlans(): void {
    const now = this.#now().getTime();
    for (const [id, plan] of this.#plans) {
      if (now > plan.expiresAt.getTime()) {
        this.#plans.delete(id);
        if (this.#activePlanId === id) {
          this.#activePlanId = null;
        }
      }
    }
  }
}

function batchItemReport(input: {
  index: number;
  kind: string;
  planId: string | null;
  status: "planned" | "applied" | "failed";
  result: Record<string, unknown> | null;
  rollbackStatus: string;
  error?: Record<string, unknown> | null;
}): Record<string, unknown> {
  return {
    index: input.index,
    kind: input.kind,
    planId: input.planId,
    status: input.status,
    rollbackStatus: input.rollbackStatus,
    summary:
      input.result === null ? null : summarizeBatchResult(input.result),
    ...(input.error ? { error: input.error } : {}),
  };
}

function summarizeBatchResult(
  result: Record<string, unknown>,
): Record<string, unknown> {
  const transaction = result.transaction as
    | {
        status?: unknown;
        stages?: unknown;
      }
    | undefined;
  const value = {
    change: result.change ?? null,
    status: result.status ?? null,
    saved: result.saved ?? null,
    inSync: result.inSync ?? null,
    transaction:
      transaction === undefined
        ? null
        : {
            status: transaction.status ?? null,
            stages: Array.isArray(transaction.stages)
              ? transaction.stages
              : [],
          },
    forward: result.forward ?? null,
    inverse: result.inverse ?? null,
    preconditions: result.preconditions ?? null,
  };
  return batchRedactValue(value) as Record<string, unknown>;
}

function summarizeBatchSave(
  saved: Record<string, unknown>,
): Record<string, unknown> {
  return batchRedactValue({
    status: saved.status ?? null,
    saved: saved.saved ?? false,
    inSync: saved.inSync ?? false,
    attempts: saved.attempts ?? null,
    before: saved.before ?? null,
    after: saved.after ?? null,
    error: saved.error ?? null,
  }) as Record<string, unknown>;
}

function resultError(
  result: Record<string, unknown>,
): Record<string, unknown> {
  const value =
    result.error ??
    result.applyError ??
    result.saveError ??
    result.finalVerificationError ??
    result.snapshotError ??
    null;
  if (value !== null && typeof value === "object") {
    return batchRedactValue(value) as Record<string, unknown>;
  }
  return {
    code: "CHANGE_PRECONDITION_FAILED",
    message: "The batch item did not complete with verified state.",
    details: {},
  };
}

function rollbackStatusFromResult(
  result: Record<string, unknown>,
): string {
  const transaction = result.transaction as { status?: unknown } | undefined;
  if (transaction?.status === "rolled_back") {
    return "rolled_back";
  }
  if (transaction?.status === "not_committed") {
    return "not_committed";
  }
  if (transaction?.status === "saved_not_rolled_back") {
    return "saved_not_rolled_back";
  }
  if (transaction?.status === "rollback_failed") {
    return "failed";
  }
  return "not_attempted";
}

function summarizeRollbackResult(
  result: unknown,
): Record<string, unknown> {
  if (result === null || typeof result !== "object") {
    return {
      code: "CHANGE_ROLLBACK_FAILED",
      message: "The captured rollback did not report verified restoration.",
      details: {},
    };
  }
  const value = result as Record<string, unknown>;
  if (value.error !== undefined && value.error !== null) {
    return batchRedactValue(value.error) as Record<string, unknown>;
  }
  return {
    code: "CHANGE_ROLLBACK_FAILED",
    message: "The captured rollback did not verify restored state.",
    details: {
      status: value.status ?? null,
    },
  };
}

function batchError(error: AppError): Record<string, unknown> {
  return {
    code: error.code,
    message: error.message,
    details: batchRedactValue(error.details) as Record<string, unknown>,
  };
}

function batchRedactValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => batchRedactValue(entry));
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(
    value as Record<string, unknown>,
  )) {
    const normalized = key.replace(/[^A-Za-z]/g, "").toLowerCase();
    const sensitive =
      !normalized.startsWith("has") &&
      /(?:password|passphrase|passwd|pwd|secret|token|apikey|authenticationkey|sharedkey|presharedkey|cipher)$/.test(
        normalized,
      );
    output[key] = sensitive
      ? "[REDACTED]"
      : batchRedactValue(entry);
  }
  return output;
}

function asCreateVlanRequest(
  request: VlanChangeRequest,
): CreateVlanChangeRequest {
  return request as CreateVlanChangeRequest;
}

function asAssignAccessRequest(
  request: VlanChangeRequest,
): AssignAccessVlanChangeRequest {
  return request as AssignAccessVlanChangeRequest;
}

function asAllowTrunkRequest(
  request: VlanChangeRequest,
): AllowTrunkVlansChangeRequest {
  return request as AllowTrunkVlansChangeRequest;
}

function asConfigureVlanifIpRequest(
  request: VlanChangeRequest,
): ConfigureVlanifIpChangeRequest {
  return request as ConfigureVlanifIpChangeRequest;
}

function asConfigureInterfaceIpRequest(
  request: VlanChangeRequest,
): ConfigureInterfaceIpChangeRequest {
  return request as ConfigureInterfaceIpChangeRequest;
}

function asConfigureStaticRouteRequest(
  request: VlanChangeRequest,
): ConfigureStaticRouteChangeRequest {
  return request as ConfigureStaticRouteChangeRequest;
}

function asConfigureOspfNetworkRequest(
  request: VlanChangeRequest,
): ConfigureOspfNetworkChangeRequest {
  return request as ConfigureOspfNetworkChangeRequest;
}

function asConfigureOspfAreaAuthRequest(
  request: VlanChangeRequest,
): ConfigureOspfAreaAuthChangeRequest {
  return request as ConfigureOspfAreaAuthChangeRequest;
}

function asConfigureStpPriorityRequest(
  request: VlanChangeRequest,
): ConfigureStpPriorityChangeRequest {
  return request as ConfigureStpPriorityChangeRequest;
}

function asConfigureNatOutboundRequest(
  request: VlanChangeRequest,
): ConfigureNatOutboundChangeRequest {
  return request as ConfigureNatOutboundChangeRequest;
}

function asConfigureNatServerRequest(
  request: VlanChangeRequest,
): ConfigureNatServerChangeRequest {
  return request as ConfigureNatServerChangeRequest;
}

function asConfigureNatStaticRequest(
  request: VlanChangeRequest,
): ConfigureNatStaticChangeRequest {
  return request as ConfigureNatStaticChangeRequest;
}

function asConfigureDhcpPoolRequest(
  request: VlanChangeRequest,
): ConfigureDhcpPoolChangeRequest {
  return request as ConfigureDhcpPoolChangeRequest;
}

function asConfigureVrrpGroupRequest(
  request: VlanChangeRequest,
): ConfigureVrrpGroupChangeRequest {
  return request as ConfigureVrrpGroupChangeRequest;
}

function asConfigureCapwapSourceRequest(
  request: VlanChangeRequest,
): ConfigureCapwapSourceChangeRequest {
  return request as ConfigureCapwapSourceChangeRequest;
}

function asConfigureWlanServiceRequest(
  request: VlanChangeRequest,
): ConfigureWlanServiceChangeRequest {
  return request as ConfigureWlanServiceChangeRequest;
}

function asConfigureWlanApRequest(
  request: VlanChangeRequest,
): ConfigureWlanApChangeRequest {
  return request as ConfigureWlanApChangeRequest;
}
