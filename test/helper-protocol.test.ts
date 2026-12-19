import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  endpointClientRequestParamsSchema,
  endpointConfigureIpv4ParamsSchema,
  endpointConnectWlanParamsSchema,
  endpointInspectParamsSchema,
  endpointOpenWindowParamsSchema,
  endpointPingParamsSchema,
  endpointReadLogsParamsSchema,
  endpointServerServiceParamsSchema,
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

  test("accepts only fixed topology coordinates for endpoint window opening", () => {
    assert.equal(
      helperActionSchema.parse("endpoint_open_window"),
      "endpoint_open_window",
    );
    const params = {
      deviceTitle: "PC1",
      canvasPosition: { x: 449.5, y: 86 },
    };
    const parsed = endpointOpenWindowParamsSchema.parse(params);
    assert.deepEqual(parsed, {
      ...params,
      timeoutMs: 15_000,
    });
    assert.equal(
      helperRequestSchema.safeParse({
        ...requestBase,
        action: "endpoint_open_window",
        params: {
          ...params,
          timeoutMs: 15_000,
        },
      }).success,
      true,
    );
    for (const invalid of [
      {
        deviceTitle: "PC1",
        canvasPosition: { x: 1_000_001, y: 0 },
        timeoutMs: 15_000,
      },
      {
        deviceTitle: "PC1",
        canvasPosition: { x: 1, y: 2, z: 3 },
        timeoutMs: 15_000,
      },
      {
        deviceTitle: "PC1",
        canvasPosition: { x: 1, y: 2 },
        timeoutMs: 15_000,
        command: "arbitrary",
      },
      {
        deviceTitle: "PC1",
        canvasPosition: { x: 1, y: 2 },
        timeoutMs: 2_999,
      },
    ]) {
      assert.equal(
        endpointOpenWindowParamsSchema.safeParse(invalid).success,
        false,
      );
      assert.equal(
        helperRequestSchema.safeParse({
          ...requestBase,
          action: "endpoint_open_window",
          params: invalid,
        }).success,
        false,
      );
    }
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

  test("accepts fixed Server service, Client request, and log actions", () => {
    const secret = Buffer.from(
      "c3RhZ2UtMjYtcHJvdG9jb2wtdGVzdA==",
      "base64",
    ).toString("utf8");
    for (const action of [
      "endpoint_server_service",
      "endpoint_client_request",
      "endpoint_read_logs",
    ] as const) {
      assert.equal(helperActionSchema.parse(action), action);
    }
    assert.equal(
      endpointServerServiceParamsSchema.safeParse({
        deviceTitle: "Server1",
        endpointRole: "server",
        service: "http",
        action: "start",
        timeoutMs: 20_000,
      }).success,
      true,
    );
    assert.equal(
      endpointClientRequestParamsSchema.safeParse({
        deviceTitle: "Client1",
        endpointRole: "client",
        protocol: "http",
        url: "http://198.18.89.10/index.html",
        timeoutMs: 20_000,
      }).success,
      true,
    );
    assert.equal(
      endpointClientRequestParamsSchema.safeParse({
        deviceTitle: "Client1",
        endpointRole: "client",
        protocol: "http",
        host: "198.18.89.10",
        port: 8080,
        url: "/health",
      }).success,
      true,
    );
    const ftp = {
      deviceTitle: "Client1",
      endpointRole: "client" as const,
      protocol: "ftp" as const,
      host: "198.18.89.10",
      port: 2121,
      action: "get" as const,
      username: "stage26-user",
      password: secret,
      remotePath: "health.txt",
      timeoutMs: 20_000,
    };
    assert.deepEqual(endpointClientRequestParamsSchema.parse(ftp), ftp);
    assert.equal(
      endpointReadLogsParamsSchema.safeParse({
        deviceTitle: "Server1",
        endpointRole: "server",
        timeoutMs: 15_000,
      }).success,
      true,
    );
    for (const request of [
      {
        ...requestBase,
        action: "endpoint_server_service",
        params: {
          deviceTitle: "Server1",
          endpointRole: "server",
          service: "ftp",
          action: "stop",
          timeoutMs: 20_000,
        },
      },
      {
        ...requestBase,
        action: "endpoint_client_request",
        params: ftp,
      },
      {
        ...requestBase,
        action: "endpoint_read_logs",
        params: {
          deviceTitle: "Client1",
          endpointRole: "client",
          timeoutMs: 15_000,
        },
      },
    ]) {
      assert.equal(helperRequestSchema.safeParse(request).success, true);
    }
  });

  test("rejects ambiguous Client fields, wrong roles, and arbitrary command text", () => {
    const secret = Buffer.from(
      "c3RhZ2UtMjYtcmVqZWN0ZWQ=",
      "base64",
    ).toString("utf8");
    const invalidRequests: Array<Record<string, unknown>> = [
      {
        protocol: "http",
        url: "http://198.18.89.10/index.html",
        host: "198.18.89.10",
      },
      {
        protocol: "http",
        url: "/index.html",
      },
      {
        protocol: "http",
        url: "/index.html",
        host: "198.18.89.10",
        password: secret,
      },
      {
        protocol: "ftp",
        host: "198.18.89.10",
        action: "list",
        username: "stage26-user",
        password: secret,
        remotePath: "forbidden.txt",
      },
      {
        protocol: "ftp",
        host: "198.18.89.10",
        action: "get",
        username: "stage26-user",
        password: secret,
      },
      {
        protocol: "ftp",
        url: "http://198.18.89.10/",
        host: "198.18.89.10",
        action: "login",
        username: "stage26-user",
        password: secret,
      },
    ];
    for (const params of invalidRequests) {
      assert.equal(
        endpointClientRequestParamsSchema.safeParse({
          deviceTitle: "Client1",
          endpointRole: "client",
          ...params,
        }).success,
        false,
      );
      assert.equal(
        helperRequestSchema.safeParse({
          ...requestBase,
          action: "endpoint_client_request",
          params,
        }).success,
        false,
      );
    }

    assert.equal(
      endpointServerServiceParamsSchema.safeParse({
        deviceTitle: "Server1",
        endpointRole: "client",
        service: "http",
        action: "start",
      }).success,
      false,
    );
    assert.equal(
      endpointReadLogsParamsSchema.safeParse({
        deviceTitle: "PC1",
        endpointRole: "pc",
      }).success,
      false,
    );
    assert.equal(
      helperRequestSchema.safeParse({
        ...requestBase,
        action: "endpoint_server_service",
        params: {
          deviceTitle: "Server1",
          endpointRole: "server",
          service: "http",
          action: "start",
          command: "start service",
        },
      }).success,
      false,
    );
    assert.equal(
      helperActionSchema.safeParse("endpoint_unknown").success,
      false,
    );
    assert.equal(
      helperRequestSchema.safeParse({
        ...requestBase,
        action: "endpoint_unknown",
        params: {},
      }).success,
      false,
    );
  });
});
