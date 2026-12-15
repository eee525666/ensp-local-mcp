import { z } from "zod";
import {
  ipv4Network,
  ipv4PrefixFromMask,
  validateUnicastIpv4Address,
  validateUnicastIpv4ForPrefix,
} from "./ipv4.js";

export const helperVersion = 1;

export const helperActionSchema = z.enum([
  "ping",
  "health",
  "runtime_snapshot",
  "open_lab",
  "start_lab",
  "get_operation",
  "endpoint_ping",
  "endpoint_inspect",
  "endpoint_configure_ipv4",
  "endpoint_connect_wlan",
  "shutdown",
]);

export type HelperAction = z.infer<typeof helperActionSchema>;

export const endpointPingParamsSchema = z
  .object({
    deviceTitle: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[^\u0000-\u001F\u007F]+$/, "must not contain control characters"),
    targetIp: z.string().min(1),
    count: z.number().int().min(1).max(5),
    timeoutMs: z.number().int().min(3_000).max(30_000),
  })
  .strict()
  .superRefine((value, context) => {
    const targetError = validateUnicastIpv4Address(value.targetIp);
    if (targetError) {
      context.addIssue({
        code: "custom",
        path: ["targetIp"],
        message: targetError,
      });
    }
  });

export type EndpointPingParams = z.infer<typeof endpointPingParamsSchema>;

export const endpointKindSchema = z.enum(["pc", "sta"]);
export type EndpointKind = z.infer<typeof endpointKindSchema>;

const endpointTitleSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[^\u0000-\u001F\u007F]+$/, "must not contain control characters");

export const endpointInspectParamsSchema = z
  .object({
    deviceTitle: endpointTitleSchema,
    endpointKind: endpointKindSchema,
    timeoutMs: z.number().int().min(3_000).max(30_000).default(15_000),
  })
  .strict();

export type EndpointInspectParams = z.infer<
  typeof endpointInspectParamsSchema
>;

export const endpointConfigureIpv4ParamsSchema = z
  .object({
    deviceTitle: endpointTitleSchema,
    endpointKind: endpointKindSchema,
    mode: z.enum(["dhcp", "static"]),
    ipv4Address: z.string().optional(),
    subnetMask: z.string().optional(),
    gateway: z.string().optional(),
    dns1: z.string().optional(),
    dns2: z.string().optional(),
    timeoutMs: z.number().int().min(5_000).max(60_000).default(20_000),
  })
  .strict()
  .superRefine((value, context) => {
    const staticFields = [
      "ipv4Address",
      "subnetMask",
      "gateway",
      "dns1",
      "dns2",
    ] as const;
    if (value.mode === "dhcp") {
      for (const field of staticFields) {
        if (value[field] !== undefined) {
          context.addIssue({
            code: "custom",
            path: [field],
            message: `${field} must be omitted in DHCP mode.`,
          });
        }
      }
      return;
    }
    for (const field of ["ipv4Address", "subnetMask", "gateway"] as const) {
      if (value[field] === undefined) {
        context.addIssue({
          code: "custom",
          path: [field],
          message: `${field} is required in static mode.`,
        });
      }
    }
    if (
      value.ipv4Address === undefined ||
      value.subnetMask === undefined ||
      value.gateway === undefined
    ) {
      return;
    }
    const prefixLength = ipv4PrefixFromMask(value.subnetMask);
    if (prefixLength === null) {
      context.addIssue({
        code: "custom",
        path: ["subnetMask"],
        message: "subnetMask must be a contiguous IPv4 subnet mask.",
      });
      return;
    }
    const addressError = validateUnicastIpv4ForPrefix(
      value.ipv4Address,
      prefixLength,
    );
    if (addressError) {
      context.addIssue({
        code: "custom",
        path: ["ipv4Address"],
        message: addressError,
      });
    }
    const gatewayError = validateUnicastIpv4Address(value.gateway);
    if (gatewayError) {
      context.addIssue({
        code: "custom",
        path: ["gateway"],
        message: gatewayError,
      });
    } else if (
      ipv4Network(value.gateway, prefixLength).networkAddress !==
      ipv4Network(value.ipv4Address, prefixLength).networkAddress
    ) {
      context.addIssue({
        code: "custom",
        path: ["gateway"],
        message: "gateway must be inside the IPv4 address subnet.",
      });
    }
    for (const field of ["dns1", "dns2"] as const) {
      const dns = value[field];
      if (dns === undefined) {
        continue;
      }
      const dnsError = validateUnicastIpv4Address(dns);
      if (dnsError) {
        context.addIssue({
          code: "custom",
          path: [field],
          message: dnsError,
        });
      }
    }
  });

export type EndpointConfigureIpv4Params = z.infer<
  typeof endpointConfigureIpv4ParamsSchema
>;

export const endpointConnectWlanParamsSchema = z
  .object({
    deviceTitle: endpointTitleSchema,
    endpointKind: z.literal("sta"),
    ssid: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .regex(/^[^\u0000-\u001F\u007F]+$/, "must not contain control characters"),
    securityMode: z.enum(["open", "wpa2-psk"]),
    password: z.string().min(8).max(63).optional(),
    timeoutMs: z.number().int().min(5_000).max(60_000).default(30_000),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.securityMode === "wpa2-psk") {
      if (value.password === undefined) {
        context.addIssue({
          code: "custom",
          path: ["password"],
          message: "password is required for WPA2-PSK.",
        });
      }
    } else if (value.password !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["password"],
        message: "password must be omitted for open networks.",
      });
    }
  });

export type EndpointConnectWlanParams = z.infer<
  typeof endpointConnectWlanParamsSchema
>;

export const helperRequestSchema = z
  .object({
    protocol: z.literal("ensp-local-mcp"),
    version: z.literal(helperVersion),
    requestId: z.string().uuid(),
    token: z.string().min(32).max(256),
    action: helperActionSchema,
    params: z.record(z.string(), z.unknown()).default({}),
  })
  .strict()
  .superRefine((request, context) => {
    const schema =
      request.action === "endpoint_ping"
        ? endpointPingParamsSchema
        : request.action === "endpoint_inspect"
          ? endpointInspectParamsSchema
          : request.action === "endpoint_configure_ipv4"
            ? endpointConfigureIpv4ParamsSchema
            : request.action === "endpoint_connect_wlan"
              ? endpointConnectWlanParamsSchema
              : null;
    if (schema === null) {
      return;
    }
    const parsed = schema.safeParse(request.params);
    if (parsed.success) {
      return;
    }
    for (const issue of parsed.error.issues) {
      context.addIssue({
        code: "custom",
        path: ["params", ...issue.path],
        message: issue.message,
      });
    }
  });

export type HelperRequest = z.infer<typeof helperRequestSchema>;

export const helperResponseSchema = z
  .object({
    protocol: z.literal("ensp-local-mcp"),
    version: z.literal(helperVersion),
    requestId: z.string().uuid(),
    ok: z.boolean(),
    result: z.unknown().optional(),
    error: z
      .object({
        code: z.string().min(1),
        message: z.string(),
        details: z.record(z.string(), z.unknown()),
      })
      .strict()
      .optional(),
  })
  .strict();

export type HelperResponse = z.infer<typeof helperResponseSchema>;

export function helperPipePath(pipeName: string): string {
  return `\\\\.\\pipe\\${pipeName}`;
}
