import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createMcpServerEnvironment } from "../src/runtime-environment.js";

const serviceRoot = resolve(process.cwd());

describe("stdio MCP protocol", () => {
  test("discovers and invokes the offline tools over a real stdio session", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [resolve(serviceRoot, "dist/src/index.js")],
      cwd: serviceRoot,
      env: createMcpServerEnvironment({
        ENSP_MCP_CONFIG: resolve(serviceRoot, "test/fixtures/config/labs.test.json"),
      }),
      stderr: "pipe",
    });
    const client = new Client(
      { name: "ensp-mcp-integration-test", version: "1.0.0" },
      { capabilities: {} },
    );

    try {
      await client.connect(transport);
      const tools = await client.listTools();
      assert.deepEqual(
        tools.tools.map((tool) => tool.name).sort(),
        [
          "apply_change",
          "batch_plan_and_apply",
          "configure_endpoint_ipv4",
          "connect_sta_wlan",
          "control_server_service",
          "get_device",
          "get_operation",
          "get_runtime",
          "get_server_info",
          "get_topology",
          "inspect_device",
          "inspect_endpoint",
          "list_labs",
          "open_lab",
          "ping_device",
          "ping_endpoint",
          "plan_change",
          "read_endpoint_logs",
          "run_client_request",
          "save_device_config",
          "start_lab",
          "verify_console_mapping",
        ],
      );
      for (const name of [
        "ping_endpoint",
        "inspect_endpoint",
        "configure_endpoint_ipv4",
        "connect_sta_wlan",
        "control_server_service",
        "run_client_request",
        "read_endpoint_logs",
      ]) {
        const tool = tools.tools.find((candidate) => candidate.name === name);
        const properties = (
          tool?.inputSchema as
            | { properties?: Record<string, { default?: unknown }> }
            | undefined
        )?.properties;
        assert.equal(
          properties?.autoOpenWindow?.default,
          true,
          `${name} must expose autoOpenWindow with default true`,
        );
      }
      const batchTool = tools.tools.find(
        (candidate) => candidate.name === "batch_plan_and_apply",
      );
      const batchProperties = (
        batchTool?.inputSchema as
          | {
              properties?: Record<
                string,
                { default?: unknown; minItems?: number; maxItems?: number }
              >;
            }
          | undefined
      )?.properties;
      assert.equal(batchProperties?.dryRun?.default, false);
      assert.equal(batchProperties?.saveAtEnd?.default, true);
      assert.equal(batchProperties?.rollbackOnFailure?.default, true);
      assert.equal(batchProperties?.changes?.minItems, 1);
      assert.equal(batchProperties?.changes?.maxItems, 25);
      const serverInfo = await client.callTool({
        name: "get_server_info",
        arguments: {},
      });
      assert.equal(serverInfo.isError, undefined);
      assert.equal(
        (serverInfo.structuredContent as { version: string }).version,
        "0.1.0",
      );
      assert.equal(
        (serverInfo.structuredContent as { tools: string[] }).tools.length,
        22,
      );
      assert.equal(
        (
          serverInfo.structuredContent as {
            helperProtocolVersion: number;
          }
        ).helperProtocolVersion,
        1,
      );
      assert.deepEqual(
        (
          serverInfo.structuredContent as {
            endpointCapabilities: {
              windowAutoOpen: {
                enabledByDefault: boolean;
                requiresTopologyCanvasCoordinates: boolean;
                verifiesExactTitleWindow: boolean;
              };
            };
          }
        ).endpointCapabilities.windowAutoOpen,
        {
          enabledByDefault: true,
          requiresTopologyCanvasCoordinates: true,
          verifiesExactTitleWindow: true,
        },
      );
      assert.deepEqual(
        (
          serverInfo.structuredContent as {
            endpointKinds: string[];
          }
        ).endpointKinds,
        ["PC", "Server", "Client", "STA"],
      );

      const labs = await client.callTool({ name: "list_labs", arguments: {} });
      assert.equal(labs.isError, undefined);
      const listedLab = (
        labs.structuredContent as {
          labs: Array<{
            id: string;
            topologyPath: string;
            topologyPathExists: boolean;
            automation: {
              openScript: { exists: boolean; resolvedPath: string };
              startAllScript: { exists: boolean; resolvedPath: string };
            };
          }>;
        }
      ).labs[0];
      assert.equal(listedLab?.id, "campus");
      assert.equal(
        listedLab?.topologyPath,
        resolve(serviceRoot, "test/fixtures/campus-network.topo"),
      );
      assert.equal(listedLab?.topologyPathExists, true);
      assert.equal(listedLab?.automation.openScript.exists, true);
      assert.equal(listedLab?.automation.startAllScript.exists, true);
      assert.equal(
        listedLab?.automation.startAllScript.resolvedPath,
        resolve(serviceRoot, "scripts/click-start-all.ps1"),
      );

      const topology = await client.callTool({
        name: "get_topology",
        arguments: { labId: "campus" },
      });
      assert.deepEqual(
        (topology.structuredContent as { counts: unknown }).counts,
        { devices: 22, links: 24 },
      );
      const pc1 = (
        topology.structuredContent as {
          devices: Array<{
            name: string;
            canvasPosition: { x: number; y: number } | null;
          }>;
        }
      ).devices.find((device) => device.name === "PC1");
      assert.deepEqual(pc1?.canvasPosition, { x: 474, y: 716 });

      const missing = await client.callTool({
        name: "get_topology",
        arguments: { labId: "missing" },
      });
      assert.equal(missing.isError, true);
      assert.equal(
        (missing.structuredContent as { error: { code: string } }).error.code,
        "LAB_NOT_FOUND",
      );

      const runtime = await client.callTool({
        name: "get_runtime",
        arguments: { labId: "campus" },
      });
      assert.equal(runtime.isError, undefined);
      assert.match(
        (runtime.structuredContent as { projectIdentity: string }).projectIdentity,
        /^(unverified|not_running|unknown)$/,
      );
    } finally {
      await client.close();
    }
  });

  test("keeps configure_acl_rule address schemas idempotent across the MCP parse path", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [resolve(serviceRoot, "dist/src/index.js")],
      cwd: serviceRoot,
      env: createMcpServerEnvironment({
        ENSP_MCP_CONFIG: resolve(
          serviceRoot,
          "test/fixtures/config/labs.test.json",
        ),
      }),
      stderr: "pipe",
    });
    const client = new Client(
      { name: "ensp-mcp-acl-schema-test", version: "1.0.0" },
      { capabilities: {} },
    );

    try {
      await client.connect(transport);
      const validChanges = [
        {
          kind: "configure_acl_rule",
          operation: "add",
          target: {
            aclNumber: 3000,
            ruleId: 5,
            action: "permit",
            protocol: "ip",
            source: { type: "any" },
          },
        },
        {
          kind: "configure_acl_rule",
          operation: "add",
          target: {
            aclNumber: 3000,
            ruleId: 10,
            action: "deny",
            protocol: "ip",
            source: { type: "any" },
            destination: { type: "any" },
          },
        },
        {
          kind: "configure_acl_rule",
          operation: "add",
          target: {
            aclNumber: 3000,
            ruleId: 15,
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
            ruleId: 20,
            action: "permit",
            protocol: "tcp",
            source: { type: "any" },
            destinationPort: 21,
          },
        },
        {
          kind: "configure_acl_rule",
          operation: "add",
          target: {
            aclNumber: 3015,
            ruleId: 25,
            action: "permit",
            protocol: "udp",
            source: { type: "any" },
            destination: { type: "any" },
            destinationPort: 53,
          },
        },
      ];

      for (const change of validChanges) {
        const result = await client.callTool({
          name: "plan_change",
          arguments: {
            labId: "campus",
            device: "core01",
            change,
          },
        });
        assert.equal(result.isError, true);
        assert.equal(
          (result.structuredContent as { error: { code: string } }).error.code,
          "CONFIGURATION_NOT_SAFE",
        );
      }

      for (const target of [
        {
          aclNumber: 3015,
          ruleId: 30,
          action: "permit",
          protocol: "tcp",
          source: { type: "any" },
          destinationPort: 0,
        },
        {
          aclNumber: 3015,
          ruleId: 35,
          action: "permit",
          protocol: "icmp",
          source: { type: "any" },
          icmpType: "echo",
          destinationPort: 21,
        },
        {
          aclNumber: 3015,
          ruleId: 40,
          action: "permit",
          protocol: "ip",
          source: { type: "any" },
          destinationPort: 53,
        },
        {
          aclNumber: 2000,
          ruleId: 5,
          action: "permit",
          protocol: "ip",
          source: { type: "any" },
          destinationPort: 21,
        },
      ]) {
        const invalid = await client.callTool({
          name: "plan_change",
          arguments: {
            labId: "campus",
            device: "core01",
            change: {
              kind: "configure_acl_rule",
              operation: "add",
              target,
            },
          },
        });
        assert.equal(invalid.isError, true);
        assert.match(
          JSON.stringify(invalid),
          /INVALID_ARGUMENT|Invalid arguments|destinationPort|protocol|aclNumber/i,
        );
      }

      const invalidAny = await client.callTool({
        name: "plan_change",
        arguments: {
          labId: "campus",
          device: "core01",
          change: {
            kind: "configure_acl_rule",
            operation: "add",
            target: {
              aclNumber: 3000,
              ruleId: 20,
              action: "permit",
              protocol: "ip",
              source: {
                type: "any",
                network: "198.18.87.0",
                prefixLength: 24,
              },
            },
          },
        },
      });
      assert.equal(invalidAny.isError, true);
      assert.match(
        JSON.stringify(invalidAny),
        /INVALID_ARGUMENT|Unrecognized keys|expected null/,
      );

      for (const change of [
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
        const result = await client.callTool({
          name: "plan_change",
          arguments: {
            labId: "campus",
            device: "core01",
            change,
          },
        });
        assert.equal(result.isError, true);
        assert.equal(
          (result.structuredContent as { error: { code: string } }).error.code,
          "CONFIGURATION_NOT_SAFE",
        );
      }

      const invalidNatStatic = await client.callTool({
        name: "plan_change",
        arguments: {
          labId: "campus",
          device: "core01",
          change: {
            kind: "configure_nat_static",
            operation: "add",
            interfaceName: "GigabitEthernet0/0/1",
            globalIp: "198.18.100.20",
            insideIp: "198.18.89.20",
            netmask: "255.0.255.0",
          },
        },
      });
      assert.equal(invalidNatStatic.isError, true);
      assert.match(
        JSON.stringify(invalidNatStatic),
        /INVALID_ARGUMENT|netmask|contiguous/i,
      );

      const batch = await client.callTool({
        name: "batch_plan_and_apply",
        arguments: {
          labId: "campus",
          deviceId: "core01",
          changes: [
            {
              kind: "configure_acl_rule",
              operation: "add",
              target: {
                aclNumber: 3000,
                ruleId: 5,
                action: "permit",
                protocol: "ip",
                source: { type: "any" },
              },
            },
            {
              kind: "configure_nat_static",
              operation: "add",
              interfaceName: "GigabitEthernet0/0/1",
              globalIp: "198.18.100.20",
              insideIp: "198.18.89.20",
            },
          ],
        },
      });
      assert.equal(batch.isError, true);
      assert.equal(
        (batch.structuredContent as { error: { code: string } }).error.code,
        "CONFIGURATION_NOT_SAFE",
      );

      for (const call of [
        {
          name: "control_server_service",
          arguments: {
            labId: "campus-lifecycle-test",
            device: "PC1",
            service: "http",
            action: "start",
          },
        },
        {
          name: "run_client_request",
          arguments: {
            labId: "campus-lifecycle-test",
            device: "PC1",
            protocol: "http",
            url: "http://198.18.89.10/index.html",
          },
        },
        {
          name: "read_endpoint_logs",
          arguments: {
            labId: "campus-lifecycle-test",
            device: "PC1",
          },
        },
      ]) {
        const rejected = await client.callTool(call);
        assert.equal(rejected.isError, true);
        assert.match(
          JSON.stringify(rejected),
          /ENDPOINT_DEVICE_UNSUPPORTED|not a supported/i,
        );
      }
    } finally {
      await client.close();
    }
  });

  test("resolves registered paths independently of the MCP process cwd", async () => {
    const unrelatedCwd = await mkdtemp(resolve(serviceRoot, ".test-cwd-"));
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [resolve(serviceRoot, "dist/src/index.js")],
      cwd: unrelatedCwd,
      env: createMcpServerEnvironment({
        ENSP_MCP_CONFIG: resolve(
          serviceRoot,
          "test/fixtures/config/labs.test.json",
        ),
      }),
      stderr: "pipe",
    });
    const client = new Client(
      { name: "ensp-mcp-cwd-test", version: "1.0.0" },
      { capabilities: {} },
    );

    try {
      await client.connect(transport);
      const labs = await client.callTool({
        name: "list_labs",
        arguments: {},
      });
      assert.equal(labs.isError, undefined);
      const lab = (
        labs.structuredContent as {
          labs: Array<{
            id: string;
            topologyPath: string;
            automation: {
              startAllScript: {
                resolvedPath: string;
                exists: boolean;
                base: string;
              };
            };
          }>;
        }
      ).labs.find((entry) => entry.id === "campus-lifecycle-test");
      assert.ok(lab);
      assert.equal(
        lab.topologyPath,
        resolve(serviceRoot, "test/fixtures/campus-network.topo"),
      );
      assert.equal(
        lab.automation.startAllScript.resolvedPath,
        resolve(serviceRoot, "scripts/click-start-all.ps1"),
      );
      assert.equal(lab.automation.startAllScript.exists, true);
      assert.equal(lab.automation.startAllScript.base, "lab_root");
    } finally {
      await client.close();
      await rm(unrelatedCwd, { recursive: true, force: true });
    }
  });
});
