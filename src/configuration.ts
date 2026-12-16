import type { ServerConfig } from "./config.js";
import {
  DEFAULT_PLAN_TTL_MS,
  type AllowTrunkVlansChangeRequest,
  type AssignAccessVlanChangeRequest,
  type ConfigurePortIsolationChangeRequest,
  type ConfigureVlanifIpChangeRequest,
  type ConfigureInterfaceIpChangeRequest,
  type ConfigureStaticRouteChangeRequest,
  type ConfigureOspfNetworkChangeRequest,
  type ConfigureOspfAreaAuthChangeRequest,
  type ConfigureStpPriorityChangeRequest,
  type ConfigureNatOutboundChangeRequest,
  type ConfigureNatServerChangeRequest,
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
  type VlanChangeRequest,
} from "./configuration-contract.js";
import {
  normalizedSaveStatus,
} from "./configuration-contract.js";
import type { ConfigurationSnapshotWriter } from "./configuration-snapshot.js";
import type { ConfigurationTransactionJournal } from "./configuration-journal.js";
import type { ConfigurationTransactionRunnerOptions } from "./configuration-transaction-runner.js";
import { ConfigurationTransactionRunner } from "./configuration-transaction-runner.js";
import type { DeviceConfigurator } from "./console.js";
import { AppError } from "./errors.js";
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
    } finally {
      this.#applyInProgress = false;
    }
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
