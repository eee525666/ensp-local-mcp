import type {
  AclRuleObservation,
  AclRuleTarget,
  AccessVlanObservation,
  CapwapSourceObservation,
  DeviceIdentityObservation,
  DhcpPoolDefinition,
  DhcpPoolObservation,
  DhcpPoolUsageObservation,
  IpInterfaceAddressObservation,
  InterfaceTrafficFilterObservation,
  NatAclEntry,
  NatAddressGroupEntry,
  NatOutboundObservation,
  NatServerObservation,
  NatStaticObservation,
  OspfAreaAuthObservation,
  OspfNetworkObservation,
  OspfNetworkTarget,
  PortIsolationObservation,
  SaveStatusObservation,
  StpPriorityObservation,
  StaticRouteObservation,
  StaticRouteTarget,
  TrunkVlanObservation,
  TrafficFilterDirection,
  VlanifIpObservation,
  VlanObservation,
  VrrpGroupObservation,
  WlanApConfigObservation,
  WlanServiceObservation,
} from "./console.js";

export const DEFAULT_PLAN_TTL_MS = 5 * 60 * 1000;

export interface CreateVlanChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "create_vlan";
    vlanId: number;
    description: string;
  };
}

export interface AssignAccessVlanChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "assign_access_vlan";
    interfaceName: string;
    vlanId: number;
  };
}

export interface AllowTrunkVlansChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "allow_trunk_vlans";
    interfaceName: string;
    operation: "add" | "remove";
    vlanIds: number[];
  };
}

export interface ConfigurePortIsolationChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "configure_port_isolation";
    interfaceName: string;
    groupId: number;
  };
}

export type PersistPolicy = "save_or_rollback" | "apply_without_save";

export interface SaveDeviceConfigRequest {
  labId: string;
  deviceId: string;
}

export interface ConfigureVlanifIpChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "configure_vlanif_ip";
    vlanId: number;
    ipAddress: string;
    prefixLength: number;
  };
}

export interface ConfigureInterfaceIpChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "configure_interface_ip";
    interfaceName: string;
    ipAddress: string;
    prefixLength: number;
  };
}

export interface ConfigureStaticRouteChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "configure_static_route";
    operation: "add" | "remove";
    destination: string;
    prefixLength: number;
    nextHop: string;
    preference?: number | undefined;
  };
}

export interface ConfigureOspfNetworkChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "configure_ospf_network";
    operation: "add" | "remove";
    processId: number;
    areaId: string | number;
    network: string;
    prefixLength: number;
  };
}

export interface ConfigureOspfAreaAuthChangeRequest {
  labId: string;
  device: string;
  change:
    | {
        kind: "configure_ospf_area_auth";
        operation: "set";
        processId: number;
        areaId: string | number;
        mode: "md5" | "hmac-md5" | "simple";
        password: string;
        keyId?: number | undefined;
      }
    | {
        kind: "configure_ospf_area_auth";
        operation: "remove";
        processId: number;
        areaId: string | number;
      };
}

export interface ConfigureStpPriorityChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "configure_stp_priority";
    priority: number;
  };
}

export type ConfigureNatOutboundChange =
  | {
      kind: "configure_nat_outbound";
      operation: "set";
      interfaceName: string;
      aclNumber: number;
      mode: "easy_ip" | "address_group";
      sourceNetworks?: { network: string; prefixLength: number }[] | undefined;
      addressGroupId?: number | undefined;
      startIp?: string | undefined;
      endIp?: string | undefined;
      noPat?: boolean | undefined;
    }
  | {
      kind: "configure_nat_outbound";
      operation: "remove";
      interfaceName: string;
      aclNumber: number;
      mode: "easy_ip" | "address_group";
      addressGroupId?: number | undefined;
      noPat?: boolean | undefined;
    };

export interface ConfigureNatOutboundChangeRequest {
  labId: string;
  device: string;
  change: ConfigureNatOutboundChange;
}

export interface ConfigureNatServerChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "configure_nat_server";
    operation: "add" | "remove";
    interfaceName: string;
    protocol: "tcp" | "udp";
    globalIp: "current-interface" | string;
    globalPort: number;
    insideIp: string;
    insidePort: number;
  };
}

export interface ConfigureNatStaticChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "configure_nat_static";
    operation: "add" | "remove";
    interfaceName: string;
    globalIp: string;
    insideIp: string;
    netmask?: string | undefined;
  };
}

export interface ConfigureAclRuleChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "configure_acl_rule";
    operation: "add" | "remove";
    target: AclRuleTarget;
  };
}

export interface ConfigureInterfaceTrafficFilterChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "configure_interface_traffic_filter";
    operation: "set" | "remove";
    interfaceName: string;
    direction: TrafficFilterDirection;
    aclNumber: number;
  };
}

export type ConfigureDhcpPoolChange =
  | {
      kind: "configure_dhcp_pool";
      operation: "create";
      poolName: string;
      network: string;
      prefixLength: number;
      gateway: string;
      dnsList?: string[] | undefined;
      option43IpList?: string[] | undefined;
    }
  | {
      kind: "configure_dhcp_pool";
      operation: "remove";
      poolName: string;
    };

export interface ConfigureDhcpPoolChangeRequest {
  labId: string;
  device: string;
  change: ConfigureDhcpPoolChange;
}

export interface ConfigureCapwapSourceChangeRequest {
  labId: string;
  device: string;
  change: {
    kind: "configure_capwap_source";
    operation: "set" | "remove";
    vlanId: number;
  };
}

export type ConfigureWlanServiceChange =
  | {
      kind: "configure_wlan_service";
      operation: "create";
      profileName: string;
      apGroup: string;
      wlanId: number;
      radio?: 0 | 1 | "all" | undefined;
      ssid: string;
      serviceVlanId: number;
      forwardMode?: "direct-forward" | "tunnel" | undefined;
      securityMode: "wpa2-psk-aes" | "open";
      passphrase?: string | undefined;
    }
  | {
      kind: "configure_wlan_service";
      operation: "remove";
      profileName: string;
      apGroup: string;
      wlanId: number;
      radio?: 0 | 1 | "all" | undefined;
    };

export interface ConfigureWlanServiceChangeRequest {
  labId: string;
  device: string;
  change: ConfigureWlanServiceChange;
}

export type ConfigureWlanApChange =
  | {
      kind: "configure_wlan_ap";
      operation: "register";
      apId: number;
      apMac: string;
      apName: string;
      apGroup: string;
    }
  | {
      kind: "configure_wlan_ap";
      operation: "remove";
      apId: number;
    };

export interface ConfigureWlanApChangeRequest {
  labId: string;
  device: string;
  change: ConfigureWlanApChange;
}

export interface ConfigureVrrpGroupChangeRequest {
  labId: string;
  device: string;
  change:
    | {
        kind: "configure_vrrp_group";
        operation: "create";
        vlanId: number;
        vrid: number;
        virtualIp: string;
        priority?: number | undefined;
      }
    | {
        kind: "configure_vrrp_group";
        operation: "remove";
        vlanId: number;
        vrid: number;
      };
}

export interface VlanChangeRequest {
  labId: string;
  device: string;
  change:
    | CreateVlanChangeRequest["change"]
    | AssignAccessVlanChangeRequest["change"]
    | AllowTrunkVlansChangeRequest["change"]
    | ConfigurePortIsolationChangeRequest["change"]
    | ConfigureVlanifIpChangeRequest["change"]
    | ConfigureInterfaceIpChangeRequest["change"]
    | ConfigureStaticRouteChangeRequest["change"]
    | ConfigureOspfNetworkChangeRequest["change"]
    | ConfigureOspfAreaAuthChangeRequest["change"]
    | ConfigureStpPriorityChangeRequest["change"]
    | ConfigureNatOutboundChangeRequest["change"]
    | ConfigureNatServerChangeRequest["change"]
    | ConfigureNatStaticChangeRequest["change"]
    | ConfigureAclRuleChangeRequest["change"]
    | ConfigureInterfaceTrafficFilterChangeRequest["change"]
    | ConfigureDhcpPoolChangeRequest["change"]
    | ConfigureVrrpGroupChangeRequest["change"]
    | ConfigureCapwapSourceChangeRequest["change"]
    | ConfigureWlanServiceChangeRequest["change"]
    | ConfigureWlanApChangeRequest["change"];
}

export interface BatchPlanAndApplyRequest {
  labId: string;
  deviceId: string;
  changes: VlanChangeRequest["change"][];
  dryRun?: boolean | undefined;
  saveAtEnd?: boolean | undefined;
  rollbackOnFailure?: boolean | undefined;
}

export interface BaseStoredConfigurationPlan {
  id: string;
  kind: string;
  labId: string;
  topologyRevision: string;
  deviceId: string;
  deviceName: string;
  deviceModel: string;
  consolePort: number;
  identity: DeviceIdentityAssessment;
  createdAt: Date;
  expiresAt: Date;
}

export interface StoredVlanPlan extends BaseStoredConfigurationPlan {
  kind: "create_vlan";
  vlanId: number;
  description: string;
  before: VlanObservation;
}

export interface StoredAccessVlanPlan extends BaseStoredConfigurationPlan {
  kind: "assign_access_vlan";
  interfaceName: string;
  vlanId: number;
  beforeVlan: VlanObservation;
  beforeInterface: AccessVlanObservation;
}

export interface StoredTrunkVlanPlan extends BaseStoredConfigurationPlan {
  kind: "allow_trunk_vlans";
  interfaceName: string;
  operation: "add" | "remove";
  vlanIds: number[];
  beforeInterface: TrunkVlanObservation;
  beforeTargetVlans: VlanObservation[];
}

export interface StoredPortIsolationPlan extends BaseStoredConfigurationPlan {
  kind: "configure_port_isolation";
  interfaceName: string;
  groupId: number;
  beforeInterface: PortIsolationObservation;
}

export interface StoredVlanifIpPlan extends BaseStoredConfigurationPlan {
  kind: "configure_vlanif_ip";
  vlanId: number;
  ipAddress: string;
  prefixLength: number;
  subnetMask: string;
  beforeVlan: VlanObservation;
  beforeInterface: VlanifIpObservation;
  beforeSavedInterface: VlanifIpObservation;
  beforeIpInterfaces: IpInterfaceAddressObservation[];
}

export interface StoredInterfaceIpPlan extends BaseStoredConfigurationPlan {
  kind: "configure_interface_ip";
  interfaceName: string;
  ipAddress: string;
  prefixLength: number;
  subnetMask: string;
  beforeInterface: VlanifIpObservation;
  beforeSavedInterface: VlanifIpObservation;
  beforeIpInterfaces: IpInterfaceAddressObservation[];
}

export interface StoredStaticRoutePlan
  extends BaseStoredConfigurationPlan,
    StaticRouteTarget {
  kind: "configure_static_route";
  operation: "add" | "remove";
  subnetMask: string;
  effectivePreference: number;
  beforeRoute: StaticRouteObservation;
  beforeConflictingRoutes: StaticRouteObservation[];
}

export interface StoredOspfNetworkPlan
  extends BaseStoredConfigurationPlan,
    OspfNetworkTarget {
  kind: "configure_ospf_network";
  operation: "add" | "remove";
  wildcard: string;
  beforeNetwork: OspfNetworkObservation;
  beforeProcessExists: boolean;
}

export interface StoredOspfAreaAuthPlan
  extends BaseStoredConfigurationPlan {
  kind: "configure_ospf_area_auth";
  operation: "set" | "remove";
  processId: number;
  areaId: string;
  mode: "md5" | "hmac-md5" | "simple";
  keyId: number | null;
  password: string;
  beforeAuthentication: OspfAreaAuthObservation | null;
  beforeSavedAuthentication: OspfAreaAuthObservation | null;
  beforeProcessExists: boolean;
}

export interface StoredStpPriorityPlan extends BaseStoredConfigurationPlan {
  kind: "configure_stp_priority";
  priority: number;
  beforePriority: StpPriorityObservation;
  beforeSavedPriority: StpPriorityObservation;
}

export interface StoredNatOutboundPlan extends BaseStoredConfigurationPlan {
  kind: "configure_nat_outbound";
  operation: "set" | "remove";
  interfaceName: string;
  aclNumber: number;
  mode: "easy_ip" | "address_group";
  sourceNetworks: { network: string; prefixLength: number }[];
  addressGroupId: number | null;
  startIp: string | null;
  endIp: string | null;
  noPat: boolean;
  before: NatOutboundObservation;
  beforeSaved: NatOutboundObservation;
  beforeAcl: NatAclEntry | null;
  beforeAddressGroup: NatAddressGroupEntry | null;
}

export interface StoredNatServerPlan extends BaseStoredConfigurationPlan {
  kind: "configure_nat_server";
  operation: "add" | "remove";
  interfaceName: string;
  protocol: "tcp" | "udp";
  globalIp: "current-interface" | string;
  globalPort: number;
  insideIp: string;
  insidePort: number;
  before: NatServerObservation;
  beforeSaved: NatServerObservation;
}

export interface StoredNatStaticPlan extends BaseStoredConfigurationPlan {
  kind: "configure_nat_static";
  operation: "add" | "remove";
  interfaceName: string;
  globalIp: string;
  insideIp: string;
  netmask: string;
  before: NatStaticObservation;
  beforeSaved: NatStaticObservation;
}

export interface StoredAclRulePlan extends BaseStoredConfigurationPlan {
  kind: "configure_acl_rule";
  operation: "add" | "remove";
  target: AclRuleTarget;
  before: AclRuleObservation;
  beforeSaved: AclRuleObservation;
}

export interface StoredInterfaceTrafficFilterPlan
  extends BaseStoredConfigurationPlan {
  kind: "configure_interface_traffic_filter";
  operation: "set" | "remove";
  interfaceName: string;
  direction: TrafficFilterDirection;
  aclNumber: number;
  before: InterfaceTrafficFilterObservation;
  beforeSaved: InterfaceTrafficFilterObservation;
}

export interface StoredDhcpPoolPlan extends BaseStoredConfigurationPlan {
  kind: "configure_dhcp_pool";
  operation: "create" | "remove";
  poolName: string;
  desiredPool: DhcpPoolDefinition | null;
  before: DhcpPoolObservation;
  beforeSaved: DhcpPoolObservation;
  beforeUsage: DhcpPoolUsageObservation;
}

export interface StoredCapwapSourcePlan extends BaseStoredConfigurationPlan {
  kind: "configure_capwap_source";
  operation: "set" | "remove";
  vlanId: number;
  beforeVlan: VlanObservation;
  beforeVlanif: VlanifIpObservation;
  beforeSavedVlanif: VlanifIpObservation;
  beforeSource: CapwapSourceObservation;
  beforeSavedSource: CapwapSourceObservation;
}

export interface StoredWlanServicePlan extends BaseStoredConfigurationPlan {
  kind: "configure_wlan_service";
  operation: "create" | "remove";
  profileName: string;
  apGroup: string;
  wlanId: number;
  radio: 0 | 1 | "all";
  ssid: string | null;
  serviceVlanId: number | null;
  forwardMode: "direct-forward" | "tunnel";
  securityMode: "wpa2-psk-aes" | "open" | null;
  passphrase: string;
  before: WlanServiceObservation;
  beforeSaved: WlanServiceObservation;
}

export interface StoredWlanApPlan extends BaseStoredConfigurationPlan {
  kind: "configure_wlan_ap";
  operation: "register" | "remove";
  apId: number;
  apMac: string | null;
  apName: string | null;
  apGroup: string | null;
  before: WlanApConfigObservation;
  beforeSaved: WlanApConfigObservation;
}

export interface StoredVrrpGroupPlan extends BaseStoredConfigurationPlan {
  kind: "configure_vrrp_group";
  operation: "create" | "remove";
  vlanId: number;
  vrid: number;
  virtualIp: string | null;
  priority: number;
  explicitPriority: boolean;
  beforeVlan: VlanObservation;
  beforeVlanif: VlanifIpObservation;
  beforeSavedVlanif: VlanifIpObservation;
  beforeGroup: VrrpGroupObservation;
  beforeSavedGroup: VrrpGroupObservation;
}

export type StoredConfigurationPlan =
  | StoredVlanPlan
  | StoredAccessVlanPlan
  | StoredTrunkVlanPlan
  | StoredPortIsolationPlan
  | StoredVlanifIpPlan
  | StoredInterfaceIpPlan
  | StoredStaticRoutePlan
  | StoredOspfNetworkPlan
  | StoredOspfAreaAuthPlan
  | StoredStpPriorityPlan
  | StoredNatOutboundPlan
  | StoredNatServerPlan
  | StoredNatStaticPlan
  | StoredAclRulePlan
  | StoredInterfaceTrafficFilterPlan
  | StoredDhcpPoolPlan
  | StoredVrrpGroupPlan
  | StoredCapwapSourcePlan
  | StoredWlanServicePlan
  | StoredWlanApPlan;

export interface DeviceIdentityAssessment {
  device: "fingerprint_verified" | "model_verified";
  lab: "unverified";
  sysname: string | null;
  esn: string | null;
  topologyModel?: string;
  liveModel?: string | null;
  modelComparison?: "matched" | "model_drift" | "unverified";
  macComparison?: "matched" | "mismatch" | "ambiguous" | "unverified";
  topologySystemMac: string | null;
  observedSystemMac: string | null;
  evidence: DeviceIdentityObservation["evidence"];
}

export type TransactionStageName =
  | "precheck"
  | "snapshot"
  | "apply"
  | "readback"
  | "save"
  | "final_verify";

export type TransactionStageStatus = "succeeded" | "failed" | "skipped";

export type TransactionStatus =
  | "committed"
  | "not_committed"
  | "rolled_back"
  | "rollback_failed"
  | "saved_not_rolled_back";

export interface TransactionStage {
  stage: TransactionStageName;
  status: TransactionStageStatus;
  observedAt: string;
  details?: Record<string, unknown>;
}

export interface OperationError {
  code: string;
  message: string;
  details: Record<string, unknown>;
}

export function normalizedObservation(observation: VlanObservation) {
  return {
    vlanId: observation.vlanId,
    exists: observation.exists,
    description: observation.description,
  };
}

export function normalizedSavedObservation(observation: {
  vlanId: number;
  exists: boolean;
  description: string | null;
}) {
  return {
    vlanId: observation.vlanId,
    exists: observation.exists,
    description: observation.description,
  };
}

export function normalizedAccessObservation(observation: AccessVlanObservation) {
  return {
    interfaceName: observation.interfaceName,
    exists: observation.exists,
    linkType: observation.linkType,
    accessVlan: observation.accessVlan,
    explicitDefaultVlan: observation.explicitDefaultVlan,
  };
}

export function normalizedTrunkObservation(observation: TrunkVlanObservation) {
  return {
    interfaceName: observation.interfaceName,
    exists: observation.exists,
    linkType: observation.linkType,
    pvid: observation.pvid,
    allowedVlans: [...observation.allowedVlans],
    allowsAll: observation.allowsAll,
    explicitAllowedConfig: observation.explicitAllowedConfig,
  };
}

export function normalizedPortIsolationObservation(
  observation: PortIsolationObservation,
) {
  return {
    interfaceName: observation.interfaceName,
    exists: observation.exists,
    enabled: observation.enabled,
    groupId: observation.groupId,
  };
}

export function normalizedAclRuleTarget(target: AclRuleTarget) {
  return {
    aclNumber: target.aclNumber,
    ruleId: target.ruleId,
    action: target.action,
    protocol: target.protocol,
    source: {
      type: target.source.type,
      network: target.source.network,
      prefixLength: target.source.prefixLength,
    },
    destination:
      target.destination === null
        ? null
        : {
            type: target.destination.type,
            network: target.destination.network,
            prefixLength: target.destination.prefixLength,
          },
    icmpType: target.icmpType,
    destinationPort: target.destinationPort ?? null,
  };
}

export function normalizedAclRuleObservation(
  observation: AclRuleObservation,
) {
  return {
    ...normalizedAclRuleTarget(observation),
    aclExists: observation.aclExists,
    sequenceExists: observation.sequenceExists,
    exists: observation.exists,
    rule: observation.rule === null
      ? null
      : {
          sequence: observation.rule.sequence,
          advanced: observation.rule.advanced,
          action: observation.rule.action,
          protocol: observation.rule.protocol,
          sourceNetwork: observation.rule.sourceNetwork,
          sourceWildcard: observation.rule.sourceWildcard,
          destinationNetwork: observation.rule.destinationNetwork,
          destinationWildcard: observation.rule.destinationWildcard,
          icmpType: observation.rule.icmpType,
          destinationPort: observation.rule.destinationPort ?? null,
          destinationPortToken:
            observation.rule.destinationPortToken ?? null,
          raw: observation.rule.raw,
        },
    ruleCount: observation.ruleCount,
  };
}

export function normalizedTrafficFilterObservation(
  observation: InterfaceTrafficFilterObservation,
) {
  return {
    interfaceName: observation.interfaceName,
    exists: observation.exists,
    direction: observation.direction,
    aclNumber: observation.aclNumber,
  };
}

export function normalizedSaveStatus(observation: SaveStatusObservation) {
  return {
    kind: observation.kind,
    savedFileExists: observation.savedFileExists,
    inSync: observation.inSync,
    currentSha256: observation.currentSha256,
    savedSha256: observation.savedSha256,
    currentLineCount: observation.currentLineCount,
    savedLineCount: observation.savedLineCount,
    ignoredCurrentCommentLines: observation.ignoredCurrentCommentLines,
    ignoredSavedCommentLines: observation.ignoredSavedCommentLines,
  };
}

export function normalizedVlanifObservation(observation: VlanifIpObservation) {
  return {
    interfaceName: observation.interfaceName,
    exists: observation.exists,
    ipAddress: observation.ipAddress,
    prefixLength: observation.prefixLength,
    subnetMask: observation.subnetMask,
  };
}

export function normalizedStaticRouteObservation(
  observation: StaticRouteObservation,
) {
  return {
    destination: observation.destination,
    prefixLength: observation.prefixLength,
    subnetMask: observation.subnetMask,
    nextHop: observation.nextHop,
    preference: observation.preference,
    effectivePreference: observation.effectivePreference,
    exists: observation.exists,
  };
}

export function normalizedOspfNetworkObservation(
  observation: OspfNetworkObservation,
) {
  return {
    processId: observation.processId,
    areaId: observation.areaId,
    network: observation.network,
    prefixLength: observation.prefixLength,
    wildcard: observation.wildcard,
    exists: observation.exists,
    processExists: observation.processExists,
  };
}

export function normalizedOspfAreaAuthObservation(
  observation: OspfAreaAuthObservation | null,
) {
  return observation === null
    ? null
    : {
        processId: observation.processId,
        areaId: observation.areaId,
        authMode: observation.authMode,
        keyId: observation.keyId,
        hasCipher: observation.hasCipher,
      };
}

export function normalizedVrrpGroupObservation(
  observation: VrrpGroupObservation | null,
) {
  return observation === null
    ? null
    : {
        interfaceName: observation.interfaceName,
        vrid: observation.vrid,
        exists: observation.exists,
        state: observation.state,
        type: observation.type,
        virtualIp: observation.virtualIp,
        priority: observation.priority,
        explicitPriority: observation.explicitPriority,
        brief: observation.brief,
      };
}

export function normalizedStpPriorityObservation(
  observation: StpPriorityObservation,
) {
  return {
    priority: observation.priority,
    explicitPriority: observation.explicitPriority,
    brief: observation.brief,
  };
}

export function normalizedDhcpPoolObservation(
  observation: DhcpPoolObservation,
) {
  return {
    poolName: observation.poolName,
    exists: observation.exists,
    dhcpEnabled: observation.dhcpEnabled,
    network: observation.network,
    prefixLength: observation.prefixLength,
    subnetMask: observation.subnetMask,
    gateway: observation.gateway,
    dnsList: [...observation.dnsList],
    option43IpList: [...(observation.option43IpList ?? [])],
    pools: observation.pools.map((pool) => ({
      ...pool,
      dnsList: [...pool.dnsList],
      option43IpList: [...(pool.option43IpList ?? [])],
    })),
  };
}

export function normalizedCapwapSourceObservation(
  observation: CapwapSourceObservation,
) {
  return {
    exists: observation.exists,
    vlanId: observation.vlanId,
  };
}

export function normalizedWlanServiceObservation(
  observation: WlanServiceObservation,
) {
  return {
    profileName: observation.profileName,
    apGroup: observation.apGroup,
    wlanId: observation.wlanId,
    radio: observation.radio,
    apGroupExists: observation.apGroupExists,
    securityProfileExists: observation.securityProfileExists,
    ssidProfileExists: observation.ssidProfileExists,
    vapProfileExists: observation.vapProfileExists,
    bindingExists: observation.bindingExists,
    ssid: observation.ssid,
    serviceVlanId: observation.serviceVlanId,
    forwardMode: observation.forwardMode,
    securityMode: observation.securityMode,
    hasCipher: observation.hasCipher,
    exists: observation.exists,
  };
}

export function normalizedWlanApObservation(
  observation: WlanApConfigObservation,
) {
  return {
    apId: observation.apId,
    exists: observation.exists,
    macAddress: observation.macAddress,
    name: observation.name,
    group: observation.group,
  };
}

export function transactionProjection(
  stages: Map<TransactionStageName, TransactionStage>,
  status: TransactionStatus,
  persistence?: {
    policy: PersistPolicy;
    saved: boolean;
    inSync: boolean;
  },
) {
  return {
    status,
    stages: [...stages.values()],
    ...(persistence === undefined ? {} : { persistence }),
  };
}

export function deviceProjection(
  plan: BaseStoredConfigurationPlan,
) {
  return {
    id: plan.deviceId,
    name: plan.deviceName,
    model: plan.deviceModel,
    consolePort: plan.consolePort,
  };
}
