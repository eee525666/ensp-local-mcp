import type { LabConfig, ServerConfig } from "../config.js";
import { findLab } from "../config.js";
import type {
  AclRuleObservation,
  AccessVlanObservation,
  DeviceConfigurator,
  DeviceIdentityObservation,
  IpInterfaceAddressObservation,
  InterfaceTrafficFilterObservation,
  OspfAreaAuthObservation,
  OspfConfigurationObservation,
  PortIsolationObservation,
  TrunkVlanObservation,
  VlanifIpObservation,
  VlanObservation,
  VrrpGroupObservation,
} from "../console.js";
import {
  matchesDeviceModel,
  normalizeMacAddress,
  parseDeviceModel,
} from "../console.js";
import type {
  BaseStoredConfigurationPlan,
  DeviceIdentityAssessment,
  VlanChangeRequest,
} from "../configuration-contract.js";
import {
  normalizedAccessObservation,
  normalizedAclRuleObservation,
  normalizedOspfAreaAuthObservation,
  normalizedObservation,
  normalizedPortIsolationObservation,
  normalizedTrafficFilterObservation,
  normalizedVlanifObservation,
  normalizedVrrpGroupObservation,
} from "../configuration-contract.js";
import { AppError } from "../errors.js";
import type { ProcessSnapshot } from "../runtime.js";
import type { TopologyDevice } from "../topology.js";
import { findDevice, TopologyStore } from "../topology.js";

export interface PlanningTarget {
  lab: LabConfig;
  topology: Awaited<ReturnType<TopologyStore["load"]>>;
  device: TopologyDevice;
  consolePort: number;
  identity: DeviceIdentityAssessment;
}

export interface ExecutionTarget extends PlanningTarget {}

export function hasAssignedIpv4Interface(
  interfaces: IpInterfaceAddressObservation[],
  interfaceName: string,
): boolean {
  const normalized = interfaceName.toLowerCase();
  return interfaces.some(
    (entry) => entry.interfaceName.toLowerCase() === normalized,
  );
}

export function configurationDeclaresInterface(
  runningConfiguration: string,
  interfaceName: string,
): boolean {
  const normalized = interfaceName.toLowerCase();
  return runningConfiguration
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .some((line) => {
      const match = /^\s*interface\s+(\S+)\s*$/i.exec(line);
      return match?.[1]?.toLowerCase() === normalized;
    });
}

export class ConfigurationChangeSupport {
  readonly configurator: DeviceConfigurator;
  readonly #config: ServerConfig;
  readonly #topologyStore: TopologyStore;
  readonly #observeRuntime: () => Promise<ProcessSnapshot>;

  constructor(
    config: ServerConfig,
    topologyStore: TopologyStore,
    configurator: DeviceConfigurator,
    observeRuntime: () => Promise<ProcessSnapshot>,
  ) {
    this.#config = config;
    this.#topologyStore = topologyStore;
    this.configurator = configurator;
    this.#observeRuntime = observeRuntime;
  }

  async preparePlanningTarget(
    labId: string,
    deviceName: string,
    allowRouter = false,
    allowAc = false,
    allowSwitch = true,
  ): Promise<PlanningTarget> {
    const lab = findLab(this.#config, labId);
    this.assertConfigurationLab(lab.id);
    const topology = await this.#topologyStore.load(lab);
    const device = findDevice(topology, deviceName);
    this.assertSupportedTarget(device, allowRouter, allowAc, allowSwitch);
    const consolePort = this.requireConsolePort(device);
    await this.assertRuntimeReady(consolePort);
    const identity = this.assessDeviceIdentity(
      topology.devices,
      device,
      await this.configurator.readIdentity({
        port: consolePort,
        expectedModel: device.model,
      }),
    );
    return { lab, topology, device, consolePort, identity };
  }

  async precheckPlan(
    plan: BaseStoredConfigurationPlan,
  ): Promise<ExecutionTarget> {
    const lab = findLab(this.#config, plan.labId);
    this.assertConfigurationLab(lab.id);
    const topology = await this.#topologyStore.load(lab);
    if (topology.revision !== plan.topologyRevision) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The topology revision changed after the plan was created.",
        {
          planId: plan.id,
          expectedRevision: plan.topologyRevision,
          observedRevision: topology.revision,
        },
      );
    }
    const device = topology.devices.find(
      (candidate) => candidate.id === plan.deviceId,
    );
    if (!device) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The planned device no longer exists in the topology.",
        { planId: plan.id, deviceId: plan.deviceId },
      );
    }
    const acOnlyChange =
      plan.kind === "configure_capwap_source" ||
      plan.kind === "configure_wlan_service" ||
      plan.kind === "configure_wlan_ap";
    const routerOnlyChange =
      plan.kind === "configure_nat_outbound" ||
      plan.kind === "configure_nat_server" ||
      plan.kind === "configure_nat_static" ||
      plan.kind === "configure_interface_ip" ||
      plan.kind === "configure_interface_traffic_filter";
    const aclRuleChange = plan.kind === "configure_acl_rule";
    const acPhysicalChange =
      plan.kind === "assign_access_vlan" ||
      plan.kind === "allow_trunk_vlans" ||
      plan.kind === "configure_port_isolation";
    this.assertSupportedTarget(
      device,
      plan.kind === "configure_static_route" ||
        plan.kind === "configure_ospf_network" ||
        plan.kind === "configure_dhcp_pool" ||
        plan.kind === "configure_ospf_area_auth" ||
        routerOnlyChange ||
        aclRuleChange,
      plan.kind === "create_vlan" ||
        plan.kind === "configure_vlanif_ip" ||
        acOnlyChange ||
        acPhysicalChange,
      !acOnlyChange && !routerOnlyChange,
    );
    const consolePort = this.requireConsolePort(device);
    if (
      device.name !== plan.deviceName ||
      device.model !== plan.deviceModel ||
      consolePort !== plan.consolePort
    ) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The planned device identity changed.",
        {
          planId: plan.id,
          expected: {
            id: plan.deviceId,
            name: plan.deviceName,
            model: plan.deviceModel,
            consolePort: plan.consolePort,
          },
          observed: {
            id: device.id,
            name: device.name,
            model: device.model,
            consolePort,
          },
        },
      );
    }
    const identity = this.assessDeviceIdentity(
      topology.devices,
      device,
      await this.configurator.readIdentity({
        port: consolePort,
        expectedModel: device.model,
      }),
    );
    this.assertPlanIdentity(plan, identity);
    await this.assertRuntimeReady(consolePort);
    return { lab, topology, device, consolePort, identity };
  }

  async preflightBatchTarget(
    labId: string,
    deviceId: string,
    kinds: VlanChangeRequest["change"]["kind"][],
  ): Promise<ExecutionTarget> {
    const flags = kinds.map(batchTargetFlags);
    const target = await this.preparePlanningTarget(
      labId,
      deviceId,
      flags.some((entry) => entry.allowRouter),
      flags.some((entry) => entry.allowAc),
      flags.some((entry) => entry.allowSwitch),
    );
    if (target.device.id !== deviceId) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "Batch configuration requires the exact topology deviceId.",
        { requestedDeviceId: deviceId, resolvedDeviceId: target.device.id },
      );
    }
    for (const flagsForKind of flags) {
      this.assertSupportedTarget(
        target.device,
        flagsForKind.allowRouter,
        flagsForKind.allowAc,
        flagsForKind.allowSwitch,
      );
    }
    return target;
  }

  assertAccessInterfaceCanChange(
    observation: AccessVlanObservation,
    targetVlan: number,
  ): void {
    if (!observation.exists || observation.linkType !== "access") {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        "The interface must exist and already use access mode.",
        { observation },
      );
    }
    if (observation.accessVlan === targetVlan) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        `Interface ${observation.interfaceName} already uses VLAN ${targetVlan}.`,
        { observation },
      );
    }
  }

  assertAccessObservationUnchanged(
    expected: AccessVlanObservation,
    observed: AccessVlanObservation,
    planId: string,
  ): void {
    if (
      expected.interfaceName !== observed.interfaceName ||
      expected.linkType !== observed.linkType ||
      expected.accessVlan !== observed.accessVlan ||
      expected.explicitDefaultVlan !== observed.explicitDefaultVlan
    ) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The target interface state changed after the plan was created.",
        {
          planId,
          expected: normalizedAccessObservation(expected),
          observed: normalizedAccessObservation(observed),
        },
      );
    }
  }

  assertTrunkInterfaceCanChange(
    observation: TrunkVlanObservation,
    vlanIds: number[],
    operation: "add" | "remove",
  ): void {
    if (
      !observation.exists ||
      observation.linkType !== "trunk" ||
      observation.allowsAll
    ) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        "The interface must exist and already use trunk mode with a finite allow list.",
        { observation },
      );
    }
    const noChange =
      operation === "add"
        ? vlanIds.every((vlanId) => observation.allowedVlans.includes(vlanId))
        : vlanIds.every((vlanId) => !observation.allowedVlans.includes(vlanId));
    if (noChange) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        `Interface ${observation.interfaceName} already matches the requested trunk VLAN change.`,
        { observation, operation, vlanIds },
      );
    }
  }

  assertTrunkObservationUnchanged(
    expected: TrunkVlanObservation,
    observed: TrunkVlanObservation,
    planId: string,
  ): void {
    if (
      expected.interfaceName !== observed.interfaceName ||
      expected.linkType !== observed.linkType ||
      expected.pvid !== observed.pvid ||
      expected.allowsAll !== observed.allowsAll ||
      !sameNumberArray(expected.allowedVlans, observed.allowedVlans)
    ) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The target trunk interface state changed after the plan was created.",
        {
          planId,
          expected: expected,
          observed: observed,
        },
      );
    }
  }

  assertPortIsolationCanChange(
    observation: PortIsolationObservation,
  ): void {
    if (!observation.exists) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        "The port-isolation target interface does not exist.",
        { observation: normalizedPortIsolationObservation(observation) },
      );
    }
    if (observation.enabled) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        `Interface ${observation.interfaceName} already has port isolation enabled.`,
        { observation: normalizedPortIsolationObservation(observation) },
      );
    }
  }

  assertPortIsolationObservationUnchanged(
    expected: PortIsolationObservation,
    observed: PortIsolationObservation,
    planId: string,
  ): void {
    if (
      expected.interfaceName !== observed.interfaceName ||
      expected.exists !== observed.exists ||
      expected.enabled !== observed.enabled ||
      expected.groupId !== observed.groupId
    ) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The target port-isolation state changed after the plan was created.",
        {
          planId,
          expected: normalizedPortIsolationObservation(expected),
          observed: normalizedPortIsolationObservation(observed),
        },
      );
    }
  }

  assertAclRuleCanChange(
    observation: AclRuleObservation,
    operation: "add" | "remove",
  ): void {
    if (operation === "add" && observation.sequenceExists) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        `ACL ${observation.aclNumber} already has sequence ${observation.ruleId}.`,
        { observation: normalizedAclRuleObservation(observation) },
      );
    }
    if (operation === "remove" && !observation.exists) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The exact ACL rule does not exist.",
        { observation: normalizedAclRuleObservation(observation) },
      );
    }
  }

  assertAclRuleObservationUnchanged(
    expected: AclRuleObservation,
    observed: AclRuleObservation,
    planId: string,
  ): void {
    if (
      expected.aclExists !== observed.aclExists ||
      expected.sequenceExists !== observed.sequenceExists ||
      expected.ruleCount !== observed.ruleCount ||
      JSON.stringify(expected.rule) !== JSON.stringify(observed.rule)
    ) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The target ACL rule state changed after the plan was created.",
        {
          planId,
          expected: normalizedAclRuleObservation(expected),
          observed: normalizedAclRuleObservation(observed),
        },
      );
    }
  }

  assertTrafficFilterCanChange(
    observation: InterfaceTrafficFilterObservation,
    operation: "set" | "remove",
    aclNumber: number,
  ): void {
    if (!observation.exists) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        "The traffic-filter target interface does not exist.",
        { observation: normalizedTrafficFilterObservation(observation) },
      );
    }
    if (operation === "set" && observation.aclNumber !== null) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        `Interface ${observation.interfaceName} already has a ${observation.direction} traffic-filter.`,
        { observation: normalizedTrafficFilterObservation(observation) },
      );
    }
    if (operation === "remove" && observation.aclNumber !== aclNumber) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The exact interface traffic-filter binding does not exist.",
        {
          observation: normalizedTrafficFilterObservation(observation),
          aclNumber,
        },
      );
    }
  }

  assertTrafficFilterObservationUnchanged(
    expected: InterfaceTrafficFilterObservation,
    observed: InterfaceTrafficFilterObservation,
    planId: string,
  ): void {
    if (
      expected.interfaceName !== observed.interfaceName ||
      expected.exists !== observed.exists ||
      expected.direction !== observed.direction ||
      expected.aclNumber !== observed.aclNumber
    ) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The target interface traffic-filter state changed after the plan was created.",
        {
          planId,
          expected: normalizedTrafficFilterObservation(expected),
          observed: normalizedTrafficFilterObservation(observed),
        },
      );
    }
  }

  assertObservationUnchanged(
    expected: VlanObservation,
    observed: VlanObservation,
    planId: string,
  ): void {
    if (
      expected.vlanId !== observed.vlanId ||
      expected.exists !== observed.exists ||
      expected.description !== observed.description
    ) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The target VLAN state changed after the plan was created.",
        {
          planId,
          expected: normalizedObservation(expected),
          observed: normalizedObservation(observed),
        },
      );
    }
  }

  assertVlanifCanConfigure(
    observation: VlanifIpObservation,
    vlanId: number,
  ): void {
    if (observation.exists && observation.ipAddress !== null) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        `Vlanif${vlanId} already has an IPv4 address and will not be overwritten.`,
        { observation },
      );
    }
  }

  assertVlanifObservationUnchanged(
    expected: VlanifIpObservation,
    observed: VlanifIpObservation,
    planId: string,
  ): void {
    if (
      expected.interfaceName !== observed.interfaceName ||
      expected.exists !== observed.exists ||
      expected.ipAddress !== observed.ipAddress ||
      expected.prefixLength !== observed.prefixLength
    ) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The target Vlanif state changed after the plan was created.",
        {
          planId,
          expected: normalizedVlanifObservation(expected),
          observed: normalizedVlanifObservation(observed),
        },
      );
    }
  }

  assertVrrpGroupCanChange(
    observation: VrrpGroupObservation,
    operation: "create" | "remove",
  ): void {
    if (operation === "create" && observation.exists) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        `VRRP group ${observation.vrid} already exists on ${observation.interfaceName}.`,
        { observation: normalizedVrrpGroupObservation(observation) },
      );
    }
    if (operation === "remove" && !observation.exists) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        `VRRP group ${observation.vrid} does not exist on ${observation.interfaceName}.`,
        { observation: normalizedVrrpGroupObservation(observation) },
      );
    }
  }

  assertVrrpGroupObservationUnchanged(
    expected: VrrpGroupObservation,
    observed: VrrpGroupObservation,
    planId: string,
  ): void {
    if (
      expected.interfaceName !== observed.interfaceName ||
      expected.vrid !== observed.vrid ||
      expected.exists !== observed.exists ||
      expected.virtualIp !== observed.virtualIp ||
      expected.priority !== observed.priority ||
      expected.explicitPriority !== observed.explicitPriority
    ) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The target VRRP group state changed after the plan was created.",
        {
          planId,
          expected: normalizedVrrpGroupObservation(expected),
          observed: normalizedVrrpGroupObservation(observed),
        },
      );
    }
  }

  assertOspfProcessExists(
    configuration: OspfConfigurationObservation,
    processId: number,
  ): void {
    if (!configuration.processIds.includes(processId)) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        `OSPF process ${processId} must already exist.`,
        {
          processId,
          processIds: [...configuration.processIds],
        },
      );
    }
  }

  assertOspfAreaAuthCanSet(
    observation: OspfAreaAuthObservation | null,
  ): void {
    if (observation !== null) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The OSPF area already has authentication configured.",
        { observation: normalizedOspfAreaAuthObservation(observation) },
      );
    }
  }

  assertOspfAreaAuthCanRemove(
    observation: OspfAreaAuthObservation | null,
  ): void {
    if (observation === null) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The OSPF area does not have authentication configured.",
      );
    }
  }

  assertOspfAreaAuthObservationUnchanged(
    expected: OspfAreaAuthObservation | null,
    observed: OspfAreaAuthObservation | null,
    planId: string,
  ): void {
    const expectedKey = expected
      ? `${expected.processId}:${expected.areaId}:${expected.authMode}:${expected.keyId}:${expected.hasCipher}`
      : "";
    const observedKey = observed
      ? `${observed.processId}:${observed.areaId}:${observed.authMode}:${observed.keyId}:${observed.hasCipher}`
      : "";
    if (expectedKey !== observedKey) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The target OSPF area authentication state changed after the plan was created.",
        {
          planId,
          expected: normalizedOspfAreaAuthObservation(expected),
          observed: normalizedOspfAreaAuthObservation(observed),
        },
      );
    }
  }

  private assertConfigurationLab(labId: string): void {
    const lab = findLab(this.#config, labId);
    if (!lab.capabilities.configuration) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        `Configuration writes are disabled for ${lab.id}.`,
        { labId: lab.id },
      );
    }
    if (!lab.capabilities.liveRead || !lab.capabilities.lifecycle) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        "Configuration writes require both live-read and lifecycle capabilities.",
        {
          labId: lab.id,
          liveRead: lab.capabilities.liveRead,
          lifecycle: lab.capabilities.lifecycle,
        },
      );
    }
  }

  private assertSupportedTarget(
    device: TopologyDevice,
    allowRouter: boolean,
    allowAc: boolean,
    allowSwitch: boolean,
  ): void {
    const isSwitch = allowSwitch && /^S\d+/i.test(device.model);
    // eNSP may save AR routers under the generic topology model "Router";
    // the console model check revalidates the live device as an AR series.
    const isRouter =
      allowRouter && /^(?:AR\d+|Router)$/i.test(device.model);
    const isAc = allowAc && /^AC\d+/i.test(device.model);
    if (!isSwitch && !isRouter && !isAc) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        allowRouter || allowAc
          ? "The fixed adapter does not support this device model for the requested change."
          : "The initial configuration adapter only supports Huawei S-series switches.",
        {
          deviceId: device.id,
          deviceName: device.name,
          model: device.model,
        },
      );
    }
  }

  private requireConsolePort(device: TopologyDevice): number {
    if (device.consolePort === null) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        `Device ${device.name} does not declare a console port.`,
        { deviceId: device.id, model: device.model },
      );
    }
    return device.consolePort;
  }

  private assessDeviceIdentity(
    devices: TopologyDevice[],
    device: TopologyDevice,
    observed: DeviceIdentityObservation,
  ): DeviceIdentityAssessment {
    const topologySystemMac = normalizeMacAddress(device.systemMac);
    const observedSystemMac = normalizeMacAddress(observed.systemMac);
    const topologyModel = device.model;
    const liveModel =
      observed.liveModel ??
      (observed.versionText
        ? parseDeviceModel(observed.versionText)
        : null);
    const modelComparison =
      observed.versionText && observed.versionText.trim().length > 0
        ? matchesDeviceModel(observed.versionText, topologyModel)
          ? "matched"
          : "model_drift"
        : "unverified";
    const matchingTopologyDevices = topologySystemMac
      ? devices.filter(
          (candidate) =>
            normalizeMacAddress(candidate.systemMac) === topologySystemMac,
        )
      : [];
    const macComparison =
      topologySystemMac === null || observedSystemMac === null
        ? "unverified"
        : topologySystemMac === observedSystemMac
          ? matchingTopologyDevices.length === 1
            ? "matched"
            : "ambiguous"
          : "mismatch";
    if (
      modelComparison === "model_drift" ||
      macComparison === "mismatch"
    ) {
      throw new AppError(
        "DEVICE_IDENTITY_MISMATCH",
        "The live device identity does not match the registered topology device.",
        {
          deviceId: device.id,
          deviceName: device.name,
          topologyModel,
          liveModel,
          modelComparison,
          topologySystemMac,
          observedSystemMac,
          liveSystemMac: observedSystemMac,
          macComparison,
          sysname: observed.sysname,
          esn: observed.esn,
          guidance:
            "Compare the live model, system MAC, and sysname with the registered topology device. Review or resynchronize the .topo file manually; this tool never changes it.",
        },
      );
    }

    const fingerprintVerified =
      topologySystemMac !== null &&
      observedSystemMac === topologySystemMac &&
      macComparison === "matched";
    return {
      device: fingerprintVerified ? "fingerprint_verified" : "model_verified",
      lab: "unverified",
      sysname: observed.sysname,
      esn: observed.esn,
      topologyModel,
      liveModel,
      modelComparison,
      macComparison,
      topologySystemMac,
      observedSystemMac,
      evidence: observed.evidence,
    };
  }

  private assertPlanIdentity(
    plan: BaseStoredConfigurationPlan,
    observed: DeviceIdentityAssessment,
  ): void {
    if (
      plan.identity.device === "fingerprint_verified" &&
      observed.device !== "fingerprint_verified"
    ) {
      throw new AppError(
        "CHANGE_PRECONDITION_FAILED",
        "The planned device fingerprint could not be reverified.",
        {
          planId: plan.id,
          expectedIdentity: plan.identity,
          observedIdentity: observed,
        },
      );
    }
  }

  private async assertRuntimeReady(consolePort: number): Promise<void> {
    const snapshot = await this.#observeRuntime();
    if (snapshot.enspProcesses.length === 0) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        "No eNSP client process is visible; configuration writes require a running lab.",
        { consolePort },
      );
    }
    if (!snapshot.listeners.some((listener) => listener.localPort === consolePort)) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        `The planned device console port ${consolePort} is not listening.`,
        { consolePort },
      );
    }
  }
}

function sameNumberArray(left: number[], right: number[]): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function batchTargetFlags(
  kind: VlanChangeRequest["change"]["kind"],
): {
  allowRouter: boolean;
  allowAc: boolean;
  allowSwitch: boolean;
} {
  if (
    kind === "configure_capwap_source" ||
    kind === "configure_wlan_service" ||
    kind === "configure_wlan_ap"
  ) {
    return { allowRouter: false, allowAc: true, allowSwitch: false };
  }
  if (
    kind === "configure_nat_outbound" ||
    kind === "configure_nat_server" ||
    kind === "configure_nat_static" ||
    kind === "configure_interface_ip" ||
    kind === "configure_interface_traffic_filter"
  ) {
    return { allowRouter: true, allowAc: false, allowSwitch: false };
  }
  if (
    kind === "assign_access_vlan" ||
    kind === "allow_trunk_vlans" ||
    kind === "configure_port_isolation" ||
    kind === "create_vlan" ||
    kind === "configure_vlanif_ip"
  ) {
    return { allowRouter: false, allowAc: true, allowSwitch: true };
  }
  if (
    kind === "configure_static_route" ||
    kind === "configure_ospf_network" ||
    kind === "configure_ospf_area_auth" ||
    kind === "configure_dhcp_pool" ||
    kind === "configure_acl_rule"
  ) {
    return { allowRouter: true, allowAc: false, allowSwitch: true };
  }
  return { allowRouter: false, allowAc: false, allowSwitch: true };
}
