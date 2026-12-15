import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  endpointConfigureIpv4ParamsSchema,
  endpointConnectWlanParamsSchema,
  endpointInspectParamsSchema,
  endpointPingParamsSchema,
  helperActionSchema,
  helperRequestSchema,
  helperResponseSchema,
  helperVersion,
} from "../src/helper-protocol.js";

const requestBase = {
  protocol: "ensp-local-mcp" as const,
  version: helperVersion,
  requestId: "123e4567-e89b-42d3-a456-426614174000",
  token: "a".repeat(64),
};

describe("helper protocol endpoint ping validation", () => {
  test("accepts the fixed endpoint_ping action and parameters", () => {
    assert.equal(helperActionSchema.parse("endpoint_ping"), "endpoint_ping");
    const parsed = helperRequestSchema.parse({
      ...requestBase,
      action: "endpoint_ping",
      params: {
        deviceTitle: "PC1",
        targetIp: "10.1.2.2",
        count: 4,
        timeoutMs: 15_000,
      },
    });
    assert.equal(parsed.action, "endpoint_ping");
    assert.deepEqual(
      endpointPingParamsSchema.parse(parsed.params),
      parsed.params,
    );
  });

  test("rejects non-unicast targets, out-of-range counts, and extra parameters", () => {
    const invalid = [
      {
        deviceTitle: "PC1",
        targetIp: "224.0.0.1",
        count: 4,
        timeoutMs: 15_000,
      },
      {
        deviceTitle: "PC1",
        targetIp: "10.1.2.2",
        count: 6,
        timeoutMs: 15_000,
      },
      {
        deviceTitle: "PC1",
        targetIp: "10.1.2.2",
        count: 4,
        timeoutMs: 2_999,
      },
      {
        deviceTitle: "PC1",
        targetIp: "10.1.2.2",
        count: 4,
        timeoutMs: 15_000,
        command: "ping 10.1.2.2",
      },
    ];
    for (const params of invalid) {
      assert.equal(endpointPingParamsSchema.safeParse(params).success, false);
      assert.equal(
        helperRequestSchema.safeParse({
          ...requestBase,
          action: "endpoint_ping",
          params,
        }).success,
        false,
      );
    }
  });

  test("rejects control characters in the exact device title", () => {
    assert.equal(
      endpointPingParamsSchema.safeParse({
        deviceTitle: "PC1\nFake",
        targetIp: "10.1.2.2",
        count: 4,
        timeoutMs: 15_000,
      }).success,
      false,
    );
  });

  test("accepts health and fixed endpoint GUI actions", () => {
    assert.equal(helperActionSchema.parse("health"), "health");
    assert.equal(
      helperRequestSchema.safeParse({
        ...requestBase,
        action: "health",
        params: {},
      }).success,
      true,
    );
    assert.equal(
      endpointInspectParamsSchema.safeParse({
        deviceTitle: "PC1",
        endpointKind: "pc",
        timeoutMs: 10_000,
      }).success,
      true,
    );
    assert.equal(
      endpointConfigureIpv4ParamsSchema.safeParse({
        deviceTitle: "PC1",
        endpointKind: "pc",
        mode: "static",
        ipv4Address: "10.1.2.10",
        subnetMask: "255.255.255.128",
        gateway: "10.1.2.126",
        dns1: "8.8.8.8",
        timeoutMs: 20_000,
      }).success,
      true,
    );
    assert.equal(
      endpointConnectWlanParamsSchema.safeParse({
        deviceTitle: "STA1",
        endpointKind: "sta",
        ssid: "CAMPUS-WLAN",
        securityMode: "wpa2-psk",
        password: "test-only-secret",
        timeoutMs: 30_000,
      }).success,
      true,
    );
    assert.equal(
      helperResponseSchema.safeParse({
        protocol: "ensp-local-mcp",
        version: helperVersion,
        requestId: requestBase.requestId,
        ok: true,
        result: {
          protocolVersion: helperVersion,
          integrityLevel: "high",
          interactiveDesktopConfirmed: true,
          listening: { namedPipe: true, tcpLoopback: true },
        },
      }).success,
      true,
    );
    assert.equal(
      helperResponseSchema.safeParse({
        protocol: "ensp-local-mcp",
        version: 2,
        requestId: requestBase.requestId,
        ok: true,
        result: {},
      }).success,
      false,
    );
  });

  test("rejects unsafe endpoint IPv4 and WLAN combinations", () => {
    for (const params of [
      {
        deviceTitle: "PC1",
        endpointKind: "pc",
        mode: "static",
        ipv4Address: "10.1.2.10",
        subnetMask: "255.0.255.0",
        gateway: "10.1.2.126",
      },
      {
        deviceTitle: "PC1",
        endpointKind: "pc",
        mode: "dhcp",
        ipv4Address: "10.1.2.10",
      },
      {
        deviceTitle: "STA1",
        endpointKind: "pc",
        ssid: "CAMPUS-WLAN",
        securityMode: "open",
      },
      {
        deviceTitle: "STA1",
        endpointKind: "sta",
        ssid: "CAMPUS-WLAN",
        securityMode: "open",
        password: "not-used",
      },
      {
        deviceTitle: "STA1",
        endpointKind: "sta",
        ssid: "CAMPUS-WLAN",
        securityMode: "wpa2-psk",
      },
    ]) {
      const schema =
        "mode" in params
          ? endpointConfigureIpv4ParamsSchema
          : endpointConnectWlanParamsSchema;
      assert.equal(schema.safeParse(params).success, false);
    }
    assert.equal(
      helperRequestSchema.safeParse({
        ...requestBase,
        action: "endpoint_inspect",
        params: {
          deviceTitle: "PC1",
          endpointKind: "pc",
          timeoutMs: 10_000,
          command: "ipconfig",
        },
      }).success,
      false,
    );
  });
});
