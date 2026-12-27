import assert from "node:assert/strict";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import type { ServerConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { AppError } from "../src/errors.js";

const workspaceRoot = resolve(process.cwd());

function config(): ServerConfig {
  return {
    labs: [
      {
        id: "campus",
        displayName: "校园网实验",
        root: workspaceRoot,
        topologyPath: "test/fixtures/campus-network.topo",
        enspExecutable: "C:\\Program Files\\Huawei\\eNSP\\eNSP_Client.exe",
        automation: {
          openScript: "scripts/click-start-all.ps1",
          startAllScript: "scripts/click-start-all.ps1",
          startMethod: "wm_command",
        },
        limits: { maxTopologyBytes: 8 * 1024 * 1024 },
        capabilities: {
          offline: true,
          liveRead: true,
          processObservation: true,
          lifecycle: false,
          configuration: false,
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

function endpointServicesConfig(configuration = true): ServerConfig {
  const value = config();
  const lab = value.labs[0];
  if (lab !== undefined) {
    lab.topologyPath = "test/fixtures/endpoint-services.topo";
    lab.capabilities.configuration = configuration;
  }
  return value;
}

function endpointWindowEvidence(): Record<string, unknown> {
  return {
    found: true,
    processId: 101,
    processName: "eNSP_Client",
    title: "Server1",
    handle: "100",
    visibleBefore: true,
    minimizedBefore: false,
    restored: false,
    visibleAfterRestore: true,
  };
}

function endpointControlResult(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    status: "ok",
    action: "inspect",
    deviceTitle: "PC1",
    endpointKind: "pc",
    message: "",
    elapsedMs: 10,
    window: {
      found: true,
      processId: 101,
      processName: "eNSP_PCServer",
      title: "PC1",
      handle: "100",
      visibleBefore: true,
      minimizedBefore: false,
      restored: false,
      visibleAfterRestore: true,
    },
    controls: {
      ipv4Settings: true,
      dhcpMode: true,
      staticMode: true,
      applyButton: true,
      commandLine: true,
      ssidList: false,
      connectButton: false,
      passwordInput: false,
    },
    ipv4: {
      mode: "static",
      modeSource: "button_style",
      ipAddress: "10.1.2.1",
      subnetMask: "255.255.255.128",
      gateway: "10.1.2.126",
      macAddress: "54-89-98-10-00-10",
      dns1: "8.8.8.8",
      dns2: "0.0.0.0",
    },
    before: null,
    after: null,
    wlan: null,
    applyClicked: false,
    changed: false,
    rollback: null,
    credentials: null,
    ...overrides,
  };
}

describe("MCP application interface", () => {
  test("lists only registered labs", async () => {
    const app = createApp({ config: config() });
    const result = (await app.callTool("list_labs", {})) as {
      labs: Array<{
        id: string;
        topologyPath: string;
        topologyPathConfigured: string;
        topologyPathExists: boolean;
        automation: {
          openScript: {
            resolvedPath: string;
            exists: boolean;
            base: string;
          };
          startAllScript: {
            resolvedPath: string;
            exists: boolean;
            base: string;
          };
        };
        capabilities: { offline: boolean };
      }>;
    };
    assert.equal(result.labs.length, 1);
    assert.equal(result.labs[0]?.id, "campus");
    assert.equal(
      result.labs[0]?.topologyPath,
      resolve(workspaceRoot, "test/fixtures/campus-network.topo"),
    );
    assert.equal(
      result.labs[0]?.topologyPathConfigured,
      "test/fixtures/campus-network.topo",
    );
    assert.equal(result.labs[0]?.topologyPathExists, true);
    assert.equal(result.labs[0]?.automation.openScript.exists, true);
    assert.equal(result.labs[0]?.automation.startAllScript.exists, true);
    assert.equal(result.labs[0]?.capabilities.offline, true);
  });

  test("reports the loaded server version, tools, views, and change kinds", async () => {
    const app = createApp({ config: config() });
    const result = (await app.callTool("get_server_info", {})) as {
      name: string;
      version: string;
      tools: string[];
      inspectViews: string[];
      supportedChangeKinds: string[];
      helperProtocolVersion: number;
      endpointKinds: string[];
      endpointCapabilities: {
        windowAutoOpen: {
          enabledByDefault: boolean;
          requiresTopologyCanvasCoordinates: boolean;
          verifiesExactTitleWindow: boolean;
        };
        serverServiceControl: {
          services: string[];
          actions: string[];
        };
        clientRequests: {
          protocols: string[];
          ftpActions: string[];
        };
        endpointLogReads: { maxLines: number };
      };
    };
    assert.equal(result.name, "ensp-local-mcp");
    assert.equal(result.version, "0.1.0");
    assert.deepEqual(result.tools, [
      "get_server_info",
      "list_labs",
      "get_topology",
      "get_device",
      "get_runtime",
      "inspect_device",
      "verify_console_mapping",
      "ping_device",
      "ping_endpoint",
      "inspect_endpoint",
      "configure_endpoint_ipv4",
      "connect_sta_wlan",
      "control_server_service",
      "run_client_request",
      "read_endpoint_logs",
      "save_device_config",
      "open_lab",
      "start_lab",
      "get_operation",
      "batch_plan_and_apply",
      "plan_change",
      "apply_change",
    ]);
    assert.deepEqual(result.inspectViews, [
      "version",
      "interfaces",
      "vlans",
      "routes",
      "ospf_neighbors",
      "vrrp",
      "stp",
      "arp",
      "dhcp_pool",
      "wlan_ap",
      "wlan_vap",
      "wlan_station",
      "nat",
      "acl",
      "switchport",
      "configuration",
      "save_status",
    ]);
    assert.deepEqual(result.supportedChangeKinds, [
      "create_vlan",
      "assign_access_vlan",
      "allow_trunk_vlans",
      "configure_port_isolation",
      "configure_vlanif_ip",
      "configure_interface_ip",
      "configure_static_route",
      "configure_ospf_network",
      "configure_ospf_area_auth",
      "configure_stp_priority",
      "configure_dhcp_pool",
      "configure_capwap_source",
      "configure_wlan_service",
      "configure_wlan_ap",
      "configure_vrrp_group",
      "configure_nat_outbound",
      "configure_nat_server",
      "configure_nat_static",
      "configure_acl_rule",
      "configure_interface_traffic_filter",
    ]);
    assert.equal(result.helperProtocolVersion, 1);
    assert.deepEqual(result.endpointKinds, [
      "PC",
      "Server",
      "Client",
      "STA",
    ]);
    assert.deepEqual(result.endpointCapabilities.windowAutoOpen, {
      enabledByDefault: true,
      requiresTopologyCanvasCoordinates: true,
      verifiesExactTitleWindow: true,
    });
    assert.deepEqual(result.endpointCapabilities.serverServiceControl.services, [
      "http",
      "ftp",
    ]);
    assert.deepEqual(result.endpointCapabilities.clientRequests.ftpActions, [
      "login",
      "list",
      "get",
    ]);
    assert.equal(result.endpointCapabilities.endpointLogReads.maxLines, 200);
  });

  test("gets a topology and a device through the MCP-facing interface", async () => {
    const app = createApp({ config: config() });
    const topology = (await app.callTool("get_topology", { labId: "campus" })) as {
      counts: { devices: number; links: number };
    };
    assert.deepEqual(topology.counts, { devices: 22, links: 24 });

    const device = (await app.callTool("get_device", {
      labId: "campus",
      device: "core01",
    })) as { device: { name: string }; neighbors: unknown[] };
    assert.equal(device.device.name, "core01");
    assert.ok(device.neighbors.length > 0);
  });

  test("returns actionable errors for unknown labs and invalid arguments", async () => {
    const app = createApp({ config: config() });
    await assert.rejects(
      () => app.callTool("get_topology", { labId: "missing" }),
      (error: unknown) => error instanceof AppError && error.code === "LAB_NOT_FOUND",
    );
    await assert.rejects(
      () => app.callTool("get_device", { labId: "campus" }),
      (error: unknown) => error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
    await assert.rejects(
      () =>
        app.callTool("plan_change", {
          labId: "campus",
          device: "Aggregation01",
          change: {
            kind: "assign_access_vlan",
            interfaceName: "GE0/0/24",
            vlanId: 999,
          },
        }),
      (error: unknown) => error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
    await assert.rejects(
      () =>
        app.callTool("plan_change", {
          labId: "campus",
          device: "Aggregation01",
          change: {
            kind: "allow_trunk_vlans",
            interfaceName: "GE0/0/24",
            operation: "add",
            vlanIds: [999, 999],
          },
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
    await assert.rejects(
      () =>
        app.callTool("plan_change", {
          labId: "campus",
          device: "Aggregation01",
          change: {
            kind: "configure_vlanif_ip",
            vlanId: 998,
            ipAddress: "198.18.98.0",
            prefixLength: 24,
          },
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
    for (const groupId of [0, 65]) {
      await assert.rejects(
        () =>
          app.callTool("plan_change", {
            labId: "campus",
            device: "Aggregation01",
            change: {
              kind: "configure_port_isolation",
              interfaceName: "GigabitEthernet0/0/24",
              groupId,
            },
          }),
        (error: unknown) =>
          error instanceof AppError && error.code === "INVALID_ARGUMENT",
      );
    }
  });

  test("validates the fixed static-route schema before configuration safety checks", async () => {
    const app = createApp({ config: config() });
    await assert.rejects(
      () =>
        app.callTool("plan_change", {
          labId: "campus",
          device: "core01",
          change: {
            kind: "configure_static_route",
            operation: "add",
            destination: "198.18.99.0",
            prefixLength: 24,
            nextHop: "198.18.98.254",
            preference: 100,
          },
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "CONFIGURATION_NOT_SAFE",
    );

    for (const change of [
      {
        kind: "configure_static_route",
        operation: "add",
        destination: "0.0.0.0",
        prefixLength: 0,
        nextHop: "198.18.98.254",
      },
      {
        kind: "configure_static_route",
        operation: "add",
        destination: "198.18.99.1",
        prefixLength: 24,
        nextHop: "198.18.98.254",
      },
      {
        kind: "configure_static_route",
        operation: "add",
        destination: "198.18.99.0",
        prefixLength: 24,
        nextHop: "224.0.0.1",
      },
      {
        kind: "configure_static_route",
        operation: "add",
        destination: "198.18.99.0",
        prefixLength: 24,
        nextHop: "0.0.0.0",
      },
      {
        kind: "configure_static_route",
        operation: "add",
        destination: "198.18.99.0",
        prefixLength: 24,
        nextHop: "198.18.98.254",
        preference: 256,
      },
    ]) {
      await assert.rejects(
        () =>
          app.callTool("plan_change", {
            labId: "campus",
            device: "core01",
            change,
          }),
        (error: unknown) =>
          error instanceof AppError && error.code === "INVALID_ARGUMENT",
      );
    }
  });

  test("validates the physical-interface IPv4 schema before configuration safety checks", async () => {
    const app = createApp({ config: config() });
    await assert.rejects(
      () =>
        app.callTool("plan_change", {
          labId: "campus",
          device: "core01",
          change: {
            kind: "configure_interface_ip",
            interfaceName: "GigabitEthernet0/0/0",
            ipAddress: "198.18.89.1",
            prefixLength: 24,
          },
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "CONFIGURATION_NOT_SAFE",
    );

    for (const change of [
      {
        kind: "configure_interface_ip",
        interfaceName: "Vlanif10",
        ipAddress: "198.18.89.1",
        prefixLength: 24,
      },
      {
        kind: "configure_interface_ip",
        interfaceName: "GigabitEthernet0/0/0.10",
        ipAddress: "198.18.89.1",
        prefixLength: 24,
      },
      {
        kind: "configure_interface_ip",
        interfaceName: "GigabitEthernet0/0/0",
        ipAddress: "198.18.89.0",
        prefixLength: 24,
      },
      {
        kind: "configure_interface_ip",
        interfaceName: "GigabitEthernet0/0/0",
        ipAddress: "198.18.89.255",
        prefixLength: 24,
      },
      {
        kind: "configure_interface_ip",
        interfaceName: "GigabitEthernet0/0/0",
        ipAddress: "224.0.0.1",
        prefixLength: 24,
      },
      {
        kind: "configure_interface_ip",
        interfaceName: "GigabitEthernet0/0/0",
        ipAddress: "198.18.89.1",
        prefixLength: 31,
      },
    ]) {
      await assert.rejects(
        () =>
          app.callTool("plan_change", {
            labId: "campus",
            device: "core01",
            change,
          }),
        (error: unknown) =>
          error instanceof AppError && error.code === "INVALID_ARGUMENT",
      );
    }
  });

  test("validates normalized OSPF network declarations", async () => {
    const app = createApp({ config: config() });
    await assert.rejects(
      () =>
        app.callTool("plan_change", {
          labId: "campus",
          device: "core01",
          change: {
            kind: "configure_ospf_network",
            operation: "add",
            processId: 99,
            areaId: 0,
            network: "198.18.99.0",
            prefixLength: 24,
          },
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "CONFIGURATION_NOT_SAFE",
    );

    for (const change of [
      {
        kind: "configure_ospf_network",
        operation: "add",
        processId: 99,
        areaId: 0,
        network: "0.0.0.0",
        prefixLength: 0,
      },
      {
        kind: "configure_ospf_network",
        operation: "add",
        processId: 99,
        areaId: 0,
        network: "198.18.99.1",
        prefixLength: 24,
      },
      {
        kind: "configure_ospf_network",
        operation: "add",
        processId: 99,
        areaId: "bad-area",
        network: "198.18.99.0",
        prefixLength: 24,
      },
    ]) {
      await assert.rejects(
        () =>
          app.callTool("plan_change", {
            labId: "campus",
            device: "core01",
            change,
          }),
        (error: unknown) =>
          error instanceof AppError && error.code === "INVALID_ARGUMENT",
      );
    }
  });

  test("validates the fixed STP priority schema before safety checks", async () => {
    const app = createApp({ config: config() });
    await assert.rejects(
      () =>
        app.callTool("plan_change", {
          labId: "campus",
          device: "Aggregation01",
          change: {
            kind: "configure_stp_priority",
            priority: 4097,
          },
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
    await assert.rejects(
      () =>
        app.callTool("plan_change", {
          labId: "campus",
          device: "core01",
          change: {
            kind: "configure_stp_priority",
            priority: 4096,
          },
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("validates fixed DHCP pool create and remove schemas", async () => {
    const app = createApp({ config: config() });
    await assert.rejects(
      () =>
        app.callTool("plan_change", {
          labId: "campus",
          device: "Aggregation01",
          change: {
            kind: "configure_dhcp_pool",
            operation: "create",
            poolName: "MCP_TEST_POOL",
            network: "198.18.97.0",
            prefixLength: 24,
            gateway: "198.18.97.1",
            dnsList: ["198.18.97.53"],
          },
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "CONFIGURATION_NOT_SAFE",
    );

    for (const change of [
      {
        kind: "configure_dhcp_pool",
        operation: "create",
        poolName: "-INVALID",
        network: "198.18.97.0",
        prefixLength: 24,
        gateway: "198.18.97.1",
      },
      {
        kind: "configure_dhcp_pool",
        operation: "create",
        poolName: "MCP_TEST_POOL",
        network: "198.18.97.1",
        prefixLength: 24,
        gateway: "198.18.97.1",
      },
      {
        kind: "configure_dhcp_pool",
        operation: "create",
        poolName: "MCP_TEST_POOL",
        network: "198.18.97.0",
        prefixLength: 7,
        gateway: "198.18.97.1",
      },
      {
        kind: "configure_dhcp_pool",
        operation: "create",
        poolName: "MCP_TEST_POOL",
        network: "198.18.97.0",
        prefixLength: 24,
        gateway: "198.18.98.1",
      },
      {
        kind: "configure_dhcp_pool",
        operation: "create",
        poolName: "MCP_TEST_POOL",
        network: "198.18.97.0",
        prefixLength: 24,
        gateway: "198.18.97.0",
      },
      {
        kind: "configure_dhcp_pool",
        operation: "create",
        poolName: "MCP_TEST_POOL",
        network: "198.18.97.0",
        prefixLength: 24,
        gateway: "198.18.97.1",
        dnsList: ["224.0.0.1"],
      },
      {
        kind: "configure_dhcp_pool",
        operation: "create",
        poolName: "MCP_TEST_POOL",
        network: "198.18.97.0",
        prefixLength: 24,
        gateway: "198.18.97.1",
        dnsList: ["198.18.97.53", "198.18.97.53"],
      },
      {
        kind: "configure_dhcp_pool",
        operation: "remove",
        poolName: "bad name",
      },
    ]) {
      await assert.rejects(
        () =>
          app.callTool("plan_change", {
            labId: "campus",
            device: "Aggregation01",
            change,
          }),
        (error: unknown) =>
          error instanceof AppError && error.code === "INVALID_ARGUMENT",
      );
    }
  });

  test("validates CAPWAP, WLAN service, WLAN AP, and DHCP Option 43 schemas", async () => {
    const app = createApp({ config: config() });
    const validChanges = [
      {
        kind: "configure_capwap_source",
        operation: "set",
        vlanId: 996,
      },
      {
        kind: "configure_capwap_source",
        operation: "remove",
        vlanId: 996,
      },
      {
        kind: "configure_wlan_service",
        operation: "create",
        profileName: "mcp_wlan_test",
        apGroup: "mcp_ap_group",
        wlanId: 1,
        ssid: "MCP-TEST-WIFI",
        serviceVlanId: 997,
        securityMode: "wpa2-psk-aes",
        passphrase: "Stage15B-Secret!",
      },
      {
        kind: "configure_wlan_service",
        operation: "remove",
        profileName: "mcp_wlan_test",
        apGroup: "mcp_ap_group",
        wlanId: 1,
      },
      {
        kind: "configure_wlan_ap",
        operation: "register",
        apId: 99,
        apMac: "0200-5e00-0099",
        apName: "MCP-TEST-AP99",
        apGroup: "mcp_ap_group",
      },
      {
        kind: "configure_wlan_ap",
        operation: "remove",
        apId: 99,
      },
      {
        kind: "configure_dhcp_pool",
        operation: "create",
        poolName: "MCP_OPTION43_POOL",
        network: "198.18.97.0",
        prefixLength: 24,
        gateway: "198.18.97.1",
        option43IpList: ["198.18.97.10", "198.18.97.11"],
      },
    ];
    for (const change of validChanges) {
      await assert.rejects(
        () =>
          app.callTool("plan_change", {
            labId: "campus",
            device: "Aggregation01",
            change,
          }),
        (error: unknown) =>
          error instanceof AppError && error.code === "CONFIGURATION_NOT_SAFE",
      );
    }

    const invalidChanges = [
      {
        kind: "configure_capwap_source",
        operation: "set",
        vlanId: 1,
      },
      {
        kind: "configure_wlan_service",
        operation: "create",
        profileName: "-bad",
        apGroup: "mcp_ap_group",
        wlanId: 1,
        ssid: "MCP-TEST-WIFI",
        serviceVlanId: 997,
        securityMode: "open",
      },
      {
        kind: "configure_wlan_service",
        operation: "create",
        profileName: "mcp_wlan_test",
        apGroup: "default",
        wlanId: 1,
        ssid: "MCP-TEST-WIFI",
        serviceVlanId: 997,
        securityMode: "open",
      },
      {
        kind: "configure_wlan_service",
        operation: "create",
        profileName: "mcp_wlan_test",
        apGroup: "mcp_ap_group",
        wlanId: 17,
        radio: 2,
        ssid: "MCP TEST WIFI",
        serviceVlanId: 1,
        securityMode: "open",
      },
      {
        kind: "configure_wlan_service",
        operation: "create",
        profileName: "mcp_wlan_test",
        apGroup: "mcp_ap_group",
        wlanId: 1,
        ssid: "MCP-TEST-WIFI",
        serviceVlanId: 997,
        securityMode: "wpa2-psk-aes",
      },
      {
        kind: "configure_wlan_service",
        operation: "create",
        profileName: "mcp_wlan_test",
        apGroup: "mcp_ap_group",
        wlanId: 1,
        ssid: "MCP-TEST-WIFI",
        serviceVlanId: 997,
        securityMode: "open",
        passphrase: "must-not-be-used",
      },
      {
        kind: "configure_wlan_ap",
        operation: "register",
        apId: -1,
        apMac: "0200-5e00-0099",
        apName: "MCP-TEST-AP99",
        apGroup: "mcp_ap_group",
      },
      {
        kind: "configure_wlan_ap",
        operation: "register",
        apId: 8192,
        apMac: "0200-5e00-0099",
        apName: "MCP-TEST-AP99",
        apGroup: "mcp_ap_group",
      },
      {
        kind: "configure_wlan_ap",
        operation: "register",
        apId: 99,
        apMac: "ffff-ffff-ffff",
        apName: "MCP-TEST-AP99",
        apGroup: "mcp_ap_group",
      },
      {
        kind: "configure_wlan_ap",
        operation: "register",
        apId: 99,
        apMac: "0100-5e00-0099",
        apName: "MCP-TEST-AP99",
        apGroup: "mcp_ap_group",
      },
      {
        kind: "configure_wlan_ap",
        operation: "register",
        apId: 99,
        apMac: "0200-5e00-0099",
        apName: "bad name",
        apGroup: "mcp_ap_group",
      },
      {
        kind: "configure_wlan_ap",
        operation: "register",
        apId: 99,
        apMac: "0200-5e00-0099",
        apName: "MCP-TEST-AP99",
        apGroup: "default",
      },
      {
        kind: "configure_wlan_ap",
        operation: "remove",
        apId: 0,
        apMac: "0200-5e00-0099",
      },
      {
        kind: "configure_dhcp_pool",
        operation: "create",
        poolName: "MCP_OPTION43_POOL",
        network: "198.18.97.0",
        prefixLength: 24,
        gateway: "198.18.97.1",
        option43IpList: ["224.0.0.1"],
      },
      {
        kind: "configure_dhcp_pool",
        operation: "create",
        poolName: "MCP_OPTION43_POOL",
        network: "198.18.97.0",
        prefixLength: 24,
        gateway: "198.18.97.1",
        option43IpList: ["198.18.97.10", "198.18.97.10"],
      },
      {
        kind: "configure_dhcp_pool",
        operation: "create",
        poolName: "MCP_OPTION43_POOL",
        network: "198.18.97.0",
        prefixLength: 24,
        gateway: "198.18.97.1",
        option43IpList: [
          "198.18.97.10",
          "198.18.97.11",
          "198.18.97.12",
        ],
      },
    ];
    for (const change of invalidChanges) {
      await assert.rejects(
        () =>
          app.callTool("plan_change", {
            labId: "campus",
            device: "Aggregation01",
            change,
          }),
        (error: unknown) =>
          error instanceof AppError && error.code === "INVALID_ARGUMENT",
      );
    }
  });

  test("validates AR NAT outbound, server, and static schemas", async () => {
    const app = createApp({ config: config() });
    for (const change of [
      {
        kind: "configure_nat_outbound",
        operation: "set",
        interfaceName: "GigabitEthernet0/0/1",
        aclNumber: 2099,
        mode: "easy_ip",
        sourceNetworks: [{ network: "198.18.87.0", prefixLength: 24 }],
      },
      {
        kind: "configure_nat_outbound",
        operation: "set",
        interfaceName: "GigabitEthernet0/0/1.10",
        aclNumber: 2099,
        mode: "address_group",
        addressGroupId: 7,
        startIp: "198.18.88.10",
        endIp: "198.18.88.20",
        noPat: true,
      },
      {
        kind: "configure_nat_server",
        operation: "add",
        interfaceName: "GigabitEthernet0/0/1",
        protocol: "tcp",
        globalIp: "current-interface",
        globalPort: 8080,
        insideIp: "198.18.89.10",
        insidePort: 80,
      },
      {
        kind: "configure_nat_static",
        operation: "add",
        interfaceName: "GigabitEthernet0/0/1",
        globalIp: "198.18.100.20",
        insideIp: "198.18.89.20",
      },
      {
        kind: "configure_nat_static",
        operation: "remove",
        interfaceName: "GigabitEthernet0/0/1.10",
        globalIp: "198.18.100.16",
        insideIp: "198.18.89.16",
        netmask: "255.255.255.240",
      },
    ]) {
      await assert.rejects(
        () =>
          app.callTool("plan_change", {
            labId: "campus",
            device: "core01",
            change,
          }),
        (error: unknown) =>
          error instanceof AppError && error.code === "CONFIGURATION_NOT_SAFE",
      );
    }

    for (const change of [
      {
        kind: "configure_nat_outbound",
        operation: "set",
        interfaceName: "GE0/0/1",
        aclNumber: 2099,
        mode: "easy_ip",
      },
      {
        kind: "configure_nat_outbound",
        operation: "set",
        interfaceName: "GigabitEthernet0/0/1",
        aclNumber: 3000,
        mode: "easy_ip",
      },
      {
        kind: "configure_nat_outbound",
        operation: "set",
        interfaceName: "GigabitEthernet0/0/1",
        aclNumber: 2099,
        mode: "address_group",
        addressGroupId: 7,
        startIp: "198.18.88.20",
        endIp: "198.18.88.10",
      },
      {
        kind: "configure_nat_outbound",
        operation: "set",
        interfaceName: "GigabitEthernet0/0/1",
        aclNumber: 2099,
        mode: "easy_ip",
        sourceNetworks: [{ network: "198.18.87.1", prefixLength: 24 }],
      },
      {
        kind: "configure_nat_outbound",
        operation: "remove",
        interfaceName: "GigabitEthernet0/0/1",
        aclNumber: 2099,
        mode: "address_group",
      },
      {
        kind: "configure_nat_server",
        operation: "add",
        interfaceName: "GigabitEthernet0/0/1",
        protocol: "tcp",
        globalIp: "224.0.0.1",
        globalPort: 8080,
        insideIp: "198.18.89.10",
        insidePort: 80,
      },
      {
        kind: "configure_nat_static",
        operation: "add",
        interfaceName: "GE0/0/1",
        globalIp: "198.18.100.20",
        insideIp: "198.18.89.20",
      },
      {
        kind: "configure_nat_static",
        operation: "add",
        interfaceName: "GigabitEthernet0/0/1",
        globalIp: "224.0.0.1",
        insideIp: "198.18.89.20",
      },
      {
        kind: "configure_nat_static",
        operation: "add",
        interfaceName: "GigabitEthernet0/0/1",
        globalIp: "198.18.100.20",
        insideIp: "198.18.89.20",
        netmask: "255.0.255.0",
      },
      {
        kind: "configure_nat_server",
        operation: "add",
        interfaceName: "GigabitEthernet0/0/1",
        protocol: "tcp",
        globalIp: "current-interface",
        globalPort: 0,
        insideIp: "198.18.89.10",
        insidePort: 80,
      },
    ]) {
      await assert.rejects(
        () =>
          app.callTool("plan_change", {
            labId: "campus",
            device: "core01",
            change,
          }),
        (error: unknown) =>
          error instanceof AppError && error.code === "INVALID_ARGUMENT",
      );
    }
  });

  test("validates bounded batch plan schemas and fixed change items", async () => {
    const app = createApp({ config: config() });
    const aclChange = {
      kind: "configure_acl_rule",
      operation: "add",
      target: {
        aclNumber: 3000,
        ruleId: 5,
        action: "permit",
        protocol: "ip",
        source: { type: "any" },
      },
    };

    await assert.rejects(
      () =>
        app.callTool("batch_plan_and_apply", {
          labId: "campus",
          deviceId: "core01",
          changes: [aclChange],
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "CONFIGURATION_NOT_SAFE",
    );

    for (const input of [
      {
        labId: "campus",
        deviceId: "core01",
        changes: [],
      },
      {
        labId: "campus",
        deviceId: "core01",
        changes: Array.from({ length: 26 }, () => aclChange),
      },
      {
        labId: "campus",
        deviceId: "core01",
        changes: [aclChange],
        command: "display current-configuration",
      },
      {
        labId: "campus",
        deviceId: "core01",
        changes: [{ ...aclChange, command: "display current-configuration" }],
      },
    ]) {
      await assert.rejects(
        () => app.callTool("batch_plan_and_apply", input),
        (error: unknown) =>
          error instanceof AppError && error.code === "INVALID_ARGUMENT",
      );
    }
  });

  test("validates structured ACL rule and traffic-filter schemas", async () => {
    const app = createApp({ config: config() });
    for (const change of [
      {
        kind: "configure_acl_rule",
        operation: "add",
        target: {
          aclNumber: 3000,
          ruleId: 5,
          action: "permit",
          protocol: "icmp",
          source: {
            type: "network",
            network: "198.18.87.0",
            prefixLength: 24,
          },
          destination: {
            type: "network",
            network: "198.18.89.0",
            prefixLength: 24,
          },
          icmpType: "echo",
        },
      },
      {
        kind: "configure_acl_rule",
        operation: "add",
        target: {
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
        },
      },
      {
        kind: "configure_acl_rule",
        operation: "add",
        target: {
          aclNumber: 3015,
          ruleId: 15,
          action: "permit",
          protocol: "udp",
          source: { type: "any" },
          destination: { type: "any" },
          icmpType: null,
          destinationPort: 53,
        },
      },
      {
        kind: "configure_interface_traffic_filter",
        operation: "set",
        interfaceName: "GigabitEthernet0/0/0",
        direction: "inbound",
        aclNumber: 3000,
      },
    ]) {
      await assert.rejects(
        () =>
          app.callTool("plan_change", {
            labId: "campus",
            device: "core01",
            change,
          }),
        (error: unknown) =>
          error instanceof AppError &&
          error.code === "CONFIGURATION_NOT_SAFE",
      );
    }

    for (const change of [
      {
        kind: "configure_acl_rule",
        operation: "add",
        target: {
          aclNumber: 2000,
          ruleId: 5,
          action: "permit",
          protocol: "icmp",
          source: { type: "any" },
          destination: { type: "any" },
          icmpType: "echo",
        },
      },
      {
        kind: "configure_acl_rule",
        operation: "add",
        target: {
          aclNumber: 3015,
          ruleId: 10,
          action: "permit",
          protocol: "tcp",
          source: { type: "any" },
          destination: { type: "any" },
          icmpType: null,
          destinationPort: 0,
        },
      },
      {
        kind: "configure_acl_rule",
        operation: "add",
        target: {
          aclNumber: 3015,
          ruleId: 10,
          action: "permit",
          protocol: "icmp",
          source: { type: "any" },
          destination: { type: "any" },
          icmpType: "echo",
          destinationPort: 21,
        },
      },
      {
        kind: "configure_acl_rule",
        operation: "add",
        target: {
          aclNumber: 2000,
          ruleId: 5,
          action: "permit",
          protocol: "ip",
          source: { type: "any" },
          destination: { type: "any" },
          icmpType: null,
          destinationPort: 21,
        },
      },
      {
        kind: "configure_acl_rule",
        operation: "add",
        target: {
          aclNumber: 3015,
          ruleId: 10,
          action: "permit",
          protocol: "tcp",
          source: { type: "any" },
          destination: { type: "any" },
          icmpType: null,
          destinationPort: 65536,
        },
      },
      {
        kind: "configure_acl_rule",
        operation: "add",
        target: {
          aclNumber: 3000,
          ruleId: 5,
          action: "permit",
          protocol: "tcp",
          source: { type: "any" },
          destination: { type: "any" },
          icmpType: "echo",
        },
      },
      {
        kind: "configure_acl_rule",
        operation: "add",
        target: {
          aclNumber: 3000,
          ruleId: 5,
          action: "permit",
          protocol: "ip",
          source: {
            type: "network",
            network: "198.18.87.1",
            prefixLength: 24,
          },
          destination: { type: "any" },
        },
      },
      {
        kind: "configure_interface_traffic_filter",
        operation: "set",
        interfaceName: "GE0/0/0",
        direction: "inbound",
        aclNumber: 3000,
      },
      {
        kind: "configure_interface_traffic_filter",
        operation: "set",
        interfaceName: "GigabitEthernet0/0/0",
        direction: "inbound",
        aclNumber: 2000,
      },
    ]) {
      await assert.rejects(
        () =>
          app.callTool("plan_change", {
            labId: "campus",
            device: "core01",
            change,
          }),
        (error: unknown) =>
          error instanceof AppError &&
          error.code === "INVALID_ARGUMENT",
      );
    }
  });

  test("validates VRRP and OSPF area authentication schemas", async () => {
    const app = createApp({ config: config() });
    await assert.rejects(
      () =>
        app.callTool("plan_change", {
          labId: "campus",
          device: "Aggregation01",
          change: {
            kind: "configure_vrrp_group",
            operation: "create",
            vlanId: 998,
            vrid: 98,
            virtualIp: "198.18.98.254",
            priority: 120,
          },
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "CONFIGURATION_NOT_SAFE",
    );
    await assert.rejects(
      () =>
        app.callTool("plan_change", {
          labId: "campus",
          device: "Aggregation01",
          change: {
            kind: "configure_ospf_area_auth",
            operation: "set",
            processId: 99,
            areaId: 0,
            mode: "md5",
            keyId: 1,
            password: "Stage14-Secret!",
          },
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "CONFIGURATION_NOT_SAFE",
    );

    for (const change of [
      {
        kind: "configure_vrrp_group",
        operation: "create",
        vlanId: 1,
        vrid: 98,
        virtualIp: "198.18.98.254",
      },
      {
        kind: "configure_vrrp_group",
        operation: "create",
        vlanId: 998,
        vrid: 0,
        virtualIp: "198.18.98.254",
      },
      {
        kind: "configure_vrrp_group",
        operation: "create",
        vlanId: 998,
        vrid: 98,
        virtualIp: "224.0.0.1",
      },
      {
        kind: "configure_ospf_area_auth",
        operation: "set",
        processId: 99,
        areaId: 0,
        mode: "md5",
        password: "MissingKey!",
      },
      {
        kind: "configure_ospf_area_auth",
        operation: "set",
        processId: 99,
        areaId: 0,
        mode: "simple",
        keyId: 1,
        password: "BadSimpleKey!",
      },
      {
        kind: "configure_ospf_area_auth",
        operation: "set",
        processId: 99,
        areaId: 0,
        mode: "md5",
        keyId: 1,
        password: "contains space",
      },
    ]) {
      await assert.rejects(
        () =>
          app.callTool("plan_change", {
            labId: "campus",
            device: "Aggregation01",
            change,
          }),
        (error: unknown) =>
          error instanceof AppError && error.code === "INVALID_ARGUMENT",
      );
    }
  });

  test("validates endpoint IPv4 and WLAN schemas before helper access", async () => {
    const app = createApp(
      { config: config() },
      {
        helperClient: {
          async call() {
            throw new Error("must not call helper");
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    for (const input of [
      {
        labId: "campus",
        device: "PC1",
        mode: "static",
        ipv4Address: "10.1.2.10",
        subnetMask: "255.0.255.0",
        gateway: "10.1.2.126",
      },
      {
        labId: "campus",
        device: "PC1",
        mode: "static",
        ipv4Address: "10.1.2.10",
        subnetMask: "255.255.255.128",
        gateway: "10.1.3.126",
      },
      {
        labId: "campus",
        device: "PC1",
        mode: "dhcp",
        ipv4Address: "10.1.2.10",
      },
    ]) {
      await assert.rejects(
        () => app.callTool("configure_endpoint_ipv4", input),
        (error: unknown) =>
          error instanceof AppError && error.code === "INVALID_ARGUMENT",
      );
    }
    await assert.rejects(
      () =>
        app.callTool("connect_sta_wlan", {
          labId: "campus",
          device: "STA1",
          ssid: "CAMPUS-WLAN",
          securityMode: "open",
          password: "not-used",
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
    await assert.rejects(
      () =>
        app.callTool("connect_sta_wlan", {
          labId: "campus",
          device: "STA1",
          ssid: "CAMPUS-WLAN",
          securityMode: "wpa2-psk",
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
    await assert.rejects(
      () =>
        app.callTool("configure_endpoint_ipv4", {
          labId: "campus",
          device: "PC1",
          mode: "static",
          ipv4Address: "10.1.2.10",
          subnetMask: "255.255.255.128",
          gateway: "10.1.2.126",
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("returns structured VRRP facts through inspect_device", async () => {
    const app = createApp(
      { config: config() },
      {
        consoleInspector: {
          async inspect({ view }) {
            assert.equal(view, "vrrp");
            return {
              port: 2000,
              prompt: "<Huawei>",
              versionText: "Quidway S5700-28C-HI",
              command: "display vrrp brief",
              output: "98 Master Vlanif998 Normal 198.18.98.254",
              durationMs: 10,
              facts: {
                kind: "vrrp",
                groups: [
                  {
                    interfaceName: "Vlanif998",
                    vrid: 98,
                    state: "MASTER",
                    type: "Normal",
                    virtualIp: "198.18.98.254",
                  },
                ],
                groupCount: 1,
              },
            };
          },
        },
      },
    );
    const result = (await app.callTool("inspect_device", {
      labId: "campus",
      device: "Aggregation01",
      view: "vrrp",
    })) as { facts: { kind: string; groupCount: number } };
    assert.equal(result.facts.kind, "vrrp");
    assert.equal(result.facts.groupCount, 1);
  });

  test("passes the selected redacted configuration section through inspect_device", async () => {
    let observedSection: string | undefined;
    const app = createApp(
      { config: config() },
      {
        consoleInspector: {
          async inspect({ view, section }) {
            assert.equal(view, "configuration");
            observedSection = section;
            return {
              port: 2004,
              prompt: "<Huawei>",
              versionText: "Quidway AR2220",
              command:
                "display current-configuration; display saved-configuration",
              output: "Configuration contents redacted and withheld.",
              durationMs: 10,
              facts: {
                kind: "configuration",
                section: "nat",
                redactionApplied: true,
              },
            };
          },
        },
      },
    );
    const result = (await app.callTool("inspect_device", {
      labId: "campus",
      device: "core01",
      view: "configuration",
      section: "nat",
    })) as {
      view: string;
      facts: { section: string; redactionApplied: boolean };
    };
    assert.equal(observedSection, "nat");
    assert.equal(result.view, "configuration");
    assert.equal(result.facts.section, "nat");
    assert.equal(result.facts.redactionApplied, true);

    await assert.rejects(
      () =>
        app.callTool("inspect_device", {
          labId: "campus",
          device: "core01",
          view: "nat",
          section: "nat",
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
  });

  test("keeps runtime project identity and device readiness unverified", async () => {
    const app = createApp(
      { config: config() },
      {
        runtimeObserver: {
          async observe() {
            return {
              schemaVersion: 1,
              observedAt: "2026-12-03T00:00:00.000Z",
              platform: "windows",
              observerSessionId: 9,
              observerIntegrityLevel: "low",
              explorerSessionIds: [],
              enspProcesses: [
                {
                  id: 101,
                  processName: "eNSP_Client",
                  sessionId: 9,
                  startTime: null,
                  mainWindowTitle: "eNSP_Client",
                  responding: true,
                },
              ],
              deviceProcesses: [],
              listeners: [
                {
                  localAddress: "127.0.0.1",
                  localPort: 2009,
                  owningProcess: 999,
                },
              ],
              diagnostics: ["test"],
            };
          },
        },
      },
    );
    const runtime = (await app.callTool("get_runtime", { labId: "campus" })) as {
      projectIdentity: string;
      application: { interactiveDesktopConfirmed: boolean; running: boolean | null };
      topologySha256: string;
      identityEvidence: {
        topologySha256: string;
        liveMacAndSysnameRequireVerifyConsoleMapping: boolean;
      };
      devices: {
        readiness: string;
        stateCounts: {
          declared: number;
          consolePortsReady: number;
          identityVerified: number;
        };
        deviceStates: Array<{
          topologyModel: string;
          liveModel: string | null;
          modelComparison: string;
          readiness: string;
        }>;
      };
    };
    assert.equal(runtime.projectIdentity, "unverified");
    assert.equal(runtime.application.interactiveDesktopConfirmed, false);
    assert.equal(runtime.application.running, true);
    assert.match(runtime.topologySha256, /^[a-f0-9]{64}$/);
    assert.equal(
      runtime.identityEvidence.topologySha256,
      runtime.topologySha256,
    );
    assert.equal(
      runtime.identityEvidence.liveMacAndSysnameRequireVerifyConsoleMapping,
      true,
    );
    assert.equal(runtime.devices.readiness, "unverified");
    assert.equal(runtime.devices.stateCounts.identityVerified, 0);
    assert.ok(
      runtime.devices.deviceStates.every(
        (device) =>
          device.liveModel === null &&
          device.modelComparison === "unverified",
      ),
    );
  });

  test("reports owned console listeners without claiming live identity", async () => {
    const app = createApp(
      { config: config() },
      {
        runtimeObserver: {
          async observe() {
            return {
              schemaVersion: 1,
              observedAt: "2026-12-03T00:00:00.000Z",
              platform: "windows",
              observerSessionId: 9,
              observerIntegrityLevel: "high",
              explorerSessionIds: [9],
              enspProcesses: [
                {
                  id: 101,
                  processName: "eNSP_Client",
                  sessionId: 9,
                  startTime: null,
                  mainWindowTitle: "eNSP_Client",
                  responding: true,
                },
              ],
              deviceProcesses: [],
              listeners: [
                {
                  localAddress: "127.0.0.1",
                  localPort: 2000,
                  owningProcess: 101,
                },
              ],
              diagnostics: [],
            };
          },
        },
      },
    );
    const runtime = (await app.callTool("get_runtime", {
      labId: "campus",
    })) as {
      projectIdentity: string;
      devices: {
        readiness: string;
        stateCounts: { consolePortsReady: number };
        deviceStates: Array<{
          deviceName: string;
          consolePortReady: boolean;
          identityReady: boolean;
          liveModel: string | null;
          modelComparison: string;
          readiness: string;
          identityEvidence: {
            topologySha256: string;
            consoleIdentityCommandRequired: boolean;
          };
        }>;
      };
    };
    const aggregation = runtime.devices.deviceStates.find(
      (device) => device.deviceName === "Aggregation01",
    );
    assert.ok(aggregation);
    assert.equal(aggregation.consolePortReady, true);
    assert.equal(aggregation.identityReady, false);
    assert.equal(aggregation.liveModel, null);
    assert.equal(aggregation.modelComparison, "unverified");
    assert.equal(
      aggregation.readiness,
      "listener_ready_identity_unverified",
    );
    assert.match(
      aggregation.identityEvidence.topologySha256,
      /^[a-f0-9]{64}$/,
    );
    assert.equal(
      aggregation.identityEvidence.consoleIdentityCommandRequired,
      true,
    );
    assert.equal(runtime.devices.stateCounts.consolePortsReady, 1);
    assert.equal(
      runtime.devices.readiness,
      "partially_ready_identity_unverified",
    );
    assert.equal(runtime.projectIdentity, "unverified");
  });

  test("does not report not_running when the observer is too low-privileged", async () => {
    const app = createApp(
      { config: config() },
      {
        runtimeObserver: {
          async observe() {
            return {
              schemaVersion: 1,
              observedAt: "2026-12-03T00:00:00.000Z",
              platform: "windows",
              observerSessionId: 9,
              observerIntegrityLevel: "low",
              explorerSessionIds: [],
              enspProcesses: [],
              deviceProcesses: [],
              listeners: [],
              diagnostics: ["test"],
            };
          },
        },
      },
    );
    const runtime = (await app.callTool("get_runtime", { labId: "campus" })) as {
      projectIdentity: string;
      application: { running: boolean | null; observationComplete: boolean };
    };
    assert.equal(runtime.projectIdentity, "unknown");
    assert.equal(runtime.application.running, null);
    assert.equal(runtime.application.observationComplete, false);
  });

  test("inspects a declared device through the console seam", async () => {
    const app = createApp(
      { config: config() },
      {
        consoleInspector: {
          async inspect({ port, expectedModel, view }) {
            assert.equal(port, 2004);
            assert.equal(expectedModel, "AR2220");
            assert.equal(view, "interfaces");
            return {
              port,
              prompt: "<Huawei>",
              versionText: "Huawei AR2220 Router",
              command: "display ip interface brief",
              output: "Interface IP Address/Mask Physical Protocol",
              durationMs: 10,
            };
          },
        },
      },
    );
    const result = (await app.callTool("inspect_device", {
      labId: "campus",
      device: "core01",
      view: "interfaces",
    })) as {
      source: string;
      device: { model: string };
      identity: { device: string };
    };
    assert.equal(result.source, "live_console");
    assert.equal(result.device.model, "AR2220");
    assert.equal(result.identity.device, "model_verified");
  });

  test("inspects every supported read-only view on an AR2220 router", async () => {
    const observedViews: string[] = [];
    const app = createApp(
      { config: config() },
      {
        consoleInspector: {
          async inspect({ port, expectedModel, view }) {
            assert.equal(port, 2004);
            assert.equal(expectedModel, "AR2220");
            observedViews.push(view);
            return {
              port,
              prompt: "<Huawei>",
              versionText: "Huawei AR2220 Router",
              command: `display ${view}`,
              output: "",
              durationMs: 1,
              facts: { kind: view },
            };
          },
        },
      },
    );

    for (const view of [
      "interfaces",
      "routes",
      "ospf_neighbors",
      "arp",
      "dhcp_pool",
      "nat",
      "acl",
      "save_status",
    ]) {
      const result = (await app.callTool("inspect_device", {
        labId: "campus",
        device: "core01",
        view,
      })) as {
        device: { model: string; consolePort: number };
        facts: { kind: string };
      };
      assert.equal(result.device.model, "AR2220");
      assert.equal(result.device.consolePort, 2004);
      assert.equal(result.facts.kind, view);
    }
    assert.deepEqual(observedViews, [
      "interfaces",
      "routes",
      "ospf_neighbors",
      "arp",
      "dhcp_pool",
      "nat",
      "acl",
      "save_status",
    ]);
  });

  test("returns structured STP facts through inspect_device", async () => {
    const app = createApp(
      { config: config() },
      {
        consoleInspector: {
          async inspect({ view }) {
            assert.equal(view, "stp");
            return {
              port: 2000,
              prompt: "<Huawei>",
              versionText: "Quidway S5700-28C-HI",
              command: "display stp brief",
              output: "0 GE0/0/24 ALTE DISCARDING NONE",
              durationMs: 10,
              facts: {
                kind: "stp",
                entries: [],
                portCount: 1,
                forwardingCount: 0,
                discardingCount: 1,
                discardingPorts: ["GE0/0/24"],
              },
            };
          },
        },
      },
    );
    const result = (await app.callTool("inspect_device", {
      labId: "campus",
      device: "Aggregation01",
      view: "stp",
    })) as { facts: { discardingPorts: string[] } };
    assert.deepEqual(result.facts.discardingPorts, ["GE0/0/24"]);
  });

  test("inspects WLAN views on AC6005 and rejects unsupported non-AC reads", async () => {
    const observedViews: string[] = [];
    const app = createApp(
      { config: config() },
      {
        consoleInspector: {
          async inspect({ port, expectedModel, view }) {
            observedViews.push(`${expectedModel}:${view}`);
            if (expectedModel === "S5700") {
              throw new AppError(
                "VIEW_UNSUPPORTED",
                "The device rejected the WLAN readback command.",
                { port, view },
              );
            }
            assert.equal(port, 2007);
            assert.equal(expectedModel, "AC6005");
            assert.ok(
              ["wlan_ap", "wlan_vap", "wlan_station"].includes(view),
            );
            return {
              port,
              prompt: "<AC1>",
              versionText:
                "Huawei VRP Version 5.160 (AC6005 V200R005C10SPC700)",
              command: `display ${view}`,
              output: "",
              durationMs: 10,
              facts: { kind: view },
            };
          },
        },
      },
    );

    for (const view of ["wlan_ap", "wlan_vap", "wlan_station"]) {
      const result = (await app.callTool("inspect_device", {
        labId: "campus",
        device: "AC1",
        view,
      })) as {
        device: { model: string; consolePort: number };
        facts: { kind: string };
      };
      assert.equal(result.device.model, "AC6005");
      assert.equal(result.device.consolePort, 2007);
      assert.equal(result.facts.kind, view);
    }
    await assert.rejects(
      () =>
        app.callTool("inspect_device", {
          labId: "campus",
          device: "Aggregation01",
          view: "wlan_ap",
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "VIEW_UNSUPPORTED",
    );
    assert.deepEqual(observedViews, [
      "AC6005:wlan_ap",
      "AC6005:wlan_vap",
      "AC6005:wlan_station",
      "S5700:wlan_ap",
    ]);
  });

  test("verifies a console port by unique topology system MAC", async () => {
    const app = createApp(
      { config: config() },
      {
        runtimeObserver: {
          async observe() {
            return {
              schemaVersion: 1,
              observedAt: "2026-12-05T00:00:00.000Z",
              platform: "windows",
              observerSessionId: 9,
              observerIntegrityLevel: "high",
              explorerSessionIds: [9],
              enspProcesses: [
                {
                  id: 101,
                  processName: "eNSP_Client",
                  sessionId: 9,
                  startTime: null,
                  mainWindowTitle: "eNSP_Client",
                  responding: true,
                },
              ],
              deviceProcesses: [],
              listeners: [
                {
                  localAddress: "127.0.0.1",
                  localPort: 2000,
                  owningProcess: 101,
                },
              ],
              diagnostics: [],
            };
          },
        },
        consoleInspector: {
          async inspect() {
            throw new Error("not used");
          },
          async observePortIdentity({ port }) {
            assert.equal(port, 2000);
            return {
              port,
              model: "S5700-28C-HI",
              versionText: "Quidway S5700-28C-HI",
              sysname: "Aggregation01",
              systemMac: "4C-1F-CC-9F-4E-B1",
              esn: "210235448310TEST01",
              prompt: "<Aggregation01>",
              evidence: {
                sysnameCommand: "display current-configuration | include sysname",
                systemMacCommand: "display bridge mac-address",
                esnCommand: "display esn",
              },
            };
          },
        },
      },
    );
    const result = (await app.callTool("verify_console_mapping", {
      labId: "campus",
    })) as {
      matched: Array<{
        deviceName: string;
        declaredPort: number;
        observedPort: number;
        identity: string;
      }>;
      drifted: unknown[];
      offline: Array<{ deviceName: string }>;
    };
    const matched = result.matched.find(
      (entry) => entry.deviceName === "Aggregation01",
    );
    assert.ok(matched);
    const {
      identityEvidence: matchedEvidence,
      ...matchedWithoutEvidence
    } = matched as typeof matched & {
      topologyModel: string;
      liveModel: string;
      modelComparison: string;
      macComparison: string;
      readiness: string;
      identityEvidence: {
        topologySha256: string;
        listenerPort: number;
        liveSysname: string;
        liveSystemMac: string;
      };
    };
    assert.deepEqual(matchedWithoutEvidence, {
        deviceId: "11111111-1111-4111-8111-111111111111",
        deviceName: "Aggregation01",
        model: "S5700",
        topologyModel: "S5700",
        liveModel: "S5700-28C-HI",
        modelComparison: "matched",
        declaredPort: 2000,
        observedPort: 2000,
        observedModel: "S5700-28C-HI",
        modelVerified: true,
        sysname: "Aggregation01",
        macComparison: "matched",
        declaredSystemMac: "4C1FCC9F4EB1",
        observedSystemMac: "4C1FCC9F4EB1",
        identity: "fingerprint_verified",
        readiness: "ready",
      });
    assert.match(matchedEvidence.topologySha256, /^[a-f0-9]{64}$/);
    assert.equal(matchedEvidence.listenerPort, 2000);
    assert.equal(matchedEvidence.liveSysname, "Aggregation01");
    assert.equal(matchedEvidence.liveSystemMac, "4C1FCC9F4EB1");
    assert.equal(result.drifted.length, 0);
    assert.ok(result.offline.some((entry) => entry.deviceName === "core01"));
  });

  test("reports a console port drift when its system MAC belongs to another device", async () => {
    const app = createApp(
      { config: config() },
      {
        runtimeObserver: {
          async observe() {
            return {
              schemaVersion: 1,
              observedAt: "2026-12-05T00:00:00.000Z",
              platform: "windows",
              observerSessionId: 9,
              observerIntegrityLevel: "high",
              explorerSessionIds: [9],
              enspProcesses: [],
              deviceProcesses: [],
              listeners: [
                {
                  localAddress: "127.0.0.1",
                  localPort: 2000,
                  owningProcess: 999,
                },
              ],
              diagnostics: [],
            };
          },
        },
        consoleInspector: {
          async inspect() {
            throw new Error("not used");
          },
          async observePortIdentity({ port }) {
            return {
              port,
              model: "S5700-28C-HI",
              versionText: "Quidway S5700-28C-HI",
              sysname: "Aggregation02",
              systemMac: "4C-1F-CC-04-6F-AF",
              esn: null,
              prompt: "<Aggregation02>",
              evidence: {
                sysnameCommand: "display current-configuration | include sysname",
                systemMacCommand: "display bridge mac-address",
                esnCommand: "display esn",
              },
            };
          },
        },
      },
    );
    const result = (await app.callTool("verify_console_mapping", {
      labId: "campus",
    })) as {
      matched: unknown[];
      drifted: Array<{
        deviceId: string;
        deviceName: string;
        model: string;
        topologyModel: string;
        liveModel: string | null;
        modelComparison: string;
        declaredPort: number;
        observedPort: number;
        observedModel: string | null;
        modelVerified: boolean;
        sysname: string | null;
        macComparison: string;
        declaredSystemMac: string | null;
        observedSystemMac: string | null;
        identity: string;
        reason: string;
        readiness: string;
        errorCode: string | null;
      }>;
    };
    const drifted = result.drifted.find(
      (entry) => entry.deviceName === "Aggregation02",
    );
    assert.ok(drifted);
    assert.equal(drifted.reason, "console_port_drift");
    assert.equal(drifted.modelComparison, "matched");
    assert.equal(drifted.macComparison, "matched");
    assert.equal(drifted.readiness, "not_ready");
    assert.deepEqual(
      {
        deviceId: "22222222-2222-4222-8222-222222222222",
        deviceName: "Aggregation02",
        model: "S5700",
        topologyModel: "S5700",
        liveModel: "S5700-28C-HI",
        modelComparison: "matched",
        declaredPort: 2001,
        observedPort: 2000,
        observedModel: "S5700-28C-HI",
        modelVerified: true,
        sysname: "Aggregation02",
        macComparison: "matched",
        declaredSystemMac: "4C1FCC046FAF",
        observedSystemMac: "4C1FCC046FAF",
        identity: "fingerprint_verified",
        reason: "console_port_drift",
        readiness: "not_ready",
        errorCode: null,
      },
      {
        deviceId: drifted.deviceId,
        deviceName: drifted.deviceName,
        model: drifted.model,
        topologyModel: drifted.topologyModel,
        liveModel: drifted.liveModel,
        modelComparison: drifted.modelComparison,
        declaredPort: drifted.declaredPort,
        observedPort: drifted.observedPort,
        observedModel: drifted.observedModel,
        modelVerified: drifted.modelVerified,
        sysname: drifted.sysname,
        macComparison: drifted.macComparison,
        declaredSystemMac: drifted.declaredSystemMac,
        observedSystemMac: drifted.observedSystemMac,
        identity: drifted.identity,
        reason: drifted.reason,
        readiness: drifted.readiness,
        errorCode: drifted.errorCode,
      },
    );
  });

  test("reports explicit live model drift even when the topology MAC matches", async () => {
    const app = createApp(
      { config: config() },
      {
        runtimeObserver: {
          async observe() {
            return {
              schemaVersion: 1,
              observedAt: "2026-12-05T00:00:00.000Z",
              platform: "windows",
              observerSessionId: 9,
              observerIntegrityLevel: "high",
              explorerSessionIds: [9],
              enspProcesses: [],
              deviceProcesses: [],
              listeners: [
                {
                  localAddress: "127.0.0.1",
                  localPort: 2000,
                  owningProcess: 999,
                },
              ],
              diagnostics: [],
            };
          },
        },
        consoleInspector: {
          async inspect() {
            throw new Error("not used");
          },
          async observePortIdentity({ port }) {
            return {
              port,
              model: "S5720-28C-HI",
              versionText: "Quidway S5720-28C-HI",
              sysname: "Aggregation01",
              systemMac: "4C-1F-CC-9F-4E-B1",
              esn: null,
              prompt: "<Aggregation01>",
              evidence: {
                sysnameCommand: "display current-configuration | include sysname",
                systemMacCommand: "display bridge mac-address",
                esnCommand: "display esn",
              },
            };
          },
        },
      },
    );
    const result = (await app.callTool("verify_console_mapping", {
      labId: "campus",
    })) as {
      projectIdentity: string;
      matched: unknown[];
      drifted: Array<{
        deviceName: string;
        topologyModel: string;
        liveModel: string;
        modelComparison: string;
        macComparison: string;
        reason: string;
        errorCode: string;
      }>;
    };
    const drift = result.drifted.find(
      (entry) => entry.deviceName === "Aggregation01",
    );
    assert.ok(drift);
    assert.equal(result.projectIdentity, "mismatch");
    assert.equal(drift.topologyModel, "S5700");
    assert.equal(drift.liveModel, "S5720-28C-HI");
    assert.equal(drift.modelComparison, "model_drift");
    assert.equal(drift.macComparison, "matched");
    assert.equal(drift.reason, "model_drift");
    assert.equal(drift.errorCode, "DEVICE_IDENTITY_MISMATCH");
    assert.equal(result.matched.length, 0);
  });

  test("reports changed device MAC with actionable topology mismatch details", async () => {
    const app = createApp(
      { config: config() },
      {
        runtimeObserver: {
          async observe() {
            return {
              schemaVersion: 1,
              observedAt: "2026-12-05T00:00:00.000Z",
              platform: "windows",
              observerSessionId: 9,
              observerIntegrityLevel: "high",
              explorerSessionIds: [9],
              enspProcesses: [],
              deviceProcesses: [],
              listeners: [
                {
                  localAddress: "127.0.0.1",
                  localPort: 2000,
                  owningProcess: 999,
                },
              ],
              diagnostics: [],
            };
          },
        },
        consoleInspector: {
          async inspect() {
            throw new Error("not used");
          },
          async observePortIdentity({ port }) {
            return {
              port,
              model: "S5700-28C-HI",
              versionText: "Quidway S5700-28C-HI",
              sysname: "ReplacementSwitch",
              systemMac: "00-11-22-33-44-55",
              esn: null,
              prompt: "<ReplacementSwitch>",
              evidence: {
                sysnameCommand: "display current-configuration | include sysname",
                systemMacCommand: "display bridge mac-address",
                esnCommand: "display esn",
              },
            };
          },
        },
      },
    );
    const result = (await app.callTool("verify_console_mapping", {
      labId: "campus",
    })) as {
      drifted: Array<{
        deviceName: string;
        topologyModel: string;
        liveModel: string;
        modelComparison: string;
        macComparison: string;
        topologySystemMac: string;
        liveSystemMac: string;
        declaredSystemMac: string;
        observedSystemMac: string;
        errorCode: string;
        guidance: string;
      }>;
    };
    const drift = result.drifted.find(
      (entry) => entry.deviceName === "Aggregation01",
    );
    assert.ok(drift);
    assert.equal(drift.topologyModel, "S5700");
    assert.equal(drift.liveModel, "S5700-28C-HI");
    assert.equal(drift.modelComparison, "matched");
    assert.equal(drift.macComparison, "mismatch");
    assert.equal(drift.topologySystemMac, "4C1FCC9F4EB1");
    assert.equal(drift.liveSystemMac, "001122334455");
    assert.equal(drift.declaredSystemMac, "4C1FCC9F4EB1");
    assert.equal(drift.observedSystemMac, "001122334455");
    assert.equal(drift.errorCode, "DEVICE_IDENTITY_MISMATCH");
    assert.match(drift.guidance, /manually/i);
  });

  test("reports declared console devices offline when no relevant listener exists", async () => {
    let probed = false;
    const app = createApp(
      { config: config() },
      {
        runtimeObserver: {
          async observe() {
            return {
              schemaVersion: 1,
              observedAt: "2026-12-05T00:00:00.000Z",
              platform: "windows",
              observerSessionId: 9,
              observerIntegrityLevel: "high",
              explorerSessionIds: [],
              enspProcesses: [],
              deviceProcesses: [],
              listeners: [],
              diagnostics: [],
            };
          },
        },
        consoleInspector: {
          async inspect() {
            throw new Error("not used");
          },
          async observePortIdentity() {
            probed = true;
            throw new Error("must not probe");
          },
        },
      },
    );
    const result = (await app.callTool("verify_console_mapping", {
      labId: "campus",
    })) as {
      matched: unknown[];
      drifted: unknown[];
      offline: Array<{
        deviceName: string;
        declaredPort: number;
        reason: string;
      }>;
    };
    assert.equal(probed, false);
    assert.equal(result.matched.length, 0);
    assert.equal(result.drifted.length, 0);
    assert.deepEqual(
      result.offline.find((entry) => entry.deviceName === "Aggregation01"),
      {
        deviceId: "11111111-1111-4111-8111-111111111111",
        deviceName: "Aggregation01",
        model: "S5700",
        topologyModel: "S5700",
        liveModel: null,
        modelComparison: "unverified",
        declaredPort: 2000,
        observedPort: null,
        reason: "not_listening",
        readiness: "offline",
      },
    );
  });

  test("does not report consoles offline when process observation is incomplete", async () => {
    const app = createApp(
      { config: config() },
      {
        runtimeObserver: {
          async observe() {
            return {
              schemaVersion: 1,
              observedAt: "2026-12-05T00:00:00.000Z",
              platform: "windows",
              observerSessionId: 9,
              observerIntegrityLevel: "low",
              explorerSessionIds: [],
              enspProcesses: [],
              deviceProcesses: [],
              listeners: [],
              diagnostics: ["low integrity"],
            };
          },
        },
        consoleInspector: {
          async inspect() {
            throw new Error("not used");
          },
          async observePortIdentity() {
            throw new Error("must not probe");
          },
        },
      },
    );
    const result = (await app.callTool("verify_console_mapping", {
      labId: "campus",
    })) as {
      observationComplete: boolean;
      offline: unknown[];
      unverified: Array<{
        deviceName: string;
        reason: string;
      }>;
    };
    assert.equal(result.observationComplete, false);
    assert.equal(result.offline.length, 0);
    assert.deepEqual(
      result.unverified.find(
        (entry) => entry.deviceName === "Aggregation01",
      ),
      {
        deviceId: "11111111-1111-4111-8111-111111111111",
        deviceName: "Aggregation01",
        model: "S5700",
        topologyModel: "S5700",
        liveModel: null,
        modelComparison: "unverified",
        declaredPort: 2000,
        observedPort: null,
        reason: "runtime_observation_incomplete",
        readiness: "unverified",
      },
    );
  });

  test("runs fixed ping_device probes through the console seam", async () => {
    let observed:
      | {
          port: number;
          expectedModel: string;
          targetIp: string;
          sourceIp?: string;
          count: number;
          timeoutMs?: number;
          perPacketTimeoutMs?: number;
          commandTimeoutMs?: number;
        }
      | undefined;
    const app = createApp(
      { config: config() },
      {
        consoleInspector: {
          async inspect() {
            throw new Error("not used");
          },
          async pingDevice(input: {
            port: number;
            expectedModel: string;
            targetIp: string;
            sourceIp?: string;
            count: number;
            timeoutMs?: number;
            perPacketTimeoutMs?: number;
            commandTimeoutMs?: number;
          }) {
            observed = input;
            return {
              reachable: false,
              transmitted: input.count,
              received: 0,
              lossPercent: 100,
              rttMs: null,
              command: `ping -c ${input.count} -t ${input.perPacketTimeoutMs ?? input.timeoutMs ?? 1000}${input.sourceIp ? ` -a ${input.sourceIp}` : ""} ${input.targetIp}`,
              prompt: "<Huawei>",
              output: "100.0% packet loss",
            };
          },
        },
      },
    );
    const result = (await app.callTool("ping_device", {
      labId: "campus",
      device: "core01",
      targetIp: "198.18.98.254",
      sourceIp: "198.18.98.1",
      count: 2,
      timeoutMs: 500,
    })) as {
      reachable: boolean;
      lossPercent: number;
      rttMs: unknown;
    };
    assert.equal(result.reachable, false);
    assert.equal(result.lossPercent, 100);
    assert.equal(result.rttMs, null);
    assert.deepEqual(observed, {
      port: 2004,
      expectedModel: "AR2220",
      targetIp: "198.18.98.254",
      sourceIp: "198.18.98.1",
      count: 2,
      timeoutMs: 500,
    });

    await app.callTool("ping_device", {
      labId: "campus",
      device: "core01",
      targetIp: "198.18.98.254",
      count: 1,
      timeoutMs: 2000,
      perPacketTimeoutMs: 2000,
      commandTimeoutMs: 12_000,
    });
    assert.deepEqual(observed, {
      port: 2004,
      expectedModel: "AR2220",
      targetIp: "198.18.98.254",
      count: 1,
      timeoutMs: 2000,
      perPacketTimeoutMs: 2000,
      commandTimeoutMs: 12_000,
    });

    await assert.rejects(
      () =>
        app.callTool("ping_device", {
          labId: "campus",
          device: "core01",
          targetIp: "224.0.0.1",
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
    await assert.rejects(
      () =>
        app.callTool("ping_device", {
          labId: "campus",
          device: "core01",
          targetIp: "198.18.98.254",
          timeoutMs: 500,
          perPacketTimeoutMs: 1000,
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
  });

  test("rejects network devices and non-unicast ping_endpoint targets", async () => {
    const app = createApp(
      { config: config() },
      {
        helperClient: {
          async call() {
            throw new Error("helper must not be called");
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );

    for (const device of ["core01", "Aggregation01"]) {
      await assert.rejects(
        () =>
          app.callTool("ping_endpoint", {
            labId: "campus",
            device,
            targetIp: "10.1.1.100",
          }),
        (error: unknown) =>
          error instanceof AppError &&
          error.code === "ENDPOINT_DEVICE_UNSUPPORTED" &&
          error.message.includes("ping_device"),
      );
    }
    await assert.rejects(
      () =>
        app.callTool("ping_endpoint", {
          labId: "campus",
          device: "PC1",
          targetIp: "224.0.0.1",
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
  });

  test("routes console-less endpoint ping through the elevated helper", async () => {
    const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
    const app = createApp(
      { config: config() },
      {
        helperClient: {
          async call(action, params = {}) {
            calls.push({ action, params });
            return {
              status: "ok",
              deviceTitle: "PC1",
              targetIp: "10.1.1.100",
              count: 4,
              command: "ping 10.1.1.100",
              output: [
                "4 packet(s) transmitted",
                "4 packet(s) received",
                "0.00% packet loss",
                "round-trip min/avg/max = 15/16/16 ms",
                "PC1>",
              ].join("\r\n"),
              pingCompleted: true,
              controlId: 1084,
              tabSelected: true,
              elapsedMs: 500,
            };
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    const result = (await app.callTool("ping_endpoint", {
      labId: "campus",
      device: "PC1",
      targetIp: "10.1.1.100",
    })) as {
      source: string;
      device: { model: string; consolePort: number | null };
      reachable: boolean;
      transmitted: number;
      received: number;
      lossPercent: number;
      minRttMs: number;
      avgRttMs: number;
      maxRttMs: number;
      rawExcerpt: string;
    };
    assert.equal(result.source, "elevated_helper");
    assert.equal(result.device.model, "PC");
    assert.equal(result.device.consolePort, null);
    assert.equal(result.reachable, true);
    assert.equal(result.transmitted, 4);
    assert.equal(result.received, 4);
    assert.equal(result.lossPercent, 0);
    assert.equal(result.minRttMs, 15);
    assert.equal(result.avgRttMs, 16);
    assert.equal(result.maxRttMs, 16);
    assert.match(result.rawExcerpt, /packet loss/);
    assert.deepEqual(calls, [
      {
        action: "endpoint_ping",
        params: {
          deviceTitle: "PC1",
          targetIp: "10.1.1.100",
          count: 4,
          timeoutMs: 15_000,
        },
      },
    ]);
  });

  test("opens a missing endpoint window from topology coordinates and retries once", async () => {
    const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
    let pingAttempts = 0;
    const app = createApp(
      { config: config() },
      {
        helperClient: {
          async call(action, params = {}) {
            calls.push({ action, params });
            if (action === "endpoint_open_window") {
              return {
                status: "ok",
                action: "open_window",
                deviceTitle: "PC1",
                elapsedMs: 150,
                opened: true,
                alreadyOpen: false,
                method: "background_message",
                message: "exact title verified",
                diagnostics: {
                  endpointWindowFound: true,
                  mainWindowFound: true,
                  mainWindowClassName: "eNSP_Client",
                  canvasClassName: "CanvasHost",
                  dpi: 96,
                  dpiScale: 1,
                  coordinateInsideCanvas: true,
                  uiaInvokeAttempted: false,
                  backgroundMessageDelivered: true,
                  precisionDoubleClickAttempted: false,
                  foregroundConfirmed: false,
                  cursorRestored: false,
                  mismatchedWindowObserved: false,
                },
              };
            }
            if (action === "endpoint_ping") {
              pingAttempts += 1;
              if (pingAttempts === 1) {
                throw new AppError(
                  "ENDPOINT_WINDOW_NOT_FOUND",
                  "The exact endpoint window is not open.",
                );
              }
              return {
                status: "ok",
                deviceTitle: "PC1",
                targetIp: "10.1.1.100",
                count: 4,
                command: "ping 10.1.1.100",
                output: [
                  "4 packet(s) transmitted",
                  "4 packet(s) received",
                  "0.00% packet loss",
                  "round-trip min/avg/max = 15/16/16 ms",
                  "PC1>",
                ].join("\r\n"),
                pingCompleted: true,
                controlId: 1084,
                tabSelected: true,
                elapsedMs: 500,
              };
            }
            assert.fail(`Unexpected helper action: ${action}`);
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );

    const result = (await app.callTool("ping_endpoint", {
      labId: "campus",
      device: "PC1",
      targetIp: "10.1.1.100",
    })) as { reachable: boolean; received: number };
    assert.equal(result.reachable, true);
    assert.equal(result.received, 4);
    assert.equal(pingAttempts, 2);
    assert.deepEqual(calls, [
      {
        action: "endpoint_ping",
        params: {
          deviceTitle: "PC1",
          targetIp: "10.1.1.100",
          count: 4,
          timeoutMs: 15_000,
        },
      },
      {
        action: "endpoint_open_window",
        params: {
          deviceTitle: "PC1",
          canvasPosition: { x: 474, y: 716 },
          timeoutMs: 15_000,
        },
      },
      {
        action: "endpoint_ping",
        params: {
          deviceTitle: "PC1",
          targetIp: "10.1.1.100",
          count: 4,
          timeoutMs: 15_000,
        },
      },
    ]);
  });

  test("does not retry the endpoint action when the exact window gate fails", async () => {
    const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
    const app = createApp(
      { config: config() },
      {
        helperClient: {
          async call(action, params = {}) {
            calls.push({ action, params });
            if (action === "endpoint_ping") {
              throw new AppError(
                "ENDPOINT_WINDOW_NOT_FOUND",
                "The exact endpoint window is not open.",
              );
            }
            if (action === "endpoint_open_window") {
              return {
                status: "window_not_found",
                action: "open_window",
                deviceTitle: "PC1",
                elapsedMs: 4_500,
                opened: false,
                alreadyOpen: false,
                method: "none",
                message: "Exact title was not observed.",
                diagnostics: {
                  endpointWindowFound: false,
                  mainWindowFound: true,
                  mainWindowClassName: "eNSP_Client",
                  canvasClassName: "CanvasHost",
                  dpi: 96,
                  dpiScale: 1,
                  coordinateInsideCanvas: true,
                  uiaInvokeAttempted: false,
                  backgroundMessageDelivered: true,
                  precisionDoubleClickAttempted: true,
                  foregroundConfirmed: true,
                  cursorRestored: true,
                  mismatchedWindowObserved: false,
                },
              };
            }
            assert.fail(`Unexpected helper action: ${action}`);
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );

    await assert.rejects(
      () =>
        app.callTool("ping_endpoint", {
          labId: "campus",
          device: "PC1",
          targetIp: "10.1.1.100",
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "ENDPOINT_WINDOW_OPEN_FAILED" &&
        error.details.phaseStatus === "window_not_found",
    );
    assert.deepEqual(
      calls.map((entry) => entry.action),
      ["endpoint_ping", "endpoint_open_window"],
    );
  });

  test("reports full endpoint loss as unreachable", async () => {
    const app = createApp(
      { config: config() },
      {
        helperClient: {
          async call() {
            return {
              status: "ok",
              deviceTitle: "PC1",
              targetIp: "10.1.1.99",
              count: 4,
              command: "ping 10.1.1.99",
              output: [
                "Request timeout!",
                "4 packet(s) transmitted",
                "0 packet(s) received",
                "100.00% packet loss",
                "PC1>",
              ].join("\r\n"),
              pingCompleted: true,
              controlId: 1084,
              tabSelected: true,
              elapsedMs: 400,
            };
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    const result = (await app.callTool("ping_endpoint", {
      labId: "campus",
      device: "PC1",
      targetIp: "10.1.1.99",
    })) as { reachable: boolean; received: number; lossPercent: number };
    assert.equal(result.reachable, false);
    assert.equal(result.received, 0);
    assert.equal(result.lossPercent, 100);
  });

  test("maps endpoint window, console, and helper-unavailable errors", async () => {
    const worker = {
      deviceTitle: "PC1",
      targetIp: "10.1.1.100",
      count: 4,
      command: "ping 10.1.1.100",
      output: "",
      pingCompleted: false,
      controlId: null,
      tabSelected: false,
      elapsedMs: 0,
    };
    const windowMissing = createApp(
      { config: config() },
      {
        helperClient: {
          async call() {
            return { ...worker, status: "window_not_found" };
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    await assert.rejects(
      () =>
        windowMissing.callTool("ping_endpoint", {
          labId: "campus",
          device: "PC1",
          targetIp: "10.1.1.100",
          autoOpenWindow: false,
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "ENDPOINT_WINDOW_NOT_FOUND",
    );

    const unsupported = createApp(
      { config: config() },
      {
        helperClient: {
          async call() {
            return { ...worker, status: "console_unsupported" };
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    await assert.rejects(
      () =>
        unsupported.callTool("ping_endpoint", {
          labId: "campus",
          device: "PC1",
          targetIp: "10.1.1.100",
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "ENDPOINT_CONSOLE_UNSUPPORTED",
    );

    const unavailable = createApp(
      { config: config() },
      {
        helperClient: {
          async call() {
            throw new AppError(
              "HELPER_UNAVAILABLE",
              "The elevated helper is unavailable.",
            );
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    await assert.rejects(
      () =>
        unavailable.callTool("ping_endpoint", {
          labId: "campus",
          device: "PC1",
          targetIp: "10.1.1.100",
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "HELPER_UNAVAILABLE",
    );
  });

  test("inspects a console-less endpoint through the fixed GUI helper action", async () => {
    const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
    const app = createApp(
      { config: config() },
      {
        helperClient: {
          async call(action, params = {}) {
            calls.push({ action, params });
            return endpointControlResult();
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    const result = (await app.callTool("inspect_endpoint", {
      labId: "campus",
      device: "PC1",
    })) as {
      source: string;
      endpointKind: string;
      ipv4: {
        mode: string;
        ipAddress: string;
        subnetMask: string;
        gateway: string;
        macAddress: string;
      };
      window: { title: string; restored: boolean };
    };
    assert.equal(result.source, "elevated_helper");
    assert.equal(result.endpointKind, "pc");
    assert.equal(result.ipv4.mode, "static");
    assert.equal(result.ipv4.ipAddress, "10.1.2.1");
    assert.equal(result.ipv4.subnetMask, "255.255.255.128");
    assert.equal(result.ipv4.gateway, "10.1.2.126");
    assert.equal(result.ipv4.macAddress, "54-89-98-10-00-10");
    assert.equal(result.window.title, "PC1");
    assert.equal(result.window.restored, false);
    assert.deepEqual(calls, [
      {
        action: "endpoint_inspect",
        params: {
          deviceTitle: "PC1",
          endpointKind: "pc",
          timeoutMs: 15_000,
        },
      },
    ]);
  });

  test("configures endpoint IPv4 only on a configuration-enabled lab", async () => {
    const endpointConfig = config();
    const lab = endpointConfig.labs[0];
    assert.ok(lab);
    lab.capabilities.configuration = true;
    const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
    const before = endpointControlResult().ipv4;
    const after = {
      mode: "static",
      modeSource: "button_style",
      ipAddress: "10.1.2.10",
      subnetMask: "255.255.255.128",
      gateway: "10.1.2.126",
      macAddress: "54-89-98-10-00-10",
      dns1: "8.8.8.8",
      dns2: "0.0.0.0",
    };
    const app = createApp(
      { config: endpointConfig },
      {
        helperClient: {
          async call(action, params = {}) {
            calls.push({ action, params });
            return endpointControlResult({
              action: "configure_ipv4",
              before,
              after,
              applyClicked: true,
              changed: true,
            });
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    const result = (await app.callTool("configure_endpoint_ipv4", {
      labId: "campus",
      device: "PC1",
      mode: "static",
      ipv4Address: "10.1.2.10",
      subnetMask: "255.255.255.128",
      gateway: "10.1.2.126",
      dns1: "8.8.8.8",
    })) as {
      status: string;
      changed: boolean;
      applyClicked: boolean;
      before: { ipAddress: string };
      after: { ipAddress: string };
      requested: { ipv4Address: string; password?: string };
    };
    assert.equal(result.status, "ok");
    assert.equal(result.changed, true);
    assert.equal(result.applyClicked, true);
    assert.equal(result.before.ipAddress, "10.1.2.1");
    assert.equal(result.after.ipAddress, "10.1.2.10");
    assert.equal(result.requested.ipv4Address, "10.1.2.10");
    assert.equal(result.requested.password, undefined);
    assert.deepEqual(calls, [
      {
        action: "endpoint_configure_ipv4",
        params: {
          deviceTitle: "PC1",
          endpointKind: "pc",
          mode: "static",
          ipv4Address: "10.1.2.10",
          subnetMask: "255.255.255.128",
          gateway: "10.1.2.126",
          dns1: "8.8.8.8",
          timeoutMs: 20_000,
        },
      },
    ]);

    const readOnlyApp = createApp(
      { config: config() },
      {
        helperClient: {
          async call() {
            throw new Error("must not call helper");
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    await assert.rejects(
      () =>
        readOnlyApp.callTool("configure_endpoint_ipv4", {
          labId: "campus",
          device: "PC1",
          mode: "dhcp",
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("connects an STA without exposing the WPA2 password", async () => {
    const endpointConfig = config();
    const lab = endpointConfig.labs[0];
    assert.ok(lab);
    lab.capabilities.configuration = true;
    const secret = Buffer.from("c3RhZ2UtMjMtdGVzdC1vbmx5", "base64").toString(
      "utf8",
    );
    const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
    const app = createApp(
      { config: endpointConfig },
      {
        helperClient: {
          async call(action, params = {}) {
            calls.push({ action, params });
            return endpointControlResult({
              action: "connect_wlan",
              deviceTitle: "STA1",
              endpointKind: "sta",
              controls: {
                ipv4Settings: true,
                dhcpMode: true,
                staticMode: true,
                applyButton: true,
                commandLine: true,
                ssidList: true,
                connectButton: true,
                passwordInput: true,
              },
              wlan: {
                supported: true,
                connected: true,
                ssid: "CAMPUS-WLAN",
                ssidListCount: 2,
                signalPercent: 82,
                dhcpEnabled: true,
                status: "connected",
                reason: null,
              },
              applyClicked: true,
              changed: true,
              credentials: { password: "[REDACTED]" },
            });
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    const result = (await app.callTool("connect_sta_wlan", {
      labId: "campus",
      device: "STA1",
      ssid: "CAMPUS-WLAN",
      securityMode: "wpa2-psk",
      password: secret,
    })) as {
      status: string;
      changed: boolean;
      request: { password: string };
      credentials: { password: string };
      wlan: { connected: boolean; ssid: string; signalPercent: number };
    };
    assert.equal(result.status, "ok");
    assert.equal(result.changed, true);
    assert.equal(result.request.password, "[REDACTED]");
    assert.equal(result.credentials.password, "[REDACTED]");
    assert.equal(result.wlan.connected, true);
    assert.equal(result.wlan.ssid, "CAMPUS-WLAN");
    assert.equal(result.wlan.signalPercent, 82);
    assert.equal(JSON.stringify(result).includes(secret), false);
    assert.equal(calls[0]?.action, "endpoint_connect_wlan");
    assert.equal(calls[0]?.params.password, secret);

    await assert.rejects(
      () =>
        app.callTool("connect_sta_wlan", {
          labId: "campus",
          device: "PC1",
          ssid: "CAMPUS-WLAN",
          securityMode: "open",
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "ENDPOINT_DEVICE_UNSUPPORTED",
    );
  });

  test("controls a Server HTTP service through a fixed state-verified helper action", async () => {
    const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
    const app = createApp(
      { config: endpointServicesConfig(true) },
      {
        helperClient: {
          async call(action, params = {}) {
            calls.push({ action, params });
            return {
              status: "ok",
              action: "server_service",
              deviceTitle: "Server1",
              endpointRole: "server",
              message: "",
              elapsedMs: 25,
              window: endpointWindowEvidence(),
              controls: {
                httpTab: true,
                ftpTab: true,
                startButton: true,
                stopButton: false,
                statusRegion: true,
              },
              service: "http",
              requestedAction: "start",
              tabSelected: true,
              beforeState: "stopped",
              afterState: "running",
              invoked: true,
              changed: true,
            };
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    const result = (await app.callTool("control_server_service", {
      labId: "campus",
      device: "Server1",
      service: "http",
      action: "start",
    })) as {
      endpointRole: string;
      status: string;
      beforeState: string;
      afterState: string;
      changed: boolean;
      invoked: boolean;
    };
    assert.equal(result.endpointRole, "server");
    assert.equal(result.status, "ok");
    assert.equal(result.beforeState, "stopped");
    assert.equal(result.afterState, "running");
    assert.equal(result.changed, true);
    assert.equal(result.invoked, true);
    assert.deepEqual(calls, [
      {
        action: "endpoint_server_service",
        params: {
          deviceTitle: "Server1",
          endpointRole: "server",
          service: "http",
          action: "start",
          timeoutMs: 20_000,
        },
      },
    ]);

    await assert.rejects(
      () =>
        app.callTool("control_server_service", {
          labId: "campus",
          device: "PC1",
          service: "http",
          action: "start",
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "ENDPOINT_DEVICE_UNSUPPORTED",
    );

    const readOnlyApp = createApp(
      { config: endpointServicesConfig(false) },
      {
        helperClient: {
          async call() {
            throw new Error("must not call helper");
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    await assert.rejects(
      () =>
        readOnlyApp.callTool("control_server_service", {
          labId: "campus",
          device: "Server1",
          service: "ftp",
          action: "stop",
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "CONFIGURATION_NOT_SAFE",
    );
  });

  test("runs structured HTTP requests on a Client and validates URL forms", async () => {
    const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
    const app = createApp(
      { config: endpointServicesConfig(true) },
      {
        helperClient: {
          async call(action, params = {}) {
            calls.push({ action, params });
            return {
              status: "ok",
              action: "client_request",
              deviceTitle: "Client1",
              endpointRole: "client",
              message: "",
              elapsedMs: 30,
              window: endpointWindowEvidence(),
              controls: {
                httpTab: true,
                ftpTab: true,
                hostInput: false,
                portInput: false,
                pathInput: true,
                usernameInput: false,
                passwordInput: false,
                remotePathInput: false,
                loginButton: false,
                listButton: false,
                getButton: false,
                requestButton: true,
                outputArea: true,
              },
              protocol: "http",
              requestAction: "request",
              tabSelected: true,
              loginInvoked: false,
              actionInvoked: true,
              output: "HTTP/1.1 200 OK\r\nServer: ENSP",
              outputLineCount: 2,
              changed: true,
              credentials: null,
            };
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    const result = (await app.callTool("run_client_request", {
      labId: "campus",
      device: "Client1",
      protocol: "http",
      url: "http://198.18.89.10/index.html",
    })) as {
      endpointRole: string;
      protocol: string;
      output: string;
      changed: boolean;
      actionInvoked: boolean;
    };
    assert.equal(result.endpointRole, "client");
    assert.equal(result.protocol, "http");
    assert.match(result.output, /200 OK/);
    assert.equal(result.changed, true);
    assert.equal(result.actionInvoked, true);
    assert.deepEqual(calls[0], {
      action: "endpoint_client_request",
      params: {
        deviceTitle: "Client1",
        endpointRole: "client",
        protocol: "http",
        timeoutMs: 20_000,
        url: "http://198.18.89.10/index.html",
      },
    });

    await app.callTool("run_client_request", {
      labId: "campus",
      device: "Client1",
      protocol: "http",
      host: "198.18.89.10",
      port: 8080,
      url: "/health",
    });
    assert.deepEqual(calls[1]?.params, {
      deviceTitle: "Client1",
      endpointRole: "client",
      protocol: "http",
      timeoutMs: 20_000,
      url: "/health",
      host: "198.18.89.10",
      port: 8080,
    });

    await assert.rejects(
      () =>
        app.callTool("run_client_request", {
          labId: "campus",
          device: "Client1",
          protocol: "http",
          url: "ftp://198.18.89.10/file",
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "INVALID_ARGUMENT",
    );
  });

  test("runs FTP Client actions without exposing credentials in results", async () => {
    const secret = Buffer.from("c3RhZ2UtMjYtZnRwLXRlc3Q=", "base64").toString(
      "utf8",
    );
    const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
    const app = createApp(
      { config: endpointServicesConfig(true) },
      {
        helperClient: {
          async call(action, params = {}) {
            calls.push({ action, params });
            const result = {
              status: "ok",
              action: "client_request",
              deviceTitle: "Client1",
              endpointRole: "client",
              message: "",
              elapsedMs: 40,
              window: endpointWindowEvidence(),
              controls: {
                httpTab: true,
                ftpTab: true,
                hostInput: true,
                portInput: true,
                pathInput: false,
                usernameInput: true,
                passwordInput: true,
                remotePathInput: true,
                loginButton: true,
                listButton: true,
                getButton: true,
                requestButton: false,
                outputArea: true,
              },
              protocol: "ftp",
              requestAction: "get",
              tabSelected: true,
              loginInvoked: true,
              actionInvoked: true,
              output: "226 Transfer complete\r\nPassword=[REDACTED]",
              outputLineCount: 2,
              changed: true,
              credentials: { password: "[REDACTED]" },
            };
            return params.username === "stage26-fail-user"
              ? {
                  ...result,
                  status: "verification_failed",
                  message: "The FTP transfer did not complete.",
                  output: "Transfer failed",
                  outputLineCount: 1,
                  changed: false,
                }
              : result;
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    const result = (await app.callTool("run_client_request", {
      labId: "campus",
      device: "Client1",
      protocol: "ftp",
      host: "198.18.89.10",
      port: 2121,
      action: "get",
      username: "stage26-user",
      password: secret,
      remotePath: "health.txt",
    })) as {
      request: { password: string; remotePath: string; port: number };
      credentials: { password: string };
      output: string;
      status: string;
    };
    assert.equal(result.status, "ok");
    assert.equal(result.request.port, 2121);
    assert.equal(result.request.password, "[REDACTED]");
    assert.equal(result.request.remotePath, "health.txt");
    assert.equal(result.credentials.password, "[REDACTED]");
    assert.equal(JSON.stringify(result).includes(secret), false);
    assert.equal(calls[0]?.action, "endpoint_client_request");
    assert.equal(calls[0]?.params.password, secret);

    await assert.rejects(
      () =>
        app.callTool("run_client_request", {
          labId: "campus",
          device: "PC1",
          protocol: "ftp",
          host: "198.18.89.10",
          action: "list",
          username: "stage26-user",
          password: secret,
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "ENDPOINT_DEVICE_UNSUPPORTED",
    );
    await assert.rejects(
      () =>
        app.callTool("run_client_request", {
          labId: "campus",
          device: "Client1",
          protocol: "ftp",
          host: "198.18.89.10",
          action: "get",
          username: "stage26-fail-user",
          password: secret,
          remotePath: "missing.txt",
        }),
      (error: unknown) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.code, "ENDPOINT_REQUEST_FAILED");
        assert.equal(JSON.stringify(error.details).includes(secret), false);
        assert.equal(error.details.password, "[REDACTED]");
        return true;
      },
    );
  });

  test("reads Server logs without requiring a configuration-enabled lab", async () => {
    const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
    const app = createApp(
      { config: endpointServicesConfig(false) },
      {
        helperClient: {
          async call(action, params = {}) {
            calls.push({ action, params });
            return {
              status: "ok",
              action: "read_logs",
              deviceTitle: "Server1",
              endpointRole: "server",
              message: "",
              elapsedMs: 15,
              window: endpointWindowEvidence(),
              controls: { logTab: true, outputArea: true },
              collectionSource: "server_log_tab",
              tabSelected: true,
              lines: [
                "HTTP service started",
                "Authorization: Bearer [REDACTED]",
              ],
              lineCount: 2,
              truncated: false,
              redactionApplied: true,
            };
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    const result = (await app.callTool("read_endpoint_logs", {
      labId: "campus",
      device: "Server1",
    })) as {
      endpointRole: string;
      collectionSource: string;
      lines: string[];
      lineCount: number;
      redactionApplied: boolean;
    };
    assert.equal(result.endpointRole, "server");
    assert.equal(result.collectionSource, "server_log_tab");
    assert.deepEqual(result.lines, [
      "HTTP service started",
      "Authorization: Bearer [REDACTED]",
    ]);
    assert.equal(result.lineCount, 2);
    assert.equal(result.redactionApplied, true);
    assert.deepEqual(calls, [
      {
        action: "endpoint_read_logs",
        params: {
          deviceTitle: "Server1",
          endpointRole: "server",
          timeoutMs: 15_000,
        },
      },
    ]);
    await assert.rejects(
      () =>
        app.callTool("read_endpoint_logs", {
          labId: "campus",
          device: "PC1",
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === "ENDPOINT_DEVICE_UNSUPPORTED",
    );
  });

  test("maps unsupported endpoint GUI controls without leaking WLAN secrets", async () => {
    const endpointConfig = config();
    const lab = endpointConfig.labs[0];
    assert.ok(lab);
    lab.capabilities.configuration = true;
    const secret = Buffer.from("c3RhZ2UtMjMtdW5zdXBwb3J0ZWQ=", "base64").toString(
      "utf8",
    );
    const app = createApp(
      { config: endpointConfig },
      {
        helperClient: {
          async call(action) {
            return endpointControlResult({
              status: "gui_unsupported",
              action:
                action === "endpoint_connect_wlan"
                  ? "connect_wlan"
                  : "inspect",
              deviceTitle: "STA1",
              endpointKind: "sta",
              message: "WLAN controls are not available.",
              controls: {
                ipv4Settings: true,
                dhcpMode: true,
                staticMode: true,
                applyButton: true,
                commandLine: true,
                ssidList: false,
                connectButton: false,
                passwordInput: false,
              },
            });
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );
    await assert.rejects(
      () =>
        app.callTool("connect_sta_wlan", {
          labId: "campus",
          device: "STA1",
          ssid: "CAMPUS-WLAN",
          securityMode: "wpa2-psk",
          password: secret,
        }),
      (error: unknown) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.code, "ENDPOINT_WLAN_UNSUPPORTED");
        assert.equal(JSON.stringify(error.details).includes(secret), false);
        assert.equal(error.details.password, "[REDACTED]");
        return true;
      },
    );
  });

  test("routes lifecycle actions through the fixed helper interface", async () => {
    const lifecycleConfig = config();
    const lifecycleLab = lifecycleConfig.labs[0];
    assert.ok(lifecycleLab);
    lifecycleLab.capabilities.lifecycle = true;
    const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
    const operation = {
      id: "123e4567-e89b-42d3-a456-426614174000",
      kind: "open_lab",
      labId: "campus",
      status: "queued",
    };
    const app = createApp(
      { config: lifecycleConfig },
      {
        runtimeObserver: {
          async observe() {
            throw new Error("not used");
          },
        },
        helperClient: {
          async call(action, params = {}) {
            calls.push({ action, params });
            return action === "get_operation" ? operation : operation;
          },
          async ping() {
            return { helper: "mock" };
          },
        },
      },
    );

    const opened = (await app.callTool("open_lab", { labId: "campus" })) as {
      operation: { id: string };
    };
    assert.equal(opened.operation.id, operation.id);
    const current = (await app.callTool("get_operation", {
      operationId: operation.id,
    })) as { id: string };
    assert.equal(current.id, operation.id);
    assert.deepEqual(
      calls.map((entry) => entry.action),
      ["open_lab", "get_operation"],
    );
  });

  test("routes plan and apply calls through the configuration seam", async () => {
    const configurationConfig = config();
    const configurationLab = configurationConfig.labs[0];
    assert.ok(configurationLab);
    configurationLab.capabilities.lifecycle = true;
    configurationLab.capabilities.configuration = true;
    let applied = false;
    let runningDescription: string | null = null;
    let savedDescription: string | null = null;
    const consoleClient = {
      async inspect() {
        throw new Error("not used");
      },
      async readVlan({ vlanId }: { vlanId: number }) {
        return {
          vlanId,
          exists: runningDescription !== null,
          description: runningDescription,
          prompt: "<Huawei>",
          output:
            runningDescription === null
              ? "Error: The VLAN does not exist."
              : `999 enable default enable disable ${runningDescription}`,
        };
      },
      async readIdentity() {
        return {
          sysname: "Huawei",
          systemMac: "4C-1F-CC-9F-4E-B1",
          esn: null,
          prompt: "<Huawei>",
          evidence: {
            sysnameCommand: "display current-configuration | include sysname",
            systemMacCommand: "display bridge mac-address",
            esnCommand: "display esn",
          },
        };
      },
      async readAccessVlan() {
        throw new Error("not used");
      },
      async applyAccessVlan() {
        throw new Error("not used");
      },
      async rollbackAccessVlan() {
        throw new Error("not used");
      },
      async persistAccessVlan() {
        throw new Error("not used");
      },
      async readTrunkVlan() {
        throw new Error("not used");
      },
      async applyTrunkVlan() {
        throw new Error("not used");
      },
      async rollbackTrunkVlan() {
        throw new Error("not used");
      },
      async persistTrunkVlan() {
        throw new Error("not used");
      },
      async readVlanifIp() {
        throw new Error("not used");
      },
      async readSavedVlanifIp() {
        throw new Error("not used");
      },
      async readIpInterfaces() {
        throw new Error("not used");
      },
      async applyVlanifIp() {
        throw new Error("not used");
      },
      async rollbackVlanifIp() {
        throw new Error("not used");
      },
      async persistVlanifIp() {
        throw new Error("not used");
      },
      async readStaticRoutes() {
        throw new Error("not used");
      },
      async readSavedStaticRoutes() {
        throw new Error("not used");
      },
      async applyStaticRoute() {
        throw new Error("not used");
      },
      async rollbackStaticRoute() {
        throw new Error("not used");
      },
      async persistStaticRoute() {
        throw new Error("not used");
      },
      async readOspfConfiguration() {
        throw new Error("not used");
      },
      async readSavedOspfConfiguration() {
        throw new Error("not used");
      },
      async applyOspfNetwork() {
        throw new Error("not used");
      },
      async rollbackOspfNetwork() {
        throw new Error("not used");
      },
      async persistOspfNetwork() {
        throw new Error("not used");
      },
      async applyOspfAreaAuth() {
        throw new Error("not used");
      },
      async rollbackOspfAreaAuth() {
        throw new Error("not used");
      },
      async persistOspfAreaAuth() {
        throw new Error("not used");
      },
      async readVrrpGroup() {
        throw new Error("not used");
      },
      async readSavedVrrpGroup() {
        throw new Error("not used");
      },
      async applyVrrpGroup() {
        throw new Error("not used");
      },
      async rollbackVrrpGroup() {
        throw new Error("not used");
      },
      async persistVrrpGroup() {
        throw new Error("not used");
      },
      async readStpPriority() {
        throw new Error("not used");
      },
      async readSavedStpPriority() {
        throw new Error("not used");
      },
      async applyStpPriority() {
        throw new Error("not used");
      },
      async rollbackStpPriority() {
        throw new Error("not used");
      },
      async persistStpPriority() {
        throw new Error("not used");
      },
      async readDhcpPool() {
        throw new Error("not used");
      },
      async readSavedDhcpPool() {
        throw new Error("not used");
      },
      async readDhcpPoolUsage() {
        throw new Error("not used");
      },
      async applyDhcpPool() {
        throw new Error("not used");
      },
      async rollbackDhcpPool() {
        throw new Error("not used");
      },
      async persistDhcpPool() {
        throw new Error("not used");
      },
      async readCapwapSource() {
        throw new Error("not used");
      },
      async readSavedCapwapSource() {
        throw new Error("not used");
      },
      async applyCapwapSource() {
        throw new Error("not used");
      },
      async rollbackCapwapSource() {
        throw new Error("not used");
      },
      async persistCapwapSource() {
        throw new Error("not used");
      },
      async readWlanService() {
        throw new Error("not used");
      },
      async readSavedWlanService() {
        throw new Error("not used");
      },
      async applyWlanService() {
        throw new Error("not used");
      },
      async rollbackWlanService() {
        throw new Error("not used");
      },
      async persistWlanService() {
        throw new Error("not used");
      },
      async readWlanApRegistration() {
        throw new Error("not used");
      },
      async readWlanApRegistry() {
        throw new Error("not used");
      },
      async readSavedWlanApRegistration() {
        throw new Error("not used");
      },
      async readSavedWlanApRegistry() {
        throw new Error("not used");
      },
      async readWlanApGroups() {
        throw new Error("not used");
      },
      async readSavedWlanApGroups() {
        throw new Error("not used");
      },
      async applyWlanAp() {
        throw new Error("not used");
      },
      async rollbackWlanAp() {
        throw new Error("not used");
      },
      async persistWlanAp() {
        throw new Error("not used");
      },
      async readNatOutbound() {
        throw new Error("not used");
      },
      async readSavedNatOutbound() {
        throw new Error("not used");
      },
      async applyNatOutbound() {
        throw new Error("not used");
      },
      async rollbackNatOutbound() {
        throw new Error("not used");
      },
      async persistNatOutbound() {
        throw new Error("not used");
      },
      async readNatServer() {
        throw new Error("not used");
      },
      async readSavedNatServer() {
        throw new Error("not used");
      },
      async applyNatServer() {
        throw new Error("not used");
      },
      async rollbackNatServer() {
        throw new Error("not used");
      },
      async persistNatServer() {
        throw new Error("not used");
      },
      async readNatStatic() {
        throw new Error("not used");
      },
      async readSavedNatStatic() {
        throw new Error("not used");
      },
      async applyNatStatic() {
        throw new Error("not used");
      },
      async rollbackNatStatic() {
        throw new Error("not used");
      },
      async persistNatStatic() {
        throw new Error("not used");
      },
      async readInterfaceIp() {
        throw new Error("not used");
      },
      async readSavedInterfaceIp() {
        throw new Error("not used");
      },
      async applyInterfaceIp() {
        throw new Error("not used");
      },
      async rollbackInterfaceIp() {
        throw new Error("not used");
      },
      async persistInterfaceIp() {
        throw new Error("not used");
      },
      async readSaveStatus() {
        throw new Error("not used");
      },
      async saveConfiguration() {
        throw new Error("not used");
      },
      async readPortIsolation() {
        throw new Error("not used");
      },
      async readSavedPortIsolation() {
        throw new Error("not used");
      },
      async applyPortIsolation() {
        throw new Error("not used");
      },
      async rollbackPortIsolation() {
        throw new Error("not used");
      },
      async persistPortIsolation() {
        throw new Error("not used");
      },
      async applyVlan({ vlanId, description }: { vlanId: number; description: string }) {
        applied = true;
        const before = {
          vlanId,
          exists: false,
          description: null,
          prompt: "<Huawei>",
          output: "Error: The VLAN does not exist.",
        };
        runningDescription = description;
        return {
          status: "verified" as const,
          mutationAttempted: true,
          before,
          after: { ...before, exists: true, description },
          output: "",
        };
      },
      async rollbackVlan({ vlanId }: { vlanId: number }) {
        runningDescription = null;
        const observation = {
          vlanId,
          exists: false,
          description: null,
          prompt: "<Huawei>",
          output: "Error: The VLAN does not exist.",
        };
        return {
          status: "not_needed" as const,
          before: observation,
          after: observation,
          output: "",
        };
      },
      async readRunningConfiguration() {
        return {
          command: "display current-configuration",
          prompt: "<Huawei>",
          output: "#\nvlan 1\n#\n",
        };
      },
      async persistVlan({
        vlanId,
        expectedExists,
        expectedDescription,
      }: {
        vlanId: number;
        expectedExists: boolean;
        expectedDescription: string | null;
      }) {
        const before = {
          vlanId,
          exists: savedDescription !== null,
          description: savedDescription,
          prompt: "<Huawei>",
          output: "",
        };
        savedDescription = expectedExists ? expectedDescription : null;
        const after = {
          ...before,
          exists: savedDescription !== null,
          description: savedDescription,
        };
        return {
          status: "verified" as const,
          before,
          after,
          output: "",
        };
      },
      async readAclRule(): Promise<never> {
        throw new Error("ACL rule read is not used in this test.");
      },
      async readSavedAclRule(): Promise<never> {
        throw new Error("Saved ACL rule read is not used in this test.");
      },
      async applyAclRule(): Promise<never> {
        throw new Error("ACL rule apply is not used in this test.");
      },
      async rollbackAclRule(): Promise<never> {
        throw new Error("ACL rule rollback is not used in this test.");
      },
      async persistAclRule(): Promise<never> {
        throw new Error("ACL rule persistence is not used in this test.");
      },
      async readTrafficFilter(): Promise<never> {
        throw new Error("Traffic-filter read is not used in this test.");
      },
      async readSavedTrafficFilter(): Promise<never> {
        throw new Error("Saved traffic-filter read is not used in this test.");
      },
      async applyTrafficFilter(): Promise<never> {
        throw new Error("Traffic-filter apply is not used in this test.");
      },
      async rollbackTrafficFilter(): Promise<never> {
        throw new Error("Traffic-filter rollback is not used in this test.");
      },
      async persistTrafficFilter(): Promise<never> {
        throw new Error("Traffic-filter persistence is not used in this test.");
      },
    };
    const app = createApp(
      { config: configurationConfig },
      {
        runtimeObserver: {
          async observe() {
            return {
              schemaVersion: 1,
              observedAt: "2026-12-03T00:00:00.000Z",
              platform: "windows",
              observerSessionId: 9,
              observerIntegrityLevel: "high",
              explorerSessionIds: [9],
              enspProcesses: [
                {
                  id: 101,
                  processName: "eNSP_Client",
                  sessionId: 9,
                  startTime: null,
                  mainWindowTitle: "eNSP_Client",
                  responding: true,
                },
              ],
              deviceProcesses: [],
              listeners: [
                {
                  localAddress: "127.0.0.1",
                  localPort: 2000,
                  owningProcess: 101,
                },
              ],
              diagnostics: [],
            };
          },
        },
        configurationClient: consoleClient,
        configurationSnapshotWriter: {
          async write(input) {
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
              sha256: "a".repeat(64),
              bytes: Buffer.byteLength(input.snapshot.output, "utf8"),
              createdAt: input.createdAt.toISOString(),
            };
          },
        },
        configurationTransactionJournal: {
          async write(record) {
            return resolve(
              workspaceRoot,
              "var",
              "transactions",
              `${record.planId}.json`,
            );
          },
        },
      },
    );

    const plan = (await app.callTool("plan_change", {
      labId: "campus",
      device: "Aggregation01",
      change: {
        kind: "create_vlan",
        vlanId: 999,
        description: "MCP-TEST",
      },
    })) as { planId: string; status: string };
    assert.equal(plan.status, "planned");
    assert.equal(applied, false);

    const result = (await app.callTool("apply_change", {
      planId: plan.planId,
    })) as { status: string };
    assert.equal(result.status, "verified");
    assert.equal(applied, true);
  });
});
