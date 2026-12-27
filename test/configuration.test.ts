import assert from "node:assert/strict";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import type { ServerConfig } from "../src/config.js";
import {
  ConfigurationManager,
  type ConfigurationManagerOptions,
  type VlanChangeRequest,
} from "../src/configuration.js";
import { AppError } from "../src/errors.js";
import type {
  AclRuleApplyResult,
  AclRuleDefinition,
  AclRuleObservation,
  AclRulePersistenceResult,
  AclRuleRollbackResult,
  AclRuleTarget,
  CapwapSourceApplyResult,
  CapwapSourceObservation,
  CapwapSourcePersistenceResult,
  CapwapSourceRollbackResult,
  DeviceConfigurator,
  DhcpPoolApplyResult,
  DhcpPoolDefinition,
  DhcpPoolObservation,
  DhcpPoolPersistenceResult,
  DhcpPoolRollbackResult,
  DhcpPoolUsageObservation,
  IpInterfaceAddressObservation,
  InterfaceTrafficFilterApplyResult,
  InterfaceTrafficFilterObservation,
  InterfaceTrafficFilterPersistenceResult,
  InterfaceTrafficFilterRollbackResult,
  NatAclEntry,
  NatAddressGroupEntry,
  NatOutboundApplyResult,
  NatOutboundObservation,
  NatOutboundPersistenceResult,
  NatOutboundRollbackResult,
  NatServerApplyResult,
  NatServerObservation,
  NatServerPersistenceResult,
  NatServerRequest,
  NatServerRollbackResult,
  NatStaticApplyResult,
  NatStaticObservation,
  NatStaticPersistenceResult,
  NatStaticRequest,
  NatStaticRollbackResult,
  OspfConfigurationObservation,
  OspfAreaAuthApplyResult,
  OspfAreaAuthObservation,
  OspfAreaAuthPersistenceResult,
  OspfAreaAuthRollbackResult,
  OspfNetworkApplyResult,
  OspfNetworkDeclaration,
  OspfNetworkObservation,
  OspfNetworkPersistenceResult,
  OspfNetworkRollbackResult,
  PortIsolationApplyResult,
  PortIsolationObservation,
  PortIsolationPersistenceResult,
  PortIsolationRollbackResult,
  RunningConfigurationSnapshot,
  SaveConfigurationResult,
  SaveStatusObservation,
  StpPriorityApplyResult,
  StpPriorityObservation,
  StpPriorityPersistenceResult,
  StpPriorityRollbackResult,
  StaticRouteApplyResult,
  StaticRouteObservation,
  StaticRoutePersistenceResult,
  StaticRouteRollbackResult,
  StaticRouteTableObservation,
  TrunkVlanApplyResult,
  TrunkVlanObservation,
  TrunkVlanPersistenceResult,
  TrunkVlanRollbackResult,
  VlanApplyResult,
  VlanifIpApplyResult,
  VlanifIpObservation,
  VlanifIpPersistenceResult,
  VlanifIpRollbackResult,
  VlanObservation,
  VlanPersistenceResult,
  VlanRollbackResult,
  WlanApApplyResult,
  WlanApConfigObservation,
  WlanApGroupObservation,
  WlanApPersistenceResult,
  WlanApRollbackResult,
  WlanServiceApplyResult,
  WlanServiceObservation,
  WlanServicePersistenceResult,
  WlanServiceRollbackResult,
  VrrpGroupApplyResult,
  VrrpGroupObservation,
  VrrpGroupPersistenceResult,
  VrrpGroupRollbackResult,
} from "../src/console.js";
import type {
  ConfigurationSnapshotInput,
  ConfigurationSnapshotResult,
  ConfigurationSnapshotWriter,
} from "../src/configuration-snapshot.js";
import type {
  ConfigurationTransactionJournal,
  ConfigurationTransactionRecord,
} from "../src/configuration-journal.js";
import type { ProcessSnapshot } from "../src/runtime.js";
import { TopologyStore } from "../src/topology.js";

const workspaceRoot = resolve(process.cwd());

function config(): ServerConfig {
  return {
    labs: [
      {
        id: "campus-lifecycle-test",
        displayName: "Configuration test",
        root: workspaceRoot,
        topologyPath: "test/fixtures/campus-network.topo",
        enspExecutable: "C:\\Program Files\\Huawei\\eNSP\\eNSP_Client.exe",
        automation: {
          openScript: "scripts/click-start-all.ps1",
          startAllScript: "scripts/click-start-all.ps1",
          startMethod: "button",
          startButton: {
            expectedWindowWidth: 1152,
            expectedWindowHeight: 733,
            offsetX: 661,
            offsetY: 56,
          },
        },
        limits: { maxTopologyBytes: 8 * 1024 * 1024 },
        capabilities: {
          offline: true,
          liveRead: true,
          processObservation: true,
          lifecycle: true,
          configuration: true,
        },
      },
    ],
    logging: { directory: "var\\logs" },
    snapshots: { directory: resolve(workspaceRoot, "var", "snapshots") },
    transactions: {
      directory: resolve(workspaceRoot, "var", "transactions"),
    },
    helper: {
      pipeName: "ensp-local-mcp-test",
      tcpPort: 65529,
      tokenPath: "var\\helper-token.txt",
      operationTimeoutMs: 120_000,
    },
  };
}

function request(overrides: Partial<VlanChangeRequest> = {}): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device: "Aggregation01",
    change: {
      kind: "create_vlan",
      vlanId: 999,
      description: "MCP-TEST",
    },
    ...overrides,
  };
}

function accessRequest(vlanId = 999): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device: "Aggregation01",
    change: {
      kind: "assign_access_vlan",
      interfaceName: "GigabitEthernet0/0/24",
      vlanId,
    },
  };
}

function trunkRequest(
  operation: "add" | "remove" = "add",
  vlanIds = [999],
): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device: "Aggregation01",
    change: {
      kind: "allow_trunk_vlans",
      interfaceName: "GigabitEthernet0/0/24",
      operation,
      vlanIds,
    },
  };
}

function portIsolationRequest(
  interfaceName = "GigabitEthernet0/0/24",
  groupId = 7,
  device = "Aggregation01",
): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device,
    change: {
      kind: "configure_port_isolation",
      interfaceName,
      groupId,
    },
  };
}

function vlanifRequest(
  ipAddress = "198.18.98.1",
  prefixLength = 24,
  vlanId = 998,
  device = "Aggregation01",
): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device,
    change: {
      kind: "configure_vlanif_ip",
      vlanId,
      ipAddress,
      prefixLength,
    },
  };
}

function staticRouteRequest(
  operation: "add" | "remove" = "add",
  overrides: {
    device?: string;
    destination?: string;
    prefixLength?: number;
    nextHop?: string;
    preference?: number;
  } = {},
): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "Aggregation01",
    change: {
      kind: "configure_static_route",
      operation,
      destination: overrides.destination ?? "198.18.99.0",
      prefixLength: overrides.prefixLength ?? 24,
      nextHop: overrides.nextHop ?? "198.18.98.254",
      ...(overrides.preference === undefined
        ? {}
        : { preference: overrides.preference }),
    },
  };
}

function ospfRequest(
  operation: "add" | "remove" = "add",
  overrides: {
    processId?: number;
    areaId?: string | number;
    network?: string;
    prefixLength?: number;
    device?: string;
  } = {},
): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "Aggregation01",
    change: {
      kind: "configure_ospf_network",
      operation,
      processId: overrides.processId ?? 99,
      areaId: overrides.areaId ?? 0,
      network: overrides.network ?? "198.18.99.0",
      prefixLength: overrides.prefixLength ?? 24,
    },
  };
}

function stpPriorityRequest(
  priority = 4096,
  device = "Aggregation01",
): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device,
    change: {
      kind: "configure_stp_priority",
      priority,
    },
  };
}

function dhcpPoolRequest(
  operation: "create" | "remove" = "create",
  overrides: {
    poolName?: string;
    network?: string;
    prefixLength?: number;
    gateway?: string;
    dnsList?: string[];
    option43IpList?: string[];
    device?: string;
  } = {},
): VlanChangeRequest {
  if (operation === "remove") {
    return {
      labId: "campus-lifecycle-test",
      device: overrides.device ?? "Aggregation01",
      change: {
        kind: "configure_dhcp_pool",
        operation,
        poolName: overrides.poolName ?? "MCP_TEST_POOL",
      },
    };
  }
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "Aggregation01",
    change: {
      kind: "configure_dhcp_pool",
      operation,
      poolName: overrides.poolName ?? "MCP_TEST_POOL",
      network: overrides.network ?? "198.18.97.0",
      prefixLength: overrides.prefixLength ?? 24,
      gateway: overrides.gateway ?? "198.18.97.1",
      dnsList: overrides.dnsList ?? ["198.18.97.53"],
      ...(overrides.option43IpList === undefined
        ? {}
        : { option43IpList: overrides.option43IpList }),
    },
  };
}

function capwapRequest(
  operation: "set" | "remove" = "set",
  vlanId = 996,
  device = "AC1",
): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device,
    change: {
      kind: "configure_capwap_source",
      operation,
      vlanId,
    },
  };
}

function wlanServiceRequest(
  operation: "create" | "remove" = "create",
  overrides: {
    device?: string;
    passphrase?: string;
    profileName?: string;
  } = {},
): VlanChangeRequest {
  if (operation === "remove") {
    return {
      labId: "campus-lifecycle-test",
      device: overrides.device ?? "AC1",
      change: {
        kind: "configure_wlan_service",
        operation: "remove",
        profileName: overrides.profileName ?? "mcp_wlan_test",
        apGroup: "mcp_ap_group",
        wlanId: 1,
      },
    };
  }
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "AC1",
    change: {
      kind: "configure_wlan_service",
      operation: "create",
      profileName: overrides.profileName ?? "mcp_wlan_test",
      apGroup: "mcp_ap_group",
      wlanId: 1,
      ssid: "MCP-TEST-WIFI",
      serviceVlanId: 997,
      securityMode: "wpa2-psk-aes",
      passphrase: overrides.passphrase ?? "Stage15B-Secret!",
    },
  };
}

function wlanApRequest(
  operation: "register" | "remove" = "register",
  overrides: {
    device?: string;
    apId?: number;
    apMac?: string;
    apName?: string;
    apGroup?: string;
  } = {},
): VlanChangeRequest {
  if (operation === "remove") {
    return {
      labId: "campus-lifecycle-test",
      device: overrides.device ?? "AC1",
      change: {
        kind: "configure_wlan_ap",
        operation: "remove",
        apId: overrides.apId ?? 99,
      },
    };
  }
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "AC1",
    change: {
      kind: "configure_wlan_ap",
      operation: "register",
      apId: overrides.apId ?? 99,
      apMac: overrides.apMac ?? "0200-5e00-0099",
      apName: overrides.apName ?? "MCP-TEST-AP99",
      apGroup: overrides.apGroup ?? "mcp_ap_group",
    },
  };
}

function vrrpRequest(
  operation: "create" | "remove" = "create",
  overrides: {
    vlanId?: number;
    vrid?: number;
    virtualIp?: string;
    priority?: number;
    device?: string;
  } = {},
): VlanChangeRequest {
  if (operation === "remove") {
    return {
      labId: "campus-lifecycle-test",
      device: overrides.device ?? "Aggregation01",
      change: {
        kind: "configure_vrrp_group",
        operation,
        vlanId: overrides.vlanId ?? 998,
        vrid: overrides.vrid ?? 98,
      },
    };
  }
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "Aggregation01",
    change: {
      kind: "configure_vrrp_group",
      operation,
      vlanId: overrides.vlanId ?? 998,
      vrid: overrides.vrid ?? 98,
      virtualIp: overrides.virtualIp ?? "198.18.98.254",
      ...(overrides.priority === undefined
        ? {}
        : { priority: overrides.priority }),
    },
  };
}

function ospfAuthRequest(
  operation: "set" | "remove" = "set",
  overrides: {
    processId?: number;
    areaId?: string | number;
    mode?: "md5" | "hmac-md5" | "simple";
    keyId?: number;
    password?: string;
    device?: string;
  } = {},
): VlanChangeRequest {
  if (operation === "remove") {
    return {
      labId: "campus-lifecycle-test",
      device: overrides.device ?? "Aggregation01",
      change: {
        kind: "configure_ospf_area_auth",
        operation,
        processId: overrides.processId ?? 99,
        areaId: overrides.areaId ?? 0,
      },
    };
  }
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "Aggregation01",
    change: {
      kind: "configure_ospf_area_auth",
      operation,
      processId: overrides.processId ?? 99,
      areaId: overrides.areaId ?? 0,
      mode: overrides.mode ?? "md5",
      password: overrides.password ?? "Stage14-Secret!",
      ...(overrides.mode === "simple"
        ? {}
        : { keyId: overrides.keyId ?? 1 }),
    },
  };
}

function natOutboundRequest(
  operation: "set" | "remove" = "set",
  overrides: {
    device?: string;
    interfaceName?: string;
    aclNumber?: number;
    mode?: "easy_ip" | "address_group";
    addressGroupId?: number;
    startIp?: string;
    endIp?: string;
    noPat?: boolean;
    sourceNetworks?: { network: string; prefixLength: number }[];
  } = {},
): VlanChangeRequest {
  const mode = overrides.mode ?? "easy_ip";
  if (operation === "remove") {
    return {
      labId: "campus-lifecycle-test",
      device: overrides.device ?? "core01",
      change: {
        kind: "configure_nat_outbound",
        operation,
        interfaceName: overrides.interfaceName ?? "GigabitEthernet0/0/1",
        aclNumber: overrides.aclNumber ?? 2099,
        mode,
        ...(mode === "address_group"
          ? {
              addressGroupId: overrides.addressGroupId ?? 7,
              ...(overrides.noPat === undefined
                ? {}
                : { noPat: overrides.noPat }),
            }
          : {}),
      },
    };
  }
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "core01",
    change: {
      kind: "configure_nat_outbound",
      operation,
      interfaceName: overrides.interfaceName ?? "GigabitEthernet0/0/1",
      aclNumber: overrides.aclNumber ?? 2099,
      mode,
      sourceNetworks: overrides.sourceNetworks ?? [
        { network: "198.18.87.0", prefixLength: 24 },
      ],
      ...(mode === "address_group"
        ? {
            addressGroupId: overrides.addressGroupId ?? 7,
            startIp: overrides.startIp ?? "198.18.88.10",
            endIp: overrides.endIp ?? "198.18.88.20",
            ...(overrides.noPat === undefined
              ? {}
              : { noPat: overrides.noPat }),
          }
        : {}),
    },
  };
}

function natServerRequest(
  operation: "add" | "remove" = "add",
  overrides: {
    device?: string;
    interfaceName?: string;
    protocol?: "tcp" | "udp";
    globalIp?: string;
    globalPort?: number;
    insideIp?: string;
    insidePort?: number;
  } = {},
): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "core01",
    change: {
      kind: "configure_nat_server",
      operation,
      interfaceName: overrides.interfaceName ?? "GigabitEthernet0/0/1",
      protocol: overrides.protocol ?? "tcp",
      globalIp: overrides.globalIp ?? "current-interface",
      globalPort: overrides.globalPort ?? 8080,
      insideIp: overrides.insideIp ?? "198.18.89.10",
      insidePort: overrides.insidePort ?? 80,
    },
  };
}

function natStaticRequest(
  operation: "add" | "remove" = "add",
  overrides: {
    device?: string;
    interfaceName?: string;
    globalIp?: string;
    insideIp?: string;
    netmask?: string;
  } = {},
): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "core01",
    change: {
      kind: "configure_nat_static",
      operation,
      interfaceName: overrides.interfaceName ?? "GigabitEthernet0/0/1",
      globalIp: overrides.globalIp ?? "198.18.100.20",
      insideIp: overrides.insideIp ?? "198.18.89.20",
      ...(overrides.netmask === undefined
        ? {}
        : { netmask: overrides.netmask }),
    },
  };
}

function aclRuleRequest(
  operation: "add" | "remove" = "add",
  overrides: Partial<AclRuleTarget> & { device?: string } = {},
): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "core01",
    change: {
      kind: "configure_acl_rule",
      operation,
      target: {
        aclNumber: overrides.aclNumber ?? 3000,
        ruleId: overrides.ruleId ?? 5,
        action: overrides.action ?? "permit",
        protocol: overrides.protocol ?? "icmp",
        source: overrides.source ?? {
          type: "network",
          network: "198.18.87.0",
          prefixLength: 24,
        },
        destination: overrides.destination ?? {
          type: "network",
          network: "198.18.89.0",
          prefixLength: 24,
        },
        icmpType:
          overrides.icmpType === undefined ? "echo" : overrides.icmpType,
        destinationPort: overrides.destinationPort ?? null,
      },
    },
  };
}

function trafficFilterRequest(
  operation: "set" | "remove" = "set",
  overrides: {
    device?: string;
    interfaceName?: string;
    direction?: "inbound" | "outbound";
    aclNumber?: number;
  } = {},
): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "core01",
    change: {
      kind: "configure_interface_traffic_filter",
      operation,
      interfaceName: overrides.interfaceName ?? "GigabitEthernet0/0/0",
      direction: overrides.direction ?? "inbound",
      aclNumber: overrides.aclNumber ?? 3000,
    },
  };
}

function interfaceIpRequest(
  overrides: {
    device?: string;
    interfaceName?: string;
    ipAddress?: string;
    prefixLength?: number;
  } = {},
): VlanChangeRequest {
  return {
    labId: "campus-lifecycle-test",
    device: overrides.device ?? "core01",
    change: {
      kind: "configure_interface_ip",
      interfaceName: overrides.interfaceName ?? "GigabitEthernet0/0/0",
      ipAddress: overrides.ipAddress ?? "198.18.89.1",
      prefixLength: overrides.prefixLength ?? 24,
    },
  };
}

function stpPriorityObservation(
  priority: number,
  explicitPriority: boolean,
): StpPriorityObservation {
  return {
    priority,
    explicitPriority,
    brief: {
      kind: "stp",
      entries: [
        {
          msti: 0,
          port: "GigabitEthernet0/0/1",
          role: "ROOT",
          stpState: "FORWARDING",
          protection: "NONE",
        },
        {
          msti: 0,
          port: "GigabitEthernet0/0/24",
          role: "ALTE",
          stpState: "DISCARDING",
          protection: "NONE",
        },
      ],
      portCount: 2,
      forwardingCount: 1,
      discardingCount: 1,
      discardingPorts: ["GigabitEthernet0/0/24"],
    },
    prompt: "<Huawei>",
    output: "",
  };
}

function dhcpPoolDefinition(
  overrides: Partial<DhcpPoolDefinition> = {},
): DhcpPoolDefinition {
  return {
    poolName: "MCP_TEST_POOL",
    network: "198.18.97.0",
    prefixLength: 24,
    subnetMask: "255.255.255.0",
    gateway: "198.18.97.1",
    dnsList: ["198.18.97.53"],
    option43IpList: [],
    ...overrides,
  };
}

function dhcpObservation(
  poolName = "MCP_TEST_POOL",
  dhcpEnabled = false,
  pools: DhcpPoolDefinition[] = [],
): DhcpPoolObservation {
  const pool =
    pools.find(
      (candidate) =>
        candidate.poolName.toLowerCase() === poolName.toLowerCase(),
    ) ?? null;
  return {
    poolName,
    exists: pool !== null,
    dhcpEnabled,
    network: pool?.network ?? null,
    prefixLength: pool?.prefixLength ?? null,
    subnetMask: pool?.subnetMask ?? null,
    gateway: pool?.gateway ?? null,
    dnsList: pool ? [...pool.dnsList] : [],
    option43IpList: pool ? [...(pool.option43IpList ?? [])] : [],
    pools: pools.map((candidate) => ({
      ...candidate,
      dnsList: [...candidate.dnsList],
      option43IpList: [...(candidate.option43IpList ?? [])],
    })),
    prompt: "<Huawei>",
    output: "",
  };
}

function absent(vlanId = 999): VlanObservation {
  return {
    vlanId,
    exists: false,
    description: null,
    prompt: "<Huawei>",
    output: "Error: The VLAN does not exist.",
  };
}

function present(vlanId = 999, description = "MCP-TEST"): VlanObservation {
  return {
    vlanId,
    exists: true,
    description,
    prompt: "<Huawei>",
    output: `999 enable default enable disable ${description}`,
  };
}

function vlanif(
  vlanId = 998,
  exists = false,
  ipAddress: string | null = null,
  prefixLength: number | null = null,
): VlanifIpObservation {
  return {
    interfaceName: `Vlanif${vlanId}`,
    exists,
    ipAddress,
    prefixLength,
    subnetMask: prefixLength === null ? null : maskFromPrefix(prefixLength),
    prompt: "<Huawei>",
    output: "",
  };
}

function physicalInterface(
  interfaceName: string,
  exists: boolean,
  ipAddress: string | null = null,
  prefixLength: number | null = null,
): VlanifIpObservation {
  return {
    interfaceName,
    exists,
    ipAddress,
    prefixLength,
    subnetMask: prefixLength === null ? null : maskFromPrefix(prefixLength),
    prompt: "<Huawei>",
    output: "",
  };
}

function maskFromPrefix(prefixLength: number): string {
  const mask =
    prefixLength === 0 ? 0 : (0xffffffff << (32 - prefixLength)) >>> 0;
  return [
    (mask >>> 24) & 0xff,
    (mask >>> 16) & 0xff,
    (mask >>> 8) & 0xff,
    mask & 0xff,
  ].join(".");
}

function wildcardFromPrefix(prefixLength: number): string {
  return maskFromPrefix(prefixLength)
    .split(".")
    .map((octet) => String(255 - Number(octet)))
    .join(".");
}

function staticRoute(
  overrides: Partial<StaticRouteObservation> = {},
): StaticRouteObservation {
  const prefixLength = overrides.prefixLength ?? 24;
  const preference = overrides.preference ?? null;
  return {
    destination: "198.18.99.0",
    prefixLength,
    subnetMask: maskFromPrefix(prefixLength),
    nextHop: "198.18.98.254",
    preference,
    effectivePreference: preference ?? 60,
    exists: true,
    prompt: "<Huawei>",
    output: "",
    ...overrides,
  };
}

function findFakeStaticRoute(
  routes: StaticRouteObservation[],
  target: {
    destination: string;
    prefixLength: number;
    nextHop: string;
    preference: number | null;
  },
): StaticRouteObservation | undefined {
  return routes.find(
    (route) =>
      route.destination === target.destination &&
      route.prefixLength === target.prefixLength &&
      route.nextHop === target.nextHop &&
      route.effectivePreference === (target.preference ?? 60),
  );
}

function sameFakeOspfTarget(
  left: {
    processId: number;
    areaId: string;
    network: string;
    prefixLength: number;
  },
  right: {
    processId: number;
    areaId: string;
    network: string;
    prefixLength: number;
  },
): boolean {
  return (
    left.processId === right.processId &&
    left.areaId === right.areaId &&
    left.network === right.network &&
    left.prefixLength === right.prefixLength
  );
}

function findFakeOspfNetwork(
  networks: OspfNetworkDeclaration[],
  target: {
    processId: number;
    areaId: string;
    network: string;
    prefixLength: number;
  },
): OspfNetworkDeclaration | undefined {
  return networks.find((network) => sameFakeOspfTarget(network, target));
}

function fakeOspfObservation(
  processIds: number[],
  networks: OspfNetworkDeclaration[],
  target: {
    processId: number;
    areaId: string;
    network: string;
    prefixLength: number;
  },
): OspfNetworkObservation {
  return {
    ...target,
    wildcard: wildcardFromPrefix(target.prefixLength),
    exists: findFakeOspfNetwork(networks, target) !== undefined,
    processExists: processIds.includes(target.processId),
    prompt: "<Huawei>",
    output: "",
  };
}

function fakeOspfAreaAuth(
  processId = 99,
  areaId = "0.0.0.0",
  overrides: Partial<OspfAreaAuthObservation> = {},
): OspfAreaAuthObservation {
  return {
    processId,
    areaId,
    authMode: "md5",
    keyId: 1,
    hasCipher: true,
    cipher: "%$%$FAKE-CIPHER",
    ...overrides,
  };
}

function findFakeOspfAreaAuth(
  areas: OspfAreaAuthObservation[],
  processId: number,
  areaId: string,
): OspfAreaAuthObservation | null {
  return (
    areas.find(
      (area) =>
        area.processId === processId &&
        area.areaId === areaId &&
        area.authMode !== null &&
        area.hasCipher,
    ) ?? null
  );
}

function fakeVrrpGroup(
  vlanId = 998,
  vrid = 98,
  overrides: Partial<VrrpGroupObservation> = {},
): VrrpGroupObservation {
  return {
    interfaceName: `Vlanif${vlanId}`,
    vrid,
    exists: true,
    state: "MASTER",
    type: "Normal",
    virtualIp: "198.18.98.254",
    priority: 100,
    explicitPriority: false,
    brief: {
      kind: "vrrp",
      groups: [
        {
          interfaceName: `Vlanif${vlanId}`,
          vrid,
          state: "MASTER",
          type: "Normal",
          virtualIp: "198.18.98.254",
        },
      ],
      groupCount: 1,
    },
    prompt: "<Huawei>",
    output: "",
    ...overrides,
  };
}

function absentVrrpGroup(vlanId = 998, vrid = 98): VrrpGroupObservation {
  return fakeVrrpGroup(vlanId, vrid, {
    exists: false,
    state: "INITIALIZE",
    type: null,
    virtualIp: null,
    priority: 100,
    explicitPriority: false,
    brief: {
      kind: "vrrp",
      groups: [],
      groupCount: 0,
    },
  });
}

function findFakeVrrpGroup(
  groups: VrrpGroupObservation[],
  vlanId: number,
  vrid: number,
): VrrpGroupObservation | null {
  return (
    groups.find(
      (group) =>
        group.interfaceName.toLowerCase() === `Vlanif${vlanId}`.toLowerCase() &&
        group.vrid === vrid,
    ) ?? null
  );
}

function runtime(): ProcessSnapshot {
  return {
    schemaVersion: 1,
    observedAt: "2026-12-03T00:00:00.000Z",
    platform: "windows",
    observerSessionId: 10,
    observerIntegrityLevel: "high",
    explorerSessionIds: [10],
    enspProcesses: [
      {
        id: 100,
        processName: "eNSP_Client",
        sessionId: 10,
        startTime: null,
        mainWindowTitle: "eNSP_Client",
        responding: true,
      },
    ],
    deviceProcesses: [],
    listeners: Array.from({ length: 12 }, (_, index) => ({
      localAddress: "0.0.0.0",
      localPort: 2000 + index,
      owningProcess: 100,
    })),
    diagnostics: [],
  };
}

class FakeConfigurator implements DeviceConfigurator {
  state = absent();
  savedState = absent();
  applyResult: "verified" | "failed" = "verified";
  driftBeforeApply = false;
  driftBeforeFinalVerify = false;
  identitySystemMac = "4C-1F-CC-9F-4E-B1";
  identityLiveModel: string | null = null;
  identityVersionText: string | null = null;
  rollbackResult: "verified" | "failed" = "verified";
  persistFailuresRemaining = 0;
  persistError = false;
  accessVlanId = 1;
  accessLinkType: "access" | "trunk" | "hybrid" = "access";
  accessApplyResult: "verified" | "failed" = "verified";
  accessRollbackResult: "verified" | "failed" = "verified";
  accessPersistFailuresRemaining = 0;
  accessPersistenceExpectedVlans: number[] = [];
  accessCalls: string[] = [];
  trunkAllowedVlans = [1, 10];
  trunkLinkType: "access" | "trunk" | "hybrid" = "trunk";
  trunkAllowsAll = false;
  trunkApplyResult: "verified" | "failed" = "verified";
  trunkRollbackResult: "verified" | "failed" = "verified";
  trunkPersistFailuresRemaining = 0;
  savedTrunkAllowedVlans = [1, 10];
  savedTrunkLinkType: "access" | "trunk" | "hybrid" = "trunk";
  trunkCalls: string[] = [];
  vlanifExists = false;
  vlanifIpAddress: string | null = null;
  vlanifPrefixLength: number | null = null;
  vlanifSavedExists = false;
  vlanifSavedIpAddress: string | null = null;
  vlanifSavedPrefixLength: number | null = null;
  vlanifIpInterfaces: IpInterfaceAddressObservation[] = [
    {
      interfaceName: "Vlanif1",
      ipAddress: "10.10.10.1",
      prefixLength: 24,
      subnetMask: "255.255.255.0",
      prompt: "<Huawei>",
      output: "",
    },
  ];
  vlanifApplyResult: "verified" | "failed" = "verified";
  vlanifRollbackResult: "verified" | "failed" = "verified";
  vlanifPersistFailuresRemaining = 0;
  vlanifCalls: string[] = [];
  physicalInterfaceExists = false;
  physicalInterfaceIpAddress: string | null = null;
  physicalInterfacePrefixLength: number | null = null;
  physicalInterfaceSavedExists = false;
  physicalInterfaceSavedIpAddress: string | null = null;
  physicalInterfaceSavedPrefixLength: number | null = null;
  physicalInterfaceApplyResult: "verified" | "failed" = "verified";
  physicalInterfaceRollbackResult: "verified" | "failed" = "verified";
  physicalInterfacePersistFailuresRemaining = 0;
  physicalInterfaceCalls: string[] = [];
  staticRoutes: StaticRouteObservation[] = [];
  savedStaticRoutes: StaticRouteObservation[] = [];
  staticRouteApplyResult: "verified" | "failed" = "verified";
  staticRouteRollbackResult: "verified" | "failed" = "verified";
  staticRoutePersistFailuresRemaining = 0;
  staticRouteCalls: string[] = [];
  natOutbounds: NatOutboundObservation[] = [];
  savedNatOutbounds: NatOutboundObservation[] = [];
  natServers: NatServerObservation[] = [];
  savedNatServers: NatServerObservation[] = [];
  natStatics: NatStaticObservation[] = [];
  savedNatStatics: NatStaticObservation[] = [];
  natAcls: NatAclEntry[] = [];
  savedNatAcls: NatAclEntry[] = [];
  natAddressGroups: NatAddressGroupEntry[] = [];
  savedNatAddressGroups: NatAddressGroupEntry[] = [];
  natApplyResult: "verified" | "failed" = "verified";
  natRollbackResult: "verified" | "failed" = "verified";
  natPersistFailuresRemaining = 0;
  natServerApplyResult: "verified" | "failed" = "verified";
  natServerRollbackResult: "verified" | "failed" = "verified";
  natServerPersistFailuresRemaining = 0;
  natStaticApplyResult: "verified" | "failed" = "verified";
  natStaticRollbackResult: "verified" | "failed" = "verified";
  natStaticPersistFailuresRemaining = 0;
  natCalls: string[] = [];
  orderedCalls: string[] = [];
  aclRules: AclRuleDefinition[] = [];
  savedAclRules: AclRuleDefinition[] = [];
  aclRuleApplyResult: "verified" | "failed" = "verified";
  aclRuleRollbackResult: "verified" | "failed" = "verified";
  aclRulePersistFailuresRemaining = 0;
  aclRuleCalls: string[] = [];
  trafficFilters: InterfaceTrafficFilterObservation[] = [];
  savedTrafficFilters: InterfaceTrafficFilterObservation[] = [];
  trafficFilterApplyResult: "verified" | "failed" = "verified";
  trafficFilterRollbackResult: "verified" | "failed" = "verified";
  trafficFilterPersistFailuresRemaining = 0;
  trafficFilterCalls: string[] = [];
  physicalInterfaceNames: string[] = [];
  ospfProcessIds: number[] = [];
  ospfNetworks: OspfNetworkDeclaration[] = [];
  savedOspfProcessIds: number[] = [];
  savedOspfNetworks: OspfNetworkDeclaration[] = [];
  ospfApplyResult: "verified" | "failed" = "verified";
  ospfRollbackResult: "verified" | "failed" = "verified";
  ospfPersistFailuresRemaining = 0;
  ospfCalls: string[] = [];
  stpPriority = 32768;
  stpExplicitPriority = false;
  savedStpPriority = 32768;
  savedStpExplicitPriority = false;
  stpApplyResult: "verified" | "failed" = "verified";
  stpRollbackResult: "verified" | "failed" = "verified";
  stpPersistFailuresRemaining = 0;
  stpCalls: string[] = [];
  stpCommands: string[] = [];
  dhcpEnabled = false;
  savedDhcpEnabled = false;
  dhcpPools: DhcpPoolDefinition[] = [];
  savedDhcpPools: DhcpPoolDefinition[] = [];
  dhcpPoolUsed = 0;
  dhcpPoolUsageExists = true;
  dhcpApplyResult: "verified" | "failed" = "verified";
  dhcpRollbackResult: "verified" | "failed" = "verified";
  dhcpPersistFailuresRemaining = 0;
  dhcpCalls: string[] = [];
  dhcpCommands: string[] = [];
  ospfAreas: OspfAreaAuthObservation[] = [];
  savedOspfAreas: OspfAreaAuthObservation[] = [];
  ospfAreaAuthApplyResult: "verified" | "failed" = "verified";
  ospfAreaAuthRollbackResult: "verified" | "failed" = "verified";
  ospfAreaAuthPersistFailuresRemaining = 0;
  ospfAreaAuthCalls: string[] = [];
  vrrpGroups: VrrpGroupObservation[] = [];
  savedVrrpGroups: VrrpGroupObservation[] = [];
  vrrpApplyResult: "verified" | "failed" = "verified";
  vrrpRollbackResult: "verified" | "failed" = "verified";
  vrrpPersistFailuresRemaining = 0;
  vrrpCalls: string[] = [];
  capwapSourceVlanId: number | null = null;
  savedCapwapSourceVlanId: number | null = null;
  capwapApplyResult: "verified" | "failed" = "verified";
  capwapRollbackResult: "verified" | "failed" = "verified";
  capwapPersistFailuresRemaining = 0;
  capwapCalls: string[] = [];
  wlanService: WlanServiceObservation | null = null;
  savedWlanService: WlanServiceObservation | null = null;
  wlanApRegistrations: WlanApConfigObservation[] = [];
  savedWlanApRegistrations: WlanApConfigObservation[] = [];
  wlanApGroups: string[] = ["default", "mcp_ap_group"];
  savedWlanApGroups: string[] = ["default", "mcp_ap_group"];
  wlanApApplyResult: "verified" | "failed" = "verified";
  wlanApRollbackResult: "verified" | "failed" = "verified";
  wlanApPersistFailuresRemaining = 0;
  wlanApCalls: string[] = [];
  wlanApplyResult: "verified" | "failed" = "verified";
  wlanRollbackResult: "verified" | "failed" = "verified";
  wlanPersistFailuresRemaining = 0;
  wlanCalls: string[] = [];
  saveInSync = false;
  saveFileExists = true;
  saveFailuresRemaining = 0;
  saveAttempts = 0;
  portIsolationExists = true;
  portIsolationGroupId: number | null = null;
  savedPortIsolationExists = true;
  savedPortIsolationGroupId: number | null = null;
  portIsolationApplyResult: "verified" | "failed" = "verified";
  portIsolationRollbackResult: "verified" | "failed" = "verified";
  portIsolationPersistFailuresRemaining = 0;
  portIsolationCalls: string[] = [];
  calls: string[] = [];

  async readVlan(input: { vlanId: number }): Promise<VlanObservation> {
    this.calls.push("read");
    if (this.driftBeforeApply && this.calls.filter((call) => call === "read").length >= 2) {
      this.state = present(input.vlanId, "EXTERNAL-CHANGE");
    }
    if (
      this.driftBeforeFinalVerify &&
      this.calls.filter((call) => call === "read").length >= 3
    ) {
      this.state = present(input.vlanId, "FINAL-DRIFT");
    }
    return { ...this.state, vlanId: input.vlanId };
  }

  async applyVlan(input: {
    vlanId: number;
    description: string;
  }): Promise<VlanApplyResult> {
    this.calls.push("apply");
    const before = { ...this.state, vlanId: input.vlanId };
    this.state = present(input.vlanId, input.description);
    if (this.applyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after: this.state,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "mock post-write failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after: this.state,
      output: "",
    };
  }

  async rollbackVlan(input: { vlanId: number }): Promise<VlanRollbackResult> {
    this.calls.push("rollback");
    const before = { ...this.state, vlanId: input.vlanId };
    if (this.rollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock rollback failure",
          details: {},
        },
      };
    }
    this.state = absent(input.vlanId);
    return {
      status: "verified",
      before,
      after: this.state,
      output: "",
    };
  }

  async readRunningConfiguration(): Promise<RunningConfigurationSnapshot> {
    this.calls.push("snapshot-read");
    const lines = ["#", "vlan 1", "#"];
    for (const acl of this.natAcls) {
      lines.push(`acl number ${acl.aclNumber}`);
      for (const rule of acl.rules) {
        lines.push(` ${rule.raw}`);
      }
      lines.push("#");
    }
    for (const group of this.natAddressGroups) {
      lines.push(`nat address-group ${group.groupId}`);
      lines.push(` address ${group.startIp} ${group.endIp}`);
      lines.push("#");
    }
    const interfaces = new Set([
      ...this.physicalInterfaceNames,
      ...this.vlanifIpInterfaces.map((entry) => entry.interfaceName),
      ...this.natOutbounds.map((entry) => entry.interfaceName),
      ...this.natServers.map((entry) => entry.interfaceName),
      ...this.natStatics.map((entry) => entry.interfaceName),
      ...this.trafficFilters.map((entry) => entry.interfaceName),
    ]);
    for (const interfaceName of interfaces) {
      lines.push(`interface ${interfaceName}`);
      for (const entry of this.natOutbounds) {
        if (entry.interfaceName !== interfaceName) {
          continue;
        }
        const group =
          entry.mode === "address_group" && entry.addressGroupId !== null
            ? ` address-group ${entry.addressGroupId}${entry.noPat ? " no-pat" : ""}`
            : "";
        lines.push(` nat outbound ${entry.aclNumber}${group}`);
      }
      for (const entry of this.natServers) {
        if (entry.interfaceName !== interfaceName) {
          continue;
        }
        lines.push(
          ` nat server protocol ${entry.protocol} global ${entry.globalAddress} ${entry.globalPort} inside ${entry.insideIp} ${entry.insidePort}`,
        );
      }
      for (const entry of this.natStatics) {
        if (entry.interfaceName !== interfaceName) {
          continue;
        }
        const netmask =
          entry.netmask === "255.255.255.255"
            ? ""
            : ` netmask ${entry.netmask}`;
        lines.push(
          ` nat static global ${entry.globalIp} inside ${entry.insideIp}${netmask}`,
        );
      }
      for (const entry of this.trafficFilters) {
        if (entry.interfaceName !== interfaceName) {
          continue;
        }
        lines.push(
          ` traffic-filter ${entry.direction} acl ${entry.aclNumber}`,
        );
      }
      lines.push("#");
    }
    return {
      command: "display current-configuration",
      prompt: "<Huawei>",
      output: `${lines.join("\n")}\nreturn\n`,
    };
  }

  async readIdentity() {
    return {
      sysname: "Huawei",
      systemMac: this.identitySystemMac,
      esn: "210235448310E968BD68",
      prompt: "<Huawei>",
      ...(this.identityLiveModel === null
        ? {}
        : { liveModel: this.identityLiveModel }),
      ...(this.identityVersionText === null
        ? {}
        : { versionText: this.identityVersionText }),
      evidence: {
        sysnameCommand: "display current-configuration | include sysname",
        systemMacCommand: "display bridge mac-address",
        esnCommand: "display esn",
      },
    };
  }

  async readAccessVlan(input: { interfaceName: string }) {
    this.accessCalls.push("read");
    return {
      interfaceName: input.interfaceName,
      exists: true,
      linkType: this.accessLinkType,
      accessVlan: this.accessVlanId,
      explicitDefaultVlan: this.accessVlanId !== 1,
      prompt: "<Huawei>",
      output: `${input.interfaceName} access ${this.accessVlanId} -`,
    };
  }

  async applyAccessVlan(input: {
    interfaceName: string;
    vlanId: number;
  }) {
    this.accessCalls.push("apply");
    const before = await this.readAccessVlan(input);
    this.accessVlanId = input.vlanId;
    if (this.accessApplyResult === "failed") {
      return {
        status: "failed" as const,
        mutationAttempted: true,
        before,
        after: await this.readAccessVlan(input),
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock access apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified" as const,
      mutationAttempted: true,
      before,
      after: await this.readAccessVlan(input),
      output: "",
    };
  }

  async rollbackAccessVlan(input: {
    interfaceName: string;
    restore: {
      linkType: "access" | "trunk" | "hybrid" | null;
      accessVlan: number | null;
      explicitDefaultVlan: boolean;
    };
  }) {
    this.accessCalls.push("rollback");
    const before = await this.readAccessVlan(input);
    if (this.accessRollbackResult === "failed") {
      return {
        status: "failed" as const,
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock access rollback failure",
          details: {},
        },
      };
    }
    this.accessVlanId = input.restore.accessVlan ?? 1;
    return {
      status: "verified" as const,
      before,
      after: await this.readAccessVlan(input),
      output: "",
    };
  }

  async persistAccessVlan(input: {
    interfaceName: string;
    expectedVlan: number;
  }) {
    this.accessCalls.push("persist");
    this.accessPersistenceExpectedVlans.push(input.expectedVlan);
    const before = await this.readAccessVlan(input);
    if (this.accessPersistFailuresRemaining > 0) {
      this.accessPersistFailuresRemaining -= 1;
      return {
        status: "failed" as const,
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock access save failure",
          details: {},
        },
      };
    }
    return {
      status: "verified" as const,
      before,
      after: {
        ...before,
        accessVlan: input.expectedVlan,
        explicitDefaultVlan: input.expectedVlan !== 1,
      },
      output: "",
    };
  }

  async readTrunkVlan(input: {
    interfaceName: string;
  }): Promise<TrunkVlanObservation> {
    this.trunkCalls.push("read");
    return {
      interfaceName: input.interfaceName,
      exists: true,
      linkType: this.trunkLinkType,
      pvid: 1,
      allowedVlans: [...this.trunkAllowedVlans],
      allowsAll: this.trunkAllowsAll,
      explicitAllowedConfig: true,
      prompt: "<Huawei>",
      output: `${input.interfaceName} ${this.trunkLinkType} 1 -`,
    };
  }

  async applyTrunkVlan(input: {
    interfaceName: string;
    operation: "add" | "remove";
    vlanIds: number[];
  }): Promise<TrunkVlanApplyResult> {
    this.trunkCalls.push("apply");
    const before = await this.readTrunkVlan(input);
    const values = new Set(this.trunkAllowedVlans);
    for (const vlanId of input.vlanIds) {
      if (input.operation === "add") {
        values.add(vlanId);
      } else {
        values.delete(vlanId);
      }
    }
    this.trunkAllowedVlans = [...values].sort((left, right) => left - right);
    const after = await this.readTrunkVlan(input);
    if (this.trunkApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "mock trunk apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackTrunkVlan(input: {
    interfaceName: string;
    restore: {
      allowedVlans: number[];
      allowsAll: boolean;
      explicitAllowedConfig: boolean;
    };
  }): Promise<TrunkVlanRollbackResult> {
    this.trunkCalls.push("rollback");
    const before = await this.readTrunkVlan(input);
    if (this.trunkRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock trunk rollback failure",
          details: {},
        },
      };
    }
    this.trunkAllowedVlans = [...input.restore.allowedVlans];
    this.trunkAllowsAll = false;
    return {
      status: "verified",
      before,
      after: await this.readTrunkVlan(input),
      output: "",
    };
  }

  async persistTrunkVlan(input: {
    interfaceName: string;
    expectedVlanIds: number[];
    expectedAllowsAll: boolean;
  }): Promise<TrunkVlanPersistenceResult> {
    this.trunkCalls.push("persist");
    const before = {
      ...(await this.readTrunkVlan(input)),
      allowedVlans: [...this.savedTrunkAllowedVlans],
      linkType: this.savedTrunkLinkType,
    };
    if (this.trunkPersistFailuresRemaining > 0) {
      this.trunkPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock trunk save failure",
          details: {},
        },
      };
    }
    this.savedTrunkAllowedVlans = [...input.expectedVlanIds];
    this.savedTrunkLinkType = "trunk";
    return {
      status: "verified",
      before,
      after: {
        ...before,
        linkType: "trunk",
        allowedVlans: [...this.savedTrunkAllowedVlans],
      },
      output: "",
    };
  }

  #saveStatus(inSync: boolean): SaveStatusObservation {
    const hash = inSync ? "a".repeat(64) : "b".repeat(64);
    return {
      kind: "save_status",
      savedFileExists: this.saveFileExists,
      inSync,
      currentSha256: "a".repeat(64),
      savedSha256: this.saveFileExists ? hash : null,
      currentLineCount: 1,
      savedLineCount: this.saveFileExists ? 1 : null,
      ignoredCurrentCommentLines: 0,
      ignoredSavedCommentLines: this.saveFileExists ? 0 : null,
    };
  }

  async readSaveStatus(): Promise<SaveStatusObservation> {
    return this.#saveStatus(this.saveInSync);
  }

  async saveConfiguration(): Promise<SaveConfigurationResult> {
    this.saveAttempts += 1;
    const before = await this.readSaveStatus();
    if (this.saveFailuresRemaining > 0) {
      this.saveFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        attempts: this.saveAttempts,
        saved: false,
        inSync: false,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock save failure",
          details: { attempts: this.saveAttempts, systemBusy: true },
        },
      };
    }
    this.saveInSync = true;
    const after = await this.readSaveStatus();
    return {
      status: "verified",
      before,
      after,
      attempts: this.saveAttempts,
      saved: true,
      inSync: true,
      output: "Save the configuration successfully.",
    };
  }

  async readPortIsolation(input: {
    interfaceName: string;
  }): Promise<PortIsolationObservation> {
    this.portIsolationCalls.push("read");
    return {
      interfaceName: input.interfaceName,
      exists: this.portIsolationExists,
      enabled: this.portIsolationGroupId !== null,
      groupId: this.portIsolationGroupId,
      prompt: "<Huawei>",
      output: "",
    };
  }

  async readSavedPortIsolation(input: {
    interfaceName: string;
  }): Promise<PortIsolationObservation> {
    this.portIsolationCalls.push("read-saved");
    return {
      interfaceName: input.interfaceName,
      exists: this.savedPortIsolationExists,
      enabled: this.savedPortIsolationGroupId !== null,
      groupId: this.savedPortIsolationGroupId,
      prompt: "<Huawei>",
      output: "",
    };
  }

  async applyPortIsolation(input: {
    interfaceName: string;
    groupId: number;
  }): Promise<PortIsolationApplyResult> {
    this.portIsolationCalls.push("apply");
    const before = await this.readPortIsolation(input);
    this.portIsolationGroupId = input.groupId;
    const after = await this.readPortIsolation(input);
    if (this.portIsolationApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock port-isolation apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackPortIsolation(input: {
    interfaceName: string;
    restore: Pick<PortIsolationObservation, "enabled" | "groupId">;
  }): Promise<PortIsolationRollbackResult> {
    this.portIsolationCalls.push("rollback");
    const before = await this.readPortIsolation(input);
    if (this.portIsolationRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock port-isolation rollback failure",
          details: {},
        },
      };
    }
    this.portIsolationGroupId = input.restore.enabled
      ? input.restore.groupId
      : null;
    return {
      status: "verified",
      before,
      after: await this.readPortIsolation(input),
      output: "",
    };
  }

  async persistPortIsolation(input: {
    interfaceName: string;
    expectedEnabled: boolean;
    expectedGroupId: number | null;
  }): Promise<PortIsolationPersistenceResult> {
    this.portIsolationCalls.push("persist");
    const before = await this.readSavedPortIsolation(input);
    if (this.portIsolationPersistFailuresRemaining > 0) {
      this.portIsolationPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock port-isolation save failure",
          details: {},
        },
      };
    }
    this.savedPortIsolationExists = true;
    this.savedPortIsolationGroupId = input.expectedEnabled
      ? input.expectedGroupId
      : null;
    return {
      status: "verified",
      before,
      after: await this.readSavedPortIsolation(input),
      output: "",
    };
  }

  async readVlanifIp(input: { vlanId: number }): Promise<VlanifIpObservation> {
    this.vlanifCalls.push("read");
    return vlanif(
      input.vlanId,
      this.vlanifExists,
      this.vlanifIpAddress,
      this.vlanifPrefixLength,
    );
  }

  async readSavedVlanifIp(input: {
    vlanId: number;
  }): Promise<VlanifIpObservation> {
    this.vlanifCalls.push("read-saved");
    return vlanif(
      input.vlanId,
      this.vlanifSavedExists,
      this.vlanifSavedIpAddress,
      this.vlanifSavedPrefixLength,
    );
  }

  async readIpInterfaces(): Promise<IpInterfaceAddressObservation[]> {
    this.vlanifCalls.push("read-ip-interfaces");
    return structuredClone(this.vlanifIpInterfaces);
  }

  async readInterfaceIp(input: {
    interfaceName: string;
  }): Promise<VlanifIpObservation> {
    this.physicalInterfaceCalls.push("read");
    return physicalInterface(
      input.interfaceName,
      this.physicalInterfaceExists,
      this.physicalInterfaceIpAddress,
      this.physicalInterfacePrefixLength,
    );
  }

  async readSavedInterfaceIp(input: {
    interfaceName: string;
  }): Promise<VlanifIpObservation> {
    this.physicalInterfaceCalls.push("read-saved");
    return physicalInterface(
      input.interfaceName,
      this.physicalInterfaceSavedExists,
      this.physicalInterfaceSavedIpAddress,
      this.physicalInterfaceSavedPrefixLength,
    );
  }

  async applyInterfaceIp(input: {
    interfaceName: string;
    ipAddress: string;
    prefixLength: number;
  }): Promise<VlanifIpApplyResult> {
    this.physicalInterfaceCalls.push("apply");
    const before = await this.readInterfaceIp(input);
    this.physicalInterfaceExists = true;
    this.physicalInterfaceIpAddress = input.ipAddress;
    this.physicalInterfacePrefixLength = input.prefixLength;
    const after = await this.readInterfaceIp(input);
    if (this.physicalInterfaceApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock physical-interface apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackInterfaceIp(input: {
    interfaceName: string;
    restore: Pick<
      VlanifIpObservation,
      "exists" | "ipAddress" | "prefixLength" | "subnetMask"
    >;
  }): Promise<VlanifIpRollbackResult> {
    this.physicalInterfaceCalls.push("rollback");
    const before = await this.readInterfaceIp(input);
    if (this.physicalInterfaceRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock physical-interface rollback failure",
          details: {},
        },
      };
    }
    this.physicalInterfaceExists = input.restore.exists;
    this.physicalInterfaceIpAddress = input.restore.ipAddress;
    this.physicalInterfacePrefixLength = input.restore.prefixLength;
    return {
      status: "verified",
      before,
      after: await this.readInterfaceIp(input),
      output: "",
    };
  }

  async persistInterfaceIp(input: {
    interfaceName: string;
    expectedExists: boolean;
    expectedIpAddress: string | null;
    expectedPrefixLength: number | null;
  }): Promise<VlanifIpPersistenceResult> {
    this.physicalInterfaceCalls.push("persist");
    const before = await this.readSavedInterfaceIp(input);
    if (this.physicalInterfacePersistFailuresRemaining > 0) {
      this.physicalInterfacePersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock physical-interface save failure",
          details: {},
        },
      };
    }
    this.physicalInterfaceSavedExists = input.expectedExists;
    this.physicalInterfaceSavedIpAddress = input.expectedIpAddress;
    this.physicalInterfaceSavedPrefixLength = input.expectedPrefixLength;
    return {
      status: "verified",
      before,
      after: await this.readSavedInterfaceIp(input),
      output: "",
    };
  }

  async applyVlanifIp(input: {
    vlanId: number;
    ipAddress: string;
    prefixLength: number;
  }): Promise<VlanifIpApplyResult> {
    this.vlanifCalls.push("apply");
    const before = await this.readVlanifIp(input);
    this.vlanifExists = true;
    this.vlanifIpAddress = input.ipAddress;
    this.vlanifPrefixLength = input.prefixLength;
    const after = await this.readVlanifIp(input);
    if (this.vlanifApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock Vlanif apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackVlanifIp(input: {
    vlanId: number;
    restore: { exists: boolean };
  }): Promise<VlanifIpRollbackResult> {
    this.vlanifCalls.push("rollback");
    const before = await this.readVlanifIp(input);
    if (this.vlanifRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock Vlanif rollback failure",
          details: {},
        },
      };
    }
    this.vlanifExists = input.restore.exists;
    this.vlanifIpAddress = null;
    this.vlanifPrefixLength = null;
    return {
      status: "verified",
      before,
      after: await this.readVlanifIp(input),
      output: "",
    };
  }

  async persistVlanifIp(input: {
    vlanId: number;
    expectedExists: boolean;
    expectedIpAddress: string | null;
    expectedPrefixLength: number | null;
  }): Promise<VlanifIpPersistenceResult> {
    this.vlanifCalls.push("persist");
    const before = await this.readSavedVlanifIp(input);
    if (this.vlanifPersistFailuresRemaining > 0) {
      this.vlanifPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock Vlanif save failure",
          details: {},
        },
      };
    }
    this.vlanifSavedExists = input.expectedExists;
    if (input.expectedIpAddress !== null) {
      this.vlanifSavedIpAddress = input.expectedIpAddress;
      this.vlanifSavedPrefixLength = input.expectedPrefixLength;
    } else if (input.expectedExists && this.vlanifExists && this.vlanifIpAddress) {
      this.vlanifSavedIpAddress = this.vlanifIpAddress;
      this.vlanifSavedPrefixLength = this.vlanifPrefixLength;
    } else {
      this.vlanifSavedIpAddress = null;
      this.vlanifSavedPrefixLength = null;
    }
    return {
      status: "verified",
      before,
      after: await this.readSavedVlanifIp(input),
      output: "",
    };
  }

  async readStaticRoutes(): Promise<StaticRouteTableObservation> {
    this.staticRouteCalls.push("read");
    return {
      routes: structuredClone(this.staticRoutes),
      prompt: "<Huawei>",
      output: "",
    };
  }

  async readSavedStaticRoutes(): Promise<StaticRouteTableObservation> {
    this.staticRouteCalls.push("read-saved");
    return {
      routes: structuredClone(this.savedStaticRoutes),
      prompt: "<Huawei>",
      output: "",
    };
  }

  async applyStaticRoute(input: {
    operation: "add" | "remove";
    destination: string;
    prefixLength: number;
    nextHop: string;
    preference: number | null;
  }): Promise<StaticRouteApplyResult> {
    this.staticRouteCalls.push("apply");
    this.orderedCalls.push("apply:static-route");
    const before =
      findFakeStaticRoute(this.staticRoutes, input) ??
      staticRoute({
        ...input,
        exists: false,
      });
    if (input.operation === "add") {
      this.staticRoutes = [
        ...this.staticRoutes,
        staticRoute({ ...input, exists: true }),
      ];
    } else {
      this.staticRoutes = this.staticRoutes.filter(
        (route) => findFakeStaticRoute([route], input) === undefined,
      );
    }
    const after =
      findFakeStaticRoute(this.staticRoutes, input) ??
      staticRoute({
        ...input,
        exists: false,
      });
    if (this.staticRouteApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock static-route apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackStaticRoute(input: {
    route: {
      destination: string;
      prefixLength: number;
      nextHop: string;
      preference: number | null;
    };
    restoreExists: boolean;
  }): Promise<StaticRouteRollbackResult> {
    this.staticRouteCalls.push("rollback");
    this.orderedCalls.push("rollback:static-route");
    const before =
      findFakeStaticRoute(this.staticRoutes, input.route) ??
      staticRoute({ ...input.route, exists: false });
    if (this.staticRouteRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock static-route rollback failure",
          details: {},
        },
      };
    }
    if (input.restoreExists) {
      if (findFakeStaticRoute(this.staticRoutes, input.route) === undefined) {
        this.staticRoutes = [
          ...this.staticRoutes,
          staticRoute({ ...input.route, exists: true }),
        ];
      }
    } else {
      this.staticRoutes = this.staticRoutes.filter(
        (route) =>
          findFakeStaticRoute([route], input.route) === undefined,
      );
    }
    const after =
      findFakeStaticRoute(this.staticRoutes, input.route) ??
      staticRoute({ ...input.route, exists: false });
    return {
      status:
        input.restoreExists ? (after.exists ? "verified" : "failed") : (!after.exists ? "verified" : "failed"),
      before,
      after,
      output: "",
    };
  }

  async persistStaticRoute(input: {
    expectedExists: boolean;
    route: {
      destination: string;
      prefixLength: number;
      nextHop: string;
      preference: number | null;
    };
  }): Promise<StaticRoutePersistenceResult> {
    this.staticRouteCalls.push("persist");
    const before =
      findFakeStaticRoute(this.savedStaticRoutes, input.route) ??
      staticRoute({ ...input.route, exists: false });
    if (this.staticRoutePersistFailuresRemaining > 0) {
      this.staticRoutePersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock static-route save failure",
          details: {},
        },
      };
    }
    if (input.expectedExists) {
      if (findFakeStaticRoute(this.savedStaticRoutes, input.route) === undefined) {
        this.savedStaticRoutes = [
          ...this.savedStaticRoutes,
          staticRoute({ ...input.route, exists: true }),
        ];
      }
    } else {
      this.savedStaticRoutes = this.savedStaticRoutes.filter(
        (route) =>
          findFakeStaticRoute([route], input.route) === undefined,
      );
    }
    const after =
      findFakeStaticRoute(this.savedStaticRoutes, input.route) ??
      staticRoute({ ...input.route, exists: false });
    return {
      status: "verified",
      before,
      after,
      output: "",
    };
  }

  async readOspfConfiguration(): Promise<OspfConfigurationObservation> {
    this.ospfCalls.push("read");
    return {
      processIds: [...this.ospfProcessIds],
      networks: structuredClone(this.ospfNetworks),
      areas: structuredClone(this.ospfAreas),
      prompt: "<Huawei>",
      output: "",
    };
  }

  async readSavedOspfConfiguration(): Promise<OspfConfigurationObservation> {
    this.ospfCalls.push("read-saved");
    return {
      processIds: [...this.savedOspfProcessIds],
      networks: structuredClone(this.savedOspfNetworks),
      areas: structuredClone(this.savedOspfAreas),
      prompt: "<Huawei>",
      output: "",
    };
  }

  async applyOspfNetwork(input: {
    operation: "add" | "remove";
    processId: number;
    areaId: string;
    network: string;
    prefixLength: number;
  }): Promise<OspfNetworkApplyResult> {
    this.ospfCalls.push("apply");
    const before = fakeOspfObservation(
      this.ospfProcessIds,
      this.ospfNetworks,
      input,
    );
    if (!this.ospfProcessIds.includes(input.processId)) {
      this.ospfProcessIds.push(input.processId);
    }
    if (input.operation === "add") {
      if (!findFakeOspfNetwork(this.ospfNetworks, input)) {
        this.ospfNetworks.push({
          ...input,
          wildcard: wildcardFromPrefix(input.prefixLength),
        });
      }
    } else {
      this.ospfNetworks = this.ospfNetworks.filter(
        (network) => !sameFakeOspfTarget(network, input),
      );
    }
    const after = fakeOspfObservation(
      this.ospfProcessIds,
      this.ospfNetworks,
      input,
    );
    if (this.ospfApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock OSPF apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackOspfNetwork(input: {
    target: {
      processId: number;
      areaId: string;
      network: string;
      prefixLength: number;
    };
    restoreNetworkExists: boolean;
    restoreProcessExists: boolean;
  }): Promise<OspfNetworkRollbackResult> {
    this.ospfCalls.push("rollback");
    const before = fakeOspfObservation(
      this.ospfProcessIds,
      this.ospfNetworks,
      input.target,
    );
    if (this.ospfRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock OSPF rollback failure",
          details: {},
        },
      };
    }
    if (!input.restoreProcessExists) {
      this.ospfProcessIds = this.ospfProcessIds.filter(
        (processId) => processId !== input.target.processId,
      );
      this.ospfNetworks = this.ospfNetworks.filter(
        (network) => network.processId !== input.target.processId,
      );
    } else {
      if (!this.ospfProcessIds.includes(input.target.processId)) {
        this.ospfProcessIds.push(input.target.processId);
      }
      this.ospfNetworks = this.ospfNetworks.filter(
        (network) => !sameFakeOspfTarget(network, input.target),
      );
      if (input.restoreNetworkExists) {
        this.ospfNetworks.push({
          ...input.target,
          wildcard: wildcardFromPrefix(input.target.prefixLength),
        });
      }
    }
    const after = fakeOspfObservation(
      this.ospfProcessIds,
      this.ospfNetworks,
      input.target,
    );
    return {
      status: "verified",
      before,
      after,
      output: "",
    };
  }

  async persistOspfNetwork(input: {
    target: {
      processId: number;
      areaId: string;
      network: string;
      prefixLength: number;
    };
    expectedExists: boolean;
    expectedProcessExists: boolean;
  }): Promise<OspfNetworkPersistenceResult> {
    this.ospfCalls.push("persist");
    const before = fakeOspfObservation(
      this.savedOspfProcessIds,
      this.savedOspfNetworks,
      input.target,
    );
    if (this.ospfPersistFailuresRemaining > 0) {
      this.ospfPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock OSPF save failure",
          details: {},
        },
      };
    }
    if (input.expectedProcessExists) {
      if (!this.savedOspfProcessIds.includes(input.target.processId)) {
        this.savedOspfProcessIds.push(input.target.processId);
      }
    } else {
      this.savedOspfProcessIds = this.savedOspfProcessIds.filter(
        (processId) => processId !== input.target.processId,
      );
    }
    this.savedOspfNetworks = this.savedOspfNetworks.filter(
      (network) => !sameFakeOspfTarget(network, input.target),
    );
    if (input.expectedExists) {
      this.savedOspfNetworks.push({
        ...input.target,
        wildcard: wildcardFromPrefix(input.target.prefixLength),
      });
    }
    return {
      status: "verified",
      before,
      after: fakeOspfObservation(
        this.savedOspfProcessIds,
        this.savedOspfNetworks,
        input.target,
      ),
      output: "",
    };
  }

  async applyOspfAreaAuth(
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
  ): Promise<OspfAreaAuthApplyResult> {
    this.ospfAreaAuthCalls.push("apply");
    const before = findFakeOspfAreaAuth(
      this.ospfAreas,
      input.processId,
      input.areaId,
    );
    this.ospfAreas = this.ospfAreas.filter(
      (area) =>
        area.processId !== input.processId || area.areaId !== input.areaId,
    );
    if (input.operation === "set") {
      this.ospfAreas.push(
        fakeOspfAreaAuth(input.processId, input.areaId, {
          authMode: input.mode,
          keyId: input.keyId,
        }),
      );
    }
    const after = findFakeOspfAreaAuth(
      this.ospfAreas,
      input.processId,
      input.areaId,
    );
    if (this.ospfAreaAuthApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock OSPF area authentication apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackOspfAreaAuth(input: {
    processId: number;
    areaId: string;
    restore: OspfAreaAuthObservation | null;
    restoreProcessExists: boolean;
  }): Promise<OspfAreaAuthRollbackResult> {
    this.ospfAreaAuthCalls.push("rollback");
    const before = findFakeOspfAreaAuth(
      this.ospfAreas,
      input.processId,
      input.areaId,
    );
    if (this.ospfAreaAuthRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock OSPF area authentication rollback failure",
          details: {},
        },
      };
    }
    if (
      !input.restoreProcessExists &&
      this.ospfProcessIds.includes(input.processId)
    ) {
      this.ospfProcessIds = this.ospfProcessIds.filter(
        (processId) => processId !== input.processId,
      );
      this.ospfAreas = this.ospfAreas.filter(
        (area) => area.processId !== input.processId,
      );
    } else {
      this.ospfAreas = this.ospfAreas.filter(
        (area) =>
          area.processId !== input.processId || area.areaId !== input.areaId,
      );
      if (input.restore !== null) {
        this.ospfAreas.push(structuredClone(input.restore));
      }
    }
    return {
      status: "verified",
      before,
      after: findFakeOspfAreaAuth(
        this.ospfAreas,
        input.processId,
        input.areaId,
      ),
      output: "",
    };
  }

  async persistOspfAreaAuth(input: {
    processId: number;
    areaId: string;
    expectedAuth: OspfAreaAuthObservation | null;
    expectedProcessExists: boolean;
  }): Promise<OspfAreaAuthPersistenceResult> {
    this.ospfAreaAuthCalls.push("persist");
    const before = findFakeOspfAreaAuth(
      this.savedOspfAreas,
      input.processId,
      input.areaId,
    );
    if (this.ospfAreaAuthPersistFailuresRemaining > 0) {
      this.ospfAreaAuthPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock OSPF area authentication save failure",
          details: {},
        },
      };
    }
    if (input.expectedProcessExists) {
      if (!this.savedOspfProcessIds.includes(input.processId)) {
        this.savedOspfProcessIds.push(input.processId);
      }
    } else {
      this.savedOspfProcessIds = this.savedOspfProcessIds.filter(
        (processId) => processId !== input.processId,
      );
    }
    this.savedOspfAreas = this.savedOspfAreas.filter(
      (area) =>
        area.processId !== input.processId || area.areaId !== input.areaId,
    );
    if (input.expectedAuth !== null) {
      this.savedOspfAreas.push(structuredClone(input.expectedAuth));
    }
    return {
      status: "verified",
      before,
      after: findFakeOspfAreaAuth(
        this.savedOspfAreas,
        input.processId,
        input.areaId,
      ),
      output: "",
    };
  }

  async readStpPriority(): Promise<StpPriorityObservation> {
    this.stpCalls.push("read");
    return stpPriorityObservation(
      this.stpPriority,
      this.stpExplicitPriority,
    );
  }

  async readSavedStpPriority(): Promise<StpPriorityObservation> {
    this.stpCalls.push("read-saved");
    return {
      ...stpPriorityObservation(
        this.savedStpPriority,
        this.savedStpExplicitPriority,
      ),
      brief: null,
    };
  }

  async applyStpPriority(input: {
    priority: number;
  }): Promise<StpPriorityApplyResult> {
    this.stpCalls.push("apply");
    const before = await this.readStpPriority();
    this.stpCommands.push(
      input.priority === 32768
        ? "undo stp priority"
        : `stp priority ${input.priority}`,
    );
    this.stpPriority = input.priority;
    this.stpExplicitPriority = input.priority !== 32768;
    const after = await this.readStpPriority();
    if (this.stpApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock STP priority apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackStpPriority(input: {
    restore: Pick<StpPriorityObservation, "priority" | "explicitPriority">;
  }): Promise<StpPriorityRollbackResult> {
    this.stpCalls.push("rollback");
    const before = await this.readStpPriority();
    if (this.stpRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock STP priority rollback failure",
          details: {},
        },
      };
    }
    this.stpCommands.push(
      input.restore.priority === 32768 && !input.restore.explicitPriority
        ? "undo stp priority"
        : `stp priority ${input.restore.priority}`,
    );
    this.stpPriority = input.restore.priority;
    this.stpExplicitPriority = input.restore.explicitPriority;
    return {
      status: "verified",
      before,
      after: await this.readStpPriority(),
      output: "",
    };
  }

  async persistStpPriority(input: {
    expectedPriority: number;
    expectedExplicitPriority: boolean;
  }): Promise<StpPriorityPersistenceResult> {
    this.stpCalls.push("persist");
    const before = await this.readSavedStpPriority();
    if (this.stpPersistFailuresRemaining > 0) {
      this.stpPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock STP priority save failure",
          details: {},
        },
      };
    }
    this.savedStpPriority = input.expectedPriority;
    this.savedStpExplicitPriority = input.expectedExplicitPriority;
    return {
      status: "verified",
      before,
      after: await this.readSavedStpPriority(),
      output: "",
    };
  }

  async readDhcpPool(input: {
    poolName: string;
  }): Promise<DhcpPoolObservation> {
    this.dhcpCalls.push("read");
    return dhcpObservation(
      input.poolName,
      this.dhcpEnabled,
      this.dhcpPools,
    );
  }

  async readSavedDhcpPool(input: {
    poolName: string;
  }): Promise<DhcpPoolObservation> {
    this.dhcpCalls.push("read-saved");
    return dhcpObservation(
      input.poolName,
      this.savedDhcpEnabled,
      this.savedDhcpPools,
    );
  }

  async readDhcpPoolUsage(input: {
    poolName: string;
  }): Promise<DhcpPoolUsageObservation> {
    this.dhcpCalls.push("read-usage");
    const exists =
      this.dhcpPoolUsageExists &&
      this.dhcpPools.some(
        (pool) =>
          pool.poolName.toLowerCase() === input.poolName.toLowerCase(),
      );
    return {
      poolName: input.poolName,
      exists,
      used: exists ? this.dhcpPoolUsed : null,
      total: exists ? 253 : null,
      prompt: "<Huawei>",
      output: "",
    };
  }

  async applyDhcpPool(
    input:
      | {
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
          operation: "remove";
          poolName: string;
        },
  ): Promise<DhcpPoolApplyResult> {
    this.dhcpCalls.push("apply");
    const before = await this.readDhcpPool(input);
    if (input.operation === "create") {
      this.dhcpPools = this.dhcpPools.filter(
        (pool) =>
          pool.poolName.toLowerCase() !== input.poolName.toLowerCase(),
      );
      this.dhcpPools.push(
        dhcpPoolDefinition({
          poolName: input.poolName,
          network: input.network,
          prefixLength: input.prefixLength,
          subnetMask: input.subnetMask,
          gateway: input.gateway,
          dnsList: [...input.dnsList],
          option43IpList: [...input.option43IpList],
        }),
      );
      this.dhcpEnabled = true;
      this.dhcpCommands.push(
        ...(before.dhcpEnabled ? [] : ["dhcp enable"]),
        `ip pool ${input.poolName}`,
        `network ${input.network} mask ${input.subnetMask}`,
        `gateway-list ${input.gateway}`,
        `dns-list ${input.dnsList.join(" ")}`,
        ...(input.option43IpList.length === 0
          ? []
          : [
              `option 43 sub-option 2 ip-address ${input.option43IpList.join(" ")}`,
            ]),
      );
    } else {
      this.dhcpPools = this.dhcpPools.filter(
        (pool) =>
          pool.poolName.toLowerCase() !== input.poolName.toLowerCase(),
      );
      this.dhcpCommands.push(`undo ip pool ${input.poolName}`);
    }
    const after = await this.readDhcpPool(input);
    if (this.dhcpApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock DHCP pool apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackDhcpPool(input: {
    poolName: string;
    restorePool: DhcpPoolDefinition | null;
    restoreDhcpEnabled: boolean;
  }): Promise<DhcpPoolRollbackResult> {
    this.dhcpCalls.push("rollback");
    const before = await this.readDhcpPool(input);
    if (this.dhcpRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock DHCP pool rollback failure",
          details: {},
        },
      };
    }
    this.dhcpPools = this.dhcpPools.filter(
      (pool) =>
        pool.poolName.toLowerCase() !== input.poolName.toLowerCase(),
    );
    if (input.restorePool !== null) {
      this.dhcpPools.push({
        ...input.restorePool,
        dnsList: [...input.restorePool.dnsList],
      });
    }
    this.dhcpEnabled = input.restoreDhcpEnabled;
    this.dhcpCommands.push(
      ...(input.restorePool === null
        ? [
            `undo ip pool ${input.poolName}`,
            ...(!input.restoreDhcpEnabled && this.dhcpPools.length === 0
              ? ["undo dhcp enable"]
              : []),
          ]
        : [
            ...(input.restoreDhcpEnabled ? ["dhcp enable"] : []),
            `ip pool ${input.restorePool.poolName}`,
            `network ${input.restorePool.network} mask ${input.restorePool.subnetMask}`,
            ...((input.restorePool.option43IpList ?? []).length === 0
              ? []
              : [
                  `option 43 sub-option 2 ip-address ${(input.restorePool.option43IpList ?? []).join(" ")}`,
                ]),
          ]),
    );
    return {
      status: "verified",
      before,
      after: await this.readDhcpPool(input),
      output: "",
    };
  }

  async persistDhcpPool(input: {
    poolName: string;
    expectedPool: DhcpPoolDefinition | null;
    expectedDhcpEnabled: boolean;
  }): Promise<DhcpPoolPersistenceResult> {
    this.dhcpCalls.push("persist");
    const before = await this.readSavedDhcpPool(input);
    if (this.dhcpPersistFailuresRemaining > 0) {
      this.dhcpPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock DHCP pool save failure",
          details: {},
        },
      };
    }
    this.savedDhcpPools = this.savedDhcpPools.filter(
      (pool) =>
        pool.poolName.toLowerCase() !== input.poolName.toLowerCase(),
    );
    if (input.expectedPool !== null) {
      this.savedDhcpPools.push({
        ...input.expectedPool,
        dnsList: [...input.expectedPool.dnsList],
      });
    }
    this.savedDhcpEnabled = input.expectedDhcpEnabled;
    return {
      status: "verified",
      before,
      after: await this.readSavedDhcpPool(input),
      output: "",
    };
  }

  async readVrrpGroup(input: {
    vlanId: number;
    vrid: number;
  }): Promise<VrrpGroupObservation> {
    this.vrrpCalls.push("read");
    return (
      findFakeVrrpGroup(this.vrrpGroups, input.vlanId, input.vrid) ??
      absentVrrpGroup(input.vlanId, input.vrid)
    );
  }

  async readSavedVrrpGroup(input: {
    vlanId: number;
    vrid: number;
  }): Promise<VrrpGroupObservation> {
    this.vrrpCalls.push("read-saved");
    return (
      findFakeVrrpGroup(this.savedVrrpGroups, input.vlanId, input.vrid) ??
      absentVrrpGroup(input.vlanId, input.vrid)
    );
  }

  async applyVrrpGroup(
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
  ): Promise<VrrpGroupApplyResult> {
    this.vrrpCalls.push("apply");
    const before = await this.readVrrpGroup(input);
    this.vrrpGroups = this.vrrpGroups.filter(
      (group) =>
        group.interfaceName.toLowerCase() !==
          `Vlanif${input.vlanId}`.toLowerCase() ||
        group.vrid !== input.vrid,
    );
    if (input.operation === "create") {
      this.vrrpGroups.push(
        fakeVrrpGroup(input.vlanId, input.vrid, {
          virtualIp: input.virtualIp,
          priority: input.priority ?? 100,
          explicitPriority: input.priority !== null,
        }),
      );
    }
    const after = await this.readVrrpGroup(input);
    if (this.vrrpApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock VRRP apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackVrrpGroup(input: {
    vlanId: number;
    vrid: number;
    restore: Pick<
      VrrpGroupObservation,
      "exists" | "virtualIp" | "priority" | "explicitPriority"
    >;
  }): Promise<VrrpGroupRollbackResult> {
    this.vrrpCalls.push("rollback");
    const before = await this.readVrrpGroup(input);
    if (this.vrrpRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock VRRP rollback failure",
          details: {},
        },
      };
    }
    this.vrrpGroups = this.vrrpGroups.filter(
      (group) =>
        group.interfaceName.toLowerCase() !==
          `Vlanif${input.vlanId}`.toLowerCase() ||
        group.vrid !== input.vrid,
    );
    if (input.restore.exists) {
      this.vrrpGroups.push(
        fakeVrrpGroup(input.vlanId, input.vrid, {
          virtualIp: input.restore.virtualIp,
          priority: input.restore.priority,
          explicitPriority: input.restore.explicitPriority,
        }),
      );
    }
    return {
      status: "verified",
      before,
      after: await this.readVrrpGroup(input),
      output: "",
    };
  }

  async persistVrrpGroup(input: {
    vlanId: number;
    vrid: number;
    expectedExists: boolean;
    expectedVirtualIp: string | null;
    expectedPriority: number;
    expectedExplicitPriority: boolean;
  }): Promise<VrrpGroupPersistenceResult> {
    this.vrrpCalls.push("persist");
    const before = await this.readSavedVrrpGroup(input);
    if (this.vrrpPersistFailuresRemaining > 0) {
      this.vrrpPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock VRRP save failure",
          details: {},
        },
      };
    }
    this.savedVrrpGroups = this.savedVrrpGroups.filter(
      (group) =>
        group.interfaceName.toLowerCase() !==
          `Vlanif${input.vlanId}`.toLowerCase() ||
        group.vrid !== input.vrid,
    );
    if (input.expectedExists) {
      this.savedVrrpGroups.push(
        fakeVrrpGroup(input.vlanId, input.vrid, {
          virtualIp: input.expectedVirtualIp,
          priority: input.expectedPriority,
          explicitPriority: input.expectedExplicitPriority,
        }),
      );
    }
    return {
      status: "verified",
      before,
      after: await this.readSavedVrrpGroup(input),
      output: "",
    };
  }

  async readCapwapSource(): Promise<CapwapSourceObservation> {
    this.capwapCalls.push("read");
    return capwapSource(this.capwapSourceVlanId);
  }

  async readSavedCapwapSource(): Promise<CapwapSourceObservation> {
    this.capwapCalls.push("read-saved");
    return capwapSource(this.savedCapwapSourceVlanId);
  }

  async applyCapwapSource(
    input:
      | { operation: "set"; vlanId: number }
      | { operation: "remove" },
  ): Promise<CapwapSourceApplyResult> {
    this.capwapCalls.push("apply");
    const before = await this.readCapwapSource();
    this.capwapSourceVlanId =
      input.operation === "set" ? input.vlanId : null;
    const after = await this.readCapwapSource();
    if (this.capwapApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock CAPWAP apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackCapwapSource(input: {
    restoreVlanId: number | null;
  }): Promise<CapwapSourceRollbackResult> {
    this.capwapCalls.push("rollback");
    const before = await this.readCapwapSource();
    if (this.capwapRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock CAPWAP rollback failure",
          details: {},
        },
      };
    }
    this.capwapSourceVlanId = input.restoreVlanId;
    return {
      status: "verified",
      before,
      after: await this.readCapwapSource(),
      output: "",
    };
  }

  async persistCapwapSource(input: {
    expectedVlanId: number | null;
  }): Promise<CapwapSourcePersistenceResult> {
    this.capwapCalls.push("persist");
    const before = await this.readSavedCapwapSource();
    if (this.capwapPersistFailuresRemaining > 0) {
      this.capwapPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock CAPWAP save failure",
          details: {},
        },
      };
    }
    this.savedCapwapSourceVlanId = input.expectedVlanId;
    return {
      status: "verified",
      before,
      after: await this.readSavedCapwapSource(),
      output: "",
    };
  }

  async readWlanService(input: {
    profileName: string;
    apGroup: string;
    wlanId: number;
    radio: 0 | 1 | "all";
  }): Promise<WlanServiceObservation> {
    this.wlanCalls.push("read");
    return fakeWlanServiceObservation(this.wlanService, input);
  }

  async readSavedWlanService(input: {
    profileName: string;
    apGroup: string;
    wlanId: number;
    radio: 0 | 1 | "all";
  }): Promise<WlanServiceObservation> {
    this.wlanCalls.push("read-saved");
    return fakeWlanServiceObservation(this.savedWlanService, input);
  }

  async applyWlanService(
    input:
      | {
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
          operation: "remove";
          profileName: string;
          apGroup: string;
          wlanId: number;
          radio: 0 | 1 | "all";
        },
  ): Promise<WlanServiceApplyResult> {
    this.wlanCalls.push("apply");
    const before = await this.readWlanService(input);
    this.wlanService =
      input.operation === "remove"
        ? null
        : fakeWlanServiceObservation(null, input, {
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
            exists: true,
            cipher:
              input.securityMode === "wpa2-psk-aes"
                ? "%$%$mock-cipher%$%$"
                : null,
          });
    const after = await this.readWlanService(input);
    if (this.wlanApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock WLAN apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackWlanService(input: {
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
    this.wlanCalls.push("rollback");
    const before = await this.readWlanService(input);
    if (this.wlanRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock WLAN rollback failure",
          details: {},
        },
      };
    }
    this.wlanService = fakeWlanServiceObservation(null, input, {
      ...input.restore,
      exists:
        input.restore.apGroupExists ||
        input.restore.securityProfileExists ||
        input.restore.ssidProfileExists ||
        input.restore.vapProfileExists ||
        input.restore.bindingExists,
    });
    return {
      status: "verified",
      before,
      after: await this.readWlanService(input),
      output: "",
    };
  }

  async persistWlanService(input: {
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
    this.wlanCalls.push("persist");
    const before = await this.readSavedWlanService(input);
    if (this.wlanPersistFailuresRemaining > 0) {
      this.wlanPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock WLAN save failure",
          details: {},
        },
      };
    }
    this.savedWlanService =
      fakeWlanServiceObservation(null, input, {
        ...input.expected,
        exists:
          input.expected.apGroupExists ||
          input.expected.securityProfileExists ||
          input.expected.ssidProfileExists ||
          input.expected.vapProfileExists ||
          input.expected.bindingExists,
        cipher:
          input.expected.securityMode === "wpa2-psk-aes"
            ? "%$%$mock-saved-cipher%$%$"
            : null,
      });
    return {
      status: "verified",
      before,
      after: await this.readSavedWlanService(input),
      output: "",
    };
  }

  async readWlanApRegistration(input: {
    apId: number;
  }): Promise<WlanApConfigObservation> {
    this.wlanApCalls.push("read");
    return fakeWlanApConfigObservation(this.wlanApRegistrations, input.apId);
  }

  async readWlanApRegistry(): Promise<WlanApConfigObservation[]> {
    this.wlanApCalls.push("read-registry");
    return structuredClone(this.wlanApRegistrations);
  }

  async readSavedWlanApRegistration(input: {
    apId: number;
  }): Promise<WlanApConfigObservation> {
    this.wlanApCalls.push("read-saved");
    return fakeWlanApConfigObservation(
      this.savedWlanApRegistrations,
      input.apId,
    );
  }

  async readSavedWlanApRegistry(): Promise<WlanApConfigObservation[]> {
    this.wlanApCalls.push("read-saved-registry");
    return structuredClone(this.savedWlanApRegistrations);
  }

  async readWlanApGroups(): Promise<WlanApGroupObservation> {
    this.wlanApCalls.push("read-groups");
    return {
      groups: this.wlanApGroups,
      prompt: "<Huawei>",
      output: "",
    };
  }

  async readSavedWlanApGroups(): Promise<WlanApGroupObservation> {
    this.wlanApCalls.push("read-saved-groups");
    return {
      groups: this.savedWlanApGroups,
      prompt: "<Huawei>",
      output: "",
    };
  }

  async applyWlanAp(
    input:
      | {
          operation: "register";
          apId: number;
          apMac: string;
          apName: string;
          apGroup: string;
        }
      | {
          operation: "remove";
          apId: number;
        },
  ): Promise<WlanApApplyResult> {
    this.wlanApCalls.push("apply");
    const before = await this.readWlanApRegistration({
      apId: input.apId,
    });
    if (input.operation === "register") {
      const observation: WlanApConfigObservation = {
        apId: input.apId,
        exists: true,
        macAddress: input.apMac.toLowerCase(),
        name: input.apName,
        group: input.apGroup,
        prompt: "<Huawei>",
        output: "",
      };
      this.wlanApRegistrations = [
        ...this.wlanApRegistrations.filter((entry) => entry.apId !== input.apId),
        observation,
      ];
    } else {
      this.wlanApRegistrations = this.wlanApRegistrations.filter(
        (entry) => entry.apId !== input.apId,
      );
    }
    const after = await this.readWlanApRegistration({
      apId: input.apId,
    });
    if (this.wlanApApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_VERIFY_FAILED",
          message: "mock WLAN AP apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackWlanAp(input: {
    apId: number;
    restore: Pick<
      WlanApConfigObservation,
      "exists" | "macAddress" | "name" | "group"
    >;
  }): Promise<WlanApRollbackResult> {
    this.wlanApCalls.push("rollback");
    const before = await this.readWlanApRegistration({
      apId: input.apId,
    });
    if (this.wlanApRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock WLAN AP rollback failure",
          details: {},
        },
      };
    }
    this.wlanApRegistrations = input.restore.exists
      ? [
          ...this.wlanApRegistrations.filter(
            (entry) => entry.apId !== input.apId,
          ),
          {
            apId: input.apId,
            exists: true,
            macAddress: input.restore.macAddress,
            name: input.restore.name,
            group: input.restore.group,
            prompt: "<Huawei>",
            output: "",
          },
        ]
      : this.wlanApRegistrations.filter(
          (entry) => entry.apId !== input.apId,
        );
    return {
      status: "verified",
      before,
      after: await this.readWlanApRegistration({ apId: input.apId }),
      output: "",
    };
  }

  async persistWlanAp(input: {
    apId: number;
    expected: Pick<
      WlanApConfigObservation,
      "exists" | "macAddress" | "name" | "group"
    >;
  }): Promise<WlanApPersistenceResult> {
    this.wlanApCalls.push("persist");
    const before = await this.readSavedWlanApRegistration({
      apId: input.apId,
    });
    if (this.wlanApPersistFailuresRemaining > 0) {
      this.wlanApPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock WLAN AP save failure",
          details: {},
        },
      };
    }
    this.savedWlanApRegistrations = input.expected.exists
      ? [
          ...this.savedWlanApRegistrations.filter(
            (entry) => entry.apId !== input.apId,
          ),
          {
            apId: input.apId,
            exists: true,
            macAddress: input.expected.macAddress,
            name: input.expected.name,
            group: input.expected.group,
            prompt: "<Huawei>",
            output: "",
          },
        ]
      : this.savedWlanApRegistrations.filter(
          (entry) => entry.apId !== input.apId,
        );
    return {
      status: "verified",
      before,
      after: await this.readSavedWlanApRegistration({ apId: input.apId }),
      output: "",
    };
  }

  async readNatOutbound(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<NatOutboundObservation> {
    this.natCalls.push("read-outbound");
    return fakeNatOutboundObservation(this.natOutbounds, input.interfaceName);
  }

  async readSavedNatOutbound(input: {
    port: number;
    expectedModel: string;
    interfaceName: string;
  }): Promise<NatOutboundObservation> {
    this.natCalls.push("read-saved-outbound");
    return fakeNatOutboundObservation(
      this.savedNatOutbounds,
      input.interfaceName,
    );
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
    this.natCalls.push("apply-outbound");
    const before = fakeNatOutboundObservation(
      this.natOutbounds,
      input.interfaceName,
    );
    if (input.operation === "set") {
      this.natOutbounds = [
        ...this.natOutbounds.filter(
          (entry) => entry.interfaceName !== input.interfaceName,
        ),
        {
          interfaceName: input.interfaceName,
          aclNumber: input.aclNumber,
          mode: input.mode,
          addressGroupId: input.addressGroupId,
          noPat: input.noPat,
          exists: true,
          prompt: "<Huawei>",
          output: "",
        },
      ];
      this.applyFakeNatSources(input);
    } else {
      this.natOutbounds = this.natOutbounds.filter(
        (entry) => entry.interfaceName !== input.interfaceName,
      );
    }
    const after = fakeNatOutboundObservation(
      this.natOutbounds,
      input.interfaceName,
    );
    if (this.natApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "mock NAT outbound apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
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
    this.natCalls.push("rollback-outbound");
    const before = fakeNatOutboundObservation(
      this.natOutbounds,
      input.interfaceName,
    );
    if (this.natRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock NAT outbound rollback failure",
          details: {},
        },
      };
    }
    if (input.restoreExists) {
      this.natOutbounds = [
        ...this.natOutbounds.filter(
          (entry) => entry.interfaceName !== input.interfaceName,
        ),
        {
          interfaceName: input.interfaceName,
          aclNumber: input.aclNumber,
          mode: input.mode,
          addressGroupId: input.addressGroupId,
          noPat: input.noPat,
          exists: true,
          prompt: "<Huawei>",
          output: "",
        },
      ];
    } else {
      this.natOutbounds = this.natOutbounds.filter(
        (entry) => entry.interfaceName !== input.interfaceName,
      );
    }
    if (!input.beforeAclExists && input.sourceNetworks.length > 0) {
      this.natAcls = this.natAcls.filter(
        (entry) => entry.aclNumber !== input.aclNumber,
      );
    }
    if (
      !input.beforeAddressGroupExists &&
      input.mode === "address_group" &&
      input.addressGroupId !== null
    ) {
      this.natAddressGroups = this.natAddressGroups.filter(
        (entry) => entry.groupId !== input.addressGroupId,
      );
    }
    return {
      status: "verified",
      before,
      after: fakeNatOutboundObservation(
        this.natOutbounds,
        input.interfaceName,
      ),
      output: "",
    };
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
    this.natCalls.push("persist-outbound");
    const before = fakeNatOutboundObservation(
      this.savedNatOutbounds,
      input.interfaceName,
    );
    if (this.natPersistFailuresRemaining > 0) {
      this.natPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock NAT outbound save failure",
          details: {},
        },
      };
    }
    if (input.expectedExists) {
      this.savedNatOutbounds = [
        ...this.savedNatOutbounds.filter(
          (entry) => entry.interfaceName !== input.interfaceName,
        ),
        {
          interfaceName: input.interfaceName,
          aclNumber: input.aclNumber,
          mode: input.mode,
          addressGroupId: input.addressGroupId,
          noPat: input.noPat,
          exists: true,
          prompt: "<Huawei>",
          output: "",
        },
      ];
      this.applyFakeSavedNatSources(input);
    } else {
      this.savedNatOutbounds = this.savedNatOutbounds.filter(
        (entry) => entry.interfaceName !== input.interfaceName,
      );
    }
    return {
      status: "verified",
      before,
      after: fakeNatOutboundObservation(
        this.savedNatOutbounds,
        input.interfaceName,
      ),
      output: "",
    };
  }

  async readNatServer(input: NatServerRequest): Promise<NatServerObservation> {
    this.natCalls.push("read-server");
    return fakeNatServerObservation(this.natServers, input);
  }

  async readSavedNatServer(
    input: NatServerRequest,
  ): Promise<NatServerObservation> {
    this.natCalls.push("read-saved-server");
    return fakeNatServerObservation(this.savedNatServers, input);
  }

  async applyNatServer(
    input: NatServerRequest & { operation: "add" | "remove" },
  ): Promise<NatServerApplyResult> {
    this.natCalls.push("apply-server");
    const before = fakeNatServerObservation(this.natServers, input);
    if (input.operation === "add") {
      this.natServers = [
        ...this.natServers.filter(
          (entry) => !sameFakeNatServer(entry, input),
        ),
        { ...input, exists: true, prompt: "<Huawei>", output: "" },
      ];
    } else {
      this.natServers = this.natServers.filter(
        (entry) => !sameFakeNatServer(entry, input),
      );
    }
    const after = fakeNatServerObservation(this.natServers, input);
    if (this.natServerApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "mock NAT server apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackNatServer(
    input: NatServerRequest & { restoreExists: boolean },
  ): Promise<NatServerRollbackResult> {
    this.natCalls.push("rollback-server");
    const before = fakeNatServerObservation(this.natServers, input);
    if (this.natServerRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock NAT server rollback failure",
          details: {},
        },
      };
    }
    if (input.restoreExists) {
      this.natServers = [
        ...this.natServers.filter(
          (entry) => !sameFakeNatServer(entry, input),
        ),
        { ...input, exists: true, prompt: "<Huawei>", output: "" },
      ];
    } else {
      this.natServers = this.natServers.filter(
        (entry) => !sameFakeNatServer(entry, input),
      );
    }
    return {
      status: "verified",
      before,
      after: fakeNatServerObservation(this.natServers, input),
      output: "",
    };
  }

  async persistNatServer(
    input: NatServerRequest & { expectedExists: boolean },
  ): Promise<NatServerPersistenceResult> {
    this.natCalls.push("persist-server");
    const before = fakeNatServerObservation(this.savedNatServers, input);
    if (this.natServerPersistFailuresRemaining > 0) {
      this.natServerPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock NAT server save failure",
          details: {},
        },
      };
    }
    if (input.expectedExists) {
      this.savedNatServers = [
        ...this.savedNatServers.filter(
          (entry) => !sameFakeNatServer(entry, input),
        ),
        { ...input, exists: true, prompt: "<Huawei>", output: "" },
      ];
    } else {
      this.savedNatServers = this.savedNatServers.filter(
        (entry) => !sameFakeNatServer(entry, input),
      );
    }
    return {
      status: "verified",
      before,
      after: fakeNatServerObservation(this.savedNatServers, input),
      output: "",
    };
  }

  async readNatStatic(input: NatStaticRequest): Promise<NatStaticObservation> {
    this.natCalls.push("read-static");
    return fakeNatStaticObservation(this.natStatics, input);
  }

  async readSavedNatStatic(
    input: NatStaticRequest,
  ): Promise<NatStaticObservation> {
    this.natCalls.push("read-saved-static");
    return fakeNatStaticObservation(this.savedNatStatics, input);
  }

  async applyNatStatic(
    input: NatStaticRequest & { operation: "add" | "remove" },
  ): Promise<NatStaticApplyResult> {
    this.natCalls.push("apply-static");
    this.orderedCalls.push("apply:nat-static");
    const before = fakeNatStaticObservation(this.natStatics, input);
    if (input.operation === "add") {
      this.natStatics = [
        ...this.natStatics.filter(
          (entry) => !sameFakeNatStatic(entry, input),
        ),
        { ...input, exists: true, prompt: "<Huawei>", output: "" },
      ];
    } else {
      this.natStatics = this.natStatics.filter(
        (entry) => !sameFakeNatStatic(entry, input),
      );
    }
    const after = fakeNatStaticObservation(this.natStatics, input);
    if (this.natStaticApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "mock NAT static apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackNatStatic(
    input: NatStaticRequest & { restoreExists: boolean },
  ): Promise<NatStaticRollbackResult> {
    this.natCalls.push("rollback-static");
    this.orderedCalls.push("rollback:nat-static");
    const before = fakeNatStaticObservation(this.natStatics, input);
    if (this.natStaticRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock NAT static rollback failure",
          details: {},
        },
      };
    }
    if (input.restoreExists) {
      this.natStatics = [
        ...this.natStatics.filter(
          (entry) => !sameFakeNatStatic(entry, input),
        ),
        { ...input, exists: true, prompt: "<Huawei>", output: "" },
      ];
    } else {
      this.natStatics = this.natStatics.filter(
        (entry) => !sameFakeNatStatic(entry, input),
      );
    }
    return {
      status: "verified",
      before,
      after: fakeNatStaticObservation(this.natStatics, input),
      output: "",
    };
  }

  async persistNatStatic(
    input: NatStaticRequest & { expectedExists: boolean },
  ): Promise<NatStaticPersistenceResult> {
    this.natCalls.push("persist-static");
    const before = fakeNatStaticObservation(this.savedNatStatics, input);
    if (this.natStaticPersistFailuresRemaining > 0) {
      this.natStaticPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock NAT static save failure",
          details: {},
        },
      };
    }
    if (input.expectedExists) {
      this.savedNatStatics = [
        ...this.savedNatStatics.filter(
          (entry) => !sameFakeNatStatic(entry, input),
        ),
        { ...input, exists: true, prompt: "<Huawei>", output: "" },
      ];
    } else {
      this.savedNatStatics = this.savedNatStatics.filter(
        (entry) => !sameFakeNatStatic(entry, input),
      );
    }
    return {
      status: "verified",
      before,
      after: fakeNatStaticObservation(this.savedNatStatics, input),
      output: "",
    };
  }

  async readAclRule(input: {
    target: AclRuleTarget;
  }): Promise<AclRuleObservation> {
    this.aclRuleCalls.push("read");
    return fakeAclRuleObservation(this.aclRules, input.target);
  }

  async readSavedAclRule(input: {
    target: AclRuleTarget;
  }): Promise<AclRuleObservation> {
    this.aclRuleCalls.push("read-saved");
    return fakeAclRuleObservation(this.savedAclRules, input.target);
  }

  async applyAclRule(input: {
    operation: "add" | "remove";
    target: AclRuleTarget;
    beforeAclExists: boolean;
  }): Promise<AclRuleApplyResult> {
    this.aclRuleCalls.push("apply");
    const before = fakeAclRuleObservation(this.aclRules, input.target);
    const rule = fakeAclRuleDefinition(input.target);
    if (input.operation === "add") {
      this.aclRules = [
        ...this.aclRules.filter(
          (entry) => entry.sequence !== rule.sequence,
        ),
        rule,
      ];
    } else {
      this.aclRules = this.aclRules.filter(
        (entry) => entry.sequence !== rule.sequence,
      );
    }
    const after = fakeAclRuleObservation(this.aclRules, input.target);
    if (this.aclRuleApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "mock ACL rule apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackAclRule(input: {
    target: AclRuleTarget;
    restoreRule: AclRuleDefinition | null;
    restoreAclExists: boolean;
  }): Promise<AclRuleRollbackResult> {
    this.aclRuleCalls.push("rollback");
    const before = fakeAclRuleObservation(this.aclRules, input.target);
    if (this.aclRuleRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock ACL rule rollback failure",
          details: {},
        },
      };
    }
    this.aclRules = input.restoreRule === null
      ? this.aclRules.filter(
          (entry) => entry.sequence !== input.target.ruleId,
        )
      : [
          ...this.aclRules.filter(
            (entry) => entry.sequence !== input.target.ruleId,
          ),
          input.restoreRule,
        ];
    return {
      status: "verified",
      before,
      after: fakeAclRuleObservation(this.aclRules, input.target),
      output: "",
    };
  }

  async persistAclRule(input: {
    target: AclRuleTarget;
    expectedExists: boolean;
  }): Promise<AclRulePersistenceResult> {
    this.aclRuleCalls.push("persist");
    const before = fakeAclRuleObservation(
      this.savedAclRules,
      input.target,
    );
    if (this.aclRulePersistFailuresRemaining > 0) {
      this.aclRulePersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock ACL rule save failure",
          details: {},
        },
      };
    }
    if (input.expectedExists) {
      const rule = fakeAclRuleDefinition(input.target);
      this.savedAclRules = [
        ...this.savedAclRules.filter(
          (entry) => entry.sequence !== rule.sequence,
        ),
        rule,
      ];
    } else {
      this.savedAclRules = this.savedAclRules.filter(
        (entry) => entry.sequence !== input.target.ruleId,
      );
    }
    return {
      status: "verified",
      before,
      after: fakeAclRuleObservation(
        this.savedAclRules,
        input.target,
      ),
      output: "",
    };
  }

  async readTrafficFilter(input: {
    interfaceName: string;
    direction: "inbound" | "outbound";
  }): Promise<InterfaceTrafficFilterObservation> {
    this.trafficFilterCalls.push("read");
    return fakeTrafficFilterObservation(this.trafficFilters, input);
  }

  async readSavedTrafficFilter(input: {
    interfaceName: string;
    direction: "inbound" | "outbound";
  }): Promise<InterfaceTrafficFilterObservation> {
    this.trafficFilterCalls.push("read-saved");
    return fakeTrafficFilterObservation(
      this.savedTrafficFilters,
      input,
    );
  }

  async applyTrafficFilter(input: {
    operation: "set" | "remove";
    interfaceName: string;
    direction: "inbound" | "outbound";
    aclNumber: number;
  }): Promise<InterfaceTrafficFilterApplyResult> {
    this.trafficFilterCalls.push("apply");
    const before = fakeTrafficFilterObservation(
      this.trafficFilters,
      input,
    );
    this.trafficFilters = [
      ...this.trafficFilters.filter(
        (entry) =>
          entry.interfaceName !== input.interfaceName ||
          entry.direction !== input.direction,
      ),
      ...(input.operation === "set"
        ? [
            {
              interfaceName: input.interfaceName,
              exists: true,
              direction: input.direction,
              aclNumber: input.aclNumber,
              prompt: "<Huawei>",
              output: "",
            },
          ]
        : []),
    ];
    const after = fakeTrafficFilterObservation(
      this.trafficFilters,
      input,
    );
    if (this.trafficFilterApplyResult === "failed") {
      return {
        status: "failed",
        mutationAttempted: true,
        before,
        after,
        output: "",
        error: {
          code: "CHANGE_PRECONDITION_FAILED",
          message: "mock traffic-filter apply failure",
          details: {},
        },
      };
    }
    return {
      status: "verified",
      mutationAttempted: true,
      before,
      after,
      output: "",
    };
  }

  async rollbackTrafficFilter(input: {
    interfaceName: string;
    direction: "inbound" | "outbound";
    aclNumber: number;
    restoreExists: boolean;
  }): Promise<InterfaceTrafficFilterRollbackResult> {
    this.trafficFilterCalls.push("rollback");
    const before = fakeTrafficFilterObservation(
      this.trafficFilters,
      input,
    );
    if (this.trafficFilterRollbackResult === "failed") {
      return {
        status: "failed",
        before,
        after: before,
        output: "",
        error: {
          code: "CHANGE_ROLLBACK_FAILED",
          message: "mock traffic-filter rollback failure",
          details: {},
        },
      };
    }
    this.trafficFilters = [
      ...this.trafficFilters.filter(
        (entry) =>
          entry.interfaceName !== input.interfaceName ||
          entry.direction !== input.direction,
      ),
      ...(input.restoreExists
        ? [
            {
              interfaceName: input.interfaceName,
              exists: true,
              direction: input.direction,
              aclNumber: input.aclNumber,
              prompt: "<Huawei>",
              output: "",
            },
          ]
        : []),
    ];
    return {
      status: "verified",
      before,
      after: fakeTrafficFilterObservation(
        this.trafficFilters,
        input,
      ),
      output: "",
    };
  }

  async persistTrafficFilter(input: {
    interfaceName: string;
    direction: "inbound" | "outbound";
    aclNumber: number;
    expectedExists: boolean;
  }): Promise<InterfaceTrafficFilterPersistenceResult> {
    this.trafficFilterCalls.push("persist");
    const before = fakeTrafficFilterObservation(
      this.savedTrafficFilters,
      input,
    );
    if (this.trafficFilterPersistFailuresRemaining > 0) {
      this.trafficFilterPersistFailuresRemaining -= 1;
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock traffic-filter save failure",
          details: {},
        },
      };
    }
    this.savedTrafficFilters = [
      ...this.savedTrafficFilters.filter(
        (entry) =>
          entry.interfaceName !== input.interfaceName ||
          entry.direction !== input.direction,
      ),
      ...(input.expectedExists
        ? [
            {
              interfaceName: input.interfaceName,
              exists: true,
              direction: input.direction,
              aclNumber: input.aclNumber,
              prompt: "<Huawei>",
              output: "",
            },
          ]
        : []),
    ];
    return {
      status: "verified",
      before,
      after: fakeTrafficFilterObservation(
        this.savedTrafficFilters,
        input,
      ),
      output: "",
    };
  }

  private applyFakeNatSources(input: {
    aclNumber: number;
    mode: "easy_ip" | "address_group";
    addressGroupId: number | null;
    startIp: string | null;
    endIp: string | null;
    sourceNetworks: { network: string; prefixLength: number }[];
  }): void {
    this.natAcls = applyFakeNatSourcesTo(
      this.natAcls,
      input.aclNumber,
      input.sourceNetworks,
    );
    if (
      input.mode === "address_group" &&
      input.addressGroupId !== null &&
      input.startIp !== null &&
      input.endIp !== null &&
      !this.natAddressGroups.some(
        (entry) => entry.groupId === input.addressGroupId,
      )
    ) {
      this.natAddressGroups.push({
        groupId: input.addressGroupId,
        startIp: input.startIp,
        endIp: input.endIp,
      });
    }
  }

  private applyFakeSavedNatSources(input: {
    aclNumber: number;
    mode: "easy_ip" | "address_group";
    addressGroupId: number | null;
    startIp: string | null;
    endIp: string | null;
    sourceNetworks: { network: string; prefixLength: number }[];
  }): void {
    this.savedNatAcls = applyFakeNatSourcesTo(
      this.savedNatAcls,
      input.aclNumber,
      input.sourceNetworks,
    );
    if (
      input.mode === "address_group" &&
      input.addressGroupId !== null &&
      input.startIp !== null &&
      input.endIp !== null &&
      !this.savedNatAddressGroups.some(
        (entry) => entry.groupId === input.addressGroupId,
      )
    ) {
      this.savedNatAddressGroups.push({
        groupId: input.addressGroupId,
        startIp: input.startIp,
        endIp: input.endIp,
      });
    }
  }

  async persistVlan(input: {
    vlanId: number;
    expectedExists: boolean;
    expectedDescription: string | null;
  }): Promise<VlanPersistenceResult> {
    this.calls.push("persist");
    const before = { ...this.savedState, vlanId: input.vlanId };
    if (this.persistError) {
      throw new AppError("CONFIGURATION_SAVE_FAILED", "mock save command failure");
    }
    if (this.persistFailuresRemaining > 0) {
      this.persistFailuresRemaining -= 1;
      this.savedState = input.expectedExists
        ? present(input.vlanId, input.expectedDescription ?? "MCP-TEST")
        : absent(input.vlanId);
      return {
        status: "failed",
        before,
        after: null,
        output: "",
        error: {
          code: "CONFIGURATION_SAVE_FAILED",
          message: "mock save failure",
          details: {},
        },
      };
    }

    this.savedState = input.expectedExists
      ? present(input.vlanId, input.expectedDescription ?? "MCP-TEST")
      : absent(input.vlanId);
    return {
      status: "verified",
      before,
      after: this.savedState,
      output: "",
    };
  }
}

function fakeNatOutboundObservation(
  entries: NatOutboundObservation[],
  interfaceName: string,
): NatOutboundObservation {
  return (
    entries.find((entry) => entry.interfaceName === interfaceName) ?? {
      interfaceName,
      aclNumber: 0,
      mode: "easy_ip",
      addressGroupId: null,
      noPat: false,
      exists: false,
      prompt: "<Huawei>",
      output: "",
    }
  );
}

function fakeAclRuleDefinition(target: AclRuleTarget): AclRuleDefinition {
  const advanced =
    target.aclNumber >= 3000 && target.aclNumber <= 3999;
  const parts = [
    "rule",
    String(target.ruleId),
    target.action,
    ...(advanced ? [target.protocol] : []),
  ];
  if (target.source.network !== null) {
    if (target.source.prefixLength === null) {
      throw new Error("Fake ACL network source requires a prefix length.");
    }
    parts.push(
      "source",
      target.source.network,
      fakeWildcard(target.source.prefixLength),
    );
  }
  if (target.destination?.type === "network") {
    if (target.destination.prefixLength === null) {
      throw new Error("Fake ACL network destination requires a prefix length.");
    }
    if (target.destination.network === null) {
      throw new Error("Fake ACL network destination requires a network.");
    }
    parts.push(
      "destination",
      target.destination.network,
      fakeWildcard(target.destination.prefixLength),
    );
  }
  if (target.icmpType !== null) {
    parts.push("icmp-type", target.icmpType);
  }
  if (target.destinationPort !== undefined && target.destinationPort !== null) {
    parts.push("destination-port", "eq", String(target.destinationPort));
  }
  return {
    sequence: target.ruleId,
    advanced,
    action: target.action,
    protocol: target.protocol,
    sourceNetwork: target.source.network,
    sourceWildcard:
      target.source.prefixLength === null
        ? null
        : fakeWildcard(target.source.prefixLength),
    destinationNetwork: target.destination?.network ?? null,
    destinationWildcard:
      target.destination?.prefixLength === null ||
      target.destination?.prefixLength === undefined
        ? null
        : fakeWildcard(target.destination.prefixLength),
    icmpType: target.icmpType,
    destinationPort: target.destinationPort ?? null,
    destinationPortToken:
      target.destinationPort === undefined ||
      target.destinationPort === null
        ? null
        : String(target.destinationPort),
    raw: parts.join(" "),
  };
}

function fakeAclRuleObservation(
  rules: AclRuleDefinition[],
  target: AclRuleTarget,
): AclRuleObservation {
  const rule =
    rules.find((entry) => entry.sequence === target.ruleId) ?? null;
  const expected = fakeAclRuleDefinition(target);
  return {
    ...target,
    aclExists: rules.length > 0,
    sequenceExists: rule !== null,
    exists: rule !== null && rule.raw === expected.raw,
    rule,
    ruleCount: rules.length,
    prompt: "<Huawei>",
    output: "",
  };
}

function fakeTrafficFilterObservation(
  filters: InterfaceTrafficFilterObservation[],
  target: {
    interfaceName: string;
    direction: "inbound" | "outbound";
  },
): InterfaceTrafficFilterObservation {
  const binding = filters.find(
    (entry) =>
      entry.interfaceName === target.interfaceName &&
      entry.direction === target.direction,
  );
  return {
    interfaceName: target.interfaceName,
    exists: true,
    direction: target.direction,
    aclNumber: binding?.aclNumber ?? null,
    prompt: "<Huawei>",
    output: "",
  };
}

function fakeNatServerObservation(
  entries: NatServerObservation[],
  target: NatServerRequest,
): NatServerObservation {
  return (
    entries.find((entry) => sameFakeNatServer(entry, target)) ?? {
      ...target,
      exists: false,
      prompt: "<Huawei>",
      output: "",
    }
  );
}

function sameFakeNatServer(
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

function fakeNatStaticObservation(
  entries: NatStaticObservation[],
  target: NatStaticRequest,
): NatStaticObservation {
  return (
    entries.find((entry) => sameFakeNatStatic(entry, target)) ?? {
      ...target,
      exists: false,
      prompt: "<Huawei>",
      output: "",
    }
  );
}

function sameFakeNatStatic(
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

function applyFakeNatSourcesTo(
  entries: NatAclEntry[],
  aclNumber: number,
  sourceNetworks: { network: string; prefixLength: number }[],
): NatAclEntry[] {
  if (sourceNetworks.length === 0) {
    return entries;
  }
  const existing = entries.find((entry) => entry.aclNumber === aclNumber);
  const acl: NatAclEntry = existing
    ? structuredClone(existing)
    : {
        aclNumber,
        type: "basic",
        ruleCount: 0,
        rules: [],
        exists: true,
      };
  let sequence =
    acl.rules.reduce((maximum, rule) => Math.max(maximum, rule.sequence), 0) +
    5;
  for (const network of sourceNetworks) {
    const wildcard = fakeWildcard(network.prefixLength);
    if (
      acl.rules.some(
        (rule) =>
          rule.action === "permit" &&
          rule.sourceNetwork === network.network &&
          rule.sourceWildcard === wildcard,
      )
    ) {
      continue;
    }
    acl.rules.push({
      sequence,
      action: "permit",
      sourceNetwork: network.network,
      sourceWildcard: wildcard,
      raw: `rule ${sequence} permit source ${network.network} ${wildcard}`,
    });
    sequence += 5;
  }
  acl.ruleCount = acl.rules.length;
  return [
    ...entries.filter((entry) => entry.aclNumber !== aclNumber),
    acl,
  ];
}

function fakeWildcard(prefixLength: number): string {
  const wildcard = [0, 0, 0, 0];
  let remaining = 32 - prefixLength;
  for (let index = 3; index >= 0 && remaining > 0; index -= 1) {
    const bits = Math.min(8, remaining);
    wildcard[index] = 2 ** bits - 1;
    remaining -= bits;
  }
  return wildcard.join(".");
}

function capwapSource(vlanId: number | null): CapwapSourceObservation {
  return {
    exists: vlanId !== null,
    vlanId,
    prompt: "<Huawei>",
    output: "",
  };
}

function fakeWlanServiceObservation(
  current: WlanServiceObservation | null,
  identity: {
    profileName: string;
    apGroup: string;
    wlanId: number;
    radio: 0 | 1 | "all";
  },
  values: Partial<WlanServiceObservation> = {},
): WlanServiceObservation {
  const matches =
    current !== null &&
    current.profileName === identity.profileName &&
    current.apGroup === identity.apGroup &&
    current.wlanId === identity.wlanId &&
    current.radio === identity.radio;
  return {
    profileName: identity.profileName,
    apGroup: identity.apGroup,
    wlanId: identity.wlanId,
    radio: identity.radio,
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
    prompt: "<Huawei>",
    output: "",
    ...(matches ? current : {}),
    ...values,
  };
}

function fakeWlanApConfigObservation(
  registry: WlanApConfigObservation[],
  apId: number,
): WlanApConfigObservation {
  const existing = registry.find((entry) => entry.apId === apId);
  return (
    existing ?? {
      apId,
      exists: false,
      macAddress: null,
      name: null,
      group: null,
      prompt: "<Huawei>",
      output: "",
    }
  );
}

function presentWlanAp(
  apId = 99,
  apMac = "0200-5e00-0099",
  apName = "MCP-TEST-AP99",
  apGroup = "mcp_ap_group",
): WlanApConfigObservation {
  return {
    apId,
    exists: true,
    macAddress: apMac,
    name: apName,
    group: apGroup,
    prompt: "<Huawei>",
    output: "",
  };
}

function prepareVrrpBaseline(configurator: FakeConfigurator): void {
  configurator.state = present(998, "MCP-VRRP-TEST");
  configurator.vlanifExists = true;
  configurator.vlanifIpAddress = "198.18.98.1";
  configurator.vlanifPrefixLength = 24;
  configurator.vlanifSavedExists = true;
  configurator.vlanifSavedIpAddress = "198.18.98.1";
  configurator.vlanifSavedPrefixLength = 24;
  configurator.vrrpGroups = [];
  configurator.savedVrrpGroups = [];
}

function prepareOspfAuthBaseline(configurator: FakeConfigurator): void {
  configurator.ospfProcessIds = [99];
  configurator.ospfNetworks = [
    {
      processId: 99,
      areaId: "0.0.0.0",
      network: "198.18.99.0",
      prefixLength: 24,
      wildcard: "0.0.0.255",
    },
  ];
  configurator.ospfAreas = [];
  configurator.savedOspfProcessIds = [99];
  configurator.savedOspfNetworks = structuredClone(configurator.ospfNetworks);
  configurator.savedOspfAreas = [];
}

function prepareCapwapBaseline(configurator: FakeConfigurator): void {
  configurator.identitySystemMac = "00-E0-FC-14-6D-B4";
  configurator.state = present(996, "MCP-CAPWAP-TEST");
  configurator.vlanifExists = true;
  configurator.vlanifIpAddress = "198.18.96.1";
  configurator.vlanifPrefixLength = 24;
  configurator.vlanifSavedExists = true;
  configurator.vlanifSavedIpAddress = "198.18.96.1";
  configurator.vlanifSavedPrefixLength = 24;
  configurator.capwapSourceVlanId = null;
  configurator.savedCapwapSourceVlanId = null;
}

function prepareNatBaseline(configurator: FakeConfigurator): void {
  configurator.identitySystemMac = "00-E0-FC-60-1B-9A";
  configurator.vlanifIpInterfaces = [
    {
      interfaceName: "GigabitEthernet0/0/1",
      ipAddress: "198.18.98.1",
      prefixLength: 24,
      subnetMask: "255.255.255.0",
      prompt: "<Huawei>",
      output: "",
    },
  ];
  configurator.natOutbounds = [];
  configurator.savedNatOutbounds = [];
  configurator.natServers = [];
  configurator.savedNatServers = [];
  configurator.natAcls = [];
  configurator.savedNatAcls = [];
  configurator.natAddressGroups = [];
  configurator.savedNatAddressGroups = [];
}

function prepareInterfaceIpBaseline(configurator: FakeConfigurator): void {
  configurator.identitySystemMac = "00-E0-FC-60-1B-9A";
  configurator.physicalInterfaceExists = true;
  configurator.physicalInterfaceIpAddress = null;
  configurator.physicalInterfacePrefixLength = null;
  configurator.physicalInterfaceSavedExists = false;
  configurator.physicalInterfaceSavedIpAddress = null;
  configurator.physicalInterfaceSavedPrefixLength = null;
  configurator.vlanifIpInterfaces = [
    {
      interfaceName: "GigabitEthernet0/0/1",
      ipAddress: "198.18.98.1",
      prefixLength: 24,
      subnetMask: "255.255.255.0",
      prompt: "<Huawei>",
      output: "",
    },
  ];
}

function prepareWlanBaseline(configurator: FakeConfigurator): void {
  configurator.identitySystemMac = "00-E0-FC-14-6D-B4";
  configurator.state = present(997, "MCP-WLAN-SERVICE");
  configurator.wlanService = null;
  configurator.savedWlanService = null;
}

function prepareWlanApBaseline(configurator: FakeConfigurator): void {
  configurator.identitySystemMac = "00-E0-FC-14-6D-B4";
  configurator.state = present(997, "MCP-WLAN-AP");
  configurator.wlanApRegistrations = [];
  configurator.savedWlanApRegistrations = [];
  configurator.wlanApGroups = ["default", "mcp_ap_group"];
  configurator.savedWlanApGroups = ["default", "mcp_ap_group"];
}

class MemorySnapshotWriter implements ConfigurationSnapshotWriter {
  fail = false;
  calls: ConfigurationSnapshotInput[] = [];

  async write(input: ConfigurationSnapshotInput): Promise<ConfigurationSnapshotResult> {
    this.calls.push(input);
    if (this.fail) {
      throw new AppError("CONFIGURATION_SNAPSHOT_FAILED", "mock snapshot failure");
    }
    return {
      directory: resolve(workspaceRoot, "var", "snapshots"),
      configurationPath: resolve(
        workspaceRoot,
        "var",
        "snapshots",
        `${input.planId}.cfg`,
      ),
      metadataPath: resolve(
        workspaceRoot,
        "var",
        "snapshots",
        `${input.planId}.json`,
      ),
      sha256: "b".repeat(64),
      bytes: Buffer.byteLength(input.snapshot.output, "utf8"),
      createdAt: input.createdAt.toISOString(),
    };
  }
}

class MemoryTransactionJournal implements ConfigurationTransactionJournal {
  records: ConfigurationTransactionRecord[] = [];

  async write(record: ConfigurationTransactionRecord): Promise<string> {
    this.records.push(structuredClone(record));
    return resolve(
      workspaceRoot,
      "var",
      "transactions",
      `${record.planId}.json`,
    );
  }
}

function createManager(
  configurator: DeviceConfigurator,
  options: ConfigurationManagerOptions = {},
): ConfigurationManager {
  return new ConfigurationManager(
    config(),
    new TopologyStore(),
    configurator,
    async () => runtime(),
    {
      snapshotWriter: new MemorySnapshotWriter(),
      transactionJournal: new MemoryTransactionJournal(),
      ...options,
    },
  );
}

describe("configuration planning and application", () => {
  test("reserves planning before the first asynchronous lookup", async () => {
    const manager = createManager(new FakeConfigurator());
    const first = manager.planChange(request());
    await assert.rejects(manager.planChange(request()), { code: "CHANGE_PLAN_CONFLICT" });
    const plan = await first;
    assert.equal((await manager.applyChange(String(plan.planId))).status, "verified");
  });

  for (const stage of ["apply", "readback", "save", "final_verify"] as const) {
    test(`journal failure before ${stage} compensates only completed actions`, async () => {
      const configurator = new FakeConfigurator();
      const journal = new MemoryTransactionJournal();
      const manager = createManager(configurator, {
        transactionJournal: {
          async write(record) {
            if (record.currentStage === stage) throw new Error("disk unavailable");
            return journal.write(record);
          },
        },
      });
      const plan = await manager.planChange(request());
      const expected = stage === "apply" ? "not_committed" : "rolled_back";
      await assert.rejects(manager.applyChange(String(plan.planId)), (error) =>
        error instanceof AppError && error.code === "CONFIGURATION_JOURNAL_FAILED" &&
        error.details.deviceStatus === expected);
      assert.equal(journal.records.at(-1)?.status, expected);
      assert.equal(configurator.calls.filter(c => c === "rollback").length,
        stage === "apply" ? 0 : 1);
    });
  }

  for (const status of ["committed", "rolled_back"] as const) {
    for (const permanent of [false, true]) {
      test(`${status} journal failure retries only the write (permanent=${permanent})`, async () => {
        const configurator = new FakeConfigurator();
        configurator.driftBeforeFinalVerify = status === "rolled_back";
        const journal = new MemoryTransactionJournal();
        let attempts = 0;
        const manager = createManager(configurator, {
          transactionJournal: {
            async write(record) {
              if (record.status === status && (++attempts === 1 || permanent)) {
                throw new Error("disk unavailable");
              }
              return journal.write(record);
            },
          },
        });
        const plan = await manager.planChange(request());
        const result = manager.applyChange(String(plan.planId));
        if (permanent) {
          await assert.rejects(result, (error) => error instanceof AppError &&
            error.code === "CONFIGURATION_JOURNAL_FAILED" && error.details.deviceStatus === status);
        } else {
          await result;
          assert.equal(journal.records.at(-1)?.status, status);
        }
        assert.equal(attempts, 2);
        assert.equal(configurator.calls.filter(c => c === "rollback").length,
          status === "rolled_back" ? 1 : 0);
      });
    }
  }

  test("plans an absent VLAN and returns fixed forward and inverse actions", async () => {
    const configurator = new FakeConfigurator();
    const manager = createManager(configurator);

    const plan = (await manager.planChange(request())) as {
      status: string;
      device: { consolePort: number };
      before: unknown;
      planId: string;
      identity: {
        device: string;
        lab: string;
        topologySystemMac: string | null;
        observedSystemMac: string | null;
      };
    };
    assert.equal(plan.status, "planned");
    assert.equal(plan.device.consolePort, 2000);
    assert.deepEqual(plan.before, {
      vlanId: 999,
      exists: false,
      description: null,
    });
    assert.match(String(plan.planId), /^[0-9a-f-]{36}$/);
    assert.equal(plan.identity.device, "fingerprint_verified");
    assert.equal(plan.identity.lab, "unverified");
    assert.equal(plan.identity.topologySystemMac, "4C1FCC9F4EB1");
    assert.equal(plan.identity.observedSystemMac, "4C1FCC9F4EB1");
    assert.deepEqual(configurator.calls, ["read"]);
  });

  test("rejects a VLAN that already exists", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present();
    const manager = createManager(configurator);

    await assert.rejects(
      () => manager.planChange(request()),
      (error: unknown) =>
        error instanceof AppError && error.code === "CHANGE_PRECONDITION_FAILED",
    );
  });

  test("rejects a device whose unique topology system MAC does not match", async () => {
    const configurator = new FakeConfigurator();
    configurator.identitySystemMac = "00-11-22-33-44-55";
    configurator.identityLiveModel = "S5700-28C-HI";
    configurator.identityVersionText = "Quidway S5700-28C-HI";
    const manager = createManager(configurator);

    await assert.rejects(
      () => manager.planChange(request()),
      (error: unknown) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.code, "DEVICE_IDENTITY_MISMATCH");
        assert.equal(error.details.topologyModel, "S5700");
        assert.equal(error.details.liveModel, "S5700-28C-HI");
        assert.equal(error.details.modelComparison, "matched");
        assert.equal(error.details.macComparison, "mismatch");
        assert.equal(error.details.topologySystemMac, "4C1FCC9F4EB1");
        assert.equal(error.details.liveSystemMac, "001122334455");
        assert.equal(error.details.observedSystemMac, "001122334455");
        assert.match(String(error.details.guidance), /manually/i);
        return true;
      },
    );
  });

  test("rejects a live model drift before configuration writes", async () => {
    const configurator = new FakeConfigurator();
    configurator.identityLiveModel = "S5720-28C-HI";
    configurator.identityVersionText = "Quidway S5720-28C-HI";
    const manager = createManager(configurator);

    await assert.rejects(
      () => manager.planChange(request()),
      (error: unknown) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.code, "DEVICE_IDENTITY_MISMATCH");
        assert.equal(error.details.topologyModel, "S5700");
        assert.equal(error.details.liveModel, "S5720-28C-HI");
        assert.equal(error.details.modelComparison, "model_drift");
        assert.equal(error.details.macComparison, "matched");
        assert.equal(error.details.topologySystemMac, "4C1FCC9F4EB1");
        assert.equal(error.details.liveSystemMac, "4C1FCC9F4EB1");
        return true;
      },
    );
  });

  test("consumes a plan once and reports verified readback", async () => {
    const configurator = new FakeConfigurator();
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = await manager.planChange(request());
    const planId = String(plan.planId);

    const result = await manager.applyChange(planId);
    assert.equal(result.status, "verified");
    assert.equal(result.persistence, "startup_configuration");
    assert.match(
      String(result.transactionLogPath),
      /var[\\/]transactions[\\/][0-9a-f-]{36}\.json$/,
    );
    assert.equal(
      (result.snapshot as { sha256: string }).sha256,
      "b".repeat(64),
    );
    assert.deepEqual(
      (result.transaction as { stages: Array<{ stage: string; status: string }> }).stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.deepEqual(configurator.calls, [
      "read",
      "read",
      "snapshot-read",
      "apply",
      "persist",
      "read",
    ]);
    const finalJournal = transactionJournal.records.at(-1);
    assert.equal(finalJournal?.status, "committed");
    assert.equal(finalJournal?.currentStage, null);
    assert.equal(finalJournal?.snapshot?.sha256, "b".repeat(64));
    assert.deepEqual(
      finalJournal?.stages.map((stage) => `${stage.stage}:${stage.status}`),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    await assert.rejects(
      () => manager.applyChange(planId),
      (error: unknown) =>
        error instanceof AppError && error.code === "CHANGE_PLAN_NOT_FOUND",
    );
  });

  test("does not replay an expired plan", async () => {
    let now = new Date("2026-12-03T00:00:00.000Z");
    const manager = createManager(new FakeConfigurator(), {
      now: () => now,
      planTtlMs: 1_000,
    });
    const plan = await manager.planChange(request());
    now = new Date("2026-12-03T00:00:02.000Z");

    await assert.rejects(
      () => manager.applyChange(String(plan.planId)),
      (error: unknown) =>
        error instanceof AppError && error.code === "CHANGE_PLAN_EXPIRED",
    );
  });

  test("rejects drift observed immediately before the write", async () => {
    const configurator = new FakeConfigurator();
    configurator.driftBeforeApply = true;
    const manager = createManager(configurator);
    const plan = await manager.planChange(request());

    await assert.rejects(
      () => manager.applyChange(String(plan.planId)),
      (error: unknown) =>
        error instanceof AppError && error.code === "CHANGE_PRECONDITION_FAILED",
    );
    assert.deepEqual(configurator.calls, ["read", "read"]);
  });

  test("reports rollback failure without claiming restoration", async () => {
    const configurator = new FakeConfigurator();
    configurator.applyResult = "failed";
    configurator.rollbackResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(request());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      rollback: { status: string; verifiedAbsent: boolean };
    };
    assert.equal(result.status, "rollback_failed");
    assert.equal(result.rollback.status, "failed");
    assert.equal(result.rollback.verifiedAbsent, false);
    assert.deepEqual(configurator.calls, [
      "read",
      "read",
      "snapshot-read",
      "apply",
      "rollback",
    ]);
  });

  test("aborts before device mutation when the snapshot cannot be written", async () => {
    const configurator = new FakeConfigurator();
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const manager = createManager(configurator, { snapshotWriter });
    const plan = await manager.planChange(request());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      snapshot: unknown;
      snapshotError: { code: string };
      transaction: { stages: Array<{ stage: string; status: string }> };
    };
    assert.equal(result.status, "not_committed");
    assert.equal(result.snapshot, null);
    assert.equal(result.snapshotError.code, "CONFIGURATION_SNAPSHOT_FAILED");
    assert.deepEqual(
      result.transaction.stages.slice(0, 3).map((stage) => `${stage.stage}:${stage.status}`),
      ["precheck:succeeded", "snapshot:failed", "apply:skipped"],
    );
    assert.deepEqual(configurator.calls, ["read", "read", "snapshot-read"]);
  });

  test("rolls back the running configuration after an apply failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.applyResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(request());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.deepEqual(configurator.calls, [
      "read",
      "read",
      "snapshot-read",
      "apply",
      "rollback",
    ]);
  });

  test("restores running and startup state after a save failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.persistFailuresRemaining = 1;
    const manager = createManager(configurator);
    const plan = await manager.planChange(request());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      saveError: { code: string };
      recovery: { status: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.recovery.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.equal(result.saveError.code, "CONFIGURATION_SAVE_FAILED");
    assert.deepEqual(configurator.calls, [
      "read",
      "read",
      "snapshot-read",
      "apply",
      "persist",
      "rollback",
      "persist",
    ]);
  });

  test("reports saved_not_rolled_back when the recovery save cannot verify", async () => {
    const configurator = new FakeConfigurator();
    configurator.persistFailuresRemaining = 2;
    const manager = createManager(configurator);
    const plan = await manager.planChange(request());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: {
        status: string;
        save: { status: string };
      };
      transaction: { status: string };
    };
    assert.equal(result.status, "saved_not_rolled_back");
    assert.equal(result.recovery.status, "saved_not_rolled_back");
    assert.equal(result.recovery.save.status, "failed");
    assert.equal(result.transaction.status, "saved_not_rolled_back");
    assert.deepEqual(configurator.calls, [
      "read",
      "read",
      "snapshot-read",
      "apply",
      "persist",
      "rollback",
      "persist",
    ]);
  });

  test("reports rollback_failed when running rollback fails after a save failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.persistFailuresRemaining = 1;
    configurator.rollbackResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(request());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: { status: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "rollback_failed");
    assert.equal(result.recovery.status, "rollback_failed");
    assert.equal(result.transaction.status, "rollback_failed");
  });

  test("rolls back both states when final verification detects drift", async () => {
    const configurator = new FakeConfigurator();
    configurator.driftBeforeFinalVerify = true;
    const manager = createManager(configurator);
    const plan = await manager.planChange(request());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      finalVerificationError: { code: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(
      result.finalVerificationError.code,
      "CONFIGURATION_SAVE_VERIFY_FAILED",
    );
    assert.equal(result.transaction.status, "rolled_back");
  });

  test("plans and commits an access VLAN assignment with a journal record", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(999, "ACCESS");
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(accessRequest())) as {
      planId: string;
      change: { kind: string; interfaceName: string; vlanId: number };
      identity: { device: string };
    };
    assert.equal(plan.change.kind, "assign_access_vlan");
    assert.equal(plan.change.interfaceName, "GigabitEthernet0/0/24");
    assert.equal(plan.change.vlanId, 999);
    assert.equal(plan.identity.device, "fingerprint_verified");

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      transaction: { status: string };
      transactionLogPath: string;
    };
    assert.equal(result.status, "verified");
    assert.equal(result.transaction.status, "committed");
    assert.match(result.transactionLogPath, /var[\\/]transactions/);
    const finalJournal = transactionJournal.records.at(-1);
    assert.equal(finalJournal?.kind, "assign_access_vlan");
    assert.equal(finalJournal?.status, "committed");
  });

  test("rejects access assignment on a non-access interface", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(999, "ACCESS");
    configurator.accessLinkType = "trunk";
    const manager = createManager(configurator);

    await assert.rejects(
      () => manager.planChange(accessRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("rolls back an access assignment after apply failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(999, "ACCESS");
    configurator.accessApplyResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(accessRequest());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.equal(configurator.accessVlanId, 1);
    assert.ok(configurator.accessCalls.includes("rollback"));
  });

  test("restores an access assignment after save failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(999, "ACCESS");
    configurator.accessPersistFailuresRemaining = 1;
    const manager = createManager(configurator);
    const plan = await manager.planChange(accessRequest());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: { status: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.recovery.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.equal(configurator.accessVlanId, 1);
    assert.equal(
      configurator.accessCalls.filter((call) => call === "persist").length,
      2,
    );
    assert.deepEqual(configurator.accessPersistenceExpectedVlans, [999, 1]);
  });

  test("aborts an access assignment before mutation when snapshot fails", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(999, "ACCESS");
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const manager = createManager(configurator, { snapshotWriter });
    const plan = await manager.planChange(accessRequest());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      snapshotError: { code: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "not_committed");
    assert.equal(result.snapshotError.code, "CONFIGURATION_SNAPSHOT_FAILED");
    assert.equal(result.transaction.status, "not_committed");
    assert.equal(configurator.accessVlanId, 1);
    assert.equal(configurator.accessCalls.includes("apply"), false);
  });

  test("commits a trunk allowed VLAN addition with a journal record", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(999, "TRUNK-TARGET");
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(
      trunkRequest("add", [998, 999]),
    )) as {
      planId: string;
      change: {
        kind: string;
        operation: string;
        vlanIds: number[];
      };
    };
    assert.equal(plan.change.kind, "allow_trunk_vlans");
    assert.equal(plan.change.operation, "add");
    assert.deepEqual(plan.change.vlanIds, [998, 999]);

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      transaction: {
        status: string;
        stages: Array<{ stage: string; status: string }>;
      };
      transactionLogPath: string;
    };
    assert.equal(result.status, "verified");
    assert.equal(result.transaction.status, "committed");
    assert.deepEqual(
      result.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.deepEqual(configurator.trunkAllowedVlans, [1, 10, 998, 999]);
    assert.match(result.transactionLogPath, /var[\\/]transactions/);
    assert.equal(transactionJournal.records.at(-1)?.kind, "allow_trunk_vlans");
  });

  test("rejects trunk VLAN changes on a non-trunk interface", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(999, "TRUNK-TARGET");
    configurator.trunkLinkType = "hybrid";
    const manager = createManager(configurator);

    await assert.rejects(
      () => manager.planChange(trunkRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );

    const unrestrictedConfigurator = new FakeConfigurator();
    unrestrictedConfigurator.state = present(999, "TRUNK-TARGET");
    unrestrictedConfigurator.trunkAllowsAll = true;
    const unrestrictedManager = createManager(unrestrictedConfigurator);
    await assert.rejects(
      () => unrestrictedManager.planChange(trunkRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("rejects a redundant trunk allowed VLAN addition", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(10, "EXISTING");
    const manager = createManager(configurator);

    await assert.rejects(
      () => manager.planChange(trunkRequest("add", [10])),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );
  });

  test("aborts a trunk change before mutation when snapshot fails", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(999, "TRUNK-TARGET");
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const manager = createManager(configurator, { snapshotWriter });
    const plan = await manager.planChange(trunkRequest());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      snapshotError: { code: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "not_committed");
    assert.equal(result.snapshotError.code, "CONFIGURATION_SNAPSHOT_FAILED");
    assert.equal(result.transaction.status, "not_committed");
    assert.deepEqual(configurator.trunkAllowedVlans, [1, 10]);
    assert.equal(configurator.trunkCalls.includes("apply"), false);
  });

  test("restores the original trunk allow list after apply failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(999, "TRUNK-TARGET");
    configurator.trunkApplyResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(trunkRequest());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.deepEqual(configurator.trunkAllowedVlans, [1, 10]);
    assert.ok(configurator.trunkCalls.includes("rollback"));
  });

  test("restores running and startup trunk state after save failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(999, "TRUNK-TARGET");
    configurator.trunkPersistFailuresRemaining = 1;
    const manager = createManager(configurator);
    const plan = await manager.planChange(trunkRequest());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: { status: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.recovery.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.deepEqual(configurator.trunkAllowedVlans, [1, 10]);
    assert.deepEqual(configurator.savedTrunkAllowedVlans, [1, 10]);
    assert.equal(
      configurator.trunkCalls.filter((call) => call === "persist").length,
      2,
    );
  });

  test("removes explicit trunk VLANs and rejects a missing add target", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(10, "EXISTING");
    configurator.trunkAllowedVlans = [1, 10, 20];
    const manager = createManager(configurator);
    const plan = await manager.planChange(trunkRequest("remove", [20]));
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
    };
    assert.equal(result.status, "verified");
    assert.deepEqual(configurator.trunkAllowedVlans, [1, 10]);

    const missingConfigurator = new FakeConfigurator();
    const missingManager = createManager(missingConfigurator);
    await assert.rejects(
      () => missingManager.planChange(trunkRequest("add", [999])),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );
  });

  test("commits an addressless Vlanif IPv4 assignment with a journal record", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(998, "VLANIF-TARGET");
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(vlanifRequest())) as {
      planId: string;
      change: {
        kind: string;
        vlanId: number;
        ipAddress: string;
        prefixLength: number;
      };
    };
    assert.equal(plan.change.kind, "configure_vlanif_ip");
    assert.equal(plan.change.vlanId, 998);
    assert.equal(plan.change.ipAddress, "198.18.98.1");
    assert.equal(plan.change.prefixLength, 24);

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      after: {
        ipAddress: string;
        prefixLength: number;
        subnetMask: string;
      };
      transaction: {
        status: string;
        stages: Array<{ stage: string; status: string }>;
      };
      transactionLogPath: string;
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.ipAddress, "198.18.98.1");
    assert.equal(result.after.prefixLength, 24);
    assert.equal(result.after.subnetMask, "255.255.255.0");
    assert.equal(result.transaction.status, "committed");
    assert.deepEqual(
      result.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.equal(configurator.vlanifIpAddress, "198.18.98.1");
    assert.equal(configurator.vlanifSavedIpAddress, "198.18.98.1");
    assert.equal(transactionJournal.records.at(-1)?.kind, "configure_vlanif_ip");
    assert.match(result.transactionLogPath, /var[\\/]transactions/);
  });

  test("rejects invalid Vlanif IPv4, missing VLAN, and overlapping subnets", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(998, "VLANIF-TARGET");
    const manager = createManager(configurator);
    for (const request of [
      vlanifRequest("127.0.0.1", 24),
      vlanifRequest("224.0.0.1", 24),
      vlanifRequest("198.18.98.0", 24),
      vlanifRequest("198.18.98.255", 24),
    ]) {
      await assert.rejects(
        () => manager.planChange(request),
        (error: unknown) =>
          error instanceof AppError && error.code === "INVALID_ARGUMENT",
      );
    }

    const missingVlanConfigurator = new FakeConfigurator();
    const missingVlanManager = createManager(missingVlanConfigurator);
    await assert.rejects(
      () => missingVlanManager.planChange(vlanifRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );

    const overlappingConfigurator = new FakeConfigurator();
    overlappingConfigurator.state = present(998, "VLANIF-TARGET");
    overlappingConfigurator.vlanifIpInterfaces = [
      {
        interfaceName: "Vlanif10",
        ipAddress: "198.18.98.10",
        prefixLength: 24,
        subnetMask: "255.255.255.0",
        prompt: "<Huawei>",
        output: "",
      },
    ];
    const overlappingManager = createManager(overlappingConfigurator);
    await assert.rejects(
      () => overlappingManager.planChange(vlanifRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );
  });

  test("rejects an already configured Vlanif IPv4 address", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(998, "VLANIF-TARGET");
    configurator.vlanifExists = true;
    configurator.vlanifIpAddress = "198.18.98.10";
    configurator.vlanifPrefixLength = 24;
    const manager = createManager(configurator);

    await assert.rejects(
      () => manager.planChange(vlanifRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );

    const savedConflictConfigurator = new FakeConfigurator();
    savedConflictConfigurator.state = present(998, "VLANIF-TARGET");
    savedConflictConfigurator.vlanifSavedExists = true;
    savedConflictConfigurator.vlanifSavedIpAddress = "198.18.99.1";
    savedConflictConfigurator.vlanifSavedPrefixLength = 24;
    const savedConflictManager = createManager(savedConflictConfigurator);
    await assert.rejects(
      () => savedConflictManager.planChange(vlanifRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("aborts a Vlanif change before mutation when snapshot fails", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(998, "VLANIF-TARGET");
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const manager = createManager(configurator, { snapshotWriter });
    const plan = await manager.planChange(vlanifRequest());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      snapshotError: { code: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "not_committed");
    assert.equal(result.snapshotError.code, "CONFIGURATION_SNAPSHOT_FAILED");
    assert.equal(result.transaction.status, "not_committed");
    assert.equal(configurator.vlanifIpAddress, null);
    assert.equal(configurator.vlanifCalls.includes("apply"), false);
  });

  test("restores a previously absent Vlanif after apply failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(998, "VLANIF-TARGET");
    configurator.vlanifApplyResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(vlanifRequest());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.equal(configurator.vlanifExists, false);
    assert.equal(configurator.vlanifIpAddress, null);
    assert.ok(configurator.vlanifCalls.includes("rollback"));
  });

  test("restores running and startup Vlanif state after save failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(998, "VLANIF-TARGET");
    configurator.vlanifPersistFailuresRemaining = 1;
    const manager = createManager(configurator);
    const plan = await manager.planChange(vlanifRequest());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: { status: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.recovery.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.equal(configurator.vlanifExists, false);
    assert.equal(configurator.vlanifIpAddress, null);
    assert.equal(configurator.vlanifSavedExists, false);
    assert.equal(configurator.vlanifSavedIpAddress, null);
    assert.equal(
      configurator.vlanifCalls.filter((call) => call === "persist").length,
      2,
    );
  });

  test("preserves an existing addressless Vlanif during rollback", async () => {
    const configurator = new FakeConfigurator();
    configurator.state = present(998, "VLANIF-TARGET");
    configurator.vlanifExists = true;
    configurator.vlanifSavedExists = true;
    configurator.vlanifApplyResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(vlanifRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(configurator.vlanifExists, true);
    assert.equal(configurator.vlanifIpAddress, null);
  });

  test("commits a physical-interface IPv4 address through all six transaction stages", async () => {
    const configurator = new FakeConfigurator();
    prepareInterfaceIpBaseline(configurator);
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(interfaceIpRequest())) as {
      planId: string;
      status: string;
      device: { name: string; model: string };
      change: {
        kind: string;
        interfaceName: string;
        ipAddress: string;
        prefixLength: number;
      };
      before: {
        interface: { exists: boolean; ipAddress: string | null };
        savedInterface: { exists: boolean; ipAddress: string | null };
      };
      forward: { sequence: string[] };
    };
    assert.equal(plan.status, "planned");
    assert.equal(plan.device.name, "core01");
    assert.equal(plan.device.model, "AR2220");
    assert.equal(plan.change.kind, "configure_interface_ip");
    assert.equal(plan.change.interfaceName, "GigabitEthernet0/0/0");
    assert.equal(plan.change.ipAddress, "198.18.89.1");
    assert.equal(plan.change.prefixLength, 24);
    assert.equal(plan.before.interface.exists, true);
    assert.equal(plan.before.interface.ipAddress, null);
    assert.equal(plan.before.savedInterface.exists, false);
    assert.equal(
      plan.forward.sequence.includes(
        "ip address 198.18.89.1 255.255.255.0",
      ),
      true,
    );

    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      after: {
        interfaceName: string;
        exists: boolean;
        ipAddress: string;
        prefixLength: number;
        subnetMask: string;
      };
      persisted: {
        exists: boolean;
        ipAddress: string;
        prefixLength: number;
      };
      transaction: {
        status: string;
        stages: Array<{ stage: string; status: string }>;
      };
      transactionLogPath: string;
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.interfaceName, "GigabitEthernet0/0/0");
    assert.equal(result.after.exists, true);
    assert.equal(result.after.ipAddress, "198.18.89.1");
    assert.equal(result.after.prefixLength, 24);
    assert.equal(result.after.subnetMask, "255.255.255.0");
    assert.equal(result.persisted.ipAddress, "198.18.89.1");
    assert.equal(result.transaction.status, "committed");
    assert.deepEqual(
      result.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.equal(configurator.physicalInterfaceIpAddress, "198.18.89.1");
    assert.equal(
      configurator.physicalInterfaceSavedIpAddress,
      "198.18.89.1",
    );
    assert.equal(
      transactionJournal.records.at(-1)?.kind,
      "configure_interface_ip",
    );
    assert.match(result.transactionLogPath, /var[\\/]transactions/);
  });

  test("rejects unsafe physical-interface IPv4 targets", async () => {
    const missingConfigurator = new FakeConfigurator();
    prepareInterfaceIpBaseline(missingConfigurator);
    missingConfigurator.physicalInterfaceExists = false;
    await assert.rejects(
      () => createManager(missingConfigurator).planChange(interfaceIpRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );

    const conflictingConfigurator = new FakeConfigurator();
    prepareInterfaceIpBaseline(conflictingConfigurator);
    conflictingConfigurator.vlanifIpInterfaces = [
      {
        interfaceName: "GigabitEthernet0/0/1",
        ipAddress: "198.18.89.254",
        prefixLength: 24,
        subnetMask: "255.255.255.0",
        prompt: "<Huawei>",
        output: "",
      },
    ];
    await assert.rejects(
      () =>
        createManager(conflictingConfigurator).planChange(interfaceIpRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );

    const configuredConfigurator = new FakeConfigurator();
    prepareInterfaceIpBaseline(configuredConfigurator);
    configuredConfigurator.physicalInterfaceIpAddress = "198.18.89.250";
    configuredConfigurator.physicalInterfacePrefixLength = 24;
    await assert.rejects(
      () =>
        createManager(configuredConfigurator).planChange(interfaceIpRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );

    const duplicateConfigurator = new FakeConfigurator();
    prepareInterfaceIpBaseline(duplicateConfigurator);
    duplicateConfigurator.physicalInterfaceIpAddress = "198.18.89.1";
    duplicateConfigurator.physicalInterfacePrefixLength = 24;
    await assert.rejects(
      () =>
        createManager(duplicateConfigurator).planChange(interfaceIpRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );

    const switchConfigurator = new FakeConfigurator();
    prepareInterfaceIpBaseline(switchConfigurator);
    await assert.rejects(
      () =>
        createManager(switchConfigurator).planChange(
          interfaceIpRequest({ device: "Aggregation01" }),
        ),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("aborts a physical-interface IPv4 change before mutation when snapshot fails", async () => {
    const configurator = new FakeConfigurator();
    prepareInterfaceIpBaseline(configurator);
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const manager = createManager(configurator, { snapshotWriter });
    const plan = await manager.planChange(interfaceIpRequest());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      snapshotError: { code: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "not_committed");
    assert.equal(result.snapshotError.code, "CONFIGURATION_SNAPSHOT_FAILED");
    assert.equal(result.transaction.status, "not_committed");
    assert.equal(configurator.physicalInterfaceIpAddress, null);
    assert.equal(
      configurator.physicalInterfaceCalls.includes("apply"),
      false,
    );
  });

  test("restores an addressless physical interface after apply failure", async () => {
    const configurator = new FakeConfigurator();
    prepareInterfaceIpBaseline(configurator);
    configurator.physicalInterfaceApplyResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(interfaceIpRequest());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.equal(configurator.physicalInterfaceExists, true);
    assert.equal(configurator.physicalInterfaceIpAddress, null);
    assert.ok(configurator.physicalInterfaceCalls.includes("rollback"));
  });

  test("restores running and startup physical-interface state after save failure", async () => {
    const configurator = new FakeConfigurator();
    prepareInterfaceIpBaseline(configurator);
    configurator.physicalInterfacePersistFailuresRemaining = 1;
    const manager = createManager(configurator);
    const plan = await manager.planChange(interfaceIpRequest());

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: { status: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.recovery.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.equal(configurator.physicalInterfaceExists, true);
    assert.equal(configurator.physicalInterfaceIpAddress, null);
    assert.equal(configurator.physicalInterfaceSavedExists, false);
    assert.equal(configurator.physicalInterfaceSavedIpAddress, null);
    assert.equal(
      configurator.physicalInterfaceCalls.filter(
        (call) => call === "persist",
      ).length,
      2,
    );
  });

  test("commits an exact static route and records all six transaction stages", async () => {
    const configurator = new FakeConfigurator();
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(
      staticRouteRequest("add", { preference: 100 }),
    )) as {
      planId: string;
      before: { route: { exists: boolean } };
      change: {
        kind: string;
        operation: string;
        destination: string;
        subnetMask: string;
        nextHop: string;
        effectivePreference: number;
      };
    };
    assert.equal(plan.change.kind, "configure_static_route");
    assert.equal(plan.change.operation, "add");
    assert.equal(plan.change.destination, "198.18.99.0");
    assert.equal(plan.change.subnetMask, "255.255.255.0");
    assert.equal(plan.change.nextHop, "198.18.98.254");
    assert.equal(plan.change.effectivePreference, 100);
    assert.equal(plan.before.route.exists, false);

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      after: {
        exists: boolean;
        destination: string;
        nextHop: string;
        effectivePreference: number;
      };
      transaction: {
        status: string;
        stages: Array<{ stage: string; status: string }>;
      };
      transactionLogPath: string;
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.exists, true);
    assert.equal(result.after.destination, "198.18.99.0");
    assert.equal(result.after.nextHop, "198.18.98.254");
    assert.equal(result.after.effectivePreference, 100);
    assert.equal(result.transaction.status, "committed");
    assert.deepEqual(
      result.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.equal(configurator.staticRoutes.length, 1);
    assert.equal(configurator.savedStaticRoutes.length, 1);
    assert.equal(
      transactionJournal.records.at(-1)?.kind,
      "configure_static_route",
    );
  });

  test("supports AR routers for static-route plans", async () => {
    const configurator = new FakeConfigurator();
    configurator.identitySystemMac = "00-E0-FC-60-1B-9A";
    const manager = createManager(configurator);
    const plan = (await manager.planChange(
      staticRouteRequest("add", { device: "core01" }),
    )) as {
      planId: string;
      status: string;
      device: { name: string; model: string };
      change: { kind: string };
    };
    assert.equal(plan.status, "planned");
    assert.equal(plan.device.name, "core01");
    assert.equal(plan.device.model, "AR2220");
    assert.equal(plan.change.kind, "configure_static_route");

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      device: { model: string };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.device.model, "AR2220");
  });

  test("rejects duplicate and same-destination static routes", async () => {
    const duplicateConfigurator = new FakeConfigurator();
    duplicateConfigurator.staticRoutes = [staticRoute()];
    const duplicateManager = createManager(duplicateConfigurator);
    await assert.rejects(
      () => duplicateManager.planChange(staticRouteRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );

    const conflictConfigurator = new FakeConfigurator();
    conflictConfigurator.staticRoutes = [
      staticRoute({ nextHop: "198.18.98.253" }),
    ];
    const conflictManager = createManager(conflictConfigurator);
    await assert.rejects(
      () => conflictManager.planChange(staticRouteRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );
  });

  test("removes only an exact static route and restores it on apply failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.staticRoutes = [staticRoute({ preference: 100 })];
    configurator.savedStaticRoutes = [staticRoute({ preference: 100 })];
    configurator.staticRouteApplyResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(
      staticRouteRequest("remove", { preference: 100 }),
    );
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      rollback: { after: { exists: boolean; effectivePreference: number } };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.rollback.after.exists, true);
    assert.equal(result.rollback.after.effectivePreference, 100);
    assert.equal(configurator.staticRoutes.length, 1);
  });

  test("rejects removal when the exact static route is absent", async () => {
    const configurator = new FakeConfigurator();
    configurator.staticRoutes = [
      staticRoute({ nextHop: "198.18.98.253", preference: 100 }),
    ];
    const manager = createManager(configurator);
    await assert.rejects(
      () => manager.planChange(staticRouteRequest("remove", { preference: 100 })),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );
  });

  test("aborts a static-route change before mutation when snapshot fails", async () => {
    const configurator = new FakeConfigurator();
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const manager = createManager(configurator, { snapshotWriter });
    const plan = await manager.planChange(staticRouteRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      snapshotError: { code: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "not_committed");
    assert.equal(result.snapshotError.code, "CONFIGURATION_SNAPSHOT_FAILED");
    assert.equal(result.transaction.status, "not_committed");
    assert.equal(configurator.staticRoutes.length, 0);
    assert.equal(configurator.staticRouteCalls.includes("apply"), false);
  });

  test("rolls back running and startup state after a static-route save failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.staticRoutePersistFailuresRemaining = 1;
    const manager = createManager(configurator);
    const plan = await manager.planChange(staticRouteRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: { status: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.recovery.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.equal(configurator.staticRoutes.length, 0);
    assert.equal(configurator.savedStaticRoutes.length, 0);
    assert.equal(
      configurator.staticRouteCalls.filter((call) => call === "persist").length,
      2,
    );
  });

  test("restores precise static-route preference after a remove save failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.staticRoutes = [staticRoute({ preference: 100 })];
    configurator.savedStaticRoutes = [staticRoute({ preference: 100 })];
    configurator.staticRoutePersistFailuresRemaining = 1;
    const manager = createManager(configurator);
    const plan = await manager.planChange(
      staticRouteRequest("remove", { preference: 100 }),
    );
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.recovery.status, "rolled_back");
    assert.equal(configurator.staticRoutes.length, 1);
    assert.equal(configurator.staticRoutes[0]?.effectivePreference, 100);
    assert.equal(configurator.savedStaticRoutes.length, 1);
    assert.equal(configurator.savedStaticRoutes[0]?.effectivePreference, 100);
  });

  test("commits an OSPF network declaration and records normalized fields", async () => {
    const configurator = new FakeConfigurator();
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(ospfRequest())) as {
      planId: string;
      change: {
        kind: string;
        processId: number;
        areaId: string;
        network: string;
        prefixLength: number;
        wildcard: string;
      };
    };
    assert.equal(plan.change.kind, "configure_ospf_network");
    assert.equal(plan.change.processId, 99);
    assert.equal(plan.change.areaId, "0.0.0.0");
    assert.equal(plan.change.network, "198.18.99.0");
    assert.equal(plan.change.prefixLength, 24);
    assert.equal(plan.change.wildcard, "0.0.0.255");

    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      after: { exists: boolean; processExists: boolean };
      transaction: {
        status: string;
        stages: Array<{ stage: string; status: string }>;
      };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.exists, true);
    assert.equal(result.after.processExists, true);
    assert.equal(result.transaction.status, "committed");
    assert.deepEqual(
      result.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.deepEqual(configurator.ospfProcessIds, [99]);
    assert.deepEqual(configurator.savedOspfProcessIds, [99]);
    assert.equal(
      transactionJournal.records.at(-1)?.kind,
      "configure_ospf_network",
    );
  });

  test("rejects duplicate and missing OSPF network declarations", async () => {
    const duplicateConfigurator = new FakeConfigurator();
    duplicateConfigurator.ospfProcessIds = [99];
    duplicateConfigurator.ospfNetworks = [
      {
        processId: 99,
        areaId: "0.0.0.0",
        network: "198.18.99.0",
        prefixLength: 24,
        wildcard: "0.0.0.255",
      },
    ];
    const duplicateManager = createManager(duplicateConfigurator);
    await assert.rejects(
      () => duplicateManager.planChange(ospfRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );

    const missingManager = createManager(new FakeConfigurator());
    await assert.rejects(
      () => missingManager.planChange(ospfRequest("remove")),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );
  });

  test("aborts an OSPF change before mutation when snapshot fails", async () => {
    const configurator = new FakeConfigurator();
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const manager = createManager(configurator, { snapshotWriter });
    const plan = await manager.planChange(ospfRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      transaction: { status: string };
    };
    assert.equal(result.status, "not_committed");
    assert.equal(result.transaction.status, "not_committed");
    assert.deepEqual(configurator.ospfProcessIds, []);
    assert.equal(configurator.ospfCalls.includes("apply"), false);
  });

  test("removes a newly created OSPF process after apply failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.ospfApplyResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(ospfRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      rollback: { after: { exists: boolean; processExists: boolean } };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.rollback.after.exists, false);
    assert.equal(result.rollback.after.processExists, false);
    assert.deepEqual(configurator.ospfProcessIds, []);
  });

  test("rolls back running and startup OSPF state after save failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.ospfPersistFailuresRemaining = 1;
    const manager = createManager(configurator);
    const plan = await manager.planChange(ospfRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.recovery.status, "rolled_back");
    assert.deepEqual(configurator.ospfProcessIds, []);
    assert.deepEqual(configurator.savedOspfProcessIds, []);
    assert.equal(
      configurator.ospfCalls.filter((call) => call === "persist").length,
      2,
    );
  });

  test("rollback preserves an OSPF process that existed before the change", async () => {
    const configurator = new FakeConfigurator();
    configurator.ospfProcessIds = [99];
    configurator.ospfNetworks = [
      {
        processId: 99,
        areaId: "0.0.0.0",
        network: "198.18.99.0",
        prefixLength: 24,
        wildcard: "0.0.0.255",
      },
    ];
    configurator.savedOspfProcessIds = [99];
    configurator.savedOspfNetworks = structuredClone(
      configurator.ospfNetworks,
    );
    configurator.ospfApplyResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(ospfRequest("remove"));
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
    };
    assert.equal(result.status, "rolled_back");
    assert.deepEqual(configurator.ospfProcessIds, [99]);
    assert.equal(configurator.ospfNetworks.length, 1);
    assert.equal(configurator.ospfNetworks[0]?.network, "198.18.99.0");
  });

  test("plans and commits a VRRP group with full transaction evidence", async () => {
    const configurator = new FakeConfigurator();
    prepareVrrpBaseline(configurator);
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(
      vrrpRequest("create", { priority: 120 }),
    )) as {
      planId: string;
      change: {
        kind: string;
        operation: string;
        vlanId: number;
        vrid: number;
        virtualIp: string;
        priority: number;
      };
      forward: { sequence: string[] };
    };
    assert.equal(plan.change.kind, "configure_vrrp_group");
    assert.equal(plan.change.vlanId, 998);
    assert.equal(plan.change.vrid, 98);
    assert.equal(plan.change.virtualIp, "198.18.98.254");
    assert.equal(plan.change.priority, 120);
    assert.equal(plan.forward.sequence.includes("save"), true);

    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      after: { exists: boolean; virtualIp: string; priority: number };
      persisted: { exists: boolean; priority: number };
      transaction: {
        status: string;
        stages: Array<{ stage: string; status: string }>;
      };
      transactionLogPath: string;
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.exists, true);
    assert.equal(result.after.virtualIp, "198.18.98.254");
    assert.equal(result.after.priority, 120);
    assert.equal(result.persisted.exists, true);
    assert.equal(result.persisted.priority, 120);
    assert.match(
      result.transactionLogPath,
      /var[\\/]transactions[\\/][0-9a-f-]{36}\.json$/,
    );
    assert.deepEqual(
      result.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.equal(transactionJournal.records.at(-1)?.kind, "configure_vrrp_group");
    assert.equal(transactionJournal.records.at(-1)?.status, "committed");
  });

  test("rejects VRRP virtual IPs outside the Vlanif subnet and duplicate VRIDs", async () => {
    const outside = new FakeConfigurator();
    prepareVrrpBaseline(outside);
    await assert.rejects(
      () =>
        createManager(outside).planChange(
          vrrpRequest("create", { virtualIp: "198.18.99.254" }),
        ),
      (error: unknown) =>
        error instanceof AppError && error.code === "CONFIGURATION_NOT_SAFE",
    );

    const duplicate = new FakeConfigurator();
    prepareVrrpBaseline(duplicate);
    duplicate.vrrpGroups = [fakeVrrpGroup()];
    duplicate.savedVrrpGroups = [fakeVrrpGroup()];
    await assert.rejects(
      () => createManager(duplicate).planChange(vrrpRequest("create")),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );
  });

  test("aborts VRRP before mutation when the snapshot fails", async () => {
    const configurator = new FakeConfigurator();
    prepareVrrpBaseline(configurator);
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const manager = createManager(configurator, { snapshotWriter });
    const plan = await manager.planChange(vrrpRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      transaction: { status: string };
    };
    assert.equal(result.status, "not_committed");
    assert.equal(result.transaction.status, "not_committed");
    assert.equal(configurator.vrrpCalls.includes("apply"), false);
    assert.equal(configurator.vrrpGroups.length, 0);
  });

  test("rolls back a VRRP apply failure and dual-save failure", async () => {
    const applyFailure = new FakeConfigurator();
    prepareVrrpBaseline(applyFailure);
    applyFailure.vrrpApplyResult = "failed";
    const applyManager = createManager(applyFailure);
    const applyPlan = await applyManager.planChange(vrrpRequest());
    const applyResult = (await applyManager.applyChange(
      String(applyPlan.planId),
    )) as {
      status: string;
      transaction: { status: string };
    };
    assert.equal(applyResult.status, "rolled_back");
    assert.equal(applyResult.transaction.status, "rolled_back");
    assert.equal(applyFailure.vrrpGroups.length, 0);
    assert.equal(applyFailure.savedVrrpGroups.length, 0);

    const saveFailure = new FakeConfigurator();
    prepareVrrpBaseline(saveFailure);
    saveFailure.vrrpPersistFailuresRemaining = 1;
    const saveManager = createManager(saveFailure);
    const savePlan = await saveManager.planChange(vrrpRequest());
    const saveResult = (await saveManager.applyChange(
      String(savePlan.planId),
    )) as {
      status: string;
      recovery: { status: string };
    };
    assert.equal(saveResult.status, "rolled_back");
    assert.equal(saveResult.recovery.status, "rolled_back");
    assert.equal(saveFailure.vrrpGroups.length, 0);
    assert.equal(saveFailure.savedVrrpGroups.length, 0);
    assert.equal(
      saveFailure.vrrpCalls.filter((call) => call === "persist").length,
      2,
    );
  });

  test("rejects duplicate OSPF area authentication and commits a redacted set", async () => {
    const password = "Stage14-Secret!";
    const duplicate = new FakeConfigurator();
    prepareOspfAuthBaseline(duplicate);
    duplicate.ospfAreas = [fakeOspfAreaAuth()];
    duplicate.savedOspfAreas = [fakeOspfAreaAuth()];
    await assert.rejects(
      () =>
        createManager(duplicate).planChange(
          ospfAuthRequest("set", { password }),
        ),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );

    const configurator = new FakeConfigurator();
    prepareOspfAuthBaseline(configurator);
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(
      ospfAuthRequest("set", { password }),
    )) as {
      planId: string;
      change: {
        kind: string;
        mode: string;
        keyId: number;
        password: string;
      };
      forward: { sequence: string[] };
    };
    assert.equal(plan.change.kind, "configure_ospf_area_auth");
    assert.equal(plan.change.mode, "md5");
    assert.equal(plan.change.keyId, 1);
    assert.equal(plan.change.password, "[REDACTED]");
    assert.equal(
      plan.forward.sequence.some((step) =>
        step.includes("cipher [REDACTED]"),
      ),
      true,
    );
    assert.doesNotMatch(JSON.stringify(plan), new RegExp(password));

    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      after: { authMode: string; keyId: number; hasCipher: boolean };
      persisted: { authMode: string; keyId: number; hasCipher: boolean };
      transaction: {
        stages: Array<{ stage: string; status: string }>;
      };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.authMode, "md5");
    assert.equal(result.after.keyId, 1);
    assert.equal(result.after.hasCipher, true);
    assert.equal(result.persisted.hasCipher, true);
    assert.deepEqual(
      result.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    const finalJournal = transactionJournal.records.at(-1);
    assert.equal(finalJournal?.kind, "configure_ospf_area_auth");
    assert.equal(finalJournal?.status, "committed");
    assert.doesNotMatch(JSON.stringify(result), new RegExp(password));
    assert.doesNotMatch(JSON.stringify(finalJournal), new RegExp(password));
  });

  test("aborts an OSPF authentication change on snapshot or save failures", async () => {
    const snapshotConfigurator = new FakeConfigurator();
    prepareOspfAuthBaseline(snapshotConfigurator);
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const snapshotManager = createManager(snapshotConfigurator, {
      snapshotWriter,
    });
    const snapshotPlan = await snapshotManager.planChange(ospfAuthRequest());
    const snapshotResult = (await snapshotManager.applyChange(
      String(snapshotPlan.planId),
    )) as { status: string };
    assert.equal(snapshotResult.status, "not_committed");
    assert.equal(snapshotConfigurator.ospfAreaAuthCalls.includes("apply"), false);

    const saveConfigurator = new FakeConfigurator();
    prepareOspfAuthBaseline(saveConfigurator);
    saveConfigurator.ospfAreaAuthPersistFailuresRemaining = 1;
    const saveManager = createManager(saveConfigurator);
    const savePlan = await saveManager.planChange(ospfAuthRequest());
    const saveResult = (await saveManager.applyChange(
      String(savePlan.planId),
    )) as {
      status: string;
      recovery: { status: string };
    };
    assert.equal(saveResult.status, "rolled_back");
    assert.equal(saveResult.recovery.status, "rolled_back");
    assert.deepEqual(saveConfigurator.ospfAreas, []);
    assert.deepEqual(saveConfigurator.savedOspfAreas, []);
    assert.equal(
      saveConfigurator.ospfAreaAuthCalls.filter(
        (call) => call === "persist",
      ).length,
      2,
    );
  });

  test("supports AR routers for OSPF network transactions", async () => {
    const configurator = new FakeConfigurator();
    configurator.identitySystemMac = "00-E0-FC-60-1B-9A";
    const manager = createManager(configurator);
    const plan = (await manager.planChange(
      ospfRequest("add", { device: "core01" }),
    )) as {
      planId: string;
      device: { model: string };
    };
    assert.equal(plan.device.model, "AR2220");
    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      device: { model: string };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.device.model, "AR2220");
  });

  test("commits STP bridge priority and records the pre-change STP brief", async () => {
    const configurator = new FakeConfigurator();
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(stpPriorityRequest(4096))) as {
      planId: string;
      change: { kind: string; priority: number };
      before: {
        priority: {
          priority: number;
          explicitPriority: boolean;
          brief: { discardingPorts: string[] };
        };
      };
      inverse: { sequence: string[] };
    };
    assert.equal(plan.change.kind, "configure_stp_priority");
    assert.equal(plan.change.priority, 4096);
    assert.equal(plan.before.priority.priority, 32768);
    assert.equal(plan.before.priority.explicitPriority, false);
    assert.deepEqual(plan.before.priority.brief.discardingPorts, [
      "GigabitEthernet0/0/24",
    ]);
    assert.equal(plan.inverse.sequence.includes("undo stp priority"), true);

    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      after: {
        priority: number;
        explicitPriority: boolean;
        brief: { discardingPorts: string[] };
      };
      stpBrief: { discardingPorts: string[] };
      transaction: {
        status: string;
        stages: Array<{ stage: string; status: string }>;
      };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.priority, 4096);
    assert.equal(result.after.explicitPriority, true);
    assert.deepEqual(result.after.brief.discardingPorts, [
      "GigabitEthernet0/0/24",
    ]);
    assert.deepEqual(result.stpBrief.discardingPorts, [
      "GigabitEthernet0/0/24",
    ]);
    assert.equal(result.transaction.status, "committed");
    assert.deepEqual(
      result.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.equal(configurator.stpPriority, 4096);
    assert.equal(configurator.savedStpPriority, 4096);
    assert.equal(
      transactionJournal.records.at(-1)?.kind,
      "configure_stp_priority",
    );
  });

  test("rejects an identical STP bridge priority", async () => {
    const configurator = new FakeConfigurator();
    configurator.stpPriority = 4096;
    configurator.stpExplicitPriority = true;
    const manager = createManager(configurator);
    await assert.rejects(
      () => manager.planChange(stpPriorityRequest(4096)),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );
  });

  test("aborts STP priority before mutation when snapshot fails", async () => {
    const configurator = new FakeConfigurator();
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const manager = createManager(configurator, { snapshotWriter });
    const plan = await manager.planChange(stpPriorityRequest(4096));
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      snapshotError: { code: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "not_committed");
    assert.equal(result.snapshotError.code, "CONFIGURATION_SNAPSHOT_FAILED");
    assert.equal(result.transaction.status, "not_committed");
    assert.equal(configurator.stpPriority, 32768);
    assert.equal(configurator.stpCalls.includes("apply"), false);
  });

  test("restores the implicit default STP priority after apply failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.stpApplyResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(stpPriorityRequest(4096));
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      rollback: {
        after: { priority: number; explicitPriority: boolean };
      };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.rollback.after.priority, 32768);
    assert.equal(result.rollback.after.explicitPriority, false);
    assert.deepEqual(configurator.stpCommands.slice(-2), [
      "stp priority 4096",
      "undo stp priority",
    ]);
  });

  test("reports STP priority rollback failure without claiming restoration", async () => {
    const configurator = new FakeConfigurator();
    configurator.stpApplyResult = "failed";
    configurator.stpRollbackResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(stpPriorityRequest(4096));
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      transaction: { status: string };
    };
    assert.equal(result.status, "rollback_failed");
    assert.equal(result.transaction.status, "rollback_failed");
    assert.equal(configurator.stpPriority, 4096);
  });

  test("restores running and startup STP priority after save failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.stpPersistFailuresRemaining = 1;
    const manager = createManager(configurator);
    const plan = await manager.planChange(stpPriorityRequest(4096));
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: { status: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.recovery.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.equal(configurator.stpPriority, 32768);
    assert.equal(configurator.stpExplicitPriority, false);
    assert.equal(configurator.savedStpPriority, 32768);
    assert.equal(configurator.savedStpExplicitPriority, false);
    assert.equal(
      configurator.stpCalls.filter((call) => call === "persist").length,
      2,
    );
    assert.equal(configurator.stpCommands.includes("undo stp priority"), true);
  });

  test("uses undo when setting an explicit priority back to the default", async () => {
    const configurator = new FakeConfigurator();
    configurator.stpPriority = 4096;
    configurator.stpExplicitPriority = true;
    configurator.savedStpPriority = 4096;
    configurator.savedStpExplicitPriority = true;
    const manager = createManager(configurator);
    const plan = await manager.planChange(stpPriorityRequest(32768));
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      after: { priority: number; explicitPriority: boolean };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.priority, 32768);
    assert.equal(result.after.explicitPriority, false);
    assert.equal(configurator.stpCommands.includes("undo stp priority"), true);
  });

  test("commits a DHCP pool, enables DHCP when needed, and records the transaction", async () => {
    const configurator = new FakeConfigurator();
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(dhcpPoolRequest())) as {
      planId: string;
      change: {
        kind: string;
        operation: string;
        poolName: string;
        network: string;
        gateway: string;
        dnsList: string[];
      };
      forward: { sequence: string[] };
    };
    assert.equal(plan.change.kind, "configure_dhcp_pool");
    assert.equal(plan.change.operation, "create");
    assert.equal(plan.change.network, "198.18.97.0");
    assert.equal(plan.change.gateway, "198.18.97.1");
    assert.deepEqual(plan.change.dnsList, ["198.18.97.53"]);
    assert.equal(plan.forward.sequence.includes("dhcp enable"), true);

    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      after: { exists: boolean; dhcpEnabled: boolean; gateway: string | null };
      transaction: {
        status: string;
        stages: Array<{ stage: string; status: string }>;
      };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.exists, true);
    assert.equal(result.after.dhcpEnabled, true);
    assert.equal(result.after.gateway, "198.18.97.1");
    assert.equal(result.transaction.status, "committed");
    assert.deepEqual(
      result.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.equal(configurator.dhcpEnabled, true);
    assert.equal(configurator.savedDhcpEnabled, true);
    assert.deepEqual(
      configurator.savedDhcpPools.map((pool) => pool.poolName),
      ["MCP_TEST_POOL"],
    );
    assert.equal(
      transactionJournal.records.at(-1)?.kind,
      "configure_dhcp_pool",
    );
  });

  test("preserves an existing global dhcp enable when creating another pool", async () => {
    const configurator = new FakeConfigurator();
    configurator.dhcpEnabled = true;
    configurator.savedDhcpEnabled = true;
    configurator.dhcpPools = [
      dhcpPoolDefinition({
        poolName: "EXISTING",
        network: "198.18.96.0",
        gateway: "198.18.96.1",
      }),
    ];
    configurator.savedDhcpPools = structuredClone(configurator.dhcpPools);
    const manager = createManager(configurator);
    const plan = await manager.planChange(dhcpPoolRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
    };
    assert.equal(result.status, "verified");
    assert.equal(configurator.dhcpCommands.includes("dhcp enable"), false);
    assert.deepEqual(
      configurator.dhcpPools.map((pool) => pool.poolName).sort(),
      ["EXISTING", "MCP_TEST_POOL"],
    );
  });

  test("rejects duplicate DHCP pool names and overlapping pool networks", async () => {
    const duplicate = new FakeConfigurator();
    duplicate.dhcpPools = [dhcpPoolDefinition()];
    duplicate.savedDhcpPools = structuredClone(duplicate.dhcpPools);
    await assert.rejects(
      () => createManager(duplicate).planChange(dhcpPoolRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );

    const overlapping = new FakeConfigurator();
    overlapping.dhcpPools = [
      dhcpPoolDefinition({
        poolName: "EXISTING",
        network: "198.18.0.0",
        prefixLength: 16,
        subnetMask: "255.255.0.0",
        gateway: "198.18.0.1",
      }),
    ];
    overlapping.savedDhcpPools = structuredClone(overlapping.dhcpPools);
    await assert.rejects(
      () => createManager(overlapping).planChange(dhcpPoolRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("rejects DHCP pool removal while the pool has active leases", async () => {
    const configurator = new FakeConfigurator();
    configurator.dhcpEnabled = true;
    configurator.savedDhcpEnabled = true;
    configurator.dhcpPools = [dhcpPoolDefinition()];
    configurator.savedDhcpPools = structuredClone(configurator.dhcpPools);
    configurator.dhcpPoolUsed = 3;
    await assert.rejects(
      () => createManager(configurator).planChange(dhcpPoolRequest("remove")),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("removes an exact zero-lease DHCP pool and persists its absence", async () => {
    const configurator = new FakeConfigurator();
    configurator.dhcpEnabled = true;
    configurator.savedDhcpEnabled = true;
    configurator.dhcpPools = [dhcpPoolDefinition()];
    configurator.savedDhcpPools = structuredClone(configurator.dhcpPools);
    const manager = createManager(configurator);
    const plan = (await manager.planChange(dhcpPoolRequest("remove"))) as {
      planId: string;
      change: { operation: string; poolName: string };
    };
    assert.equal(plan.change.operation, "remove");
    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      after: { exists: boolean; dhcpEnabled: boolean };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.exists, false);
    assert.equal(result.after.dhcpEnabled, true);
    assert.deepEqual(configurator.dhcpPools, []);
    assert.deepEqual(configurator.savedDhcpPools, []);
    assert.equal(configurator.savedDhcpEnabled, true);
  });

  test("restores an exactly removed DHCP pool after a save failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.dhcpEnabled = true;
    configurator.savedDhcpEnabled = true;
    configurator.dhcpPools = [dhcpPoolDefinition()];
    configurator.savedDhcpPools = structuredClone(configurator.dhcpPools);
    configurator.dhcpPersistFailuresRemaining = 1;
    const manager = createManager(configurator);
    const plan = await manager.planChange(dhcpPoolRequest("remove"));
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.recovery.status, "rolled_back");
    assert.equal(configurator.dhcpPools.length, 1);
    assert.deepEqual(configurator.dhcpPools[0], dhcpPoolDefinition());
    assert.equal(configurator.savedDhcpPools.length, 1);
    assert.deepEqual(configurator.savedDhcpPools[0], dhcpPoolDefinition());
  });

  test("aborts a DHCP pool change before mutation when snapshot fails", async () => {
    const configurator = new FakeConfigurator();
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const manager = createManager(configurator, { snapshotWriter });
    const plan = await manager.planChange(dhcpPoolRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      snapshotError: { code: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "not_committed");
    assert.equal(result.snapshotError.code, "CONFIGURATION_SNAPSHOT_FAILED");
    assert.equal(result.transaction.status, "not_committed");
    assert.equal(configurator.dhcpCalls.includes("apply"), false);
    assert.deepEqual(configurator.dhcpPools, []);
  });

  test("rolls a DHCP pool back after apply failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.dhcpApplyResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(dhcpPoolRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      rollback: { after: { exists: boolean; dhcpEnabled: boolean } };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.rollback.after.exists, false);
    assert.equal(result.rollback.after.dhcpEnabled, false);
    assert.deepEqual(configurator.dhcpPools, []);
    assert.equal(configurator.dhcpEnabled, false);
    assert.equal(configurator.dhcpCommands.includes("undo dhcp enable"), true);
  });

  test("reports DHCP pool rollback failure without claiming restoration", async () => {
    const configurator = new FakeConfigurator();
    configurator.dhcpApplyResult = "failed";
    configurator.dhcpRollbackResult = "failed";
    const manager = createManager(configurator);
    const plan = await manager.planChange(dhcpPoolRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      transaction: { status: string };
    };
    assert.equal(result.status, "rollback_failed");
    assert.equal(result.transaction.status, "rollback_failed");
    assert.equal(configurator.dhcpPools.length, 1);
  });

  test("restores running and startup DHCP state after a save failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.dhcpPersistFailuresRemaining = 1;
    const manager = createManager(configurator);
    const plan = await manager.planChange(dhcpPoolRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: { status: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.recovery.status, "rolled_back");
    assert.equal(result.transaction.status, "rolled_back");
    assert.deepEqual(configurator.dhcpPools, []);
    assert.deepEqual(configurator.savedDhcpPools, []);
    assert.equal(configurator.dhcpEnabled, false);
    assert.equal(configurator.savedDhcpEnabled, false);
    assert.equal(
      configurator.dhcpCalls.filter((call) => call === "persist").length,
      2,
    );
  });

  test("reports saved_not_rolled_back when DHCP recovery persistence fails", async () => {
    const configurator = new FakeConfigurator();
    configurator.dhcpPersistFailuresRemaining = 2;
    const manager = createManager(configurator);
    const plan = await manager.planChange(dhcpPoolRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      recovery: { status: string };
    };
    assert.equal(result.status, "saved_not_rolled_back");
    assert.equal(result.recovery.status, "saved_not_rolled_back");
    assert.deepEqual(configurator.dhcpPools, []);
    assert.equal(
      configurator.dhcpCalls.filter((call) => call === "persist").length,
      2,
    );
  });

  test("rejects invalid DHCP gateway placement before planning writes", async () => {
    const manager = createManager(new FakeConfigurator());
    await assert.rejects(
      () =>
        manager.planChange(
          dhcpPoolRequest("create", { gateway: "198.18.97.0" }),
        ),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
    await assert.rejects(
      () =>
        manager.planChange(
          dhcpPoolRequest("create", { network: "198.18.97.1" }),
        ),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
  });

  test("supports AR routers for DHCP pool transactions", async () => {
    const configurator = new FakeConfigurator();
    configurator.identitySystemMac = "00-E0-FC-60-1B-9A";
    const manager = createManager(configurator);
    const plan = (await manager.planChange(
      dhcpPoolRequest("create", { device: "core01" }),
    )) as {
      planId: string;
      device: { model: string };
    };
    assert.equal(plan.device.model, "AR2220");
    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      device: { model: string };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.device.model, "AR2220");
  });

  test("allows AC controllers to create VLANs and configure Vlanif IPv4", async () => {
    const vlanConfigurator = new FakeConfigurator();
    vlanConfigurator.identitySystemMac = "00-E0-FC-14-6D-B4";
    const vlanManager = createManager(vlanConfigurator);
    const vlanPlan = (await vlanManager.planChange({
      ...request(),
      device: "AC1",
    })) as {
      planId: string;
      device: { model: string };
    };
    assert.equal(vlanPlan.device.model, "AC6005");
    const vlanResult = (await vlanManager.applyChange(vlanPlan.planId)) as {
      status: string;
    };
    assert.equal(vlanResult.status, "verified");

    const vlanifConfigurator = new FakeConfigurator();
    vlanifConfigurator.identitySystemMac = "00-E0-FC-14-6D-B4";
    vlanifConfigurator.state = present(996, "MCP-AC-MANAGEMENT");
    const vlanifManager = createManager(vlanifConfigurator);
    const vlanifPlan = (await vlanifManager.planChange(
      vlanifRequest("198.18.96.1", 24, 996, "AC1"),
    )) as {
      planId: string;
      device: { model: string };
    };
    assert.equal(vlanifPlan.device.model, "AC6005");
    const vlanifResult = (await vlanifManager.applyChange(
      vlanifPlan.planId,
    )) as { status: string };
    assert.equal(vlanifResult.status, "verified");
  });

  test("rejects switch-only and router-only changes on AC controllers", async () => {
    const rejected = [
      stpPriorityRequest(4096, "AC1"),
      staticRouteRequest("add", { device: "AC1" }),
      { ...vrrpRequest("create", { vlanId: 996 }), device: "AC1" },
    ];
    for (const change of rejected) {
      await assert.rejects(
        () =>
          createManager(new FakeConfigurator()).planChange(
            change as VlanChangeRequest,
          ),
        (error: unknown) =>
          error instanceof AppError &&
          error.code === "CONFIGURATION_NOT_SAFE",
      );
    }
  });

  test("commits a CAPWAP source interface through all six stages", async () => {
    const configurator = new FakeConfigurator();
    prepareCapwapBaseline(configurator);
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(capwapRequest())) as {
      planId: string;
      change: { kind: string; operation: string; vlanId: number };
      forward: { sequence: string[] };
      inverse: { sequence: string[] };
    };
    assert.equal(plan.change.kind, "configure_capwap_source");
    assert.equal(
      plan.forward.sequence.includes(
        "capwap source interface vlanif 996",
      ),
      true,
    );
    assert.equal(
      plan.inverse.sequence.includes(
        "undo capwap source interface vlanif 996",
      ),
      true,
    );

    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      after: { exists: boolean; vlanId: number | null };
      transaction: {
        status: string;
        stages: Array<{ stage: string; status: string }>;
      };
    };
    assert.equal(result.status, "verified");
    assert.deepEqual(result.after, { exists: true, vlanId: 996 });
    assert.equal(result.transaction.status, "committed");
    assert.deepEqual(
      result.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.equal(configurator.capwapSourceVlanId, 996);
    assert.equal(configurator.savedCapwapSourceVlanId, 996);
    assert.equal(
      transactionJournal.records.at(-1)?.kind,
      "configure_capwap_source",
    );
  });

  test("previews the complete CAPWAP undo command for source removal", async () => {
    const configurator = new FakeConfigurator();
    prepareCapwapBaseline(configurator);
    configurator.capwapSourceVlanId = 996;
    configurator.savedCapwapSourceVlanId = 996;
    const manager = createManager(configurator);
    const plan = (await manager.planChange(
      capwapRequest("remove", 996),
    )) as {
      forward: { sequence: string[] };
    };
    assert.equal(
      plan.forward.sequence.includes(
        "undo capwap source interface vlanif 996",
      ),
      true,
    );
  });

  test("aborts or dual-rolls-back CAPWAP changes on snapshot and save failures", async () => {
    const snapshotConfigurator = new FakeConfigurator();
    prepareCapwapBaseline(snapshotConfigurator);
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const snapshotManager = createManager(snapshotConfigurator, {
      snapshotWriter,
    });
    const snapshotPlan = await snapshotManager.planChange(capwapRequest());
    const snapshotResult = (await snapshotManager.applyChange(
      String(snapshotPlan.planId),
    )) as { status: string; snapshotError: { code: string } };
    assert.equal(snapshotResult.status, "not_committed");
    assert.equal(
      snapshotResult.snapshotError.code,
      "CONFIGURATION_SNAPSHOT_FAILED",
    );
    assert.equal(snapshotConfigurator.capwapCalls.includes("apply"), false);

    const saveConfigurator = new FakeConfigurator();
    prepareCapwapBaseline(saveConfigurator);
    saveConfigurator.capwapPersistFailuresRemaining = 1;
    const saveManager = createManager(saveConfigurator);
    const savePlan = await saveManager.planChange(capwapRequest());
    const saveResult = (await saveManager.applyChange(
      String(savePlan.planId),
    )) as {
      status: string;
      recovery: { status: string };
    };
    assert.equal(saveResult.status, "rolled_back");
    assert.equal(saveResult.recovery.status, "rolled_back");
    assert.equal(saveConfigurator.capwapSourceVlanId, null);
    assert.equal(saveConfigurator.savedCapwapSourceVlanId, null);
    assert.equal(
      saveConfigurator.capwapCalls.filter((call) => call === "persist")
        .length,
      2,
    );

    const savedRecoveryConfigurator = new FakeConfigurator();
    prepareCapwapBaseline(savedRecoveryConfigurator);
    savedRecoveryConfigurator.capwapPersistFailuresRemaining = 2;
    const savedRecoveryManager = createManager(savedRecoveryConfigurator);
    const savedRecoveryPlan = await savedRecoveryManager.planChange(
      capwapRequest(),
    );
    const savedRecoveryResult = (await savedRecoveryManager.applyChange(
      String(savedRecoveryPlan.planId),
    )) as { status: string; recovery: { status: string } };
    assert.equal(savedRecoveryResult.status, "saved_not_rolled_back");
    assert.equal(
      savedRecoveryResult.recovery.status,
      "saved_not_rolled_back",
    );
    assert.equal(savedRecoveryConfigurator.capwapSourceVlanId, null);

    const rollbackFailureConfigurator = new FakeConfigurator();
    prepareCapwapBaseline(rollbackFailureConfigurator);
    rollbackFailureConfigurator.capwapPersistFailuresRemaining = 1;
    rollbackFailureConfigurator.capwapRollbackResult = "failed";
    const rollbackFailureManager = createManager(rollbackFailureConfigurator);
    const rollbackFailurePlan = await rollbackFailureManager.planChange(
      capwapRequest(),
    );
    const rollbackFailureResult = (await rollbackFailureManager.applyChange(
      String(rollbackFailurePlan.planId),
    )) as { status: string; recovery: { status: string } };
    assert.equal(rollbackFailureResult.status, "rollback_failed");
    assert.equal(rollbackFailureResult.recovery.status, "rollback_failed");
  });

  test("creates a WLAN service and redacts its passphrase everywhere", async () => {
    const configurator = new FakeConfigurator();
    prepareWlanBaseline(configurator);
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const password = "Stage15B-Secret!";
    const plan = (await manager.planChange(
      wlanServiceRequest("create", { passphrase: password }),
    )) as {
      planId: string;
      change: { passphrase: string };
      forward: { sequence: string[] };
    };
    assert.equal(plan.change.passphrase, "[REDACTED]");
    assert.equal(
      plan.forward.sequence.some((step) => step.includes("[REDACTED]")),
      true,
    );
    assert.doesNotMatch(JSON.stringify(plan), new RegExp(password));

    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      after: {
        apGroupExists: boolean;
        securityProfileExists: boolean;
        ssidProfileExists: boolean;
        vapProfileExists: boolean;
        bindingExists: boolean;
        hasCipher: boolean;
      };
      transaction: { status: string };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.transaction.status, "committed");
    assert.equal(result.after.apGroupExists, true);
    assert.equal(result.after.securityProfileExists, true);
    assert.equal(result.after.ssidProfileExists, true);
    assert.equal(result.after.vapProfileExists, true);
    assert.equal(result.after.bindingExists, true);
    assert.equal(result.after.hasCipher, true);
    assert.equal(configurator.wlanService?.bindingExists, true);
    assert.equal(configurator.savedWlanService?.bindingExists, true);
    assert.doesNotMatch(JSON.stringify(result), new RegExp(password));
    const finalJournal = transactionJournal.records.at(-1);
    assert.equal(finalJournal?.kind, "configure_wlan_service");
    assert.doesNotMatch(JSON.stringify(finalJournal), new RegExp(password));
  });

  test("removes a WLAN service and restores full state after apply or save failures", async () => {
    const identity = {
      profileName: "mcp_wlan_test",
      apGroup: "mcp_ap_group",
      wlanId: 1,
      radio: "all" as const,
    };
    const complete = fakeWlanServiceObservation(null, identity, {
      apGroupExists: true,
      securityProfileExists: true,
      ssidProfileExists: true,
      vapProfileExists: true,
      bindingExists: true,
      ssid: "MCP-TEST-WIFI",
      serviceVlanId: 997,
      forwardMode: "direct-forward",
      securityMode: "wpa2-psk-aes",
      hasCipher: true,
      cipher: "%$%$ORIGINAL-CIPHER%$%$",
      exists: true,
    });
    const removeConfigurator = new FakeConfigurator();
    prepareWlanBaseline(removeConfigurator);
    removeConfigurator.wlanService = structuredClone(complete);
    removeConfigurator.savedWlanService = structuredClone(complete);
    const removeManager = createManager(removeConfigurator);
    const removePlan = await removeManager.planChange(
      wlanServiceRequest("remove"),
    );
    const removed = (await removeManager.applyChange(
      String(removePlan.planId),
    )) as {
      status: string;
      after: {
        apGroupExists: boolean;
        securityProfileExists: boolean;
        ssidProfileExists: boolean;
        vapProfileExists: boolean;
        bindingExists: boolean;
      };
    };
    assert.equal(removed.status, "verified");
    assert.equal(removed.after.apGroupExists, false);
    assert.equal(removed.after.securityProfileExists, false);
    assert.equal(removed.after.ssidProfileExists, false);
    assert.equal(removed.after.vapProfileExists, false);
    assert.equal(removed.after.bindingExists, false);
    assert.equal(removeConfigurator.wlanService, null);

    const applyFailure = new FakeConfigurator();
    prepareWlanBaseline(applyFailure);
    applyFailure.wlanApplyResult = "failed";
    const applyManager = createManager(applyFailure);
    const applyPlan = await applyManager.planChange(wlanServiceRequest());
    const applyResult = (await applyManager.applyChange(
      String(applyPlan.planId),
    )) as { status: string };
    assert.equal(applyResult.status, "rolled_back");
    assert.equal(applyFailure.wlanService?.apGroupExists, false);

    const saveFailure = new FakeConfigurator();
    prepareWlanBaseline(saveFailure);
    saveFailure.wlanPersistFailuresRemaining = 1;
    const saveManager = createManager(saveFailure);
    const savePlan = await saveManager.planChange(wlanServiceRequest());
    const saveResult = (await saveManager.applyChange(
      String(savePlan.planId),
    )) as { status: string; recovery: { status: string } };
    assert.equal(saveResult.status, "rolled_back");
    assert.equal(saveResult.recovery.status, "rolled_back");
    assert.equal(saveFailure.wlanService?.exists, false);
    assert.equal(saveFailure.savedWlanService?.apGroupExists, false);
    assert.equal(
      saveFailure.wlanCalls.filter((call) => call === "persist").length,
      2,
    );

    const removeSaveFailure = new FakeConfigurator();
    prepareWlanBaseline(removeSaveFailure);
    removeSaveFailure.wlanService = structuredClone(complete);
    removeSaveFailure.savedWlanService = structuredClone(complete);
    removeSaveFailure.wlanPersistFailuresRemaining = 1;
    const removeSaveManager = createManager(removeSaveFailure);
    const removeSavePlan = await removeSaveManager.planChange(
      wlanServiceRequest("remove"),
    );
    const removeSaveResult = (await removeSaveManager.applyChange(
      String(removeSavePlan.planId),
    )) as {
      status: string;
      recovery: {
        status: string;
        rollback: {
          after: {
            exists: boolean;
            bindingExists: boolean;
            securityMode: string | null;
            hasCipher: boolean;
          };
        };
        save: { after: { exists: boolean; bindingExists: boolean } };
      };
    };
    assert.equal(removeSaveResult.status, "rolled_back");
    assert.equal(removeSaveResult.recovery.status, "rolled_back");
    assert.equal(removeSaveResult.recovery.rollback.after.exists, true);
    assert.equal(removeSaveResult.recovery.rollback.after.bindingExists, true);
    assert.equal(
      removeSaveResult.recovery.rollback.after.securityMode,
      "wpa2-psk-aes",
    );
    assert.equal(removeSaveResult.recovery.rollback.after.hasCipher, true);
    assert.equal(removeSaveResult.recovery.save.after.exists, true);
    assert.equal(removeSaveResult.recovery.save.after.bindingExists, true);
    assert.equal(removeSaveFailure.wlanService?.exists, true);
    assert.equal(removeSaveFailure.savedWlanService?.exists, true);
    assert.equal(
      removeSaveFailure.wlanCalls.filter((call) => call === "persist").length,
      2,
    );
  });

  test("registers a WLAN AP through all six stages and records the transaction", async () => {
    const configurator = new FakeConfigurator();
    prepareWlanApBaseline(configurator);
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(wlanApRequest())) as {
      planId: string;
      change: {
        kind: string;
        operation: string;
        apId: number;
        apMac: string;
        apName: string;
        apGroup: string;
      };
      forward: { sequence: string[] };
      inverse: { sequence: string[] };
    };
    assert.equal(plan.change.kind, "configure_wlan_ap");
    assert.equal(plan.change.operation, "register");
    assert.equal(plan.change.apId, 99);
    assert.equal(plan.change.apMac, "0200-5e00-0099");
    assert.equal(plan.change.apName, "MCP-TEST-AP99");
    assert.equal(plan.change.apGroup, "mcp_ap_group");
    assert.equal(plan.forward.sequence.includes("save"), true);
    assert.equal(
      plan.forward.sequence.includes("ap-group mcp_ap_group"),
      true,
    );
    assert.equal(
      plan.inverse.sequence.includes("undo ap ap-id 99"),
      true,
    );

    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      after: {
        exists: boolean;
        macAddress: string;
        name: string;
        group: string;
      };
      persisted: {
        exists: boolean;
        macAddress: string;
        name: string;
        group: string;
      };
      transaction: {
        status: string;
        stages: Array<{ stage: string; status: string }>;
      };
      transactionLogPath: string;
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.exists, true);
    assert.equal(result.after.macAddress, "0200-5e00-0099");
    assert.equal(result.after.name, "MCP-TEST-AP99");
    assert.equal(result.after.group, "mcp_ap_group");
    assert.equal(result.persisted.exists, true);
    assert.equal(result.persisted.macAddress, "0200-5e00-0099");
    assert.equal(result.persisted.name, "MCP-TEST-AP99");
    assert.equal(result.persisted.group, "mcp_ap_group");
    assert.match(
      result.transactionLogPath,
      /var[\\/]transactions[\\/][0-9a-f-]{36}\.json$/,
    );
    assert.deepEqual(
      result.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.equal(configurator.wlanApRegistrations.length, 1);
    assert.equal(configurator.savedWlanApRegistrations.length, 1);
    const finalJournal = transactionJournal.records.at(-1);
    assert.equal(finalJournal?.kind, "configure_wlan_ap");
    assert.equal(finalJournal?.status, "committed");
  });

  test("removes a WLAN AP and restores exact state after apply or save failures", async () => {
    const configurator = new FakeConfigurator();
    prepareWlanApBaseline(configurator);
    configurator.wlanApRegistrations = [presentWlanAp()];
    configurator.savedWlanApRegistrations = [presentWlanAp()];
    const manager = createManager(configurator);
    const plan = (await manager.planChange(wlanApRequest("remove"))) as {
      planId: string;
      forward: { sequence: string[] };
    };
    assert.equal(
      plan.forward.sequence.includes("undo ap ap-id 99"),
      true,
    );
    const removed = (await manager.applyChange(plan.planId)) as {
      status: string;
      after: { exists: boolean };
      persisted: { exists: boolean };
    };
    assert.equal(removed.status, "verified");
    assert.equal(removed.after.exists, false);
    assert.equal(removed.persisted.exists, false);
    assert.deepEqual(configurator.wlanApRegistrations, []);
    assert.deepEqual(configurator.savedWlanApRegistrations, []);

    const applyFailure = new FakeConfigurator();
    prepareWlanApBaseline(applyFailure);
    applyFailure.wlanApRegistrations = [presentWlanAp()];
    applyFailure.savedWlanApRegistrations = [presentWlanAp()];
    applyFailure.wlanApApplyResult = "failed";
    const applyManager = createManager(applyFailure);
    const applyPlan = await applyManager.planChange(wlanApRequest("remove"));
    const applyResult = (await applyManager.applyChange(
      String(applyPlan.planId),
    )) as { status: string };
    assert.equal(applyResult.status, "rolled_back");
    assert.deepEqual(applyFailure.wlanApRegistrations, [presentWlanAp()]);
    assert.equal(applyFailure.wlanApCalls.includes("rollback"), true);

    const saveFailure = new FakeConfigurator();
    prepareWlanApBaseline(saveFailure);
    saveFailure.wlanApRegistrations = [presentWlanAp()];
    saveFailure.savedWlanApRegistrations = [presentWlanAp()];
    saveFailure.wlanApPersistFailuresRemaining = 1;
    const saveManager = createManager(saveFailure);
    const savePlan = await saveManager.planChange(wlanApRequest("remove"));
    const saveResult = (await saveManager.applyChange(
      String(savePlan.planId),
    )) as {
      status: string;
      recovery: { status: string };
    };
    assert.equal(saveResult.status, "rolled_back");
    assert.equal(saveResult.recovery.status, "rolled_back");
    assert.deepEqual(saveFailure.wlanApRegistrations, [presentWlanAp()]);
    assert.deepEqual(saveFailure.savedWlanApRegistrations, [presentWlanAp()]);
    assert.equal(
      saveFailure.wlanApCalls.filter((call) => call === "persist").length,
      2,
    );
  });

  test("rejects invalid WLAN AP identities and missing AP groups", async () => {
    const invalidMac = new FakeConfigurator();
    prepareWlanApBaseline(invalidMac);
    await assert.rejects(
      () =>
        createManager(invalidMac).planChange(
          wlanApRequest("register", { apMac: "0100-5e00-0099" }),
        ),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );

    const missingGroup = new FakeConfigurator();
    prepareWlanApBaseline(missingGroup);
    missingGroup.wlanApGroups = ["default"];
    await assert.rejects(
      () =>
        createManager(missingGroup).planChange(
          wlanApRequest("register", { apGroup: "missing_group" }),
        ),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );

    for (const [label, populated, request] of [
      [
        "AP ID",
        [presentWlanAp(99, "0200-5e00-0100", "OTHER-AP")],
        wlanApRequest(),
      ],
      [
        "AP MAC",
        [presentWlanAp(98, "0200-5e00-0099", "OTHER-AP")],
        wlanApRequest(),
      ],
      [
        "AP name",
        [presentWlanAp(98, "0200-5e00-0100", "MCP-TEST-AP99")],
        wlanApRequest(),
      ],
    ] as const) {
      const configurator = new FakeConfigurator();
      prepareWlanApBaseline(configurator);
      configurator.wlanApRegistrations = structuredClone([...populated]);
      configurator.savedWlanApRegistrations = structuredClone([...populated]);
      await assert.rejects(
        () => createManager(configurator).planChange(request),
        (error: unknown) =>
          error instanceof AppError &&
          error.code === "CHANGE_PRECONDITION_FAILED",
        `${label} collision was not rejected.`,
      );
    }

    for (const device of ["Aggregation01", "core01"]) {
      await assert.rejects(
        () =>
          createManager(new FakeConfigurator()).planChange(
            wlanApRequest("register", { device }),
          ),
        (error: unknown) =>
          error instanceof AppError &&
          error.code === "CONFIGURATION_NOT_SAFE",
        `WLAN AP registration was not rejected on ${device}.`,
      );
    }
  });

  test("rejects WLAN AP removal when running and startup state disagree", async () => {
    const configurator = new FakeConfigurator();
    prepareWlanApBaseline(configurator);
    configurator.wlanApRegistrations = [presentWlanAp()];
    configurator.savedWlanApRegistrations = [];
    await assert.rejects(
      () =>
        createManager(configurator).planChange(wlanApRequest("remove")),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("aborts or rolls back WLAN AP changes on snapshot, apply, or save failures", async () => {
    const snapshotConfigurator = new FakeConfigurator();
    prepareWlanApBaseline(snapshotConfigurator);
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const snapshotManager = createManager(snapshotConfigurator, {
      snapshotWriter,
    });
    const snapshotPlan = await snapshotManager.planChange(wlanApRequest());
    const snapshotResult = (await snapshotManager.applyChange(
      String(snapshotPlan.planId),
    )) as { status: string; transaction: { status: string } };
    assert.equal(snapshotResult.status, "not_committed");
    assert.equal(snapshotResult.transaction.status, "not_committed");
    assert.equal(snapshotConfigurator.wlanApCalls.includes("apply"), false);
    assert.deepEqual(snapshotConfigurator.wlanApRegistrations, []);

    const applyConfigurator = new FakeConfigurator();
    prepareWlanApBaseline(applyConfigurator);
    applyConfigurator.wlanApApplyResult = "failed";
    const applyManager = createManager(applyConfigurator);
    const applyPlan = await applyManager.planChange(wlanApRequest());
    const applyResult = (await applyManager.applyChange(
      String(applyPlan.planId),
    )) as { status: string };
    assert.equal(applyResult.status, "rolled_back");
    assert.deepEqual(applyConfigurator.wlanApRegistrations, []);
    assert.equal(applyConfigurator.wlanApCalls.includes("rollback"), true);

    const rollbackConfigurator = new FakeConfigurator();
    prepareWlanApBaseline(rollbackConfigurator);
    rollbackConfigurator.wlanApApplyResult = "failed";
    rollbackConfigurator.wlanApRollbackResult = "failed";
    const rollbackManager = createManager(rollbackConfigurator);
    const rollbackPlan = await rollbackManager.planChange(wlanApRequest());
    const rollbackResult = (await rollbackManager.applyChange(
      String(rollbackPlan.planId),
    )) as { status: string };
    assert.equal(rollbackResult.status, "rollback_failed");

    const saveConfigurator = new FakeConfigurator();
    prepareWlanApBaseline(saveConfigurator);
    saveConfigurator.wlanApPersistFailuresRemaining = 1;
    const saveManager = createManager(saveConfigurator);
    const savePlan = await saveManager.planChange(wlanApRequest());
    const saveResult = (await saveManager.applyChange(
      String(savePlan.planId),
    )) as {
      status: string;
      recovery: { status: string };
    };
    assert.equal(saveResult.status, "rolled_back");
    assert.equal(saveResult.recovery.status, "rolled_back");
    assert.deepEqual(saveConfigurator.wlanApRegistrations, []);
    assert.deepEqual(saveConfigurator.savedWlanApRegistrations, []);
    assert.equal(
      saveConfigurator.wlanApCalls.filter((call) => call === "persist").length,
      2,
    );
  });

  test("adds DHCP Option 43 with forward-compatible persistence", async () => {
    const configurator = new FakeConfigurator();
    const manager = createManager(configurator);
    const option43IpList = ["198.18.98.1", "198.18.98.2"];
    const plan = (await manager.planChange(
      dhcpPoolRequest("create", { option43IpList }),
    )) as {
      planId: string;
      change: { option43IpList: string[] };
      forward: { sequence: string[] };
    };
    assert.deepEqual(plan.change.option43IpList, option43IpList);
    assert.equal(
      plan.forward.sequence.includes(
        "option 43 sub-option 2 ip-address 198.18.98.1 198.18.98.2",
      ),
      true,
    );
    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      persisted: { option43IpList: string[] };
    };
    assert.equal(result.status, "verified");
    assert.deepEqual(result.persisted.option43IpList, option43IpList);
    assert.deepEqual(configurator.dhcpPools[0]?.option43IpList, option43IpList);
    assert.deepEqual(
      configurator.savedDhcpPools[0]?.option43IpList,
      option43IpList,
    );
  });

  test("commits AR NAT outbound Easy IP with all six transaction stages", async () => {
    const configurator = new FakeConfigurator();
    prepareNatBaseline(configurator);
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(natOutboundRequest())) as {
      planId: string;
      status: string;
      device: { name: string; model: string };
      change: {
        kind: string;
        operation: string;
        interfaceName: string;
        aclNumber: number;
        mode: string;
      };
      before: { outbound: { exists: boolean } };
      forward: { sequence: string[] };
    };
    assert.equal(plan.status, "planned");
    assert.equal(plan.device.name, "core01");
    assert.equal(plan.device.model, "AR2220");
    assert.equal(plan.change.kind, "configure_nat_outbound");
    assert.equal(plan.change.interfaceName, "GigabitEthernet0/0/1");
    assert.equal(plan.change.aclNumber, 2099);
    assert.equal(plan.change.mode, "easy_ip");
    assert.equal(plan.before.outbound.exists, false);
    assert.equal(
      plan.forward.sequence.includes(
        "rule permit source 198.18.87.0 0.0.0.255",
      ),
      true,
    );
    assert.equal(
      plan.forward.sequence.includes(
        "nat outbound 2099",
      ),
      true,
    );

    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      after: { exists: boolean; aclNumber: number; mode: string };
      transaction: {
        status: string;
        stages: Array<{ stage: string; status: string }>;
      };
      transactionLogPath: string;
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.exists, true);
    assert.equal(result.after.aclNumber, 2099);
    assert.equal(result.after.mode, "easy_ip");
    assert.equal(result.transaction.status, "committed");
    assert.deepEqual(
      result.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.equal(configurator.natOutbounds.length, 1);
    assert.equal(configurator.savedNatOutbounds.length, 1);
    assert.equal(configurator.natAcls[0]?.rules[0]?.sourceNetwork, "198.18.87.0");
    assert.equal(transactionJournal.records.at(-1)?.kind, "configure_nat_outbound");
  });

  test("commits AR NAT address-group mode and records the group range", async () => {
    const configurator = new FakeConfigurator();
    prepareNatBaseline(configurator);
    const manager = createManager(configurator);
    const plan = (await manager.planChange(
      natOutboundRequest("set", {
        mode: "address_group",
        noPat: true,
      }),
    )) as {
      planId: string;
      forward: { sequence: string[] };
    };
    assert.equal(
      plan.forward.sequence.includes(
        "nat address-group 7 198.18.88.10 198.18.88.20",
      ),
      true,
    );
    assert.equal(
      plan.forward.sequence.includes(
        "nat outbound 2099 address-group 7 no-pat",
      ),
      true,
    );
    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      after: { exists: boolean; mode: string; addressGroupId: number };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.after.exists, true);
    assert.equal(result.after.mode, "address_group");
    assert.equal(result.after.addressGroupId, 7);
    assert.deepEqual(configurator.natAddressGroups, [
      {
        groupId: 7,
        startIp: "198.18.88.10",
        endIp: "198.18.88.20",
      },
    ]);
    assert.deepEqual(configurator.savedNatAddressGroups, [
      {
        groupId: 7,
        startIp: "198.18.88.10",
        endIp: "198.18.88.20",
      },
    ]);
  });

  test("rejects NAT writes on non-AR devices and duplicate bindings", async () => {
    for (const device of ["Aggregation01", "AC1"]) {
      await assert.rejects(
        () =>
          createManager(new FakeConfigurator()).planChange(
            natOutboundRequest("set", { device }),
          ),
        (error: unknown) =>
          error instanceof AppError &&
          error.code === "CONFIGURATION_NOT_SAFE",
      );
    }

    const duplicate = new FakeConfigurator();
    prepareNatBaseline(duplicate);
    duplicate.natOutbounds = [
      {
        interfaceName: "GigabitEthernet0/0/1",
        aclNumber: 2099,
        mode: "easy_ip",
        addressGroupId: null,
        noPat: false,
        exists: true,
        prompt: "<Huawei>",
        output: "",
      },
    ];
    await assert.rejects(
      () => createManager(duplicate).planChange(natOutboundRequest()),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );

    const addressGroupConflict = new FakeConfigurator();
    prepareNatBaseline(addressGroupConflict);
    addressGroupConflict.natOutbounds = [
      {
        interfaceName: "GigabitEthernet0/0/1",
        aclNumber: 2099,
        mode: "address_group",
        addressGroupId: 7,
        noPat: true,
        exists: true,
        prompt: "<Huawei>",
        output: "",
      },
    ];
    await assert.rejects(
      () =>
        createManager(addressGroupConflict).planChange(
          natOutboundRequest("remove", {
            mode: "address_group",
            addressGroupId: 7,
            noPat: false,
          }),
        ),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );
  });

  test("commits and removes exact AR NAT server entries", async () => {
    const configurator = new FakeConfigurator();
    prepareNatBaseline(configurator);
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(natServerRequest())) as {
      planId: string;
      change: { kind: string; globalPort: number; insidePort: number };
      forward: { sequence: string[] };
    };
    assert.equal(plan.change.kind, "configure_nat_server");
    assert.equal(plan.change.globalPort, 8080);
    assert.equal(plan.change.insidePort, 80);
    assert.equal(
      plan.forward.sequence.includes(
        "nat server protocol tcp global current-interface 8080 inside 198.18.89.10 80",
      ),
      true,
    );
    const applied = (await manager.applyChange(plan.planId)) as {
      status: string;
      transaction: {
        stages: Array<{ stage: string; status: string }>;
      };
    };
    assert.equal(applied.status, "verified");
    assert.deepEqual(
      applied.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.equal(configurator.natServers.length, 1);
    assert.equal(configurator.savedNatServers.length, 1);
    assert.equal(transactionJournal.records.at(-1)?.kind, "configure_nat_server");

    const removeManager = createManager(configurator);
    const removePlan = await removeManager.planChange(natServerRequest("remove"));
    const removed = (await removeManager.applyChange(
      String(removePlan.planId),
    )) as {
      status: string;
      after: { exists: boolean };
    };
    assert.equal(removed.status, "verified");
    assert.equal(removed.after.exists, false);
    assert.deepEqual(configurator.natServers, []);
    assert.deepEqual(configurator.savedNatServers, []);
  });

  test("commits, conflicts, and safely rolls back AR static NAT host mappings", async () => {
    const configurator = new FakeConfigurator();
    prepareNatBaseline(configurator);
    const transactionJournal = new MemoryTransactionJournal();
    const manager = createManager(configurator, { transactionJournal });
    const plan = (await manager.planChange(natStaticRequest())) as {
      planId: string;
      change: {
        kind: string;
        netmask: string;
        globalIp: string;
        insideIp: string;
      };
      forward: { sequence: string[] };
    };
    assert.equal(plan.change.kind, "configure_nat_static");
    assert.equal(plan.change.netmask, "255.255.255.255");
    assert.equal(plan.change.globalIp, "198.18.100.20");
    assert.equal(plan.change.insideIp, "198.18.89.20");
    assert.ok(
      plan.forward.sequence.includes(
        "nat static global 198.18.100.20 inside 198.18.89.20",
      ),
    );
    assert.ok(
      plan.forward.sequence.every(
        (command) => !command.includes("netmask 255.255.255.255"),
      ),
    );

    const applied = (await manager.applyChange(plan.planId)) as {
      status: string;
      transaction: {
        stages: Array<{ stage: string; status: string }>;
      };
    };
    assert.equal(applied.status, "verified");
    assert.deepEqual(
      applied.transaction.stages.map(
        (stage) => `${stage.stage}:${stage.status}`,
      ),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
    assert.equal(configurator.natStatics.length, 1);
    assert.equal(configurator.savedNatStatics.length, 1);
    assert.equal(transactionJournal.records.at(-1)?.kind, "configure_nat_static");

    const conflictManager = createManager(configurator);
    await assert.rejects(
      conflictManager.planChange(
        natStaticRequest("add", {
          globalIp: "198.18.100.20",
          insideIp: "198.18.89.21",
        }),
      ),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED",
    );

    const saveFailureConfigurator = new FakeConfigurator();
    prepareNatBaseline(saveFailureConfigurator);
    saveFailureConfigurator.natStaticPersistFailuresRemaining = 1;
    const saveFailureManager = createManager(saveFailureConfigurator);
    const saveFailurePlan = await saveFailureManager.planChange(
      natStaticRequest("add", {
        globalIp: "198.18.100.30",
        insideIp: "198.18.89.30",
      }),
    );
    const saveFailure = (await saveFailureManager.applyChange(
      String(saveFailurePlan.planId),
    )) as {
      status: string;
      transaction: {
        status: string;
        persistence: { saved: boolean; inSync: boolean };
      };
      recovery: { rollback: { status: string } };
    };
    assert.equal(saveFailure.status, "rolled_back");
    assert.equal(saveFailure.transaction.status, "rolled_back");
    assert.equal(saveFailure.transaction.persistence.saved, false);
    assert.equal(saveFailure.transaction.persistence.inSync, false);
    assert.equal(saveFailure.recovery.rollback.status, "verified");
    assert.deepEqual(saveFailureConfigurator.natStatics, []);

    const removeManager = createManager(configurator);
    const removePlan = await removeManager.planChange(natStaticRequest("remove"));
    const removed = (await removeManager.applyChange(
      String(removePlan.planId),
    )) as {
      status: string;
      after: { exists: boolean };
    };
    assert.equal(removed.status, "verified");
    assert.equal(removed.after.exists, false);
    assert.deepEqual(configurator.natStatics, []);
    assert.deepEqual(configurator.savedNatStatics, []);
  });

  test("allows unassigned AR interfaces except for current-interface NAT server", async () => {
    const configurator = new FakeConfigurator();
    prepareNatBaseline(configurator);
    configurator.vlanifIpInterfaces = [];
    configurator.physicalInterfaceNames = ["GigabitEthernet0/0/2"];
    const manager = createManager(configurator);

    const outboundPlan = (await manager.planChange(
      natOutboundRequest("set", {
        interfaceName: "GigabitEthernet0/0/2",
      }),
    )) as {
      planId: string;
      forward: { sequence: string[] };
    };
    assert.equal(
      outboundPlan.forward.sequence.includes("interface GigabitEthernet0/0/2"),
      true,
    );
    const outboundResult = (await manager.applyChange(
      outboundPlan.planId,
    )) as { status: string };
    assert.equal(outboundResult.status, "verified");

    const serverPlan = (await manager.planChange(
      natServerRequest("add", {
        interfaceName: "GigabitEthernet0/0/2",
        globalIp: "198.18.100.10",
      }),
    )) as {
      planId: string;
      forward: { sequence: string[] };
    };
    assert.equal(
      serverPlan.forward.sequence.includes(
        "nat server protocol tcp global 198.18.100.10 8080 inside 198.18.89.10 80",
      ),
      true,
    );
    const serverResult = (await manager.applyChange(
      serverPlan.planId,
    )) as { status: string };
    assert.equal(serverResult.status, "verified");

    await assert.rejects(
      () =>
        manager.planChange(
          natServerRequest("add", {
            interfaceName: "GigabitEthernet0/0/2",
            globalIp: "current-interface",
            globalPort: 18080,
          }),
        ),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CHANGE_PRECONDITION_FAILED" &&
        error.message.includes("requires an interface IPv4 address"),
    );
  });

  test("aborts AR NAT changes before mutation when snapshot creation fails", async () => {
    const configurator = new FakeConfigurator();
    prepareNatBaseline(configurator);
    const snapshotWriter = new MemorySnapshotWriter();
    snapshotWriter.fail = true;
    const manager = createManager(configurator, { snapshotWriter });
    const plan = await manager.planChange(natOutboundRequest());
    const result = (await manager.applyChange(String(plan.planId))) as {
      status: string;
      snapshotError: { code: string };
      transaction: { status: string };
    };
    assert.equal(result.status, "not_committed");
    assert.equal(result.snapshotError.code, "CONFIGURATION_SNAPSHOT_FAILED");
    assert.equal(result.transaction.status, "not_committed");
    assert.deepEqual(configurator.natOutbounds, []);
    assert.deepEqual(configurator.natAcls, []);
    assert.equal(configurator.natCalls.includes("apply-outbound"), false);
  });

  test("rolls back AR NAT outbound and NAT server apply failures", async () => {
    const outbound = new FakeConfigurator();
    prepareNatBaseline(outbound);
    outbound.natApplyResult = "failed";
    const outboundManager = createManager(outbound);
    const outboundPlan = await outboundManager.planChange(natOutboundRequest());
    const outboundResult = (await outboundManager.applyChange(
      String(outboundPlan.planId),
    )) as { status: string; transaction: { status: string } };
    assert.equal(outboundResult.status, "rolled_back");
    assert.equal(outboundResult.transaction.status, "rolled_back");
    assert.deepEqual(outbound.natOutbounds, []);
    assert.deepEqual(outbound.natAcls, []);
    assert.equal(outbound.natCalls.includes("rollback-outbound"), true);

    const failedRollback = new FakeConfigurator();
    prepareNatBaseline(failedRollback);
    failedRollback.natApplyResult = "failed";
    failedRollback.natRollbackResult = "failed";
    const failedManager = createManager(failedRollback);
    const failedPlan = await failedManager.planChange(natOutboundRequest());
    const failedResult = (await failedManager.applyChange(
      String(failedPlan.planId),
    )) as { status: string; transaction: { status: string } };
    assert.equal(failedResult.status, "rollback_failed");
    assert.equal(failedResult.transaction.status, "rollback_failed");

    const server = new FakeConfigurator();
    prepareNatBaseline(server);
    server.natServerApplyResult = "failed";
    const serverManager = createManager(server);
    const serverPlan = await serverManager.planChange(natServerRequest());
    const serverResult = (await serverManager.applyChange(
      String(serverPlan.planId),
    )) as { status: string; transaction: { status: string } };
    assert.equal(serverResult.status, "rolled_back");
    assert.equal(serverResult.transaction.status, "rolled_back");
    assert.deepEqual(server.natServers, []);
  });

  test("attempts dual rollback after AR NAT save failures", async () => {
    const outbound = new FakeConfigurator();
    prepareNatBaseline(outbound);
    outbound.natPersistFailuresRemaining = 1;
    const outboundManager = createManager(outbound);
    const outboundPlan = await outboundManager.planChange(natOutboundRequest());
    const outboundResult = (await outboundManager.applyChange(
      String(outboundPlan.planId),
    )) as {
      status: string;
      recovery: { status: string };
      transaction: { status: string };
    };
    assert.equal(outboundResult.status, "rolled_back");
    assert.equal(outboundResult.recovery.status, "rolled_back");
    assert.equal(outboundResult.transaction.status, "rolled_back");
    assert.deepEqual(outbound.natOutbounds, []);
    assert.deepEqual(outbound.savedNatOutbounds, []);
    assert.equal(
      outbound.natCalls.filter((call) => call === "persist-outbound").length,
      2,
    );

    const server = new FakeConfigurator();
    prepareNatBaseline(server);
    server.natServerPersistFailuresRemaining = 1;
    const serverManager = createManager(server);
    const serverPlan = await serverManager.planChange(natServerRequest());
    const serverResult = (await serverManager.applyChange(
      String(serverPlan.planId),
    )) as {
      status: string;
      recovery: { status: string };
      transaction: { status: string };
    };
    assert.equal(serverResult.status, "rolled_back");
    assert.equal(serverResult.recovery.status, "rolled_back");
    assert.equal(serverResult.transaction.status, "rolled_back");
    assert.deepEqual(server.natServers, []);
    assert.deepEqual(server.savedNatServers, []);
  });

  test("allows AC physical-interface access and trunk VLAN changes", async () => {
    for (const change of [
      accessRequest(999),
      trunkRequest("add", [999]),
    ]) {
      const configurator = new FakeConfigurator();
      configurator.identitySystemMac = "00-E0-FC-14-6D-B4";
      configurator.state = present(999, "MCP-AC-PHYSICAL");
      const manager = createManager(configurator);
      const plan = (await manager.planChange({
        ...change,
        device: "AC1",
      })) as { status: string; device: { model: string } };
      assert.equal(plan.status, "planned");
      assert.equal(plan.device.model, "AC6005");
    }
  });

  test("commits a six-stage port-isolation change on a switch", async () => {
    const configurator = new FakeConfigurator();
    const manager = createManager(configurator);
    const plan = (await manager.planChange(
      portIsolationRequest("GigabitEthernet0/0/24", 7),
    )) as { planId: string };
    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      saved: boolean;
      inSync: boolean;
      transaction: {
        stages: Array<{ stage: string; status: string }>;
      };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.saved, true);
    assert.equal(result.inSync, true);
    assert.equal(configurator.portIsolationGroupId, 7);
    assert.deepEqual(
      result.transaction.stages.map((stage) => `${stage.stage}:${stage.status}`),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
  });

  test("apply_without_save preserves the running change and skipped persistence state", async () => {
    const configurator = new FakeConfigurator();
    const manager = createManager(configurator);
    const plan = (await manager.planChange(request())) as { planId: string };
    const result = (await manager.applyChange(plan.planId, {
      persistPolicy: "apply_without_save",
    })) as {
      status: string;
      saved: boolean;
      inSync: boolean;
      suggestedSave: { tool: string; labId: string; deviceId: string };
      transaction: {
        persistence: { policy: string; saved: boolean; inSync: boolean };
        stages: Array<{ stage: string; status: string }>;
      };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.saved, false);
    assert.equal(result.inSync, false);
    assert.deepEqual(result.suggestedSave, {
      tool: "save_device_config",
      labId: "campus-lifecycle-test",
      deviceId: "11111111-1111-4111-8111-111111111111",
    });
    assert.deepEqual(result.transaction.persistence, {
      policy: "apply_without_save",
      saved: false,
      inSync: false,
    });
    assert.equal(
      result.transaction.stages.find((stage) => stage.stage === "save")?.status,
      "skipped",
    );
    assert.equal(
      result.transaction.stages.find(
        (stage) => stage.stage === "final_verify",
      )?.status,
      "skipped",
    );
    assert.equal(configurator.calls.includes("persist"), false);
  });

  test("saves a device independently and refuses an addressless endpoint", async () => {
    const configurator = new FakeConfigurator();
    const manager = createManager(configurator);
    const result = (await manager.saveDeviceConfig({
      labId: "campus-lifecycle-test",
      deviceId: "11111111-1111-4111-8111-111111111111",
    })) as {
      status: string;
      saved: boolean;
      inSync: boolean;
      attempts: number;
    };
    assert.equal(result.status, "verified");
    assert.equal(result.saved, true);
    assert.equal(result.inSync, true);
    assert.equal(result.attempts, 1);

    await assert.rejects(
      () =>
        manager.saveDeviceConfig({
          labId: "campus-lifecycle-test",
          deviceId: "99999999-9999-4999-8999-999999999999",
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("rejects every switch-only change on an AR2220 router", async () => {
    const switchOnlyRequests: VlanChangeRequest[] = [
      {
        ...request(),
        device: "core01",
      },
      {
        ...accessRequest(),
        device: "core01",
      },
      {
        ...trunkRequest(),
        device: "core01",
      },
      {
        ...vlanifRequest(),
        device: "core01",
      },
      stpPriorityRequest(4096, "core01"),
    ];

    for (const switchOnlyRequest of switchOnlyRequests) {
      await assert.rejects(
        () =>
          createManager(new FakeConfigurator()).planChange(switchOnlyRequest),
        (error: unknown) =>
          error instanceof AppError &&
          error.code === "CONFIGURATION_NOT_SAFE",
      );
    }
  });

  test("commits a structured advanced ACL rule with six-stage verification", async () => {
    const configurator = new FakeConfigurator();
    configurator.identitySystemMac = "00-E0-FC-60-1B-9A";
    const manager = createManager(configurator);
    const plan = (await manager.planChange(aclRuleRequest())) as {
      planId: string;
      change: { kind: string; target: AclRuleTarget };
    };
    assert.equal(plan.change.kind, "configure_acl_rule");
    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      saved: boolean;
      inSync: boolean;
      transaction: {
        stages: Array<{ stage: string; status: string }>;
      };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.saved, true);
    assert.equal(result.inSync, true);
    assert.equal(configurator.aclRules.length, 1);
    assert.equal(configurator.savedAclRules.length, 1);
    assert.equal(
      configurator.aclRules[0]?.raw,
      "rule 5 permit icmp source 198.18.87.0 0.0.0.255 destination 198.18.89.0 0.0.0.255 icmp-type echo",
    );
    assert.deepEqual(
      result.transaction.stages.map((stage) => `${stage.stage}:${stage.status}`),
      [
        "precheck:succeeded",
        "snapshot:succeeded",
        "apply:succeeded",
        "readback:succeeded",
        "save:succeeded",
        "final_verify:succeeded",
      ],
    );
  });

  test("commits an advanced TCP ACL rule with an exact destination port", async () => {
    const configurator = new FakeConfigurator();
    configurator.identitySystemMac = "00-E0-FC-60-1B-9A";
    const manager = createManager(configurator);
    const target: AclRuleTarget = {
      aclNumber: 3015,
      ruleId: 10,
      action: "permit",
      protocol: "tcp",
      source: {
        type: "network",
        network: "192.168.1.1",
        prefixLength: 32,
      },
      destination: {
        type: "network",
        network: "172.16.1.100",
        prefixLength: 32,
      },
      icmpType: null,
      destinationPort: 21,
    };
    const plan = (await manager.planChange(
      aclRuleRequest("add", target),
    )) as {
      planId: string;
      change: { target: AclRuleTarget };
    };
    assert.equal(plan.change.target.destinationPort, 21);

    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
    };
    assert.equal(result.status, "verified");
    assert.equal(
      configurator.aclRules[0]?.raw,
      "rule 10 permit tcp source 192.168.1.1 0.0.0.0 destination 172.16.1.100 0.0.0.0 destination-port eq 21",
    );
    const removePlan = (await manager.planChange(
      aclRuleRequest("remove", target),
    )) as { planId: string };
    const removeResult = (await manager.applyChange(removePlan.planId)) as {
      status: string;
    };
    assert.equal(removeResult.status, "verified");
    assert.deepEqual(configurator.aclRules, []);
    assert.deepEqual(configurator.savedAclRules, []);
  });

  test("rolls back a destination-port ACL rule after a save failure", async () => {
    const configurator = new FakeConfigurator();
    configurator.identitySystemMac = "00-E0-FC-60-1B-9A";
    configurator.aclRulePersistFailuresRemaining = 1;
    const manager = createManager(configurator);
    const target: AclRuleTarget = {
      aclNumber: 3015,
      ruleId: 15,
      action: "permit",
      protocol: "udp",
      source: { type: "any", network: null, prefixLength: null },
      destination: null,
      icmpType: null,
      destinationPort: 53,
    };
    const plan = (await manager.planChange(
      aclRuleRequest("add", target),
    )) as { planId: string };
    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      recovery: { status: string };
    };
    assert.equal(result.status, "rolled_back");
    assert.equal(result.recovery.status, "rolled_back");
    assert.deepEqual(configurator.aclRules, []);
    assert.deepEqual(configurator.savedAclRules, []);
  });

  test("supports basic ACL rules on switches and exact rule removal on routers", async () => {
    const switchConfigurator = new FakeConfigurator();
    const switchPlan = (await createManager(
      switchConfigurator,
    ).planChange(
      aclRuleRequest("add", {
        device: "Aggregation01",
        aclNumber: 2000,
        action: "deny",
        protocol: "ip",
        destination: null,
        icmpType: null,
      }),
    )) as { status: string; device: { model: string } };
    assert.equal(switchPlan.status, "planned");
    assert.equal(switchPlan.device.model, "S5700");

    const routerConfigurator = new FakeConfigurator();
    routerConfigurator.identitySystemMac = "00-E0-FC-60-1B-9A";
    const target = (aclRuleRequest().change as {
      target: AclRuleTarget;
    }).target;
    routerConfigurator.aclRules = [fakeAclRuleDefinition(target)];
    routerConfigurator.savedAclRules = [fakeAclRuleDefinition(target)];
    const manager = createManager(routerConfigurator);
    const plan = (await manager.planChange(
      aclRuleRequest("remove"),
    )) as { planId: string };
    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
    };
    assert.equal(result.status, "verified");
    assert.deepEqual(routerConfigurator.aclRules, []);
    assert.deepEqual(routerConfigurator.savedAclRules, []);
  });

  test("commits an AR2220 interface traffic-filter only when its ACL exists", async () => {
    const configurator = new FakeConfigurator();
    configurator.identitySystemMac = "00-E0-FC-60-1B-9A";
    const aclTarget = (aclRuleRequest().change as {
      target: AclRuleTarget;
    }).target;
    configurator.aclRules = [fakeAclRuleDefinition(aclTarget)];
    configurator.savedAclRules = [fakeAclRuleDefinition(aclTarget)];
    const manager = createManager(configurator);
    const plan = (await manager.planChange(trafficFilterRequest())) as {
      planId: string;
      change: { kind: string; aclNumber: number };
    };
    assert.equal(plan.change.kind, "configure_interface_traffic_filter");
    assert.equal(plan.change.aclNumber, 3000);
    const result = (await manager.applyChange(plan.planId)) as {
      status: string;
      saved: boolean;
      inSync: boolean;
    };
    assert.equal(result.status, "verified");
    assert.equal(result.saved, true);
    assert.equal(result.inSync, true);
    assert.equal(configurator.trafficFilters[0]?.aclNumber, 3000);
    assert.equal(configurator.savedTrafficFilters[0]?.aclNumber, 3000);

    const missingAcl = new FakeConfigurator();
    missingAcl.identitySystemMac = "00-E0-FC-60-1B-9A";
    await assert.rejects(
      () =>
        createManager(missingAcl).planChange(
          trafficFilterRequest("set", { aclNumber: 3999 }),
        ),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("supports apply_without_save and dual rollback for ACL and traffic-filter changes", async () => {
    const unsaved = new FakeConfigurator();
    unsaved.identitySystemMac = "00-E0-FC-60-1B-9A";
    const unsavedManager = createManager(unsaved);
    const unsavedPlan = (await unsavedManager.planChange(
      aclRuleRequest(),
    )) as { planId: string };
    const unsavedResult = (await unsavedManager.applyChange(
      unsavedPlan.planId,
      { persistPolicy: "apply_without_save" },
    )) as {
      status: string;
      saved: boolean;
      inSync: boolean;
      suggestedSave: { tool: string };
    };
    assert.equal(unsavedResult.status, "verified");
    assert.equal(unsavedResult.saved, false);
    assert.equal(unsavedResult.inSync, false);
    assert.equal(unsavedResult.suggestedSave.tool, "save_device_config");
    assert.equal(unsaved.aclRules.length, 1);
    assert.equal(unsaved.savedAclRules.length, 0);

    const aclFailure = new FakeConfigurator();
    aclFailure.identitySystemMac = "00-E0-FC-60-1B-9A";
    aclFailure.aclRulePersistFailuresRemaining = 1;
    const aclFailureManager = createManager(aclFailure);
    const aclFailurePlan = (await aclFailureManager.planChange(
      aclRuleRequest(),
    )) as { planId: string };
    const aclFailureResult = (await aclFailureManager.applyChange(
      aclFailurePlan.planId,
    )) as {
      status: string;
      recovery: { status: string };
    };
    assert.equal(aclFailureResult.status, "rolled_back");
    assert.equal(aclFailureResult.recovery.status, "rolled_back");
    assert.deepEqual(aclFailure.aclRules, []);
    assert.deepEqual(aclFailure.savedAclRules, []);

    const trafficFailure = new FakeConfigurator();
    trafficFailure.identitySystemMac = "00-E0-FC-60-1B-9A";
    const aclTarget = (aclRuleRequest().change as {
      target: AclRuleTarget;
    }).target;
    trafficFailure.aclRules = [fakeAclRuleDefinition(aclTarget)];
    trafficFailure.savedAclRules = [fakeAclRuleDefinition(aclTarget)];
    trafficFailure.trafficFilterPersistFailuresRemaining = 1;
    const trafficFailureManager = createManager(trafficFailure);
    const trafficFailurePlan = (await trafficFailureManager.planChange(
      trafficFilterRequest(),
    )) as { planId: string };
    const trafficFailureResult = (await trafficFailureManager.applyChange(
      trafficFailurePlan.planId,
    )) as {
      status: string;
      recovery: { status: string };
    };
    assert.equal(trafficFailureResult.status, "rolled_back");
    assert.equal(trafficFailureResult.recovery.status, "rolled_back");
    assert.deepEqual(trafficFailure.trafficFilters, []);
    assert.deepEqual(trafficFailure.savedTrafficFilters, []);
  });

  test("dry-runs and then commits a batch with one final save", async () => {
    const configurator = new FakeConfigurator();
    prepareNatBaseline(configurator);
    const manager = createManager(configurator);
    const changes = [
      staticRouteRequest("add", { device: "core01" }).change,
      natStaticRequest("add").change,
    ];

    const dryRun = (await manager.batchPlanAndApply({
      labId: "campus-lifecycle-test",
      deviceId: "55555555-5555-4555-8555-555555555555",
      changes,
      dryRun: true,
    })) as {
      status: string;
      dryRun: boolean;
      total: number;
      items: Array<{
        index: number;
        kind: string;
        status: string;
        planId: string;
      }>;
    };
    assert.equal(dryRun.status, "planned");
    assert.equal(dryRun.dryRun, true);
    assert.equal(dryRun.total, 2);
    assert.deepEqual(
      dryRun.items.map((item) => [item.index, item.kind, item.status]),
      [
        [0, "configure_static_route", "planned"],
        [1, "configure_nat_static", "planned"],
      ],
    );
    assert.equal(dryRun.items.every((item) => item.planId.length > 0), true);
    assert.deepEqual(configurator.orderedCalls, []);
    assert.equal(configurator.staticRoutes.length, 0);
    assert.equal(configurator.natStatics.length, 0);

    const result = (await manager.batchPlanAndApply({
      labId: "campus-lifecycle-test",
      deviceId: "55555555-5555-4555-8555-555555555555",
      changes,
    })) as {
      status: string;
      total: number;
      saved: boolean;
      inSync: boolean;
      items: Array<{
        index: number;
        kind: string;
        status: string;
        rollbackStatus: string;
      }>;
      finalSaveStatus: { status: string; saved: boolean; inSync: boolean };
    };
    assert.equal(result.status, "verified");
    assert.equal(result.total, 2);
    assert.equal(result.saved, true);
    assert.equal(result.inSync, true);
    assert.deepEqual(result.finalSaveStatus, {
      status: "verified",
      saved: true,
      inSync: true,
      attempts: 1,
      before: {
        kind: "save_status",
        savedFileExists: true,
        inSync: false,
        currentSha256: "a".repeat(64),
        savedSha256: "b".repeat(64),
        currentLineCount: 1,
        savedLineCount: 1,
        ignoredCurrentCommentLines: 0,
        ignoredSavedCommentLines: 0,
      },
      after: {
        kind: "save_status",
        savedFileExists: true,
        inSync: true,
        currentSha256: "a".repeat(64),
        savedSha256: "a".repeat(64),
        currentLineCount: 1,
        savedLineCount: 1,
        ignoredCurrentCommentLines: 0,
        ignoredSavedCommentLines: 0,
      },
      error: null,
    });
    assert.deepEqual(
      result.items.map((item) => [
        item.index,
        item.kind,
        item.status,
        item.rollbackStatus,
      ]),
      [
        [0, "configure_static_route", "applied", "not_needed"],
        [1, "configure_nat_static", "applied", "not_needed"],
      ],
    );
    assert.deepEqual(configurator.orderedCalls, [
      "apply:static-route",
      "apply:nat-static",
    ]);
    assert.equal(configurator.saveAttempts, 1);
    assert.equal(configurator.staticRoutes.length, 1);
    assert.equal(configurator.natStatics.length, 1);
  });

  test("rolls back successful batch items in reverse order after a later failure", async () => {
    const configurator = new FakeConfigurator();
    prepareNatBaseline(configurator);
    configurator.natStaticApplyResult = "failed";
    const manager = createManager(configurator);

    const result = (await manager.batchPlanAndApply({
      labId: "campus-lifecycle-test",
      deviceId: "55555555-5555-4555-8555-555555555555",
      changes: [
        staticRouteRequest("add", { device: "core01" }).change,
        natStaticRequest("add").change,
      ],
    })) as {
      status: string;
      failedIndex: number;
      items: Array<{
        planId: string;
        status: string;
        rollbackStatus: string;
      }>;
      rollback: {
        attempted: boolean;
        status: string;
        verifiedCount: number;
        items: Array<{ index: number; status: string }>;
      };
    };

    assert.equal(result.status, "rolled_back");
    assert.equal(result.failedIndex, 1);
    assert.equal(result.items[0]?.status, "applied");
    assert.equal(result.items[0]?.rollbackStatus, "rolled_back");
    assert.equal(result.items[1]?.status, "failed");
    assert.equal(result.items[1]?.rollbackStatus, "rolled_back");
    assert.deepEqual(result.rollback, {
      requested: true,
      attempted: true,
      status: "rolled_back",
      attemptedCount: 1,
      verifiedCount: 1,
      failedCount: 0,
      items: [
        {
          index: 0,
          kind: "configure_static_route",
          planId: result.items[0]?.planId,
          status: "rolled_back",
        },
      ],
    });
    assert.deepEqual(configurator.orderedCalls, [
      "apply:static-route",
      "apply:nat-static",
      "rollback:nat-static",
      "rollback:static-route",
    ]);
    assert.equal(configurator.staticRoutes.length, 0);
    assert.equal(configurator.natStatics.length, 0);
  });

  test("leaves earlier batch items applied when rollbackOnFailure is false", async () => {
    const configurator = new FakeConfigurator();
    prepareNatBaseline(configurator);
    configurator.natStaticApplyResult = "failed";
    const manager = createManager(configurator);

    const result = (await manager.batchPlanAndApply({
      labId: "campus-lifecycle-test",
      deviceId: "55555555-5555-4555-8555-555555555555",
      changes: [
        staticRouteRequest("add", { device: "core01" }).change,
        natStaticRequest("add").change,
      ],
      rollbackOnFailure: false,
    })) as {
      status: string;
      items: Array<{ rollbackStatus: string }>;
      rollback: { requested: boolean; attempted: boolean; status: string };
    };
    assert.equal(result.status, "failed_partial");
    assert.equal(result.items[0]?.rollbackStatus, "skipped");
    assert.equal(result.items[1]?.rollbackStatus, "rolled_back");
    assert.deepEqual(result.rollback, {
      requested: false,
      attempted: false,
      status: "skipped",
      items: [],
    });
    assert.equal(configurator.staticRoutes.length, 1);
    assert.equal(configurator.natStatics.length, 0);
  });

  test("rolls back the batch and restores startup state when the final save fails", async () => {
    const configurator = new FakeConfigurator();
    prepareNatBaseline(configurator);
    configurator.saveFailuresRemaining = 1;
    const manager = createManager(configurator);

    const result = (await manager.batchPlanAndApply({
      labId: "campus-lifecycle-test",
      deviceId: "55555555-5555-4555-8555-555555555555",
      changes: [
        staticRouteRequest("add", { device: "core01" }).change,
        natStaticRequest("add").change,
      ],
    })) as {
      status: string;
      failedIndex: string;
      finalSaveStatus: { status: string; saved: boolean; inSync: boolean };
      rollback: {
        status: string;
        items: Array<{ index: number; kind: string; status: string }>;
        startupRestore: { status: string; saved: boolean; inSync: boolean };
      };
    };

    assert.equal(result.status, "rolled_back");
    assert.equal(result.failedIndex, "final_save");
    assert.equal(result.finalSaveStatus.status, "failed");
    assert.equal(result.finalSaveStatus.saved, false);
    assert.equal(result.finalSaveStatus.inSync, false);
    assert.equal(result.rollback.status, "rolled_back");
    assert.deepEqual(
      result.rollback.items.map((item) => [
        item.index,
        item.kind,
        item.status,
      ]),
      [
        [1, "configure_nat_static", "rolled_back"],
        [0, "configure_static_route", "rolled_back"],
      ],
    );
    assert.deepEqual(result.rollback.startupRestore, {
      status: "verified",
      saved: true,
      inSync: true,
      attempts: 2,
      before: {
        kind: "save_status",
        savedFileExists: true,
        inSync: false,
        currentSha256: "a".repeat(64),
        savedSha256: "b".repeat(64),
        currentLineCount: 1,
        savedLineCount: 1,
        ignoredCurrentCommentLines: 0,
        ignoredSavedCommentLines: 0,
      },
      after: {
        kind: "save_status",
        savedFileExists: true,
        inSync: true,
        currentSha256: "a".repeat(64),
        savedSha256: "a".repeat(64),
        currentLineCount: 1,
        savedLineCount: 1,
        ignoredCurrentCommentLines: 0,
        ignoredSavedCommentLines: 0,
      },
      error: null,
    });
    assert.deepEqual(configurator.orderedCalls, [
      "apply:static-route",
      "apply:nat-static",
      "rollback:nat-static",
      "rollback:static-route",
    ]);
    assert.equal(configurator.saveAttempts, 2);
    assert.equal(configurator.staticRoutes.length, 0);
    assert.equal(configurator.natStatics.length, 0);
  });

  test("does not persist a partially rolled-back batch after final save failure", async () => {
    const configurator = new FakeConfigurator();
    prepareNatBaseline(configurator);
    configurator.saveFailuresRemaining = 1;
    configurator.natStaticRollbackResult = "failed";
    const manager = createManager(configurator);

    const result = (await manager.batchPlanAndApply({
      labId: "campus-lifecycle-test",
      deviceId: "55555555-5555-4555-8555-555555555555",
      changes: [
        staticRouteRequest("add", { device: "core01" }).change,
        natStaticRequest("add").change,
      ],
    })) as {
      status: string;
      rollback: {
        status: string;
        items: Array<{ index: number; status: string }>;
        startupRestore: {
          status: string;
          reason: string;
          saved: boolean;
          inSync: boolean;
        };
      };
    };

    assert.equal(result.status, "rollback_failed");
    assert.equal(result.rollback.status, "rollback_failed");
    assert.deepEqual(
      result.rollback.items.map((item) => [item.index, item.status]),
      [
        [1, "failed"],
        [0, "rolled_back"],
      ],
    );
    assert.deepEqual(result.rollback.startupRestore, {
      status: "skipped",
      reason: "rollback_incomplete",
      saved: false,
      inSync: false,
    });
    assert.equal(configurator.saveAttempts, 1);
    assert.equal(configurator.staticRoutes.length, 0);
    assert.equal(configurator.natStatics.length, 1);
  });

  test("redacts batch secrets and can defer persistence", async () => {
    const configurator = new FakeConfigurator();
    prepareOspfAuthBaseline(configurator);
    const password = "Stage29-Batch-Secret!";
    const manager = createManager(configurator);

    const result = (await manager.batchPlanAndApply({
      labId: "campus-lifecycle-test",
      deviceId: "11111111-1111-4111-8111-111111111111",
      changes: [
        staticRouteRequest().change,
        ospfAuthRequest("set", { password }).change,
      ],
      saveAtEnd: false,
    })) as {
      status: string;
      saved: boolean;
      inSync: boolean;
      finalSaveStatus: { status: string; reason: string };
      items: Array<{ summary: { change: { password?: string } } }>;
    };

    assert.equal(result.status, "verified_unsaved");
    assert.equal(result.saved, false);
    assert.equal(result.inSync, false);
    assert.deepEqual(result.finalSaveStatus, {
      status: "skipped",
      reason: "saveAtEnd=false",
      saved: false,
      inSync: false,
    });
    assert.equal(
      result.items[1]?.summary.change.password,
      "[REDACTED]",
    );
    assert.doesNotMatch(JSON.stringify(result), new RegExp(password));
    assert.equal(configurator.saveAttempts, 0);
    assert.equal(configurator.staticRoutes.length, 1);
    assert.equal(configurator.ospfAreas.length, 1);
  });
});
