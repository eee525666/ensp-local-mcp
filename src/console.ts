import { createConnection, type Socket } from "node:net";
import { createHash } from "node:crypto";
import { AppError } from "./errors.js";
import {
  ipv4Network,
  ipv4NetworksOverlap,
  ipv4PrefixFromMask,
  normalizeOspfAreaId,
  prefixFromWildcard,
  subnetMaskFromPrefix,
  validateIpv4NetworkAddress,
  validateUnicastIpv4Address,
  validateUnicastIpv4ForPrefix,
  wildcardFromPrefix,
} from "./ipv4.js";

export const consoleViewCommands = {
  version: "display version",
  interfaces: "display ip interface brief",
  vlans: "display vlan",
  routes: "display ip routing-table",
  ospf_neighbors: "display ospf peer brief",
  vrrp: "display vrrp brief",
  stp: "display stp brief",
  arp: "display arp",
  dhcp_pool: "display ip pool",
  wlan_ap: "display ap all",
  wlan_vap: "display vap all",
  wlan_station: "display station all",
  nat: "display nat outbound + display nat server + display nat static",
  acl: "display acl all",
  switchport: "display port vlan + display current-configuration",
  configuration: "display current-configuration + display saved-configuration",
  save_status: "display current-configuration + display saved-configuration",
} as const;

export type ConsoleView = keyof typeof consoleViewCommands;
export type ConfigurationSection =
  | "interface"
  | "ospf"
  | "wlan"
  | "vlan"
  | "nat"
  | "acl";

export interface ConsoleInspection {
  port: number;
  prompt: string;
  versionText: string;
  command: string;
  output: string;
  durationMs: number;
  facts?: Record<string, unknown>;
}

export interface SaveStatusObservation {
  kind: "save_status";
  savedFileExists: boolean;
  inSync: boolean;
  currentSha256: string | null;
  savedSha256: string | null;
  currentLineCount: number;
  savedLineCount: number | null;
  ignoredCurrentCommentLines: number;
  ignoredSavedCommentLines: number | null;
}

export interface SaveConfigurationResult {
  status: "verified" | "verification_failed" | "failed";
  before: SaveStatusObservation;
  after: SaveStatusObservation | null;
  attempts: number;
  saved: boolean;
  inSync: boolean;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface SwitchportInterfaceObservation {
  interfaceName: string;
  linkType: "access" | "trunk" | "hybrid";
  pvid: number;
  allowVlans: number[];
  allowsAll: boolean;
  tagged: number[];
  untagged: number[];
}

export interface SwitchportObservation {
  kind: "switchport";
  interfaces: SwitchportInterfaceObservation[];
  interfaceCount: number;
  prompt: string;
  output: string;
}

export interface PortIsolationObservation {
  interfaceName: string;
  exists: boolean;
  enabled: boolean;
  groupId: number | null;
  prompt: string;
  output: string;
}

export interface PortIsolationApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: PortIsolationObservation;
  after: PortIsolationObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface PortIsolationRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: PortIsolationObservation;
  after: PortIsolationObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface PortIsolationPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: PortIsolationObservation;
  after: PortIsolationObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface PingRttMilliseconds {
  min: number;
  avg: number;
  max: number;
}

export interface PingObservation {
  reachable: boolean;
  transmitted: number;
  received: number;
  lossPercent: number;
  rttMs: PingRttMilliseconds | null;
  command: string;
  prompt: string;
  output: string;
}

export interface StpBriefEntry {
  msti: number;
  port: string;
  role: string;
  stpState: string;
  protection: string | null;
}

export interface StpBriefObservation {
  kind: "stp";
  entries: StpBriefEntry[];
  portCount: number;
  forwardingCount: number;
  discardingCount: number;
  discardingPorts: string[];
}

export interface StpPriorityObservation {
  priority: number;
  explicitPriority: boolean;
  brief: StpBriefObservation | null;
  prompt: string;
  output: string;
}

export interface StpPriorityApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: StpPriorityObservation;
  after: StpPriorityObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface StpPriorityRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: StpPriorityObservation;
  after: StpPriorityObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface StpPriorityPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: StpPriorityObservation;
  after: StpPriorityObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface ConsoleInspector {
  inspect(input: {
    port: number;
    expectedModel: string;
    view: ConsoleView;
    section?: ConfigurationSection | undefined;
  }): Promise<ConsoleInspection>;
}

export interface ConsolePortIdentityObservation extends DeviceIdentityObservation {
  port: number;
  model: string | null;
  versionText: string;
}

export interface ConsolePortIdentityProbe {
  observePortIdentity(input: {
    port: number;
  }): Promise<ConsolePortIdentityObservation>;
}

export interface DevicePingProbe {
  pingDevice(input: {
    port: number;
    expectedModel: string;
    targetIp: string;
    sourceIp?: string | undefined;
    count: number;
    timeoutMs?: number | undefined;
    perPacketTimeoutMs?: number | undefined;
    commandTimeoutMs?: number | undefined;
  }): Promise<PingObservation>;
}

export interface VlanObservation {
  vlanId: number;
  exists: boolean;
  description: string | null;
  prompt: string;
  output: string;
}

export interface VlanApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: VlanObservation;
  after: VlanObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface VlanRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: VlanObservation;
  after: VlanObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface RunningConfigurationSnapshot {
  command: string;
  prompt: string;
  output: string;
}

export interface DeviceIdentityObservation {
  sysname: string | null;
  systemMac: string | null;
  esn: string | null;
  liveModel?: string | null;
  versionText?: string;
  prompt: string;
  evidence: {
    sysnameCommand: string;
    systemMacCommand: string;
    esnCommand: string;
  };
}

export interface AccessVlanObservation {
  interfaceName: string;
  exists: boolean;
  linkType: "access" | "trunk" | "hybrid" | null;
  accessVlan: number | null;
  explicitDefaultVlan: boolean;
  prompt: string;
  output: string;
}

export interface AccessVlanApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: AccessVlanObservation;
  after: AccessVlanObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface AccessVlanRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: AccessVlanObservation;
  after: AccessVlanObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface AccessVlanPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: AccessVlanObservation;
  after: AccessVlanObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface TrunkVlanObservation {
  interfaceName: string;
  exists: boolean;
  linkType: "access" | "trunk" | "hybrid" | null;
  pvid: number | null;
  allowedVlans: number[];
  allowsAll: boolean;
  explicitAllowedConfig: boolean;
  prompt: string;
  output: string;
}

export interface TrunkVlanApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: TrunkVlanObservation;
  after: TrunkVlanObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface TrunkVlanRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: TrunkVlanObservation;
  after: TrunkVlanObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface TrunkVlanPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: TrunkVlanObservation;
  after: TrunkVlanObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface VlanifIpObservation {
  interfaceName: string;
  exists: boolean;
  ipAddress: string | null;
  prefixLength: number | null;
  subnetMask: string | null;
  prompt: string;
  output: string;
}

export interface VlanifIpApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: VlanifIpObservation;
  after: VlanifIpObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface VlanifIpRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: VlanifIpObservation;
  after: VlanifIpObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface VlanifIpPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: VlanifIpObservation;
  after: VlanifIpObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface IpInterfaceAddressObservation {
  interfaceName: string;
  ipAddress: string;
  prefixLength: number;
  subnetMask: string;
  prompt: string;
  output: string;
}

export interface StaticRouteTarget {
  destination: string;
  prefixLength: number;
  nextHop: string;
  preference: number | null;
}

export interface StaticRouteObservation extends StaticRouteTarget {
  exists: boolean;
  subnetMask: string;
  effectivePreference: number;
  prompt: string;
  output: string;
}

export interface StaticRouteTableObservation {
  routes: StaticRouteObservation[];
  prompt: string;
  output: string;
}

export interface StaticRouteApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: StaticRouteObservation;
  after: StaticRouteObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface StaticRouteRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: StaticRouteObservation;
  after: StaticRouteObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface StaticRoutePersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: StaticRouteObservation;
  after: StaticRouteObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface OspfNetworkTarget {
  processId: number;
  areaId: string;
  network: string;
  prefixLength: number;
}

export interface OspfNetworkDeclaration extends OspfNetworkTarget {
  wildcard: string;
}

export interface OspfConfigurationObservation {
  processIds: number[];
  networks: OspfNetworkDeclaration[];
  areas: OspfAreaAuthObservation[];
  prompt: string;
  output: string;
}

export interface OspfNetworkObservation extends OspfNetworkTarget {
  exists: boolean;
  processExists: boolean;
  wildcard: string;
  prompt: string;
  output: string;
}

export interface OspfAreaAuthObservation {
  processId: number;
  areaId: string;
  authMode: "md5" | "hmac-md5" | "simple" | null;
  keyId: number | null;
  hasCipher: boolean;
  cipher: string | null;
}

export interface OspfNetworkApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: OspfNetworkObservation;
  after: OspfNetworkObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface OspfNetworkRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: OspfNetworkObservation;
  after: OspfNetworkObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface OspfNetworkPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: OspfNetworkObservation;
  after: OspfNetworkObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface OspfAreaAuthApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: OspfAreaAuthObservation | null;
  after: OspfAreaAuthObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface OspfAreaAuthRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: OspfAreaAuthObservation | null;
  after: OspfAreaAuthObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface OspfAreaAuthPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: OspfAreaAuthObservation | null;
  after: OspfAreaAuthObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface VrrpGroupEntry {
  interfaceName: string;
  vrid: number;
  state: string;
  type: string | null;
  virtualIp: string | null;
}

export interface VrrpBriefObservation {
  kind: "vrrp";
  groups: VrrpGroupEntry[];
  groupCount: number;
}

export interface VrrpGroupObservation extends VrrpGroupEntry {
  exists: boolean;
  priority: number;
  explicitPriority: boolean;
  brief: VrrpBriefObservation | null;
  prompt: string;
  output: string;
}

export interface VrrpGroupApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: VrrpGroupObservation;
  after: VrrpGroupObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface VrrpGroupRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: VrrpGroupObservation;
  after: VrrpGroupObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface VrrpGroupPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: VrrpGroupObservation;
  after: VrrpGroupObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface WlanApEntry {
  apId: number;
  macAddress: string;
  name: string;
  group: string | null;
  ipAddress: string | null;
  type: string | null;
  state: string;
  staCount: number | null;
  uptime: string | null;
}

export interface WlanApObservation {
  kind: "wlan_ap";
  entries: WlanApEntry[];
  apCount: number;
  onlineCount: number;
}

export interface WlanApConfigObservation {
  apId: number;
  exists: boolean;
  macAddress: string | null;
  name: string | null;
  group: string | null;
  prompt: string;
  output: string;
}

export interface WlanApApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: WlanApConfigObservation;
  after: WlanApConfigObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface WlanApRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: WlanApConfigObservation;
  after: WlanApConfigObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface WlanApPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: WlanApConfigObservation;
  after: WlanApConfigObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface WlanVapEntry {
  apId: number | null;
  apName: string | null;
  radio: number | null;
  wlanId: number | null;
  ssid: string | null;
  status: string | null;
  authType: string | null;
  staCount: number | null;
  vlan: number | null;
  bssid: string | null;
}

export interface WlanVapObservation {
  kind: "wlan_vap";
  entries: WlanVapEntry[];
  vapCount: number;
  bySsid: Record<string, number>;
  ssids: string[];
}

export interface WlanStationEntry {
  macAddress: string;
  apName: string | null;
  radio: number | null;
  ssid: string | null;
  vlan: number | null;
  ipAddress: string | null;
}

export interface WlanStationObservation {
  kind: "wlan_station";
  entries: WlanStationEntry[];
  stationCount: number;
}

export interface CapwapSourceObservation {
  exists: boolean;
  vlanId: number | null;
  prompt: string;
  output: string;
}

export interface CapwapSourceApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: CapwapSourceObservation;
  after: CapwapSourceObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface CapwapSourceRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: CapwapSourceObservation;
  after: CapwapSourceObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface CapwapSourcePersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: CapwapSourceObservation;
  after: CapwapSourceObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface WlanServiceObservation {
  profileName: string;
  apGroup: string;
  wlanId: number;
  radio: 0 | 1 | "all";
  apGroupExists: boolean;
  securityProfileExists: boolean;
  ssidProfileExists: boolean;
  vapProfileExists: boolean;
  bindingExists: boolean;
  ssid: string | null;
  serviceVlanId: number | null;
  forwardMode: "direct-forward" | "tunnel" | null;
  securityMode: "wpa2-psk-aes" | "open" | null;
  hasCipher: boolean;
  cipher: string | null;
  exists: boolean;
  prompt: string;
  output: string;
}

export interface WlanServiceApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: WlanServiceObservation;
  after: WlanServiceObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface WlanServiceRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: WlanServiceObservation;
  after: WlanServiceObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface WlanServicePersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: WlanServiceObservation;
  after: WlanServiceObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface DhcpPoolDefinition {
  poolName: string;
  network: string;
  prefixLength: number;
  subnetMask: string;
  gateway: string | null;
  dnsList: string[];
  option43IpList?: string[] | undefined;
}

export interface DhcpPoolObservation {
  poolName: string;
  exists: boolean;
  dhcpEnabled: boolean;
  network: string | null;
  prefixLength: number | null;
  subnetMask: string | null;
  gateway: string | null;
  dnsList: string[];
  option43IpList?: string[] | undefined;
  pools: DhcpPoolDefinition[];
  prompt: string;
  output: string;
}

export interface DhcpPoolUsageObservation {
  poolName: string;
  exists: boolean;
  used: number | null;
  total: number | null;
  prompt: string;
  output: string;
}

export interface DhcpPoolApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: DhcpPoolObservation;
  after: DhcpPoolObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface DhcpPoolRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: DhcpPoolObservation;
  after: DhcpPoolObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface DhcpPoolPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: DhcpPoolObservation;
  after: DhcpPoolObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface SavedVlanObservation {
  vlanId: number;
  exists: boolean;
  description: string | null;
  prompt: string;
  output: string;
}

export interface VlanPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: SavedVlanObservation;
  after: SavedVlanObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface NatAclRule {
  sequence: number;
  action: "permit" | "deny";
  protocol?: AclRuleProtocol;
  sourceNetwork: string | null;
  sourceWildcard: string | null;
  destinationNetwork?: string | null;
  destinationWildcard?: string | null;
  icmpType?: string | null;
  destinationPort?: number | null;
  destinationPortToken?: string | null;
  raw: string;
}

export interface NatAclEntry {
  aclNumber: number;
  type: string;
  ruleCount: number;
  rules: NatAclRule[];
  exists: boolean;
}

export interface NatAclObservation {
  aclNumber: number;
  type: string;
  ruleCount: number;
  rules: NatAclRule[];
  exists: boolean;
  prompt: string;
  output: string;
}

export interface NatAddressGroupEntry {
  groupId: number;
  startIp: string;
  endIp: string;
}

export interface NatOutboundEntry {
  interfaceName: string;
  aclNumber: number;
  mode: "easy_ip" | "address_group";
  addressGroupId: number | null;
  noPat: boolean;
}

export interface NatServerEntry {
  interfaceName: string;
  protocol: "tcp" | "udp";
  globalAddress: string;
  globalPort: number;
  insideIp: string;
  insidePort: number;
}

export interface NatStaticEntry {
  interfaceName: string;
  globalIp: string;
  insideIp: string;
  netmask: string;
}

export interface NatOutboundObservation extends NatOutboundEntry {
  exists: boolean;
  prompt: string;
  output: string;
}

export interface NatServerObservation extends NatServerEntry {
  exists: boolean;
  prompt: string;
  output: string;
}

export interface NatStaticObservation extends NatStaticEntry {
  exists: boolean;
  prompt: string;
  output: string;
}

export interface NatServerRequest {
  interfaceName: string;
  protocol: "tcp" | "udp";
  globalAddress: string;
  globalPort: number;
  insideIp: string;
  insidePort: number;
}

export interface NatStaticRequest {
  interfaceName: string;
  globalIp: string;
  insideIp: string;
  netmask: string;
}

export interface NatTableObservation {
  outboundEntries: NatOutboundEntry[];
  serverEntries: NatServerEntry[];
  staticEntries: NatStaticEntry[];
  addressGroupEntries: NatAddressGroupEntry[];
  aclEntries: NatAclEntry[];
  outboundCount: number;
  serverCount: number;
  staticCount: number;
  prompt: string;
  output: string;
}

export interface NatInspectionObservation extends NatTableObservation {
  kind: "nat";
  outboundEntries: NatOutboundEntry[];
  serverEntries: NatServerEntry[];
  staticEntries: NatStaticEntry[];
  outboundCount: number;
  serverCount: number;
  staticCount: number;
}

export interface NatAclTableObservation {
  kind: "acl";
  acls: NatAclEntry[];
  aclCount: number;
  prompt: string;
  output: string;
}

export interface NatOutboundApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: NatOutboundObservation;
  after: NatOutboundObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface NatOutboundRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: NatOutboundObservation;
  after: NatOutboundObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface NatOutboundPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: NatOutboundObservation;
  after: NatOutboundObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface NatServerApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: NatServerObservation;
  after: NatServerObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface NatServerRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: NatServerObservation;
  after: NatServerObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface NatServerPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: NatServerObservation;
  after: NatServerObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface NatStaticApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: NatStaticObservation;
  after: NatStaticObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface NatStaticRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: NatStaticObservation;
  after: NatStaticObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface NatStaticPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: NatStaticObservation;
  after: NatStaticObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export type AclRuleAction = "permit" | "deny";
export type AclRuleProtocol = "ip" | "icmp" | "tcp" | "udp";

export interface AclAddressSpec {
  type: "any" | "network";
  network: string | null;
  prefixLength: number | null;
}

export interface AclRuleTarget {
  aclNumber: number;
  ruleId: number;
  action: AclRuleAction;
  protocol: AclRuleProtocol;
  source: AclAddressSpec;
  destination: AclAddressSpec | null;
  icmpType: string | null;
  destinationPort?: number | null;
}

export interface AclRuleDefinition {
  sequence: number;
  advanced: boolean;
  action: AclRuleAction;
  protocol: AclRuleProtocol;
  sourceNetwork: string | null;
  sourceWildcard: string | null;
  destinationNetwork: string | null;
  destinationWildcard: string | null;
  icmpType: string | null;
  destinationPort?: number | null;
  destinationPortToken?: string | null;
  raw: string;
}

export interface AclRuleObservation extends AclRuleTarget {
  aclExists: boolean;
  sequenceExists: boolean;
  exists: boolean;
  rule: AclRuleDefinition | null;
  ruleCount: number;
  prompt: string;
  output: string;
}

export interface AclRuleApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: AclRuleObservation;
  after: AclRuleObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface AclRuleRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: AclRuleObservation;
  after: AclRuleObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface AclRulePersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: AclRuleObservation;
  after: AclRuleObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export type TrafficFilterDirection = "inbound" | "outbound";

export interface InterfaceTrafficFilterObservation {
  interfaceName: string;
  exists: boolean;
  direction: TrafficFilterDirection;
  aclNumber: number | null;
  prompt: string;
  output: string;
}

export interface InterfaceTrafficFilterApplyResult {
  status: "verified" | "verification_failed" | "failed";
  mutationAttempted: boolean;
  before: InterfaceTrafficFilterObservation;
  after: InterfaceTrafficFilterObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface InterfaceTrafficFilterRollbackResult {
  status: "verified" | "not_needed" | "failed";
  before: InterfaceTrafficFilterObservation;
  after: InterfaceTrafficFilterObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface InterfaceTrafficFilterPersistenceResult {
  status: "verified" | "verification_failed" | "failed";
  before: InterfaceTrafficFilterObservation;
  after: InterfaceTrafficFilterObservation | null;
  output: string;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

export interface ConfigurationSectionSummary {
  blockCount: number;
  lineCount: number;
}

export interface ConfigurationSourceSummary {
  totalLines: number;
  sections: Record<ConfigurationSection, ConfigurationSectionSummary>;
}

export interface ConfigurationViewObservation {
  kind: "configuration";
  section: ConfigurationSection | null;
  running: ConfigurationSourceSummary;
  saved: ConfigurationSourceSummary;
  selected:
    | {
        section: ConfigurationSection;
        runningLines: string[];
        savedLines: string[];
      }
    | null;
  redactionApplied: true;
  prompt: string;
  output: "Configuration contents redacted and withheld.";
}

export interface DeviceConfigurator {
  readVlan(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
  }): Promise<VlanObservation>;
  applyVlan(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    description: string;
  }): Promise<VlanApplyResult>;
  rollbackVlan(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
  }): Promise<VlanRollbackResult>;
  readRunningConfiguration(input: {
    port: number;
    expectedModel: string;
  }): Promise<RunningConfigurationSnapshot>;
  readSaveStatus(input: {
    port: number;
    expectedModel: string;
  }): Promise<SaveStatusObservation>;
  saveConfiguration(input: {
    port: number;
    expectedModel: string;
  }): Promise<SaveConfigurationResult>;
  readIdentity(input: {
    port: number;
    expectedModel: string;
  }): Promise<DeviceIdentityObservation>;
  persistVlan(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    expectedExists: boolean;
    expectedDescription: string | null;
  }): Promise<VlanPersistenceResult>;
  readAccessVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<AccessVlanObservation>;
  applyAccessVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    vlanId: number;
  }): Promise<AccessVlanApplyResult>;
  rollbackAccessVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    restore: Pick<
      AccessVlanObservation,
      "linkType" | "accessVlan" | "explicitDefaultVlan"
    >;
  }): Promise<AccessVlanRollbackResult>;
  persistAccessVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    expectedVlan: number;
  }): Promise<AccessVlanPersistenceResult>;
  readTrunkVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<TrunkVlanObservation>;
  applyTrunkVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    operation: "add" | "remove";
    vlanIds: number[];
  }): Promise<TrunkVlanApplyResult>;
  rollbackTrunkVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    restore: Pick<
      TrunkVlanObservation,
      "allowedVlans" | "allowsAll" | "explicitAllowedConfig"
    >;
  }): Promise<TrunkVlanRollbackResult>;
  persistTrunkVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    expectedVlanIds: number[];
    expectedAllowsAll: boolean;
  }): Promise<TrunkVlanPersistenceResult>;
  readPortIsolation(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<PortIsolationObservation>;
  readSavedPortIsolation(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<PortIsolationObservation>;
  applyPortIsolation(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    groupId: number;
  }): Promise<PortIsolationApplyResult>;
  rollbackPortIsolation(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    restore: Pick<PortIsolationObservation, "enabled" | "groupId">;
  }): Promise<PortIsolationRollbackResult>;
  persistPortIsolation(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    expectedEnabled: boolean;
    expectedGroupId: number | null;
  }): Promise<PortIsolationPersistenceResult>;
  readVlanifIp(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
  }): Promise<VlanifIpObservation>;
  readInterfaceIp(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<VlanifIpObservation>;
  readSavedInterfaceIp(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<VlanifIpObservation>;
  readSavedVlanifIp(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
  }): Promise<VlanifIpObservation>;
  readIpInterfaces(input: {
    port: number;
    expectedModel: string;
  }): Promise<IpInterfaceAddressObservation[]>;
  applyVlanifIp(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    ipAddress: string;
    prefixLength: number;
    subnetMask: string;
  }): Promise<VlanifIpApplyResult>;
  applyInterfaceIp(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    ipAddress: string;
    prefixLength: number;
    subnetMask: string;
  }): Promise<VlanifIpApplyResult>;
  rollbackVlanifIp(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    restore: Pick<VlanifIpObservation, "exists">;
  }): Promise<VlanifIpRollbackResult>;
  rollbackInterfaceIp(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    restore: Pick<
      VlanifIpObservation,
      "exists" | "ipAddress" | "prefixLength" | "subnetMask"
    >;
  }): Promise<VlanifIpRollbackResult>;
  persistVlanifIp(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    expectedExists: boolean;
    expectedIpAddress: string | null;
    expectedPrefixLength: number | null;
  }): Promise<VlanifIpPersistenceResult>;
  persistInterfaceIp(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    expectedExists: boolean;
    expectedIpAddress: string | null;
    expectedPrefixLength: number | null;
  }): Promise<VlanifIpPersistenceResult>;
  readStaticRoutes(input: {
    port: number;
    expectedModel: string;
  }): Promise<StaticRouteTableObservation>;
  readSavedStaticRoutes(input: {
    port: number;
    expectedModel: string;
  }): Promise<StaticRouteTableObservation>;
  applyStaticRoute(input: {
    port: number;
    expectedModel: string;
    operation: "add" | "remove";
    destination: string;
    prefixLength: number;
    nextHop: string;
    preference: number | null;
  }): Promise<StaticRouteApplyResult>;
  rollbackStaticRoute(input: {
    port: number;
    expectedModel: string;
    route: StaticRouteTarget;
    restoreExists: boolean;
  }): Promise<StaticRouteRollbackResult>;
  persistStaticRoute(input: {
    port: number;
    expectedModel: string;
    expectedExists: boolean;
    route: StaticRouteTarget;
  }): Promise<StaticRoutePersistenceResult>;
  readNatOutbound(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<NatOutboundObservation>;
  readSavedNatOutbound(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<NatOutboundObservation>;
  applyNatOutbound(input: {
    port: number;
    expectedModel: string;
    operation: "set" | "remove";
    interfaceName: string;
    aclNumber: number;
    mode: "easy_ip" | "address_group";
    addressGroupId: number | null;
    startIp: string | null;
    endIp: string | null;
    noPat: boolean;
    sourceNetworks: { network: string; prefixLength: number }[];
  }): Promise<NatOutboundApplyResult>;
  rollbackNatOutbound(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    aclNumber: number;
    mode: "easy_ip" | "address_group";
    addressGroupId: number | null;
    startIp: string | null;
    endIp: string | null;
    noPat: boolean;
    sourceNetworks: { network: string; prefixLength: number }[];
    restoreExists: boolean;
    beforeSourceNetworks: { network: string; prefixLength: number }[];
    beforeAclExists: boolean;
    beforeAcl?: NatAclEntry | null;
    beforeAddressGroupExists: boolean;
  }): Promise<NatOutboundRollbackResult>;
  persistNatOutbound(input: {
    port: number;
    expectedModel: string;
    expectedExists: boolean;
    interfaceName: string;
    aclNumber: number;
    mode: "easy_ip" | "address_group";
    addressGroupId: number | null;
    startIp: string | null;
    endIp: string | null;
    noPat: boolean;
    sourceNetworks: { network: string; prefixLength: number }[];
  }): Promise<NatOutboundPersistenceResult>;
  readNatServer(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    protocol: "tcp" | "udp";
    globalAddress: string;
    globalPort: number;
    insideIp: string;
    insidePort: number;
  }): Promise<NatServerObservation>;
  readSavedNatServer(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    protocol: "tcp" | "udp";
    globalAddress: string;
    globalPort: number;
    insideIp: string;
    insidePort: number;
  }): Promise<NatServerObservation>;
  applyNatServer(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "add";
          interfaceName: string;
          protocol: "tcp" | "udp";
          globalAddress: string;
          globalPort: number;
          insideIp: string;
          insidePort: number;
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
          interfaceName: string;
          protocol: "tcp" | "udp";
          globalAddress: string;
          globalPort: number;
          insideIp: string;
          insidePort: number;
        },
  ): Promise<NatServerApplyResult>;
  rollbackNatServer(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    protocol: "tcp" | "udp";
    globalAddress: string;
    globalPort: number;
    insideIp: string;
    insidePort: number;
    restoreExists: boolean;
  }): Promise<NatServerRollbackResult>;
  persistNatServer(input: {
    port: number;
    expectedModel: string;
    expectedExists: boolean;
    interfaceName: string;
    protocol: "tcp" | "udp";
    globalAddress: string;
    globalPort: number;
    insideIp: string;
    insidePort: number;
  }): Promise<NatServerPersistenceResult>;
  readNatStatic(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    globalIp: string;
    insideIp: string;
    netmask: string;
  }): Promise<NatStaticObservation>;
  readSavedNatStatic(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    globalIp: string;
    insideIp: string;
    netmask: string;
  }): Promise<NatStaticObservation>;
  applyNatStatic(input: {
    port: number;
    expectedModel: string;
    operation: "add" | "remove";
    interfaceName: string;
    globalIp: string;
    insideIp: string;
    netmask: string;
  }): Promise<NatStaticApplyResult>;
  rollbackNatStatic(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    globalIp: string;
    insideIp: string;
    netmask: string;
    restoreExists: boolean;
  }): Promise<NatStaticRollbackResult>;
  persistNatStatic(input: {
    port: number;
    expectedModel: string;
    expectedExists: boolean;
    interfaceName: string;
    globalIp: string;
    insideIp: string;
    netmask: string;
  }): Promise<NatStaticPersistenceResult>;
  readAclRule(input: {
    port: number;
    expectedModel: string;
    target: AclRuleTarget;
  }): Promise<AclRuleObservation>;
  readSavedAclRule(input: {
    port: number;
    expectedModel: string;
    target: AclRuleTarget;
  }): Promise<AclRuleObservation>;
  applyAclRule(input: {
    port: number;
    expectedModel: string;
    operation: "add" | "remove";
    target: AclRuleTarget;
    beforeAclExists: boolean;
  }): Promise<AclRuleApplyResult>;
  rollbackAclRule(input: {
    port: number;
    expectedModel: string;
    target: AclRuleTarget;
    restoreRule: AclRuleDefinition | null;
    restoreAclExists: boolean;
  }): Promise<AclRuleRollbackResult>;
  persistAclRule(input: {
    port: number;
    expectedModel: string;
    target: AclRuleTarget;
    expectedExists: boolean;
  }): Promise<AclRulePersistenceResult>;
  readTrafficFilter(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    direction: TrafficFilterDirection;
  }): Promise<InterfaceTrafficFilterObservation>;
  readSavedTrafficFilter(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    direction: TrafficFilterDirection;
  }): Promise<InterfaceTrafficFilterObservation>;
  applyTrafficFilter(input: {
    port: number;
    expectedModel: string;
    operation: "set" | "remove";
    interfaceName: string;
    direction: TrafficFilterDirection;
    aclNumber: number;
  }): Promise<InterfaceTrafficFilterApplyResult>;
  rollbackTrafficFilter(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    direction: TrafficFilterDirection;
    aclNumber: number;
    restoreExists: boolean;
  }): Promise<InterfaceTrafficFilterRollbackResult>;
  persistTrafficFilter(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    direction: TrafficFilterDirection;
    aclNumber: number;
    expectedExists: boolean;
  }): Promise<InterfaceTrafficFilterPersistenceResult>;
  readOspfConfiguration(input: {
    port: number;
    expectedModel: string;
  }): Promise<OspfConfigurationObservation>;
  readSavedOspfConfiguration(input: {
    port: number;
    expectedModel: string;
  }): Promise<OspfConfigurationObservation>;
  applyOspfAreaAuth(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "set";
          processId: number;
          areaId: string;
          mode: "md5" | "hmac-md5" | "simple";
          keyId: number | null;
          password: string;
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
          processId: number;
          areaId: string;
        },
  ): Promise<OspfAreaAuthApplyResult>;
  rollbackOspfAreaAuth(input: {
    port: number;
    expectedModel: string;
    processId: number;
    areaId: string;
    restore: OspfAreaAuthObservation | null;
    restoreProcessExists: boolean;
  }): Promise<OspfAreaAuthRollbackResult>;
  persistOspfAreaAuth(input: {
    port: number;
    expectedModel: string;
    processId: number;
    areaId: string;
    expectedAuth: OspfAreaAuthObservation | null;
    expectedProcessExists: boolean;
  }): Promise<OspfAreaAuthPersistenceResult>;
  applyOspfNetwork(input: {
    port: number;
    expectedModel: string;
    operation: "add" | "remove";
    processId: number;
    areaId: string;
    network: string;
    prefixLength: number;
  }): Promise<OspfNetworkApplyResult>;
  rollbackOspfNetwork(input: {
    port: number;
    expectedModel: string;
    target: OspfNetworkTarget;
    restoreNetworkExists: boolean;
    restoreProcessExists: boolean;
  }): Promise<OspfNetworkRollbackResult>;
  persistOspfNetwork(input: {
    port: number;
    expectedModel: string;
    target: OspfNetworkTarget;
    expectedExists: boolean;
    expectedProcessExists: boolean;
  }): Promise<OspfNetworkPersistenceResult>;
  readVrrpGroup(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    vrid: number;
  }): Promise<VrrpGroupObservation>;
  readSavedVrrpGroup(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    vrid: number;
  }): Promise<VrrpGroupObservation>;
  applyVrrpGroup(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "create";
          vlanId: number;
          vrid: number;
          virtualIp: string;
          priority: number | null;
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
          vlanId: number;
          vrid: number;
        },
  ): Promise<VrrpGroupApplyResult>;
  rollbackVrrpGroup(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    vrid: number;
    restore: Pick<
      VrrpGroupObservation,
      "exists" | "virtualIp" | "priority" | "explicitPriority"
    >;
  }): Promise<VrrpGroupRollbackResult>;
  persistVrrpGroup(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    vrid: number;
    expectedExists: boolean;
    expectedVirtualIp: string | null;
    expectedPriority: number;
    expectedExplicitPriority: boolean;
  }): Promise<VrrpGroupPersistenceResult>;
  readStpPriority(input: {
    port: number;
    expectedModel: string;
  }): Promise<StpPriorityObservation>;
  readSavedStpPriority(input: {
    port: number;
    expectedModel: string;
  }): Promise<StpPriorityObservation>;
  applyStpPriority(input: {
    port: number;
    expectedModel: string;
    priority: number;
  }): Promise<StpPriorityApplyResult>;
  rollbackStpPriority(input: {
    port: number;
    expectedModel: string;
    restore: Pick<StpPriorityObservation, "priority" | "explicitPriority">;
  }): Promise<StpPriorityRollbackResult>;
  persistStpPriority(input: {
    port: number;
    expectedModel: string;
    expectedPriority: number;
    expectedExplicitPriority: boolean;
  }): Promise<StpPriorityPersistenceResult>;
  readDhcpPool(input: {
    port: number;
    expectedModel: string;
    poolName: string;
  }): Promise<DhcpPoolObservation>;
  readSavedDhcpPool(input: {
    port: number;
    expectedModel: string;
    poolName: string;
  }): Promise<DhcpPoolObservation>;
  readDhcpPoolUsage(input: {
    port: number;
    expectedModel: string;
    poolName: string;
  }): Promise<DhcpPoolUsageObservation>;
  applyDhcpPool(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "create";
          poolName: string;
          network: string;
          prefixLength: number;
          subnetMask: string;
          gateway: string;
          dnsList: string[];
          option43IpList: string[];
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
          poolName: string;
        },
  ): Promise<DhcpPoolApplyResult>;
  rollbackDhcpPool(input: {
    port: number;
    expectedModel: string;
    poolName: string;
    restorePool: DhcpPoolDefinition | null;
    restoreDhcpEnabled: boolean;
  }): Promise<DhcpPoolRollbackResult>;
  persistDhcpPool(input: {
    port: number;
    expectedModel: string;
    poolName: string;
    expectedPool: DhcpPoolDefinition | null;
    expectedDhcpEnabled: boolean;
  }): Promise<DhcpPoolPersistenceResult>;
  readCapwapSource(input: {
    port: number;
    expectedModel: string;
  }): Promise<CapwapSourceObservation>;
  readSavedCapwapSource(input: {
    port: number;
    expectedModel: string;
  }): Promise<CapwapSourceObservation>;
  applyCapwapSource(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "set";
          vlanId: number;
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
        },
  ): Promise<CapwapSourceApplyResult>;
  rollbackCapwapSource(input: {
    port: number;
    expectedModel: string;
    restoreVlanId: number | null;
  }): Promise<CapwapSourceRollbackResult>;
  persistCapwapSource(input: {
    port: number;
    expectedModel: string;
    expectedVlanId: number | null;
  }): Promise<CapwapSourcePersistenceResult>;
  readWlanService(input: {
    port: number;
    expectedModel: string;
    profileName: string;
    apGroup: string;
    wlanId: number;
    radio: 0 | 1 | "all";
  }): Promise<WlanServiceObservation>;
  readSavedWlanService(input: {
    port: number;
    expectedModel: string;
    profileName: string;
    apGroup: string;
    wlanId: number;
    radio: 0 | 1 | "all";
  }): Promise<WlanServiceObservation>;
  applyWlanService(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "create";
          profileName: string;
          apGroup: string;
          wlanId: number;
          radio: 0 | 1 | "all";
          ssid: string;
          serviceVlanId: number;
          forwardMode: "direct-forward" | "tunnel";
          securityMode: "wpa2-psk-aes" | "open";
          passphrase: string | null;
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
          profileName: string;
          apGroup: string;
          wlanId: number;
          radio: 0 | 1 | "all";
        },
  ): Promise<WlanServiceApplyResult>;
  rollbackWlanService(input: {
    port: number;
    expectedModel: string;
    profileName: string;
    apGroup: string;
    wlanId: number;
    radio: 0 | 1 | "all";
    restore: Pick<
      WlanServiceObservation,
      | "apGroupExists"
      | "securityProfileExists"
      | "ssidProfileExists"
      | "vapProfileExists"
      | "bindingExists"
      | "ssid"
      | "serviceVlanId"
      | "forwardMode"
      | "securityMode"
      | "hasCipher"
      | "cipher"
    >;
  }): Promise<WlanServiceRollbackResult>;
  persistWlanService(input: {
    port: number;
    expectedModel: string;
    profileName: string;
    apGroup: string;
    wlanId: number;
    radio: 0 | 1 | "all";
    expected: Pick<
      WlanServiceObservation,
      | "apGroupExists"
      | "securityProfileExists"
      | "ssidProfileExists"
      | "vapProfileExists"
      | "bindingExists"
      | "ssid"
      | "serviceVlanId"
      | "forwardMode"
      | "securityMode"
      | "hasCipher"
    >;
  }): Promise<WlanServicePersistenceResult>;
  readWlanApRegistration(input: {
    port: number;
    expectedModel: string;
    apId: number;
  }): Promise<WlanApConfigObservation>;
  readWlanApRegistry(input: {
    port: number;
    expectedModel: string;
  }): Promise<WlanApConfigObservation[]>;
  readSavedWlanApRegistration(input: {
    port: number;
    expectedModel: string;
    apId: number;
  }): Promise<WlanApConfigObservation>;
  readSavedWlanApRegistry(input: {
    port: number;
    expectedModel: string;
  }): Promise<WlanApConfigObservation[]>;
  applyWlanAp(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "register";
          apId: number;
          apMac: string;
          apName: string;
          apGroup: string;
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
          apId: number;
        },
  ): Promise<WlanApApplyResult>;
  rollbackWlanAp(input: {
    port: number;
    expectedModel: string;
    apId: number;
    restore: Pick<
      WlanApConfigObservation,
      "exists" | "macAddress" | "name" | "group"
    >;
  }): Promise<WlanApRollbackResult>;
  persistWlanAp(input: {
    port: number;
    expectedModel: string;
    apId: number;
    expected: Pick<
      WlanApConfigObservation,
      "exists" | "macAddress" | "name" | "group"
    >;
  }): Promise<WlanApPersistenceResult>;
  readWlanApGroups(input: {
    port: number;
    expectedModel: string;
  }): Promise<WlanApGroupObservation>;
  readSavedWlanApGroups(input: {
    port: number;
    expectedModel: string;
  }): Promise<WlanApGroupObservation>;
}

interface SocketData {
  buffer: string;
}

interface ConsoleResponseRule {
  pattern: RegExp;
  response: string;
  maxMatches: number;
}

const PROMPT_PATTERN = /(?:^|\r?\n)(<[^>\r\n]+>|\[[^\]\r\n]+\])\s*$/m;
const AUTH_PATTERN = /(?:^|\r?\n)(?:Username|Password|Login):\s*$/im;
const CLI_ERROR_PATTERN =
  /(?:^|\r?\n)(?:Error:|Error\s|Unrecognized command|Incomplete command|Wrong parameter)/im;
const WRONG_PARAMETER_ERROR_PATTERN = /^\s*Error:\s*Wrong parameter\b/im;
const MAX_OUTPUT_CHARS = 512 * 1024;
const MAX_CONFIRMATION_PROMPTS = 4;
const ANSI_CSI_PATTERN = /\u001B\[[0-?]*[ -/]*[@-~]/g;
const HUAWEI_CLEAR_RESIDUE_PATTERN = /\u001B\[\d+D[ \t]*\u001B\[\d+D/g;
const SAVED_CONFIGURATION_MISSING_PATTERN =
  /^\s*(?:Error:\s*The saved-configuration file does not exist|There is no correct configuration file in FLASH)\.?\s*$/im;

export function isSavedConfigurationFileMissing(text: string): boolean {
  return SAVED_CONFIGURATION_MISSING_PATTERN.test(
    text.replace(/\r\n?/g, "\n"),
  );
}

function decodeConsole(bytes: Buffer): string {
  return new TextDecoder("gbk", { fatal: false }).decode(bytes);
}

export function extractPrompt(text: string): string | null {
  const matches = [...text.matchAll(new RegExp(PROMPT_PATTERN.source, "gm"))];
  return matches.at(-1)?.[1] ?? null;
}

export function matchesDeviceModel(versionText: string, expectedModel: string): boolean {
  const normalized = versionText.toLocaleUpperCase("en-US").replace(/\s+/g, " ");
  const model = expectedModel.trim().toLocaleUpperCase("en-US");
  if (model === "ROUTER") {
    // A generic eNSP Router must still prove it is a Huawei AR router; do not
    // accept S-series switches, AC controllers, or non-VRP endpoints.
    return (
      /\bAR\d{3,4}\b/.test(normalized) ||
      /\bAR\s+(?:SERIES\s+)?ROUTER\b/.test(normalized) ||
      (
        normalized.includes("HUAWEI VERSATILE ROUTING PLATFORM SOFTWARE") &&
        normalized.includes("VRP (R)") &&
        !/\b(?:S|AC)\d{4}\b/.test(normalized) &&
        !normalized.includes("ROUTING SWITCH") &&
        !normalized.includes("WIRELESS ACCESS CONTROLLER")
      )
    );
  }
  return model.length > 0 && normalized.includes(model);
}

function assertAclConfigurationModel(expectedModel: string): void {
  if (!/^(?:S\d+|AR\d+|Router)$/i.test(expectedModel)) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "ACL rules are supported only on Huawei S-series switches and AR/Router devices.",
      { expectedModel },
    );
  }
}

function assertTrafficFilterModel(expectedModel: string): void {
  if (!/^(?:AR2220|Router)$/i.test(expectedModel)) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "Interface traffic-filter configuration is supported only on AR2220 routers.",
      { expectedModel },
    );
  }
}

function assertTrafficFilterVersion(
  versionText: string,
  expectedModel: string,
): void {
  if (!/\bAR2220\b/i.test(versionText)) {
    throw new AppError(
      "DEVICE_IDENTITY_MISMATCH",
      "The live device did not prove AR2220 traffic-filter support.",
      {
        expectedModel,
        versionExcerpt: versionText.slice(0, 500),
      },
    );
  }
}

function aclNumberExistsInConfiguration(
  output: string,
  aclNumber: number,
): boolean {
  return configurationBlocks(output).some((block) => {
    const [header = ""] = block.split("\n");
    const match =
      /^acl\s+(?:number\s+)?(\d+)(?:\s+name\s+\S+)?\s*$/i.exec(header);
    return match?.[1] !== undefined && Number(match[1]) === aclNumber;
  });
}

export function cleanCommandOutput(text: string, command: string): string {
  const withoutEcho = text.trimStart().startsWith(command)
    ? text.trimStart().slice(command.length).trimStart()
    : text;
  return normalizeHuaweiConsoleText(withoutEcho)
    .replace(new RegExp(PROMPT_PATTERN.source, "gm"), "")
    .trim();
}

export function stripAnsiControlSequences(text: string): string {
  return text
    .replace(HUAWEI_CLEAR_RESIDUE_PATTERN, "")
    .replace(ANSI_CSI_PATTERN, "");
}

/**
 * Replays the subset of terminal semantics needed to read Huawei paged CLI
 * output. The device erases its "More" prompt and redraws lines with CR,
 * backspace, and CSI cursor/erase sequences. Stripping those bytes without
 * applying them first can leave zero-indentation residue inside an otherwise
 * indented configuration block, or can preserve text the terminal erased.
 */
export function normalizeHuaweiConsoleText(input: string): string {
  const rows: string[] = [""];
  let row = 0;
  let column = 0;

  const ensureRow = (index: number): void => {
    while (rows.length <= index) {
      rows.push("");
    }
  };
  const write = (char: string): void => {
    ensureRow(row);
    const current = rows[row] ?? "";
    const padded =
      current.length > column
        ? current
        : current + " ".repeat(column - current.length);
    rows[row] = padded.slice(0, column) + char + padded.slice(column + 1);
    column += 1;
  };
  const newline = (): void => {
    row += 1;
    column = 0;
    ensureRow(row);
  };

  const applyCsi = (final: string, rawParameters: string): void => {
    const values = rawParameters
      .replace(/^[?>]/, "")
      .split(";")
      .map((part) => {
        const value = Number.parseInt(part, 10);
        return Number.isFinite(value) ? value : 0;
      });
    const count = (index = 0): number =>
      Math.max(1, values[index] ?? 1);
    ensureRow(row);
    switch (final) {
      case "A":
      case "F":
        row = Math.max(0, row - count());
        if (final === "F") {
          column = 0;
        } else {
          column = Math.min(column, rows[row]?.length ?? 0);
        }
        break;
      case "B":
      case "E":
        row += count();
        ensureRow(row);
        if (final === "E") {
          column = 0;
        }
        break;
      case "C":
        column += count();
        break;
      case "D":
        column = Math.max(0, column - count());
        break;
      case "G":
        column = Math.max(0, count() - 1);
        break;
      case "H":
      case "f":
        row = Math.max(0, (values[0] ?? 1) - 1);
        column = Math.max(0, (values[1] ?? 1) - 1);
        ensureRow(row);
        break;
      case "K": {
        const line = rows[row] ?? "";
        const mode = values[0] ?? 0;
        if (mode === 1) {
          rows[row] =
            " ".repeat(Math.min(column, line.length)) + line.slice(column);
        } else if (mode === 2) {
          rows[row] = "";
        } else {
          rows[row] = line.slice(0, column);
        }
        break;
      }
      case "J": {
        const mode = values[0] ?? 0;
        if (mode === 0) {
          rows[row] = (rows[row] ?? "").slice(0, column);
          rows.length = row + 1;
        }
        // Display-clear modes only erase the terminal viewport. Keep the
        // transcript below so scrollback content is not parsed as deleted.
        break;
      }
      case "X": {
        const line = rows[row] ?? "";
        const eraseCount = Math.max(
          0,
          Math.min(count(), Math.max(0, line.length - column)),
        );
        rows[row] =
          line.slice(0, column) +
          " ".repeat(eraseCount) +
          line.slice(column + eraseCount);
        break;
      }
      case "P": {
        const line = rows[row] ?? "";
        rows[row] =
          line.slice(0, column) + line.slice(column + count());
        break;
      }
      default:
        break;
    }
  };

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index] ?? "";
    if (char === "\r") {
      if (input[index + 1] === "\n") {
        index += 1;
        newline();
      } else {
        column = 0;
      }
      continue;
    }
    if (char === "\n") {
      newline();
      continue;
    }
    if (char === "\b") {
      column = Math.max(0, column - 1);
      continue;
    }
    if (char === "\t") {
      const target = column + (4 - (column % 4));
      while (column < target) {
        write(" ");
      }
      continue;
    }
    if (char === "\u001B") {
      const next = input[index + 1];
      if (next === "[") {
        let end = index + 2;
        while (end < input.length) {
          const code = input.charCodeAt(end);
          if (code >= 0x40 && code <= 0x7e) {
            break;
          }
          end += 1;
        }
        if (end >= input.length) {
          break;
        }
        applyCsi(input[end] ?? "", input.slice(index + 2, end));
        index = end;
        continue;
      }
      if (next === "]") {
        let end = index + 2;
        while (
          end < input.length &&
          input[end] !== "\u0007" &&
          !(input[end] === "\u001B" && input[end + 1] === "\\")
        ) {
          end += 1;
        }
        index = input[end] === "\u001B" ? end + 1 : end;
        continue;
      }
      if (next === "(" || next === ")" || next === "#" || next === "%") {
        index += 2;
        continue;
      }
      index += 1;
      continue;
    }
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) {
      continue;
    }
    write(char);
  }

  return rows
    .map((line) =>
      line
        .replace(/----\s*More\s*----|--More--/gi, "")
        .replace(/[ \t]+$/g, ""),
    )
    .join("\n");
}

export function consumeMorePrompts(
  text: string,
  sendContinuation: () => void,
): string {
  const markerPattern = /----\s*More\s*----|--More--/gi;
  const markerCount = text.match(markerPattern)?.length ?? 0;
  for (let index = 0; index < markerCount; index += 1) {
    sendContinuation();
  }
  // Preserve the erased marker's columns so a later backspace/CSI erase
  // sequence cannot consume real configuration text that preceded it.
  return text.replace(markerPattern, (match) => " ".repeat(match.length));
}

export function consumeConfirmationPrompts(
  text: string,
  pattern: RegExp,
  startOffset: number,
  limit: number,
): { count: number; nextOffset: number } {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const matcher = new RegExp(pattern.source, flags);
  matcher.lastIndex = startOffset;
  let count = 0;
  let nextOffset = startOffset;
  while (count < limit) {
    const match = matcher.exec(text);
    if (!match) {
      break;
    }
    count += 1;
    nextOffset = matcher.lastIndex;
    if (match[0].length === 0) {
      break;
    }
  }
  return { count, nextOffset };
}

interface WlanColumnDefinition<Key extends string> {
  key: Key;
  patterns: RegExp[];
  required: boolean;
}

function assertWlanViewReadable(
  normalized: string,
  label: string,
): void {
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "VIEW_UNSUPPORTED",
      `The device rejected the ${label} readback command.`,
      { outputExcerpt: normalized.slice(0, 2000) },
    );
  }
}

function wlanCell(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? "";
  return normalized === "" || normalized === "-" || normalized === "--"
    ? null
    : normalized;
}

function wlanInteger(value: string | null | undefined): number | null {
  return /^\d+$/.test(value?.trim() ?? "") ? Number(value) : null;
}

function wlanIpv4(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? "";
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(normalized) ? normalized : null;
}

function wlanMac(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? "";
  return /^(?:[0-9A-F]{4}[-:]){2}[0-9A-F]{4}$|^(?:[0-9A-F]{2}[-:]){5}[0-9A-F]{2}$/i.test(
    normalized,
  )
    ? normalized
    : null;
}

function wlanApState(value: string | null | undefined): string | null {
  return (
    value?.match(/\b(?:nor|fault|idle|commit-failed)\b/i)?.[0]?.toLowerCase() ??
    null
  );
}

function wlanVapStatus(value: string | null | undefined): "ON" | "OFF" | null {
  return (
    value?.match(/\b(?:ON|OFF)\b/i)?.[0]?.toUpperCase() as
      | "ON"
      | "OFF"
      | undefined
  ) ?? null;
}

function findWlanTable<Key extends string>(
  lines: string[],
  definitions: Array<WlanColumnDefinition<Key>>,
): { headerIndex: number; columns: Array<{ key: Key; start: number }> } | null {
  for (let headerIndex = 0; headerIndex < lines.length; headerIndex += 1) {
    const line = lines[headerIndex] ?? "";
    const positions = definitions.map((definition) => {
      const index = definition.patterns
        .map((pattern) => pattern.exec(line)?.index ?? -1)
        .find((candidate) => candidate >= 0);
      return { definition, index: index ?? -1 };
    });
    if (
      positions.some(
        ({ definition, index }) => definition.required && index < 0,
      )
    ) {
      continue;
    }
    const columns = positions
      .filter(
        (position): position is { definition: WlanColumnDefinition<Key>; index: number } =>
          position.index >= 0,
      )
      .sort((left, right) => left.index - right.index)
      .map(({ definition, index }) => ({ key: definition.key, start: index }));
    if (new Set(columns.map((column) => column.start)).size !== columns.length) {
      continue;
    }
    return { headerIndex, columns };
  }
  return null;
}

function readWlanTableRows<Key extends string>(
  lines: string[],
  table: { headerIndex: number; columns: Array<{ key: Key; start: number }> },
): Array<Map<Key, string>> {
  const rows: Array<Map<Key, string>> = [];
  for (const line of lines.slice(table.headerIndex + 1)) {
    if (line.trim() === "" || /^\s*-+\s*$/.test(line)) {
      continue;
    }
    const row = new Map<Key, string>();
    table.columns.forEach((column, index) => {
      const nextStart = table.columns[index + 1]?.start ?? line.length;
      row.set(column.key, line.slice(column.start, nextStart).trim());
    });
    if ([...row.values()].some((value) => value !== "")) {
      rows.push(row);
    }
  }
  return rows;
}

export function parseWlanApTable(output: string): WlanApObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  assertWlanViewReadable(normalized, "WLAN AP");
  const lines = normalized.split("\n");
  const table = findWlanTable<keyof WlanApEntry>(lines, [
    {
      key: "apId",
      patterns: [/\b(?:AP\s+)?ID\b/i],
      required: true,
    },
    {
      key: "macAddress",
      patterns: [/\bAP\s+MAC\b/i, /\bMAC\b/i],
      required: true,
    },
    {
      key: "name",
      patterns: [/\b(?:AP\s+)?Name\b/i],
      required: true,
    },
    { key: "group", patterns: [/\bGroup\b/i], required: false },
    {
      key: "ipAddress",
      patterns: [/\bIP(?:\s+Address)?\b/i],
      required: false,
    },
    { key: "type", patterns: [/\bType\b/i], required: false },
    { key: "state", patterns: [/\bState\b/i], required: true },
    { key: "staCount", patterns: [/\bSTA\b/i], required: false },
    { key: "uptime", patterns: [/\bUptime\b/i], required: false },
  ]);
  const entries: WlanApEntry[] = [];
  let sawDataLine = false;

  if (table !== null) {
    for (const row of readWlanTableRows(lines, table)) {
      const apId = wlanInteger(row.get("apId"));
      const macAddress = wlanMac(row.get("macAddress"));
      if (apId === null || macAddress === null) {
        continue;
      }
      sawDataLine = true;
      const name = wlanCell(row.get("name"));
      const state = wlanApState(row.get("state"));
      if (name === null || state === null) {
        throw new AppError(
          "VIEW_UNSUPPORTED",
          "Could not parse the Huawei WLAN AP table.",
          { outputExcerpt: normalized.slice(0, 2000) },
        );
      }
      entries.push({
        apId,
        macAddress,
        name,
        group: wlanCell(row.get("group")),
        ipAddress: wlanIpv4(row.get("ipAddress")),
        type: wlanCell(row.get("type")),
        state,
        staCount: wlanInteger(row.get("staCount")),
        uptime: wlanCell(row.get("uptime")),
      });
    }
  }

  if (entries.length === 0) {
    for (const line of lines) {
      const match =
        /^\s*(\d+)\s+((?:[0-9A-F]{4}[-:]){2}[0-9A-F]{4}|(?:[0-9A-F]{2}[-:]){5}[0-9A-F]{2})\s+(.*?)\s*$/i.exec(
          line,
        );
      if (!match) {
        continue;
      }
      const tokens = (match[3] ?? "").split(/\s+/).filter(Boolean);
      const stateIndex = tokens.findIndex((token) =>
        /^(?:nor|fault|idle|commit-failed)$/i.test(token),
      );
      sawDataLine = true;
      if (stateIndex < 1) {
        continue;
      }
      const name = tokens[0];
      const rawState = tokens[stateIndex];
      const state = wlanApState(rawState);
      if (name === undefined || state === null) {
        continue;
      }
      const ipAddress =
        tokens.slice(1, stateIndex).map(wlanIpv4).find((value) => value !== null) ??
        null;
      entries.push({
        apId: Number(match[1]),
        macAddress: match[2] ?? "",
        name,
        group: wlanCell(tokens[1]),
        ipAddress,
        type: wlanCell(tokens[stateIndex - 1]),
        state,
        staCount: wlanInteger(tokens[stateIndex + 1]),
        uptime: wlanCell(tokens.slice(stateIndex + 2).join(" ")),
      });
    }
  }

  if (sawDataLine && entries.length === 0) {
    throw new AppError(
      "VIEW_UNSUPPORTED",
      "Could not parse the Huawei WLAN AP table.",
      { outputExcerpt: normalized.slice(0, 2000) },
    );
  }
  return {
    kind: "wlan_ap",
    entries,
    apCount: entries.length,
    onlineCount: entries.filter((entry) => entry.state === "nor").length,
  };
}

export function parseWlanApRegistrationConfiguration(
  apId: number,
  output: string,
  prompt: string,
): WlanApConfigObservation {
  return parseWlanApRegistrationBody(
    apId,
    output,
    prompt,
    "CLI_COMMAND_REJECTED",
  );
}

export function parseSavedWlanApRegistrationConfiguration(
  apId: number,
  output: string,
  prompt: string,
): WlanApConfigObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (isSavedConfigurationFileMissing(normalized)) {
    return emptyWlanApConfigObservation(apId, prompt, output);
  }
  return parseWlanApRegistrationBody(
    apId,
    normalized,
    prompt,
    "CONFIGURATION_SAVE_VERIFY_FAILED",
  );
}

export function parseWlanApRegistryConfiguration(
  output: string,
  prompt: string,
): WlanApConfigObservation[] {
  return parseWlanApRegistryBody(
    output,
    prompt,
    "CLI_COMMAND_REJECTED",
  );
}

export function parseSavedWlanApRegistryConfiguration(
  output: string,
  prompt: string,
): WlanApConfigObservation[] {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (isSavedConfigurationFileMissing(normalized)) {
    return [];
  }
  return parseWlanApRegistryBody(
    normalized,
    prompt,
    "CONFIGURATION_SAVE_VERIFY_FAILED",
  );
}

function parseWlanApRegistrationBody(
  apId: number,
  output: string,
  prompt: string,
  parseErrorCode: AppError["code"],
): WlanApConfigObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      parseErrorCode,
      "The device rejected the WLAN AP registration readback command.",
      {
        apId,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  const match = findWlanApRegistryMatch(normalized, apId);
  if (match === null) {
    return emptyWlanApConfigObservation(apId, prompt, output);
  }
  const block = sliceWlanApRegistryBlock(normalized, match.index, match.indent);
  const name =
    /^\s*ap-name\s+(\S+)\s*$/im.exec(block)?.[1]?.trim() ?? null;
  const group =
    /^\s*ap-group\s+(\S+)\s*$/im.exec(block)?.[1]?.trim() ?? "default";
  return {
    apId,
    exists: true,
    macAddress: wlanApMacCommand(match.header),
    name,
    group,
    prompt,
    output,
  };
}

function parseWlanApRegistryBody(
  output: string,
  prompt: string,
  parseErrorCode: AppError["code"],
): WlanApConfigObservation[] {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      parseErrorCode,
      "The device rejected the WLAN AP registration readback command.",
      {
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  const entries: WlanApConfigObservation[] = [];
  const seen = new Set<number>();
  for (const match of normalized.matchAll(/^(\s*)ap-id\s+(\d+)\b(.*)$/gim)) {
    const apId = Number(match[2]);
    if (!Number.isInteger(apId) || seen.has(apId)) {
      continue;
    }
    seen.add(apId);
    const indent = (match[1] ?? "").replace(/\t/g, "    ").length;
    const index = match.index ?? 0;
    const header = match[3] ?? "";
    const block = sliceWlanApRegistryBlock(normalized, index, indent);
    const name =
      /^\s*ap-name\s+(\S+)\s*$/im.exec(block)?.[1]?.trim() ?? null;
    const group =
      /^\s*ap-group\s+(\S+)\s*$/im.exec(block)?.[1]?.trim() ?? "default";
    entries.push({
      apId,
      exists: true,
      macAddress: wlanApMacCommand(header),
      name,
      group,
      prompt,
      output,
    });
  }
  return entries;
}

function findWlanApRegistryMatch(
  text: string,
  apId: number,
): { index: number; indent: number; header: string } | null {
  for (const match of text.matchAll(/^(\s*)ap-id\s+(\d+)\b(.*)$/gim)) {
    if (Number(match[2]) !== apId) {
      continue;
    }
    return {
      index: match.index ?? 0,
      indent: (match[1] ?? "").replace(/\t/g, "    ").length,
      header: match[3] ?? "",
    };
  }
  return null;
}

function sliceWlanApRegistryBlock(
  text: string,
  headerIndex: number,
  headerIndent: number,
): string {
  const headerEnd = text.indexOf("\n", headerIndex);
  if (headerEnd < 0) {
    return "";
  }
  const retained: string[] = [];
  for (const line of text.slice(headerEnd + 1).split("\n")) {
    const trimmed = line.trim();
    const indent = /^\s*/.exec(line)?.[0].replace(/\t/g, "    ").length ?? 0;
    if (trimmed === "") {
      retained.push(line);
      continue;
    }
    if (trimmed === "#" || indent <= headerIndent) {
      break;
    }
    retained.push(line);
  }
  return retained.join("\n");
}

function wlanApMacCommand(value: string | null | undefined): string | null {
  const raw =
    /\bap-mac\s+([0-9A-Fa-f]{4}(?:[-:][0-9A-Fa-f]{4}){2}|[0-9A-Fa-f]{2}(?:[-:][0-9A-Fa-f]{2}){5})\b/i.exec(
      value ?? "",
    )?.[1] ?? value;
  const normalized = normalizeMacAddress(raw);
  if (normalized === null) {
    return null;
  }
  return normalized
    .toLowerCase()
    .replace(/^(.{4})(.{4})(.{4})$/, "$1-$2-$3");
}

function emptyWlanApConfigObservation(
  apId: number,
  prompt: string,
  output: string,
): WlanApConfigObservation {
  return {
    apId,
    exists: false,
    macAddress: null,
    name: null,
    group: null,
    prompt,
    output,
  };
}

export interface WlanApGroupObservation {
  groups: string[];
  prompt: string;
  output: string;
}

export function parseWlanApGroups(
  output: string,
  prompt: string,
): WlanApGroupObservation {
  return parseWlanApGroupsBody(
    output,
    prompt,
    "CLI_COMMAND_REJECTED",
  );
}

export function parseSavedWlanApGroups(
  output: string,
  prompt: string,
): WlanApGroupObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (isSavedConfigurationFileMissing(normalized)) {
    return { groups: [], prompt, output };
  }
  return parseWlanApGroupsBody(
    normalized,
    prompt,
    "CONFIGURATION_SAVE_VERIFY_FAILED",
  );
}

function parseWlanApGroupsBody(
  output: string,
  prompt: string,
  parseErrorCode: AppError["code"],
): WlanApGroupObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      parseErrorCode,
      "The device rejected the WLAN AP-group readback command.",
      {
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  const groups = [
    ...normalized.matchAll(/^\s*ap-group\s+name\s+(\S+)\s*$/gim),
  ].map((match) => match[1] ?? "");
  return {
    groups: [...new Set(groups.filter((name) => name.length > 0))],
    prompt,
    output,
  };
}

export function parseWlanVapTable(output: string): WlanVapObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  assertWlanViewReadable(normalized, "WLAN VAP");
  const lines = normalized.split("\n");
  const table = findWlanTable<keyof WlanVapEntry>(lines, [
    {
      key: "apId",
      patterns: [/\bAP\s+ID\b/i, /^\s*ID\b/i],
      required: true,
    },
    {
      key: "apName",
      patterns: [/\bAP\s+Name\b/i],
      required: false,
    },
    {
      key: "radio",
      patterns: [/\bRadio\b/i, /\bRfID\b/i],
      required: false,
    },
    {
      key: "wlanId",
      patterns: [/\bWLAN(?:\s+ID)?\b/i, /\bWID\b/i],
      required: false,
    },
    { key: "ssid", patterns: [/\bSSID\b/i], required: false },
    { key: "status", patterns: [/\bStatus\b/i], required: true },
    {
      key: "authType",
      patterns: [/\bAuth\s+type\b/i],
      required: false,
    },
    { key: "staCount", patterns: [/\bSTA\b/i], required: false },
    { key: "vlan", patterns: [/\bVLAN\b/i], required: false },
    { key: "bssid", patterns: [/\bBSSID\b/i], required: false },
  ]);
  const entries: WlanVapEntry[] = [];
  let sawDataLine = false;

  if (table !== null) {
    for (const row of readWlanTableRows(lines, table)) {
      const apId = wlanInteger(row.get("apId"));
      const status = wlanVapStatus(row.get("status"));
      if (apId === null || status === null) {
        continue;
      }
      sawDataLine = true;
      entries.push({
        apId,
        apName: wlanCell(row.get("apName")),
        radio: wlanInteger(row.get("radio")),
        wlanId: wlanInteger(row.get("wlanId")),
        ssid: wlanCell(row.get("ssid")),
        status,
        authType: wlanCell(row.get("authType")),
        staCount: wlanInteger(row.get("staCount")),
        vlan: wlanInteger(row.get("vlan")),
        bssid: wlanMac(row.get("bssid")),
      });
    }
  }

  if (entries.length === 0) {
    for (const line of lines) {
      const match = /^\s*(\d+)\s+(\S+)\s+(.*?)\s*$/.exec(line);
      if (!match) {
        continue;
      }
      const trailing = (match[3] ?? "").split(/\s+/).filter(Boolean);
      const statusIndex = trailing.findIndex((token) =>
        /^(?:ON|OFF|UP|DOWN)$/i.test(token),
      );
      if (statusIndex < 0) {
        continue;
      }
      sawDataLine = true;
      const status = wlanVapStatus(trailing[statusIndex]);
      if (status === null) {
        continue;
      }
      const beforeStatus = trailing.slice(0, statusIndex);
      const afterStatus = trailing.slice(statusIndex + 1);
      const radio = wlanInteger(beforeStatus[0]);
      const wlanId = wlanInteger(beforeStatus[1]);
      const authType =
        afterStatus.find((token) =>
          /^(?:OPEN|WEP|WPA(?:2)?(?:-PSK)?|WPA\/WPA2-PSK)$/i.test(token),
        ) ?? null;
      const staCount =
        afterStatus.find((token) => wlanInteger(token) !== null) ?? null;
      const ssid =
        [...afterStatus]
          .reverse()
          .find(
            (token) =>
              wlanCell(token) !== null &&
              wlanInteger(token) === null &&
              wlanMac(token) === null &&
              !/^(?:OPEN|WEP|WPA(?:2)?(?:-PSK)?|WPA\/WPA2-PSK)$/i.test(token),
          ) ?? null;
      entries.push({
        apId: Number(match[1]),
        apName: wlanCell(match[2]),
        radio,
        wlanId,
        ssid: wlanCell(ssid),
        status,
        authType: wlanCell(authType),
        staCount: wlanInteger(staCount),
        vlan:
          afterStatus
            .map(wlanInteger)
            .find(
              (value) =>
                value !== null && value >= 1 && value <= 4094,
            ) ?? null,
        bssid: afterStatus.map(wlanMac).find((value) => value !== null) ?? null,
      });
    }
  }

  if (sawDataLine && entries.length === 0) {
    throw new AppError(
      "VIEW_UNSUPPORTED",
      "Could not parse the Huawei WLAN VAP table.",
      { outputExcerpt: normalized.slice(0, 2000) },
    );
  }
  const ssidCounts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.ssid !== null) {
      ssidCounts.set(entry.ssid, (ssidCounts.get(entry.ssid) ?? 0) + 1);
    }
  }
  return {
    kind: "wlan_vap",
    entries,
    vapCount: entries.length,
    bySsid: Object.fromEntries(ssidCounts),
    ssids: [...ssidCounts.keys()],
  };
}

export function parseWlanStationTable(output: string): WlanStationObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  assertWlanViewReadable(normalized, "WLAN station");
  const lines = normalized.split("\n");
  const table = findWlanTable<keyof WlanStationEntry>(lines, [
    {
      key: "macAddress",
      patterns: [/\b(?:STA\s+)?MAC\b/i],
      required: true,
    },
    {
      key: "apName",
      patterns: [/\bAP\s+Name\b/i],
      required: false,
    },
    { key: "radio", patterns: [/\bRadio\b/i], required: false },
    { key: "ssid", patterns: [/\bSSID\b/i], required: false },
    { key: "vlan", patterns: [/\bVLAN\b/i], required: false },
    {
      key: "ipAddress",
      patterns: [/\bIP(?:\s+Address)?\b/i],
      required: false,
    },
  ]);
  const entries: WlanStationEntry[] = [];
  let sawDataLine = false;

  if (table !== null) {
    for (const row of readWlanTableRows(lines, table)) {
      const macAddress = wlanMac(row.get("macAddress"));
      if (macAddress === null) {
        continue;
      }
      sawDataLine = true;
      entries.push({
        macAddress,
        apName: wlanCell(row.get("apName")),
        radio: wlanInteger(row.get("radio")),
        ssid: wlanCell(row.get("ssid")),
        vlan: wlanInteger(row.get("vlan")),
        ipAddress: wlanIpv4(row.get("ipAddress")),
      });
    }
  }

  if (entries.length === 0) {
    for (const line of lines) {
      const match =
        /^\s*((?:[0-9A-F]{4}[-:]){2}[0-9A-F]{4}|(?:[0-9A-F]{2}[-:]){5}[0-9A-F]{2})\s+(.*?)\s*$/i.exec(
          line,
        );
      if (!match) {
        continue;
      }
      sawDataLine = true;
      const tokens = (match[2] ?? "").split(/\s+/).filter(Boolean);
      const ipIndex = tokens.findIndex((token) => wlanIpv4(token) !== null);
      const radio = wlanInteger(tokens[1]);
      const vlan =
        tokens
          .slice(2, ipIndex < 0 ? tokens.length : ipIndex)
          .map(wlanInteger)
          .find(
            (value) => value !== null && value >= 1 && value <= 4094,
          ) ?? null;
      entries.push({
        macAddress: match[1] ?? "",
        apName: wlanCell(tokens[0]),
        radio,
        ssid:
          tokens[2] !== undefined && wlanInteger(tokens[2]) === null
            ? wlanCell(tokens[2])
            : null,
        vlan,
        ipAddress: ipIndex < 0 ? null : wlanIpv4(tokens[ipIndex]),
      });
    }
  }

  if (sawDataLine && entries.length === 0) {
    throw new AppError(
      "VIEW_UNSUPPORTED",
      "Could not parse the Huawei WLAN station table.",
      { outputExcerpt: normalized.slice(0, 2000) },
    );
  }
  return {
    kind: "wlan_station",
    entries,
    stationCount: entries.length,
  };
}

export function parseStpBrief(output: string): StpBriefObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "VIEW_UNSUPPORTED",
      "The device rejected the STP brief readback command.",
      { outputExcerpt: normalized.slice(0, 2000) },
    );
  }
  const entries = normalized
    .split("\n")
    .flatMap((line) => {
      const match =
        /^\s*(\d+)\s+(\S+)\s+(ROOT|DESI|ALTE|BACK|MAST)\s+(FORWARDING|DISCARDING|LEARNING|LISTENING)(?:\s+(.*?))?\s*$/i.exec(
          line,
        );
      if (!match) {
        return [];
      }
      return [
        {
          msti: Number(match[1]),
          port: match[2] ?? "",
          role: (match[3] ?? "").toUpperCase(),
          stpState: (match[4] ?? "").toUpperCase(),
          protection: match[5]?.trim() || null,
        },
      ];
    });
  const discardingPorts = [
    ...new Set(
      entries
        .filter((entry) => entry.stpState === "DISCARDING")
        .map((entry) => entry.port),
    ),
  ].sort();
  return {
    kind: "stp",
    entries,
    portCount: entries.length,
    forwardingCount: entries.filter((entry) => entry.stpState === "FORWARDING")
      .length,
    discardingCount: entries.filter((entry) => entry.stpState === "DISCARDING")
      .length,
    discardingPorts,
  };
}

export function parseVrrpBrief(output: string): VrrpBriefObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "VIEW_UNSUPPORTED",
      "The device rejected the VRRP brief readback command.",
      { outputExcerpt: normalized.slice(0, 2000) },
    );
  }
  const groups = normalized
    .split("\n")
    .flatMap((line) => {
      const match =
        /^\s*(\d+)\s+(Master|Backup|Initialize)\s+(\S+)\s+(\S+)(?:\s+(\d{1,3}(?:\.\d{1,3}){3}))?\s*$/i.exec(
          line,
        );
      if (!match) {
        return [];
      }
      const vrid = Number(match[1]);
      if (!Number.isInteger(vrid) || vrid < 1 || vrid > 255) {
        throw new AppError(
          "VIEW_UNSUPPORTED",
          "Could not parse the Huawei VRRP brief table.",
          {
            line: line.slice(0, 2000),
            outputExcerpt: normalized.slice(0, 2000),
          },
        );
      }
      return [
        {
          interfaceName: match[3] ?? "",
          vrid,
          state: (match[2] ?? "").toUpperCase(),
          type: match[4] ?? null,
          virtualIp: match[5] ?? null,
        },
      ];
    });
  return {
    kind: "vrrp",
    groups,
    groupCount: groups.length,
  };
}

export function parseStpPriorityConfiguration(
  output: string,
  prompt: string,
): StpPriorityObservation {
  return parseStpPriorityBody(
    output,
    prompt,
    "CLI_COMMAND_REJECTED",
  );
}

export function parseSavedStpPriorityConfiguration(
  output: string,
  prompt: string,
): StpPriorityObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (isSavedConfigurationFileMissing(normalized)) {
    return {
      priority: 32768,
      explicitPriority: false,
      brief: null,
      prompt,
      output,
    };
  }
  return parseStpPriorityBody(
    normalized,
    prompt,
    "CONFIGURATION_SAVE_VERIFY_FAILED",
  );
}

function parseStpPriorityBody(
  output: string,
  prompt: string,
  parseErrorCode: AppError["code"],
): StpPriorityObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      parseErrorCode,
      "The device rejected the STP priority configuration readback command.",
      {
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  const priorities = [
    ...normalized.matchAll(
      /^\s*stp(?:\s+instance\s+0)?\s+priority\s+(\d+)\s*$/gim,
    ),
  ].map((match) => Number(match[1]));
  if (priorities.length === 0) {
    return {
      priority: 32768,
      explicitPriority: false,
      brief: null,
      prompt,
      output,
    };
  }
  if (
    priorities.some(
      (priority) =>
        !Number.isInteger(priority) ||
        priority < 0 ||
        priority > 61440 ||
        priority % 4096 !== 0,
    ) ||
    new Set(priorities).size !== 1
  ) {
    throw new AppError(
      parseErrorCode,
      "Could not parse the Huawei STP bridge priority.",
      {
        priorities,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  return {
    priority: priorities[0] as number,
    explicitPriority: true,
    brief: null,
    prompt,
    output,
  };
}

export function parseArpTable(output: string): Record<string, unknown> {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "VIEW_UNSUPPORTED",
      "The device rejected the ARP readback command.",
      { outputExcerpt: normalized.slice(0, 2000) },
    );
  }
  const interfacePattern =
    /^(?:(?:XGigabitEthernet|GigabitEthernet|Ethernet|10GE|40GE|100GE|XGE|GE|Eth)\d+(?:\/\d+){1,3}|Vlanif\d+)$/i;
  const entries: Array<{
    ipAddress: string;
    macAddress: string;
    expire: number | null;
    type: string | null;
    interfaceName: string | null;
    vlan: number | null;
  }> = [];
  for (const line of normalized.split("\n")) {
    const match =
      /^\s*((?:\d{1,3}\.){3}\d{1,3})\s+((?:[0-9A-F]{4}[-:]){2}[0-9A-F]{4}|(?:[0-9A-F]{2}[-:]){5}[0-9A-F]{2})\s*(.*?)\s*$/i.exec(
        line,
      );
    if (match) {
      const trailingTokens = (match[3] ?? "").split(/\s+/).filter(Boolean);
      const interfaceIndex = trailingTokens.findIndex((token) =>
        interfacePattern.test(token),
      );
      const interfaceName =
        interfaceIndex >= 0 ? trailingTokens[interfaceIndex] ?? null : null;
      const interfaceVlan =
        interfaceName === null
          ? null
          : /^Vlanif(\d+)$/i.exec(interfaceName)?.[1];
      const explicitVlan =
        interfaceIndex < 0
          ? null
          : trailingTokens
              .slice(interfaceIndex + 1)
              .map(Number)
              .find(
                (value) =>
                  Number.isInteger(value) && value >= 1 && value <= 4094,
              ) ?? null;
      const prefixTokens =
        interfaceIndex < 0
          ? trailingTokens
          : trailingTokens.slice(0, interfaceIndex);
      const expire =
        /^\d+$/.test(prefixTokens[0] ?? "")
          ? Number(prefixTokens.shift())
          : null;
      entries.push({
        ipAddress: match[1] ?? "",
        macAddress: match[2] ?? "",
        expire,
        type: prefixTokens.length > 0 ? prefixTokens.join(" ") : null,
        interfaceName,
        vlan:
          explicitVlan ??
          (interfaceVlan === undefined ? null : Number(interfaceVlan)),
      });
      continue;
    }
    const continuationVlan = /^\s+(\d{1,4})\s*$/.exec(line);
    const previous = entries.at(-1);
    if (
      continuationVlan &&
      previous !== undefined &&
      previous.vlan === null &&
      !/^Vlanif\d+$/i.test(previous.interfaceName ?? "")
    ) {
      const vlan = Number(continuationVlan[1]);
      if (Number.isInteger(vlan) && vlan >= 1 && vlan <= 4094) {
        previous.vlan = vlan;
      }
    }
  }
  return {
    kind: "arp",
    entryCount: entries.length,
    entries,
  };
}

export function parseDhcpPools(output: string): Record<string, unknown> {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "VIEW_UNSUPPORTED",
      "The device rejected the DHCP pool readback command.",
      { outputExcerpt: normalized.slice(0, 2000) },
    );
  }
  const pools: Array<Record<string, unknown>> = [];
  let current: Record<string, unknown> | null = null;
  let summaryMode = false;
  const totals: Record<"total" | "used" | "idle" | "expired" | "conflict" | "disable", number | null> = {
    total: null,
    used: null,
    idle: null,
    expired: null,
    conflict: null,
    disable: null,
  };

  const finishCurrent = () => {
    if (
      current &&
      Object.keys(current).some(
        (key) => key !== "name" && current?.[key] !== null,
      )
    ) {
      pools.push(current);
    } else if (current?.name !== null && current?.name !== undefined) {
      pools.push(current);
    }
    current = null;
  };
  const numeric = (value: string): number | null => {
    return /^\d+$/.test(value) ? Number(value) : null;
  };
  const statisticKeys = [
    "total",
    "used",
    "idle",
    "expired",
    "conflict",
    "disable",
  ] as const;

  for (const line of normalized.split("\n")) {
    if (/^\s*IP address Statistic\s*$/i.test(line)) {
      finishCurrent();
      summaryMode = true;
      continue;
    }
    for (const match of line.matchAll(
      /([A-Za-z][A-Za-z0-9 _-]*?)\s*:\s*([^:]*?)(?=\s{2,}[A-Za-z][A-Za-z0-9 _-]*\s*:|$)/g,
    )) {
      const key = (match[1] ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "");
      const value = (match[2] ?? "").trim();
      if (["poolname", "pool", "ippool"].includes(key)) {
        finishCurrent();
        summaryMode = false;
        current = {
          name: value || null,
          poolNo: null,
          gateway: null,
          mask: null,
          total: null,
          used: null,
          idle: null,
          expired: null,
          conflict: null,
          disable: null,
        };
        continue;
      }
      if (
        current === null &&
        !summaryMode &&
        ["poolno", ...statisticKeys].includes(key)
      ) {
        current = {
          name: null,
          poolNo: null,
          gateway: null,
          mask: null,
          total: null,
          used: null,
          idle: null,
          expired: null,
          conflict: null,
          disable: null,
        };
      }

      if (key === "poolno" && current !== null) {
        current.poolNo = numeric(value);
      } else if (key.startsWith("gateway") && current !== null) {
        current.gateway = value || null;
      } else if (key === "mask" && current !== null) {
        current.mask = value || null;
      } else if (
        statisticKeys.includes(key as (typeof statisticKeys)[number])
      ) {
        const statisticKey = key as (typeof statisticKeys)[number];
        const statisticValue = numeric(value);
        if (summaryMode) {
          totals[statisticKey] = statisticValue;
        } else if (current !== null) {
          current[statisticKey] = statisticValue;
        }
      }
    }
  }
  finishCurrent();
  return {
    kind: "dhcp_pool",
    poolCount: pools.length,
    pools,
    totals,
    ...totals,
  };
}

export function parseDhcpPoolConfiguration(
  poolName: string,
  output: string,
  prompt: string,
): DhcpPoolObservation {
  return parseDhcpPoolConfigurationBody(
    poolName,
    output,
    prompt,
    "CLI_COMMAND_REJECTED",
  );
}

export function parseSavedDhcpPoolConfiguration(
  poolName: string,
  output: string,
  prompt: string,
): DhcpPoolObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (isSavedConfigurationFileMissing(normalized)) {
    return dhcpPoolObservation(poolName, false, [], prompt, output);
  }
  return parseDhcpPoolConfigurationBody(
    poolName,
    normalized,
    prompt,
    "CONFIGURATION_SAVE_VERIFY_FAILED",
  );
}

export function parseDhcpPoolUsage(
  poolName: string,
  output: string,
  prompt: string,
): DhcpPoolUsageObservation {
  const facts = parseDhcpPools(output);
  const pools = Array.isArray(facts.pools)
    ? (facts.pools as Array<Record<string, unknown>>)
    : [];
  const pool = pools.find(
    (entry) =>
      typeof entry.name === "string" &&
      entry.name.toLowerCase() === poolName.toLowerCase(),
  );
  const totals =
    facts.totals !== null && typeof facts.totals === "object"
      ? (facts.totals as Record<string, unknown>)
      : {};
  const used =
    numericPoolStatistic(pool?.used) ??
    (pools.length === 1 ? numericPoolStatistic(totals.used) : null);
  const total =
    numericPoolStatistic(pool?.total) ??
    (pools.length === 1 ? numericPoolStatistic(totals.total) : null);
  return {
    poolName,
    exists: pool !== undefined,
    used,
    total,
    prompt,
    output,
  };
}

export function parseCapwapSourceConfiguration(
  output: string,
  prompt: string,
): CapwapSourceObservation {
  return parseCapwapSourceFromConfiguration(
    output,
    prompt,
    "CLI_COMMAND_REJECTED",
  );
}

export function parseSavedCapwapSourceConfiguration(
  output: string,
  prompt: string,
): CapwapSourceObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (isSavedConfigurationFileMissing(normalized)) {
    return capwapSourceObservation(null, prompt, output);
  }
  return parseCapwapSourceFromConfiguration(
    normalized,
    prompt,
    "CONFIGURATION_SAVE_VERIFY_FAILED",
  );
}

function parseCapwapSourceFromConfiguration(
  output: string,
  prompt: string,
  parseErrorCode: AppError["code"],
): CapwapSourceObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      parseErrorCode,
      "The device rejected the CAPWAP source configuration readback command.",
      {
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  const matches = [
    ...normalized.matchAll(
      /^\s*capwap\s+source\s+interface\s+vlanif\s*(\d+)\s*$/gim,
    ),
  ];
  if (matches.length > 1) {
    throw new AppError(
      parseErrorCode,
      "Could not unambiguously parse the CAPWAP source interface.",
      {
        matches: matches.length,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  const vlanId = matches[0]?.[1] === undefined ? null : Number(matches[0][1]);
  if (
    vlanId !== null &&
    (!Number.isInteger(vlanId) || vlanId < 2 || vlanId > 4094)
  ) {
    throw new AppError(
      parseErrorCode,
      "Could not parse the CAPWAP source VLAN ID.",
      {
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  return capwapSourceObservation(vlanId, prompt, output);
}

function capwapSourceObservation(
  vlanId: number | null,
  prompt: string,
  output: string,
): CapwapSourceObservation {
  return {
    exists: vlanId !== null,
    vlanId,
    prompt,
    output,
  };
}

export function parseWlanServiceConfiguration(
  profileName: string,
  apGroup: string,
  wlanId: number,
  radio: 0 | 1 | "all",
  output: string,
  prompt: string,
): WlanServiceObservation {
  return parseWlanServiceFromConfiguration(
    profileName,
    apGroup,
    wlanId,
    radio,
    output,
    prompt,
    "CLI_COMMAND_REJECTED",
  );
}

export function parseSavedWlanServiceConfiguration(
  profileName: string,
  apGroup: string,
  wlanId: number,
  radio: 0 | 1 | "all",
  output: string,
  prompt: string,
): WlanServiceObservation {
  const normalized = normalizeHuaweiConsoleText(output);
  if (isSavedConfigurationFileMissing(normalized)) {
    return emptyWlanServiceObservation(
      profileName,
      apGroup,
      wlanId,
      radio,
      prompt,
      output,
    );
  }
  return parseWlanServiceFromConfiguration(
    profileName,
    apGroup,
    wlanId,
    radio,
    normalized,
    prompt,
    "CONFIGURATION_SAVE_VERIFY_FAILED",
  );
}

function parseWlanServiceFromConfiguration(
  profileName: string,
  apGroup: string,
  wlanId: number,
  radio: 0 | 1 | "all",
  output: string,
  prompt: string,
  parseErrorCode: AppError["code"],
): WlanServiceObservation {
  const normalized = normalizeHuaweiConsoleText(output);
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      parseErrorCode,
      "The device rejected the WLAN service configuration readback command.",
      {
        profileName,
        apGroup,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }

  const securityBlock = findNamedConfigurationBlock(
    normalized,
    "security-profile",
    profileName,
  );
  const ssidBlock = findNamedConfigurationBlock(
    normalized,
    "ssid-profile",
    profileName,
  );
  const vapBlock = findNamedConfigurationBlock(
    normalized,
    "vap-profile",
    profileName,
  );
  const groupBlock = findNamedConfigurationBlock(
    normalized,
    "ap-group",
    apGroup,
  );

  const securityLine =
    securityBlock === null
      ? null
      : /^\s*security\s+(.+?)\s*$/im.exec(securityBlock)?.[1] ?? null;
  let securityMode: "wpa2-psk-aes" | "open" | null = null;
  let hasCipher = false;
  let cipher: string | null = null;
  if (securityLine !== null) {
    const wpa2 = /^wpa2\s+psk\s+pass-phrase\s+(?:cipher\s+)?(\S+)\s+aes$/i.exec(
      securityLine,
    );
    if (wpa2) {
      securityMode = "wpa2-psk-aes";
      hasCipher = true;
      cipher = wpa2[1] ?? null;
    } else if (/^open$/i.test(securityLine)) {
      securityMode = "open";
    }
  } else if (securityBlock !== null) {
    securityMode = "open";
  }

  const ssid =
    ssidBlock === null
      ? null
      : /^\s*ssid\s+(.+?)\s*$/im.exec(ssidBlock)?.[1]?.trim() ?? null;
  const serviceVlanValue =
    vapBlock === null
      ? null
      : /^\s*service-vlan\s+vlan-id\s+(\d+)\s*$/im.exec(vapBlock)?.[1];
  const serviceVlanId =
    serviceVlanValue === undefined || serviceVlanValue === null
      ? null
      : Number(serviceVlanValue);
  const forwardModeLine =
    vapBlock === null
      ? null
      : /^\s*forward-mode\s+(\S+)\s*$/im.exec(vapBlock)?.[1]?.toLowerCase() ??
        null;
  const forwardMode: "direct-forward" | "tunnel" | null =
    vapBlock === null
      ? null
      : forwardModeLine === null
        ? "direct-forward"
        : forwardModeLine === "tunnel" ||
            forwardModeLine === "tunnel-forward"
          ? "tunnel"
          : forwardModeLine === "direct-forward"
            ? "direct-forward"
            : null;
  const ssidProfileLinked =
    vapBlock !== null &&
    new RegExp(
      `^\\s*ssid-profile\\s+${escapeRegExp(profileName)}\\s*$`,
      "im",
    ).test(vapBlock);
  const securityProfileLinked =
    vapBlock !== null &&
    new RegExp(
      `^\\s*security-profile\\s+${escapeRegExp(profileName)}\\s*$`,
      "im",
    ).test(vapBlock);
  const hasBinding = (radioValue: 0 | 1 | "all"): boolean =>
    groupBlock !== null &&
    (new RegExp(
      `^\\s*vap-profile\\s+${escapeRegExp(profileName)}\\s+wlan\\s+${wlanId}\\s+radio\\s+${radioValue}\\s*$`,
      "im",
    ).test(groupBlock) ||
      (radioValue !== "all" &&
        hasNestedRadioProfileBinding(
          groupBlock,
          profileName,
          wlanId,
          radioValue,
        )));
  const bindingPresent =
    hasBinding(radio) ||
    (radio === "all" && hasBinding(0) && hasBinding(1));
  const securityProfileExists = securityBlock !== null;
  const ssidProfileExists = ssidBlock !== null;
  const vapProfileExists = vapBlock !== null;
  return {
    profileName,
    apGroup,
    wlanId,
    radio,
    apGroupExists: groupBlock !== null,
    securityProfileExists,
    ssidProfileExists,
    vapProfileExists,
    bindingExists: bindingPresent,
    ssid,
    serviceVlanId,
    forwardMode,
    securityMode,
    hasCipher,
    cipher,
    exists:
      securityProfileExists &&
      ssidProfileExists &&
      vapProfileExists &&
      bindingPresent &&
      ssidProfileLinked &&
      securityProfileLinked,
    prompt,
    output,
  };
}

function emptyWlanServiceObservation(
  profileName: string,
  apGroup: string,
  wlanId: number,
  radio: 0 | 1 | "all",
  prompt: string,
  output: string,
): WlanServiceObservation {
  return {
    profileName,
    apGroup,
    wlanId,
    radio,
    apGroupExists: false,
    securityProfileExists: false,
    ssidProfileExists: false,
    vapProfileExists: false,
    bindingExists: false,
    ssid: null,
    serviceVlanId: null,
    forwardMode: null,
    securityMode: null,
    hasCipher: false,
    cipher: null,
    exists: false,
    prompt,
    output,
  };
}

function findNamedConfigurationBlock(
  text: string,
  kind: string,
  name: string,
): string | null {
  const normalized = normalizeHuaweiConsoleText(text);
  const lines = normalized.split("\n");
  const headerPattern = new RegExp(
    `^\\s*${escapeRegExp(kind)}\\s+name\\s+${escapeRegExp(name)}\\s*$`,
    "i",
  );
  const start = lines.findIndex((line) => headerPattern.test(line));
  if (start < 0) {
    return null;
  }
  const retained: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (trimmed === "" || trimmed === "#") {
      if (trimmed === "#") {
        break;
      }
      continue;
    }
    if (WLAN_NAMED_CONFIGURATION_BLOCK_PATTERN.test(line)) {
      break;
    }
    if (/^(?:interface|return|undo|vlan)\b/i.test(trimmed)) {
      break;
    }
    retained.push(line);
  }
  return retained.join("\n");
}

const WLAN_NAMED_CONFIGURATION_BLOCK_PATTERN =
  /^\s*(?:security-profile|ssid-profile|vap-profile|wds-profile|mesh-profile|traffic-profile|ap-group|radio-[25]g-profile|regulatory-domain-profile|air-scan-profile|rrm-profile|wids-spoof-profile|wids-profile|ap-system-profile|port-link-profile|wired-port-profile|serial-profile|dot1x-access-profile|mac-access-profile|mesh-handover-profile)\s+name\s+\S+/i;

function hasNestedRadioProfileBinding(
  groupBlock: string,
  profileName: string,
  wlanId: number,
  radioValue: 0 | 1,
): boolean {
  const lines = normalizeHuaweiConsoleText(groupBlock).split("\n");
  const radioPattern = /^\s*radio\s+([01])\s*$/;
  const bindingPattern = new RegExp(
    `^\\s*vap-profile\\s+${escapeRegExp(profileName)}\\s+wlan\\s+${wlanId}\\s*$`,
    "im",
  );
  for (let index = 0; index < lines.length; index += 1) {
    const radioMatch = radioPattern.exec(lines[index] ?? "");
    if (radioMatch === null || Number(radioMatch[1]) !== radioValue) {
      continue;
    }
    for (let childIndex = index + 1; childIndex < lines.length; childIndex += 1) {
      const childLine = lines[childIndex] ?? "";
      const trimmed = childLine.trim();
      if (trimmed === "") {
        continue;
      }
      if (
        trimmed === "#" ||
        radioPattern.test(childLine) ||
        WLAN_NAMED_CONFIGURATION_BLOCK_PATTERN.test(childLine)
      ) {
        break;
      }
      if (bindingPattern.test(childLine)) {
        return true;
      }
    }
  }
  return false;
}

function parseDhcpPoolConfigurationBody(
  poolName: string,
  output: string,
  prompt: string,
  parseErrorCode: AppError["code"],
): DhcpPoolObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      parseErrorCode,
      "The device rejected the DHCP pool configuration readback command.",
      {
        poolName,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }

  const dhcpEnabled = /^dhcp enable\s*$/im.test(normalized);
  const pools: DhcpPoolDefinition[] = [];
  for (const match of normalized.matchAll(/^ip pool\s+(\S+)\s*$/gim)) {
    const name = match[1] ?? "";
    const start = (match.index ?? 0) + match[0].length;
    const block = sliceIndentedConfigurationBlock(normalized.slice(start));
    const networkMatch =
      /^\s*network\s+(\S+)\s+mask\s+(\S+)\s*$/im.exec(block);
    const subnetMask = networkMatch?.[2] ?? null;
    const prefixLength =
      subnetMask === null ? null : ipv4PrefixFromMask(subnetMask);
    if (
      networkMatch === null ||
      networkMatch[1] === undefined ||
      subnetMask === null ||
      prefixLength === null
    ) {
      throw new AppError(
        parseErrorCode,
        "Could not parse the Huawei DHCP pool network and mask.",
        {
          poolName,
          configuredPoolName: name,
          outputExcerpt: normalized.slice(0, 2000),
          prompt,
        },
      );
    }
    const gateway =
      ipv4AddressesInLine(
        /^\s*gateway-list\s+(.+?)\s*$/im.exec(block)?.[1] ?? "",
      )[0] ?? null;
    const dnsList = ipv4AddressesInLine(
      /^\s*dns-list\s+(.+?)\s*$/im.exec(block)?.[1] ?? "",
    );
    const option43IpList = ipv4AddressesInLine(
      /^\s*option\s+43\s+sub-option\s+2\s+ip-address\s+(.+?)\s*$/im.exec(
        block,
      )?.[1] ?? "",
    );
    pools.push({
      poolName: name,
      network: networkMatch[1],
      prefixLength,
      subnetMask,
      gateway,
      dnsList,
      option43IpList,
    });
  }
  return dhcpPoolObservation(poolName, dhcpEnabled, pools, prompt, output);
}

function dhcpPoolObservation(
  poolName: string,
  dhcpEnabled: boolean,
  pools: DhcpPoolDefinition[],
  prompt: string,
  output: string,
): DhcpPoolObservation {
  const observed =
    pools.find(
      (pool) => pool.poolName.toLowerCase() === poolName.toLowerCase(),
    ) ?? null;
  return {
    poolName,
    exists: observed !== null,
    dhcpEnabled,
    network: observed?.network ?? null,
    prefixLength: observed?.prefixLength ?? null,
    subnetMask: observed?.subnetMask ?? null,
    gateway: observed?.gateway ?? null,
    dnsList: observed ? [...observed.dnsList] : [],
    option43IpList: observed ? [...(observed.option43IpList ?? [])] : [],
    pools: pools.map((pool) => ({
      ...pool,
      dnsList: [...pool.dnsList],
      option43IpList: [...(pool.option43IpList ?? [])],
    })),
    prompt,
    output,
  };
}

function ipv4AddressesInLine(value: string): string[] {
  return [...value.matchAll(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g)].map(
    (match) => match[0] ?? "",
  );
}

function numericPoolStatistic(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

export function parseDeviceModel(versionText: string): string | null {
  for (const line of versionText.replace(/\r\n?/g, "\n").split("\n")) {
    const prefixed =
      /\b(?:Huawei|Quidway)\s+((?:S|AR|AC|AP|CE|NE|CX|USG)\d[\w.-]*)/i.exec(
        line,
      );
    if (prefixed?.[1]) {
      return prefixed[1];
    }
    const standalone =
      /^\s*((?:S|AR|AC|AP|CE|NE|CX|USG)\d[\w.-]*)\s+/i.exec(line);
    if (standalone?.[1]) {
      return standalone[1];
    }
  }
  return null;
}

export function parseSaveStatus(
  currentOutput: string,
  savedOutput: string,
): SaveStatusObservation {
  const current = normalizeConfigurationForDigest(
    currentOutput,
    "The device rejected the current-configuration readback command.",
  );
  const savedFileMissing = isSavedConfigurationFileMissing(savedOutput);
  const saved = savedFileMissing
    ? null
    : normalizeConfigurationForDigest(
        savedOutput,
        "The device rejected the saved-configuration readback command.",
      );
  const inSync =
    saved !== null && current.sha256 !== null && current.sha256 === saved.sha256;
  return {
    kind: "save_status",
    savedFileExists: saved !== null,
    inSync,
    currentSha256: current.sha256,
    savedSha256: saved?.sha256 ?? null,
    currentLineCount: current.lineCount,
    savedLineCount: saved?.lineCount ?? null,
    ignoredCurrentCommentLines: current.ignoredCommentLines,
    ignoredSavedCommentLines: saved?.ignoredCommentLines ?? null,
  };
}

function normalizeConfigurationForDigest(
  output: string,
  rejectionMessage: string,
): {
  sha256: string | null;
  lineCount: number;
  ignoredCommentLines: number;
} {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError("VIEW_UNSUPPORTED", rejectionMessage, {
      outputExcerpt: normalized.slice(0, 2000),
    });
  }
  const retained: string[] = [];
  let ignoredCommentLines = 0;
  for (const line of normalized.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") {
      continue;
    }
    if (trimmed.startsWith("!")) {
      ignoredCommentLines += 1;
      continue;
    }
    retained.push(trimmed);
  }
  return {
    sha256: createHash("sha256").update(retained.join("\n")).digest("hex"),
    lineCount: retained.length,
    ignoredCommentLines,
  };
}

const HUAWEI_VRP_WELL_KNOWN_PORTS: Readonly<Record<string, number>> =
  Object.freeze({
    "ftp-data": 20,
    ftp: 21,
    ssh: 22,
    telnet: 23,
    smtp: 25,
    domain: 53,
    dns: 53,
    tftp: 69,
    www: 80,
    http: 80,
    pop3: 110,
    ntp: 123,
    snmp: 161,
    snmptrap: 162,
    bgp: 179,
    https: 443,
    syslog: 514,
  });

function normalizeHuaweiVrpPort(value: string | undefined): number | null {
  const token = value?.trim().toLowerCase();
  if (token === undefined || token === "") {
    return null;
  }
  if (/^\d+$/.test(token)) {
    const port = Number(token);
    return Number.isSafeInteger(port) && port >= 0 && port <= 65_535
      ? port
      : null;
  }
  return HUAWEI_VRP_WELL_KNOWN_PORTS[token] ?? null;
}

function configurationBlocks(output: string): string[] {
  return output
    .replace(/\r\n?/g, "\n")
    .replace(/^\s*return\s*$/gim, "")
    .split(/^\s*#\s*$/m)
    .map((block) =>
      block
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .join("\n"),
    )
    .filter((block) => block.length > 0);
}

function configurationBlocksPreservingIndent(output: string): string[] {
  return output
    .replace(/\r\n?/g, "\n")
    .replace(/^\s*return\s*$/gim, "")
    .split(/^\s*#\s*$/m)
    .map((block) =>
      block
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .join("\n"),
    )
    .filter((block) => block.length > 0);
}

function blockStartingWith(
  blocks: string[],
  header: string,
): string | null {
  const normalizedHeader = header.toLowerCase();
  return (
    blocks.find((block) => {
      const [firstLine = ""] = block.split("\n");
      return firstLine.toLowerCase() === normalizedHeader;
    }) ?? null
  );
}

function prefixLengthFromSubnetMask(subnetMask: string): number | null {
  const octets = subnetMask.split(".").map(Number);
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return null;
  }
  let prefixLength = 0;
  let sawZero = false;
  for (const octet of octets) {
    for (let bit = 7; bit >= 0; bit -= 1) {
      const set = ((octet >> bit) & 1) === 1;
      if (set && sawZero) {
        return null;
      }
      if (set) {
        prefixLength += 1;
      } else {
        sawZero = true;
      }
    }
  }
  return prefixLength;
}

export function parseInterfaceIpConfiguration(
  interfaceName: string,
  output: string,
  prompt: string,
  allowMissingSavedConfiguration = false,
): VlanifIpObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (
    allowMissingSavedConfiguration &&
    isSavedConfigurationFileMissing(normalized)
  ) {
    return {
      interfaceName,
      exists: false,
      ipAddress: null,
      prefixLength: null,
      subnetMask: null,
      prompt,
      output: normalized,
    };
  }
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CLI_COMMAND_REJECTED",
      "The device rejected the physical interface configuration readback.",
      {
        interfaceName,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  const block = blockStartingWith(
    configurationBlocks(normalized),
    `interface ${interfaceName}`,
  );
  const match = block
    ? /^\s*ip address\s+((?:\d{1,3}\.){3}\d{1,3})\s+((?:\d{1,3}\.){3}\d{1,3})\s*$/im.exec(
        block,
      )
    : null;
  const ipAddress = match?.[1] ?? null;
  const subnetMask = match?.[2] ?? null;
  const prefixLength =
    subnetMask === null ? null : prefixLengthFromSubnetMask(subnetMask);
  if (
    (ipAddress !== null && !isIpv4Literal(ipAddress)) ||
    (subnetMask !== null && prefixLength === null)
  ) {
    throw new AppError(
      "CLI_COMMAND_REJECTED",
      "The device returned an invalid physical interface IPv4 configuration.",
      {
        interfaceName,
        ipAddress,
        subnetMask,
        prompt,
      },
    );
  }
  return {
    interfaceName,
    exists: block !== null,
    ipAddress,
    prefixLength,
    subnetMask,
    prompt,
    output: normalized,
  };
}

export function parseNatConfiguration(
  output: string,
  prompt: string,
): NatTableObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  const outboundEntries: NatOutboundEntry[] = [];
  const serverEntries: NatServerEntry[] = [];
  const staticEntries: NatStaticEntry[] = [];
  const addressGroupEntries: NatAddressGroupEntry[] = [];
  const aclEntries: NatAclEntry[] = [];
  let currentInterface: string | null = null;
  let currentAcl: NatAclEntry | null = null;
  let currentAddressGroup: NatAddressGroupEntry | null = null;
  for (const line of normalized.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("!") || trimmed === "#") {
      continue;
    }
    const indentation = line.length - line.trimStart().length;
    const interfaceMatch = /^interface\s+(\S+)\s*$/i.exec(trimmed);
    if (indentation === 0 && interfaceMatch) {
      currentInterface = interfaceMatch[1] ?? null;
      currentAcl = null;
      currentAddressGroup = null;
      continue;
    }
    const aclMatch = /^acl\s+(?:number\s+)?(\d+)(?:\s+name\s+\S+)?\s*$/i.exec(
      trimmed,
    );
    if (indentation === 0 && aclMatch) {
      const aclDigits = aclMatch[1];
      if (aclDigits === undefined) {
        continue;
      }
      const aclNumber = Number(aclDigits);
      currentAcl = {
        aclNumber,
        type: aclNumber >= 2000 && aclNumber <= 2999 ? "basic" : "unknown",
        ruleCount: 0,
        rules: [],
        exists: true,
      };
      aclEntries.push(currentAcl);
      currentInterface = null;
      currentAddressGroup = null;
      continue;
    }
    const addressGroupMatch =
      /^nat\s+address-group\s+(\d+)(?:\s+(\S+)(?:\s+(\S+))?)?\s*$/i.exec(
        trimmed,
      );
    if (addressGroupMatch) {
      const groupDigits = addressGroupMatch[1];
      if (groupDigits === undefined) {
        continue;
      }
      const startIp = addressGroupMatch[2];
      const endIp = addressGroupMatch[3];
      currentAddressGroup = {
        groupId: Number(groupDigits),
        startIp: startIp ?? "",
        endIp: endIp ?? startIp ?? "",
      };
      addressGroupEntries.push(currentAddressGroup);
      currentInterface = null;
      currentAcl = null;
      continue;
    }
    if (
      indentation === 0 &&
      !/^nat\s+(?:outbound|server|static)\b/i.test(trimmed)
    ) {
      currentInterface = null;
      currentAcl = null;
      currentAddressGroup = null;
    }
    if (currentInterface !== null) {
      const outboundMatch =
        /^nat\s+outbound\s+(\d+)(?:\s+address-group\s+(\d+))?(?:\s+(no-pat))?\s*$/i.exec(
          trimmed,
        );
      if (outboundMatch) {
        const aclDigits = outboundMatch[1];
        if (aclDigits === undefined) {
          continue;
        }
        const groupDigits = outboundMatch[2];
        outboundEntries.push({
          interfaceName: currentInterface,
          aclNumber: Number(aclDigits),
          mode:
            groupDigits === undefined ? "easy_ip" : "address_group",
          addressGroupId:
            groupDigits === undefined ? null : Number(groupDigits),
          noPat: outboundMatch[3] !== undefined,
        });
        continue;
      }
      const serverMatch =
        /^nat\s+server\s+protocol\s+(tcp|udp)\s+global\s+(\S+)\s+(\S+)\s+inside\s+(\S+)\s+(\S+)\s*$/i.exec(
          trimmed,
        );
      if (serverMatch) {
        const protocol = serverMatch[1];
        const globalAddress = serverMatch[2];
        const globalPort = serverMatch[3];
        const insideIp = serverMatch[4];
        const insidePort = serverMatch[5];
        if (
          protocol === undefined ||
          globalAddress === undefined ||
          globalPort === undefined ||
          insideIp === undefined ||
          insidePort === undefined
        ) {
          continue;
        }
        const globalPortNumber = normalizeHuaweiVrpPort(globalPort);
        const insidePortNumber = normalizeHuaweiVrpPort(insidePort);
        if (globalPortNumber === null || insidePortNumber === null) {
          continue;
        }
        serverEntries.push({
          interfaceName: currentInterface,
          protocol: protocol.toLowerCase() as "tcp" | "udp",
          globalAddress,
          globalPort: globalPortNumber,
          insideIp,
          insidePort: insidePortNumber,
        });
        continue;
      }
      const staticMatch =
        /^nat\s+static\s+global\s+(\S+)\s+inside\s+(\S+)(?:\s+netmask\s+(\S+))?\s*$/i.exec(
          trimmed,
        );
      if (staticMatch) {
        const globalIp = staticMatch[1];
        const insideIp = staticMatch[2];
        const netmask = staticMatch[3] ?? "255.255.255.255";
        if (
          globalIp !== undefined &&
          insideIp !== undefined &&
          ipv4PrefixFromMask(netmask) !== null
        ) {
          staticEntries.push({
            interfaceName: currentInterface,
            globalIp,
            insideIp,
            netmask,
          });
        }
      }
      continue;
    }
    if (currentAcl !== null) {
      const ruleMatch =
        /^rule\s+(\d+)\s+(permit|deny)\s+source\s+(\S+)(?:\s+(\S+))?\s*$/i.exec(
          trimmed,
        );
      if (ruleMatch) {
        const sequence = ruleMatch[1];
        const actionText = ruleMatch[2];
        const sourceNetwork = ruleMatch[3];
        if (
          sequence === undefined ||
          actionText === undefined ||
          sourceNetwork === undefined
        ) {
          continue;
        }
        const action = actionText.toLowerCase() === "permit" ? "permit" : "deny";
        currentAcl.rules.push({
          sequence: Number(sequence),
          action,
          sourceNetwork,
          sourceWildcard: ruleMatch[4] ?? null,
          raw: trimmed,
        });
        currentAcl.ruleCount = currentAcl.rules.length;
      }
      continue;
    }
    if (currentAddressGroup !== null) {
      const addressMatch = /^address\s+(\S+)(?:\s+(\S+))?\s*$/i.exec(trimmed);
      if (addressMatch) {
        const startIp = addressMatch[1];
        if (startIp === undefined) {
          continue;
        }
        currentAddressGroup.startIp = startIp;
        currentAddressGroup.endIp = addressMatch[2] ?? startIp;
      }
    }
  }
  return {
    outboundEntries,
    serverEntries,
    staticEntries,
    addressGroupEntries,
    aclEntries,
    outboundCount: outboundEntries.length,
    serverCount: serverEntries.length,
    staticCount: staticEntries.length,
    prompt,
    output,
  };
}

function parseNatServerBlockEntries(output: string): NatServerEntry[] {
  const entries: NatServerEntry[] = [];
  let current:
    | {
        interfaceName: string;
        protocol?: "tcp" | "udp";
        globalAddress?: string;
        globalPort?: number;
        insideIp?: string;
        insidePort?: number;
      }
    | null = null;
  const flush = (): void => {
    if (
      current?.protocol !== undefined &&
      current.globalAddress !== undefined &&
      current.globalPort !== undefined &&
      current.insideIp !== undefined &&
      current.insidePort !== undefined
    ) {
      entries.push({
        interfaceName: current.interfaceName,
        protocol: current.protocol,
        globalAddress: current.globalAddress,
        globalPort: current.globalPort,
        insideIp: current.insideIp,
        insidePort: current.insidePort,
      });
    }
    current = null;
  };
  const endpoint = (
    value: string,
  ): { ipAddress: string; port: number } | null => {
    const slashIndex = value.lastIndexOf("/");
    if (slashIndex <= 0) {
      return null;
    }
    const ipAddress = value.slice(0, slashIndex).trim();
    const portToken = value.slice(slashIndex + 1).trim();
    const portMatch = /^(\d+)(?:\([^)]*\))?$/.exec(portToken);
    if (ipAddress === "" || portMatch?.[1] === undefined) {
      return null;
    }
    const port = normalizeHuaweiVrpPort(portMatch[1]);
    return port === null ? null : { ipAddress, port };
  };
  const protocol = (value: string): "tcp" | "udp" | null => {
    const token = value.trim().toLowerCase();
    const named = /\b(tcp|udp)\b/.exec(token)?.[1];
    if (named === "tcp" || named === "udp") {
      return named;
    }
    if (token === "6") {
      return "tcp";
    }
    if (token === "17") {
      return "udp";
    }
    return null;
  };

  for (const line of output.split("\n")) {
    const interfaceMatch = /^\s*Interface\s*:\s*(\S+)\s*$/i.exec(line);
    if (interfaceMatch) {
      flush();
      const interfaceName = interfaceMatch[1];
      if (interfaceName !== undefined) {
        current = { interfaceName };
      }
      continue;
    }
    if (/^\s*Total\s*:/i.test(line)) {
      flush();
      continue;
    }
    if (current === null) {
      continue;
    }
    const globalMatch =
      /^\s*Global\s+IP\s*\/\s*Port\s*:\s*(.+?)\s*$/i.exec(line);
    if (globalMatch?.[1] !== undefined) {
      const parsed = endpoint(globalMatch[1]);
      if (parsed !== null) {
        current.globalAddress = parsed.ipAddress;
        current.globalPort = parsed.port;
      }
      continue;
    }
    const insideMatch =
      /^\s*Inside\s+IP\s*\/\s*Port\s*:\s*(.+?)\s*$/i.exec(line);
    if (insideMatch?.[1] !== undefined) {
      const parsed = endpoint(insideMatch[1]);
      if (parsed !== null) {
        current.insideIp = parsed.ipAddress;
        current.insidePort = parsed.port;
      }
      continue;
    }
    const protocolMatch = /^\s*Protocol\s*:\s*(.+?)\s*$/i.exec(line);
    if (protocolMatch?.[1] !== undefined) {
      const parsed = protocol(protocolMatch[1]);
      if (parsed !== null) {
        current.protocol = parsed;
      }
    }
  }
  flush();
  return entries;
}

function parseNatStaticBlockEntries(output: string): NatStaticEntry[] {
  const configured = parseNatConfiguration(output, "").staticEntries;
  if (configured.length > 0) {
    return configured;
  }
  const entries: NatStaticEntry[] = [];
  let current:
    | {
        interfaceName: string;
        globalIp?: string;
        insideIp?: string;
        netmask?: string;
      }
    | null = null;
  const flush = (): void => {
    if (
      current !== null &&
      current.globalIp !== undefined &&
      current.insideIp !== undefined
    ) {
      entries.push({
        interfaceName: current.interfaceName,
        globalIp: current.globalIp,
        insideIp: current.insideIp,
        netmask: current.netmask ?? "255.255.255.255",
      });
    }
    current = null;
  };
  for (const line of output.split("\n")) {
    const interfaceMatch = /^\s*Interface\s*:\s*(\S+)\s*$/i.exec(line);
    if (interfaceMatch?.[1] !== undefined) {
      flush();
      current = { interfaceName: interfaceMatch[1] };
      continue;
    }
    if (/^\s*(?:Total\s*:|Static\s+NAT\s+Information\s*:)/i.test(line)) {
      flush();
      continue;
    }
    if (current === null) {
      continue;
    }
    const globalMatch =
      /^\s*Global\s+(?:IP|Address)(?:\s*\/\s*Port)?\s*:\s*(\S+)/i.exec(line);
    if (globalMatch?.[1] !== undefined) {
      const address = globalMatch[1].split("/")[0];
      if (address !== undefined) {
        current.globalIp = address;
        continue;
      }
    }
    const insideMatch =
      /^\s*Inside\s+(?:IP|Address)(?:\s*\/\s*Port)?\s*:\s*(\S+)/i.exec(line);
    if (insideMatch?.[1] !== undefined) {
      const address = insideMatch[1].split("/")[0];
      if (address !== undefined) {
        current.insideIp = address;
        continue;
      }
    }
    const netmaskMatch =
      /^\s*(?:Netmask|Mask)\s*:\s*(\S+)\s*$/i.exec(line);
    if (
      netmaskMatch?.[1] !== undefined &&
      ipv4PrefixFromMask(netmaskMatch[1]) !== null
    ) {
      current.netmask = netmaskMatch[1];
    }
  }
  flush();
  return entries;
}

function parseNatTable(output: string): NatTableObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (
    /^\s*(?:interface\s+\S+|acl\s+(?:number\s+)?\d+|nat\s+address-group\s+\d+)\s*$/im.test(
      normalized,
    )
  ) {
    return parseNatConfiguration(normalized, "");
  }
  const outboundEntries: NatOutboundEntry[] = [];
  const serverEntries: NatServerEntry[] = parseNatServerBlockEntries(normalized);
  const staticEntries: NatStaticEntry[] = parseNatStaticBlockEntries(normalized);
  for (const line of normalized.split("\n")) {
    const trimmed = line.trim();
    const outboundMatch = /^(\S+)\s+(\d{4})\s+(.+)$/.exec(trimmed);
    if (
      outboundMatch &&
      /^(?:GigabitEthernet|XGigabitEthernet|Ethernet|GE|XGE|Eth)\S*$/i.test(
        outboundMatch[1] ?? "",
      )
    ) {
      const interfaceName = outboundMatch[1];
      const aclNumber = outboundMatch[2];
      const tail = outboundMatch[3];
      if (
        interfaceName === undefined ||
        aclNumber === undefined ||
        tail === undefined
      ) {
        continue;
      }
      const explicitGroupDigits =
        /\baddress[-_]?group\s+(\d+)\b/i.exec(tail)?.[1];
      const compactGroupDigits = /^(\d+)(?:\s+(?:no[-_]?pat|pat))?\s*$/i.exec(
        tail,
      )?.[1];
      if (
        !/\beasy[-_]?ip\b/i.test(tail) &&
        explicitGroupDigits === undefined &&
        compactGroupDigits === undefined
      ) {
        continue;
      }
      const groupDigits =
        explicitGroupDigits ??
        compactGroupDigits ??
        (/^\d+\s/i.test(tail) ? tail.split(/\s+/)[0] : undefined);
      const groupId =
        groupDigits === undefined ? null : Number(groupDigits);
      outboundEntries.push({
        interfaceName,
        aclNumber: Number(aclNumber),
        mode: groupId === null ? "easy_ip" : "address_group",
        addressGroupId: groupId,
        noPat: /no[-_]?pat/i.test(trimmed),
      });
      continue;
    }
    const serverMatch =
      /^(\S+)\s+(tcp|udp)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s*$/i.exec(
        trimmed,
      ) ??
      /^(\S+)\s+(tcp|udp)\s+([^:\s]+):(\S+)\s+([^:\s]+):(\S+)\s*$/i.exec(
        trimmed,
      );
    if (serverMatch) {
      const interfaceName = serverMatch[1];
      const protocol = serverMatch[2];
      const globalAddress = serverMatch[3];
      const globalPort = serverMatch[4];
      const insideIp = serverMatch[5];
      const insidePort = serverMatch[6];
      if (
        interfaceName === undefined ||
        protocol === undefined ||
        globalAddress === undefined ||
        globalPort === undefined ||
        insideIp === undefined ||
        insidePort === undefined
      ) {
        continue;
      }
      const globalPortNumber = normalizeHuaweiVrpPort(globalPort);
      const insidePortNumber = normalizeHuaweiVrpPort(insidePort);
      if (globalPortNumber === null || insidePortNumber === null) {
        continue;
      }
      serverEntries.push({
        interfaceName,
        protocol: protocol.toLowerCase() as "tcp" | "udp",
        globalAddress,
        globalPort: globalPortNumber,
        insideIp,
        insidePort: insidePortNumber,
      });
    }
  }
  return {
    outboundEntries,
    serverEntries,
    staticEntries,
    addressGroupEntries: [],
    aclEntries: [],
    outboundCount: outboundEntries.length,
    serverCount: serverEntries.length,
    staticCount: staticEntries.length,
    prompt: "",
    output,
  };
}

export function parseNatInspection(
  outboundOutput: string,
  serverOutput: string,
  staticOutput = "",
): NatInspectionObservation {
  const outbound = parseNatTable(outboundOutput);
  const server = parseNatTable(serverOutput);
  const statics = parseNatTable(staticOutput);
  return {
    kind: "nat",
    outboundEntries: [...outbound.outboundEntries],
    serverEntries: [...server.serverEntries],
    staticEntries: [...statics.staticEntries],
    addressGroupEntries: [
      ...outbound.addressGroupEntries,
      ...server.addressGroupEntries,
    ],
    aclEntries: [...outbound.aclEntries, ...server.aclEntries],
    outboundCount: outbound.outboundEntries.length,
    serverCount: server.serverEntries.length,
    staticCount: statics.staticEntries.length,
    prompt: server.prompt,
    output: `${outboundOutput}\n${serverOutput}`,
  };
}

export function parseAclTable(output: string): NatAclTableObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  const acls = parseNatConfiguration(normalized, "").aclEntries;
  if (acls.length > 0) {
    return {
      kind: "acl",
      acls,
      aclCount: acls.length,
      prompt: "",
      output,
    };
  }
  const tableAcls: NatAclEntry[] = [];
  let current: NatAclEntry | null = null;
  for (const line of normalized.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") {
      continue;
    }
    const header =
      /^(?:(Basic|Advanced)\s+)?ACL\s+(\d+),\s*(\d+)\s+rules?(?:\s+.*)?$/i.exec(
        trimmed,
      );
    if (header) {
      const aclDigits = header[2];
      const ruleDigits = header[3];
      if (aclDigits === undefined || ruleDigits === undefined) {
        continue;
      }
      const aclNumber = Number(aclDigits);
      const declaredType = header[1]?.toLowerCase();
      current = {
        aclNumber,
        type:
          declaredType ??
          (aclNumber >= 2000 && aclNumber <= 2999
            ? "basic"
            : aclNumber >= 3000 && aclNumber <= 3999
              ? "advanced"
              : "unknown"),
        ruleCount: Number(ruleDigits),
        rules: [],
        exists: true,
      };
      tableAcls.push(current);
      continue;
    }
    if (current === null || !/^rule\s+\d+\b/i.test(trimmed)) {
      continue;
    }
    const parsed = parseAclRuleDefinition(trimmed, current.aclNumber);
    if (parsed !== null) {
      current.rules.push({
        sequence: parsed.sequence,
        action: parsed.action,
        protocol: parsed.protocol,
        sourceNetwork: parsed.sourceNetwork,
        sourceWildcard: parsed.sourceWildcard,
        destinationNetwork: parsed.destinationNetwork,
        destinationWildcard: parsed.destinationWildcard,
        icmpType: parsed.icmpType,
        destinationPort: parsed.destinationPort ?? null,
        destinationPortToken: parsed.destinationPortToken ?? null,
        raw: parsed.raw,
      });
    }
  }
  return {
    kind: "acl",
    acls: tableAcls,
    aclCount: tableAcls.length,
    prompt: "",
    output,
  };
}

export function aclRuleCommand(
  action: "add" | "remove" | "restore",
  target: AclRuleTarget,
  rule: AclRuleDefinition | null = null,
): string {
  const prefix = action === "remove" ? "undo " : "";
  if (rule !== null) {
    return `${prefix}${rule.raw.trim()}`;
  }
  const advanced = target.aclNumber >= 3000 && target.aclNumber <= 3999;
  const parts = [
    "rule",
    String(target.ruleId),
    target.action,
    ...(advanced ? [target.protocol] : []),
  ];
  if (target.source.type === "network") {
    if (
      target.source.network === null ||
      target.source.prefixLength === null
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "ACL network source requires an IPv4 network and prefix length.",
      );
    }
    parts.push(
      "source",
      target.source.network,
      wildcardFromPrefix(target.source.prefixLength),
    );
  }
  if (target.destination?.type === "network") {
    if (
      target.destination.network === null ||
      target.destination.prefixLength === null
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "ACL network destination requires an IPv4 network and prefix length.",
      );
    }
    parts.push(
      "destination",
      target.destination.network,
      wildcardFromPrefix(target.destination.prefixLength),
    );
  }
  const destinationPort = target.destinationPort ?? null;
  if (destinationPort !== null) {
    if (target.protocol !== "tcp" && target.protocol !== "udp") {
      throw new AppError(
        "INVALID_ARGUMENT",
        "ACL destinationPort requires protocol tcp or udp.",
      );
    }
    if (
      !Number.isInteger(destinationPort) ||
      destinationPort < 1 ||
      destinationPort > 65535
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "ACL destinationPort must be an integer from 1 through 65535.",
      );
    }
    parts.push("destination-port", "eq", String(destinationPort));
  }
  if (target.icmpType !== null) {
    parts.push("icmp-type", target.icmpType);
  }
  return `${prefix}${parts.join(" ")}`;
}

export function aclRuleMatchesTarget(
  rule: AclRuleDefinition,
  target: AclRuleTarget,
): boolean {
  if (
    rule.sequence !== target.ruleId ||
    rule.action !== target.action ||
    rule.protocol !== target.protocol
  ) {
    return false;
  }
  if (!aclAddressMatchesTarget(rule.sourceNetwork, rule.sourceWildcard, target.source)) {
    return false;
  }
  const destination = target.destination ?? {
    type: "any" as const,
    network: null,
    prefixLength: null,
  };
  if (
    !aclAddressMatchesTarget(
      rule.destinationNetwork,
      rule.destinationWildcard,
      destination,
    )
  ) {
    return false;
  }
  return (
    rule.icmpType === target.icmpType &&
    (rule.destinationPort ?? null) === (target.destinationPort ?? null)
  );
}

export function parseAclRuleConfiguration(
  output: string,
  prompt: string,
  target: AclRuleTarget,
  allowMissingSavedConfiguration = false,
): AclRuleObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (
    allowMissingSavedConfiguration &&
    isSavedConfigurationFileMissing(normalized)
  ) {
    return absentAclRuleObservation(target, prompt, normalized);
  }
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      allowMissingSavedConfiguration
        ? "CONFIGURATION_SAVE_VERIFY_FAILED"
        : "CLI_COMMAND_REJECTED",
      "The device rejected the ACL configuration readback.",
      {
        aclNumber: target.aclNumber,
        ruleId: target.ruleId,
        prompt,
        outputExcerpt: normalized.slice(0, 2_000),
      },
    );
  }
  const blocks = configurationBlocks(normalized);
  const aclBlock =
    blocks.find((block) => {
      const [header = ""] = block.split("\n");
      const match =
        /^acl\s+(?:number\s+)?(\d+)(?:\s+name\s+\S+)?\s*$/i.exec(header);
      return match?.[1] !== undefined && Number(match[1]) === target.aclNumber;
    }) ?? null;
  if (aclBlock === null) {
    return absentAclRuleObservation(target, prompt, normalized);
  }
  const ruleLines = aclBlock
    .split("\n")
    .slice(1)
    .filter((line) => /^\s*rule\s+\d+\b/i.test(line));
  const matchingRaw = ruleLines.filter((line) => {
    const sequence = /^\s*rule\s+(\d+)\b/i.exec(line)?.[1];
    return sequence !== undefined && Number(sequence) === target.ruleId;
  });
  if (matchingRaw.length > 1) {
    throw new AppError(
      "CLI_COMMAND_REJECTED",
      "The device returned duplicate ACL rule sequence numbers.",
      {
        aclNumber: target.aclNumber,
        ruleId: target.ruleId,
        prompt,
      },
    );
  }
  const rule =
    matchingRaw.length === 0
      ? null
      : parseAclRuleDefinition(
          matchingRaw[0] ?? "",
          target.aclNumber,
        );
  return {
    ...target,
    source: { ...target.source },
    destination:
      target.destination === null ? null : { ...target.destination },
    aclExists: true,
    sequenceExists: matchingRaw.length > 0,
    exists: rule !== null && aclRuleMatchesTarget(rule, target),
    rule,
    ruleCount: ruleLines.length,
    prompt,
    output: normalized,
  };
}

export function trafficFilterCommand(
  operation: "set" | "remove",
  direction: TrafficFilterDirection,
  aclNumber: number,
): string {
  return operation === "set"
    ? `traffic-filter ${direction} acl ${aclNumber}`
    : `undo traffic-filter ${direction}`;
}

export function parseTrafficFilterConfiguration(
  output: string,
  prompt: string,
  interfaceName: string,
  direction: TrafficFilterDirection,
  allowMissingSavedConfiguration = false,
): InterfaceTrafficFilterObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (
    allowMissingSavedConfiguration &&
    isSavedConfigurationFileMissing(normalized)
  ) {
    return {
      interfaceName,
      exists: false,
      direction,
      aclNumber: null,
      prompt,
      output: normalized,
    };
  }
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      allowMissingSavedConfiguration
        ? "CONFIGURATION_SAVE_VERIFY_FAILED"
        : "CLI_COMMAND_REJECTED",
      "The device rejected the interface traffic-filter readback.",
      {
        interfaceName,
        direction,
        prompt,
        outputExcerpt: normalized.slice(0, 2_000),
      },
    );
  }
  const block = blockStartingWith(
    configurationBlocks(normalized),
    `interface ${interfaceName}`,
  );
  if (block === null) {
    return {
      interfaceName,
      exists: false,
      direction,
      aclNumber: null,
      prompt,
      output: normalized,
    };
  }
  const bindings = block
    .split("\n")
    .slice(1)
    .map((line) =>
      new RegExp(
        `^traffic-filter\\s+${direction}\\s+acl\\s+(\\d+)\\s*$`,
        "i",
      ).exec(line.trim()),
    )
    .filter((match): match is RegExpExecArray => match !== null);
  if (bindings.length > 1) {
    throw new AppError(
      "CLI_COMMAND_REJECTED",
      "The device returned duplicate traffic-filter bindings for one direction.",
      { interfaceName, direction, prompt },
    );
  }
  const aclDigits = bindings[0]?.[1];
  return {
    interfaceName,
    exists: true,
    direction,
    aclNumber: aclDigits === undefined ? null : Number(aclDigits),
    prompt,
    output: normalized,
  };
}

export function parseConfigurationView(
  runningOutput: string,
  savedOutput: string,
  prompt: string,
  section: ConfigurationSection | undefined,
): ConfigurationViewObservation {
  const running = configurationSectionLines(runningOutput);
  const saved = configurationSectionLines(savedOutput);
  const selectedSection = section ?? null;
  return {
    kind: "configuration",
    section: selectedSection,
    running: summarizeConfigurationSections(running),
    saved: summarizeConfigurationSections(saved),
    selected:
      selectedSection === null
        ? null
        : {
            section: selectedSection,
            runningLines: [...(running.get(selectedSection) ?? [])],
            savedLines: [...(saved.get(selectedSection) ?? [])],
          },
    redactionApplied: true,
    prompt,
    output: "Configuration contents redacted and withheld.",
  };
}

function parseAclRuleDefinition(
  raw: string,
  aclNumber: number,
): AclRuleDefinition | null {
  const trimmed = raw.trim();
  const header = /^rule\s+(\d+)\s+(permit|deny)\b(.*)$/i.exec(trimmed);
  if (header?.[1] === undefined || header[2] === undefined) {
    return null;
  }
  const advanced = aclNumber >= 3000 && aclNumber <= 3999;
  const tokens = header[3]?.trim().split(/\s+/).filter(Boolean) ?? [];
  let index = 0;
  let protocol: AclRuleProtocol = "ip";
  if (advanced) {
    const token = tokens[index]?.toLowerCase();
    if (
      token !== "ip" &&
      token !== "icmp" &&
      token !== "tcp" &&
      token !== "udp"
    ) {
      return null;
    }
    protocol = token;
    index += 1;
  }
  let sourceNetwork: string | null = null;
  let sourceWildcard: string | null = null;
  let destinationNetwork: string | null = null;
  let destinationWildcard: string | null = null;
  let icmpType: string | null = null;
  let destinationPort: number | null = null;
  let destinationPortToken: string | null = null;
  while (index < tokens.length) {
    const keyword = tokens[index]?.toLowerCase();
    if (keyword === "source" || keyword === "destination") {
      const address = tokens[index + 1];
      if (address === undefined) {
        return null;
      }
      let wildcard: string | null = null;
      if (address.toLowerCase() !== "any") {
        wildcard = tokens[index + 2] ?? null;
        if (wildcard === null) {
          return null;
        }
        index += 1;
      }
      if (keyword === "source") {
        sourceNetwork = address.toLowerCase() === "any" ? null : address;
        sourceWildcard = wildcard;
      } else {
        destinationNetwork = address.toLowerCase() === "any" ? null : address;
        destinationWildcard = wildcard;
      }
      index += 2;
      continue;
    }
    if (keyword === "icmp-type") {
      icmpType = tokens[index + 1]?.toLowerCase() ?? null;
      if (icmpType === null) {
        return null;
      }
      index += 2;
      continue;
    }
    if (keyword === "destination-port") {
      if (protocol !== "tcp" && protocol !== "udp") {
        return null;
      }
      const operator = tokens[index + 1]?.toLowerCase();
      const portToken = tokens[index + 2]?.toLowerCase();
      if (operator !== "eq" || portToken === undefined) {
        return null;
      }
      const parsedDestinationPort = aclDestinationPortFromToken(portToken);
      if (parsedDestinationPort === null) {
        return null;
      }
      destinationPort = parsedDestinationPort;
      destinationPortToken = portToken;
      index += 3;
      continue;
    }
    index += 1;
  }
  const parsed: AclRuleDefinition = {
    sequence: Number(header[1]),
    advanced,
    action: header[2].toLowerCase() as AclRuleAction,
    protocol,
    sourceNetwork,
    sourceWildcard,
    destinationNetwork,
    destinationWildcard,
    icmpType,
    destinationPort,
    destinationPortToken,
    raw: trimmed,
  };
  const normalizedRaw = normalizeAclRuleWhitespace(trimmed);
  for (const [sourceAny, destinationAny] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ] as const) {
    if (
      canonicalAclRule(parsed, sourceAny, destinationAny) === normalizedRaw
    ) {
      return parsed;
    }
  }
  return null;
}

function canonicalAclRule(
  rule: AclRuleDefinition,
  includeSourceAny = false,
  includeDestinationAny = false,
): string {
  const parts = [
    "rule",
    String(rule.sequence),
    rule.action,
    ...(rule.advanced ? [rule.protocol] : []),
  ];
  if (rule.sourceNetwork !== null) {
    parts.push(
      "source",
      rule.sourceNetwork,
      rule.sourceWildcard ?? "0.0.0.0",
    );
  } else if (includeSourceAny) {
    parts.push("source", "any");
  }
  if (rule.destinationNetwork !== null) {
    parts.push(
      "destination",
      rule.destinationNetwork,
      rule.destinationWildcard ?? "0.0.0.0",
    );
  } else if (includeDestinationAny) {
    parts.push("destination", "any");
  }
  if (rule.destinationPort !== undefined && rule.destinationPort !== null) {
    parts.push(
      "destination-port",
      "eq",
      rule.destinationPortToken ?? String(rule.destinationPort),
    );
  }
  if (rule.icmpType !== null) {
    parts.push("icmp-type", rule.icmpType);
  }
  return parts.join(" ");
}

function aclDestinationPortFromToken(token: string): number | null {
  const port = normalizeHuaweiVrpPort(token);
  return port !== null && port >= 1 && port <= 65535 ? port : null;
}

function normalizeAclRuleWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function aclAddressMatchesTarget(
  observedNetwork: string | null,
  observedWildcard: string | null,
  target: AclAddressSpec,
): boolean {
  if (target.type === "any") {
    return observedNetwork === null;
  }
  return (
    observedNetwork !== null &&
    observedNetwork === target.network &&
    observedWildcard !== null &&
    target.prefixLength !== null &&
    normalizeAclWildcard(observedWildcard) ===
      wildcardFromPrefix(target.prefixLength)
  );
}

function normalizeAclWildcard(value: string): string {
  return value === "0" ? "0.0.0.0" : value;
}

function absentAclRuleObservation(
  target: AclRuleTarget,
  prompt: string,
  output: string,
): AclRuleObservation {
  return {
    ...target,
    source: { ...target.source },
    destination:
      target.destination === null ? null : { ...target.destination },
    aclExists: false,
    sequenceExists: false,
    exists: false,
    rule: null,
    ruleCount: 0,
    prompt,
    output,
  };
}

const CONFIGURATION_SECTIONS: ConfigurationSection[] = [
  "interface",
  "ospf",
  "wlan",
  "vlan",
  "nat",
  "acl",
];

function configurationSectionLines(
  output: string,
): Map<ConfigurationSection, string[]> {
  const sections = new Map<ConfigurationSection, string[]>(
    CONFIGURATION_SECTIONS.map((section) => [section, []]),
  );
  for (const block of configurationBlocksPreservingIndent(output)) {
    const lines = block.split("\n");
    const firstLine = lines[0]?.trim() ?? "";
    const lower = firstLine.toLowerCase();
    const blockSections = new Set<ConfigurationSection>();
    if (/^interface\s+\S+/i.test(lower)) {
      blockSections.add("interface");
    }
    if (/^ospf\s+\d+/i.test(lower)) {
      blockSections.add("ospf");
    }
    if (
      /^(?:wlan|security-profile|ssid-profile|vap-profile|ap-group|capwap)\b/i.test(
        lower,
      )
    ) {
      blockSections.add("wlan");
    }
    if (/^vlan\s+\d+/i.test(lower)) {
      blockSections.add("vlan");
    }
    if (/^acl\s+(?:number\s+)?\d+/i.test(lower)) {
      blockSections.add("acl");
    }
    if (/^nat\b/i.test(lower) || lines.some((line) => /^\s*nat\s+/i.test(line))) {
      blockSections.add("nat");
    }
    if (lines.some((line) => /^\s*traffic-filter\s+/i.test(line))) {
      blockSections.add("acl");
    }
    for (const section of blockSections) {
      sections.get(section)?.push(...lines.map(redactConfigurationLine));
    }
  }
  return sections;
}

function summarizeConfigurationSections(
  sections: Map<ConfigurationSection, string[]>,
): ConfigurationSourceSummary {
  const projected = Object.fromEntries(
    CONFIGURATION_SECTIONS.map((section) => {
      const lines = sections.get(section) ?? [];
      return [
        section,
        {
          blockCount: new Set(lines.filter((line) => !/^\s/.test(line))).size,
          lineCount: lines.length,
        },
      ];
    }),
  ) as Record<ConfigurationSection, ConfigurationSectionSummary>;
  return {
    totalLines: CONFIGURATION_SECTIONS.reduce(
      (total, section) => total + projected[section].lineCount,
      0,
    ),
    sections: projected,
  };
}

function redactConfigurationLine(line: string): string {
  const match =
    /\b(password|pass-phrase|pre-shared-key|authentication-key|privacy-password|shared-key|key-string|community|secret|authentication-mode|cipher)\b/i.exec(
      line,
    );
  if (match === null || match.index === undefined) {
    return line;
  }
  return `${line.slice(0, match.index + match[0].length)} [REDACTED]`;
}

export function parseConsoleFacts(view: ConsoleView, output: string): Record<string, unknown> {
  const normalized = output.replace(/\r\n/g, "\n");
  if (view === "stp") {
    return { ...parseStpBrief(normalized) };
  }
  if (view === "arp") {
    return parseArpTable(normalized);
  }
  if (view === "vrrp") {
    return { ...parseVrrpBrief(normalized) };
  }
  if (view === "dhcp_pool") {
    return parseDhcpPools(normalized);
  }
  if (view === "wlan_ap") {
    return { ...parseWlanApTable(normalized) };
  }
  if (view === "wlan_vap") {
    return { ...parseWlanVapTable(normalized) };
  }
  if (view === "wlan_station") {
    return { ...parseWlanStationTable(normalized) };
  }
  if (view === "nat") {
    return { ...parseNatTable(normalized) };
  }
  if (view === "acl") {
    return { ...parseAclTable(normalized) };
  }
  if (view === "interfaces") {
    const interfaces = normalized
      .split("\n")
      .map((line) =>
        /^\s*(\S+)\s+(unassigned|\S+\/\d+)\s+(\S+)\s+(\S+)\s*$/.exec(line),
      )
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => ({
        name: match[1],
        ipAddressMask: match[2],
        physical: match[3],
        protocol: match[4],
      }));
    return {
      kind: "interfaces",
      interfaceCount: interfaces.length,
      physicalUpCount: interfaces.filter((row) => row.physical === "up").length,
      protocolUpCount: interfaces.filter((row) => row.protocol === "up").length,
      interfaces,
    };
  }

  if (view === "vlans") {
    const total = /The total number of vlans is\s*:\s*(\d+)/i.exec(normalized);
    return {
      kind: "vlans",
      vlanCount: total ? Number(total[1]) : null,
    };
  }

  if (view === "routes") {
    const routeLines = normalized
      .split("\n")
      .map((line) =>
        /^\s*(\S+)\s+([A-Za-z][\w-]*)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s*$/.exec(
          line,
        ),
      )
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => ({
        destination: match[1],
        protocol: match[2],
        preference: Number(match[3]),
        cost: Number(match[4]),
        flags: match[5],
        nextHop: match[6],
        interface: match[7],
      }));
    return {
      kind: "routes",
      routeCount: routeLines.length,
      routes: routeLines,
    };
  }

  if (view === "ospf_neighbors") {
    return {
      kind: "ospf_neighbors",
      neighborCount: normalized.trim() === "" ? 0 : null,
      rawLineCount: normalized.trim() === "" ? 0 : normalized.trim().split("\n").length,
    };
  }

  return {
    kind: "version",
    vendor: /Huawei/i.test(normalized) ? "Huawei" : null,
  };
}

export function parsePingOutput(
  output: string,
  prompt: string,
  command: string,
): PingObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CLI_COMMAND_REJECTED",
      "The device rejected the fixed ping command.",
      {
        command,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  const transmitted = Number(
    /(\d+)\s+packet\(s\)\s+transmitted/i.exec(normalized)?.[1],
  );
  const received = Number(
    /(\d+)\s+packet\(s\)\s+received/i.exec(normalized)?.[1],
  );
  const lossPercent = Number(
    /([\d.]+)%\s+packet loss/i.exec(normalized)?.[1],
  );
  if (
    !Number.isInteger(transmitted) ||
    !Number.isInteger(received) ||
    !Number.isFinite(lossPercent)
  ) {
    throw new AppError(
      "CLI_COMMAND_REJECTED",
      "Could not parse the Huawei ping summary.",
      {
        command,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  const rtt = /round-trip\s+min\/avg\/max\s*=\s*([\d.]+)\/([\d.]+)\/([\d.]+)\s*ms/i.exec(
    normalized,
  );
  return {
    reachable: received > 0,
    transmitted,
    received,
    lossPercent,
    rttMs: rtt
      ? {
          min: Number(rtt[1]),
          avg: Number(rtt[2]),
          max: Number(rtt[3]),
        }
      : null,
    command,
    prompt,
    output,
  };
}

function hasV200r007VlanTableRow(vlanId: number, output: string): boolean {
  const escapedVlanId = String(vlanId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `^\\s*${escapedVlanId}\\s+(?:common|super|sub)\\s+(?:enable|disable)\\b`,
    "im",
  ).test(output);
}

export function parseVlanObservation(
  vlanId: number,
  output: string,
  prompt: string,
): VlanObservation {
  if (/^\s*Error:\s*The VLAN does not exist\.?\s*$/im.test(output)) {
    return {
      vlanId,
      exists: false,
      description: null,
      prompt,
      output,
    };
  }

  const escapedVlanId = String(vlanId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (hasV200r007VlanTableRow(vlanId, output)) {
    return {
      vlanId,
      exists: true,
      description: null,
      prompt,
      output,
    };
  }

  const descriptionLine = new RegExp(
    `^\\s*${escapedVlanId}\\s+(?:enable|disable)\\s+\\S+\\s+\\S+\\s+\\S+\\s+(.*?)\\s*$`,
    "im",
  ).exec(output);
  if (!descriptionLine) {
    throw new AppError(
      "CLI_COMMAND_REJECTED",
      `Could not determine the state of VLAN ${vlanId}.`,
      {
        vlanId,
        outputExcerpt: output.slice(0, 2000),
        prompt,
      },
    );
  }

  return {
    vlanId,
    exists: true,
    description: descriptionLine[1]?.trim() || null,
    prompt,
    output,
  };
}

export function parseSavedVlanObservation(
  vlanId: number,
  output: string,
  prompt: string,
): SavedVlanObservation {
  const normalized = output.replace(/\r\n/g, "\n");
  const fileDoesNotExist = isSavedConfigurationFileMissing(normalized);
  if (!fileDoesNotExist && CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CONFIGURATION_SAVE_VERIFY_FAILED",
      "The device rejected the saved-configuration readback command.",
      {
        vlanId,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }

  const escapedVlanId = String(vlanId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const vlanBlock = new RegExp(`^[ \\t]*vlan\\s+${escapedVlanId}\\s*$`, "im");
  const batchLines = [...normalized.matchAll(/^\s*vlan\s+batch\b([^\n]*)$/gim)];
  const start = vlanBlock.exec(normalized);
  const inBatch = batchLines.some((match) => vlanBatchContains(match[1] ?? "", vlanId));
  if (!start && !inBatch) {
    return {
      vlanId,
      exists: false,
      description: null,
      prompt,
      output,
    };
  }

  let description: string | null = null;
  if (start) {
    const remaining = normalized.slice(start.index + start[0].length);
    const block = sliceIndentedConfigurationBlock(remaining);
    description = /^\s+description\s+(.+?)\s*$/im.exec(block)?.[1]?.trim() || null;
  }

  return {
    vlanId,
    exists: true,
    description,
    prompt,
    output,
  };
}

export function parseSysname(output: string | null): string | null {
  return output?.match(/\bsysname\s+(\S+)/i)?.[1] ?? null;
}

export function parseSystemMac(output: string | null): string | null {
  if (!output) {
    return null;
  }
  const candidate = output.match(
    /\b(?:[0-9A-F]{4}[-:]){2}[0-9A-F]{4}\b|\b(?:[0-9A-F]{2}[-:]){5}[0-9A-F]{2}\b/i,
  )?.[0];
  return candidate ? normalizeMacAddress(candidate) : null;
}

export function parseEsn(output: string | null): string | null {
  return (
    output?.match(
      /\b(?:ESN|Equipment Serial Number)\b[^\r\n]*?\b([A-Z0-9]{8,})\b/i,
    )?.[1] ??
    null
  );
}

export function normalizeMacAddress(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const normalized = value.replace(/[^0-9A-F]/gi, "").toUpperCase();
  return normalized.length === 12 ? normalized : null;
}

export function parseAccessVlanObservation(
  interfaceName: string,
  portVlanOutput: string,
  interfaceConfiguration: string,
  prompt: string,
): AccessVlanObservation {
  const escapedName = huaweiInterfaceNamePattern(interfaceName);
  const row = new RegExp(
    `^\\s*${escapedName}\\s+(access|trunk|hybrid)\\s+(\\d+)\\b`,
    "im",
  ).exec(portVlanOutput.replace(/\r\n/g, "\n"));
  if (!row) {
    throw new AppError(
      "CLI_COMMAND_REJECTED",
      `Could not determine the port state for ${interfaceName}.`,
      {
        interfaceName,
        outputExcerpt: portVlanOutput.slice(0, 2000),
        prompt,
      },
    );
  }
  const block = sliceInterfaceBlock(interfaceConfiguration, interfaceName);
  return {
    interfaceName,
    exists: true,
    linkType: row[1]?.toLowerCase() as "access" | "trunk" | "hybrid",
    accessVlan: Number(row[2]),
    explicitDefaultVlan: /^\s+port default vlan\s+\d+\s*$/im.test(block),
    prompt,
    output: portVlanOutput,
  };
}

export function parseSavedAccessVlanObservation(
  interfaceName: string,
  output: string,
  prompt: string,
): AccessVlanObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  const fileDoesNotExist = isSavedConfigurationFileMissing(normalized);
  if (!fileDoesNotExist && CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CONFIGURATION_SAVE_VERIFY_FAILED",
      "The device rejected the saved-configuration readback command.",
      {
        interfaceName,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }

  const block = findInterfaceBlock(normalized, interfaceName);
  if (block === null) {
    return {
      interfaceName,
      exists: false,
      linkType: null,
      accessVlan: null,
      explicitDefaultVlan: false,
      prompt,
      output,
    };
  }
  const linkType =
    (/^\s+port link-type\s+(access|trunk|hybrid)\s*$/im.exec(block)?.[1]?.toLowerCase() as
      | "access"
      | "trunk"
      | "hybrid"
      | undefined) ?? "hybrid";
  const explicitDefaultVlan = /^\s+port default vlan\s+\d+\s*$/im.test(block);
  const configuredVlan = Number(
    /^\s+port default vlan\s+(\d+)\s*$/im.exec(block)?.[1] ?? "1",
  );
  return {
    interfaceName,
    exists: true,
    linkType,
    accessVlan: Number.isInteger(configuredVlan) ? configuredVlan : null,
    explicitDefaultVlan,
    prompt,
    output,
  };
}

export function parseTrunkVlanObservation(
  interfaceName: string,
  portVlanOutput: string,
  interfaceConfiguration: string,
  prompt: string,
): TrunkVlanObservation {
  const normalizedPortVlan = portVlanOutput.replace(/\r\n?/g, "\n");
  const row = new RegExp(
    `^\\s*${huaweiInterfaceNamePattern(interfaceName)}\\s+(access|trunk|hybrid)\\s+(\\d+)\\b`,
    "im",
  ).exec(normalizedPortVlan);
  if (!row) {
    throw new AppError(
      "CLI_COMMAND_REJECTED",
      `Could not determine the port state for ${interfaceName}.`,
      {
        interfaceName,
        outputExcerpt: portVlanOutput.slice(0, 2000),
        prompt,
      },
    );
  }
  const block = sliceInterfaceBlock(interfaceConfiguration, interfaceName);
  const allowed = parseTrunkAllowedVlans(block, {
    interfaceName,
    outputExcerpt: interfaceConfiguration.slice(0, 2000),
    prompt,
  });
  return {
    interfaceName,
    exists: true,
    linkType: row[1]?.toLowerCase() as "access" | "trunk" | "hybrid",
    pvid: Number(row[2]),
    ...allowed,
    prompt,
    output: portVlanOutput,
  };
}

export function parseSavedTrunkVlanObservation(
  interfaceName: string,
  output: string,
  prompt: string,
): TrunkVlanObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  const fileDoesNotExist = isSavedConfigurationFileMissing(normalized);
  if (!fileDoesNotExist && CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CONFIGURATION_SAVE_VERIFY_FAILED",
      "The device rejected the saved-configuration readback command.",
      {
        interfaceName,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  const block = findInterfaceBlock(normalized, interfaceName);
  if (block === null) {
    return {
      interfaceName,
      exists: false,
      linkType: null,
      pvid: null,
      allowedVlans: [],
      allowsAll: false,
      explicitAllowedConfig: false,
      prompt,
      output,
    };
  }
  const linkType =
    (/^\s+port link-type\s+(access|trunk|hybrid)\s*$/im.exec(block)?.[1]?.toLowerCase() as
      | "access"
      | "trunk"
      | "hybrid"
      | undefined) ?? "hybrid";
  const pvid = Number(
    /^\s+port trunk pvid vlan\s+(\d+)\s*$/im.exec(block)?.[1] ?? "1",
  );
  const allowed = parseTrunkAllowedVlans(block, {
    interfaceName,
    outputExcerpt: normalized.slice(0, 2000),
    prompt,
  });
  return {
    interfaceName,
    exists: true,
    linkType,
    pvid: Number.isInteger(pvid) ? pvid : null,
    ...allowed,
    prompt,
    output,
  };
}

export function parsePortIsolationObservation(
  interfaceName: string,
  portVlanOutput: string,
  interfaceConfiguration: string,
  prompt: string,
): PortIsolationObservation {
  const escapedName = huaweiInterfaceNamePattern(interfaceName);
  const row = new RegExp(
    `^\\s*${escapedName}\\s+(?:access|trunk|hybrid)\\s+\\d+\\b`,
    "im",
  ).test(portVlanOutput.replace(/\r\n?/g, "\n"));
  const block = findInterfaceBlock(interfaceConfiguration, interfaceName);
  const groupMatch =
    block === null
      ? null
      : /^\s*port-isolate enable group\s+(\d+)\s*$/im.exec(block);
  const groupId = groupMatch ? Number(groupMatch[1]) : null;
  return {
    interfaceName,
    exists: row || block !== null,
    enabled: groupId !== null,
    groupId,
    prompt,
    output: portVlanOutput,
  };
}

export function parseSavedPortIsolationObservation(
  interfaceName: string,
  output: string,
  prompt: string,
): PortIsolationObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  const fileDoesNotExist = isSavedConfigurationFileMissing(normalized);
  if (!fileDoesNotExist && CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CONFIGURATION_SAVE_VERIFY_FAILED",
      "The device rejected the saved port-isolation readback command.",
      {
        interfaceName,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  const block = findInterfaceBlock(normalized, interfaceName);
  const groupMatch =
    block === null
      ? null
      : /^\s*port-isolate enable group\s+(\d+)\s*$/im.exec(block);
  const groupId = groupMatch ? Number(groupMatch[1]) : null;
  return {
    interfaceName,
    exists: block !== null,
    enabled: groupId !== null,
    groupId,
    prompt,
    output,
  };
}

export function parseSwitchportObservation(
  portVlanOutput: string,
  currentConfiguration: string,
  prompt: string,
): SwitchportObservation {
  const normalizedPortVlan = portVlanOutput.replace(/\r\n?/g, "\n");
  const rows = normalizedPortVlan
    .split("\n")
    .map((line) =>
      /^\s*((?:GigabitEthernet|XGigabitEthernet|Ethernet|GE|XGE|Eth|10GE|40GE|100GE)\d+(?:\/\d+){1,3})\s+(access|trunk|hybrid)\s+(\d+)\s+(.*?)\s*$/i.exec(
        line,
      ),
    )
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => {
      const interfaceName = canonicalPhysicalInterfaceName(match[1] ?? "");
      const linkType = match[2]?.toLowerCase() as
        | "access"
        | "trunk"
        | "hybrid";
      const pvid = Number(match[3]);
      const block =
        findInterfaceBlock(currentConfiguration, interfaceName) ?? "";
      const rowVlans = parseVlanIdExpression(match[4] ?? "");
      let allowVlans: number[] = [];
      let allowsAll = false;
      let tagged: number[] = [];
      let untagged: number[] = [];

      if (linkType === "access") {
        allowVlans = [pvid];
        untagged = [pvid];
      } else if (linkType === "trunk") {
        if (/^\s*port trunk allow-pass vlan\b/im.test(block)) {
          const allowed = parseTrunkAllowedVlans(block, {
            interfaceName,
            outputExcerpt: currentConfiguration.slice(0, 2000),
            prompt,
          });
          allowVlans = allowed.allowedVlans;
          allowsAll = allowed.allowsAll;
        } else {
          allowVlans = rowVlans;
        }
        untagged = allowVlans.includes(pvid) ? [pvid] : [];
        tagged = allowVlans.filter((vlanId) => vlanId !== pvid);
      } else {
        tagged = parseHybridVlanList(block, "tagged");
        untagged = parseHybridVlanList(block, "untagged");
        if (tagged.length === 0 && untagged.length === 0) {
          untagged = [pvid];
        }
        allowVlans = [...new Set([...tagged, ...untagged])].sort(
          (left, right) => left - right,
        );
      }

      return {
        interfaceName,
        linkType,
        pvid,
        allowVlans: [...new Set(allowVlans)].sort((left, right) => left - right),
        allowsAll,
        tagged: [...new Set(tagged)].sort((left, right) => left - right),
        untagged: [...new Set(untagged)].sort((left, right) => left - right),
      };
    });
  return {
    kind: "switchport",
    interfaces: rows,
    interfaceCount: rows.length,
    prompt,
    output: normalizedPortVlan,
  };
}

export function parseVlanifIpObservation(
  vlanId: number,
  output: string,
  prompt: string,
): VlanifIpObservation {
  return parseVlanifIpFromConfiguration(
    vlanId,
    output,
    prompt,
    "CLI_COMMAND_REJECTED",
  );
}

export function parseSavedVlanifIpObservation(
  vlanId: number,
  output: string,
  prompt: string,
): VlanifIpObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  const fileDoesNotExist = isSavedConfigurationFileMissing(normalized);
  if (!fileDoesNotExist && CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CONFIGURATION_SAVE_VERIFY_FAILED",
      "The device rejected the saved Vlanif configuration readback command.",
      {
        vlanId,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  if (fileDoesNotExist) {
    return {
      interfaceName: `Vlanif${vlanId}`,
      exists: false,
      ipAddress: null,
      prefixLength: null,
      subnetMask: null,
      prompt,
      output,
    };
  }
  return parseVlanifIpFromConfiguration(
    vlanId,
    normalized,
    prompt,
    "CONFIGURATION_SAVE_VERIFY_FAILED",
  );
}

export function parseVrrpGroupConfiguration(
  vlanId: number,
  vrid: number,
  output: string,
  prompt: string,
  brief: VrrpBriefObservation | null = null,
): VrrpGroupObservation {
  return parseVrrpGroupFromConfiguration(
    vlanId,
    vrid,
    output,
    prompt,
    "CLI_COMMAND_REJECTED",
    brief,
  );
}

export function parseSavedVrrpGroupConfiguration(
  vlanId: number,
  vrid: number,
  output: string,
  prompt: string,
): VrrpGroupObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (isSavedConfigurationFileMissing(normalized)) {
    return vrrpGroupObservation(vlanId, vrid, false, null, 100, false, prompt, output);
  }
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CONFIGURATION_SAVE_VERIFY_FAILED",
      "The device rejected the saved VRRP configuration readback command.",
      {
        vlanId,
        vrid,
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  return parseVrrpGroupFromConfiguration(
    vlanId,
    vrid,
    normalized,
    prompt,
    "CONFIGURATION_SAVE_VERIFY_FAILED",
    null,
  );
}

function parseVrrpGroupFromConfiguration(
  vlanId: number,
  vrid: number,
  output: string,
  prompt: string,
  parseErrorCode: AppError["code"],
  brief: VrrpBriefObservation | null,
): VrrpGroupObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  const block = findInterfaceBlock(normalized, `Vlanif${vlanId}`);
  if (block === null) {
    return vrrpGroupObservation(vlanId, vrid, false, null, 100, false, prompt, output);
  }
  const escapedVrid = String(vrid);
  const virtualIpLine = new RegExp(
    `^\\s*vrrp\\s+vrid\\s+${escapedVrid}\\s+virtual-ip\\s+(\\S+)\\s*$`,
    "im",
  ).exec(block);
  if (!virtualIpLine) {
    return vrrpGroupObservation(vlanId, vrid, false, null, 100, false, prompt, output);
  }
  const virtualIp = virtualIpLine[1] ?? "";
  if (validateUnicastIpv4Address(virtualIp) !== null) {
    throw new AppError(
      parseErrorCode,
      "Could not parse the VRRP virtual IPv4 address.",
      {
        vlanId,
        vrid,
        virtualIp,
        outputExcerpt: output.slice(0, 2000),
        prompt,
      },
    );
  }
  const priorityLine = new RegExp(
    `^\\s*vrrp\\s+vrid\\s+${escapedVrid}\\s+priority\\s+(\\d+)\\s*$`,
    "im",
  ).exec(block);
  const priority = priorityLine ? Number(priorityLine[1]) : 100;
  if (!Number.isInteger(priority) || priority < 1 || priority > 254) {
    throw new AppError(
      parseErrorCode,
      "Could not parse the VRRP priority.",
      {
        vlanId,
        vrid,
        priority,
        outputExcerpt: output.slice(0, 2000),
        prompt,
      },
    );
  }
  const entry = brief?.groups.find(
    (group) =>
      group.vrid === vrid &&
      group.interfaceName.toLowerCase() === `Vlanif${vlanId}`.toLowerCase(),
  );
  return vrrpGroupObservation(
    vlanId,
    vrid,
    true,
    virtualIp,
    priority,
    priorityLine !== null,
    prompt,
    output,
    entry?.state ?? null,
    entry?.type ?? null,
    brief,
  );
}

function vrrpGroupObservation(
  vlanId: number,
  vrid: number,
  exists: boolean,
  virtualIp: string | null,
  priority: number,
  explicitPriority: boolean,
  prompt: string,
  output: string,
  state: string | null = null,
  type: string | null = null,
  brief: VrrpBriefObservation | null = null,
): VrrpGroupObservation {
  return {
    interfaceName: `Vlanif${vlanId}`,
    vrid,
    exists,
    state: state ?? "INITIALIZE",
    type,
    virtualIp,
    priority,
    explicitPriority,
    brief,
    prompt,
    output,
  };
}

export function parseIpInterfaceAddresses(
  output: string,
  prompt: string,
): IpInterfaceAddressObservation[] {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CLI_COMMAND_REJECTED",
      "The device rejected the IP interface readback command.",
      {
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  const observations: IpInterfaceAddressObservation[] = [];
  for (const line of normalized.split("\n")) {
    const match =
      /^\s*(\S+)\s+((?:\d{1,3}\.){3}\d{1,3})\/(\d{1,2})(?:\s+\S+){0,2}\s*$/.exec(
        line,
      );
    if (!match) {
      continue;
    }
    const ipAddress = match[2] ?? "";
    const prefixLength = Number(match[3]);
    if (!isIpv4Literal(ipAddress) || !isPrefixLength(prefixLength)) {
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The device returned an invalid IP interface address.",
        {
          line,
          prompt,
        },
      );
    }
    observations.push({
      interfaceName: match[1] ?? "",
      ipAddress,
      prefixLength,
      subnetMask: subnetMaskFromPrefix(prefixLength),
      prompt,
      output,
    });
  }
  return observations;
}

export function parseStaticRouteTable(
  output: string,
  prompt: string,
): StaticRouteTableObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CLI_COMMAND_REJECTED",
      "The device rejected the static-route configuration readback command.",
      {
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  return parseStaticRouteTableFromConfiguration(
    normalized,
    prompt,
    "CLI_COMMAND_REJECTED",
  );
}

export function parseSavedStaticRouteTable(
  output: string,
  prompt: string,
): StaticRouteTableObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (isSavedConfigurationFileMissing(normalized)) {
    return {
      routes: [],
      prompt,
      output,
    };
  }
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CONFIGURATION_SAVE_VERIFY_FAILED",
      "The device rejected the saved static-route configuration readback command.",
      {
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  return parseStaticRouteTableFromConfiguration(
    normalized,
    prompt,
    "CONFIGURATION_SAVE_VERIFY_FAILED",
  );
}

function parseStaticRouteTableFromConfiguration(
  output: string,
  prompt: string,
  parseErrorCode: AppError["code"],
): StaticRouteTableObservation {
  const routes: StaticRouteObservation[] = [];
  const routeLines = output.matchAll(/^[ \t]*ip route-static\b[^\n]*$/gim);
  for (const [line] of [...routeLines]) {
    const match =
      /^[ \t]*ip route-static\s+(\S+)\s+(\S+)\s+(\S+)(?:\s+preference\s+(\d+))?\s*$/i.exec(
        line,
      );
    if (!match) {
      throw new AppError(
        parseErrorCode,
        "Could not parse a Huawei static-route configuration line.",
        {
          line: line.slice(0, 2000),
          prompt,
        },
      );
    }
    const destination = match[1] ?? "";
    const subnetMask = match[2] ?? "";
    const nextHop = match[3] ?? "";
    const prefixLength = ipv4PrefixFromMask(subnetMask);
    const networkError =
      prefixLength === null
        ? "subnetMask must be a contiguous IPv4 mask."
        : validateIpv4NetworkAddress(destination, prefixLength);
    const nextHopError = validateUnicastIpv4Address(nextHop);
    const preference =
      match[4] === undefined ? null : Number(match[4]);
    if (
      networkError ||
      nextHopError ||
      (preference !== null &&
        (!Number.isInteger(preference) || preference < 1 || preference > 255))
    ) {
      throw new AppError(
        parseErrorCode,
        "Could not validate a Huawei static-route configuration line.",
        {
          line: line.slice(0, 2000),
          networkError,
          nextHopError,
          preference,
          prompt,
        },
      );
    }
    routes.push({
      destination,
      prefixLength: prefixLength as number,
      subnetMask,
      nextHop,
      preference,
      effectivePreference: preference ?? 60,
      exists: true,
      prompt,
      output,
    });
  }
  return {
    routes,
    prompt,
    output,
  };
}

export function parseOspfConfiguration(
  output: string,
  prompt: string,
): OspfConfigurationObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CLI_COMMAND_REJECTED",
      "The device rejected the OSPF configuration readback command.",
      {
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  return parseOspfConfigurationBody(
    normalized,
    prompt,
    "CLI_COMMAND_REJECTED",
  );
}

export function parseSavedOspfConfiguration(
  output: string,
  prompt: string,
): OspfConfigurationObservation {
  const normalized = output.replace(/\r\n?/g, "\n");
  if (isSavedConfigurationFileMissing(normalized)) {
    return { processIds: [], networks: [], areas: [], prompt, output };
  }
  if (CLI_ERROR_PATTERN.test(normalized)) {
    throw new AppError(
      "CONFIGURATION_SAVE_VERIFY_FAILED",
      "The device rejected the saved OSPF configuration readback command.",
      {
        outputExcerpt: normalized.slice(0, 2000),
        prompt,
      },
    );
  }
  return parseOspfConfigurationBody(
    normalized,
    prompt,
    "CONFIGURATION_SAVE_VERIFY_FAILED",
  );
}

function parseOspfConfigurationBody(
  output: string,
  prompt: string,
  parseErrorCode: AppError["code"],
): OspfConfigurationObservation {
  const processIds = new Set<number>();
  const networks: OspfNetworkDeclaration[] = [];
  const areas: OspfAreaAuthObservation[] = [];
  let processId: number | null = null;
  let areaId: string | null = null;
  let currentArea: OspfAreaAuthObservation | null = null;
  for (const line of output.split("\n")) {
    if (/^#\s*$/.test(line)) {
      processId = null;
      areaId = null;
      currentArea = null;
      continue;
    }
    const processMatch = /^ospf\s+(\d+)\s*$/i.exec(line);
    if (processMatch) {
      processId = Number(processMatch[1]);
      areaId = null;
      currentArea = null;
      if (
        !Number.isInteger(processId) ||
        processId < 1 ||
        processId > 65535
      ) {
        throw ospfParseError(parseErrorCode, line, prompt);
      }
      processIds.add(processId);
      continue;
    }
    const areaMatch = /^\s+area\s+(\S+)\s*$/i.exec(line);
    if (areaMatch) {
      if (processId === null) {
        throw ospfParseError(parseErrorCode, line, prompt);
      }
      const areaValue = areaMatch[1] ?? "";
      areaId = normalizeOspfAreaId(
        /^\d+$/.test(areaValue) ? Number(areaValue) : areaValue,
      );
      if (areaId === null) {
        throw ospfParseError(parseErrorCode, line, prompt);
      }
      currentArea = {
        processId,
        areaId,
        authMode: null,
        keyId: null,
        hasCipher: false,
        cipher: null,
      };
      areas.push(currentArea);
      continue;
    }
    const networkMatch = /^\s+network\s+(\S+)\s+(\S+)\s*$/i.exec(line);
    if (networkMatch) {
      if (processId === null || areaId === null) {
        throw ospfParseError(parseErrorCode, line, prompt);
      }
      const network = networkMatch[1] ?? "";
      const wildcard = networkMatch[2] ?? "";
      const prefixLength = prefixFromWildcard(wildcard);
      if (
        prefixLength === null ||
        validateIpv4NetworkAddress(network, prefixLength) !== null
      ) {
        throw ospfParseError(parseErrorCode, line, prompt);
      }
      networks.push({
        processId,
        areaId,
        network,
        prefixLength,
        wildcard,
      });
      continue;
    }
    const authMatch =
      /^\s+authentication-mode\s+(md5|hmac-md5|simple)(?:\s+(\d+)\s+cipher\s+(\S+)|\s+cipher\s+(\S+))\s*$/i.exec(
        line,
      );
    if (authMatch) {
      if (processId === null || currentArea === null) {
        continue;
      }
      if (areaId === null) {
        throw ospfParseError(parseErrorCode, line, prompt);
      }
      const authMode = (authMatch[1] ?? "").toLowerCase() as
        | "md5"
        | "hmac-md5"
        | "simple";
      const keyId =
        authMatch[2] === undefined ? null : Number(authMatch[2]);
      const cipher = authMatch[3] ?? authMatch[4] ?? null;
      if (
        cipher === null ||
        ((authMode === "md5" || authMode === "hmac-md5") &&
          (!Number.isInteger(keyId) || (keyId as number) < 1 || (keyId as number) > 255)) ||
        (authMode === "simple" && keyId !== null)
      ) {
        throw ospfParseError(parseErrorCode, line, prompt);
      }
      currentArea.authMode = authMode;
      currentArea.keyId = keyId;
      currentArea.hasCipher = true;
      currentArea.cipher = cipher;
      continue;
    }
    if (/^\s+authentication-mode\b/i.test(line)) {
      if (processId === null || areaId === null || currentArea === null) {
        continue;
      }
      throw ospfParseError(parseErrorCode, line, prompt);
    }
    if (/^\S/.test(line)) {
      processId = null;
      areaId = null;
      currentArea = null;
    }
  }
  return {
    processIds: [...processIds].sort((left, right) => left - right),
    networks,
    areas,
    prompt,
    output,
  };
}

function ospfParseError(
  code: AppError["code"],
  line: string,
  prompt: string,
): AppError {
  return new AppError(code, "Could not parse the Huawei OSPF configuration.", {
    line: line.slice(0, 2000),
    prompt,
  });
}

function ipInterfaceBriefContainsInterface(
  output: string,
  interfaceName: string,
): boolean {
  return new RegExp(
    `(?:^|\\n)\\s*${escapeRegExp(interfaceName)}(?=\\s|$)`,
    "im",
  ).test(output.replace(/\r\n?/g, "\n"));
}

function parseVlanifIpFromConfiguration(
  vlanId: number,
  output: string,
  prompt: string,
  parseErrorCode: AppError["code"],
): VlanifIpObservation {
  const interfaceName = `Vlanif${vlanId}`;
  const normalized = output.replace(/\r\n?/g, "\n");
  const block = findInterfaceBlock(normalized, interfaceName);
  if (block === null) {
    return {
      interfaceName,
      exists: false,
      ipAddress: null,
      prefixLength: null,
      subnetMask: null,
      prompt,
      output,
    };
  }
  const configuredAddresses = [
    ...block.matchAll(/^\s+ip address\s+(\S+)\s+(\S+)(?:\s+\S+)*\s*$/gim),
  ];
  if (configuredAddresses.length === 0) {
    return {
      interfaceName,
      exists: true,
      ipAddress: null,
      prefixLength: null,
      subnetMask: null,
      prompt,
      output,
    };
  }
  const ipAddress = configuredAddresses[0]?.[1] ?? "";
  const prefixLength = parseSubnetPrefix(configuredAddresses[0]?.[2] ?? "");
  if (!isIpv4Literal(ipAddress) || prefixLength === null) {
    throw new AppError(
      parseErrorCode,
      `Could not parse the IPv4 configuration for ${interfaceName}.`,
      {
        interfaceName,
        outputExcerpt: output.slice(0, 2000),
        prompt,
      },
    );
  }
  return {
    interfaceName,
    exists: true,
    ipAddress,
    prefixLength,
    subnetMask: subnetMaskFromPrefix(prefixLength),
    prompt,
    output,
  };
}

function parseTrunkAllowedVlans(
  block: string,
  context: {
    interfaceName: string;
    outputExcerpt: string;
    prompt: string;
  },
): Pick<
  TrunkVlanObservation,
  "allowedVlans" | "allowsAll" | "explicitAllowedConfig"
> {
  const commandLines = [
    ...block.matchAll(
      /^\s+(undo\s+)?port trunk allow-pass vlan\s+(.+?)\s*$/gim,
    ),
  ];
  if (commandLines.length === 0) {
    return {
      allowedVlans: [1],
      allowsAll: false,
      explicitAllowedConfig: false,
    };
  }
  const values = new Set<number>([1]);
  let allowsAll = false;
  for (const match of commandLines) {
    const undo = match[1] !== undefined;
    const tokens = (match[2] ?? "").replace(/,/g, " ").trim().split(/\s+/);
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index]?.toLowerCase();
      if (token === "all") {
        if (!undo) {
          allowsAll = true;
        }
        continue;
      }
      const first = Number(token);
      if (!Number.isInteger(first) || first < 1 || first > 4094) {
        throw new AppError(
          "CLI_COMMAND_REJECTED",
          `Could not parse the trunk allowed VLANs for ${context.interfaceName}.`,
          context,
        );
      }
      if (tokens[index + 1]?.toLowerCase() === "to") {
        const last = Number(tokens[index + 2]);
        if (
          !Number.isInteger(last) ||
          last < first ||
          last > 4094
        ) {
          throw new AppError(
            "CLI_COMMAND_REJECTED",
            `Could not parse the trunk allowed VLAN range for ${context.interfaceName}.`,
            context,
          );
        }
        for (let vlanId = first; vlanId <= last; vlanId += 1) {
          if (undo) {
            values.delete(vlanId);
          } else {
            values.add(vlanId);
          }
        }
        index += 2;
        continue;
      }
      if (undo) {
        values.delete(first);
      } else {
        values.add(first);
      }
    }
  }
  return {
    allowedVlans: allowsAll ? [] : [...values].sort((left, right) => left - right),
    allowsAll,
    explicitAllowedConfig: true,
  };
}

function sliceInterfaceBlock(text: string, interfaceName: string): string {
  return findInterfaceBlock(text, interfaceName) ?? "";
}

function isPrefixLength(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 32;
}

function isIpv4Literal(value: string): boolean {
  const parts = value.split(".");
  return (
    parts.length === 4 &&
    parts.every(
      (part) =>
        /^(?:0|[1-9]\d{0,2})$/.test(part) &&
        Number(part) <= 255,
    )
  );
}

function parseSubnetPrefix(value: string): number | null {
  if (/^\d{1,2}$/.test(value)) {
    const prefix = Number(value);
    return isPrefixLength(prefix) ? prefix : null;
  }
  if (!isIpv4Literal(value)) {
    return null;
  }
  const mask = ipv4ToNumber(value);
  let prefix = 0;
  for (let bit = 31; bit >= 0; bit -= 1) {
    if ((mask & (1 << bit)) === 0) {
      break;
    }
    prefix += 1;
  }
  const expectedMask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return prefix >= 1 && mask === expectedMask ? prefix : null;
}

function ipv4ToNumber(value: string): number {
  return value
    .split(".")
    .map(Number)
    .reduce((result, octet) => ((result << 8) | octet) >>> 0, 0);
}

function findInterfaceBlock(text: string, interfaceName: string): string | null {
  const normalized = text.replace(/\r\n?/g, "\n");
  const escapedName = huaweiInterfaceNamePattern(interfaceName);
  const match = new RegExp(
    `^[ \\t]*interface\\s+${escapedName}\\s*$`,
    "im",
  ).exec(normalized);
  if (!match) {
    return null;
  }
  return sliceIndentedConfigurationBlock(
    normalized.slice(match.index + match[0].length),
  );
}

function huaweiInterfaceNamePattern(interfaceName: string): string {
  const suffix = /^(?:GigabitEthernet|XGigabitEthernet|Ethernet|10GE|40GE|100GE)(\d+(?:\/\d+){1,3})$/i.exec(
    interfaceName,
  )?.[1];
  if (!suffix) {
    return escapeRegExp(interfaceName);
  }
  const escapedSuffix = escapeRegExp(suffix);
  if (/^XGigabitEthernet/i.test(interfaceName)) {
    return `(?:XGigabitEthernet|XGE)${escapedSuffix}`;
  }
  if (/^GigabitEthernet/i.test(interfaceName)) {
    return `(?:GigabitEthernet|GE)${escapedSuffix}`;
  }
  if (/^Ethernet/i.test(interfaceName)) {
    return `(?:Ethernet|Eth)${escapedSuffix}`;
  }
  const prefix = interfaceName.slice(0, -suffix.length);
  return `${escapeRegExp(prefix)}${escapedSuffix}`;
}

function canonicalPhysicalInterfaceName(interfaceName: string): string {
  const match =
    /^(GigabitEthernet|XGigabitEthernet|Ethernet|GE|XGE|Eth|10GE|40GE|100GE)(\d+(?:\/\d+){1,3})$/i.exec(
      interfaceName,
    );
  if (!match) {
    return interfaceName;
  }
  const prefix = match[1]?.toUpperCase();
  const suffix = match[2] ?? "";
  if (prefix === "GE") {
    return `GigabitEthernet${suffix}`;
  }
  if (prefix === "XGE") {
    return `XGigabitEthernet${suffix}`;
  }
  if (prefix === "ETH") {
    return `Ethernet${suffix}`;
  }
  return `${prefix}${suffix}`;
}

function parseVlanIdExpression(value: string): number[] {
  const tokens = value
    .replace(/,/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const values = new Set<number>();
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? "";
    const parts = token.split("-");
    if (parts.length === 2) {
      const first = Number(parts[0]);
      const last = Number(parts[1]);
      if (
        Number.isInteger(first) &&
        Number.isInteger(last) &&
        first >= 1 &&
        last <= 4094 &&
        first <= last
      ) {
        for (let vlanId = first; vlanId <= last; vlanId += 1) {
          values.add(vlanId);
        }
      }
      continue;
    }
    const first = Number(token);
    if (!Number.isInteger(first) || first < 1 || first > 4094) {
      continue;
    }
    if (tokens[index + 1]?.toLowerCase() === "to") {
      const last = Number(tokens[index + 2]);
      if (Number.isInteger(last) && first <= last && last <= 4094) {
        for (let vlanId = first; vlanId <= last; vlanId += 1) {
          values.add(vlanId);
        }
        index += 2;
        continue;
      }
    }
    values.add(first);
  }
  return [...values].sort((left, right) => left - right);
}

function parseHybridVlanList(
  block: string,
  kind: "tagged" | "untagged",
): number[] {
  const values = new Set<number>();
  const pattern = new RegExp(
    `^\\s*(undo\\s+)?port hybrid ${kind} vlan\\s+(.+?)\\s*$`,
    "gim",
  );
  for (const match of block.matchAll(pattern)) {
    const undo = match[1] !== undefined;
    for (const vlanId of parseVlanIdExpression(match[2] ?? "")) {
      if (undo) {
        values.delete(vlanId);
      } else {
        values.add(vlanId);
      }
    }
  }
  return [...values].sort((left, right) => left - right);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function vlanBatchContains(value: string, vlanId: number): boolean {
  const tokens = value.trim().split(/\s+/).filter(Boolean);
  for (let index = 0; index < tokens.length; index += 1) {
    const first = Number(tokens[index]);
    if (!Number.isInteger(first)) {
      continue;
    }
    if (tokens[index + 1]?.toLowerCase() === "to") {
      const last = Number(tokens[index + 2]);
      if (Number.isInteger(last) && vlanId >= first && vlanId <= last) {
        return true;
      }
      index += 2;
      continue;
    }
    if (first === vlanId) {
      return true;
    }
  }
  return false;
}

function sliceIndentedConfigurationBlock(text: string): string {
  const lines = text.split("\n");
  const retained: string[] = [];
  for (const line of lines) {
    if (/^#\s*$/.test(line) || /^\S/.test(line)) {
      break;
    }
    retained.push(line);
  }
  return retained.join("\n");
}

class ConsoleSession {
  readonly #socket: Socket;
  readonly #state: SocketData = { buffer: "" };
  #promptWaiter: {
    resolve: (prompt: string) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
    settleTimer?: NodeJS.Timeout;
    responseRules: Array<{
      rule: ConsoleResponseRule;
      count: number;
      offset: number;
    }>;
  } | undefined;

  constructor(port: number) {
    this.#socket = createConnection({
      host: "127.0.0.1",
      port,
      timeout: 5_000,
    });
    this.#socket.setEncoding("binary");
    this.#socket.on("data", (chunk: string) => this.#onData(Buffer.from(chunk, "binary")));
    this.#socket.on("timeout", () => this.#fail(new Error("console connection timed out")));
    this.#socket.on("error", (error) => this.#fail(error));
    this.#socket.on("close", () => {
      if (this.#promptWaiter) {
        this.#fail(new Error("console connection closed"));
      }
    });
  }

  async connect(): Promise<void> {
    if (this.#socket.connecting) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error("console connection timed out"));
        }, 5_000);
        this.#socket.once("connect", () => {
          clearTimeout(timer);
          resolve();
        });
        this.#socket.once("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
      });
    }
  }

  async exchange(command: string, timeoutMs: number): Promise<{ text: string; prompt: string }> {
    return this.#exchange(command, timeoutMs);
  }

  async exchangeWithConfirmation(
    command: string,
    timeoutMs: number,
    confirmationPattern: RegExp,
  ): Promise<{ text: string; prompt: string }> {
    return this.#exchange(command, timeoutMs, [
      {
        pattern: confirmationPattern,
        response: "Y\r\n",
        maxMatches: MAX_CONFIRMATION_PROMPTS,
      },
    ]);
  }

  async exchangeWithResponses(
    command: string,
    timeoutMs: number,
    responseRules: ConsoleResponseRule[],
  ): Promise<{ text: string; prompt: string }> {
    return this.#exchange(command, timeoutMs, responseRules);
  }

  async #exchange(
    command: string,
    timeoutMs: number,
    responseRules: ConsoleResponseRule[] = [],
  ): Promise<{ text: string; prompt: string }> {
    this.#state.buffer = "";
    const waiter = this.#waitForPrompt(timeoutMs, responseRules);
    this.#socket.write(command);
    const prompt = await waiter;
    const text = this.#state.buffer;
    if (AUTH_PATTERN.test(text)) {
      throw new AppError(
        "CONSOLE_AUTH_REQUIRED",
        "The device console requires interactive authentication.",
        { prompt },
      );
    }
    return { text, prompt };
  }

  close(): void {
    this.#socket.destroy();
  }

  #onData(bytes: Buffer): void {
    const text = stripAnsiControlSequences(decodeConsole(bytes));
    this.#state.buffer += text;
    if (this.#promptWaiter?.settleTimer) {
      clearTimeout(this.#promptWaiter.settleTimer);
      delete this.#promptWaiter.settleTimer;
    }
    if (this.#state.buffer.length > MAX_OUTPUT_CHARS) {
      this.#fail(new Error("console output exceeded the configured limit"));
      return;
    }

    const waiter = this.#promptWaiter;
    if (waiter) {
      for (const state of waiter.responseRules) {
        const remaining = state.rule.maxMatches - state.count;
        if (remaining <= 0) {
          continue;
        }
        const consumed = consumeConfirmationPrompts(
          this.#state.buffer,
          state.rule.pattern,
          state.offset,
          remaining,
        );
        if (consumed.count === 0) {
          continue;
        }
        state.count += consumed.count;
        state.offset = consumed.nextOffset;
        for (let index = 0; index < consumed.count; index += 1) {
          this.#socket.write(state.rule.response);
        }
        const overLimit = consumeConfirmationPrompts(
          this.#state.buffer,
          state.rule.pattern,
          state.offset,
          1,
        );
        if (state.count >= state.rule.maxMatches && overLimit.count > 0) {
          this.#fail(
            new AppError(
              "CONFIGURATION_SAVE_FAILED",
              "The device requested more save responses than the fixed safety limit.",
            ),
          );
          return;
        }
      }
    }

    this.#state.buffer = consumeMorePrompts(
      this.#state.buffer,
      () => this.#socket.write(" "),
    );

    let promptSource = this.#state.buffer;
    for (const state of waiter?.responseRules ?? []) {
      promptSource = promptSource.replace(
        state.rule.pattern,
        (match) => match.replace(/\[(?:Y\/N|Y\/n|y\/n)\]/i, ""),
      );
    }
    const prompt = extractPrompt(promptSource);
    if (AUTH_PATTERN.test(this.#state.buffer)) {
      const waiter = this.#promptWaiter;
      if (waiter) {
        waiter.settleTimer = setTimeout(() => {
          this.#promptWaiter = undefined;
          clearTimeout(waiter.timer);
          waiter.resolve("");
        }, 100);
      }
    } else if (prompt) {
      const waiter = this.#promptWaiter;
      if (waiter) {
        waiter.settleTimer = setTimeout(() => {
          this.#promptWaiter = undefined;
          clearTimeout(waiter.timer);
          waiter.resolve(prompt);
        }, 100);
      }
    }
  }

  #waitForPrompt(
    timeoutMs: number,
    responseRules: ConsoleResponseRule[],
  ): Promise<string> {
    if (this.#promptWaiter) {
      return Promise.reject(new AppError("DEVICE_BUSY", "Console session already has a waiter."));
    }
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.#promptWaiter) {
          this.#promptWaiter = undefined;
          reject(new AppError("CONSOLE_NOT_READY", "Timed out waiting for a Huawei CLI prompt."));
        }
      }, timeoutMs);
      this.#promptWaiter = {
        resolve,
        reject,
        timer,
        responseRules: responseRules.map((rule) => ({
          rule,
          count: 0,
          offset: 0,
        })),
      };
    });
  }

  #fail(error: Error): void {
    const waiter = this.#promptWaiter;
    this.#promptWaiter = undefined;
    if (waiter) {
      clearTimeout(waiter.timer);
      if (waiter.settleTimer) {
        clearTimeout(waiter.settleTimer);
      }
      waiter.reject(error);
    }
  }
}

export class HuaweiConsoleClient
  implements
    ConsoleInspector,
    DeviceConfigurator,
    DevicePingProbe,
    ConsolePortIdentityProbe
{
  readonly #activePorts = new Set<number>();
  readonly #saveRetryCount: number;
  readonly #saveRetryDelayMs: number;
  readonly #saveRetryMaxDelayMs: number;
  readonly #saveRetryMaxElapsedMs: number;

  constructor(
    options: {
      saveRetryCount?: number;
      saveRetryDelayMs?: number;
      saveRetryMaxDelayMs?: number;
      saveRetryMaxElapsedMs?: number;
    } = {},
  ) {
    this.#saveRetryCount = Math.max(0, options.saveRetryCount ?? 4);
    this.#saveRetryDelayMs = Math.max(0, options.saveRetryDelayMs ?? 2_000);
    this.#saveRetryMaxDelayMs = Math.max(
      this.#saveRetryDelayMs,
      options.saveRetryMaxDelayMs ?? 8_000,
    );
    this.#saveRetryMaxElapsedMs = Math.max(
      0,
      options.saveRetryMaxElapsedMs ?? 45_000,
    );
  }

  async inspect(input: {
    port: number;
    expectedModel: string;
    view: ConsoleView;
    section?: ConfigurationSection | undefined;
  }): Promise<ConsoleInspection> {
    return this.#withSession(input.port, input.expectedModel, async (session, versionText) => {
      if (input.view === "save_status") {
        const currentCommand = "display current-configuration";
        const current = await session.exchange(`${currentCommand}\r\n`, 30_000);
        const currentOutput = cleanCommandOutput(current.text, currentCommand);
        if (CLI_ERROR_PATTERN.test(currentOutput)) {
          throw new AppError(
            "VIEW_UNSUPPORTED",
            "The device rejected the current-configuration readback command.",
            {
              view: input.view,
              port: input.port,
              outputExcerpt: currentOutput.slice(0, 2000),
            },
          );
        }
        const savedCommand = "display saved-configuration";
        const saved = await session.exchange(`${savedCommand}\r\n`, 30_000);
        const savedOutput = cleanCommandOutput(saved.text, savedCommand);
        if (
          !isSavedConfigurationFileMissing(savedOutput) &&
          CLI_ERROR_PATTERN.test(savedOutput)
        ) {
          throw new AppError(
            "VIEW_UNSUPPORTED",
            "The device rejected the saved-configuration readback command.",
            {
              view: input.view,
              port: input.port,
              outputExcerpt: savedOutput.slice(0, 2000),
            },
          );
        }
        return {
          port: input.port,
          prompt: saved.prompt,
          versionText,
          command: `${currentCommand}; ${savedCommand}`,
          output: "Configuration contents withheld; normalized digests only.",
          durationMs: 0,
          facts: { ...parseSaveStatus(currentOutput, savedOutput) },
        };
      }

      if (input.view === "configuration") {
        if (!/^(?:(?:S|AR|AC)\d+|Router)$/i.test(input.expectedModel)) {
          throw new AppError(
            "VIEW_UNSUPPORTED",
            "The configuration view is supported only on Huawei S-series, AR/Router, or AC devices.",
            {
              view: input.view,
              expectedModel: input.expectedModel,
              port: input.port,
            },
          );
        }
        const runningCommand = "display current-configuration";
        const running = await session.exchange(
          `${runningCommand}\r\n`,
          30_000,
        );
        const runningOutput = cleanCommandOutput(
          running.text,
          runningCommand,
        );
        if (CLI_ERROR_PATTERN.test(runningOutput)) {
          throw new AppError(
            "VIEW_UNSUPPORTED",
            "The device rejected the redacted configuration running-state read.",
            {
              view: input.view,
              port: input.port,
              outputExcerpt: runningOutput.slice(0, 2_000),
            },
          );
        }
        const savedCommand = "display saved-configuration";
        const saved = await session.exchange(`${savedCommand}\r\n`, 30_000);
        const savedOutput = cleanCommandOutput(saved.text, savedCommand);
        if (
          !isSavedConfigurationFileMissing(savedOutput) &&
          CLI_ERROR_PATTERN.test(savedOutput)
        ) {
          throw new AppError(
            "VIEW_UNSUPPORTED",
            "The device rejected the redacted configuration startup-state read.",
            {
              view: input.view,
              port: input.port,
              outputExcerpt: savedOutput.slice(0, 2_000),
            },
          );
        }
        return {
          port: input.port,
          prompt: saved.prompt,
          versionText,
          command: `${runningCommand}; ${savedCommand}`,
          output: "Configuration contents redacted and withheld.",
          durationMs: 0,
          facts: {
            ...parseConfigurationView(
              runningOutput,
              savedOutput,
              saved.prompt,
              input.section,
            ),
          },
        };
      }

      if (input.view === "switchport") {
        if (!/^(?:S|AC)\d+/i.test(input.expectedModel)) {
          throw new AppError(
            "VIEW_UNSUPPORTED",
            "The switchport view is supported only on Huawei S-series or AC devices.",
            {
              view: input.view,
              expectedModel: input.expectedModel,
              port: input.port,
            },
          );
        }
        const portVlanCommand = "display port vlan";
        const portVlan = await session.exchange(`${portVlanCommand}\r\n`, 20_000);
        const portVlanOutput = cleanCommandOutput(
          portVlan.text,
          portVlanCommand,
        );
        if (CLI_ERROR_PATTERN.test(portVlanOutput)) {
          throw new AppError(
            "VIEW_UNSUPPORTED",
            "The device rejected the switchport readback command.",
            {
              view: input.view,
              port: input.port,
              outputExcerpt: portVlanOutput.slice(0, 2000),
            },
          );
        }
        const currentCommand = "display current-configuration";
        const current = await session.exchange(`${currentCommand}\r\n`, 30_000);
        const currentOutput = cleanCommandOutput(current.text, currentCommand);
        if (CLI_ERROR_PATTERN.test(currentOutput)) {
          throw new AppError(
            "VIEW_UNSUPPORTED",
            "The device rejected the current-configuration readback command.",
            {
              view: input.view,
              port: input.port,
              outputExcerpt: currentOutput.slice(0, 2000),
            },
          );
        }
        return {
          port: input.port,
          prompt: current.prompt,
          versionText,
          command: `${portVlanCommand}; ${currentCommand}`,
          output: "Switchport configuration contents withheld; normalized entries only.",
          durationMs: 0,
          facts: {
            ...parseSwitchportObservation(
              portVlanOutput,
              currentOutput,
              current.prompt,
            ),
          },
        };
      }

      if (input.view === "nat") {
        const outboundCommand = "display nat outbound";
        const outbound = await session.exchange(
          `${outboundCommand}\r\n`,
          20_000,
        );
        const outboundOutput = cleanCommandOutput(
          outbound.text,
          outboundCommand,
        );
        if (CLI_ERROR_PATTERN.test(outboundOutput)) {
          throw new AppError(
            "VIEW_UNSUPPORTED",
            "The device rejected the NAT outbound readback command.",
            {
              view: input.view,
              port: input.port,
              outputExcerpt: outboundOutput.slice(0, 2000),
            },
          );
        }
        const serverCommand = "display nat server";
        const server = await session.exchange(`${serverCommand}\r\n`, 20_000);
        const serverOutput = cleanCommandOutput(server.text, serverCommand);
        if (CLI_ERROR_PATTERN.test(serverOutput)) {
          throw new AppError(
            "VIEW_UNSUPPORTED",
            "The device rejected the NAT server readback command.",
            {
              view: input.view,
              port: input.port,
              outputExcerpt: serverOutput.slice(0, 2000),
            },
          );
        }
        let staticCommand = "display nat static";
        const staticResult = await session.exchange(
          `${staticCommand}\r\n`,
          20_000,
        );
        let staticOutput = cleanCommandOutput(
          staticResult.text,
          staticCommand,
        );
        if (CLI_ERROR_PATTERN.test(staticOutput)) {
          staticCommand = "display current-configuration";
          const staticFallback = await session.exchange(
            `${staticCommand}\r\n`,
            30_000,
          );
          staticOutput = cleanCommandOutput(
            staticFallback.text,
            staticCommand,
          );
          if (CLI_ERROR_PATTERN.test(staticOutput)) {
            throw new AppError(
              "VIEW_UNSUPPORTED",
              "The device rejected the NAT static readback commands.",
              {
                view: input.view,
                port: input.port,
                outputExcerpt: staticOutput.slice(0, 2000),
              },
            );
          }
        }
        return {
          port: input.port,
          prompt: server.prompt,
          versionText,
          command: `${outboundCommand}; ${serverCommand}; ${staticCommand}`,
          output: "NAT configuration contents withheld; normalized entries only.",
          durationMs: 0,
          facts: {
            ...parseNatInspection(outboundOutput, serverOutput, staticOutput),
          },
        };
      }

      const command = consoleViewCommands[input.view];
      const result =
        input.view === "version"
          ? await session.exchange("display version\r\n", 15_000)
          : await session.exchange(`${command}\r\n`, 20_000);
      const output = cleanCommandOutput(result.text, command);
      if (CLI_ERROR_PATTERN.test(output)) {
        throw new AppError(
          "VIEW_UNSUPPORTED",
          `The device rejected the read-only command for view ${input.view}.`,
          {
            view: input.view,
            port: input.port,
          },
        );
      }
      return {
        port: input.port,
        prompt: result.prompt,
        versionText,
        command,
        output,
        durationMs: 0,
        facts: parseConsoleFacts(input.view, output),
      };
    }, true);
  }

  async pingDevice(input: {
    port: number;
    expectedModel: string;
    targetIp: string;
    sourceIp?: string | undefined;
    count: number;
    timeoutMs?: number | undefined;
    perPacketTimeoutMs?: number | undefined;
    commandTimeoutMs?: number | undefined;
  }): Promise<PingObservation> {
    const targetError = validateUnicastIpv4Address(input.targetIp);
    const sourceError =
      input.sourceIp === undefined
        ? null
        : validateUnicastIpv4Address(input.sourceIp);
    if (targetError || sourceError) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "Ping source or target address is invalid.",
        {
          targetIp: input.targetIp,
          sourceIp: input.sourceIp ?? null,
          targetError,
          sourceError,
        },
      );
    }
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > 5) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "Ping count must be an integer from 1 through 5.",
      );
    }
    const perPacketTimeoutMs =
      input.perPacketTimeoutMs ?? input.timeoutMs ?? 1_000;
    if (
      input.timeoutMs !== undefined &&
      input.perPacketTimeoutMs !== undefined &&
      input.timeoutMs !== input.perPacketTimeoutMs
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "timeoutMs and perPacketTimeoutMs must match when both are supplied.",
        {
          timeoutMs: input.timeoutMs,
          perPacketTimeoutMs: input.perPacketTimeoutMs,
        },
      );
    }
    if (
      !Number.isInteger(perPacketTimeoutMs) ||
      perPacketTimeoutMs < 500 ||
      perPacketTimeoutMs > 3000
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "Huawei per-packet ping timeout must be an integer from 500 through 3000 ms.",
        { perPacketTimeoutMs },
      );
    }
    const commandTimeoutMs = input.commandTimeoutMs ?? 30_000;
    if (
      !Number.isInteger(commandTimeoutMs) ||
      commandTimeoutMs < 3_000 ||
      commandTimeoutMs > 60_000
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "The overall ping command timeout must be an integer from 3000 through 60000 ms.",
        { commandTimeoutMs },
      );
    }
    const command = [
      "ping",
      "-c",
      String(input.count),
      "-t",
      String(perPacketTimeoutMs),
      ...(input.sourceIp === undefined ? [] : ["-a", input.sourceIp]),
      input.targetIp,
    ].join(" ");
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const result = await session.exchange(`${command}\r\n`, commandTimeoutMs);
      return parsePingOutput(
        cleanCommandOutput(result.text, command),
        result.prompt,
        command,
      );
    });
  }

  async readStpPriority(input: {
    port: number;
    expectedModel: string;
  }): Promise<StpPriorityObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readStpPriorityInSession(session);
    });
  }

  async readSavedStpPriority(input: {
    port: number;
    expectedModel: string;
  }): Promise<StpPriorityObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedStpPriorityInSession(session);
    });
  }

  async applyStpPriority(input: {
    port: number;
    expectedModel: string;
    priority: number;
  }): Promise<StpPriorityApplyResult> {
    assertStpPriority(input.priority);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readStpPriorityInSession(session);
      if (
        before.priority === input.priority &&
        before.explicitPriority === (input.priority !== 32768)
      ) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: `STP bridge priority already equals ${input.priority}.`,
            details: { observed: summarizeStpPriority(before) },
          },
        };
      }

      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        mutationAttempted = true;
        const fixedCommand =
          input.priority === 32768
            ? "undo stp priority"
            : `stp priority ${input.priority}`;
        outputParts.push(
          await this.#sendChecked(
            session,
            `${fixedCommand}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            "return\r\n",
            10_000,
            /^<[^>]+>$/,
          ),
        );
        const after = await this.#readStpPriorityInSession(session);
        if (!stpPriorityMatches(after, input.priority)) {
          return {
            status: "verification_failed",
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "STP bridge priority readback did not match the requested state.",
              details: {
                expectedPriority: input.priority,
                observed: summarizeStpPriority(after),
              },
            },
          };
        }
        return {
          status: "verified",
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(
          error,
          "CHANGE_PRECONDITION_FAILED",
        );
        return {
          status: "failed",
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async rollbackStpPriority(input: {
    port: number;
    expectedModel: string;
    restore: Pick<StpPriorityObservation, "priority" | "explicitPriority">;
  }): Promise<StpPriorityRollbackResult> {
    assertStpPriority(input.restore.priority);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readStpPriorityInSession(session);
      if (stpPriorityMatchesRestore(before, input.restore)) {
        return {
          status: "not_needed",
          before,
          after: before,
          output: "",
        };
      }

      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        const fixedCommand =
          input.restore.priority === 32768 &&
          !input.restore.explicitPriority
            ? "undo stp priority"
            : `stp priority ${input.restore.priority}`;
        outputParts.push(
          await this.#sendChecked(
            session,
            `${fixedCommand}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            "return\r\n",
            10_000,
            /^<[^>]+>$/,
          ),
        );
        const after = await this.#readStpPriorityInSession(session);
        if (!stpPriorityMatchesRestore(after, input.restore)) {
          return {
            status: "failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: "STP bridge priority rollback did not restore the original state.",
              details: {
                expected: input.restore,
                observed: summarizeStpPriority(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(
          error,
          "CHANGE_ROLLBACK_FAILED",
        );
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async persistStpPriority(input: {
    port: number;
    expectedModel: string;
    expectedPriority: number;
    expectedExplicitPriority: boolean;
  }): Promise<StpPriorityPersistenceResult> {
    assertStpPriority(input.expectedPriority);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedStpPriorityInSession(session);
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedStpPriorityInSession(session);
        if (
          after.priority !== input.expectedPriority ||
          after.explicitPriority !== input.expectedExplicitPriority
        ) {
          return {
            status: "verification_failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved STP bridge priority did not match the expected state.",
              details: {
                expectedPriority: input.expectedPriority,
                expectedExplicitPriority: input.expectedExplicitPriority,
                observed: summarizeStpPriority(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readDhcpPool(input: {
    port: number;
    expectedModel: string;
    poolName: string;
  }): Promise<DhcpPoolObservation> {
    assertDhcpPoolName(input.poolName);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readDhcpPoolInSession(session, input.poolName);
    });
  }

  async readSavedDhcpPool(input: {
    port: number;
    expectedModel: string;
    poolName: string;
  }): Promise<DhcpPoolObservation> {
    assertDhcpPoolName(input.poolName);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedDhcpPoolInSession(session, input.poolName);
    });
  }

  async readDhcpPoolUsage(input: {
    port: number;
    expectedModel: string;
    poolName: string;
  }): Promise<DhcpPoolUsageObservation> {
    assertDhcpPoolName(input.poolName);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readDhcpPoolUsageInSession(session, input.poolName);
    });
  }

  async applyDhcpPool(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "create";
          poolName: string;
          network: string;
          prefixLength: number;
          subnetMask: string;
          gateway: string;
          dnsList: string[];
          option43IpList: string[];
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
          poolName: string;
        },
  ): Promise<DhcpPoolApplyResult> {
    assertDhcpPoolName(input.poolName);
    const desiredPool =
      input.operation === "create"
        ? dhcpPoolDefinitionFromCreateInput(input)
        : null;
    if (desiredPool !== null) {
      assertDhcpPoolDefinition(desiredPool);
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readDhcpPoolInSession(
        session,
        input.poolName,
      );
      if (input.operation === "create") {
        assertDhcpPoolCanCreate(before, desiredPool as DhcpPoolDefinition);
      } else if (!before.exists) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: `DHCP pool ${input.poolName} does not exist.`,
            details: { observed: summarizeDhcpPool(before) },
          },
        };
      } else {
        const usage = await this.#readDhcpPoolUsageInSession(
          session,
          input.poolName,
        );
        if (!usage.exists || usage.used !== 0) {
          return {
            status: "failed",
            mutationAttempted: false,
            before,
            after: before,
            output: usage.output,
            error: {
              code: "CONFIGURATION_NOT_SAFE",
              message:
                "DHCP pool removal requires a verified active-lease count of zero.",
              details: {
                poolName: input.poolName,
                usageExists: usage.exists,
                used: usage.used,
                total: usage.total,
              },
            },
          };
        }
      }

      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        mutationAttempted = true;
        if (input.operation === "create") {
          if (!before.dhcpEnabled) {
            outputParts.push(
              await this.#setDhcpEnabledInSession(session, true),
            );
          }
          outputParts.push(
            ...(await this.#createDhcpPoolInSession(
              session,
              desiredPool as DhcpPoolDefinition,
            )),
          );
        } else {
          outputParts.push(
            ...(await this.#removeDhcpPoolInSession(
              session,
              input.poolName,
            )),
          );
        }
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readDhcpPoolInSession(
          session,
          input.poolName,
        );
        const expectedPools =
          input.operation === "create"
            ? [
                ...before.pools.filter(
                  (pool) =>
                    pool.poolName.toLowerCase() !==
                    input.poolName.toLowerCase(),
                ),
                desiredPool as DhcpPoolDefinition,
              ]
            : before.pools.filter(
                (pool) =>
                  pool.poolName.toLowerCase() !== input.poolName.toLowerCase(),
              );
        const expectedDhcpEnabled =
          input.operation === "create" ? true : before.dhcpEnabled;
        if (
          !dhcpObservationMatches(
            after,
            input.poolName,
            input.operation === "create"
              ? (desiredPool as DhcpPoolDefinition)
              : null,
            expectedDhcpEnabled,
          ) ||
          !sameDhcpPoolDefinitions(after.pools, expectedPools)
        ) {
          return {
            status: "verification_failed",
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "DHCP pool readback did not match the requested state.",
              details: {
                operation: input.operation,
                expectedPool: desiredPool,
                expectedDhcpEnabled,
                expectedPools,
                observed: summarizeDhcpPool(after),
              },
            },
          };
        }
        return {
          status: "verified",
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(
          error,
          "CHANGE_PRECONDITION_FAILED",
        );
        return {
          status: "failed",
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async rollbackDhcpPool(input: {
    port: number;
    expectedModel: string;
    poolName: string;
    restorePool: DhcpPoolDefinition | null;
    restoreDhcpEnabled: boolean;
  }): Promise<DhcpPoolRollbackResult> {
    assertDhcpPoolName(input.poolName);
    if (
      input.restorePool !== null &&
      input.restorePool.poolName.toLowerCase() !== input.poolName.toLowerCase()
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "The DHCP pool rollback definition does not match the requested pool name.",
      );
    }
    if (input.restorePool !== null) {
      assertDhcpPoolDefinition(input.restorePool);
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readDhcpPoolInSession(
        session,
        input.poolName,
      );
      const desiredPools = before.pools.filter(
        (pool) =>
          pool.poolName.toLowerCase() !== input.poolName.toLowerCase(),
      );
      if (input.restorePool !== null) {
        desiredPools.push(input.restorePool);
      }
      if (
        dhcpObservationMatches(
          before,
          input.poolName,
          input.restorePool,
          input.restoreDhcpEnabled,
        ) &&
        sameDhcpPoolDefinitions(before.pools, desiredPools)
      ) {
        return {
          status: "not_needed",
          before,
          after: before,
          output: "",
        };
      }

      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        if (input.restoreDhcpEnabled && !before.dhcpEnabled) {
          outputParts.push(
            await this.#setDhcpEnabledInSession(session, true),
          );
        }

        const currentTarget =
          before.pools.find(
            (pool) =>
              pool.poolName.toLowerCase() === input.poolName.toLowerCase(),
          ) ?? null;
        const shouldReplaceTarget =
          currentTarget !== null &&
          (input.restorePool === null ||
            !dhcpPoolDefinitionsEqual(currentTarget, input.restorePool));
        if (shouldReplaceTarget) {
          outputParts.push(
            ...(await this.#removeDhcpPoolInSession(
              session,
              input.poolName,
            )),
          );
        }
        if (
          input.restorePool !== null &&
          (currentTarget === null || shouldReplaceTarget)
        ) {
          outputParts.push(
            ...(await this.#createDhcpPoolInSession(
              session,
              input.restorePool,
            )),
          );
        }
        if (!input.restoreDhcpEnabled && desiredPools.length === 0) {
          outputParts.push(
            await this.#setDhcpEnabledInSession(session, false),
          );
        }
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readDhcpPoolInSession(
          session,
          input.poolName,
        );
        if (
          !dhcpObservationMatches(
            after,
            input.poolName,
            input.restorePool,
            input.restoreDhcpEnabled,
          ) ||
          !sameDhcpPoolDefinitions(after.pools, desiredPools)
        ) {
          return {
            status: "failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: "DHCP pool rollback did not restore the original state.",
              details: {
                expectedPool: input.restorePool,
                expectedDhcpEnabled: input.restoreDhcpEnabled,
                expectedPools: desiredPools,
                observed: summarizeDhcpPool(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        await this.#returnToUserViewBestEffort(session);
        const appError = asConsoleAppError(
          error,
          "CHANGE_ROLLBACK_FAILED",
        );
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async persistDhcpPool(input: {
    port: number;
    expectedModel: string;
    poolName: string;
    expectedPool: DhcpPoolDefinition | null;
    expectedDhcpEnabled: boolean;
  }): Promise<DhcpPoolPersistenceResult> {
    assertDhcpPoolName(input.poolName);
    if (input.expectedPool !== null) {
      assertDhcpPoolDefinition(input.expectedPool);
      if (
        input.expectedPool.poolName.toLowerCase() !==
        input.poolName.toLowerCase()
      ) {
        throw new AppError(
          "INVALID_ARGUMENT",
          "The expected DHCP pool does not match the requested pool name.",
        );
      }
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedDhcpPoolInSession(
        session,
        input.poolName,
      );
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedDhcpPoolInSession(
          session,
          input.poolName,
        );
        if (
          !dhcpObservationMatches(
            after,
            input.poolName,
            input.expectedPool,
            input.expectedDhcpEnabled,
          )
        ) {
          return {
            status: "verification_failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved DHCP pool configuration did not match the expected state.",
              details: {
                expectedPool: input.expectedPool,
                expectedDhcpEnabled: input.expectedDhcpEnabled,
                observed: summarizeDhcpPool(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readCapwapSource(input: {
    port: number;
    expectedModel: string;
  }): Promise<CapwapSourceObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readCapwapSourceInSession(session);
    });
  }

  async readSavedCapwapSource(input: {
    port: number;
    expectedModel: string;
  }): Promise<CapwapSourceObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedCapwapSourceInSession(session);
    });
  }

  async applyCapwapSource(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "set";
          vlanId: number;
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
        },
  ): Promise<CapwapSourceApplyResult> {
    if (input.operation === "set") {
      assertVlanId(input.vlanId);
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readCapwapSourceInSession(session);
      if (
        input.operation === "set" &&
        before.exists
      ) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: "A CAPWAP source interface is already configured.",
            details: { observed: summarizeCapwapSource(before) },
          },
        };
      }
      if (input.operation === "remove" && !before.exists) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: "No CAPWAP source interface is configured.",
            details: { observed: summarizeCapwapSource(before) },
          },
        };
      }
      const outputParts: string[] = [];
      let mutationAttempted = false;
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        mutationAttempted = true;
        if (input.operation === "set") {
          outputParts.push(
            await this.#sendChecked(
              session,
              `capwap source interface vlanif ${input.vlanId}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        } else {
          const undoVlanId = before.vlanId;
          if (undoVlanId === null) {
            throw new AppError(
              "CLI_COMMAND_REJECTED",
              "CAPWAP source VLAN ID is unavailable for removal.",
              { observed: summarizeCapwapSource(before) },
            );
          }
          outputParts.push(
            await this.#sendCheckedWithConfirmation(
              session,
              `undo capwap source interface vlanif ${undoVlanId}\r`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        outputParts.push(
          await this.#sendChecked(
            session,
            "return\r\n",
            10_000,
            /^<[^>]+>$/,
          ),
        );
        const after = await this.#readCapwapSourceInSession(session);
        const verified =
          input.operation === "set"
            ? after.exists && after.vlanId === input.vlanId
            : !after.exists && after.vlanId === null;
        if (!verified) {
          return {
            status: "verification_failed",
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "CAPWAP source interface readback did not match the requested state.",
              details: {
                operation: input.operation,
                expectedVlanId:
                  input.operation === "set" ? input.vlanId : null,
                observed: summarizeCapwapSource(after),
              },
            },
          };
        }
        return {
          status: "verified",
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        await this.#returnToUserViewBestEffort(session);
        const appError = asConsoleAppError(
          error,
          "CHANGE_PRECONDITION_FAILED",
        );
        return {
          status: "failed",
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async rollbackCapwapSource(input: {
    port: number;
    expectedModel: string;
    restoreVlanId: number | null;
  }): Promise<CapwapSourceRollbackResult> {
    if (input.restoreVlanId !== null) {
      assertVlanId(input.restoreVlanId);
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readCapwapSourceInSession(session);
      if (capwapSourceMatches(before, input.restoreVlanId)) {
        return {
          status: "not_needed",
          before,
          after: before,
          output: "",
        };
      }
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        if (input.restoreVlanId === null) {
          const undoVlanId = before.vlanId;
          if (undoVlanId === null) {
            throw new AppError(
              "CLI_COMMAND_REJECTED",
              "CAPWAP source VLAN ID is unavailable for rollback.",
              { observed: summarizeCapwapSource(before) },
            );
          }
          outputParts.push(
            await this.#sendCheckedWithConfirmation(
              session,
              `undo capwap source interface vlanif ${undoVlanId}\r`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        } else {
          outputParts.push(
            await this.#sendChecked(
              session,
              `capwap source interface vlanif ${input.restoreVlanId}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        outputParts.push(
          await this.#sendChecked(
            session,
            "return\r\n",
            10_000,
            /^<[^>]+>$/,
          ),
        );
        const after = await this.#readCapwapSourceInSession(session);
        if (!capwapSourceMatches(after, input.restoreVlanId)) {
          return {
            status: "failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: "CAPWAP source rollback did not restore the original state.",
              details: {
                expectedVlanId: input.restoreVlanId,
                observed: summarizeCapwapSource(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        await this.#returnToUserViewBestEffort(session);
        const appError = asConsoleAppError(
          error,
          "CHANGE_ROLLBACK_FAILED",
        );
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async persistCapwapSource(input: {
    port: number;
    expectedModel: string;
    expectedVlanId: number | null;
  }): Promise<CapwapSourcePersistenceResult> {
    if (input.expectedVlanId !== null) {
      assertVlanId(input.expectedVlanId);
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedCapwapSourceInSession(session);
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedCapwapSourceInSession(session);
        if (!capwapSourceMatches(after, input.expectedVlanId)) {
          return {
            status: "verification_failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved CAPWAP source configuration did not match the expected state.",
              details: {
                expectedVlanId: input.expectedVlanId,
                observed: summarizeCapwapSource(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readWlanService(input: {
    port: number;
    expectedModel: string;
    profileName: string;
    apGroup: string;
    wlanId: number;
    radio: 0 | 1 | "all";
  }): Promise<WlanServiceObservation> {
    assertWlanServiceIdentity(input);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readWlanServiceInSession(session, input);
    });
  }

  async readSavedWlanService(input: {
    port: number;
    expectedModel: string;
    profileName: string;
    apGroup: string;
    wlanId: number;
    radio: 0 | 1 | "all";
  }): Promise<WlanServiceObservation> {
    assertWlanServiceIdentity(input);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedWlanServiceInSession(session, input);
    });
  }

  async applyWlanService(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "create";
          profileName: string;
          apGroup: string;
          wlanId: number;
          radio: 0 | 1 | "all";
          ssid: string;
          serviceVlanId: number;
          forwardMode: "direct-forward" | "tunnel";
          securityMode: "wpa2-psk-aes" | "open";
          passphrase: string | null;
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
          profileName: string;
          apGroup: string;
          wlanId: number;
          radio: 0 | 1 | "all";
        },
  ): Promise<WlanServiceApplyResult> {
    assertWlanServiceIdentity(input);
    const passphrase =
      input.operation === "create" ? input.passphrase : null;
    if (input.operation === "create") {
      assertWlanServiceCreateInput(input);
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readWlanServiceInSession(session, input);
      if (
        input.operation === "create" &&
        (before.securityProfileExists ||
          before.ssidProfileExists ||
          before.vapProfileExists ||
          before.bindingExists)
      ) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message:
              "A WLAN profile or AP-group binding with the requested name already exists.",
            details: { observed: summarizeWlanService(before) },
          },
        };
      }
      if (
        input.operation === "remove" &&
        (!before.apGroupExists ||
          !before.securityProfileExists ||
          !before.ssidProfileExists ||
          !before.vapProfileExists ||
          !before.bindingExists)
      ) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message:
              "The complete WLAN service profiles and AP-group binding do not exist.",
            details: { observed: summarizeWlanService(before) },
          },
        };
      }

      const outputParts: string[] = [];
      let mutationAttempted = false;
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        mutationAttempted = true;
        if (input.operation === "create") {
          outputParts.push(
            ...(await this.#createWlanServiceProfilesInSession(
              session,
              input,
              input.ssid,
              input.serviceVlanId,
              input.forwardMode,
              input.securityMode,
              input.passphrase,
              false,
              input.apGroup,
            )),
          );
        } else {
          outputParts.push(
            ...(await this.#removeWlanServiceProfilesInSession(
              session,
              input,
              false,
              before,
            )),
          );
        }
        outputParts.push(
          await this.#sendChecked(
            session,
            "return\r\n",
            10_000,
            /^<[^>]+>$/,
          ),
        );
        const after = await this.#readWlanServiceInSession(session, input);
        const verified =
          input.operation === "create"
            ? wlanServiceMatchesCreate(after, input)
            : wlanServiceMatchesRemoved(after, input);
        if (!verified) {
          return {
            status: "verification_failed",
            mutationAttempted,
            before,
            after,
            output: sanitizeOspfAuthText(
              outputParts.join(""),
              passphrase,
            ),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "WLAN service readback did not match the requested state.",
              details: {
                operation: input.operation,
                expected: expectedWlanServiceAfterApply(input),
                observed: summarizeWlanService(after),
              },
            },
          };
        }
        return {
          status: "verified",
          mutationAttempted,
          before,
          after,
          output: sanitizeOspfAuthText(
            outputParts.join(""),
            passphrase,
          ),
        };
      } catch (error) {
        await this.#returnToUserViewBestEffort(session);
        return {
          status: "failed",
          mutationAttempted,
          before,
          after: null,
          output: sanitizeOspfAuthText(
            outputParts.join(""),
            passphrase,
          ),
          error: sanitizedConsoleError(
            error,
            "CHANGE_PRECONDITION_FAILED",
            passphrase,
          ),
        };
      }
    });
  }

  async rollbackWlanService(input: {
    port: number;
    expectedModel: string;
    profileName: string;
    apGroup: string;
    wlanId: number;
    radio: 0 | 1 | "all";
    restore: Pick<
      WlanServiceObservation,
      | "apGroupExists"
      | "securityProfileExists"
      | "ssidProfileExists"
      | "vapProfileExists"
      | "bindingExists"
      | "ssid"
      | "serviceVlanId"
      | "forwardMode"
      | "securityMode"
      | "hasCipher"
      | "cipher"
    >;
  }): Promise<WlanServiceRollbackResult> {
    assertWlanServiceIdentity(input);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readWlanServiceInSession(session, input);
      if (wlanServiceMatchesRestore(before, input.restore)) {
        return {
          status: "not_needed",
          before,
          after: before,
          output: "",
        };
      }
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          ...(await this.#removeWlanServiceProfilesInSession(
            session,
            input,
            input.restore.apGroupExists,
            before,
          )),
        );
        if (
          input.restore.securityProfileExists &&
          input.restore.ssidProfileExists &&
          input.restore.vapProfileExists &&
          input.restore.bindingExists
        ) {
          outputParts.push(
            ...(await this.#createWlanServiceProfilesInSession(
              session,
              input,
              input.restore.ssid as string,
              input.restore.serviceVlanId as number,
              input.restore.forwardMode as "direct-forward" | "tunnel",
              input.restore.securityMode as "wpa2-psk-aes" | "open",
              input.restore.cipher,
              true,
              input.apGroup,
            )),
          );
        }
        outputParts.push(
          await this.#sendChecked(
            session,
            "return\r\n",
            10_000,
            /^<[^>]+>$/,
          ),
        );
        const after = await this.#readWlanServiceInSession(session, input);
        if (!wlanServiceMatchesRestore(after, input.restore)) {
          return {
            status: "failed",
            before,
            after,
            output: sanitizeOspfAuthText(
              outputParts.join(""),
              input.restore.cipher,
            ),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: "WLAN service rollback did not restore the original state.",
              details: {
                expected: summarizeWlanServiceRestore(input.restore),
                observed: summarizeWlanService(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: sanitizeOspfAuthText(
            outputParts.join(""),
            input.restore.cipher,
          ),
        };
      } catch (error) {
        await this.#returnToUserViewBestEffort(session);
        return {
          status: "failed",
          before,
          after: null,
          output: sanitizeOspfAuthText(
            outputParts.join(""),
            input.restore.cipher,
          ),
          error: sanitizedConsoleError(
            error,
            "CHANGE_ROLLBACK_FAILED",
            input.restore.cipher,
          ),
        };
      }
    });
  }

  async persistWlanService(input: {
    port: number;
    expectedModel: string;
    profileName: string;
    apGroup: string;
    wlanId: number;
    radio: 0 | 1 | "all";
    expected: Pick<
      WlanServiceObservation,
      | "apGroupExists"
      | "securityProfileExists"
      | "ssidProfileExists"
      | "vapProfileExists"
      | "bindingExists"
      | "ssid"
      | "serviceVlanId"
      | "forwardMode"
      | "securityMode"
      | "hasCipher"
    >;
  }): Promise<WlanServicePersistenceResult> {
    assertWlanServiceIdentity(input);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedWlanServiceInSession(session, input);
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedWlanServiceInSession(session, input);
        if (!wlanServiceMatchesExpected(after, input.expected)) {
          return {
            status: "verification_failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved WLAN service configuration did not match the expected state.",
              details: {
                expected: input.expected,
                observed: summarizeWlanService(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readWlanApRegistration(input: {
    port: number;
    expectedModel: string;
    apId: number;
  }): Promise<WlanApConfigObservation> {
    assertWlanApId(input.apId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readWlanApRegistrationInSession(session, input.apId);
    });
  }

  async readWlanApRegistry(input: {
    port: number;
    expectedModel: string;
  }): Promise<WlanApConfigObservation[]> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readWlanApRegistryInSession(session);
    });
  }

  async readSavedWlanApRegistration(input: {
    port: number;
    expectedModel: string;
    apId: number;
  }): Promise<WlanApConfigObservation> {
    assertWlanApId(input.apId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedWlanApRegistrationInSession(session, input.apId);
    });
  }

  async readSavedWlanApRegistry(input: {
    port: number;
    expectedModel: string;
  }): Promise<WlanApConfigObservation[]> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedWlanApRegistryInSession(session);
    });
  }

  async readWlanApGroups(input: {
    port: number;
    expectedModel: string;
  }): Promise<WlanApGroupObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readWlanApGroupsInSession(session);
    });
  }

  async readSavedWlanApGroups(input: {
    port: number;
    expectedModel: string;
  }): Promise<WlanApGroupObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedWlanApGroupsInSession(session);
    });
  }

  async applyWlanAp(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "register";
          apId: number;
          apMac: string;
          apName: string;
          apGroup: string;
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
          apId: number;
        },
  ): Promise<WlanApApplyResult> {
    assertWlanApId(input.apId);
    if (input.operation === "register") {
      assertWlanApRegistrationCreateInput(input);
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readWlanApRegistrationInSession(
        session,
        input.apId,
      );
      if (input.operation === "register" && before.exists) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: `WLAN AP ID ${input.apId} already exists.`,
            details: { observed: summarizeWlanApConfig(before) },
          },
        };
      }
      if (input.operation === "remove" && !before.exists) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: `WLAN AP ID ${input.apId} does not exist.`,
            details: { observed: summarizeWlanApConfig(before) },
          },
        };
      }

      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            "wlan\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        mutationAttempted = true;
        if (input.operation === "register") {
          outputParts.push(
            await this.#sendChecked(
              session,
              `ap-id ${input.apId} ap-mac ${input.apMac}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
          outputParts.push(
            await this.#sendChecked(
              session,
              `ap-name ${input.apName}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
          outputParts.push(
            await this.#sendCheckedWithConfirmation(
              session,
              `ap-group ${input.apGroup}\r`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
          outputParts.push(
            await this.#sendChecked(
              session,
              "quit\r\n",
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        } else {
          outputParts.push(
            await this.#sendCheckedWithConfirmation(
              session,
              `undo ap ap-id ${input.apId}\r`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        outputParts.push(
          await this.#sendChecked(
            session,
            "return\r\n",
            10_000,
            /^<[^>]+>$/,
          ),
        );
        const after = await this.#readWlanApRegistrationInSession(
          session,
          input.apId,
        );
        const expected =
          input.operation === "register"
            ? {
                exists: true,
                macAddress: input.apMac,
                name: input.apName,
                group: input.apGroup,
              }
            : {
                exists: false,
                macAddress: null,
                name: null,
                group: null,
              };
        if (!wlanApMatchesExpected(after, expected)) {
          return {
            status: "verification_failed",
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message:
                "WLAN AP registration readback did not match the requested state.",
              details: {
                operation: input.operation,
                expected,
                observed: summarizeWlanApConfig(after),
              },
            },
          };
        }
        return {
          status: "verified",
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        await this.#returnToUserViewBestEffort(session);
        const appError = asConsoleAppError(
          error,
          "CHANGE_PRECONDITION_FAILED",
        );
        return {
          status: "failed",
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async rollbackWlanAp(input: {
    port: number;
    expectedModel: string;
    apId: number;
    restore: Pick<
      WlanApConfigObservation,
      "exists" | "macAddress" | "name" | "group"
    >;
  }): Promise<WlanApRollbackResult> {
    assertWlanApId(input.apId);
    if (input.restore.exists) {
      if (
        input.restore.macAddress === null ||
        input.restore.name === null
      ) {
        throw new AppError(
          "INVALID_ARGUMENT",
          "WLAN AP rollback requires the original MAC and name.",
          { restore: input.restore },
        );
      }
      assertWlanApMac(input.restore.macAddress);
      assertWlanApName(input.restore.name, "apName");
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readWlanApRegistrationInSession(
        session,
        input.apId,
      );
      if (wlanApMatchesExpected(before, input.restore)) {
        return {
          status: "not_needed",
          before,
          after: before,
          output: "",
        };
      }
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            "wlan\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        if (before.exists) {
          outputParts.push(
            await this.#sendCheckedWithConfirmation(
              session,
              `undo ap ap-id ${input.apId}\r`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        if (input.restore.exists) {
          outputParts.push(
            await this.#sendChecked(
              session,
              `ap-id ${input.apId} ap-mac ${input.restore.macAddress}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
          outputParts.push(
            await this.#sendChecked(
              session,
              `ap-name ${input.restore.name}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
          outputParts.push(
            await this.#sendCheckedWithConfirmation(
              session,
              `ap-group ${input.restore.group ?? "default"}\r`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
          outputParts.push(
            await this.#sendChecked(
              session,
              "quit\r\n",
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        outputParts.push(
          await this.#sendChecked(
            session,
            "return\r\n",
            10_000,
            /^<[^>]+>$/,
          ),
        );
        const after = await this.#readWlanApRegistrationInSession(
          session,
          input.apId,
        );
        if (!wlanApMatchesExpected(after, input.restore)) {
          return {
            status: "failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message:
                "WLAN AP registration rollback did not restore the original state.",
              details: {
                expected: input.restore,
                observed: summarizeWlanApConfig(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        await this.#returnToUserViewBestEffort(session);
        const appError = asConsoleAppError(
          error,
          "CHANGE_ROLLBACK_FAILED",
        );
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async persistWlanAp(input: {
    port: number;
    expectedModel: string;
    apId: number;
    expected: Pick<
      WlanApConfigObservation,
      "exists" | "macAddress" | "name" | "group"
    >;
  }): Promise<WlanApPersistenceResult> {
    assertWlanApId(input.apId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedWlanApRegistrationInSession(
        session,
        input.apId,
      );
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedWlanApRegistrationInSession(
          session,
          input.apId,
        );
        if (!wlanApMatchesExpected(after, input.expected)) {
          return {
            status: "verification_failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message:
                "Saved WLAN AP registration did not match the expected state.",
              details: {
                expected: input.expected,
                observed: summarizeWlanApConfig(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(
          error,
          "CONFIGURATION_SAVE_FAILED",
        );
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readVlan(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
  }): Promise<VlanObservation> {
    assertVlanId(input.vlanId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readVlanInSession(session, input.vlanId);
    });
  }

  async readSavedVlan(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
  }): Promise<VlanObservation> {
    assertVlanId(input.vlanId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedVlanInSession(session, input.vlanId);
    });
  }

  async applyVlan(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    description: string;
  }): Promise<VlanApplyResult> {
    assertVlanId(input.vlanId);
    assertVlanDescription(input.description);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readVlanInSession(session, input.vlanId);
      if (before.exists) {
        return {
          status: "failed" as const,
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: `VLAN ${input.vlanId} already exists.`,
            details: { before },
          },
        };
      }

      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        mutationAttempted = true;
        outputParts.push(
          await this.#sendChecked(
            session,
            `vlan ${input.vlanId}\r\n`,
            10_000,
            new RegExp(`^\\[[^\\]]+-vlan${input.vlanId}\\]$`, "i"),
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `description ${input.description}\r\n`,
            10_000,
            new RegExp(`^\\[[^\\]]+-vlan${input.vlanId}\\]$`, "i"),
          ),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readVlanInSession(session, input.vlanId);
        if (!after.exists || after.description !== input.description) {
          return {
            status: "verification_failed" as const,
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_PRECONDITION_FAILED",
              message: "VLAN readback did not match the requested change.",
              details: {
                expectedExistence: true,
                expectedDescription: input.description,
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_PRECONDITION_FAILED");
        return {
          status: "failed" as const,
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async rollbackVlan(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
  }): Promise<VlanRollbackResult> {
    assertVlanId(input.vlanId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readVlanInSession(session, input.vlanId);
      if (!before.exists) {
        return {
          status: "not_needed" as const,
          before,
          after: before,
          output: "",
        };
      }

      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        outputParts.push(
          await this.#sendChecked(session, `undo vlan ${input.vlanId}\r\n`, 10_000, /^\[[^\]]+\]$/),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readVlanInSession(session, input.vlanId);
        if (after.exists) {
          return {
            status: "failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: `VLAN ${input.vlanId} still exists after rollback.`,
              details: { observed: after },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readRunningConfiguration(input: {
    port: number;
    expectedModel: string;
  }): Promise<RunningConfigurationSnapshot> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const command = "display current-configuration";
      const result = await session.exchange(`${command}\r\n`, 30_000);
      return {
        command,
        prompt: result.prompt,
        output: cleanCommandOutput(result.text, command),
      };
    });
  }

  async readSaveStatus(input: {
    port: number;
    expectedModel: string;
  }): Promise<SaveStatusObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSaveStatusInSession(session);
    });
  }

  async saveConfiguration(input: {
    port: number;
    expectedModel: string;
  }): Promise<SaveConfigurationResult> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSaveStatusInSession(session);
      if (before.inSync) {
        return {
          status: "verified" as const,
          before,
          after: before,
          attempts: 0,
          saved: true,
          inSync: true,
          output: "The running and saved configurations were already in sync.",
        };
      }
      try {
        const save = await this.#saveInSessionDetailed(session);
        const after = await this.#readSaveStatusInSession(session);
        const saved = after.savedFileExists;
        const inSync = after.inSync;
        if (!saved || !inSync) {
          return {
            status: "verification_failed" as const,
            before,
            after,
            attempts: save.attempts,
            saved,
            inSync,
            output: save.output,
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message:
                "The saved configuration did not match the running configuration after save.",
              details: {
                expected: { saved: true, inSync: true },
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          attempts: save.attempts,
          saved,
          inSync,
          output: save.output,
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        const attempts =
          typeof appError.details.attempts === "number"
            ? appError.details.attempts
            : 0;
        return {
          status: "failed" as const,
          before,
          after: null,
          attempts,
          saved: false,
          inSync: false,
          output: "",
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readIdentity(input: {
    port: number;
    expectedModel: string;
  }): Promise<DeviceIdentityObservation> {
    return this.#withSession(
      input.port,
      null,
      async (session, versionText) => {
        return this.#readIdentityInSession(session, versionText);
      },
    );
  }

  async observePortIdentity(input: {
    port: number;
  }): Promise<ConsolePortIdentityObservation> {
    return this.#withSession(
      input.port,
      null,
      async (session, versionText) => {
        const identity = await this.#readIdentityInSession(session);
        return {
          ...identity,
          port: input.port,
          model: parseDeviceModel(versionText),
          versionText,
        };
      },
    );
  }

  async persistVlan(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    expectedExists: boolean;
    expectedDescription: string | null;
  }): Promise<VlanPersistenceResult> {
    assertVlanId(input.vlanId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedVlanInSession(session, input.vlanId);
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));

        const after = await this.#readSavedVlanInSession(session, input.vlanId);
        const matches =
          after.exists === input.expectedExists &&
          (!input.expectedExists || after.description === input.expectedDescription);
        if (!matches) {
          return {
            status: "verification_failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved configuration did not match the requested VLAN state.",
              details: {
                expected: {
                  exists: input.expectedExists,
                  description: input.expectedDescription,
                },
                observed: after,
              },
            },
          };
        }

        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readAccessVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<AccessVlanObservation> {
    assertInterfaceName(input.interfaceName);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readAccessInSession(session, input.interfaceName);
    });
  }

  async applyAccessVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    vlanId: number;
  }): Promise<AccessVlanApplyResult> {
    assertInterfaceName(input.interfaceName);
    assertVlanId(input.vlanId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readAccessInSession(session, input.interfaceName);
      if (before.linkType !== "access") {
        return {
          status: "failed" as const,
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CONFIGURATION_NOT_SAFE",
            message:
              "The fixed access-VLAN adapter only changes interfaces already using access mode.",
            details: { observed: before },
          },
        };
      }
      if (before.accessVlan === input.vlanId) {
        return {
          status: "failed" as const,
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: `Interface ${input.interfaceName} already uses access VLAN ${input.vlanId}.`,
            details: { observed: before },
          },
        };
      }

      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        mutationAttempted = true;
        outputParts.push(
          await this.#sendChecked(
            session,
            `interface ${input.interfaceName}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            "port link-type access\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `port default vlan ${input.vlanId}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readAccessInSession(session, input.interfaceName);
        if (after.linkType !== "access" || after.accessVlan !== input.vlanId) {
          return {
            status: "verification_failed" as const,
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Access VLAN readback did not match the requested state.",
              details: {
                expected: { linkType: "access", accessVlan: input.vlanId },
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_PRECONDITION_FAILED");
        return {
          status: "failed" as const,
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async rollbackAccessVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    restore: Pick<
      AccessVlanObservation,
      "linkType" | "accessVlan" | "explicitDefaultVlan"
    >;
  }): Promise<AccessVlanRollbackResult> {
    assertInterfaceName(input.interfaceName);
    if (input.restore.linkType !== "access" || input.restore.accessVlan === null) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        "The access-VLAN rollback state is incomplete.",
        { restore: input.restore },
      );
    }
    assertPortVlanId(input.restore.accessVlan);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readAccessInSession(session, input.interfaceName);
      if (
        before.linkType === "access" &&
        before.accessVlan === input.restore.accessVlan
      ) {
        return {
          status: "not_needed" as const,
          before,
          after: before,
          output: "",
        };
      }

      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `interface ${input.interfaceName}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            "port link-type access\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        const restoreCommand =
          input.restore.accessVlan === 1 && !input.restore.explicitDefaultVlan
            ? "undo port default vlan"
            : `port default vlan ${input.restore.accessVlan}`;
        outputParts.push(
          await this.#sendChecked(
            session,
            `${restoreCommand}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readAccessInSession(session, input.interfaceName);
        if (
          after.linkType !== input.restore.linkType ||
          after.accessVlan !== input.restore.accessVlan
        ) {
          return {
            status: "failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: "Access VLAN rollback did not verify.",
              details: {
                expected: input.restore,
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async persistAccessVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    expectedVlan: number;
  }): Promise<AccessVlanPersistenceResult> {
    assertInterfaceName(input.interfaceName);
    assertPortVlanId(input.expectedVlan);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedAccessInSession(
        session,
        input.interfaceName,
      );
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedAccessInSession(
          session,
          input.interfaceName,
        );
        if (after.linkType !== "access" || after.accessVlan !== input.expectedVlan) {
          return {
            status: "verification_failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved interface configuration did not match the access VLAN.",
              details: {
                expected: {
                  linkType: "access",
                  accessVlan: input.expectedVlan,
                },
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readTrunkVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<TrunkVlanObservation> {
    assertInterfaceName(input.interfaceName);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readTrunkInSession(session, input.interfaceName);
    });
  }

  async applyTrunkVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    operation: "add" | "remove";
    vlanIds: number[];
  }): Promise<TrunkVlanApplyResult> {
    assertInterfaceName(input.interfaceName);
    const vlanIds = normalizeTargetVlanIds(input.vlanIds);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readTrunkInSession(session, input.interfaceName);
      if (!before.exists || before.linkType !== "trunk" || before.allowsAll) {
        return {
          status: "failed" as const,
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CONFIGURATION_NOT_SAFE",
            message:
              "The fixed trunk-VLAN adapter requires an existing trunk interface with an explicit finite allow list.",
            details: { observed: before },
          },
        };
      }
      const expected = applyTrunkOperation(
        before.allowedVlans,
        input.operation,
        vlanIds,
      );
      if (sameVlanSet(before.allowedVlans, expected)) {
        return {
          status: "failed" as const,
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: `Trunk interface ${input.interfaceName} already matches the requested VLAN set.`,
            details: { observed: before, expectedVlans: expected },
          },
        };
      }

      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        mutationAttempted = true;
        outputParts.push(
          await this.#sendChecked(
            session,
            `interface ${input.interfaceName}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        for (const chunk of commandVlanChunks(vlanIds)) {
          const command =
            input.operation === "add"
              ? `port trunk allow-pass vlan ${chunk.join(" ")}`
              : `undo port trunk allow-pass vlan ${chunk.join(" ")}`;
          outputParts.push(
            await this.#sendChecked(
              session,
              `${command}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readTrunkInSession(session, input.interfaceName);
        if (
          after.linkType !== "trunk" ||
          after.allowsAll ||
          !sameVlanSet(after.allowedVlans, expected)
        ) {
          return {
            status: "verification_failed" as const,
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Trunk allowed VLAN readback did not match the requested state.",
              details: { expectedVlans: expected, observed: after },
            },
          };
        }
        return {
          status: "verified" as const,
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_PRECONDITION_FAILED");
        return {
          status: "failed" as const,
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async rollbackTrunkVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    restore: Pick<
      TrunkVlanObservation,
      "allowedVlans" | "allowsAll" | "explicitAllowedConfig"
    >;
  }): Promise<TrunkVlanRollbackResult> {
    assertInterfaceName(input.interfaceName);
    if (input.restore.allowsAll) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        "An unrestricted trunk allow list cannot be restored by the finite trunk adapter.",
        { restore: input.restore },
      );
    }
    const restoreVlans = normalizeAllowedVlanIds(input.restore.allowedVlans);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readTrunkInSession(session, input.interfaceName);
      if (
        before.linkType === "trunk" &&
        !before.allowsAll &&
        sameVlanSet(before.allowedVlans, restoreVlans)
      ) {
        return {
          status: "not_needed" as const,
          before,
          after: before,
          output: "",
        };
      }
      if (!before.exists || before.linkType !== "trunk" || before.allowsAll) {
        return {
          status: "failed" as const,
          before,
          after: before,
          output: "",
          error: {
            code: "CONFIGURATION_NOT_SAFE",
            message: "The trunk interface changed to an unsupported state before rollback.",
            details: { observed: before },
          },
        };
      }

      const toAdd = restoreVlans.filter(
        (vlanId) => vlanId > 1 && !before.allowedVlans.includes(vlanId),
      );
      const toRemove = before.allowedVlans.filter(
        (vlanId) => vlanId > 1 && !restoreVlans.includes(vlanId),
      );
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `interface ${input.interfaceName}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        for (const chunk of commandVlanChunks(toAdd)) {
          outputParts.push(
            await this.#sendChecked(
              session,
              `port trunk allow-pass vlan ${chunk.join(" ")}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        for (const chunk of commandVlanChunks(toRemove)) {
          outputParts.push(
            await this.#sendChecked(
              session,
              `undo port trunk allow-pass vlan ${chunk.join(" ")}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readTrunkInSession(session, input.interfaceName);
        if (
          after.linkType !== "trunk" ||
          after.allowsAll ||
          !sameVlanSet(after.allowedVlans, restoreVlans)
        ) {
          return {
            status: "failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: "Trunk allowed VLAN rollback did not verify.",
              details: { expectedVlans: restoreVlans, observed: after },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async persistTrunkVlan(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    expectedVlanIds: number[];
    expectedAllowsAll: boolean;
  }): Promise<TrunkVlanPersistenceResult> {
    assertInterfaceName(input.interfaceName);
    const expectedVlans = input.expectedAllowsAll
      ? []
      : normalizeAllowedVlanIds(input.expectedVlanIds);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedTrunkInSession(
        session,
        input.interfaceName,
      );
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedTrunkInSession(
          session,
          input.interfaceName,
        );
        const matches = input.expectedAllowsAll
          ? after.exists && after.linkType === "trunk" && after.allowsAll
          : after.exists &&
            after.linkType === "trunk" &&
            !after.allowsAll &&
            sameVlanSet(after.allowedVlans, expectedVlans);
        if (!matches) {
          return {
            status: "verification_failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved trunk allowed VLAN configuration did not verify.",
              details: {
                expectedVlans: expectedVlans,
                expectedAllowsAll: input.expectedAllowsAll,
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readPortIsolation(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<PortIsolationObservation> {
    assertInterfaceName(input.interfaceName);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readPortIsolationInSession(session, input.interfaceName);
    });
  }

  async readSavedPortIsolation(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<PortIsolationObservation> {
    assertInterfaceName(input.interfaceName);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedPortIsolationInSession(
        session,
        input.interfaceName,
      );
    });
  }

  async applyPortIsolation(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    groupId: number;
  }): Promise<PortIsolationApplyResult> {
    assertInterfaceName(input.interfaceName);
    assertPortIsolationGroupId(input.groupId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readPortIsolationInSession(
        session,
        input.interfaceName,
      );
      if (!before.exists) {
        return {
          status: "failed" as const,
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CONFIGURATION_NOT_SAFE",
            message: "The target physical interface does not exist.",
            details: { observed: before },
          },
        };
      }
      if (before.enabled) {
        return {
          status: "failed" as const,
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: `Interface ${input.interfaceName} already has port isolation enabled.`,
            details: { observed: before },
          },
        };
      }

      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        mutationAttempted = true;
        outputParts.push(
          await this.#sendChecked(
            session,
            `interface ${input.interfaceName}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `port-isolate enable group ${input.groupId}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readPortIsolationInSession(
          session,
          input.interfaceName,
        );
        if (!after.exists || !after.enabled || after.groupId !== input.groupId) {
          return {
            status: "verification_failed" as const,
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Port isolation readback did not match the requested state.",
              details: {
                expected: { enabled: true, groupId: input.groupId },
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_PRECONDITION_FAILED");
        return {
          status: "failed" as const,
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async rollbackPortIsolation(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    restore: Pick<PortIsolationObservation, "enabled" | "groupId">;
  }): Promise<PortIsolationRollbackResult> {
    assertInterfaceName(input.interfaceName);
    if (
      input.restore.enabled &&
      (input.restore.groupId === null ||
        !Number.isInteger(input.restore.groupId) ||
        input.restore.groupId < 1 ||
        input.restore.groupId > 64)
    ) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        "The port-isolation rollback state is incomplete.",
        { restore: input.restore },
      );
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readPortIsolationInSession(
        session,
        input.interfaceName,
      );
      if (
        before.enabled === input.restore.enabled &&
        before.groupId === input.restore.groupId
      ) {
        return {
          status: "not_needed" as const,
          before,
          after: before,
          output: "",
        };
      }

      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `interface ${input.interfaceName}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        if (
          before.enabled &&
          (!input.restore.enabled ||
            before.groupId !== input.restore.groupId)
        ) {
          outputParts.push(
            await this.#sendChecked(
              session,
              `undo port-isolate enable group ${before.groupId ?? input.restore.groupId}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        if (
          input.restore.enabled &&
          input.restore.groupId !== null &&
          (before.groupId !== input.restore.groupId || !before.enabled)
        ) {
          outputParts.push(
            await this.#sendChecked(
              session,
              `port-isolate enable group ${input.restore.groupId}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readPortIsolationInSession(
          session,
          input.interfaceName,
        );
        if (
          after.enabled !== input.restore.enabled ||
          after.groupId !== input.restore.groupId
        ) {
          return {
            status: "failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: "Port-isolation rollback did not verify.",
              details: {
                expected: input.restore,
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async persistPortIsolation(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    expectedEnabled: boolean;
    expectedGroupId: number | null;
  }): Promise<PortIsolationPersistenceResult> {
    assertInterfaceName(input.interfaceName);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedPortIsolationInSession(
        session,
        input.interfaceName,
      );
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedPortIsolationInSession(
          session,
          input.interfaceName,
        );
        if (
          after.enabled !== input.expectedEnabled ||
          after.groupId !== input.expectedGroupId
        ) {
          return {
            status: "verification_failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved port-isolation configuration did not verify.",
              details: {
                expected: {
                  enabled: input.expectedEnabled,
                  groupId: input.expectedGroupId,
                },
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readVlanifIp(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
  }): Promise<VlanifIpObservation> {
    assertVlanId(input.vlanId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readVlanifInSession(session, input.vlanId);
    });
  }

  async readSavedVlanifIp(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
  }): Promise<VlanifIpObservation> {
    assertVlanId(input.vlanId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedVlanifInSession(session, input.vlanId);
    });
  }

  async readInterfaceIp(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<VlanifIpObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readInterfaceIpInSession(session, input.interfaceName);
    });
  }

  async readSavedInterfaceIp(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<VlanifIpObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedInterfaceIpInSession(session, input.interfaceName);
    });
  }

  async readIpInterfaces(input: {
    port: number;
    expectedModel: string;
  }): Promise<IpInterfaceAddressObservation[]> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const command = "display ip interface brief";
      const result = await session.exchange(`${command}\r\n`, 20_000);
      return parseIpInterfaceAddresses(
        cleanCommandOutput(result.text, command),
        result.prompt,
      );
    });
  }

  async applyVlanifIp(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    ipAddress: string;
    prefixLength: number;
    subnetMask: string;
  }): Promise<VlanifIpApplyResult> {
    assertVlanId(input.vlanId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readVlanifInSession(session, input.vlanId);
      if (before.ipAddress !== null) {
        return {
          status: "failed" as const,
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CONFIGURATION_NOT_SAFE",
            message:
              "The fixed Vlanif IPv4 adapter never overwrites an existing IPv4 address.",
            details: { observed: before },
          },
        };
      }

      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        mutationAttempted = true;
        outputParts.push(
          await this.#sendChecked(
            session,
            `interface Vlanif${input.vlanId}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `ip address ${input.ipAddress} ${input.subnetMask}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readVlanifInSession(session, input.vlanId);
        if (
          !after.exists ||
          after.ipAddress !== input.ipAddress ||
          after.prefixLength !== input.prefixLength
        ) {
          return {
            status: "verification_failed" as const,
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Vlanif IPv4 readback did not match the requested address.",
              details: {
                expected: {
                  ipAddress: input.ipAddress,
                  prefixLength: input.prefixLength,
                },
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_PRECONDITION_FAILED");
        return {
          status: "failed" as const,
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async rollbackVlanifIp(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    restore: Pick<VlanifIpObservation, "exists">;
  }): Promise<VlanifIpRollbackResult> {
    assertVlanId(input.vlanId);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readVlanifInSession(session, input.vlanId);
      if (vlanifMatchesRestore(before, input.restore.exists)) {
        return {
          status: "not_needed" as const,
          before,
          after: before,
          output: "",
        };
      }

      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        if (!input.restore.exists) {
          outputParts.push(
            await this.#sendChecked(
              session,
              `undo interface Vlanif${input.vlanId}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        } else {
          outputParts.push(
            await this.#sendChecked(
              session,
              `interface Vlanif${input.vlanId}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
          outputParts.push(
            await this.#sendChecked(
              session,
              "undo ip address\r\n",
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readVlanifInSession(session, input.vlanId);
        if (!vlanifMatchesRestore(after, input.restore.exists)) {
          return {
            status: "failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: "Vlanif IPv4 rollback did not restore the original state.",
              details: {
                expectedExists: input.restore.exists,
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async persistVlanifIp(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    expectedExists: boolean;
    expectedIpAddress: string | null;
    expectedPrefixLength: number | null;
  }): Promise<VlanifIpPersistenceResult> {
    assertVlanId(input.vlanId);
    if (
      (input.expectedIpAddress === null) !==
      (input.expectedPrefixLength === null)
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "Expected Vlanif IP address and prefix length must either both be set or both be null.",
        {
          expectedIpAddress: input.expectedIpAddress,
          expectedPrefixLength: input.expectedPrefixLength,
        },
      );
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedVlanifInSession(session, input.vlanId);
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedVlanifInSession(session, input.vlanId);
        const matches =
          input.expectedIpAddress === null
            ? vlanifMatchesRestore(after, input.expectedExists)
            : after.exists &&
              after.ipAddress === input.expectedIpAddress &&
              after.prefixLength === input.expectedPrefixLength;
        if (!matches) {
          return {
            status: "verification_failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved Vlanif IPv4 configuration did not verify.",
              details: {
                expectedExists: input.expectedExists,
                expectedIpAddress: input.expectedIpAddress,
                expectedPrefixLength: input.expectedPrefixLength,
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async applyInterfaceIp(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    ipAddress: string;
    prefixLength: number;
    subnetMask: string;
  }): Promise<VlanifIpApplyResult> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readInterfaceIpInSession(
        session,
        input.interfaceName,
      );
      if (!before.exists) {
        return {
          status: "failed" as const,
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: `Interface ${input.interfaceName} does not exist.`,
            details: { interfaceName: input.interfaceName },
          },
        };
      }
      if (before.ipAddress !== null) {
        if (
          before.ipAddress === input.ipAddress &&
          before.prefixLength === input.prefixLength
        ) {
          return {
            status: "verified" as const,
            mutationAttempted: false,
            before,
            after: before,
            output: "",
          };
        }
        return {
          status: "failed" as const,
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CONFIGURATION_NOT_SAFE",
            message:
              "The fixed physical-interface IPv4 adapter never overwrites an existing address.",
            details: { observed: before },
          },
        };
      }

      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        mutationAttempted = true;
        outputParts.push(
          await this.#sendChecked(
            session,
            `interface ${input.interfaceName}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `ip address ${input.ipAddress} ${input.subnetMask}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readInterfaceIpInSession(
          session,
          input.interfaceName,
        );
        if (
          !after.exists ||
          after.ipAddress !== input.ipAddress ||
          after.prefixLength !== input.prefixLength
        ) {
          return {
            status: "verification_failed" as const,
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message:
                "Physical-interface IPv4 readback did not match the requested address.",
              details: {
                expected: {
                  interfaceName: input.interfaceName,
                  ipAddress: input.ipAddress,
                  prefixLength: input.prefixLength,
                },
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_PRECONDITION_FAILED");
        return {
          status: "failed" as const,
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async rollbackInterfaceIp(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    restore: Pick<
      VlanifIpObservation,
      "exists" | "ipAddress" | "prefixLength" | "subnetMask"
    >;
  }): Promise<VlanifIpRollbackResult> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readInterfaceIpInSession(
        session,
        input.interfaceName,
      );
      if (
        before.exists === input.restore.exists &&
        before.ipAddress === input.restore.ipAddress &&
        before.prefixLength === input.restore.prefixLength
      ) {
        return {
          status: "not_needed" as const,
          before,
          after: before,
          output: "",
        };
      }
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `interface ${input.interfaceName}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        if (input.restore.ipAddress === null) {
          outputParts.push(
            await this.#sendChecked(
              session,
              "undo ip address\r\n",
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        } else {
          outputParts.push(
            await this.#sendChecked(
              session,
              `ip address ${input.restore.ipAddress} ${input.restore.subnetMask}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readInterfaceIpInSession(
          session,
          input.interfaceName,
        );
        if (
          after.exists !== input.restore.exists ||
          after.ipAddress !== input.restore.ipAddress ||
          after.prefixLength !== input.restore.prefixLength
        ) {
          return {
            status: "failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message:
                "Physical-interface IPv4 rollback did not restore the original state.",
              details: {
                expectedExists: input.restore.exists,
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async persistInterfaceIp(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    expectedExists: boolean;
    expectedIpAddress: string | null;
    expectedPrefixLength: number | null;
  }): Promise<VlanifIpPersistenceResult> {
    if (
      (input.expectedIpAddress === null) !==
      (input.expectedPrefixLength === null)
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "Expected interface IP address and prefix length must either both be set or both be null.",
        {
          expectedIpAddress: input.expectedIpAddress,
          expectedPrefixLength: input.expectedPrefixLength,
        },
      );
    }
    if (input.expectedIpAddress !== null && !input.expectedExists) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "A saved interface IPv4 address requires expectedExists=true.",
        {
          expectedExists: input.expectedExists,
          expectedIpAddress: input.expectedIpAddress,
        },
      );
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedInterfaceIpInSession(
        session,
        input.interfaceName,
      );
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedInterfaceIpInSession(
          session,
          input.interfaceName,
        );
        const matches =
          input.expectedIpAddress === null
            ? after.ipAddress === null && after.exists === input.expectedExists
            : after.exists &&
              after.ipAddress === input.expectedIpAddress &&
              after.prefixLength === input.expectedPrefixLength;
        if (!matches) {
          return {
            status: "verification_failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message:
                "Saved physical-interface IPv4 configuration did not verify.",
              details: {
                expectedExists: input.expectedExists,
                expectedIpAddress: input.expectedIpAddress,
                expectedPrefixLength: input.expectedPrefixLength,
                observed: after,
              },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readStaticRoutes(input: {
    port: number;
    expectedModel: string;
  }): Promise<StaticRouteTableObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readStaticRoutesInSession(session);
    });
  }

  async readSavedStaticRoutes(input: {
    port: number;
    expectedModel: string;
  }): Promise<StaticRouteTableObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedStaticRoutesInSession(session);
    });
  }

  async readNatOutbound(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<NatOutboundObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readNatOutboundInSession(session, input.interfaceName);
    });
  }

  async readSavedNatOutbound(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<NatOutboundObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedNatOutboundInSession(session, input.interfaceName);
    });
  }

  async applyNatOutbound(input: {
    port: number;
    expectedModel: string;
    operation: "set" | "remove";
    interfaceName: string;
    aclNumber: number;
    mode: "easy_ip" | "address_group";
    addressGroupId: number | null;
    startIp: string | null;
    endIp: string | null;
    noPat: boolean;
    sourceNetworks: { network: string; prefixLength: number }[];
  }): Promise<NatOutboundApplyResult> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#applyNatOutboundInSession(session, input);
    });
  }

  async rollbackNatOutbound(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    aclNumber: number;
    mode: "easy_ip" | "address_group";
    addressGroupId: number | null;
    startIp: string | null;
    endIp: string | null;
    noPat: boolean;
    sourceNetworks: { network: string; prefixLength: number }[];
    restoreExists: boolean;
    beforeSourceNetworks: { network: string; prefixLength: number }[];
    beforeAclExists: boolean;
    beforeAddressGroupExists: boolean;
  }): Promise<NatOutboundRollbackResult> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#rollbackNatOutboundInSession(session, input);
    });
  }

  async persistNatOutbound(input: {
    port: number;
    expectedModel: string;
    expectedExists: boolean;
    interfaceName: string;
    aclNumber: number;
    mode: "easy_ip" | "address_group";
    addressGroupId: number | null;
    startIp: string | null;
    endIp: string | null;
    noPat: boolean;
    sourceNetworks: { network: string; prefixLength: number }[];
  }): Promise<NatOutboundPersistenceResult> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#persistNatOutboundInSession(session, input);
    });
  }

  async readNatServer(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    protocol: "tcp" | "udp";
    globalAddress: string;
    globalPort: number;
    insideIp: string;
    insidePort: number;
  }): Promise<NatServerObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readNatServerInSession(session, input);
    });
  }

  async readSavedNatServer(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    protocol: "tcp" | "udp";
    globalAddress: string;
    globalPort: number;
    insideIp: string;
    insidePort: number;
  }): Promise<NatServerObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedNatServerInSession(session, input);
    });
  }

  async applyNatServer(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "add";
          interfaceName: string;
          protocol: "tcp" | "udp";
          globalAddress: string;
          globalPort: number;
          insideIp: string;
          insidePort: number;
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
          interfaceName: string;
          protocol: "tcp" | "udp";
          globalAddress: string;
          globalPort: number;
          insideIp: string;
          insidePort: number;
        },
  ): Promise<NatServerApplyResult> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#applyNatServerInSession(session, input);
    });
  }

  async rollbackNatServer(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    protocol: "tcp" | "udp";
    globalAddress: string;
    globalPort: number;
    insideIp: string;
    insidePort: number;
    restoreExists: boolean;
  }): Promise<NatServerRollbackResult> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#rollbackNatServerInSession(session, input);
    });
  }

  async persistNatServer(input: {
    port: number;
    expectedModel: string;
    expectedExists: boolean;
    interfaceName: string;
    protocol: "tcp" | "udp";
    globalAddress: string;
    globalPort: number;
    insideIp: string;
    insidePort: number;
  }): Promise<NatServerPersistenceResult> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#persistNatServerInSession(session, input);
    });
  }

  async readNatStatic(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    globalIp: string;
    insideIp: string;
    netmask: string;
  }): Promise<NatStaticObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readNatStaticInSession(session, input);
    });
  }

  async readSavedNatStatic(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    globalIp: string;
    insideIp: string;
    netmask: string;
  }): Promise<NatStaticObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedNatStaticInSession(session, input);
    });
  }

  async applyNatStatic(input: {
    port: number;
    expectedModel: string;
    operation: "add" | "remove";
    interfaceName: string;
    globalIp: string;
    insideIp: string;
    netmask: string;
  }): Promise<NatStaticApplyResult> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#applyNatStaticInSession(session, input);
    });
  }

  async rollbackNatStatic(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    globalIp: string;
    insideIp: string;
    netmask: string;
    restoreExists: boolean;
  }): Promise<NatStaticRollbackResult> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#rollbackNatStaticInSession(session, input);
    });
  }

  async persistNatStatic(input: {
    port: number;
    expectedModel: string;
    expectedExists: boolean;
    interfaceName: string;
    globalIp: string;
    insideIp: string;
    netmask: string;
  }): Promise<NatStaticPersistenceResult> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#persistNatStaticInSession(session, input);
    });
  }

  async readAclRule(input: {
    port: number;
    expectedModel: string;
    target: AclRuleTarget;
  }): Promise<AclRuleObservation> {
    assertAclConfigurationModel(input.expectedModel);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readAclRuleInSession(session, input.target);
    });
  }

  async readSavedAclRule(input: {
    port: number;
    expectedModel: string;
    target: AclRuleTarget;
  }): Promise<AclRuleObservation> {
    assertAclConfigurationModel(input.expectedModel);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedAclRuleInSession(session, input.target);
    });
  }

  async applyAclRule(input: {
    port: number;
    expectedModel: string;
    operation: "add" | "remove";
    target: AclRuleTarget;
    beforeAclExists: boolean;
  }): Promise<AclRuleApplyResult> {
    assertAclConfigurationModel(input.expectedModel);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#applyAclRuleInSession(session, input);
    });
  }

  async rollbackAclRule(input: {
    port: number;
    expectedModel: string;
    target: AclRuleTarget;
    restoreRule: AclRuleDefinition | null;
    restoreAclExists: boolean;
  }): Promise<AclRuleRollbackResult> {
    assertAclConfigurationModel(input.expectedModel);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#rollbackAclRuleInSession(session, input);
    });
  }

  async persistAclRule(input: {
    port: number;
    expectedModel: string;
    target: AclRuleTarget;
    expectedExists: boolean;
  }): Promise<AclRulePersistenceResult> {
    assertAclConfigurationModel(input.expectedModel);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#persistAclRuleInSession(session, input);
    });
  }

  async readTrafficFilter(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    direction: TrafficFilterDirection;
  }): Promise<InterfaceTrafficFilterObservation> {
    assertTrafficFilterModel(input.expectedModel);
    return this.#withSession(
      input.port,
      input.expectedModel,
      async (session, versionText) => {
        assertTrafficFilterVersion(versionText, input.expectedModel);
        return this.#readTrafficFilterInSession(session, input);
      },
    );
  }

  async readSavedTrafficFilter(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    direction: TrafficFilterDirection;
  }): Promise<InterfaceTrafficFilterObservation> {
    assertTrafficFilterModel(input.expectedModel);
    return this.#withSession(
      input.port,
      input.expectedModel,
      async (session, versionText) => {
        assertTrafficFilterVersion(versionText, input.expectedModel);
        return this.#readSavedTrafficFilterInSession(session, input);
      },
    );
  }

  async applyTrafficFilter(input: {
    port: number;
    expectedModel: string;
    operation: "set" | "remove";
    interfaceName: string;
    direction: TrafficFilterDirection;
    aclNumber: number;
  }): Promise<InterfaceTrafficFilterApplyResult> {
    assertTrafficFilterModel(input.expectedModel);
    return this.#withSession(
      input.port,
      input.expectedModel,
      async (session, versionText) => {
        assertTrafficFilterVersion(versionText, input.expectedModel);
        return this.#applyTrafficFilterInSession(session, input);
      },
    );
  }

  async rollbackTrafficFilter(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    direction: TrafficFilterDirection;
    aclNumber: number;
    restoreExists: boolean;
  }): Promise<InterfaceTrafficFilterRollbackResult> {
    assertTrafficFilterModel(input.expectedModel);
    return this.#withSession(
      input.port,
      input.expectedModel,
      async (session, versionText) => {
        assertTrafficFilterVersion(versionText, input.expectedModel);
        return this.#rollbackTrafficFilterInSession(session, input);
      },
    );
  }

  async persistTrafficFilter(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
    direction: TrafficFilterDirection;
    aclNumber: number;
    expectedExists: boolean;
  }): Promise<InterfaceTrafficFilterPersistenceResult> {
    assertTrafficFilterModel(input.expectedModel);
    return this.#withSession(
      input.port,
      input.expectedModel,
      async (session, versionText) => {
        assertTrafficFilterVersion(versionText, input.expectedModel);
        return this.#persistTrafficFilterInSession(session, input);
      },
    );
  }

  async applyStaticRoute(input: {
    port: number;
    expectedModel: string;
    operation: "add" | "remove";
    destination: string;
    prefixLength: number;
    nextHop: string;
    preference: number | null;
  }): Promise<StaticRouteApplyResult> {
    const target = staticRouteTarget(input);
    assertStaticRouteTarget(target);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readStaticRouteInSession(session, target);
      if (input.operation === "add" && before.exists) {
        return {
          status: "failed" as const,
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: "The static route already exists.",
            details: { observed: normalizeStaticRouteObservation(before) },
          },
        };
      }
      if (input.operation === "remove" && !before.exists) {
        return {
          status: "failed" as const,
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: "The exact static route does not exist.",
            details: { expected: projectStaticRouteTarget(target) },
          },
        };
      }

      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        mutationAttempted = true;
        const command = staticRouteCommand(input.operation, target);
        outputParts.push(
          await this.#sendChecked(session, `${command}\r\n`, 10_000, /^\[[^\]]+\]$/),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readStaticRouteInSession(session, target);
        const verified =
          input.operation === "add" ? after.exists : !after.exists;
        if (!verified) {
          return {
            status: "verification_failed" as const,
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Static-route readback did not match the requested state.",
              details: {
                operation: input.operation,
                expected: projectStaticRouteTarget(target),
                observed: normalizeStaticRouteObservation(after),
              },
            },
          };
        }
        return {
          status: "verified" as const,
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_PRECONDITION_FAILED");
        return {
          status: "failed" as const,
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async rollbackStaticRoute(input: {
    port: number;
    expectedModel: string;
    route: StaticRouteTarget;
    restoreExists: boolean;
  }): Promise<StaticRouteRollbackResult> {
    assertStaticRouteTarget(input.route);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readStaticRouteInSession(session, input.route);
      if (
        input.restoreExists ? before.exists : !before.exists
      ) {
        return {
          status: "not_needed" as const,
          before,
          after: before,
          output: "",
        };
      }

      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        const command = staticRouteCommand(
          input.restoreExists ? "add" : "remove",
          input.route,
        );
        outputParts.push(
          await this.#sendChecked(session, `${command}\r\n`, 10_000, /^\[[^\]]+\]$/),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readStaticRouteInSession(session, input.route);
        if (
          (input.restoreExists ? after.exists : !after.exists) === false
        ) {
          return {
            status: "failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: "Static-route rollback did not restore the original state.",
              details: {
                restoreExists: input.restoreExists,
                expected: projectStaticRouteTarget(input.route),
                observed: normalizeStaticRouteObservation(after),
              },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async persistStaticRoute(input: {
    port: number;
    expectedModel: string;
    expectedExists: boolean;
    route: StaticRouteTarget;
  }): Promise<StaticRoutePersistenceResult> {
    assertStaticRouteTarget(input.route);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedStaticRouteInSession(
        session,
        input.route,
      );
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedStaticRouteInSession(
          session,
          input.route,
        );
        const matches =
          input.expectedExists ? after.exists : !after.exists;
        if (!matches) {
          return {
            status: "verification_failed" as const,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved static-route configuration did not verify.",
              details: {
                expectedExists: input.expectedExists,
                expected: projectStaticRouteTarget(input.route),
                observed: normalizeStaticRouteObservation(after),
              },
            },
          };
        }
        return {
          status: "verified" as const,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        return {
          status: "failed" as const,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async readVrrpGroup(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    vrid: number;
  }): Promise<VrrpGroupObservation> {
    assertVlanId(input.vlanId);
    assertVrid(input.vrid);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readVrrpGroupInSession(session, input.vlanId, input.vrid);
    });
  }

  async readSavedVrrpGroup(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    vrid: number;
  }): Promise<VrrpGroupObservation> {
    assertVlanId(input.vlanId);
    assertVrid(input.vrid);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedVrrpGroupInSession(
        session,
        input.vlanId,
        input.vrid,
      );
    });
  }

  async applyVrrpGroup(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "create";
          vlanId: number;
          vrid: number;
          virtualIp: string;
          priority: number | null;
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
          vlanId: number;
          vrid: number;
        },
  ): Promise<VrrpGroupApplyResult> {
    assertVrrpRequest(input);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readVrrpGroupInSession(
        session,
        input.vlanId,
        input.vrid,
      );
      if (input.operation === "create" && before.exists) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: `VRRP group ${input.vrid} already exists on Vlanif${input.vlanId}.`,
            details: { observed: projectVrrpGroup(before) },
          },
        };
      }
      if (input.operation === "remove" && !before.exists) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: `VRRP group ${input.vrid} does not exist on Vlanif${input.vlanId}.`,
            details: { observed: projectVrrpGroup(before) },
          },
        };
      }

      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        mutationAttempted = true;
        outputParts.push(
          await this.#sendChecked(
            session,
            `interface Vlanif${input.vlanId}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        if (input.operation === "create") {
          outputParts.push(
            await this.#sendChecked(
              session,
              `vrrp vrid ${input.vrid} virtual-ip ${input.virtualIp}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
          if (input.priority !== null) {
            outputParts.push(
              await this.#sendChecked(
                session,
                `vrrp vrid ${input.vrid} priority ${input.priority}\r\n`,
                10_000,
                /^\[[^\]]+\]$/,
              ),
            );
          }
        } else {
          outputParts.push(
            await this.#sendChecked(
              session,
              `undo vrrp vrid ${input.vrid}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readVrrpGroupInSession(
          session,
          input.vlanId,
          input.vrid,
        );
        const verified =
          input.operation === "remove"
            ? !after.exists
            : vrrpGroupMatchesRequest(
                after,
                input.virtualIp,
                input.priority ?? 100,
                input.priority !== null,
              );
        if (!verified) {
          return {
            status: "verification_failed",
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "VRRP group readback did not match the requested state.",
              details: {
                operation: input.operation,
                expected:
                  input.operation === "remove"
                    ? null
                    : {
                        vlanId: input.vlanId,
                        vrid: input.vrid,
                        virtualIp: input.virtualIp,
                        priority: input.priority ?? 100,
                        explicitPriority: input.priority !== null,
                      },
                observed: projectVrrpGroup(after),
                brief: after.brief,
              },
            },
          };
        }
        return {
          status: "verified",
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        return {
          status: "failed",
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: sanitizedConsoleError(
            error,
            "CHANGE_PRECONDITION_FAILED",
            null,
          ),
        };
      }
    });
  }

  async rollbackVrrpGroup(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    vrid: number;
    restore: Pick<
      VrrpGroupObservation,
      "exists" | "virtualIp" | "priority" | "explicitPriority"
    >;
  }): Promise<VrrpGroupRollbackResult> {
    assertVlanId(input.vlanId);
    assertVrid(input.vrid);
    assertVrrpRestore(input.restore);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readVrrpGroupInSession(
        session,
        input.vlanId,
        input.vrid,
      );
      if (vrrpGroupMatchesRestore(before, input.restore)) {
        return {
          status: "not_needed",
          before,
          after: before,
          output: "",
        };
      }

      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `interface Vlanif${input.vlanId}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        if (before.exists) {
          outputParts.push(
            await this.#sendChecked(
              session,
              `undo vrrp vrid ${input.vrid}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        if (input.restore.exists) {
          outputParts.push(
            await this.#sendChecked(
              session,
              `vrrp vrid ${input.vrid} virtual-ip ${input.restore.virtualIp}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
          if (input.restore.explicitPriority) {
            outputParts.push(
              await this.#sendChecked(
                session,
                `vrrp vrid ${input.vrid} priority ${input.restore.priority}\r\n`,
                10_000,
                /^\[[^\]]+\]$/,
              ),
            );
          }
        }
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readVrrpGroupInSession(
          session,
          input.vlanId,
          input.vrid,
        );
        if (!vrrpGroupMatchesRestore(after, input.restore)) {
          return {
            status: "failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: "VRRP group rollback did not restore the original state.",
              details: {
                expected: input.restore,
                observed: projectVrrpGroup(after),
                brief: after.brief,
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: sanitizedConsoleError(
            error,
            "CHANGE_ROLLBACK_FAILED",
            null,
          ),
        };
      }
    });
  }

  async persistVrrpGroup(input: {
    port: number;
    expectedModel: string;
    vlanId: number;
    vrid: number;
    expectedExists: boolean;
    expectedVirtualIp: string | null;
    expectedPriority: number;
    expectedExplicitPriority: boolean;
  }): Promise<VrrpGroupPersistenceResult> {
    assertVlanId(input.vlanId);
    assertVrid(input.vrid);
    assertVrrpExpectedState(input);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedVrrpGroupInSession(
        session,
        input.vlanId,
        input.vrid,
      );
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedVrrpGroupInSession(
          session,
          input.vlanId,
          input.vrid,
        );
        const matches = input.expectedExists
          ? vrrpGroupMatchesRequest(
              after,
              input.expectedVirtualIp as string,
              input.expectedPriority,
              input.expectedExplicitPriority,
            )
          : !after.exists;
        if (!matches) {
          return {
            status: "verification_failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved VRRP group configuration did not verify.",
              details: {
                expected: {
                  exists: input.expectedExists,
                  vlanId: input.vlanId,
                  vrid: input.vrid,
                  virtualIp: input.expectedVirtualIp,
                  priority: input.expectedPriority,
                  explicitPriority: input.expectedExplicitPriority,
                },
                observed: projectVrrpGroup(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: sanitizedConsoleError(
            error,
            "CONFIGURATION_SAVE_FAILED",
            null,
          ),
        };
      }
    });
  }

  async readOspfConfiguration(input: {
    port: number;
    expectedModel: string;
  }): Promise<OspfConfigurationObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readOspfConfigurationInSession(session);
    });
  }

  async readSavedOspfConfiguration(input: {
    port: number;
    expectedModel: string;
  }): Promise<OspfConfigurationObservation> {
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      return this.#readSavedOspfConfigurationInSession(session);
    });
  }

  async applyOspfAreaAuth(
    input:
      | {
          port: number;
          expectedModel: string;
          operation: "set";
          processId: number;
          areaId: string;
          mode: "md5" | "hmac-md5" | "simple";
          keyId: number | null;
          password: string;
        }
      | {
          port: number;
          expectedModel: string;
          operation: "remove";
          processId: number;
          areaId: string;
        },
  ): Promise<OspfAreaAuthApplyResult> {
    assertOspfAreaAuthRequest(input);
    const password = input.operation === "set" ? input.password : null;
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const beforeConfiguration =
        await this.#readOspfConfigurationInSession(session);
      if (!beforeConfiguration.processIds.includes(input.processId)) {
        return {
          status: "failed",
          mutationAttempted: false,
          before: null,
          after: null,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: `OSPF process ${input.processId} does not exist.`,
            details: {
              processId: input.processId,
              processExists: false,
            },
          },
        };
      }
      const before = findOspfAreaAuth(
        beforeConfiguration,
        input.processId,
        input.areaId,
      );
      if (input.operation === "set" && before !== null) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: "The OSPF area already has authentication configured.",
            details: { observed: projectOspfAreaAuth(before) },
          },
        };
      }
      if (input.operation === "remove" && before === null) {
        return {
          status: "failed",
          mutationAttempted: false,
          before: null,
          after: null,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: "The OSPF area does not have authentication configured.",
            details: {
              processId: input.processId,
              areaId: input.areaId,
            },
          },
        };
      }

      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        mutationAttempted = true;
        outputParts.push(
          await this.#sendChecked(
            session,
            `ospf ${input.processId}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `area ${input.areaId}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        if (input.operation === "set") {
          const command = ospfAreaAuthCommand(
            input.mode,
            input.keyId,
            input.password,
          );
          outputParts.push(
            await this.#sendChecked(
              session,
              `${command}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        } else {
          outputParts.push(
            await this.#sendCheckedWithConfirmation(
              session,
              "undo authentication-mode\r",
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const afterConfiguration =
          await this.#readOspfConfigurationInSession(session);
        const after = findOspfAreaAuth(
          afterConfiguration,
          input.processId,
          input.areaId,
        );
        const verified =
          input.operation === "remove"
            ? after === null
            : ospfAreaAuthMatchesCreate(
                after,
                input.mode,
                input.keyId,
              );
        if (!verified) {
          return {
            status: "verification_failed",
            mutationAttempted,
            before,
            after,
            output: sanitizeOspfAuthText(
              outputParts.join(""),
              password,
            ),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "OSPF area authentication readback did not match the requested state.",
              details: {
                operation: input.operation,
                processId: input.processId,
                areaId: input.areaId,
                expected:
                  input.operation === "remove"
                    ? null
                    : {
                        authMode: input.mode,
                        keyId: input.keyId,
                        hasCipher: true,
                      },
                observed: after ? projectOspfAreaAuth(after) : null,
              },
            },
          };
        }
        return {
          status: "verified",
          mutationAttempted,
          before,
          after,
          output: sanitizeOspfAuthText(
            outputParts.join(""),
            password,
          ),
        };
      } catch (error) {
        return {
          status: "failed",
          mutationAttempted,
          before,
          after: null,
          output: sanitizeOspfAuthText(
            outputParts.join(""),
            password,
          ),
          error: sanitizedConsoleError(
            error,
            "CHANGE_PRECONDITION_FAILED",
            password,
          ),
        };
      }
    });
  }

  async rollbackOspfAreaAuth(input: {
    port: number;
    expectedModel: string;
    processId: number;
    areaId: string;
    restore: OspfAreaAuthObservation | null;
    restoreProcessExists: boolean;
  }): Promise<OspfAreaAuthRollbackResult> {
    assertOspfAreaAuthTarget(input.processId, input.areaId);
    if (input.restore !== null) {
      assertOspfAreaAuthObservation(input.restore);
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const beforeConfiguration =
        await this.#readOspfConfigurationInSession(session);
      const processExists =
        beforeConfiguration.processIds.includes(input.processId);
      const before = findOspfAreaAuth(
        beforeConfiguration,
        input.processId,
        input.areaId,
      );
      if (
        processExists === input.restoreProcessExists &&
        ospfAreaAuthMatchesRestore(before, input.restore)
      ) {
        return {
          status: "not_needed",
          before,
          after: before,
          output: "",
        };
      }
      if (!processExists) {
        return {
          status: "failed",
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_ROLLBACK_FAILED",
            message: "The OSPF process required for authentication rollback does not exist.",
            details: {
              processId: input.processId,
              areaId: input.areaId,
              restoreProcessExists: input.restoreProcessExists,
            },
          },
        };
      }

      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `ospf ${input.processId}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `area ${input.areaId}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        if (input.restore === null) {
          outputParts.push(
            await this.#sendCheckedWithConfirmation(
              session,
              "undo authentication-mode\r",
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        } else {
          const command = ospfAreaAuthCommand(
            input.restore.authMode as "md5" | "hmac-md5" | "simple",
            input.restore.keyId,
            input.restore.cipher as string,
          );
          outputParts.push(
            await this.#sendChecked(
              session,
              `${command}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const afterConfiguration =
          await this.#readOspfConfigurationInSession(session);
        const after = findOspfAreaAuth(
          afterConfiguration,
          input.processId,
          input.areaId,
        );
        if (!ospfAreaAuthMatchesRestore(after, input.restore)) {
          return {
            status: "failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: "OSPF area authentication rollback did not restore the original state.",
              details: {
                expected: input.restore
                  ? projectOspfAreaAuth(input.restore)
                  : null,
                observed: after ? projectOspfAreaAuth(after) : null,
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: sanitizedConsoleError(
            error,
            "CHANGE_ROLLBACK_FAILED",
            null,
          ),
        };
      }
    });
  }

  async persistOspfAreaAuth(input: {
    port: number;
    expectedModel: string;
    processId: number;
    areaId: string;
    expectedAuth: OspfAreaAuthObservation | null;
    expectedProcessExists: boolean;
  }): Promise<OspfAreaAuthPersistenceResult> {
    assertOspfAreaAuthTarget(input.processId, input.areaId);
    if (input.expectedAuth !== null) {
      assertOspfAreaAuthObservation(input.expectedAuth);
    }
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const beforeConfiguration =
        await this.#readSavedOspfConfigurationInSession(session);
      const before = findOspfAreaAuth(
        beforeConfiguration,
        input.processId,
        input.areaId,
      );
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const afterConfiguration =
          await this.#readSavedOspfConfigurationInSession(session);
        const after = findOspfAreaAuth(
          afterConfiguration,
          input.processId,
          input.areaId,
        );
        const matches =
          afterConfiguration.processIds.includes(input.processId) ===
            input.expectedProcessExists &&
          ospfAreaAuthMatchesRestore(after, input.expectedAuth);
        if (!matches) {
          return {
            status: "verification_failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved OSPF area authentication configuration did not verify.",
              details: {
                processId: input.processId,
                areaId: input.areaId,
                expectedProcessExists: input.expectedProcessExists,
                expectedAuth: input.expectedAuth
                  ? projectOspfAreaAuth(input.expectedAuth)
                  : null,
                observedProcessExists:
                  afterConfiguration.processIds.includes(input.processId),
                observedAuth: after ? projectOspfAreaAuth(after) : null,
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: sanitizedConsoleError(
            error,
            "CONFIGURATION_SAVE_FAILED",
            null,
          ),
        };
      }
    });
  }

  async applyOspfNetwork(input: {
    port: number;
    expectedModel: string;
    operation: "add" | "remove";
    processId: number;
    areaId: string;
    network: string;
    prefixLength: number;
  }): Promise<OspfNetworkApplyResult> {
    const target = ospfTarget(input);
    assertOspfTarget(target);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readOspfNetworkInSession(session, target);
      if (input.operation === "add" && before.exists) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: "The exact OSPF network declaration already exists.",
            details: { observed: projectOspfObservation(before) },
          },
        };
      }
      if (input.operation === "remove" && !before.exists) {
        return {
          status: "failed",
          mutationAttempted: false,
          before,
          after: before,
          output: "",
          error: {
            code: "CHANGE_PRECONDITION_FAILED",
            message: "The exact OSPF network declaration does not exist.",
            details: { expected: projectOspfTarget(target) },
          },
        };
      }
      let mutationAttempted = false;
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        mutationAttempted = true;
        outputParts.push(
          await this.#sendChecked(session, `ospf ${target.processId}\r\n`, 10_000, /^\[[^\]]+\]$/),
        );
        outputParts.push(
          await this.#sendChecked(session, `area ${target.areaId}\r\n`, 10_000, /^\[[^\]]+\]$/),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `${input.operation === "remove" ? "undo " : ""}${ospfNetworkCommand(target)}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readOspfNetworkInSession(session, target);
        const verified =
          (input.operation === "add" ? after.exists : !after.exists) &&
          after.processExists;
        if (!verified) {
          return {
            status: "verification_failed",
            mutationAttempted,
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "OSPF network readback did not match the requested state.",
              details: {
                expected: {
                  operation: input.operation,
                  ...projectOspfTarget(target),
                },
                observed: projectOspfObservation(after),
              },
            },
          };
        }
        return {
          status: "verified",
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CHANGE_PRECONDITION_FAILED");
        return {
          status: "failed",
          mutationAttempted,
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async rollbackOspfNetwork(input: {
    port: number;
    expectedModel: string;
    target: OspfNetworkTarget;
    restoreNetworkExists: boolean;
    restoreProcessExists: boolean;
  }): Promise<OspfNetworkRollbackResult> {
    assertOspfTarget(input.target);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readOspfNetworkInSession(
        session,
        input.target,
      );
      if (
        ospfStateMatches(
          before,
          input.restoreNetworkExists,
          input.restoreProcessExists,
        )
      ) {
        return {
          status: "not_needed",
          before,
          after: before,
          output: "",
        };
      }
      const outputParts: string[] = [];
      try {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        if (!input.restoreProcessExists) {
          const undo = await session.exchangeWithResponses(
            `undo ospf ${input.target.processId}\r`,
            10_000,
            [
              {
                pattern: /\(y\/n\)(?:\[[yn]\])?:?/i,
                response: "y\r",
                maxMatches: 2,
              },
              {
                pattern: /(?:Continue|Are you sure).*?\[Y\/N\]\s*:?/i,
                response: "Y\r",
                maxMatches: 2,
              },
            ],
          );
          const undoOutput = cleanCommandOutput(
            undo.text,
            `undo ospf ${input.target.processId}`,
          );
          if (CLI_ERROR_PATTERN.test(undoOutput)) {
            throw new AppError(
              "CHANGE_ROLLBACK_FAILED",
              "The device rejected the OSPF process rollback command.",
              {
                command: `undo ospf ${input.target.processId}`,
                outputExcerpt: undoOutput.slice(0, 2000),
                prompt: undo.prompt,
              },
            );
          }
          outputParts.push(undo.text);
        } else {
          outputParts.push(
            await this.#sendChecked(session, `ospf ${input.target.processId}\r\n`, 10_000, /^\[[^\]]+\]$/),
          );
          outputParts.push(
            await this.#sendChecked(session, `area ${input.target.areaId}\r\n`, 10_000, /^\[[^\]]+\]$/),
          );
          const command = input.restoreNetworkExists
            ? ospfNetworkCommand(input.target)
            : `undo ${ospfNetworkCommand(input.target)}`;
          outputParts.push(
            await this.#sendChecked(session, `${command}\r\n`, 10_000, /^\[[^\]]+\]$/),
          );
        }
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        const after = await this.#readOspfNetworkInSession(
          session,
          input.target,
        );
        if (
          !ospfStateMatches(
            after,
            input.restoreNetworkExists,
            input.restoreProcessExists,
          )
        ) {
          return {
            status: "failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CHANGE_ROLLBACK_FAILED",
              message: "OSPF network rollback did not restore the original state.",
              details: {
                expectedNetworkExists: input.restoreNetworkExists,
                expectedProcessExists: input.restoreProcessExists,
                observed: projectOspfObservation(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        await this.#returnToUserViewBestEffort(session);
        const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async persistOspfNetwork(input: {
    port: number;
    expectedModel: string;
    target: OspfNetworkTarget;
    expectedExists: boolean;
    expectedProcessExists: boolean;
  }): Promise<OspfNetworkPersistenceResult> {
    assertOspfTarget(input.target);
    return this.#withSession(input.port, input.expectedModel, async (session) => {
      const before = await this.#readSavedOspfNetworkInSession(
        session,
        input.target,
      );
      const outputParts: string[] = [];
      try {
        outputParts.push(await this.#saveInSession(session));
        const after = await this.#readSavedOspfNetworkInSession(
          session,
          input.target,
        );
        if (
          !ospfStateMatches(
            after,
            input.expectedExists,
            input.expectedProcessExists,
          )
        ) {
          return {
            status: "verification_failed",
            before,
            after,
            output: outputParts.join(""),
            error: {
              code: "CONFIGURATION_SAVE_VERIFY_FAILED",
              message: "Saved OSPF network configuration did not verify.",
              details: {
                expectedExists: input.expectedExists,
                expectedProcessExists: input.expectedProcessExists,
                expected: projectOspfTarget(input.target),
                observed: projectOspfObservation(after),
              },
            },
          };
        }
        return {
          status: "verified",
          before,
          after,
          output: outputParts.join(""),
        };
      } catch (error) {
        const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
        return {
          status: "failed",
          before,
          after: null,
          output: outputParts.join(""),
          error: {
            code: appError.code,
            message: appError.message,
            details: appError.details,
          },
        };
      }
    });
  }

  async #withSession<T>(
    port: number,
    expectedModel: string | null,
    action: (session: ConsoleSession, versionText: string) => Promise<T>,
    addDuration = false,
  ): Promise<T> {
    if (this.#activePorts.has(port)) {
      throw new AppError("DEVICE_BUSY", `Console port ${port} is already in use.`, {
        port,
      });
    }
    this.#activePorts.add(port);
    const startedAt = Date.now();
    const session = new ConsoleSession(port);
    try {
      try {
        await session.connect();
      } catch (error) {
        throw new AppError(
          "NETWORK_ERROR",
          `Cannot connect to device console on port ${port}.`,
          { port },
          { cause: error },
        );
      }

      const initial = await session.exchange("\r\n", 6_000);
      if (/^\[[^\]]+\]$/.test(initial.prompt)) {
        const normalized = await session.exchange("return\r", 10_000);
        if (!/^<[^>]+>$/.test(normalized.prompt)) {
          throw new AppError(
            "CONSOLE_NOT_READY",
            `Console on port ${port} did not return to user view.`,
            {
              port,
              observedPrompt: normalized.prompt,
              outputExcerpt: normalized.text.slice(0, 1000),
            },
          );
        }
      }
      const versionResult = await session.exchange("display version\r\n", 15_000);
      if (
        expectedModel !== null &&
        !matchesDeviceModel(versionResult.text, expectedModel)
      ) {
        const liveModel = parseDeviceModel(versionResult.text);
        throw new AppError(
          "DEVICE_IDENTITY_MISMATCH",
          `Console on port ${port} did not report expected model ${expectedModel}.`,
          {
            port,
            topologyModel: expectedModel,
            liveModel,
            modelComparison: "model_drift",
            observedPrompt: versionResult.prompt,
            versionExcerpt: versionResult.text.slice(0, 500),
            guidance:
              "Verify the live device model and topology registration. This read-only check never changes the .topo file.",
          },
        );
      }

      const versionText = cleanCommandOutput(versionResult.text, "display version");
      const value = await action(session, versionText);
      if (addDuration && value && typeof value === "object" && "durationMs" in value) {
        return { ...value, versionText, durationMs: Date.now() - startedAt } as T;
      }
      return value;
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw new AppError(
        "CONSOLE_NOT_READY",
        `Device console on port ${port} failed during a fixed operation.`,
        { port },
        { cause: error },
      );
    } finally {
      session.close();
      this.#activePorts.delete(port);
    }
  }

  async #readIdentityInSession(
    session: ConsoleSession,
    versionText: string | null = null,
  ): Promise<DeviceIdentityObservation> {
    const sysnameCommand = "display current-configuration | include sysname";
    const systemMacCommand = "display bridge mac-address";
    const esnCommand = "display esn";
    const sysname = await this.#readOptionalCommand(session, sysnameCommand);
    const systemMac = await this.#readOptionalCommand(session, systemMacCommand);
    const esn = await this.#readOptionalCommand(session, esnCommand);
    return {
      sysname: parseSysname(sysname?.output ?? null),
      systemMac: parseSystemMac(systemMac?.output ?? null),
      esn: parseEsn(esn?.output ?? null),
      liveModel: versionText === null
        ? null
        : parseDeviceModel(versionText),
      versionText: versionText ?? "",
      prompt:
        esn?.prompt ??
        systemMac?.prompt ??
        sysname?.prompt ??
        "<Huawei>",
      evidence: {
        sysnameCommand,
        systemMacCommand,
        esnCommand,
      },
    };
  }

  async #readVlanInSession(
    session: ConsoleSession,
    vlanId: number,
  ): Promise<VlanObservation> {
    const command = `display vlan ${vlanId}`;
    const result = await session.exchange(`${command}\r\n`, 20_000);
    const output = cleanCommandOutput(result.text, command);
    const observation = parseVlanObservation(vlanId, output, result.prompt);
    if (
      !observation.exists ||
      observation.description !== null ||
      !hasV200r007VlanTableRow(vlanId, output)
    ) {
      return observation;
    }

    const configurationCommand = "display current-configuration";
    const configurationResult = await session.exchange(
      `${configurationCommand}\r\n`,
      30_000,
    );
    const configurationOutput = cleanCommandOutput(
      configurationResult.text,
      configurationCommand,
    );
    const configured = parseSavedVlanObservation(
      vlanId,
      configurationOutput,
      configurationResult.prompt,
    );
    return {
      ...observation,
      description: configured.exists ? configured.description : null,
      prompt: configurationResult.prompt,
    };
  }

  async #readSavedVlanInSession(
    session: ConsoleSession,
    vlanId: number,
  ): Promise<SavedVlanObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    const output = cleanCommandOutput(result.text, command);
    return parseSavedVlanObservation(vlanId, output, result.prompt);
  }

  async #readAccessInSession(
    session: ConsoleSession,
    interfaceName: string,
  ): Promise<AccessVlanObservation> {
    const portVlanCommand = `display port vlan ${interfaceName}`;
    const portVlan = await session.exchange(`${portVlanCommand}\r\n`, 20_000);
    const portVlanOutput = cleanCommandOutput(portVlan.text, portVlanCommand);
    if (CLI_ERROR_PATTERN.test(portVlanOutput)) {
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The device rejected the fixed access-VLAN readback command.",
        {
          interfaceName,
          outputExcerpt: portVlanOutput.slice(0, 2000),
          prompt: portVlan.prompt,
        },
      );
    }
    const configurationCommand = `display current-configuration interface ${interfaceName}`;
    const configuration = await session.exchange(
      `${configurationCommand}\r\n`,
      20_000,
    );
    const configurationOutput = cleanCommandOutput(
      configuration.text,
      configurationCommand,
    );
    return parseAccessVlanObservation(
      interfaceName,
      portVlanOutput,
      configurationOutput,
      configuration.prompt,
    );
  }

  async #readSavedAccessInSession(
    session: ConsoleSession,
    interfaceName: string,
  ): Promise<AccessVlanObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedAccessVlanObservation(
      interfaceName,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readTrunkInSession(
    session: ConsoleSession,
    interfaceName: string,
  ): Promise<TrunkVlanObservation> {
    const portVlanCommand = `display port vlan ${interfaceName}`;
    const portVlan = await session.exchange(`${portVlanCommand}\r\n`, 20_000);
    const portVlanOutput = cleanCommandOutput(portVlan.text, portVlanCommand);
    if (CLI_ERROR_PATTERN.test(portVlanOutput)) {
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The device rejected the fixed trunk-VLAN readback command.",
        {
          interfaceName,
          outputExcerpt: portVlanOutput.slice(0, 2000),
          prompt: portVlan.prompt,
        },
      );
    }
    const configurationCommand =
      `display current-configuration interface ${interfaceName}`;
    const configuration = await session.exchange(
      `${configurationCommand}\r\n`,
      20_000,
    );
    const configurationOutput = cleanCommandOutput(
      configuration.text,
      configurationCommand,
    );
    if (CLI_ERROR_PATTERN.test(configurationOutput)) {
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The device rejected the fixed trunk interface configuration readback.",
        {
          interfaceName,
          outputExcerpt: configurationOutput.slice(0, 2000),
          prompt: configuration.prompt,
        },
      );
    }
    return parseTrunkVlanObservation(
      interfaceName,
      portVlanOutput,
      configurationOutput,
      configuration.prompt,
    );
  }

  async #readSavedTrunkInSession(
    session: ConsoleSession,
    interfaceName: string,
  ): Promise<TrunkVlanObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedTrunkVlanObservation(
      interfaceName,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readPortIsolationInSession(
    session: ConsoleSession,
    interfaceName: string,
  ): Promise<PortIsolationObservation> {
    const portVlanCommand = `display port vlan ${interfaceName}`;
    const portVlan = await session.exchange(`${portVlanCommand}\r\n`, 20_000);
    const portVlanOutput = cleanCommandOutput(portVlan.text, portVlanCommand);
    if (CLI_ERROR_PATTERN.test(portVlanOutput)) {
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The device rejected the fixed port-isolation readback command.",
        {
          interfaceName,
          outputExcerpt: portVlanOutput.slice(0, 2000),
          prompt: portVlan.prompt,
        },
      );
    }
    const configurationCommand =
      `display current-configuration interface ${interfaceName}`;
    const configuration = await session.exchange(
      `${configurationCommand}\r\n`,
      20_000,
    );
    const configurationOutput = cleanCommandOutput(
      configuration.text,
      configurationCommand,
    );
    if (CLI_ERROR_PATTERN.test(configurationOutput)) {
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The device rejected the port-isolation interface configuration readback.",
        {
          interfaceName,
          outputExcerpt: configurationOutput.slice(0, 2000),
          prompt: configuration.prompt,
        },
      );
    }
    return parsePortIsolationObservation(
      interfaceName,
      portVlanOutput,
      configurationOutput,
      configuration.prompt,
    );
  }

  async #readSavedPortIsolationInSession(
    session: ConsoleSession,
    interfaceName: string,
  ): Promise<PortIsolationObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedPortIsolationObservation(
      interfaceName,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readInterfaceIpInSession(
    session: ConsoleSession,
    interfaceName: string,
  ): Promise<VlanifIpObservation> {
    const command = "display current-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    const observation = parseInterfaceIpConfiguration(
      interfaceName,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
    if (observation.exists) {
      return observation;
    }
    const briefCommand = "display ip interface brief";
    const brief = await session.exchange(`${briefCommand}\r\n`, 20_000);
    const briefOutput = cleanCommandOutput(brief.text, briefCommand);
    if (CLI_ERROR_PATTERN.test(briefOutput)) {
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The device rejected the physical-interface existence check.",
        {
          interfaceName,
          outputExcerpt: briefOutput.slice(0, 2000),
          prompt: brief.prompt,
        },
      );
    }
    return {
      ...observation,
      exists: ipInterfaceBriefContainsInterface(briefOutput, interfaceName),
      prompt: brief.prompt,
      output: `${observation.output}\n${briefOutput}`,
    };
  }

  async #readSavedInterfaceIpInSession(
    session: ConsoleSession,
    interfaceName: string,
  ): Promise<VlanifIpObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseInterfaceIpConfiguration(
      interfaceName,
      cleanCommandOutput(result.text, command),
      result.prompt,
      true,
    );
  }

  async #readVlanifInSession(
    session: ConsoleSession,
    vlanId: number,
  ): Promise<VlanifIpObservation> {
    const command = `display current-configuration interface Vlanif${vlanId}`;
    const result = await session.exchange(`${command}\r\n`, 20_000);
    const output = cleanCommandOutput(result.text, command);
    if (CLI_ERROR_PATTERN.test(output)) {
      if (WRONG_PARAMETER_ERROR_PATTERN.test(output)) {
        const briefCommand = "display ip interface brief";
        const brief = await session.exchange(`${briefCommand}\r\n`, 20_000);
        const briefOutput = cleanCommandOutput(brief.text, briefCommand);
        if (CLI_ERROR_PATTERN.test(briefOutput)) {
          throw new AppError(
            "CLI_COMMAND_REJECTED",
            "The device rejected the Vlanif absence cross-check command.",
            {
              vlanId,
              configurationOutputExcerpt: output.slice(0, 2000),
              briefOutputExcerpt: briefOutput.slice(0, 2000),
              prompt: brief.prompt,
            },
          );
        }
        const interfaceName = `Vlanif${vlanId}`;
        if (ipInterfaceBriefContainsInterface(briefOutput, interfaceName)) {
          throw new AppError(
            "CLI_COMMAND_REJECTED",
            "The Vlanif configuration command failed, but the interface brief still contains the target interface.",
            {
              vlanId,
              interfaceName,
              configurationOutputExcerpt: output.slice(0, 2000),
              briefOutputExcerpt: briefOutput.slice(0, 2000),
              prompt: brief.prompt,
            },
          );
        }
        return {
          interfaceName,
          exists: false,
          ipAddress: null,
          prefixLength: null,
          subnetMask: null,
          prompt: brief.prompt,
          output: `${output}\n${briefOutput}`,
        };
      }
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The device rejected the fixed Vlanif configuration readback command.",
        {
          vlanId,
          outputExcerpt: output.slice(0, 2000),
          prompt: result.prompt,
        },
      );
    }
    return parseVlanifIpObservation(vlanId, output, result.prompt);
  }

  async #readSavedVlanifInSession(
    session: ConsoleSession,
    vlanId: number,
  ): Promise<VlanifIpObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedVlanifIpObservation(
      vlanId,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readVrrpGroupInSession(
    session: ConsoleSession,
    vlanId: number,
    vrid: number,
  ): Promise<VrrpGroupObservation> {
    const command = `display current-configuration interface Vlanif${vlanId}`;
    const result = await session.exchange(`${command}\r\n`, 20_000);
    const output = cleanCommandOutput(result.text, command);
    if (CLI_ERROR_PATTERN.test(output)) {
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The device rejected the VRRP configuration readback command.",
        {
          vlanId,
          vrid,
          outputExcerpt: output.slice(0, 2000),
          prompt: result.prompt,
        },
      );
    }
    const briefCommand = "display vrrp brief";
    const brief = await session.exchange(`${briefCommand}\r\n`, 20_000);
    const briefOutput = cleanCommandOutput(brief.text, briefCommand);
    const parsedBrief = parseVrrpBrief(briefOutput);
    return parseVrrpGroupConfiguration(
      vlanId,
      vrid,
      output,
      brief.prompt,
      parsedBrief,
    );
  }

  async #readSavedVrrpGroupInSession(
    session: ConsoleSession,
    vlanId: number,
    vrid: number,
  ): Promise<VrrpGroupObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedVrrpGroupConfiguration(
      vlanId,
      vrid,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readStaticRoutesInSession(
    session: ConsoleSession,
  ): Promise<StaticRouteTableObservation> {
    const command =
      "display current-configuration | include ip route-static";
    const result = await session.exchange(`${command}\r\n`, 20_000);
    return parseStaticRouteTable(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readSavedStaticRoutesInSession(
    session: ConsoleSession,
  ): Promise<StaticRouteTableObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedStaticRouteTable(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readStaticRouteInSession(
    session: ConsoleSession,
    target: StaticRouteTarget,
  ): Promise<StaticRouteObservation> {
    const table = await this.#readStaticRoutesInSession(session);
    return findStaticRoute(table.routes, target) ?? {
      ...target,
      exists: false,
      subnetMask: subnetMaskFromPrefix(target.prefixLength),
      effectivePreference: target.preference ?? 60,
      prompt: table.prompt,
      output: table.output,
    };
  }

  async #readSavedStaticRouteInSession(
    session: ConsoleSession,
    target: StaticRouteTarget,
  ): Promise<StaticRouteObservation> {
    const table = await this.#readSavedStaticRoutesInSession(session);
    return findStaticRoute(table.routes, target) ?? {
      ...target,
      exists: false,
      subnetMask: subnetMaskFromPrefix(target.prefixLength),
      effectivePreference: target.preference ?? 60,
      prompt: table.prompt,
      output: table.output,
    };
  }

  async #readNatConfigurationInSession(
    session: ConsoleSession,
  ): Promise<NatTableObservation> {
    const command = "display current-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseNatConfiguration(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readSavedNatConfigurationInSession(
    session: ConsoleSession,
  ): Promise<NatTableObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseNatConfiguration(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readNatOutboundInSession(
    session: ConsoleSession,
    interfaceName: string,
  ): Promise<NatOutboundObservation> {
    const table = await this.#readNatConfigurationInSession(session);
    return findNatOutbound(table, interfaceName) ?? absentNatOutbound(
      table,
      interfaceName,
    );
  }

  async #readSavedNatOutboundInSession(
    session: ConsoleSession,
    interfaceName: string,
  ): Promise<NatOutboundObservation> {
    const table = await this.#readSavedNatConfigurationInSession(session);
    return findNatOutbound(table, interfaceName) ?? absentNatOutbound(
      table,
      interfaceName,
    );
  }

  async #applyNatOutboundInSession(
    session: ConsoleSession,
    input: {
      operation: "set" | "remove";
      interfaceName: string;
      aclNumber: number;
      mode: "easy_ip" | "address_group";
      addressGroupId: number | null;
      startIp: string | null;
      endIp: string | null;
      noPat: boolean;
      sourceNetworks: { network: string; prefixLength: number }[];
    },
  ): Promise<NatOutboundApplyResult> {
    const before = await this.#readNatOutboundInSession(
      session,
      input.interfaceName,
    );
    if (input.operation === "set" && before.exists) {
      return {
        status: "failed",
        mutationAttempted: false,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "The interface already has a NAT outbound binding.",
          details: { interfaceName: input.interfaceName },
        },
      };
    }
    if (input.operation === "remove" && !before.exists) {
      return {
        status: "failed",
        mutationAttempted: false,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "The exact NAT outbound binding does not exist.",
          details: { interfaceName: input.interfaceName },
        },
      };
    }
    if (
      input.operation === "remove" &&
      !natOutboundMatchesRequest(before, input)
    ) {
      return {
        status: "failed",
        mutationAttempted: false,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message:
            "The requested NAT outbound removal does not match the existing binding.",
          details: { expected: input, observed: before },
        },
      };
    }

    const current = await this.#readNatConfigurationInSession(session);
    const currentAcl = findNatAcl(current, input.aclNumber);
    const currentGroup =
      input.addressGroupId === null
        ? null
        : current.addressGroupEntries.find(
            (entry) => entry.groupId === input.addressGroupId,
          ) ?? null;
    if (
      input.operation === "set" &&
      input.mode === "address_group" &&
      currentGroup &&
      (currentGroup.startIp !== input.startIp || currentGroup.endIp !== input.endIp)
    ) {
      return {
        status: "failed",
        mutationAttempted: false,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "The NAT address-group already exists with a different address range.",
          details: { addressGroupId: input.addressGroupId, currentGroup },
        },
      };
    }

    const outputParts: string[] = [];
    let mutationAttempted = false;
    try {
      outputParts.push(
        await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
      );
      if (input.operation === "set" && input.sourceNetworks.length > 0) {
        mutationAttempted = true;
        if (currentAcl === null) {
          outputParts.push(
            await this.#sendChecked(
              session,
              `acl number ${input.aclNumber}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        } else {
          outputParts.push(
            await this.#sendChecked(
              session,
              `acl number ${input.aclNumber}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
        const base = currentAcl?.rules.length
          ? Math.max(...currentAcl.rules.map((rule) => rule.sequence))
          : 0;
        let added = 0;
        for (const [index, network] of input.sourceNetworks.entries()) {
          const wildcard = wildcardFromPrefix(network.prefixLength);
          const alreadyPresent = currentAcl?.rules.some(
            (rule) =>
              rule.action === "permit" &&
              rule.sourceNetwork === network.network &&
              rule.sourceWildcard === wildcard,
          );
          if (alreadyPresent) {
            continue;
          }
          added += 1;
          outputParts.push(
            await this.#sendChecked(
              session,
              `rule ${base + 5 * added} permit source ${network.network} ${wildcard}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
          void index;
        }
        outputParts.push(
          await this.#sendChecked(session, "quit\r\n", 10_000, /^\[[^\]]+\]$/),
        );
      }
      if (
        input.operation === "set" &&
        input.mode === "address_group" &&
        input.addressGroupId !== null
      ) {
        if (currentGroup === null) {
          if (input.startIp === null || input.endIp === null) {
            throw new AppError(
              "INVALID_ARGUMENT",
              "NAT address-group requires startIp and endIp.",
            );
          }
          outputParts.push(
            await this.#sendChecked(
              session,
              `nat address-group ${input.addressGroupId} ${input.startIp} ${input.endIp}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
      }
      outputParts.push(
        await this.#sendChecked(
          session,
          `interface ${input.interfaceName}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      mutationAttempted = true;
      outputParts.push(
        await this.#sendChecked(
          session,
          `${natOutboundCommand(input.operation, input)}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
      );
      const after = await this.#readNatOutboundInSession(
        session,
        input.interfaceName,
      );
      if (!natOutboundMatchesRequest(after, input)) {
        return {
          status: "verification_failed",
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CONFIGURATION_SAVE_VERIFY_FAILED",
            message: "The NAT outbound readback did not match the requested state.",
            details: { expected: input, observed: after },
          },
        };
      }
      return {
        status: "verified",
        mutationAttempted,
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CHANGE_PRECONDITION_FAILED");
      return {
        status: "failed",
        mutationAttempted,
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #rollbackNatOutboundInSession(
    session: ConsoleSession,
    input: {
      interfaceName: string;
      aclNumber: number;
      mode: "easy_ip" | "address_group";
      addressGroupId: number | null;
      startIp: string | null;
      endIp: string | null;
      noPat: boolean;
      sourceNetworks: { network: string; prefixLength: number }[];
      restoreExists: boolean;
      beforeSourceNetworks: { network: string; prefixLength: number }[];
      beforeAclExists: boolean;
      beforeAcl?: NatAclEntry | null;
      beforeAddressGroupExists: boolean;
    },
  ): Promise<NatOutboundRollbackResult> {
    const before = await this.#readNatOutboundInSession(
      session,
      input.interfaceName,
    );
    if (input.restoreExists ? before.exists : !before.exists) {
      return {
        status: "not_needed",
        before,
        after: before,
        output: "",
      };
    }
    const outputParts: string[] = [];
    try {
      outputParts.push(
        await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
      );
      outputParts.push(
        await this.#sendChecked(
          session,
          `interface ${input.interfaceName}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(
          session,
          `${natOutboundCommand(input.restoreExists ? "set" : "remove", input)}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
      );
      const cleanupTable = await this.#readNatConfigurationInSession(session);
      if (
        !input.beforeAclExists &&
        input.sourceNetworks.length > 0 &&
        findNatAcl(cleanupTable, input.aclNumber) !== null
      ) {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `undo acl number ${input.aclNumber}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
      }
      if (input.beforeAclExists) {
        const cleanupAcl = findNatAcl(cleanupTable, input.aclNumber);
        const beforeSequences = new Set(
          (input.beforeAcl?.rules ?? []).map((rule) => rule.sequence),
        );
        const addedRules =
          cleanupAcl?.rules.filter(
            (rule) =>
              rule.action === "permit" &&
              rule.sourceNetwork !== null &&
              input.sourceNetworks.some(
                (network) =>
                  network.network === rule.sourceNetwork &&
                  wildcardFromPrefix(network.prefixLength) ===
                    rule.sourceWildcard,
              ) &&
              !beforeSequences.has(rule.sequence),
          ) ?? [];
        if (addedRules.length > 0) {
          outputParts.push(
            await this.#sendChecked(
              session,
              "system-view\r\n",
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
          outputParts.push(
            await this.#sendChecked(
              session,
              `acl number ${input.aclNumber}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
          for (const rule of addedRules) {
            outputParts.push(
              await this.#sendChecked(
                session,
                `undo rule ${rule.sequence}\r\n`,
                10_000,
                /^\[[^\]]+\]$/,
              ),
            );
          }
          outputParts.push(
            await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
          );
        }
      }
      if (
        !input.beforeAddressGroupExists &&
        input.mode === "address_group" &&
        input.addressGroupId !== null &&
        cleanupTable.addressGroupEntries.some(
          (entry) => entry.groupId === input.addressGroupId,
        )
      ) {
        outputParts.push(
          await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `undo nat address-group ${input.addressGroupId}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
      }
      const after = await this.#readNatOutboundInSession(
        session,
        input.interfaceName,
      );
      if ((input.restoreExists ? after.exists : !after.exists) === false) {
        return {
          status: "failed",
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CHANGE_ROLLBACK_FAILED",
            message: "NAT outbound rollback did not restore the original state.",
            details: { restoreExists: input.restoreExists, observed: after },
          },
        };
      }
      return {
        status: "verified",
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
      return {
        status: "failed",
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #persistNatOutboundInSession(
    session: ConsoleSession,
    input: {
      expectedExists: boolean;
      interfaceName: string;
      aclNumber: number;
      mode: "easy_ip" | "address_group";
      addressGroupId: number | null;
      startIp: string | null;
      endIp: string | null;
      noPat: boolean;
      sourceNetworks: { network: string; prefixLength: number }[];
    },
  ): Promise<NatOutboundPersistenceResult> {
    const before = await this.#readSavedNatOutboundInSession(
      session,
      input.interfaceName,
    );
    const outputParts: string[] = [];
    try {
      outputParts.push(await this.#saveInSession(session));
      const after = await this.#readSavedNatOutboundInSession(
        session,
        input.interfaceName,
      );
      const savedTable = input.expectedExists
        ? await this.#readSavedNatConfigurationInSession(session)
        : null;
      const matches = input.expectedExists
        ? after.exists &&
          after.aclNumber === input.aclNumber &&
          after.mode === input.mode &&
          after.addressGroupId === input.addressGroupId &&
          after.noPat === input.noPat &&
          savedTable !== null &&
          natSourceNetworksSaved(savedTable, input)
        : !after.exists;
      if (!matches) {
        return {
          status: "verification_failed",
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CONFIGURATION_SAVE_VERIFY_FAILED",
            message: "Saved NAT outbound configuration did not verify.",
            details: { expected: input, observed: after },
          },
        };
      }
      return {
        status: "verified",
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
      return {
        status: "failed",
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #readNatServerInSession(
    session: ConsoleSession,
    input: NatServerRequest,
  ): Promise<NatServerObservation> {
    const table = await this.#readNatConfigurationInSession(session);
    return findNatServer(table, input) ?? absentNatServer(table, input);
  }

  async #readSavedNatServerInSession(
    session: ConsoleSession,
    input: NatServerRequest,
  ): Promise<NatServerObservation> {
    const table = await this.#readSavedNatConfigurationInSession(session);
    return findNatServer(table, input) ?? absentNatServer(table, input);
  }

  async #applyNatServerInSession(
    session: ConsoleSession,
    input: NatServerRequest & { operation: "add" | "remove" },
  ): Promise<NatServerApplyResult> {
    const before = await this.#readNatServerInSession(session, input);
    if (input.operation === "add" && before.exists) {
      return {
        status: "failed",
        mutationAttempted: false,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "The same NAT server entry already exists.",
          details: { expected: input },
        },
      };
    }
    if (input.operation === "remove" && !before.exists) {
      return {
        status: "failed",
        mutationAttempted: false,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "The exact NAT server entry does not exist.",
          details: { expected: input },
        },
      };
    }
    const outputParts: string[] = [];
    let mutationAttempted = false;
    try {
      outputParts.push(
        await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
      );
      outputParts.push(
        await this.#sendChecked(
          session,
          `interface ${input.interfaceName}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      mutationAttempted = true;
      outputParts.push(
        await this.#sendChecked(
          session,
          `${natServerCommand(input.operation, input)}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
      );
      const after = await this.#readNatServerInSession(session, input);
      const verified = input.operation === "add" ? after.exists : !after.exists;
      if (!verified) {
        return {
          status: "verification_failed",
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CONFIGURATION_SAVE_VERIFY_FAILED",
            message: "The NAT server readback did not match the requested state.",
            details: { expected: input, observed: after },
          },
        };
      }
      return {
        status: "verified",
        mutationAttempted,
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CHANGE_PRECONDITION_FAILED");
      return {
        status: "failed",
        mutationAttempted,
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #rollbackNatServerInSession(
    session: ConsoleSession,
    input: NatServerRequest & { restoreExists: boolean },
  ): Promise<NatServerRollbackResult> {
    const before = await this.#readNatServerInSession(session, input);
    if (input.restoreExists ? before.exists : !before.exists) {
      return { status: "not_needed", before, after: before, output: "" };
    }
    const outputParts: string[] = [];
    try {
      outputParts.push(
        await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
      );
      outputParts.push(
        await this.#sendChecked(
          session,
          `interface ${input.interfaceName}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(
          session,
          `${natServerCommand(input.restoreExists ? "add" : "remove", input)}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
      );
      const after = await this.#readNatServerInSession(session, input);
      if ((input.restoreExists ? after.exists : !after.exists) === false) {
        return {
          status: "failed",
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CHANGE_ROLLBACK_FAILED",
            message: "NAT server rollback did not restore the original state.",
            details: { restoreExists: input.restoreExists, observed: after },
          },
        };
      }
      return {
        status: "verified",
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
      return {
        status: "failed",
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #persistNatServerInSession(
    session: ConsoleSession,
    input: NatServerRequest & { expectedExists: boolean },
  ): Promise<NatServerPersistenceResult> {
    const before = await this.#readSavedNatServerInSession(session, input);
    const outputParts: string[] = [];
    try {
      outputParts.push(await this.#saveInSession(session));
      const after = await this.#readSavedNatServerInSession(session, input);
      const matches = input.expectedExists
        ? natServerMatches(after, input)
        : !after.exists;
      if (!matches) {
        return {
          status: "verification_failed",
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CONFIGURATION_SAVE_VERIFY_FAILED",
            message: "Saved NAT server configuration did not verify.",
            details: { expected: input, observed: after },
          },
        };
      }
      return {
        status: "verified",
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
      return {
        status: "failed",
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #readNatStaticInSession(
    session: ConsoleSession,
    input: NatStaticRequest,
  ): Promise<NatStaticObservation> {
    const table = await this.#readNatConfigurationInSession(session);
    return findNatStatic(table, input) ?? absentNatStatic(table, input);
  }

  async #readSavedNatStaticInSession(
    session: ConsoleSession,
    input: NatStaticRequest,
  ): Promise<NatStaticObservation> {
    const table = await this.#readSavedNatConfigurationInSession(session);
    return findNatStatic(table, input) ?? absentNatStatic(table, input);
  }

  async #applyNatStaticInSession(
    session: ConsoleSession,
    input: NatStaticRequest & { operation: "add" | "remove" },
  ): Promise<NatStaticApplyResult> {
    const before = await this.#readNatStaticInSession(session, input);
    if (input.operation === "add" && before.exists) {
      return {
        status: "failed",
        mutationAttempted: false,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "The same static NAT mapping already exists.",
          details: { expected: input },
        },
      };
    }
    if (input.operation === "remove" && !before.exists) {
      return {
        status: "failed",
        mutationAttempted: false,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "The exact static NAT mapping does not exist.",
          details: { expected: input },
        },
      };
    }
    const outputParts: string[] = [];
    let mutationAttempted = false;
    try {
      outputParts.push(
        await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
      );
      outputParts.push(
        await this.#sendChecked(
          session,
          `interface ${input.interfaceName}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      mutationAttempted = true;
      outputParts.push(
        await this.#sendChecked(
          session,
          `${natStaticCommand(input.operation, input)}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
      );
      const after = await this.#readNatStaticInSession(session, input);
      if ((input.operation === "add" ? after.exists : !after.exists) === false) {
        return {
          status: "verification_failed",
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CONFIGURATION_SAVE_VERIFY_FAILED",
            message: "The static NAT readback did not match the requested state.",
            details: { expected: input, observed: after },
          },
        };
      }
      return {
        status: "verified",
        mutationAttempted,
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CHANGE_PRECONDITION_FAILED");
      return {
        status: "failed",
        mutationAttempted,
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #rollbackNatStaticInSession(
    session: ConsoleSession,
    input: NatStaticRequest & { restoreExists: boolean },
  ): Promise<NatStaticRollbackResult> {
    const before = await this.#readNatStaticInSession(session, input);
    if (input.restoreExists ? before.exists : !before.exists) {
      return { status: "not_needed", before, after: before, output: "" };
    }
    const outputParts: string[] = [];
    try {
      outputParts.push(
        await this.#sendChecked(session, "system-view\r\n", 10_000, /^\[[^\]]+\]$/),
      );
      outputParts.push(
        await this.#sendChecked(
          session,
          `interface ${input.interfaceName}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(
          session,
          `${natStaticCommand(input.restoreExists ? "add" : "remove", input)}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
      );
      const after = await this.#readNatStaticInSession(session, input);
      if ((input.restoreExists ? after.exists : !after.exists) === false) {
        return {
          status: "failed",
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CHANGE_ROLLBACK_FAILED",
            message: "Static NAT rollback did not restore the original state.",
            details: { restoreExists: input.restoreExists, observed: after },
          },
        };
      }
      return {
        status: "verified",
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
      return {
        status: "failed",
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #persistNatStaticInSession(
    session: ConsoleSession,
    input: NatStaticRequest & { expectedExists: boolean },
  ): Promise<NatStaticPersistenceResult> {
    const before = await this.#readSavedNatStaticInSession(session, input);
    const outputParts: string[] = [];
    try {
      outputParts.push(await this.#saveInSession(session));
      const after = await this.#readSavedNatStaticInSession(session, input);
      const matches = input.expectedExists
        ? natStaticMatches(after, input)
        : !after.exists;
      if (!matches) {
        return {
          status: "verification_failed",
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CONFIGURATION_SAVE_VERIFY_FAILED",
            message: "Saved static NAT configuration did not verify.",
            details: { expected: input, observed: after },
          },
        };
      }
      return {
        status: "verified",
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
      return {
        status: "failed",
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #readAclRuleInSession(
    session: ConsoleSession,
    target: AclRuleTarget,
  ): Promise<AclRuleObservation> {
    const configuration = await this.#readCurrentConfigurationText(session);
    return parseAclRuleConfiguration(
      configuration.output,
      configuration.prompt,
      target,
    );
  }

  async #readSavedAclRuleInSession(
    session: ConsoleSession,
    target: AclRuleTarget,
  ): Promise<AclRuleObservation> {
    const configuration = await this.#readSavedConfigurationText(session);
    return parseAclRuleConfiguration(
      configuration.output,
      configuration.prompt,
      target,
      true,
    );
  }

  async #applyAclRuleInSession(
    session: ConsoleSession,
    input: {
      operation: "add" | "remove";
      target: AclRuleTarget;
      beforeAclExists: boolean;
    },
  ): Promise<AclRuleApplyResult> {
    const before = await this.#readAclRuleInSession(session, input.target);
    if (input.operation === "add" && before.sequenceExists) {
      return {
        status: "failed",
        mutationAttempted: false,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: `ACL ${input.target.aclNumber} already has sequence ${input.target.ruleId}.`,
          details: { target: input.target, observed: before.rule },
        },
      };
    }
    if (input.operation === "remove" && !before.exists) {
      return {
        status: "failed",
        mutationAttempted: false,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "The exact ACL rule does not exist.",
          details: { target: input.target, observed: before.rule },
        },
      };
    }
    const outputParts: string[] = [];
    let mutationAttempted = false;
    try {
      outputParts.push(
        await this.#sendChecked(
          session,
          "system-view\r\n",
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      if (before.aclExists !== input.beforeAclExists) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          "The target ACL existence changed after the plan was created.",
          {
            expectedAclExists: input.beforeAclExists,
            observedAclExists: before.aclExists,
          },
        );
      }
      if (!before.aclExists && input.operation === "add") {
        mutationAttempted = true;
        outputParts.push(
          await this.#sendChecked(
            session,
            `acl number ${input.target.aclNumber}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
      } else if (before.aclExists) {
        outputParts.push(
          await this.#sendChecked(
            session,
            `acl number ${input.target.aclNumber}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
      }
      mutationAttempted = true;
      outputParts.push(
        await this.#sendChecked(
          session,
          `${aclRuleCommand(input.operation, input.target)}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
      );
      const after = await this.#readAclRuleInSession(session, input.target);
      const verified =
        input.operation === "add" ? after.exists : !after.sequenceExists;
      if (!verified) {
        return {
          status: "verification_failed",
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CONFIGURATION_SAVE_VERIFY_FAILED",
            message: "The ACL rule readback did not match the requested state.",
            details: { expected: input.target, observed: after },
          },
        };
      }
      return {
        status: "verified",
        mutationAttempted,
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(
        error,
        "CHANGE_PRECONDITION_FAILED",
      );
      return {
        status: "failed",
        mutationAttempted,
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #rollbackAclRuleInSession(
    session: ConsoleSession,
    input: {
      target: AclRuleTarget;
      restoreRule: AclRuleDefinition | null;
      restoreAclExists: boolean;
    },
  ): Promise<AclRuleRollbackResult> {
    const before = await this.#readAclRuleInSession(session, input.target);
    if (
      (input.restoreRule !== null && before.exists) ||
      (input.restoreRule === null && !before.sequenceExists)
    ) {
      return {
        status: "not_needed",
        before,
        after: before,
        output: "",
      };
    }
    const outputParts: string[] = [];
    try {
      outputParts.push(
        await this.#sendChecked(
          session,
          "system-view\r\n",
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      if (before.aclExists) {
        outputParts.push(
          await this.#sendChecked(
            session,
            `acl number ${input.target.aclNumber}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
      } else if (input.restoreRule !== null) {
        outputParts.push(
          await this.#sendChecked(
            session,
            `acl number ${input.target.aclNumber}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
      }
      if (input.restoreRule === null) {
        if (before.sequenceExists) {
          outputParts.push(
            await this.#sendChecked(
              session,
              `undo rule ${input.target.ruleId}\r\n`,
              10_000,
              /^\[[^\]]+\]$/,
            ),
          );
        }
      } else {
        outputParts.push(
          await this.#sendChecked(
            session,
            `${aclRuleCommand("restore", input.target, input.restoreRule)}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
      }
      outputParts.push(
        await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
      );
      let after = await this.#readAclRuleInSession(session, input.target);
      if (
        input.restoreRule === null &&
        !input.restoreAclExists &&
        after.aclExists &&
        after.ruleCount === 0
      ) {
        outputParts.push(
          await this.#sendChecked(
            session,
            "system-view\r\n",
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(
            session,
            `undo acl number ${input.target.aclNumber}\r\n`,
            10_000,
            /^\[[^\]]+\]$/,
          ),
        );
        outputParts.push(
          await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
        );
        after = await this.#readAclRuleInSession(session, input.target);
      }
      const restored =
        input.restoreRule === null
          ? !after.sequenceExists &&
            (!input.restoreAclExists || after.aclExists)
          : after.exists;
      if (!restored) {
        return {
          status: "failed",
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CHANGE_ROLLBACK_FAILED",
            message: "ACL rule rollback did not restore the original state.",
            details: {
              restoreRule: input.restoreRule,
              restoreAclExists: input.restoreAclExists,
              observed: after,
            },
          },
        };
      }
      return {
        status: "verified",
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
      return {
        status: "failed",
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #persistAclRuleInSession(
    session: ConsoleSession,
    input: {
      target: AclRuleTarget;
      expectedExists: boolean;
    },
  ): Promise<AclRulePersistenceResult> {
    const before = await this.#readSavedAclRuleInSession(
      session,
      input.target,
    );
    const outputParts: string[] = [];
    try {
      outputParts.push(await this.#saveInSession(session));
      const after = await this.#readSavedAclRuleInSession(
        session,
        input.target,
      );
      const matches = input.expectedExists
        ? after.exists
        : !after.sequenceExists;
      if (!matches) {
        return {
          status: "verification_failed",
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CONFIGURATION_SAVE_VERIFY_FAILED",
            message: "Saved ACL rule configuration did not verify.",
            details: { expectedExists: input.expectedExists, observed: after },
          },
        };
      }
      return {
        status: "verified",
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
      return {
        status: "failed",
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #readTrafficFilterInSession(
    session: ConsoleSession,
    input: {
      interfaceName: string;
      direction: TrafficFilterDirection;
    },
  ): Promise<InterfaceTrafficFilterObservation> {
    const configuration = await this.#readCurrentConfigurationText(session);
    return parseTrafficFilterConfiguration(
      configuration.output,
      configuration.prompt,
      input.interfaceName,
      input.direction,
    );
  }

  async #readSavedTrafficFilterInSession(
    session: ConsoleSession,
    input: {
      interfaceName: string;
      direction: TrafficFilterDirection;
    },
  ): Promise<InterfaceTrafficFilterObservation> {
    const configuration = await this.#readSavedConfigurationText(session);
    return parseTrafficFilterConfiguration(
      configuration.output,
      configuration.prompt,
      input.interfaceName,
      input.direction,
      true,
    );
  }

  async #applyTrafficFilterInSession(
    session: ConsoleSession,
    input: {
      operation: "set" | "remove";
      interfaceName: string;
      direction: TrafficFilterDirection;
      aclNumber: number;
    },
  ): Promise<InterfaceTrafficFilterApplyResult> {
    const before = await this.#readTrafficFilterInSession(session, input);
    if (input.operation === "set" && before.aclNumber !== null) {
      return {
        status: "failed",
        mutationAttempted: false,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: `Interface ${input.interfaceName} already has a ${input.direction} traffic-filter.`,
          details: { target: input, observed: before },
        },
      };
    }
    if (
      input.operation === "remove" &&
      before.aclNumber !== input.aclNumber
    ) {
      return {
        status: "failed",
        mutationAttempted: false,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "The exact traffic-filter binding does not exist.",
          details: { target: input, observed: before },
        },
      };
    }
    const outputParts: string[] = [];
    let mutationAttempted = false;
    try {
      const configuration = await this.#readCurrentConfigurationText(session);
      if (
        input.operation === "set" &&
        !aclNumberExistsInConfiguration(
          configuration.output,
          input.aclNumber,
        )
      ) {
        throw new AppError(
          "CHANGE_PRECONDITION_FAILED",
          `ACL ${input.aclNumber} must already exist.`,
          { aclNumber: input.aclNumber },
        );
      }
      outputParts.push(
        await this.#sendChecked(
          session,
          "system-view\r\n",
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(
          session,
          `interface ${input.interfaceName}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      mutationAttempted = true;
      outputParts.push(
        await this.#sendChecked(
          session,
          `${trafficFilterCommand(
            input.operation,
            input.direction,
            input.aclNumber,
          )}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
      );
      const after = await this.#readTrafficFilterInSession(session, input);
      const verified =
        input.operation === "set"
          ? after.aclNumber === input.aclNumber
          : after.aclNumber === null;
      if (!verified) {
        return {
          status: "verification_failed",
          mutationAttempted,
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CONFIGURATION_SAVE_VERIFY_FAILED",
            message:
              "The interface traffic-filter readback did not match the requested state.",
            details: { expected: input, observed: after },
          },
        };
      }
      return {
        status: "verified",
        mutationAttempted,
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(
        error,
        "CHANGE_PRECONDITION_FAILED",
      );
      return {
        status: "failed",
        mutationAttempted,
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #rollbackTrafficFilterInSession(
    session: ConsoleSession,
    input: {
      interfaceName: string;
      direction: TrafficFilterDirection;
      aclNumber: number;
      restoreExists: boolean;
    },
  ): Promise<InterfaceTrafficFilterRollbackResult> {
    const before = await this.#readTrafficFilterInSession(session, input);
    const desiredAcl = input.restoreExists ? input.aclNumber : null;
    if (before.aclNumber === desiredAcl) {
      return {
        status: "not_needed",
        before,
        after: before,
        output: "",
      };
    }
    const outputParts: string[] = [];
    try {
      outputParts.push(
        await this.#sendChecked(
          session,
          "system-view\r\n",
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(
          session,
          `interface ${input.interfaceName}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(
          session,
          `${trafficFilterCommand(
            input.restoreExists ? "set" : "remove",
            input.direction,
            input.aclNumber,
          )}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
      outputParts.push(
        await this.#sendChecked(session, "return\r\n", 10_000, /^<[^>]+>$/),
      );
      const after = await this.#readTrafficFilterInSession(session, input);
      if (after.aclNumber !== desiredAcl) {
        return {
          status: "failed",
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CHANGE_ROLLBACK_FAILED",
            message:
              "Traffic-filter rollback did not restore the original state.",
            details: { desiredAclNumber: desiredAcl, observed: after },
          },
        };
      }
      return {
        status: "verified",
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CHANGE_ROLLBACK_FAILED");
      return {
        status: "failed",
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #persistTrafficFilterInSession(
    session: ConsoleSession,
    input: {
      interfaceName: string;
      direction: TrafficFilterDirection;
      aclNumber: number;
      expectedExists: boolean;
    },
  ): Promise<InterfaceTrafficFilterPersistenceResult> {
    const before = await this.#readSavedTrafficFilterInSession(
      session,
      input,
    );
    const outputParts: string[] = [];
    try {
      outputParts.push(await this.#saveInSession(session));
      const after = await this.#readSavedTrafficFilterInSession(
        session,
        input,
      );
      const desiredAcl = input.expectedExists ? input.aclNumber : null;
      if (after.aclNumber !== desiredAcl) {
        return {
          status: "verification_failed",
          before,
          after,
          output: outputParts.join(""),
          error: {
            code: "CONFIGURATION_SAVE_VERIFY_FAILED",
            message: "Saved interface traffic-filter configuration did not verify.",
            details: { expectedAclNumber: desiredAcl, observed: after },
          },
        };
      }
      return {
        status: "verified",
        before,
        after,
        output: outputParts.join(""),
      };
    } catch (error) {
      const appError = asConsoleAppError(error, "CONFIGURATION_SAVE_FAILED");
      return {
        status: "failed",
        before,
        after: null,
        output: outputParts.join(""),
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      };
    }
  }

  async #readCurrentConfigurationText(
    session: ConsoleSession,
  ): Promise<{ prompt: string; output: string }> {
    const command = "display current-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return {
      prompt: result.prompt,
      output: cleanCommandOutput(result.text, command),
    };
  }

  async #readSavedConfigurationText(
    session: ConsoleSession,
  ): Promise<{ prompt: string; output: string }> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return {
      prompt: result.prompt,
      output: cleanCommandOutput(result.text, command),
    };
  }

  async #readOspfConfigurationInSession(
    session: ConsoleSession,
  ): Promise<OspfConfigurationObservation> {
    const command = "display current-configuration configuration ospf";
    const result = await session.exchange(`${command}\r\n`, 20_000);
    const output = cleanCommandOutput(result.text, command);
    if (!WRONG_PARAMETER_ERROR_PATTERN.test(output)) {
      return parseOspfConfiguration(output, result.prompt);
    }

    const briefCommand = "display ospf brief";
    const brief = await session.exchange(`${briefCommand}\r\n`, 20_000);
    const briefOutput = cleanCommandOutput(brief.text, briefCommand);
    if (CLI_ERROR_PATTERN.test(briefOutput)) {
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The device rejected the OSPF absence cross-check command.",
        {
          configurationOutputExcerpt: output.slice(0, 2000),
          briefOutputExcerpt: briefOutput.slice(0, 2000),
          prompt: brief.prompt,
        },
      );
    }
    if (briefOutput.trim() !== "") {
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The OSPF configuration command failed, but the OSPF brief is not empty.",
        {
          configurationOutputExcerpt: output.slice(0, 2000),
          briefOutputExcerpt: briefOutput.slice(0, 2000),
          prompt: brief.prompt,
        },
      );
    }
    return {
      processIds: [],
      networks: [],
      areas: [],
      prompt: brief.prompt,
      output: `${output}\n${briefOutput}`,
    };
  }

  async #readSavedOspfConfigurationInSession(
    session: ConsoleSession,
  ): Promise<OspfConfigurationObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedOspfConfiguration(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readOspfNetworkInSession(
    session: ConsoleSession,
    target: OspfNetworkTarget,
  ): Promise<OspfNetworkObservation> {
    const configuration = await this.#readOspfConfigurationInSession(session);
    return ospfNetworkObservation(configuration, target);
  }

  async #readSavedOspfNetworkInSession(
    session: ConsoleSession,
    target: OspfNetworkTarget,
  ): Promise<OspfNetworkObservation> {
    const configuration =
      await this.#readSavedOspfConfigurationInSession(session);
    return ospfNetworkObservation(configuration, target);
  }

  async #readStpBriefInSession(
    session: ConsoleSession,
  ): Promise<StpBriefObservation> {
    const command = "display stp brief";
    const result = await session.exchange(`${command}\r\n`, 20_000);
    return parseStpBrief(cleanCommandOutput(result.text, command));
  }

  async #readStpPriorityInSession(
    session: ConsoleSession,
  ): Promise<StpPriorityObservation> {
    const command = "display current-configuration | include stp";
    const result = await session.exchange(`${command}\r\n`, 20_000);
    const configuration = parseStpPriorityConfiguration(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
    const brief = await this.#readStpBriefInSession(session);
    return {
      ...configuration,
      brief,
    };
  }

  async #readSavedStpPriorityInSession(
    session: ConsoleSession,
  ): Promise<StpPriorityObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedStpPriorityConfiguration(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readDhcpPoolInSession(
    session: ConsoleSession,
    poolName: string,
  ): Promise<DhcpPoolObservation> {
    const command = "display current-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseDhcpPoolConfiguration(
      poolName,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readSavedDhcpPoolInSession(
    session: ConsoleSession,
    poolName: string,
  ): Promise<DhcpPoolObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedDhcpPoolConfiguration(
      poolName,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readDhcpPoolUsageInSession(
    session: ConsoleSession,
    poolName: string,
  ): Promise<DhcpPoolUsageObservation> {
    const command = "display ip pool";
    const result = await session.exchange(`${command}\r\n`, 20_000);
    return parseDhcpPoolUsage(
      poolName,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readCapwapSourceInSession(
    session: ConsoleSession,
  ): Promise<CapwapSourceObservation> {
    const command =
      "display current-configuration | include capwap source interface";
    const result = await session.exchange(`${command}\r\n`, 20_000);
    return parseCapwapSourceConfiguration(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readSavedCapwapSourceInSession(
    session: ConsoleSession,
  ): Promise<CapwapSourceObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedCapwapSourceConfiguration(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readWlanServiceInSession(
    session: ConsoleSession,
    input: {
      profileName: string;
      apGroup: string;
      wlanId: number;
      radio: 0 | 1 | "all";
    },
  ): Promise<WlanServiceObservation> {
    const command = "display current-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseWlanServiceConfiguration(
      input.profileName,
      input.apGroup,
      input.wlanId,
      input.radio,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readSavedWlanServiceInSession(
    session: ConsoleSession,
    input: {
      profileName: string;
      apGroup: string;
      wlanId: number;
      radio: 0 | 1 | "all";
    },
  ): Promise<WlanServiceObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedWlanServiceConfiguration(
      input.profileName,
      input.apGroup,
      input.wlanId,
      input.radio,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readWlanApRegistrationInSession(
    session: ConsoleSession,
    apId: number,
  ): Promise<WlanApConfigObservation> {
    const command = "display current-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseWlanApRegistrationConfiguration(
      apId,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readWlanApRegistryInSession(
    session: ConsoleSession,
  ): Promise<WlanApConfigObservation[]> {
    const command = "display current-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseWlanApRegistryConfiguration(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readSavedWlanApRegistrationInSession(
    session: ConsoleSession,
    apId: number,
  ): Promise<WlanApConfigObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedWlanApRegistrationConfiguration(
      apId,
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readSavedWlanApRegistryInSession(
    session: ConsoleSession,
  ): Promise<WlanApConfigObservation[]> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedWlanApRegistryConfiguration(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readWlanApGroupsInSession(
    session: ConsoleSession,
  ): Promise<WlanApGroupObservation> {
    const command = "display current-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseWlanApGroups(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #readSavedWlanApGroupsInSession(
    session: ConsoleSession,
  ): Promise<WlanApGroupObservation> {
    const command = "display saved-configuration";
    const result = await session.exchange(`${command}\r\n`, 30_000);
    return parseSavedWlanApGroups(
      cleanCommandOutput(result.text, command),
      result.prompt,
    );
  }

  async #createWlanServiceProfilesInSession(
    session: ConsoleSession,
    identity: {
      profileName: string;
      apGroup: string;
      wlanId: number;
      radio: 0 | 1 | "all";
    },
    ssid: string,
    serviceVlanId: number,
    forwardMode: "direct-forward" | "tunnel",
    securityMode: "wpa2-psk-aes" | "open",
    passphrase: string | null,
    encryptedPassphrase: boolean,
    apGroupName: string,
  ): Promise<string[]> {
    const outputParts: string[] = [];
    const prompt = /^\[[^\]]+\]$/;
    outputParts.push(
      await this.#sendChecked(session, "wlan\r\n", 10_000, prompt),
    );
    outputParts.push(
      await this.#sendChecked(
        session,
        `security-profile name ${identity.profileName}\r\n`,
        10_000,
        prompt,
      ),
    );
    const securityCommand =
      securityMode === "open"
        ? "security open"
        : `security wpa2 psk pass-phrase ${encryptedPassphrase ? "cipher " : ""}${passphrase} aes`;
    outputParts.push(
      await this.#sendChecked(
        session,
        `${securityCommand}\r\n`,
        10_000,
        prompt,
      ),
    );
    outputParts.push(
      await this.#sendChecked(session, "quit\r\n", 10_000, prompt),
    );
    outputParts.push(
      await this.#sendChecked(
        session,
        `ssid-profile name ${identity.profileName}\r\n`,
        10_000,
        prompt,
      ),
    );
    outputParts.push(
      await this.#sendChecked(
        session,
        `ssid ${ssid}\r\n`,
        10_000,
        prompt,
      ),
    );
    outputParts.push(
      await this.#sendChecked(session, "quit\r\n", 10_000, prompt),
    );
    outputParts.push(
      await this.#sendChecked(
        session,
        `vap-profile name ${identity.profileName}\r\n`,
        10_000,
        prompt,
      ),
    );
    outputParts.push(
      await this.#sendChecked(
        session,
        `forward-mode ${forwardMode}\r\n`,
        10_000,
        prompt,
      ),
    );
    outputParts.push(
      await this.#sendChecked(
        session,
        `service-vlan vlan-id ${serviceVlanId}\r\n`,
        10_000,
        prompt,
      ),
    );
    outputParts.push(
      await this.#sendChecked(
        session,
        `ssid-profile ${identity.profileName}\r\n`,
        10_000,
        prompt,
      ),
    );
    outputParts.push(
      await this.#sendChecked(
        session,
        `security-profile ${identity.profileName}\r\n`,
        10_000,
        prompt,
      ),
    );
    outputParts.push(
      await this.#sendChecked(session, "quit\r\n", 10_000, prompt),
    );
    outputParts.push(
      await this.#sendChecked(
        session,
        `ap-group name ${apGroupName}\r\n`,
        10_000,
        prompt,
      ),
    );
    outputParts.push(
      await this.#sendChecked(
        session,
        `vap-profile ${identity.profileName} wlan ${identity.wlanId} radio ${identity.radio}\r\n`,
        10_000,
        prompt,
      ),
    );
    outputParts.push(
      await this.#sendChecked(session, "quit\r\n", 10_000, prompt),
    );
    outputParts.push(
      await this.#sendChecked(session, "quit\r\n", 10_000, prompt),
    );
    return outputParts;
  }

  async #removeWlanServiceProfilesInSession(
    session: ConsoleSession,
    identity: {
      profileName: string;
      apGroup: string;
      wlanId: number;
      radio: 0 | 1 | "all";
    },
    preserveApGroup: boolean,
    current: Pick<
      WlanServiceObservation,
      | "apGroupExists"
      | "securityProfileExists"
      | "ssidProfileExists"
      | "vapProfileExists"
      | "bindingExists"
    >,
  ): Promise<string[]> {
    const outputParts: string[] = [];
    const prompt = /^\[[^\]]+\]$/;
    outputParts.push(
      await this.#sendChecked(session, "wlan\r\n", 10_000, prompt),
    );
    if (current.apGroupExists) {
      outputParts.push(
        await this.#sendChecked(
          session,
          `ap-group name ${identity.apGroup}\r\n`,
          10_000,
          prompt,
        ),
      );
      if (current.bindingExists) {
        outputParts.push(
          await this.#sendCheckedWithConfirmation(
            session,
            `undo vap-profile ${identity.profileName} wlan ${identity.wlanId} radio ${identity.radio}\r`,
            10_000,
            prompt,
          ),
        );
      }
      outputParts.push(
        await this.#sendChecked(session, "quit\r\n", 10_000, prompt),
      );
      if (!preserveApGroup) {
        outputParts.push(
          await this.#sendCheckedWithConfirmation(
            session,
            `undo ap-group name ${identity.apGroup}\r`,
            10_000,
            prompt,
          ),
        );
      }
    }
    if (current.vapProfileExists) {
      outputParts.push(
        await this.#sendCheckedWithConfirmation(
          session,
          `undo vap-profile name ${identity.profileName}\r`,
          10_000,
          prompt,
        ),
      );
    }
    if (current.ssidProfileExists) {
      outputParts.push(
        await this.#sendCheckedWithConfirmation(
          session,
          `undo ssid-profile name ${identity.profileName}\r`,
          10_000,
          prompt,
        ),
      );
    }
    if (current.securityProfileExists) {
      outputParts.push(
        await this.#sendCheckedWithConfirmation(
          session,
          `undo security-profile name ${identity.profileName}\r`,
          10_000,
          prompt,
        ),
      );
    }
    outputParts.push(
      await this.#sendChecked(session, "quit\r\n", 10_000, prompt),
    );
    return outputParts;
  }

  async #createDhcpPoolInSession(
    session: ConsoleSession,
    pool: DhcpPoolDefinition,
  ): Promise<string[]> {
    const outputParts: string[] = [];
    outputParts.push(
      await this.#sendChecked(
        session,
        `ip pool ${pool.poolName}\r\n`,
        10_000,
        /^\[[^\]]+\]$/,
      ),
    );
    outputParts.push(
      await this.#sendChecked(
        session,
        `network ${pool.network} mask ${pool.subnetMask}\r\n`,
        10_000,
        /^\[[^\]]+\]$/,
      ),
    );
    if (pool.gateway !== null) {
      outputParts.push(
        await this.#sendChecked(
          session,
          `gateway-list ${pool.gateway}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
    }
    if (pool.dnsList.length > 0) {
      outputParts.push(
        await this.#sendChecked(
          session,
          `dns-list ${pool.dnsList.join(" ")}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
    }
    const option43IpList = pool.option43IpList ?? [];
    if (option43IpList.length > 0) {
      outputParts.push(
        await this.#sendChecked(
          session,
          `option 43 sub-option 2 ip-address ${option43IpList.join(" ")}\r\n`,
          10_000,
          /^\[[^\]]+\]$/,
        ),
      );
    }
    outputParts.push(
      await this.#sendChecked(session, "quit\r\n", 10_000, /^\[[^\]]+\]$/),
    );
    return outputParts;
  }

  async #removeDhcpPoolInSession(
    session: ConsoleSession,
    poolName: string,
  ): Promise<string[]> {
    return [
      await this.#sendCheckedWithConfirmation(
        session,
        `undo ip pool ${poolName}\r`,
        10_000,
        /^\[[^\]]+\]$/,
      ),
    ];
  }

  async #setDhcpEnabledInSession(
    session: ConsoleSession,
    enabled: boolean,
  ): Promise<string> {
    const command = enabled ? "dhcp enable" : "undo dhcp enable";
    return enabled
      ? this.#sendChecked(session, `${command}\r\n`, 10_000, /^\[[^\]]+\]$/)
      : this.#sendCheckedWithConfirmation(
          session,
          `${command}\r`,
          10_000,
          /^\[[^\]]+\]$/,
        );
  }

  async #sendCheckedWithConfirmation(
    session: ConsoleSession,
    command: string,
    timeoutMs: number,
    expectedPrompt: RegExp,
  ): Promise<string> {
    const result = await session.exchangeWithResponses(command, timeoutMs, [
      {
        pattern: /\(y\/n\)(?:\[[yn]\])?:?/i,
        response: "y\r",
        maxMatches: 2,
      },
      {
        pattern: /(?:Continue|Are you sure).*?\[Y\/N\]\s*:?/i,
        response: "Y\r",
        maxMatches: 2,
      },
    ]);
    const displayCommand = command.trimEnd();
    const output = cleanCommandOutput(result.text, displayCommand);
    if (CLI_ERROR_PATTERN.test(output)) {
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The device rejected a fixed configuration command requiring confirmation.",
        {
          command: displayCommand,
          outputExcerpt: output.slice(0, 2000),
          prompt: result.prompt,
        },
      );
    }
    if (!expectedPrompt.test(result.prompt)) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        "The device did not reach the prompt required by the fixed command sequence.",
        {
          command: displayCommand,
          expectedPrompt: expectedPrompt.source,
          observedPrompt: result.prompt,
        },
      );
    }
    return result.text;
  }

  async #returnToUserViewBestEffort(
    session: ConsoleSession,
  ): Promise<void> {
    try {
      await this.#sendChecked(
        session,
        "return\r",
        5_000,
        /^<[^>]+>$/,
      );
    } catch {
      // Preserve the original rollback error; the next session also normalizes view.
    }
  }

  async #readSaveStatusInSession(
    session: ConsoleSession,
  ): Promise<SaveStatusObservation> {
    const currentCommand = "display current-configuration";
    const current = await session.exchange(`${currentCommand}\r\n`, 30_000);
    const currentOutput = cleanCommandOutput(current.text, currentCommand);
    if (CLI_ERROR_PATTERN.test(currentOutput)) {
      throw new AppError(
        "VIEW_UNSUPPORTED",
        "The device rejected the current-configuration readback command.",
        { outputExcerpt: currentOutput.slice(0, 2000) },
      );
    }
    const savedCommand = "display saved-configuration";
    const saved = await session.exchange(`${savedCommand}\r\n`, 30_000);
    const savedOutput = cleanCommandOutput(saved.text, savedCommand);
    if (
      !isSavedConfigurationFileMissing(savedOutput) &&
      CLI_ERROR_PATTERN.test(savedOutput)
    ) {
      throw new AppError(
        "VIEW_UNSUPPORTED",
        "The device rejected the saved-configuration readback command.",
        { outputExcerpt: savedOutput.slice(0, 2000) },
      );
    }
    return parseSaveStatus(currentOutput, savedOutput);
  }

  async #saveInSession(session: ConsoleSession): Promise<string> {
    return (await this.#saveInSessionDetailed(session)).output;
  }

  async #saveInSessionDetailed(
    session: ConsoleSession,
  ): Promise<{ output: string; attempts: number }> {
    const startedAt = Date.now();
    for (let attempt = 0; attempt <= this.#saveRetryCount; attempt += 1) {
      const save = await session.exchangeWithResponses(
        "save\r",
        60_000,
        [
          {
            pattern: /\(y\/n\)(?:\[[yn]\])?:?/i,
            response: "y\r",
            maxMatches: 2,
          },
          {
            pattern: /Are you sure.*?\[\s*Y\s*\/\s*N\s*\]\s*:?/i,
            response: "Y\r",
            maxMatches: 2,
          },
          {
            pattern: /Please input the file name.*?\[[^\]]+\]:/i,
            response: "\r",
            maxMatches: 2,
          },
        ],
      );
      const output = cleanCommandOutput(save.text, "save");
      if (/^\s*Error:\s*System is busy\b/im.test(output)) {
        if (attempt < this.#saveRetryCount) {
          const elapsedMs = Date.now() - startedAt;
          const remainingMs = this.#saveRetryMaxElapsedMs - elapsedMs;
          if (remainingMs <= 0) {
            throw new AppError(
              "CONFIGURATION_SAVE_FAILED",
              "The device remained busy after the bounded save retry window.",
              {
                command: "save",
                reason: "system_busy",
                systemBusy: true,
                attempts: attempt + 1,
                retryCount: this.#saveRetryCount,
                retryDelayMs: this.#saveRetryDelayMs,
                retryMaxDelayMs: this.#saveRetryMaxDelayMs,
                retryMaxElapsedMs: this.#saveRetryMaxElapsedMs,
                elapsedMs,
                outputExcerpt: output.slice(0, 2000),
                prompt: save.prompt,
              },
            );
          }
          const exponentialDelay = Math.min(
            this.#saveRetryMaxDelayMs,
            this.#saveRetryDelayMs * 2 ** attempt,
          );
          const delayMs = Math.max(
            0,
            Math.min(exponentialDelay, remainingMs),
          );
          if (delayMs > 0) {
            await new Promise<void>((resolve) => {
              setTimeout(resolve, delayMs);
            });
          }
          continue;
        }
        throw new AppError(
          "CONFIGURATION_SAVE_FAILED",
          "The device remained busy after bounded save retries.",
          {
            command: "save",
            reason: "system_busy",
            systemBusy: true,
            attempts: attempt + 1,
            retryCount: this.#saveRetryCount,
            retryDelayMs: this.#saveRetryDelayMs,
            retryMaxDelayMs: this.#saveRetryMaxDelayMs,
            retryMaxElapsedMs: this.#saveRetryMaxElapsedMs,
            elapsedMs: Date.now() - startedAt,
            outputExcerpt: output.slice(0, 2000),
            prompt: save.prompt,
          },
        );
      }
      if (CLI_ERROR_PATTERN.test(output)) {
        throw new AppError(
          "CONFIGURATION_SAVE_FAILED",
          "The device rejected the fixed configuration save command.",
          {
            command: "save",
            outputExcerpt: output.slice(0, 2000),
            prompt: save.prompt,
          },
        );
      }
      const canceled = /\b(?:cancel(?:led|ed)?|abort(?:ed)?)\b/i.test(output);
      const succeeded = /\b(?:success|successful(?:ly)?)\b/i.test(output);
      if (canceled || !succeeded) {
        throw new AppError(
          "CONFIGURATION_SAVE_FAILED",
          canceled
            ? "The fixed configuration save interaction was canceled."
            : "The fixed configuration save did not report success.",
          {
            command: "save",
            reason: canceled ? "canceled" : "success_not_reported",
            outputExcerpt: output.slice(0, 2000),
            prompt: save.prompt,
          },
        );
      }
      return { output: save.text, attempts: attempt + 1 };
    }
    throw new AppError(
      "CONFIGURATION_SAVE_FAILED",
      "The fixed configuration save retry loop terminated unexpectedly.",
      {
        command: "save",
        retryCount: this.#saveRetryCount,
        retryDelayMs: this.#saveRetryDelayMs,
        retryMaxDelayMs: this.#saveRetryMaxDelayMs,
        retryMaxElapsedMs: this.#saveRetryMaxElapsedMs,
      },
    );
  }

  async #readOptionalCommand(
    session: ConsoleSession,
    command: string,
  ): Promise<{ prompt: string; output: string } | null> {
    const result = await session.exchange(`${command}\r\n`, 20_000);
    const output = cleanCommandOutput(result.text, command);
    if (CLI_ERROR_PATTERN.test(output)) {
      return null;
    }
    return {
      prompt: result.prompt,
      output,
    };
  }

  async #sendChecked(
    session: ConsoleSession,
    command: string,
    timeoutMs: number,
    expectedPrompt: RegExp,
  ): Promise<string> {
    const result = await session.exchange(command, timeoutMs);
    const displayCommand = command.trimEnd();
    const output = cleanCommandOutput(result.text, displayCommand);
    if (CLI_ERROR_PATTERN.test(output)) {
      throw new AppError(
        "CLI_COMMAND_REJECTED",
        "The device rejected a fixed configuration command.",
        {
          command: displayCommand,
          outputExcerpt: output.slice(0, 2000),
          prompt: result.prompt,
        },
      );
    }
    if (!expectedPrompt.test(result.prompt)) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        "The device did not reach the prompt required by the fixed command sequence.",
        {
          command: displayCommand,
          expectedPrompt: expectedPrompt.source,
          observedPrompt: result.prompt,
        },
      );
    }
    return result.text;
  }
}

function assertVrid(vrid: number): void {
  if (!Number.isInteger(vrid) || vrid < 1 || vrid > 255) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "VRRP group ID must be an integer from 1 through 255.",
    );
  }
}

function assertVrrpRequest(
  input:
    | {
        operation: "create";
        vlanId: number;
        vrid: number;
        virtualIp: string;
        priority: number | null;
      }
    | {
        operation: "remove";
        vlanId: number;
        vrid: number;
      },
): void {
  assertVlanId(input.vlanId);
  assertVrid(input.vrid);
  if (input.operation === "create") {
    const addressError = validateUnicastIpv4Address(input.virtualIp);
    if (addressError) {
      throw new AppError("INVALID_ARGUMENT", addressError, {
        virtualIp: input.virtualIp,
      });
    }
    if (
      input.priority !== null &&
      (!Number.isInteger(input.priority) ||
        input.priority < 1 ||
        input.priority > 254)
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "VRRP priority must be an integer from 1 through 254.",
      );
    }
  }
}

function assertVrrpRestore(
  restore: Pick<
    VrrpGroupObservation,
    "exists" | "virtualIp" | "priority" | "explicitPriority"
  >,
): void {
  if (
    typeof restore.exists !== "boolean" ||
    typeof restore.explicitPriority !== "boolean" ||
    !Number.isInteger(restore.priority) ||
    restore.priority < 1 ||
    restore.priority > 254
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "VRRP rollback state is invalid.",
      { restore },
    );
  }
  if (restore.exists) {
    const addressError = validateUnicastIpv4Address(restore.virtualIp ?? "");
    if (addressError) {
      throw new AppError("INVALID_ARGUMENT", addressError, {
        virtualIp: restore.virtualIp,
      });
    }
  }
}

function assertVrrpExpectedState(input: {
  expectedExists: boolean;
  expectedVirtualIp: string | null;
  expectedPriority: number;
  expectedExplicitPriority: boolean;
}): void {
  if (
    typeof input.expectedExists !== "boolean" ||
    typeof input.expectedExplicitPriority !== "boolean" ||
    !Number.isInteger(input.expectedPriority) ||
    input.expectedPriority < 1 ||
    input.expectedPriority > 254
  ) {
    throw new AppError("INVALID_ARGUMENT", "Expected VRRP state is invalid.");
  }
  if (
    input.expectedExists &&
    validateUnicastIpv4Address(input.expectedVirtualIp ?? "") !== null
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Expected VRRP virtual IP is invalid.",
    );
  }
}

function vrrpGroupMatchesRequest(
  observation: VrrpGroupObservation | null,
  virtualIp: string,
  priority: number,
  explicitPriority: boolean,
): boolean {
  return (
    observation !== null &&
    observation.exists &&
    observation.virtualIp === virtualIp &&
    observation.priority === priority &&
    observation.explicitPriority === explicitPriority
  );
}

function vrrpGroupMatchesRestore(
  observation: VrrpGroupObservation | null,
  restore: Pick<
    VrrpGroupObservation,
    "exists" | "virtualIp" | "priority" | "explicitPriority"
  >,
): boolean {
  if (observation === null || observation.exists !== restore.exists) {
    return false;
  }
  if (!restore.exists) {
    return true;
  }
  return (
    observation.virtualIp === restore.virtualIp &&
    observation.priority === restore.priority &&
    observation.explicitPriority === restore.explicitPriority
  );
}

function projectVrrpGroup(observation: VrrpGroupObservation | null) {
  if (observation === null) {
    return null;
  }
  return {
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

function assertOspfAreaAuthRequest(
  input:
    | {
        operation: "set";
        processId: number;
        areaId: string;
        mode: "md5" | "hmac-md5" | "simple";
        keyId: number | null;
        password: string;
      }
    | {
        operation: "remove";
        processId: number;
        areaId: string;
      },
): void {
  assertOspfAreaAuthTarget(input.processId, input.areaId);
  if (input.operation === "set") {
    if (!["md5", "hmac-md5", "simple"].includes(input.mode)) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "OSPF authentication mode is invalid.",
      );
    }
    if (
      (input.mode === "md5" || input.mode === "hmac-md5") &&
      (!Number.isInteger(input.keyId) ||
        (input.keyId as number) < 1 ||
        (input.keyId as number) > 255)
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "OSPF authentication key ID must be an integer from 1 through 255.",
      );
    }
    if (input.mode === "simple" && input.keyId !== null) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "OSPF simple authentication must not use a key ID.",
      );
    }
    if (!/^[!-~]{1,64}$/.test(input.password)) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "OSPF authentication password must be 1 through 64 visible ASCII characters.",
      );
    }
  }
}

function assertOspfAreaAuthTarget(processId: number, areaId: string): void {
  if (
    !Number.isInteger(processId) ||
    processId < 1 ||
    processId > 65535 ||
    normalizeOspfAreaIdFromDevice(areaId) !== areaId
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "OSPF process ID or area ID is invalid.",
      { processId, areaId },
    );
  }
}

function assertOspfAreaAuthObservation(
  observation: OspfAreaAuthObservation,
): void {
  if (
    !Number.isInteger(observation.processId) ||
    normalizeOspfAreaIdFromDevice(observation.areaId) !== observation.areaId ||
    !["md5", "hmac-md5", "simple"].includes(observation.authMode ?? "") ||
    (observation.authMode === "simple"
      ? observation.keyId !== null
      : !Number.isInteger(observation.keyId) ||
        (observation.keyId as number) < 1 ||
        (observation.keyId as number) > 255) ||
    observation.hasCipher !== true ||
    observation.cipher === null
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "OSPF authentication observation is invalid.",
    );
  }
}

function findOspfAreaAuth(
  configuration: OspfConfigurationObservation,
  processId: number,
  areaId: string,
): OspfAreaAuthObservation | null {
  return (
    configuration.areas.find(
      (area) =>
        area.processId === processId &&
        area.areaId === areaId &&
        area.authMode !== null &&
        area.hasCipher,
    ) ?? null
  );
}

function ospfAreaAuthMatchesCreate(
  observation: OspfAreaAuthObservation | null,
  mode: "md5" | "hmac-md5" | "simple",
  keyId: number | null,
): boolean {
  return (
    observation !== null &&
    observation.authMode === mode &&
    observation.keyId === keyId &&
    observation.hasCipher === true
  );
}

function ospfAreaAuthMatchesRestore(
  observation: OspfAreaAuthObservation | null,
  restore: OspfAreaAuthObservation | null,
): boolean {
  if (restore === null) {
    return observation === null;
  }
  return (
    observation !== null &&
    observation.authMode === restore.authMode &&
    observation.keyId === restore.keyId &&
    observation.hasCipher === true
  );
}

function projectOspfAreaAuth(observation: OspfAreaAuthObservation) {
  return {
    processId: observation.processId,
    areaId: observation.areaId,
    authMode: observation.authMode,
    keyId: observation.keyId,
    hasCipher: observation.hasCipher,
  };
}

function ospfAreaAuthCommand(
  mode: "md5" | "hmac-md5" | "simple",
  keyId: number | null,
  secret: string,
): string {
  return mode === "simple"
    ? `authentication-mode simple cipher ${secret}`
    : `authentication-mode ${mode} ${keyId} cipher ${secret}`;
}

function normalizeOspfAreaIdFromDevice(areaId: string): string | null {
  return normalizeOspfAreaId(areaId);
}

function sanitizeOspfAuthText(
  text: string,
  password: string | null | undefined,
): string {
  return !password ? text : text.split(password).join("[REDACTED]");
}

function sanitizedConsoleError(
  error: unknown,
  fallbackCode: AppError["code"],
  password: string | null | undefined,
) {
  const appError =
    error instanceof AppError
      ? error
      : new AppError(
          fallbackCode,
          error instanceof Error ? error.message : String(error),
        );
  return {
    code: appError.code,
    message: sanitizeOspfAuthText(appError.message, password),
    details: sanitizeOspfAuthValue(appError.details, password),
  };
}

function sanitizeOspfAuthValue(
  value: unknown,
  password: string | null | undefined,
): Record<string, unknown> {
  if (!password) {
    return value !== null && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  }
  const sanitized = sanitizeOspfAuthText(
    JSON.stringify(value ?? {}),
    password,
  );
  return JSON.parse(sanitized) as Record<string, unknown>;
}

function assertVlanId(vlanId: number): void {
  if (!Number.isInteger(vlanId) || vlanId < 2 || vlanId > 4094) {
    throw new AppError("INVALID_ARGUMENT", "VLAN ID must be an integer from 2 through 4094.");
  }
}

function assertPortVlanId(vlanId: number): void {
  if (!Number.isInteger(vlanId) || vlanId < 1 || vlanId > 4094) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Access-port VLAN ID must be an integer from 1 through 4094.",
    );
  }
}

function assertPortIsolationGroupId(groupId: number): void {
  if (!Number.isInteger(groupId) || groupId < 1 || groupId > 64) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Port-isolation group ID must be an integer from 1 through 64.",
      { groupId },
    );
  }
}

function assertStpPriority(priority: number): void {
  if (
    !Number.isInteger(priority) ||
    priority < 0 ||
    priority > 61440 ||
    priority % 4096 !== 0
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "STP bridge priority must be a multiple of 4096 from 0 through 61440.",
    );
  }
}

function stpPriorityMatches(
  observation: StpPriorityObservation,
  expectedPriority: number,
): boolean {
  return (
    observation.priority === expectedPriority &&
    observation.explicitPriority === (expectedPriority !== 32768)
  );
}

function stpPriorityMatchesRestore(
  observation: StpPriorityObservation,
  restore: Pick<StpPriorityObservation, "priority" | "explicitPriority">,
): boolean {
  return (
    observation.priority === restore.priority &&
    observation.explicitPriority === restore.explicitPriority
  );
}

function summarizeStpPriority(observation: StpPriorityObservation) {
  return {
    priority: observation.priority,
    explicitPriority: observation.explicitPriority,
    brief: observation.brief,
  };
}

function summarizeCapwapSource(observation: CapwapSourceObservation) {
  return {
    exists: observation.exists,
    vlanId: observation.vlanId,
  };
}

function capwapSourceMatches(
  observation: CapwapSourceObservation,
  expectedVlanId: number | null,
): boolean {
  return expectedVlanId === null
    ? !observation.exists && observation.vlanId === null
    : observation.exists && observation.vlanId === expectedVlanId;
}

function assertWlanServiceIdentity(input: {
  profileName: string;
  apGroup: string;
  wlanId: number;
  radio: 0 | 1 | "all";
}): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(input.profileName)) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN profileName must be 1..32 ASCII letters, digits, dots, underscores, or hyphens and start with a letter or digit.",
    );
  }
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(input.apGroup) ||
    input.apGroup.toLowerCase() === "default"
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN apGroup must be 1..32 safe ASCII characters and must not be default.",
    );
  }
  if (!Number.isInteger(input.wlanId) || input.wlanId < 1 || input.wlanId > 16) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN ID must be an integer from 1 through 16.",
    );
  }
  if (input.radio !== 0 && input.radio !== 1 && input.radio !== "all") {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN radio must be 0, 1, or all.",
    );
  }
}

function assertWlanApId(apId: number): void {
  if (!Number.isInteger(apId) || apId < 0 || apId > 8191) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN AP ID must be an integer from 0 through 8191.",
    );
  }
}

function assertWlanApMac(value: string): void {
  const normalized = normalizeMacAddress(value);
  if (
    !/^(?:[0-9A-Fa-f]{4}(?:[-:][0-9A-Fa-f]{4}){2}|[0-9A-Fa-f]{2}(?:[-:][0-9A-Fa-f]{2}){5})$/.test(
      value,
    ) ||
    normalized === null ||
    normalized === "000000000000" ||
    normalized === "FFFFFFFFFFFF" ||
    (Number.parseInt(normalized.slice(0, 2), 16) & 1) === 1
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN AP MAC must be a non-zero, non-broadcast unicast address.",
    );
  }
}

function assertWlanApName(value: string, field: "apName" | "apGroup"): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(value)) {
    throw new AppError(
      "INVALID_ARGUMENT",
      `WLAN ${field} must be 1..32 safe ASCII characters.`,
    );
  }
}

function assertWlanApRegistrationCreateInput(input: {
  apMac: string;
  apName: string;
  apGroup: string;
}): void {
  assertWlanApMac(input.apMac);
  assertWlanApName(input.apName, "apName");
  if (input.apGroup.toLowerCase() === "default") {
    throw new AppError(
      "INVALID_ARGUMENT",
      "The reserved default WLAN AP group cannot be the target of registration.",
    );
  }
  assertWlanApName(input.apGroup, "apGroup");
}

function wlanApMatchesExpected(
  observation: WlanApConfigObservation | null,
  expected: Pick<
    WlanApConfigObservation,
    "exists" | "macAddress" | "name" | "group"
  >,
): boolean {
  if (observation === null || observation.exists !== expected.exists) {
    return false;
  }
  if (!expected.exists) {
    return (
      observation.macAddress === null &&
      observation.name === null &&
      observation.group === null
    );
  }
  return (
    normalizeMacAddress(observation.macAddress) ===
      normalizeMacAddress(expected.macAddress) &&
    observation.name === expected.name &&
    observation.group === expected.group
  );
}

function summarizeWlanApConfig(observation: WlanApConfigObservation) {
  return {
    apId: observation.apId,
    exists: observation.exists,
    macAddress: observation.macAddress,
    name: observation.name,
    group: observation.group,
  };
}

function assertWlanServiceCreateInput(input: {
  ssid: string;
  serviceVlanId: number;
  forwardMode: "direct-forward" | "tunnel";
  securityMode: "wpa2-psk-aes" | "open";
  passphrase: string | null;
}): void {
  assertVlanId(input.serviceVlanId);
  if (!/^[\x21-\x7e]{1,32}$/.test(input.ssid)) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN SSID must be 1..32 visible ASCII characters without whitespace.",
    );
  }
  if (
    input.forwardMode !== "direct-forward" &&
    input.forwardMode !== "tunnel"
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN forwardMode must be direct-forward or tunnel.",
    );
  }
  if (
    input.securityMode !== "wpa2-psk-aes" &&
    input.securityMode !== "open"
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "WLAN securityMode must be wpa2-psk-aes or open.",
    );
  }
  if (input.securityMode === "wpa2-psk-aes") {
    if (
      input.passphrase === null ||
      !/^[\x21-\x7e]{8,63}$/.test(input.passphrase)
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        "WPA2 passphrase must be 8..63 visible ASCII characters without whitespace.",
      );
    }
  } else if (input.passphrase !== null) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Open WLAN security must not include a passphrase.",
    );
  }
}

function wlanServiceMatchesCreate(
  observation: WlanServiceObservation,
  input: {
    ssid: string;
    serviceVlanId: number;
    forwardMode: "direct-forward" | "tunnel";
    securityMode: "wpa2-psk-aes" | "open";
  },
): boolean {
  return (
    observation.apGroupExists &&
    observation.securityProfileExists &&
    observation.ssidProfileExists &&
    observation.vapProfileExists &&
    observation.bindingExists &&
    observation.ssid === input.ssid &&
    observation.serviceVlanId === input.serviceVlanId &&
    observation.forwardMode === input.forwardMode &&
    observation.securityMode === input.securityMode &&
    (input.securityMode === "open" || observation.hasCipher)
  );
}

function wlanServiceMatchesRemoved(
  observation: WlanServiceObservation,
  input: {
    apGroup: string;
  },
): boolean {
  return (
    observation.apGroup === input.apGroup &&
    !observation.apGroupExists &&
    !observation.securityProfileExists &&
    !observation.ssidProfileExists &&
    !observation.vapProfileExists &&
    !observation.bindingExists
  );
}

function expectedWlanServiceAfterApply(input: {
  operation: "create" | "remove";
  ssid?: string;
  serviceVlanId?: number;
  forwardMode?: "direct-forward" | "tunnel";
  securityMode?: "wpa2-psk-aes" | "open";
}) {
  return input.operation === "remove"
    ? {
        apGroupExists: false,
        securityProfileExists: false,
        ssidProfileExists: false,
        vapProfileExists: false,
        bindingExists: false,
      }
    : {
        apGroupExists: true,
        securityProfileExists: true,
        ssidProfileExists: true,
        vapProfileExists: true,
        bindingExists: true,
        ssid: input.ssid,
        serviceVlanId: input.serviceVlanId,
        forwardMode: input.forwardMode,
        securityMode: input.securityMode,
        hasCipher: input.securityMode === "wpa2-psk-aes",
      };
}

function wlanServiceMatchesRestore(
  observation: WlanServiceObservation,
  restore: Pick<
    WlanServiceObservation,
    | "apGroupExists"
    | "securityProfileExists"
    | "ssidProfileExists"
    | "vapProfileExists"
    | "bindingExists"
    | "ssid"
    | "serviceVlanId"
    | "forwardMode"
    | "securityMode"
    | "hasCipher"
    | "cipher"
  >,
): boolean {
  return wlanServiceMatchesExpected(observation, restore);
}

function wlanServiceMatchesExpected(
  observation: WlanServiceObservation,
  expected: Pick<
    WlanServiceObservation,
    | "apGroupExists"
    | "securityProfileExists"
    | "ssidProfileExists"
    | "vapProfileExists"
    | "bindingExists"
    | "ssid"
    | "serviceVlanId"
    | "forwardMode"
    | "securityMode"
    | "hasCipher"
  >,
): boolean {
  return (
    observation.apGroupExists === expected.apGroupExists &&
    observation.securityProfileExists === expected.securityProfileExists &&
    observation.ssidProfileExists === expected.ssidProfileExists &&
    observation.vapProfileExists === expected.vapProfileExists &&
    observation.bindingExists === expected.bindingExists &&
    observation.ssid === expected.ssid &&
    observation.serviceVlanId === expected.serviceVlanId &&
    observation.forwardMode === expected.forwardMode &&
    observation.securityMode === expected.securityMode &&
    observation.hasCipher === expected.hasCipher
  );
}

function summarizeWlanService(observation: WlanServiceObservation) {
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

function summarizeWlanServiceRestore(
  restore: Pick<
    WlanServiceObservation,
    | "apGroupExists"
    | "securityProfileExists"
    | "ssidProfileExists"
    | "vapProfileExists"
    | "bindingExists"
    | "ssid"
    | "serviceVlanId"
    | "forwardMode"
    | "securityMode"
    | "hasCipher"
  >,
) {
  return {
    apGroupExists: restore.apGroupExists,
    securityProfileExists: restore.securityProfileExists,
    ssidProfileExists: restore.ssidProfileExists,
    vapProfileExists: restore.vapProfileExists,
    bindingExists: restore.bindingExists,
    ssid: restore.ssid,
    serviceVlanId: restore.serviceVlanId,
    forwardMode: restore.forwardMode,
    securityMode: restore.securityMode,
    hasCipher: restore.hasCipher,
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

function dhcpPoolDefinitionFromCreateInput(input: {
  poolName: string;
  network: string;
  prefixLength: number;
  subnetMask: string;
  gateway: string;
  dnsList: string[];
  option43IpList?: string[] | undefined;
}): DhcpPoolDefinition {
  return {
    poolName: input.poolName,
    network: input.network,
    prefixLength: input.prefixLength,
    subnetMask: input.subnetMask,
    gateway: input.gateway,
    dnsList: [...new Set(input.dnsList)].sort(),
    option43IpList: [...new Set(input.option43IpList ?? [])].sort(),
  };
}

function assertDhcpPoolDefinition(pool: DhcpPoolDefinition): void {
  assertDhcpPoolName(pool.poolName);
  const networkError = validateIpv4NetworkAddress(
    pool.network,
    pool.prefixLength,
  );
  if (networkError) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "DHCP pool network is invalid.",
      { networkError, pool },
    );
  }
  if (
    !Number.isInteger(pool.prefixLength) ||
    pool.prefixLength < 8 ||
    pool.prefixLength > 30
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "DHCP pool prefixLength must be an integer from 8 through 30.",
      { pool },
    );
  }
  if (pool.subnetMask !== subnetMaskFromPrefix(pool.prefixLength)) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "DHCP pool subnet mask does not match prefixLength.",
      { pool },
    );
  }
  const poolNetwork = ipv4Network(pool.network, pool.prefixLength);
  const gatewayError =
    pool.gateway === null
      ? null
      : validateUnicastIpv4ForPrefix(pool.gateway, pool.prefixLength);
  const gatewayNetwork =
    pool.gateway === null
      ? null
      : ipv4Network(pool.gateway, pool.prefixLength);
  if (
    poolNetwork.networkAddress !== pool.network ||
    gatewayError ||
    (gatewayNetwork !== null &&
      gatewayNetwork.network !== poolNetwork.network)
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "DHCP pool gateway must be a usable host address inside the pool network.",
      { gatewayError, pool },
    );
  }
  if (
    pool.dnsList.length > 2 ||
    new Set(pool.dnsList).size !== pool.dnsList.length ||
    pool.dnsList.some((address) => validateUnicastIpv4Address(address) !== null)
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "DHCP dnsList must contain one or two distinct unicast IPv4 addresses.",
      { pool },
    );
  }
  const option43IpList = pool.option43IpList ?? [];
  if (
    option43IpList.length > 2 ||
    new Set(option43IpList).size !== option43IpList.length ||
    option43IpList.some(
      (address) => validateUnicastIpv4Address(address) !== null,
    )
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "DHCP option43IpList must contain one or two distinct unicast IPv4 addresses.",
      { pool },
    );
  }
}

function assertDhcpPoolCanCreate(
  before: DhcpPoolObservation,
  desired: DhcpPoolDefinition,
): void {
  if (before.exists) {
    throw new AppError(
      "CHANGE_PRECONDITION_FAILED",
      `DHCP pool ${desired.poolName} already exists.`,
      { observed: summarizeDhcpPool(before) },
    );
  }
  const desiredNetwork = ipv4Network(desired.network, desired.prefixLength);
  const overlapping = before.pools.filter((pool) =>
    ipv4NetworksOverlap(
      desiredNetwork,
      ipv4Network(pool.network, pool.prefixLength),
    ),
  );
  if (overlapping.length > 0) {
    throw new AppError(
      "CONFIGURATION_NOT_SAFE",
      "The DHCP pool network overlaps an existing DHCP pool.",
      {
        desired,
        overlappingPools: overlapping,
      },
    );
  }
}

function dhcpObservationMatches(
  observation: DhcpPoolObservation,
  poolName: string,
  expectedPool: DhcpPoolDefinition | null,
  expectedDhcpEnabled: boolean,
): boolean {
  if (
    observation.poolName.toLowerCase() !== poolName.toLowerCase() ||
    observation.dhcpEnabled !== expectedDhcpEnabled
  ) {
    return false;
  }
  const observedPool =
    observation.pools.find(
      (pool) => pool.poolName.toLowerCase() === poolName.toLowerCase(),
    ) ?? null;
  if (expectedPool === null) {
    return observedPool === null;
  }
  return observedPool !== null && dhcpPoolDefinitionsEqual(observedPool, expectedPool);
}

function dhcpPoolDefinitionsEqual(
  left: DhcpPoolDefinition,
  right: DhcpPoolDefinition,
): boolean {
  return (
    left.poolName.toLowerCase() === right.poolName.toLowerCase() &&
    left.network === right.network &&
    left.prefixLength === right.prefixLength &&
    left.subnetMask === right.subnetMask &&
    left.gateway === right.gateway &&
    sameStringSet(left.dnsList, right.dnsList) &&
    sameStringSet(left.option43IpList ?? [], right.option43IpList ?? [])
  );
}

function sameDhcpPoolDefinitions(
  left: DhcpPoolDefinition[],
  right: DhcpPoolDefinition[],
): boolean {
  if (left.length !== right.length) {
    return false;
  }
  const rightByName = new Map(
    right.map((pool) => [pool.poolName.toLowerCase(), pool]),
  );
  return left.every((pool) => {
    const expected = rightByName.get(pool.poolName.toLowerCase());
    return expected !== undefined && dhcpPoolDefinitionsEqual(pool, expected);
  });
}

function sameStringSet(left: string[], right: string[]): boolean {
  const leftSet = [...new Set(left)].sort();
  const rightSet = [...new Set(right)].sort();
  return (
    leftSet.length === rightSet.length &&
    leftSet.every((value, index) => value === rightSet[index])
  );
}

function summarizeDhcpPool(observation: DhcpPoolObservation) {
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

function normalizeTargetVlanIds(vlanIds: number[]): number[] {
  if (
    vlanIds.length === 0 ||
    vlanIds.some(
      (vlanId) => !Number.isInteger(vlanId) || vlanId < 2 || vlanId > 4094,
    )
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Trunk VLAN IDs must contain integers from 2 through 4094.",
    );
  }
  return [...new Set(vlanIds)].sort((left, right) => left - right);
}

function normalizeAllowedVlanIds(vlanIds: number[]): number[] {
  if (
    vlanIds.some(
      (vlanId) => !Number.isInteger(vlanId) || vlanId < 1 || vlanId > 4094,
    )
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Trunk allowed VLAN IDs must contain integers from 1 through 4094.",
    );
  }
  return [...new Set(vlanIds)].sort((left, right) => left - right);
}

function applyTrunkOperation(
  current: number[],
  operation: "add" | "remove",
  vlanIds: number[],
): number[] {
  const values = new Set(current);
  for (const vlanId of vlanIds) {
    if (operation === "add") {
      values.add(vlanId);
    } else {
      values.delete(vlanId);
    }
  }
  return [...values].sort((left, right) => left - right);
}

function sameVlanSet(left: number[], right: number[]): boolean {
  return (
    left.length === right.length &&
    left.every((vlanId, index) => vlanId === right[index])
  );
}

function commandVlanChunks(vlanIds: number[]): number[][] {
  const chunks: number[][] = [];
  for (let index = 0; index < vlanIds.length; index += 10) {
    chunks.push(vlanIds.slice(index, index + 10));
  }
  return chunks;
}

function vlanifMatchesRestore(
  observation: VlanifIpObservation,
  expectedExists: boolean,
): boolean {
  return expectedExists
    ? observation.exists && observation.ipAddress === null
    : !observation.exists && observation.ipAddress === null;
}

function staticRouteTarget(input: {
  destination: string;
  prefixLength: number;
  nextHop: string;
  preference: number | null;
}): StaticRouteTarget {
  return {
    destination: input.destination,
    prefixLength: input.prefixLength,
    nextHop: input.nextHop,
    preference: input.preference,
  };
}

function assertStaticRouteTarget(target: StaticRouteTarget): void {
  const destinationError = validateIpv4NetworkAddress(
    target.destination,
    target.prefixLength,
  );
  const nextHopError = validateUnicastIpv4Address(target.nextHop);
  if (destinationError || nextHopError) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Static-route destination or next hop is invalid.",
      {
        ...projectStaticRouteTarget(target),
        destinationError,
        nextHopError,
      },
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

function staticRouteCommand(
  operation: "add" | "remove",
  target: StaticRouteTarget,
): string {
  const prefix = operation === "remove" ? "undo " : "";
  const preference =
    target.preference === null ? "" : ` preference ${target.preference}`;
  return `${prefix}ip route-static ${target.destination} ${subnetMaskFromPrefix(target.prefixLength)} ${target.nextHop}${preference}`;
}

function findStaticRoute(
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

function projectStaticRouteTarget(target: StaticRouteTarget) {
  return {
    destination: target.destination,
    prefixLength: target.prefixLength,
    subnetMask: subnetMaskFromPrefix(target.prefixLength),
    nextHop: target.nextHop,
    preference: target.preference,
    effectivePreference: target.preference ?? 60,
  };
}

function normalizeStaticRouteObservation(
  observation: StaticRouteObservation,
) {
  return {
    ...projectStaticRouteTarget(observation),
    exists: observation.exists,
  };
}

function findNatAcl(
  table: NatTableObservation,
  aclNumber: number,
): NatAclEntry | null {
  return table.aclEntries.find((entry) => entry.aclNumber === aclNumber) ?? null;
}

function findNatOutbound(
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

function absentNatOutbound(
  table: NatTableObservation,
  interfaceName: string,
): NatOutboundObservation {
  return {
    interfaceName,
    aclNumber: 0,
    mode: "easy_ip",
    addressGroupId: null,
    noPat: false,
    exists: false,
    prompt: table.prompt,
    output: table.output,
  };
}

function natOutboundCommand(
  operation: "set" | "remove",
  input: {
    interfaceName: string;
    aclNumber: number;
    mode: "easy_ip" | "address_group";
    addressGroupId: number | null;
    noPat: boolean;
  },
): string {
  const prefix = operation === "remove" ? "undo " : "";
  const addressGroup =
    input.mode === "address_group"
      ? ` address-group ${input.addressGroupId}${input.noPat ? " no-pat" : ""}`
      : "";
  return `${prefix}nat outbound ${input.aclNumber}${addressGroup}`;
}

function natOutboundMatchesRequest(
  observation: NatOutboundObservation,
  input: {
    operation: "set" | "remove";
    interfaceName: string;
    aclNumber: number;
    mode: "easy_ip" | "address_group";
    addressGroupId: number | null;
    noPat: boolean;
  },
): boolean {
  if (input.operation === "remove") {
    return observation.exists === false;
  }
  return (
    observation.exists &&
    observation.interfaceName === input.interfaceName &&
    observation.aclNumber === input.aclNumber &&
    observation.mode === input.mode &&
    observation.addressGroupId === input.addressGroupId &&
    observation.noPat === input.noPat
  );
}

function findNatServer(
  table: NatTableObservation,
  input: NatServerRequest,
): NatServerObservation | undefined {
  const entry = table.serverEntries.find((candidate) =>
    natServerMatches(candidate, input),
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

function absentNatServer(
  table: NatTableObservation,
  input: NatServerRequest,
): NatServerObservation {
  return {
    ...input,
    exists: false,
    prompt: table.prompt,
    output: table.output,
  };
}

function natServerCommand(
  operation: "add" | "remove",
  input: NatServerRequest,
): string {
  const prefix = operation === "remove" ? "undo " : "";
  return `${prefix}nat server protocol ${input.protocol} global ${input.globalAddress} ${input.globalPort} inside ${input.insideIp} ${input.insidePort}`;
}

function natServerMatches(
  left: NatServerRequest,
  right: NatServerRequest,
): boolean {
  return (
    left.interfaceName === right.interfaceName &&
    left.protocol === right.protocol &&
    left.globalAddress === right.globalAddress &&
    left.globalPort === right.globalPort &&
    left.insideIp === right.insideIp &&
    left.insidePort === right.insidePort
  );
}

function findNatStatic(
  table: NatTableObservation,
  input: NatStaticRequest,
): NatStaticObservation | undefined {
  const entry = table.staticEntries.find((candidate) =>
    natStaticMatches(candidate, input),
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

function absentNatStatic(
  table: NatTableObservation,
  input: NatStaticRequest,
): NatStaticObservation {
  return {
    ...input,
    exists: false,
    prompt: table.prompt,
    output: table.output,
  };
}

function natStaticCommand(
  operation: "add" | "remove",
  input: NatStaticRequest,
): string {
  const prefix = operation === "remove" ? "undo " : "";
  const netmask =
    input.netmask === "255.255.255.255"
      ? ""
      : ` netmask ${input.netmask}`;
  return `${prefix}nat static global ${input.globalIp} inside ${input.insideIp}${netmask}`;
}

function natStaticMatches(
  left: NatStaticRequest,
  right: NatStaticRequest,
): boolean {
  return (
    left.interfaceName === right.interfaceName &&
    left.globalIp === right.globalIp &&
    left.insideIp === right.insideIp &&
    left.netmask === right.netmask
  );
}

function natSourceNetworksSaved(
  table: NatTableObservation,
  input: {
    aclNumber: number;
    mode: "easy_ip" | "address_group";
    addressGroupId: number | null;
    startIp: string | null;
    endIp: string | null;
    sourceNetworks: { network: string; prefixLength: number }[];
  },
): boolean {
  if (input.sourceNetworks.length > 0) {
    const acl = findNatAcl(table, input.aclNumber);
    if (acl === null) {
      return false;
    }
    for (const source of input.sourceNetworks) {
      const wildcard = wildcardFromPrefix(source.prefixLength);
      if (
        !acl.rules.some(
          (rule) =>
            rule.action === "permit" &&
            rule.sourceNetwork === source.network &&
            rule.sourceWildcard === wildcard,
        )
      ) {
        return false;
      }
    }
  }
  if (input.mode === "address_group" && input.addressGroupId !== null) {
    const group = table.addressGroupEntries.find(
      (entry) => entry.groupId === input.addressGroupId,
    );
    if (
      group === undefined ||
      (input.startIp !== null && group.startIp !== input.startIp) ||
      (input.endIp !== null && group.endIp !== input.endIp)
    ) {
      return false;
    }
  }
  return true;
}

function ospfTarget(input: {
  processId: number;
  areaId: string;
  network: string;
  prefixLength: number;
}): OspfNetworkTarget {
  return {
    processId: input.processId,
    areaId: input.areaId,
    network: input.network,
    prefixLength: input.prefixLength,
  };
}

function assertOspfTarget(target: OspfNetworkTarget): void {
  if (
    !Number.isInteger(target.processId) ||
    target.processId < 1 ||
    target.processId > 65535
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "OSPF process ID must be an integer from 1 through 65535.",
    );
  }
  const areaId = normalizeOspfAreaId(target.areaId);
  const networkError = validateIpv4NetworkAddress(
    target.network,
    target.prefixLength,
  );
  if (areaId !== target.areaId || networkError) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "OSPF area or network is invalid.",
      {
        expected: projectOspfTarget(target),
        normalizedAreaId: areaId,
        networkError,
      },
    );
  }
}

function ospfNetworkCommand(target: OspfNetworkTarget): string {
  return `network ${target.network} ${wildcardFromPrefix(target.prefixLength)}`;
}

function ospfNetworkObservation(
  configuration: OspfConfigurationObservation,
  target: OspfNetworkTarget,
): OspfNetworkObservation {
  const exists = configuration.networks.some(
    (network) =>
      network.processId === target.processId &&
      network.areaId === target.areaId &&
      network.network === target.network &&
      network.prefixLength === target.prefixLength,
  );
  return {
    ...target,
    wildcard: wildcardFromPrefix(target.prefixLength),
    exists,
    processExists: configuration.processIds.includes(target.processId),
    prompt: configuration.prompt,
    output: configuration.output,
  };
}

function ospfStateMatches(
  observation: OspfNetworkObservation,
  expectedExists: boolean,
  expectedProcessExists: boolean,
): boolean {
  return (
    observation.exists === expectedExists &&
    observation.processExists === expectedProcessExists
  );
}

function projectOspfTarget(target: OspfNetworkTarget) {
  return {
    processId: target.processId,
    areaId: target.areaId,
    network: target.network,
    prefixLength: target.prefixLength,
    wildcard: wildcardFromPrefix(target.prefixLength),
  };
}

function projectOspfObservation(observation: OspfNetworkObservation) {
  return {
    ...projectOspfTarget(observation),
    exists: observation.exists,
    processExists: observation.processExists,
  };
}

function assertVlanDescription(description: string): void {
  if (
    description.length < 1 ||
    description.length > 64 ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(description)
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "VLAN description must use 1-64 ASCII letters, digits, dots, underscores, or hyphens.",
    );
  }
}

function assertInterfaceName(interfaceName: string): void {
  if (
    !/^(?:GigabitEthernet|XGigabitEthernet|Ethernet|10GE|40GE|100GE)\d+(?:\/\d+){1,3}$/i.test(
      interfaceName,
    )
  ) {
    throw new AppError(
      "INVALID_ARGUMENT",
      "Interface must be a full Huawei physical interface name such as GigabitEthernet0/0/24.",
    );
  }
}

function asConsoleAppError(error: unknown, fallbackCode: AppError["code"]): AppError {
  if (error instanceof AppError) {
    return error;
  }
  return new AppError(
    fallbackCode,
    error instanceof Error ? error.message : String(error),
    {},
    { cause: error },
  );
}
