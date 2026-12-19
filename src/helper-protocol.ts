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
  "endpoint_open_window",
  "endpoint_inspect",
  "endpoint_configure_ipv4",
  "endpoint_connect_wlan",
  "endpoint_server_service",
  "endpoint_client_request",
  "endpoint_read_logs",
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

export const endpointCanvasPositionSchema = z
  .object({
    x: z.number().finite().min(-1_000_000).max(1_000_000),
    y: z.number().finite().min(-1_000_000).max(1_000_000),
  })
  .strict();

export const endpointOpenWindowParamsSchema = z
  .object({
    deviceTitle: endpointTitleSchema,
    canvasPosition: endpointCanvasPositionSchema.nullable(),
    timeoutMs: z.number().int().min(3_000).max(30_000).default(15_000),
  })
  .strict();

export type EndpointOpenWindowParams = z.infer<
  typeof endpointOpenWindowParamsSchema
>;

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

export const endpointRoleSchema = z.enum(["server", "client"]);
export type EndpointRole = z.infer<typeof endpointRoleSchema>;

export const endpointServerServiceParamsSchema = z
  .object({
    deviceTitle: endpointTitleSchema,
    endpointRole: z.literal("server"),
    service: z.enum(["http", "ftp"]),
    action: z.enum(["start", "stop"]),
    timeoutMs: z.number().int().min(5_000).max(60_000).default(20_000),
  })
  .strict();

export type EndpointServerServiceParams = z.infer<
  typeof endpointServerServiceParamsSchema
>;

const endpointHostSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(
    /^[A-Za-z0-9.-]+$/,
    "host must contain only letters, digits, dots, and hyphens",
  )
  .refine(
    (host) =>
      !host.startsWith(".") &&
      !host.endsWith(".") &&
      !host.includes("..") &&
      !host.split(".").some((label) => label === "" || label.startsWith("-") || label.endsWith("-")),
    "host must be a dotted hostname or IPv4 address",
  );

const endpointUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2_048)
  .regex(/^[^\s\u0000-\u001F\u007F]+$/, "url must not contain whitespace or control characters")
  .refine(
    (value) => /^http:\/\//i.test(value) || value.startsWith("/"),
    "url must be an http:// URL or an absolute path beginning with /",
  );

const endpointTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(1_024)
  .regex(/^[^\u0000-\u001F\u007F]+$/, "must not contain control characters");

const endpointSecretSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\u0000-\u001F\u007F]+$/, "password must not contain control characters");

export const endpointClientRequestParamsSchema = z
  .object({
    deviceTitle: endpointTitleSchema,
    endpointRole: z.literal("client"),
    protocol: z.enum(["http", "ftp"]),
    url: endpointUrlSchema.optional(),
    host: endpointHostSchema.optional(),
    port: z.number().int().min(1).max(65_535).optional(),
    action: z.enum(["login", "list", "get"]).optional(),
    username: endpointTextSchema.optional(),
    password: endpointSecretSchema.optional(),
    remotePath: endpointTextSchema.optional(),
    timeoutMs: z.number().int().min(5_000).max(60_000).default(20_000),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.protocol === "http") {
      if (value.url === undefined) {
        context.addIssue({
          code: "custom",
          path: ["url"],
          message: "url is required for HTTP requests.",
        });
      } else if (/^http:\/\//i.test(value.url)) {
        let parsed: URL | null = null;
        try {
          parsed = new URL(value.url);
        } catch {
          parsed = null;
        }
        if (
          parsed === null ||
          parsed.protocol !== "http:" ||
          parsed.hostname.length === 0 ||
          parsed.username.length > 0 ||
          parsed.password.length > 0
        ) {
          context.addIssue({
            code: "custom",
            path: ["url"],
            message: "url must be a valid http:// URL without embedded credentials.",
          });
        }
        if (value.host !== undefined || value.port !== undefined) {
          context.addIssue({
            code: "custom",
            path: ["host"],
            message: "host and port must be omitted when url is an absolute HTTP URL.",
          });
        }
      } else if (value.host === undefined) {
        context.addIssue({
          code: "custom",
          path: ["host"],
          message: "host is required when url is an absolute path.",
        });
      }
      for (const field of ["action", "username", "password", "remotePath"] as const) {
        if (value[field] !== undefined) {
          context.addIssue({
            code: "custom",
            path: [field],
            message: `${field} must be omitted for HTTP requests.`,
          });
        }
      }
      return;
    }

    for (const field of ["username", "password", "action"] as const) {
      if (value[field] === undefined) {
        context.addIssue({
          code: "custom",
          path: [field],
          message: `${field} is required for FTP requests.`,
        });
      }
    }
    if (value.host === undefined) {
      context.addIssue({
        code: "custom",
        path: ["host"],
        message: "host is required for FTP requests.",
      });
    }
    if (value.action !== undefined && value.action !== "get" && value.remotePath !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["remotePath"],
        message: "remotePath is only valid for FTP action=get.",
      });
    }
    if (value.action === "get" && value.remotePath === undefined) {
      context.addIssue({
        code: "custom",
        path: ["remotePath"],
        message: "remotePath is required for FTP action=get.",
      });
    }
    if (value.url !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["url"],
        message: "url must be omitted for FTP requests.",
      });
    }
  });

export type EndpointClientRequestParams = z.infer<
  typeof endpointClientRequestParamsSchema
>;

export const endpointReadLogsParamsSchema = z
  .object({
    deviceTitle: endpointTitleSchema,
    endpointRole: endpointRoleSchema,
    timeoutMs: z.number().int().min(3_000).max(30_000).default(15_000),
  })
  .strict();

export type EndpointReadLogsParams = z.infer<
  typeof endpointReadLogsParamsSchema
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
    const schema = (() => {
      switch (request.action) {
        case "endpoint_ping":
          return endpointPingParamsSchema;
        case "endpoint_open_window":
          return endpointOpenWindowParamsSchema;
        case "endpoint_inspect":
          return endpointInspectParamsSchema;
        case "endpoint_configure_ipv4":
          return endpointConfigureIpv4ParamsSchema;
        case "endpoint_connect_wlan":
          return endpointConnectWlanParamsSchema;
        case "endpoint_server_service":
          return endpointServerServiceParamsSchema;
        case "endpoint_client_request":
          return endpointClientRequestParamsSchema;
        case "endpoint_read_logs":
          return endpointReadLogsParamsSchema;
        default:
          return null;
      }
    })();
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
