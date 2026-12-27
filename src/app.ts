import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { LoadedConfig } from "./config.js";
import { findLab } from "./config.js";
import { ConfigurationManager } from "./configuration.js";
import {
  FileConfigurationTransactionJournal,
  type ConfigurationTransactionJournal,
} from "./configuration-journal.js";
import {
  FileConfigurationSnapshotWriter,
  type ConfigurationSnapshotWriter,
} from "./configuration-snapshot.js";
import { AppError, asAppError } from "./errors.js";
import {
  endpointClientRequestWorkerResultSchema,
  endpointControlWorkerResultSchema,
  endpointLogsWorkerResultSchema,
  endpointPingWorkerResultSchema,
  endpointServerServiceWorkerResultSchema,
  parseEndpointPingOutput,
} from "./endpoint.js";
import { endpointOpenWindowWorkerResultSchema } from "./endpoint-window.js";
import {
  ipv4Network,
  ipv4PrefixFromMask,
  normalizeOspfAreaId,
  validateIpv4NetworkAddress,
  validateUnicastIpv4Address,
  validateUnicastIpv4ForPrefix,
} from "./ipv4.js";
import type { HelperClient } from "./helper-client.js";
import { NamedPipeHelperClient } from "./helper-client.js";
import { helperVersion, type HelperAction } from "./helper-protocol.js";
import { inspectLabPaths } from "./lab-paths.js";
import type {
  ConsoleInspector,
  ConsolePortIdentityObservation,
  ConsolePortIdentityProbe,
  ConsoleView,
  DeviceConfigurator,
  DevicePingProbe,
} from "./console.js";
import {
  HuaweiConsoleClient,
  consoleViewCommands,
  matchesDeviceModel,
  normalizeMacAddress,
  parseConsoleFacts,
} from "./console.js";
import type { ProcessSnapshot, RuntimeObserver } from "./runtime.js";
import { WindowsRuntimeObserver } from "./runtime.js";
import {
  deviceDetail,
  findDevice,
  snapshotTopology,
  TopologyStore,
} from "./topology.js";
import type { ParsedTopology, TopologyDevice } from "./topology.js";

const packageMetadata = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { name: string; version: string };
const supportedChangeKinds = [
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
] as const;

const getServerInfoInput = z.object({}).strict();
const listLabsInput = z.object({}).strict();
const getTopologyInput = z
  .object({
    labId: z.string().min(1),
  })
  .strict();
const getDeviceInput = z
  .object({
    labId: z.string().min(1),
    device: z.string().min(1).describe("Device id, or a name that identifies exactly one device."),
  })
  .strict();
const getRuntimeInput = z
  .object({
    labId: z.string().min(1),
  })
  .strict();
const verifyConsoleMappingInput = z
  .object({
    labId: z.string().min(1),
  })
  .strict();
const inspectDeviceInput = z
  .object({
    labId: z.string().min(1),
    device: z.string().min(1),
    view: z.enum(Object.keys(consoleViewCommands) as [ConsoleView, ...ConsoleView[]]),
    section: z
      .enum(["interface", "ospf", "wlan", "vlan", "nat", "acl"])
      .optional()
      .describe(
        "Only valid with view=configuration. Selects one redacted configuration section; omit for summaries only.",
      ),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.section !== undefined && value.view !== "configuration") {
      context.addIssue({
        code: "custom",
        path: ["section"],
        message: "section is only valid with view=configuration.",
      });
    }
  });
const pingDeviceInput = z
  .object({
    labId: z.string().min(1),
    device: z.string().min(1),
    targetIp: z.string(),
    sourceIp: z.string().optional(),
    count: z.number().int().min(1).max(5).default(3),
    timeoutMs: z
      .number()
      .int()
      .min(500)
      .max(3000)
      .optional()
      .describe(
        "Backward-compatible alias for perPacketTimeoutMs. This is the per-packet wait, not the overall command timeout; default 1000.",
      ),
    perPacketTimeoutMs: z
      .number()
      .int()
      .min(500)
      .max(3000)
      .optional()
      .describe(
        "Huawei per-packet ping wait in milliseconds (500..3000). Defaults to timeoutMs or 1000.",
      ),
    commandTimeoutMs: z
      .number()
      .int()
      .min(3000)
      .max(60_000)
      .optional()
      .describe(
        "Overall console command timeout in milliseconds (3000..60000). Defaults to 30000.",
      ),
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
    if (value.sourceIp !== undefined) {
      const sourceError = validateUnicastIpv4Address(value.sourceIp);
      if (sourceError) {
        context.addIssue({
          code: "custom",
          path: ["sourceIp"],
          message: sourceError,
        });
      }
    }
    if (
      value.perPacketTimeoutMs !== undefined &&
      value.timeoutMs !== undefined &&
      value.timeoutMs !== value.perPacketTimeoutMs
    ) {
      context.addIssue({
        code: "custom",
        path: ["perPacketTimeoutMs"],
        message:
          "perPacketTimeoutMs must match timeoutMs when both are supplied.",
      });
    }
  });
const pingEndpointInput = z
  .object({
    labId: z.string().min(1),
    device: z.string().min(1),
    targetIp: z.string(),
    count: z.number().int().min(1).max(5).default(4),
    timeoutMs: z.number().int().min(3_000).max(30_000).default(15_000),
    autoOpenWindow: z.boolean().default(true),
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
const inspectEndpointInput = z
  .object({
    labId: z.string().min(1),
    device: z.string().min(1),
    timeoutMs: z.number().int().min(3_000).max(30_000).default(15_000),
    autoOpenWindow: z.boolean().default(true),
  })
  .strict();
const configureEndpointIpv4Input = z
  .object({
    labId: z.string().min(1),
    device: z.string().min(1),
    mode: z.enum(["dhcp", "static"]),
    ipv4Address: z.string().optional(),
    subnetMask: z.string().optional(),
    gateway: z.string().optional(),
    dns1: z.string().optional(),
    dns2: z.string().optional(),
    timeoutMs: z.number().int().min(5_000).max(60_000).default(20_000),
    autoOpenWindow: z.boolean().default(true),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.mode === "dhcp") {
      for (const field of [
        "ipv4Address",
        "subnetMask",
        "gateway",
        "dns1",
        "dns2",
      ] as const) {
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
const connectStaWlanInput = z
  .object({
    labId: z.string().min(1),
    device: z.string().min(1),
    ssid: z.string().trim().min(1).max(32),
    securityMode: z.enum(["open", "wpa2-psk"]),
    password: z.string().min(8).max(63).optional(),
    timeoutMs: z.number().int().min(5_000).max(60_000).default(30_000),
    autoOpenWindow: z.boolean().default(true),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.securityMode === "wpa2-psk" && value.password === undefined) {
      context.addIssue({
        code: "custom",
        path: ["password"],
        message: "password is required for WPA2-PSK.",
      });
    }
    if (value.securityMode === "open" && value.password !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["password"],
        message: "password must be omitted for open networks.",
      });
    }
  });
const controlServerServiceInput = z
  .object({
    labId: z.string().min(1),
    device: z.string().min(1),
    service: z.enum(["http", "ftp"]),
    action: z.enum(["start", "stop"]),
    timeoutMs: z.number().int().min(5_000).max(60_000).default(20_000),
    autoOpenWindow: z.boolean().default(true),
  })
  .strict();
const endpointHostInput = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(/^[A-Za-z0-9.-]+$/, "host must contain only letters, digits, dots, and hyphens")
  .refine(
    (host) =>
      !host.startsWith(".") &&
      !host.endsWith(".") &&
      !host.includes("..") &&
      !host
        .split(".")
        .some((label) => label === "" || label.startsWith("-") || label.endsWith("-")),
    "host must be a dotted hostname or IPv4 address",
  );
const endpointUrlInput = z
  .string()
  .trim()
  .min(1)
  .max(2_048)
  .regex(
    /^[^\s\u0000-\u001F\u007F]+$/,
    "url must not contain whitespace or control characters",
  )
  .refine(
    (value) => /^http:\/\//i.test(value) || value.startsWith("/"),
    "url must be an http:// URL or an absolute path beginning with /",
  );
const endpointTextInput = z
  .string()
  .trim()
  .min(1)
  .max(1_024)
  .regex(/^[^\u0000-\u001F\u007F]+$/, "must not contain control characters");
const endpointPasswordInput = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\u0000-\u001F\u007F]+$/, "password must not contain control characters");
const runClientRequestInput = z
  .object({
    labId: z.string().min(1),
    device: z.string().min(1),
    protocol: z.enum(["http", "ftp"]),
    url: endpointUrlInput.optional(),
    host: endpointHostInput.optional(),
    port: z.number().int().min(1).max(65_535).optional(),
    action: z.enum(["login", "list", "get"]).optional(),
    username: endpointTextInput.optional(),
    password: endpointPasswordInput.optional(),
    remotePath: endpointTextInput.optional(),
    timeoutMs: z.number().int().min(5_000).max(60_000).default(20_000),
    autoOpenWindow: z.boolean().default(true),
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
const readEndpointLogsInput = z
  .object({
    labId: z.string().min(1),
    device: z.string().min(1),
    timeoutMs: z.number().int().min(3_000).max(30_000).default(15_000),
    autoOpenWindow: z.boolean().default(true),
  })
  .strict();
const saveDeviceConfigInput = z
  .object({
    labId: z.string().min(1),
    deviceId: z.string().min(1),
  })
  .strict();
const aclAddressInput = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("any"),
      network: z.null().optional(),
      prefixLength: z.null().optional(),
    })
    .strict()
    .transform(() => ({
      type: "any" as const,
      network: null,
      prefixLength: null,
    })),
  z
    .object({
      type: z.literal("network"),
      network: z
        .string()
        .regex(
          /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
          "Use a canonical dotted-decimal IPv4 network address.",
        ),
      prefixLength: z.number().int().min(0).max(32),
    })
    .strict()
    .superRefine((value, context) => {
      const error = validateIpv4NetworkAddress(
        value.network,
        value.prefixLength,
      );
      if (error) {
        context.addIssue({
          code: "custom",
          path: ["network"],
          message: error,
        });
      }
    }),
]);
const CONSOLE_ENDPOINT_MODEL_PATTERN = /^(?:PC|Server|Client)$/i;
const ENDPOINT_MODEL_PATTERN = /^(?:PC|Server|Client|STA)$/i;
type EndpointModel = "PC" | "Server" | "Client" | "STA";

function endpointModelFor(model: string): EndpointModel | null {
  if (/^STA$/i.test(model)) {
    return "STA";
  }
  if (/^PC$/i.test(model)) {
    return "PC";
  }
  if (/^Server$/i.test(model)) {
    return "Server";
  }
  if (/^Client$/i.test(model)) {
    return "Client";
  }
  return null;
}

function endpointKindForModel(model: string): "pc" | "sta" | null {
  const endpointModel = endpointModelFor(model);
  if (endpointModel === "STA") {
    return "sta";
  }
  if (
    endpointModel === "PC" ||
    endpointModel === "Server" ||
    endpointModel === "Client"
  ) {
    return "pc";
  }
  return null;
}

const lifecycleLabInput = z
  .object({
    labId: z.string().min(1),
  })
  .strict();
const getOperationInput = z
  .object({
    operationId: z.string().uuid(),
  })
  .strict();
const planChangeInput = z
  .object({
    labId: z.string().min(1),
    device: z.string().min(1),
    change: z.discriminatedUnion("kind", [
      z
        .object({
          kind: z.literal("create_vlan"),
          vlanId: z.number().int().min(2).max(4094),
          description: z
            .string()
            .min(1)
            .max(64)
            .regex(
              /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
              "Use ASCII letters, digits, dots, underscores, or hyphens.",
            ),
        })
        .strict(),
      z
        .object({
          kind: z.literal("assign_access_vlan"),
          interfaceName: z
            .string()
            .regex(
              /^(?:GigabitEthernet|XGigabitEthernet|Ethernet|10GE|40GE|100GE)\d+(?:\/\d+){1,3}$/i,
              "Use a full Huawei physical interface name.",
            ),
          vlanId: z.number().int().min(2).max(4094),
        })
        .strict(),
      z
        .object({
          kind: z.literal("allow_trunk_vlans"),
          interfaceName: z
            .string()
            .regex(
              /^(?:GigabitEthernet|XGigabitEthernet|Ethernet|10GE|40GE|100GE)\d+(?:\/\d+){1,3}$/i,
              "Use a full Huawei physical interface name.",
            ),
          operation: z.enum(["add", "remove"]),
          vlanIds: z
            .array(z.number().int().min(2).max(4094))
            .min(1)
            .max(4093)
            .refine(
              (values) => new Set(values).size === values.length,
              "Trunk VLAN IDs must not contain duplicates.",
            ),
        })
        .strict(),
      z
        .object({
          kind: z.literal("configure_port_isolation"),
          interfaceName: z
            .string()
            .regex(
              /^(?:GigabitEthernet|XGigabitEthernet|Ethernet|10GE|40GE|100GE)\d+(?:\/\d+){1,3}$/i,
              "Use a full Huawei physical interface name.",
            ),
          groupId: z.number().int().min(1).max(64),
        })
        .strict(),
      z
        .object({
          kind: z.literal("configure_vlanif_ip"),
          vlanId: z.number().int().min(2).max(4094),
          ipAddress: z
            .string()
            .regex(
              /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
              "Use a canonical dotted-decimal IPv4 address.",
            ),
          prefixLength: z.number().int().min(1).max(30),
        })
        .strict()
        .refine(
          (value) =>
            validateUnicastIpv4ForPrefix(
              value.ipAddress,
              value.prefixLength,
            ) === null,
          "Use a unicast IPv4 host address that is not a network or broadcast address.",
        ),
      z
        .object({
          kind: z.literal("configure_interface_ip"),
          interfaceName: z
            .string()
            .regex(
              /^(?:GigabitEthernet|XGigabitEthernet|Ethernet)\d+(?:\/\d+){1,3}$/i,
              "Use a full Huawei router physical interface name.",
            ),
          ipAddress: z
            .string()
            .regex(
              /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
              "Use a canonical dotted-decimal IPv4 address.",
            ),
          prefixLength: z.number().int().min(1).max(30),
        })
        .strict()
        .refine(
          (value) =>
            validateUnicastIpv4ForPrefix(
              value.ipAddress,
              value.prefixLength,
            ) === null,
          "Use a unicast IPv4 host address that is not a network or broadcast address.",
        ),
      z
        .object({
          kind: z.literal("configure_static_route"),
          operation: z.enum(["add", "remove"]),
          destination: z
            .string()
            .regex(
              /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
              "Use a canonical dotted-decimal IPv4 network address.",
            ),
          prefixLength: z.number().int().min(1).max(32),
          nextHop: z
            .string()
            .regex(
              /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
              "Use a canonical dotted-decimal IPv4 next hop.",
            ),
          preference: z.number().int().min(1).max(255).optional(),
        })
        .strict()
        .superRefine((value, context) => {
          const destinationError = validateIpv4NetworkAddress(
            value.destination,
            value.prefixLength,
          );
          if (destinationError) {
            context.addIssue({
              code: "custom",
              path: ["destination"],
              message: destinationError,
            });
          }
          const nextHopError = validateUnicastIpv4Address(value.nextHop);
          if (nextHopError) {
            context.addIssue({
              code: "custom",
              path: ["nextHop"],
              message: nextHopError,
            });
          }
        }),
      z
        .object({
          kind: z.literal("configure_ospf_network"),
          operation: z.enum(["add", "remove"]),
          processId: z.number().int().min(1).max(65535),
          areaId: z.union([
            z.number().int().min(0).max(0xffffffff),
            z
              .string()
              .regex(
                /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
                "Use 0..4294967295 or a dotted-decimal OSPF area ID.",
              ),
          ]),
          network: z
            .string()
            .regex(
              /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
              "Use a canonical dotted-decimal IPv4 network address.",
            ),
          prefixLength: z.number().int().min(1).max(32),
        })
        .strict()
        .superRefine((value, context) => {
          if (normalizeOspfAreaId(value.areaId) === null) {
            context.addIssue({
              code: "custom",
              path: ["areaId"],
              message: "areaId must be a valid 32-bit OSPF area ID.",
            });
          }
          const networkError = validateIpv4NetworkAddress(
            value.network,
            value.prefixLength,
          );
          if (networkError) {
            context.addIssue({
              code: "custom",
              path: ["network"],
              message: networkError,
            });
          }
        }),
      z
        .discriminatedUnion("operation", [
          z
            .object({
              kind: z.literal("configure_ospf_area_auth"),
              operation: z.literal("set"),
              processId: z.number().int().min(1).max(65535),
              areaId: z.union([
                z.number().int().min(0).max(0xffffffff),
                z.string().regex(/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/),
              ]),
              mode: z.enum(["md5", "hmac-md5", "simple"]),
              keyId: z.number().int().min(1).max(255).optional(),
              password: z.string().min(1).max(64),
            })
            .strict()
            .refine((value) => /^[\x21-\x7e]+$/.test(value.password), {
              message: "password must be visible ASCII characters without spaces",
              path: ["password"],
            })
            .refine(
              (value) =>
                value.mode === "simple"
                  ? value.keyId === undefined
                  : value.keyId !== undefined,
              {
                message: "keyId is required for md5/hmac-md5 and omitted for simple",
                path: ["keyId"],
              },
            ),
          z
            .object({
              kind: z.literal("configure_ospf_area_auth"),
              operation: z.literal("remove"),
              processId: z.number().int().min(1).max(65535),
              areaId: z.union([
                z.number().int().min(0).max(0xffffffff),
                z.string().regex(/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/),
              ]),
            })
            .strict(),
        ])
        .superRefine((value, context) => {
          if (normalizeOspfAreaId(value.areaId) === null) {
            context.addIssue({
              code: "custom",
              path: ["areaId"],
              message: "areaId must be a valid OSPF area id",
            });
          }
        }),
      z
        .object({
          kind: z.literal("configure_stp_priority"),
          priority: z
            .number()
            .int()
            .min(0)
            .max(61440)
            .refine(
              (value) => value % 4096 === 0,
              "STP bridge priority must be a multiple of 4096.",
            ),
        })
        .strict(),
      z.discriminatedUnion("operation", [
        z
          .object({
            kind: z.literal("configure_dhcp_pool"),
            operation: z.literal("create"),
            poolName: z
              .string()
              .regex(
                /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
                "Use 1..64 ASCII letters, digits, dots, underscores, or hyphens and start with a letter or digit.",
              ),
            network: z
              .string()
              .regex(
                /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
                "Use a canonical dotted-decimal IPv4 network address.",
              ),
            prefixLength: z.number().int().min(8).max(30),
            gateway: z
              .string()
              .regex(
                /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
                "Use a canonical dotted-decimal IPv4 gateway address.",
              ),
            dnsList: z
              .array(
                z
                  .string()
                  .regex(
                    /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
                    "Use canonical dotted-decimal IPv4 DNS addresses.",
                  ),
              )
              .min(1)
              .max(2)
              .refine(
                (values) => new Set(values).size === values.length,
                "dnsList must not contain duplicates.",
              )
              .optional(),
            option43IpList: z
              .array(
                z
                  .string()
                  .regex(
                    /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
                    "Use canonical dotted-decimal IPv4 Option 43 AC addresses.",
                  ),
              )
              .min(1)
              .max(2)
              .refine(
                (values) => new Set(values).size === values.length,
                "option43IpList must not contain duplicates.",
              )
              .optional(),
          })
          .strict()
          .superRefine((value, context) => {
            const networkError = validateIpv4NetworkAddress(
              value.network,
              value.prefixLength,
            );
            if (networkError) {
              context.addIssue({
                code: "custom",
                path: ["network"],
                message: networkError,
              });
            }
            const gatewayError = validateUnicastIpv4ForPrefix(
              value.gateway,
              value.prefixLength,
            );
            const gatewayOutsidePool =
              !networkError &&
              !gatewayError &&
              ipv4Network(
                value.gateway,
                value.prefixLength,
              ).network !==
                ipv4Network(
                  value.network,
                  value.prefixLength,
                ).network;
            if (gatewayError || gatewayOutsidePool) {
              context.addIssue({
                code: "custom",
                path: ["gateway"],
                message:
                  gatewayError ??
                  "gateway must be inside the DHCP pool network.",
              });
            }
            for (const [index, address] of (value.dnsList ?? []).entries()) {
              const error = validateUnicastIpv4Address(address);
              if (error) {
                context.addIssue({
                  code: "custom",
                  path: ["dnsList", index],
                  message: error,
                });
              }
            }
            for (const [index, address] of (
              value.option43IpList ?? []
            ).entries()) {
              const error = validateUnicastIpv4Address(address);
              if (error) {
                context.addIssue({
                  code: "custom",
                  path: ["option43IpList", index],
                  message: error,
                });
              }
            }
          }),
        z
          .object({
            kind: z.literal("configure_dhcp_pool"),
            operation: z.literal("remove"),
            poolName: z
              .string()
              .regex(
                /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
                "Use 1..64 ASCII letters, digits, dots, underscores, or hyphens and start with a letter or digit.",
              ),
          })
          .strict(),
      ]),
      z
        .discriminatedUnion("operation", [
          z
            .object({
              kind: z.literal("configure_vrrp_group"),
              operation: z.literal("create"),
              vlanId: z.number().int().min(2).max(4094),
              vrid: z.number().int().min(1).max(255),
              virtualIp: z.string().regex(/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/),
              priority: z.number().int().min(1).max(254).optional(),
            })
            .strict()
            .refine(
              (value) => validateUnicastIpv4Address(value.virtualIp) === null,
              {
                message: "virtualIp must be a valid unicast IPv4 address",
                path: ["virtualIp"],
              },
            ),
          z
            .object({
              kind: z.literal("configure_vrrp_group"),
              operation: z.literal("remove"),
              vlanId: z.number().int().min(2).max(4094),
              vrid: z.number().int().min(1).max(255),
            })
            .strict(),
        ]),
      z
        .discriminatedUnion("operation", [
          z
            .object({
              kind: z.literal("configure_capwap_source"),
              operation: z.literal("set"),
              vlanId: z.number().int().min(2).max(4094),
            })
            .strict(),
          z
            .object({
              kind: z.literal("configure_capwap_source"),
              operation: z.literal("remove"),
              vlanId: z.number().int().min(2).max(4094),
            })
            .strict(),
        ]),
      z
        .discriminatedUnion("operation", [
          z
            .object({
              kind: z.literal("configure_wlan_service"),
              operation: z.literal("create"),
              profileName: z
                .string()
                .regex(
                  /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/,
                  "Use 1..32 safe ASCII WLAN profile characters.",
                ),
              apGroup: z
                .string()
                .regex(
                  /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/,
                  "Use 1..32 safe ASCII AP-group characters.",
                )
                .refine(
                  (value) => value.toLowerCase() !== "default",
                  "The reserved default AP group must not be changed.",
                ),
              wlanId: z.number().int().min(1).max(16),
              radio: z
                .union([z.literal(0), z.literal(1), z.literal("all")])
                .default("all"),
              ssid: z
                .string()
                .regex(
                  /^[\x21-\x7e]{1,32}$/,
                  "SSID must be 1..32 visible ASCII characters without whitespace.",
                ),
              serviceVlanId: z.number().int().min(2).max(4094),
              forwardMode: z
                .enum(["direct-forward", "tunnel"])
                .optional(),
              securityMode: z.enum(["wpa2-psk-aes", "open"]),
              passphrase: z.string().optional(),
            })
            .strict()
            .superRefine((value, context) => {
              if (value.securityMode === "wpa2-psk-aes") {
                if (
                  value.passphrase === undefined ||
                  !/^[\x21-\x7e]{8,63}$/.test(value.passphrase)
                ) {
                  context.addIssue({
                    code: "custom",
                    path: ["passphrase"],
                    message:
                      "WPA2 passphrase must be 8..63 visible ASCII characters without whitespace.",
                  });
                }
              } else if (value.passphrase !== undefined) {
                context.addIssue({
                  code: "custom",
                  path: ["passphrase"],
                  message:
                    "Open WLAN security must not include a passphrase.",
                });
              }
            }),
          z
            .object({
              kind: z.literal("configure_wlan_service"),
              operation: z.literal("remove"),
              profileName: z
                .string()
                .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/),
              apGroup: z
                .string()
                .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/)
                .refine(
                  (value) => value.toLowerCase() !== "default",
                  "The reserved default AP group must not be changed.",
                ),
              wlanId: z.number().int().min(1).max(16),
              radio: z
                .union([z.literal(0), z.literal(1), z.literal("all")])
                .default("all"),
            })
            .strict(),
        ]),
      z
        .discriminatedUnion("operation", [
          z
            .object({
              kind: z.literal("configure_wlan_ap"),
              operation: z.literal("register"),
              apId: z.number().int().min(0).max(8191),
              apMac: z
                .string()
                .regex(
                  /^(?:[0-9A-Fa-f]{4}(?:[-:][0-9A-Fa-f]{4}){2}|[0-9A-Fa-f]{2}(?:[-:][0-9A-Fa-f]{2}){5})$/,
                  "Use a Huawei, colon-separated, or dash-separated MAC address.",
                )
                .refine(
                  isWlanApUnicastMac,
                  "AP MAC must be a non-zero, non-broadcast unicast address.",
                ),
              apName: z
                .string()
                .regex(
                  /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/,
                  "Use 1..32 safe ASCII AP-name characters.",
                ),
              apGroup: z
                .string()
                .regex(
                  /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/,
                  "Use 1..32 safe ASCII AP-group characters.",
                )
                .refine(
                  (value) => value.toLowerCase() !== "default",
                  "The reserved default AP group cannot be the registration target.",
                ),
            })
            .strict(),
          z
            .object({
              kind: z.literal("configure_wlan_ap"),
              operation: z.literal("remove"),
              apId: z.number().int().min(0).max(8191),
            })
            .strict(),
        ]),
      z
        .discriminatedUnion("operation", [
          z
            .object({
              kind: z.literal("configure_nat_outbound"),
              operation: z.literal("set"),
              interfaceName: z
                .string()
                .regex(
                  /^(?:GigabitEthernet|XGigabitEthernet|Ethernet)\d+(?:\/\d+){1,3}(?:\.\d+)?$/i,
                  "Use a full Huawei AR physical or subinterface name.",
                ),
              aclNumber: z.number().int().min(2000).max(2999),
              mode: z.enum(["easy_ip", "address_group"]),
              sourceNetworks: z
                .array(
                  z
                    .object({
                      network: z
                        .string()
                        .regex(
                          /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
                        ),
                      prefixLength: z.number().int().min(1).max(32),
                    })
                    .strict(),
                )
                .max(16)
                .optional(),
              addressGroupId: z.number().int().min(0).max(7).optional(),
              startIp: z
                .string()
                .regex(
                  /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
                )
                .optional(),
              endIp: z
                .string()
                .regex(
                  /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
                )
                .optional(),
              noPat: z.boolean().optional(),
            })
            .strict()
            .superRefine((value, context) => {
              for (const [index, source] of (
                value.sourceNetworks ?? []
              ).entries()) {
                const error = validateIpv4NetworkAddress(
                  source.network,
                  source.prefixLength,
                );
                if (error) {
                  context.addIssue({
                    code: "custom",
                    path: ["sourceNetworks", index, "network"],
                    message: error,
                  });
                }
              }
              if (value.mode === "address_group") {
                if (
                  value.addressGroupId === undefined ||
                  value.startIp === undefined ||
                  value.endIp === undefined
                ) {
                  context.addIssue({
                    code: "custom",
                    path: ["addressGroupId"],
                    message:
                      "address_group mode requires addressGroupId, startIp, and endIp",
                  });
                } else {
                  const startError = validateUnicastIpv4Address(value.startIp);
                  const endError = validateUnicastIpv4Address(value.endIp);
                  if (startError) {
                    context.addIssue({
                      code: "custom",
                      path: ["startIp"],
                      message: startError,
                    });
                  }
                  if (endError) {
                    context.addIssue({
                      code: "custom",
                      path: ["endIp"],
                      message: endError,
                    });
                  }
                  if (
                    !startError &&
                    !endError &&
                    ipv4AsInteger(value.startIp) > ipv4AsInteger(value.endIp)
                  ) {
                    context.addIssue({
                      code: "custom",
                      path: ["endIp"],
                      message: "endIp must not be lower than startIp",
                    });
                  }
                }
              } else if (
                value.addressGroupId !== undefined ||
                value.startIp !== undefined ||
                value.endIp !== undefined ||
                value.noPat !== undefined
              ) {
                context.addIssue({
                  code: "custom",
                  path: ["mode"],
                  message:
                    "easy_ip mode must not include address-group or no-pat fields",
                });
              }
            }),
          z
            .object({
              kind: z.literal("configure_nat_outbound"),
              operation: z.literal("remove"),
              interfaceName: z
                .string()
                .regex(
                  /^(?:GigabitEthernet|XGigabitEthernet|Ethernet)\d+(?:\/\d+){1,3}(?:\.\d+)?$/i,
                ),
              aclNumber: z.number().int().min(2000).max(2999),
              mode: z.enum(["easy_ip", "address_group"]),
              addressGroupId: z.number().int().min(0).max(7).optional(),
              noPat: z.boolean().optional(),
            })
            .strict()
            .superRefine((value, context) => {
              if (
                value.mode === "address_group" &&
                value.addressGroupId === undefined
              ) {
                context.addIssue({
                  code: "custom",
                  path: ["addressGroupId"],
                  message:
                    "address_group removal requires the exact addressGroupId",
                });
              }
              if (
                value.mode === "easy_ip" &&
                (value.addressGroupId !== undefined ||
                  value.noPat !== undefined)
              ) {
                context.addIssue({
                  code: "custom",
                  path: ["mode"],
                  message:
                    "easy_ip removal must not include address-group or no-pat fields",
                });
              }
            }),
        ]),
      z
        .object({
          kind: z.literal("configure_nat_server"),
          operation: z.enum(["add", "remove"]),
          interfaceName: z
            .string()
            .regex(
              /^(?:GigabitEthernet|XGigabitEthernet|Ethernet)\d+(?:\/\d+){1,3}(?:\.\d+)?$/i,
              "Use a full Huawei AR physical or subinterface name.",
            ),
          protocol: z.enum(["tcp", "udp"]),
          globalIp: z.string(),
          globalPort: z.number().int().min(1).max(65535),
          insideIp: z
            .string()
            .regex(
              /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
            ),
          insidePort: z.number().int().min(1).max(65535),
        })
        .strict()
        .superRefine((value, context) => {
          if (
            value.globalIp !== "current-interface" &&
            validateUnicastIpv4Address(value.globalIp) !== null
          ) {
            context.addIssue({
              code: "custom",
              path: ["globalIp"],
              message:
                "globalIp must be current-interface or a valid unicast IPv4 address",
            });
          }
          const insideError = validateUnicastIpv4Address(value.insideIp);
          if (insideError) {
            context.addIssue({
              code: "custom",
              path: ["insideIp"],
              message: insideError,
            });
          }
        }),
      z
        .object({
          kind: z.literal("configure_nat_static"),
          operation: z.enum(["add", "remove"]),
          interfaceName: z
            .string()
            .regex(
              /^(?:GigabitEthernet|XGigabitEthernet|Ethernet)\d+(?:\/\d+){1,3}(?:\.\d+)?$/i,
              "Use a full Huawei AR physical or subinterface name.",
            ),
          globalIp: z
            .string()
            .regex(
              /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
            ),
          insideIp: z
            .string()
            .regex(
              /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
            ),
          netmask: z
            .string()
            .regex(
              /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/,
            )
            .optional(),
        })
        .strict()
        .superRefine((value, context) => {
          const globalError = validateUnicastIpv4Address(value.globalIp);
          if (globalError) {
            context.addIssue({
              code: "custom",
              path: ["globalIp"],
              message: globalError,
            });
          }
          const insideError = validateUnicastIpv4Address(value.insideIp);
          if (insideError) {
            context.addIssue({
              code: "custom",
              path: ["insideIp"],
              message: insideError,
            });
          }
          if (
            value.netmask !== undefined &&
            ipv4PrefixFromMask(value.netmask) === null
          ) {
            context.addIssue({
              code: "custom",
              path: ["netmask"],
              message:
                "netmask must be a contiguous IPv4 subnet mask from /1 through /32",
            });
          }
        }),
      z
        .object({
          kind: z.literal("configure_acl_rule"),
          operation: z.enum(["add", "remove"]),
          target: z
            .object({
              aclNumber: z.number().int().min(2000).max(3999),
              ruleId: z.number().int().min(0).max(65534),
              action: z.enum(["permit", "deny"]),
              protocol: z.enum(["ip", "icmp", "tcp", "udp"]),
              source: aclAddressInput,
              destination: aclAddressInput
                .nullable()
                .default({
                  type: "any",
                  network: null,
                  prefixLength: null,
                }),
              icmpType: z
                .enum([
                  "echo",
                  "echo-reply",
                  "unreachable",
                  "redirect",
                  "source-quench",
                  "time-exceeded",
                  "parameter-problem",
                ])
                .nullable()
                .default(null),
              destinationPort: z
                .number()
                .int()
                .min(1)
                .max(65535)
                .nullable()
                .default(null),
            })
            .strict()
            .superRefine((value, context) => {
              const basic =
                value.aclNumber >= 2000 && value.aclNumber <= 2999;
              if (
                basic &&
                (value.protocol !== "ip" ||
                  value.destination?.type !== "any" ||
                  value.icmpType !== null ||
                  value.destinationPort !== null)
              ) {
                context.addIssue({
                  code: "custom",
                  path: ["aclNumber"],
                  message:
                    "Basic ACL rules support only protocol=ip without destination, icmpType, or destinationPort.",
                });
              }
              if (
                value.icmpType !== null &&
                value.protocol !== "icmp"
              ) {
                context.addIssue({
                  code: "custom",
                  path: ["icmpType"],
                  message: "icmpType requires protocol=icmp.",
                });
              }
              if (
                value.destinationPort !== null &&
                value.protocol !== "tcp" &&
                value.protocol !== "udp"
              ) {
                context.addIssue({
                  code: "custom",
                  path: ["destinationPort"],
                  message: "destinationPort requires protocol=tcp or udp.",
                });
              }
            }),
        })
        .strict(),
      z
        .object({
          kind: z.literal("configure_interface_traffic_filter"),
          operation: z.enum(["set", "remove"]),
          interfaceName: z
            .string()
            .regex(
              /^(?:GigabitEthernet|XGigabitEthernet|Ethernet)\d+(?:\/\d+){1,3}(?:\.\d+)?$/i,
              "Use a full Huawei AR physical or subinterface name.",
            ),
          direction: z.enum(["inbound", "outbound"]),
          aclNumber: z.number().int().min(3000).max(3999),
        })
        .strict(),
    ]),
  })
  .strict();
const applyChangeInput = z
  .object({
    planId: z.string().uuid(),
    persistPolicy: z.enum(["save_or_rollback", "apply_without_save"]).optional(),
  })
  .strict();

const batchPlanAndApplyInput = z
  .object({
    labId: z.string().min(1),
    deviceId: z.string().min(1),
    changes: z
      .array(planChangeInput.shape.change)
      .min(1)
      .max(25),
    dryRun: z.boolean().default(false),
    saveAtEnd: z.boolean().default(true),
    rollbackOnFailure: z.boolean().default(true),
  })
  .strict();

type ToolName =
  | "get_server_info"
  | "list_labs"
  | "get_topology"
  | "get_device"
  | "get_runtime"
  | "verify_console_mapping"
  | "inspect_device"
  | "ping_device"
  | "ping_endpoint"
  | "inspect_endpoint"
  | "configure_endpoint_ipv4"
  | "connect_sta_wlan"
  | "control_server_service"
  | "run_client_request"
  | "read_endpoint_logs"
  | "save_device_config"
  | "open_lab"
  | "start_lab"
  | "get_operation"
  | "batch_plan_and_apply"
  | "plan_change"
  | "apply_change";

export interface ToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: z.ZodType;
}

export const toolDefinitions: ToolDefinition[] = [
  {
    name: "get_server_info",
    description:
      "Return the loaded MCP server name and version, registered tool names, all fixed " +
      "inspect_device view names, every supported plan_change change.kind, helper protocol " +
      "version, and supported endpoint kinds. This is a no-argument, read-only capability " +
      "introspection tool.",
    inputSchema: getServerInfoInput,
  },
  {
    name: "list_labs",
    description:
      "List locally registered eNSP labs, enabled capabilities, resolved absolute topology " +
      "and lifecycle-script paths, their resolution bases, and existence status. Registration " +
      "is the only way to select a topology; filesystem paths are not accepted by tool callers.",
    inputSchema: listLabsInput,
  },
  {
    name: "get_topology",
    description:
      "Read one registered eNSP .topo file without modifying it. Returns devices, validated " +
      "interface-pair links, source encoding, warnings, and a SHA-256 revision. Topology links " +
      "describe the saved design and do not prove live interface state. When sourceTopologyPath " +
      "is configured, source and copy hashes must match or the tool returns TOPOLOGY_COPY_STALE.",
    inputSchema: getTopologyInput,
  },
  {
    name: "get_device",
    description:
      "Read one device from a registered .topo file plus its neighbors. Select by exact device " +
      "id first or by a device name that matches exactly one device. Parallel links remain separate.",
    inputSchema: getDeviceInput,
  },
  {
    name: "get_runtime",
    description:
      "Observe read-only Windows runtime signals for one registered lab: eNSP and device " +
      "processes, local listeners on declared console ports, interactive-desktop availability, " +
      "topology hash, and per-device listener readiness. Live model/MAC/sysname identity remains " +
      "unverified until verify_console_mapping proves it through the declared consoles.",
    inputSchema: getRuntimeInput,
  },
  {
    name: "inspect_device",
    description:
      "Run one allowlisted, read-only Huawei CLI query on a device console declared by the " +
      "registered topology. The tool verifies the device family from 'display version' before " +
      "running the selected interface, VLAN, route, OSPF, VRRP, STP, ARP, DHCP, WLAN, " +
      "NAT, ACL, switchport, redacted configuration, or save-status query.",
    inputSchema: inspectDeviceInput,
  },
  {
    name: "verify_console_mapping",
    description:
      "Verify live Huawei console-port ownership against the registered topology. " +
      "The tool probes only declared console ports and loopback listeners owned by " +
      "eNSP or device processes, reads model/sysname/system MAC, and reports explicit " +
      "liveModel/topologyModel and MAC comparisons plus matched, drifted, offline, and " +
      "unverified mappings without changing device state.",
    inputSchema: verifyConsoleMappingInput,
  },
  {
    name: "ping_device",
    description:
      "Run a fixed, read-only Huawei CLI ping with validated unicast IPv4 addresses. " +
      "Returns structured transmitted/received/loss/rtt fields; packet loss is reported " +
      "as reachable=false rather than a tool failure. timeoutMs is a backward-compatible " +
      "per-packet alias; prefer perPacketTimeoutMs (500..3000 ms) and use commandTimeoutMs " +
      "for the overall console wait (3000..60000 ms).",
    inputSchema: pingDeviceInput,
  },
  {
    name: "ping_endpoint",
    description:
      "Run a fixed, read-only ping from an eNSP PC/Server/Client virtual terminal " +
      "through the elevated helper. The device must be a console-less endpoint in the " +
      "topology. When its exact-title window is missing and autoOpenWindow is true " +
      "(the default), the helper may open it from topology canvas coordinates and must " +
      "re-enumerate an exact title match before retrying; autoOpenWindow=false disables " +
      "this path. The helper supports common RichEdit command-line controls, sends only " +
      "the internally constructed native ping command through WM_CHAR, and returns " +
      "structured reachability and loss counters. Network devices with TCP consoles " +
      "must use ping_device.",
    inputSchema: pingEndpointInput,
  },
  {
    name: "inspect_endpoint",
    description:
      "Read structured IPv4, MAC, DHCP mode, and available WLAN evidence from a " +
      "console-less PC, Server, Client, or STA through the elevated helper. When the " +
      "exact-title window is missing and autoOpenWindow is true (default), the helper " +
      "may open and re-verify it from topology canvas coordinates. Window handles are " +
      "re-enumerated for every request by exact process family and title. Missing GUI " +
      "controls return ENDPOINT_GUI_UNSUPPORTED instead of inferred data.",
    inputSchema: inspectEndpointInput,
  },
  {
    name: "configure_endpoint_ipv4",
    description:
      "Apply one fixed DHCP or static IPv4 configuration to a PC/STA " +
      "virtual endpoint through deterministic eNSP control IDs. The helper validates the " +
      "pre-change snapshot and supported controls before mutation, clicks only the fixed " +
      "mode/apply controls, reads back the result, and attempts a verified rollback if " +
      "readback fails. A missing exact-title window may first be opened from topology " +
      "canvas coordinates when autoOpenWindow is true (default). Arbitrary commands and " +
      "caller-supplied screen coordinates are not accepted.",
    inputSchema: configureEndpointIpv4Input,
  },
  {
    name: "connect_sta_wlan",
    description:
      "Connect an eNSP STA window to an exact SSID using only a verified " +
      "SSID-list, Connect, and password-dialog control profile. WPA2-PSK passwords are " +
      "never returned or logged and are represented as [REDACTED]. If the installed STA " +
      "dialog cannot be automated through stable controls, the tool returns " +
      "ENDPOINT_WLAN_UNSUPPORTED rather than claiming success. A missing exact-title " +
      "window may be opened from topology canvas coordinates when autoOpenWindow is true " +
      "(default).",
    inputSchema: connectStaWlanInput,
  },
  {
    name: "control_server_service",
    description:
      "Start or stop the HTTP or FTP service on an eNSP Server window " +
      "through the elevated helper. The topology device must be exactly model Server, " +
      "the lab must enable liveRead, processObservation, and configuration, and every " +
      "request re-enumerates the exact-title window. When autoOpenWindow is true " +
      "(default), a missing target may first be opened from topology canvas coordinates " +
      "and verified by exact title. The worker selects the Server information " +
      "page and HTTP/FTP control through UIAutomation or fixed Win32 control IDs, " +
      "invokes only a fixed Start/Stop control through InvokePattern or BM_CLICK, " +
      "and requires a matching state " +
      "readback. It never accepts a command string, foreground mouse click, or screen " +
      "coordinate and returns ENDPOINT_GUI_UNSUPPORTED when the control contract is absent.",
    inputSchema: controlServerServiceInput,
  },
  {
    name: "run_client_request",
    description:
      "Run one structured HTTP or FTP request on an eNSP Client window " +
      "through the elevated helper. HTTP accepts an http:// URL or an absolute path " +
      "with a host and port; FTP accepts fixed login, list, or get actions with host, " +
      "port, username, password, and remotePath. The lab must enable liveRead, " +
      "processObservation, and configuration. The worker discovers the HTTP/FTP page " +
      "through UIAutomation or fixed Win32 control IDs, populates real controls or " +
      "labeled controls with ValuePattern/WM_SETTEXT, invokes fixed actions with " +
      "InvokePattern/BM_CLICK, and returns the verified output. FTP passwords travel " +
      "only in the authenticated helper request and per-worker stdin and are always " +
      "returned as [REDACTED]; no arbitrary CLI text or caller-supplied screen " +
      "coordinates are accepted. A missing exact-title window may be opened from " +
      "topology canvas coordinates when autoOpenWindow is true (default).",
    inputSchema: runClientRequestInput,
  },
  {
    name: "read_endpoint_logs",
    description:
      "Read structured log lines from an eNSP Server log tab or Client " +
      "application output area through the elevated helper. Only topology models " +
      "Server and Client are accepted; the operation is read-only and requires " +
      "liveRead plus processObservation. Output is limited to the most recent 200 " +
      "non-empty lines and common password, token, authorization, and FTP userinfo " +
      "forms are redacted before return. A missing exact-title window may be opened " +
      "from topology canvas coordinates when autoOpenWindow is true (default).",
    inputSchema: readEndpointLogsInput,
  },
  {
    name: "save_device_config",
    description:
      "Persist one live S-series, AR/Router, or AC configuration through a fixed save " +
      "interaction with bounded busy backoff. The device is selected by exact topology " +
      "deviceId and revalidated for console identity. Returns structured save-status " +
      "before/after hashes and attempts; PC, Server, and arbitrary CLI inputs are refused.",
    inputSchema: saveDeviceConfigInput,
  },
  {
    name: "open_lab",
    description:
      "Ask the elevated local helper to open one registered lab topology. The operation is " +
      "asynchronous; poll it with get_operation. Another running eNSP instance blocks this action.",
    inputSchema: lifecycleLabInput,
  },
  {
    name: "start_lab",
    description:
      "Ask the elevated local helper to start devices for the lab opened by that helper session. " +
      "Returns an asynchronous operation; arbitrary CLI and filesystem paths are not accepted.",
    inputSchema: lifecycleLabInput,
  },
  {
    name: "get_operation",
    description:
      "Read the progress, result, or structured error of an eNSP lifecycle operation.",
    inputSchema: getOperationInput,
  },
  {
    name: "batch_plan_and_apply",
    description:
      "Plan and apply 1..25 fixed-Schema configuration changes sequentially on one " +
      "exact topology deviceId. Intermediate changes use apply_without_save and the " +
      "whole batch is saved at most once when saveAtEnd is true. dryRun plans against " +
      "current state without writes. On item or final-save failure, successful items " +
      "are compensated in reverse order by their captured rollback contexts when " +
      "rollbackOnFailure is true. No arbitrary CLI or cross-device batch is accepted.",
    inputSchema: batchPlanAndApplyInput,
  },
  {
    name: "plan_change",
    description:
      "Plan one fixed, structured configuration change against a running, configuration-enabled " +
      "lab. Supported change.kind values are exactly create_vlan, assign_access_vlan, " +
      "allow_trunk_vlans, configure_port_isolation, configure_vlanif_ip, configure_interface_ip, " +
      "configure_static_route, " +
      "configure_ospf_network, configure_ospf_area_auth, configure_stp_priority, " +
      "configure_nat_outbound, configure_nat_server, configure_nat_static, configure_dhcp_pool, " +
      "configure_acl_rule, configure_interface_traffic_filter, " +
      "configure_capwap_source, configure_wlan_service, configure_wlan_ap, and " +
      "configure_vrrp_group. The fixed handlers cover VLAN lifecycle, " +
      "existing Access/Trunk interface changes, Vlanif IPv4, exact static routes, OSPF networks " +
      "and area authentication, STP priority, AR-router NAT outbound, NAT server, and static NAT rules, " +
      "global DHCP pools, AC CAPWAP source and WLAN templates/AP registration, and S-series " +
      "VRRP groups, advanced/basic ACL rules with optional TCP/UDP destinationPort, and AR2220 " +
      "interface traffic-filter bindings. " +
      "Returns a one-time planId, current state, normalized difference, " +
      "fixed command preview, snapshot and startup-configuration persistence plan, inverse action, " +
      "and preconditions; it does not modify the device.",
    inputSchema: planChangeInput,
  },
  {
    name: "apply_change",
    description:
      "Consume one unexpired plan_change plan and apply its fixed configuration sequence. The " +
      "planId is single-use. The tool revalidates topology, snapshots the running configuration to " +
      "the service directory, applies and reads back the selected change, saves the startup configuration, and " +
      "performs a final running/startup verification. Save or final-verification failures trigger " +
      "a fixed running rollback, a second save, and persisted-state verification; incomplete " +
      "recovery is reported explicitly. Optional persistPolicy=apply_without_save skips save and " +
      "final verification after a verified running-state readback; use save_device_config afterward.",
    inputSchema: applyChangeInput,
  },
];

export interface Host {
  config: LoadedConfig["config"];
}

export interface AppOptions {
  runtimeObserver?: RuntimeObserver;
  consoleInspector?: ConsoleInspector &
    Partial<DevicePingProbe> &
    Partial<ConsolePortIdentityProbe>;
  configurationClient?: DeviceConfigurator;
  configurationSnapshotWriter?: ConfigurationSnapshotWriter;
  configurationTransactionJournal?: ConfigurationTransactionJournal;
  helperClient?: HelperClient;
}

export type AppLoadedConfig = Pick<LoadedConfig, "config"> &
  Partial<Pick<LoadedConfig, "configPath">>;

export function createApp(
  loaded: AppLoadedConfig,
  options: AppOptions = {},
): {
  host: Host;
  callTool(name: ToolName, input: unknown): Promise<unknown>;
} {
  const host: Host = { config: loaded.config };
  const topologyStore = new TopologyStore();
  const serviceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const configDirectory = loaded.configPath
    ? dirname(resolve(loaded.configPath))
    : resolve(serviceRoot, "config");
  const runtimeObserver =
    options.runtimeObserver ??
    new WindowsRuntimeObserver(
      resolve(serviceRoot, "scripts", "runtime-snapshot.ps1"),
    );
  const defaultConsoleClient = new HuaweiConsoleClient();
  const consoleInspector = options.consoleInspector ?? defaultConsoleClient;
  const configurationClient =
    options.configurationClient ??
    (consoleInspector instanceof HuaweiConsoleClient
      ? consoleInspector
      : defaultConsoleClient);
  const helperClient =
    options.helperClient ??
    new NamedPipeHelperClient(serviceRoot, host.config.helper);

  async function observeRuntime(): Promise<{
    observation: ProcessSnapshot;
    source: "elevated_helper" | "windows_process_observation";
  }> {
    if (!options.runtimeObserver) {
      try {
        return {
          observation: (await helperClient.call("runtime_snapshot")) as ProcessSnapshot,
          source: "elevated_helper",
        };
      } catch (error) {
        const appError = asAppError(error);
        if (appError.code !== "HELPER_UNAVAILABLE") {
          throw appError;
        }
      }
    }
    return {
      observation: await runtimeObserver.observe(),
      source: "windows_process_observation",
    };
  }

  const configurationManager = new ConfigurationManager(
    host.config,
    topologyStore,
    configurationClient,
    async () => (await observeRuntime()).observation,
    {
      snapshotWriter:
        options.configurationSnapshotWriter ??
        new FileConfigurationSnapshotWriter(host.config.snapshots.directory),
      transactionJournal:
        options.configurationTransactionJournal ??
        new FileConfigurationTransactionJournal(host.config.transactions.directory),
    },
  );

  async function resolveEndpointTarget(input: {
    labId: string;
    deviceSelector: string;
    requireSta: boolean;
    requireConfiguration: boolean;
    allowedModels?: EndpointModel[];
  }): Promise<{
    lab: ReturnType<typeof findLab>;
    topology: Awaited<ReturnType<TopologyStore["load"]>>;
    device: TopologyDevice;
    endpointKind: "pc" | "sta";
    endpointModel: EndpointModel;
  }> {
    const lab = findLab(host.config, input.labId);
    if (
      !lab.capabilities.liveRead ||
      !lab.capabilities.processObservation
    ) {
      throw new AppError(
        "INVALID_ARGUMENT",
        `Endpoint GUI access requires liveRead and processObservation for ${lab.id}.`,
      );
    }
    if (input.requireConfiguration && !lab.capabilities.configuration) {
      throw new AppError(
        "CONFIGURATION_NOT_SAFE",
        `Endpoint configuration is disabled for ${lab.id}.`,
        { labId: lab.id },
      );
    }
    const topology = await topologyStore.load(lab);
    const device = findDevice(topology, input.deviceSelector);
    const endpointModel = endpointModelFor(device.model);
    const endpointKind = endpointKindForModel(device.model);
    if (
      device.consolePort !== null ||
      endpointModel === null ||
      endpointKind === null ||
      !ENDPOINT_MODEL_PATTERN.test(device.model)
    ) {
      throw new AppError(
        "ENDPOINT_DEVICE_UNSUPPORTED",
        `${device.name} is not a console-less PC/Server/Client/STA endpoint.`,
        {
          deviceId: device.id,
          deviceName: device.name,
          model: device.model,
          consolePort: device.consolePort,
        },
      );
    }
    if (
      input.allowedModels !== undefined &&
      !input.allowedModels.includes(endpointModel)
    ) {
      throw new AppError(
        "ENDPOINT_DEVICE_UNSUPPORTED",
        `${device.name} is not a supported ${input.allowedModels.join("/")} endpoint for this operation.`,
        {
          deviceId: device.id,
          deviceName: device.name,
          model: device.model,
          endpointModel,
          allowedModels: input.allowedModels,
          consolePort: device.consolePort,
        },
      );
    }
    if (input.requireSta && endpointKind !== "sta") {
      throw new AppError(
        "ENDPOINT_DEVICE_UNSUPPORTED",
        `${device.name} is not an eNSP STA endpoint.`,
        {
          deviceId: device.id,
          deviceName: device.name,
          model: device.model,
          endpointKind,
        },
      );
    }
    return { lab, topology, device, endpointKind, endpointModel };
  }

  async function callEndpointHelper<T>(input: {
    action: HelperAction;
    params: Record<string, unknown>;
    resultSchema: z.ZodType<T>;
    autoOpenWindow: boolean;
    device: TopologyDevice;
    isWindowNotFound: (value: T) => boolean;
  }): Promise<T> {
    const invoke = async (): Promise<T> =>
      input.resultSchema.parse(await helperClient.call(input.action, input.params));

    try {
      const firstResult = await invoke();
      if (
        !input.autoOpenWindow ||
        !input.isWindowNotFound(firstResult)
      ) {
        return firstResult;
      }
    } catch (error) {
      if (
        !input.autoOpenWindow ||
        asAppError(error).code !== "ENDPOINT_WINDOW_NOT_FOUND"
      ) {
        throw error;
      }
    }

    const opened = endpointOpenWindowWorkerResultSchema.parse(
      await helperClient.call("endpoint_open_window", {
        deviceTitle: input.device.name,
        canvasPosition: input.device.canvasPosition,
        timeoutMs: 15_000,
      }),
    );
    if (
      opened.status !== "ok" ||
      (!opened.opened && !opened.alreadyOpen)
    ) {
      throw new AppError(
        "ENDPOINT_WINDOW_OPEN_FAILED",
        opened.message || "The endpoint window could not be opened and verified.",
        {
          deviceTitle: input.device.name,
          phaseStatus: opened.status,
          opened: opened.opened,
          alreadyOpen: opened.alreadyOpen,
          method: opened.method,
          diagnostics: opened.diagnostics,
        },
      );
    }

    return await invoke();
  }

  async function callTool(name: ToolName, input: unknown): Promise<unknown> {
    try {
      switch (name) {
        case "get_server_info": {
          getServerInfoInput.parse(input);
          return {
            name: packageMetadata.name,
            version: packageMetadata.version,
            tools: toolDefinitions.map((definition) => definition.name),
            inspectViews: Object.keys(consoleViewCommands),
            supportedChangeKinds: [...supportedChangeKinds],
            helperProtocolVersion: helperVersion,
            endpointKinds: ["PC", "Server", "Client", "STA"],
            endpointCapabilities: {
              windowAutoOpen: {
                enabledByDefault: true,
                requiresTopologyCanvasCoordinates: true,
                verifiesExactTitleWindow: true,
              },
              serverServiceControl: {
                models: ["Server"],
                services: ["http", "ftp"],
                actions: ["start", "stop"],
              },
              clientRequests: {
                models: ["Client"],
                protocols: ["http", "ftp"],
                ftpActions: ["login", "list", "get"],
              },
              endpointLogReads: {
                models: ["Server", "Client"],
                maxLines: 200,
              },
            },
          };
        }
        case "list_labs": {
          listLabsInput.parse(input);
          const labs = await Promise.all(
            host.config.labs.map(async (lab) => {
              const paths = await inspectLabPaths(lab, {
                serviceRoot,
                configDirectory,
              });
              return {
                id: lab.id,
                displayName: lab.displayName,
                root: lab.root,
                topologyPath: paths.topology.resolvedPath,
                topologyPathConfigured: lab.topologyPath,
                topologyPathExists: paths.topology.exists,
                sourceTopologyPath:
                  paths.sourceTopology?.resolvedPath ?? null,
                sourceTopologyPathConfigured:
                  lab.sourceTopologyPath ?? null,
                sourceTopologyPathExists:
                  paths.sourceTopology?.exists ?? null,
                enspExecutable: lab.enspExecutable ?? null,
                capabilities: lab.capabilities,
                automation: {
                  openScript: paths.openScript,
                  startAllScript: paths.startAllScript,
                },
              };
            }),
          );
          return {
            labs,
          };
        }
        case "get_topology": {
          const args = getTopologyInput.parse(input);
          const lab = findLab(host.config, args.labId);
          if (!lab.capabilities.offline) {
            throw new AppError("INVALID_ARGUMENT", `Offline topology is disabled for ${lab.id}.`);
          }
          return snapshotTopology(await topologyStore.load(lab));
        }
        case "get_device": {
          const args = getDeviceInput.parse(input);
          const lab = findLab(host.config, args.labId);
          if (!lab.capabilities.offline) {
            throw new AppError("INVALID_ARGUMENT", `Offline topology is disabled for ${lab.id}.`);
          }
          const topology = await topologyStore.load(lab);
          return deviceDetail(topology, findDevice(topology, args.device));
        }
        case "get_runtime": {
          const args = getRuntimeInput.parse(input);
          const lab = findLab(host.config, args.labId);
          if (!lab.capabilities.processObservation) {
            throw new AppError(
              "INVALID_ARGUMENT",
              `Runtime process observation is disabled for ${lab.id}.`,
            );
          }
          const topology = await topologyStore.load(lab);
          const observed = await observeRuntime();
          return runtimeProjection(
            lab.id,
            topology,
            observed.observation,
            observed.source,
          );
        }
        case "verify_console_mapping": {
          const args = verifyConsoleMappingInput.parse(input);
          const lab = findLab(host.config, args.labId);
          if (!lab.capabilities.liveRead || !lab.capabilities.processObservation) {
            throw new AppError(
              "INVALID_ARGUMENT",
              `Live console mapping verification requires liveRead and processObservation for ${lab.id}.`,
            );
          }
          const topology = await topologyStore.load(lab);
          const observed = await observeRuntime();
          const portIdentityProbe = isConsolePortIdentityProbe(consoleInspector)
            ? consoleInspector
            : isConsolePortIdentityProbe(configurationClient)
              ? configurationClient
              : null;
          if (portIdentityProbe === null) {
            throw new AppError(
              "VIEW_UNSUPPORTED",
              "The configured console adapter does not support console mapping verification.",
            );
          }
          return verifyConsoleMapping(
            lab.id,
            topology,
            observed.observation,
            observed.source,
            portIdentityProbe,
          );
        }
        case "inspect_device": {
          const args = inspectDeviceInput.parse(input);
          const lab = findLab(host.config, args.labId);
          if (!lab.capabilities.liveRead) {
            throw new AppError(
              "INVALID_ARGUMENT",
              `Live read-only console inspection is disabled for ${lab.id}.`,
            );
          }
          const topology = await topologyStore.load(lab);
          const device = findDevice(topology, args.device);
          if (device.consolePort === null) {
            throw new AppError(
              "VIEW_UNSUPPORTED",
              `Device ${device.name} does not declare a console port.`,
              { deviceId: device.id, model: device.model },
            );
          }
          const inspection = await consoleInspector.inspect({
            port: device.consolePort,
            expectedModel: device.model,
            view: args.view,
            ...(args.section === undefined ? {} : { section: args.section }),
          });
          return {
            labId: lab.id,
            source: "live_console" as const,
            observedAt: new Date().toISOString(),
            topologyRevision: topology.revision,
            device: {
              id: device.id,
              name: device.name,
              model: device.model,
              consolePort: device.consolePort,
            },
            view: args.view,
            command: inspection.command,
            identity: {
              device: "model_verified" as const,
              lab: "unverified" as const,
            },
            prompt: inspection.prompt,
            version: inspection.versionText,
            output: inspection.output,
            facts:
              inspection.facts ??
              parseConsoleFacts(args.view, inspection.output),
            durationMs: inspection.durationMs,
          };
        }
        case "ping_device": {
          const args = pingDeviceInput.parse(input);
          const lab = findLab(host.config, args.labId);
          if (!lab.capabilities.liveRead) {
            throw new AppError(
              "INVALID_ARGUMENT",
              `Live read-only console inspection is disabled for ${lab.id}.`,
            );
          }
          const topology = await topologyStore.load(lab);
          const device = findDevice(topology, args.device);
          if (device.consolePort === null) {
            throw new AppError(
              "VIEW_UNSUPPORTED",
              `Device ${device.name} does not declare a console port.`,
              { deviceId: device.id, model: device.model },
            );
          }
          if (!isDevicePingProbe(consoleInspector)) {
            throw new AppError(
              "VIEW_UNSUPPORTED",
              "The configured console adapter does not support ping_device.",
            );
          }
          const resolvedPerPacketTimeoutMs =
            args.perPacketTimeoutMs ?? args.timeoutMs ?? 1_000;
          const ping = await consoleInspector.pingDevice({
            port: device.consolePort,
            expectedModel: device.model,
            targetIp: args.targetIp,
            ...(args.sourceIp === undefined ? {} : { sourceIp: args.sourceIp }),
            count: args.count,
            timeoutMs: args.timeoutMs,
            ...(args.perPacketTimeoutMs === undefined
              ? {}
              : { perPacketTimeoutMs: args.perPacketTimeoutMs }),
            ...(args.commandTimeoutMs === undefined
              ? {}
              : { commandTimeoutMs: args.commandTimeoutMs }),
          });
          return {
            labId: lab.id,
            source: "live_console" as const,
            observedAt: new Date().toISOString(),
            topologyRevision: topology.revision,
            device: {
              id: device.id,
              name: device.name,
              model: device.model,
              consolePort: device.consolePort,
            },
            identity: {
              device: "model_verified" as const,
              lab: "unverified" as const,
            },
            command: ping.command,
            prompt: ping.prompt,
            output: ping.output,
            targetIp: args.targetIp,
            sourceIp: args.sourceIp ?? null,
            count: args.count,
            timeoutMs: resolvedPerPacketTimeoutMs,
            perPacketTimeoutMs: resolvedPerPacketTimeoutMs,
            commandTimeoutMs: args.commandTimeoutMs ?? 30_000,
            reachable: ping.reachable,
            transmitted: ping.transmitted,
            received: ping.received,
            lossPercent: ping.lossPercent,
            rttMs: ping.rttMs,
          };
        }
        case "ping_endpoint": {
          const args = pingEndpointInput.parse(input);
          const lab = findLab(host.config, args.labId);
          if (!lab.capabilities.liveRead || !lab.capabilities.processObservation) {
            throw new AppError(
              "INVALID_ARGUMENT",
              `Endpoint ping requires liveRead and processObservation for ${lab.id}.`,
            );
          }
          const topology = await topologyStore.load(lab);
          const device = findDevice(topology, args.device);
          if (
            device.consolePort !== null ||
            !CONSOLE_ENDPOINT_MODEL_PATTERN.test(device.model)
          ) {
            throw new AppError(
              "ENDPOINT_DEVICE_UNSUPPORTED",
              `${device.name} is not a console-less PC/Server/Client endpoint. ` +
                "Use ping_device for S-series, AR, AC, Router, or other network devices.",
              {
                deviceId: device.id,
                deviceName: device.name,
                model: device.model,
                consolePort: device.consolePort,
              },
            );
          }
          const worker = await callEndpointHelper({
            action: "endpoint_ping",
            params: {
              deviceTitle: device.name,
              targetIp: args.targetIp,
              count: args.count,
              timeoutMs: args.timeoutMs,
            },
            resultSchema: endpointPingWorkerResultSchema,
            autoOpenWindow: args.autoOpenWindow,
            device,
            isWindowNotFound: (value) => value.status === "window_not_found",
          });
          if (worker.status === "window_not_found") {
            throw new AppError(
              "ENDPOINT_WINDOW_NOT_FOUND",
              "No open eNSP endpoint window matched the exact device title.",
              { deviceTitle: device.name },
            );
          }
          if (worker.status === "console_unsupported") {
            throw new AppError(
              "ENDPOINT_CONSOLE_UNSUPPORTED",
              "The endpoint window has no supported RichEdit command-line control.",
              {
                deviceTitle: device.name,
                controlId: worker.controlId,
              },
            );
          }
          if (worker.status === "timeout") {
            throw new AppError(
              "ENDPOINT_PING_TIMEOUT",
              "The endpoint ping did not complete before the timeout.",
              {
                deviceTitle: device.name,
                targetIp: args.targetIp,
                outputExcerpt: worker.output.slice(0, 4_000),
              },
            );
          }
          if (worker.status === "error") {
            throw new AppError(
              "ENDPOINT_PING_FAILED",
              worker.message ?? "The elevated endpoint ping failed.",
              { deviceTitle: device.name, targetIp: args.targetIp },
            );
          }
          const ping = parseEndpointPingOutput(worker.output, args.targetIp);
          return {
            labId: lab.id,
            source: "elevated_helper" as const,
            observedAt: new Date().toISOString(),
            topologyRevision: topology.revision,
            device: {
              id: device.id,
              name: device.name,
              model: device.model,
              consolePort: null,
            },
            identity: {
              device: "topology_endpoint" as const,
              lab: "unverified" as const,
            },
            targetIp: args.targetIp,
            count: args.count,
            timeoutMs: args.timeoutMs,
            command: worker.command,
            pingCompleted: worker.pingCompleted,
            window: {
              title: worker.deviceTitle,
              controlId: worker.controlId,
              tabSelected: worker.tabSelected,
            },
            elapsedMs: worker.elapsedMs,
            reachable: ping.reachable,
            transmitted: ping.transmitted,
            received: ping.received,
            lossPercent: ping.lossPercent,
            minRttMs: ping.minRttMs,
            avgRttMs: ping.avgRttMs,
            maxRttMs: ping.maxRttMs,
            rawExcerpt: ping.rawExcerpt,
          };
        }
        case "inspect_endpoint": {
          const args = inspectEndpointInput.parse(input);
          const target = await resolveEndpointTarget({
            labId: args.labId,
            deviceSelector: args.device,
            requireSta: false,
            requireConfiguration: false,
          });
          const worker = await callEndpointHelper({
            action: "endpoint_inspect",
            params: {
              deviceTitle: target.device.name,
              endpointKind: target.endpointKind,
              timeoutMs: args.timeoutMs,
            },
            resultSchema: endpointControlWorkerResultSchema,
            autoOpenWindow: args.autoOpenWindow,
            device: target.device,
            isWindowNotFound: (value) => value.status === "window_not_found",
          });
          if (worker.status !== "ok") {
            throw new AppError(
              worker.status === "window_not_found"
                ? "ENDPOINT_WINDOW_NOT_FOUND"
                : worker.status === "gui_unsupported"
                  ? "ENDPOINT_GUI_UNSUPPORTED"
                  : "ENDPOINT_INSPECT_FAILED",
              worker.message || "The endpoint GUI inspection failed.",
              {
                deviceTitle: target.device.name,
                endpointKind: target.endpointKind,
                controls: worker.controls,
              },
            );
          }
          return {
            labId: target.lab.id,
            source: "elevated_helper" as const,
            observedAt: new Date().toISOString(),
            topologyRevision: target.topology.revision,
            device: {
              id: target.device.id,
              name: target.device.name,
              model: target.device.model,
              consolePort: null,
            },
            endpointKind: target.endpointKind,
            identity: {
              device: "topology_endpoint" as const,
              lab: "unverified" as const,
            },
            window: worker.window,
            controls: worker.controls,
            ipv4: worker.ipv4,
            wlan: worker.wlan,
            elapsedMs: worker.elapsedMs,
          };
        }
        case "configure_endpoint_ipv4": {
          const args = configureEndpointIpv4Input.parse(input);
          const target = await resolveEndpointTarget({
            labId: args.labId,
            deviceSelector: args.device,
            requireSta: false,
            requireConfiguration: true,
          });
          const worker = await callEndpointHelper({
            action: "endpoint_configure_ipv4",
            params: {
              deviceTitle: target.device.name,
              endpointKind: target.endpointKind,
              mode: args.mode,
              ...(args.ipv4Address === undefined
                ? {}
                : { ipv4Address: args.ipv4Address }),
              ...(args.subnetMask === undefined
                ? {}
                : { subnetMask: args.subnetMask }),
              ...(args.gateway === undefined ? {} : { gateway: args.gateway }),
              ...(args.dns1 === undefined ? {} : { dns1: args.dns1 }),
              ...(args.dns2 === undefined ? {} : { dns2: args.dns2 }),
              timeoutMs: args.timeoutMs,
            },
            resultSchema: endpointControlWorkerResultSchema,
            autoOpenWindow: args.autoOpenWindow,
            device: target.device,
            isWindowNotFound: (value) => value.status === "window_not_found",
          });
          if (worker.status !== "ok") {
            throw new AppError(
              worker.status === "window_not_found"
                ? "ENDPOINT_WINDOW_NOT_FOUND"
                : worker.status === "gui_unsupported"
                  ? "ENDPOINT_GUI_UNSUPPORTED"
                  : "ENDPOINT_IPV4_FAILED",
              worker.message || "The endpoint IPv4 configuration failed verification.",
              {
                deviceTitle: target.device.name,
                endpointKind: target.endpointKind,
                controls: worker.controls,
                before: worker.before,
                after: worker.after,
                rollback: worker.rollback,
              },
            );
          }
          return {
            labId: target.lab.id,
            source: "elevated_helper" as const,
            observedAt: new Date().toISOString(),
            topologyRevision: target.topology.revision,
            device: {
              id: target.device.id,
              name: target.device.name,
              model: target.device.model,
              consolePort: null,
            },
            endpointKind: target.endpointKind,
            requested: {
              mode: args.mode,
              ipv4Address: args.ipv4Address ?? null,
              subnetMask: args.subnetMask ?? null,
              gateway: args.gateway ?? null,
              dns1: args.dns1 ?? null,
              dns2: args.dns2 ?? null,
            },
            status: worker.status,
            changed: worker.changed,
            applyClicked: worker.applyClicked,
            before: worker.before,
            after: worker.after,
            rollback: worker.rollback,
            window: worker.window,
            controls: worker.controls,
            elapsedMs: worker.elapsedMs,
          };
        }
        case "connect_sta_wlan": {
          const args = connectStaWlanInput.parse(input);
          const target = await resolveEndpointTarget({
            labId: args.labId,
            deviceSelector: args.device,
            requireSta: true,
            requireConfiguration: true,
          });
          const helperParams = {
            deviceTitle: target.device.name,
            endpointKind: target.endpointKind,
            ssid: args.ssid,
            securityMode: args.securityMode,
            ...(args.password === undefined
              ? {}
              : { password: args.password }),
            timeoutMs: args.timeoutMs,
          };
          const worker = await callEndpointHelper({
            action: "endpoint_connect_wlan",
            params: helperParams,
            resultSchema: endpointControlWorkerResultSchema,
            autoOpenWindow: args.autoOpenWindow,
            device: target.device,
            isWindowNotFound: (value) => value.status === "window_not_found",
          });
          if (worker.status !== "ok") {
            throw new AppError(
              worker.status === "window_not_found"
                ? "ENDPOINT_WINDOW_NOT_FOUND"
                : worker.status === "gui_unsupported"
                  ? "ENDPOINT_WLAN_UNSUPPORTED"
                  : "ENDPOINT_WLAN_FAILED",
              worker.message || "The STA WLAN connection failed verification.",
              {
                deviceTitle: target.device.name,
                ssid: args.ssid,
                securityMode: args.securityMode,
                password: "[REDACTED]",
                controls: worker.controls,
                wlan: worker.wlan,
              },
            );
          }
          return {
            labId: target.lab.id,
            source: "elevated_helper" as const,
            observedAt: new Date().toISOString(),
            topologyRevision: target.topology.revision,
            device: {
              id: target.device.id,
              name: target.device.name,
              model: target.device.model,
              consolePort: null,
            },
            endpointKind: target.endpointKind,
            request: {
              ssid: args.ssid,
              securityMode: args.securityMode,
              password: "[REDACTED]",
            },
            status: worker.status,
            changed: worker.changed,
            wlan: worker.wlan,
            window: worker.window,
            controls: worker.controls,
            credentials: worker.credentials,
            elapsedMs: worker.elapsedMs,
          };
        }
        case "control_server_service": {
          const args = controlServerServiceInput.parse(input);
          const target = await resolveEndpointTarget({
            labId: args.labId,
            deviceSelector: args.device,
            requireSta: false,
            requireConfiguration: true,
            allowedModels: ["Server"],
          });
          const worker = await callEndpointHelper({
            action: "endpoint_server_service",
            params: {
              deviceTitle: target.device.name,
              endpointRole: "server",
              service: args.service,
              action: args.action,
              timeoutMs: args.timeoutMs,
            },
            resultSchema: endpointServerServiceWorkerResultSchema,
            autoOpenWindow: args.autoOpenWindow,
            device: target.device,
            isWindowNotFound: (value) => value.status === "window_not_found",
          });
          if (worker.status !== "ok") {
            throw new AppError(
              worker.status === "window_not_found"
                ? "ENDPOINT_WINDOW_NOT_FOUND"
                : worker.status === "gui_unsupported"
                  ? "ENDPOINT_GUI_UNSUPPORTED"
                  : "ENDPOINT_SERVICE_FAILED",
              worker.message || "The Server service action could not be verified.",
              {
                deviceTitle: target.device.name,
                service: args.service,
                requestedAction: args.action,
                controls: worker.controls,
                beforeState: worker.beforeState,
                afterState: worker.afterState,
                invoked: worker.invoked,
                changed: worker.changed,
              },
            );
          }
          return {
            labId: target.lab.id,
            source: "elevated_helper" as const,
            observedAt: new Date().toISOString(),
            topologyRevision: target.topology.revision,
            device: {
              id: target.device.id,
              name: target.device.name,
              model: target.device.model,
              consolePort: null,
            },
            endpointRole: "server" as const,
            request: {
              service: args.service,
              action: args.action,
            },
            status: worker.status,
            beforeState: worker.beforeState,
            afterState: worker.afterState,
            changed: worker.changed,
            invoked: worker.invoked,
            tabSelected: worker.tabSelected,
            window: worker.window,
            controls: worker.controls,
            elapsedMs: worker.elapsedMs,
          };
        }
        case "run_client_request": {
          const args = runClientRequestInput.parse(input);
          const target = await resolveEndpointTarget({
            labId: args.labId,
            deviceSelector: args.device,
            requireSta: false,
            requireConfiguration: true,
            allowedModels: ["Client"],
          });
          const helperParams: Record<string, unknown> = {
            deviceTitle: target.device.name,
            endpointRole: "client",
            protocol: args.protocol,
            timeoutMs: args.timeoutMs,
          };
          if (args.protocol === "http") {
            helperParams.url = args.url;
            if (args.host !== undefined) {
              helperParams.host = args.host;
            }
            if (args.port !== undefined) {
              helperParams.port = args.port;
            }
          } else {
            helperParams.host = args.host;
            helperParams.port = args.port ?? 21;
            helperParams.action = args.action;
            helperParams.username = args.username;
            helperParams.password = args.password;
            if (args.remotePath !== undefined) {
              helperParams.remotePath = args.remotePath;
            }
          }
          const worker = await callEndpointHelper({
            action: "endpoint_client_request",
            params: helperParams,
            resultSchema: endpointClientRequestWorkerResultSchema,
            autoOpenWindow: args.autoOpenWindow,
            device: target.device,
            isWindowNotFound: (value) => value.status === "window_not_found",
          });
          if (worker.status !== "ok") {
            throw new AppError(
              worker.status === "window_not_found"
                ? "ENDPOINT_WINDOW_NOT_FOUND"
                : worker.status === "gui_unsupported"
                  ? "ENDPOINT_GUI_UNSUPPORTED"
                  : "ENDPOINT_REQUEST_FAILED",
              worker.message || "The Client request did not produce verified output.",
              {
                deviceTitle: target.device.name,
                protocol: args.protocol,
                requestAction: worker.requestAction,
                ...(args.protocol === "ftp"
                  ? { password: "[REDACTED]" }
                  : {}),
                controls: worker.controls,
                output: worker.output,
                outputLineCount: worker.outputLineCount,
                changed: worker.changed,
              },
            );
          }
          return {
            labId: target.lab.id,
            source: "elevated_helper" as const,
            observedAt: new Date().toISOString(),
            topologyRevision: target.topology.revision,
            device: {
              id: target.device.id,
              name: target.device.name,
              model: target.device.model,
              consolePort: null,
            },
            endpointRole: "client" as const,
            protocol: worker.protocol,
            request:
              args.protocol === "http"
                ? {
                    protocol: "http" as const,
                      url: args.url ?? null,
                    host: args.host ?? null,
                    port: args.port ?? null,
                  }
                : {
                    protocol: "ftp" as const,
                    host: args.host,
                    port: args.port ?? 21,
                    action: args.action,
                    username: args.username ?? null,
                    password: "[REDACTED]" as const,
                    remotePath: args.remotePath ?? null,
                  },
            status: worker.status,
            requestAction: worker.requestAction,
            output: worker.output,
            outputLineCount: worker.outputLineCount,
            changed: worker.changed,
            loginInvoked: worker.loginInvoked,
            actionInvoked: worker.actionInvoked,
            tabSelected: worker.tabSelected,
            window: worker.window,
            controls: worker.controls,
            credentials: worker.credentials,
            elapsedMs: worker.elapsedMs,
          };
        }
        case "read_endpoint_logs": {
          const args = readEndpointLogsInput.parse(input);
          const target = await resolveEndpointTarget({
            labId: args.labId,
            deviceSelector: args.device,
            requireSta: false,
            requireConfiguration: false,
            allowedModels: ["Server", "Client"],
          });
          const endpointRole =
            target.endpointModel === "Server" ? "server" : "client";
          const worker = await callEndpointHelper({
            action: "endpoint_read_logs",
            params: {
              deviceTitle: target.device.name,
              endpointRole,
              timeoutMs: args.timeoutMs,
            },
            resultSchema: endpointLogsWorkerResultSchema,
            autoOpenWindow: args.autoOpenWindow,
            device: target.device,
            isWindowNotFound: (value) => value.status === "window_not_found",
          });
          if (worker.status !== "ok") {
            throw new AppError(
              worker.status === "window_not_found"
                ? "ENDPOINT_WINDOW_NOT_FOUND"
                : worker.status === "gui_unsupported"
                  ? "ENDPOINT_GUI_UNSUPPORTED"
                  : "ENDPOINT_LOG_FAILED",
              worker.message || "The endpoint log read failed.",
              {
                deviceTitle: target.device.name,
                endpointRole,
                controls: worker.controls,
              },
            );
          }
          return {
            labId: target.lab.id,
            source: "elevated_helper" as const,
            observedAt: new Date().toISOString(),
            topologyRevision: target.topology.revision,
            device: {
              id: target.device.id,
              name: target.device.name,
              model: target.device.model,
              consolePort: null,
            },
            endpointRole,
            status: worker.status,
            collectionSource: worker.collectionSource,
            lines: worker.lines,
            lineCount: worker.lineCount,
            truncated: worker.truncated,
            redactionApplied: worker.redactionApplied,
            tabSelected: worker.tabSelected,
            window: worker.window,
            controls: worker.controls,
            elapsedMs: worker.elapsedMs,
          };
        }
        case "save_device_config": {
          const args = saveDeviceConfigInput.parse(input);
          return configurationManager.saveDeviceConfig(args);
        }
        case "open_lab": {
          const args = lifecycleLabInput.parse(input);
          const lab = findLab(host.config, args.labId);
          if (!lab.capabilities.lifecycle) {
            throw new AppError(
              "LIFECYCLE_NOT_SAFE",
              `Lifecycle actions are disabled for ${lab.id}.`,
            );
          }
          return {
            helper: "elevated",
            operation: await helperClient.call("open_lab", { labId: lab.id }),
          };
        }
        case "start_lab": {
          const args = lifecycleLabInput.parse(input);
          const lab = findLab(host.config, args.labId);
          if (!lab.capabilities.lifecycle) {
            throw new AppError(
              "LIFECYCLE_NOT_SAFE",
              `Lifecycle actions are disabled for ${lab.id}.`,
            );
          }
          return {
            helper: "elevated",
            operation: await helperClient.call("start_lab", { labId: lab.id }),
          };
        }
        case "get_operation": {
          const args = getOperationInput.parse(input);
          return helperClient.call("get_operation", args);
        }
        case "batch_plan_and_apply": {
          const args = batchPlanAndApplyInput.parse(input);
          return configurationManager.batchPlanAndApply(args);
        }
        case "plan_change": {
          const args = planChangeInput.parse(input);
          return configurationManager.planChange(args);
        }
        case "apply_change": {
          const args = applyChangeInput.parse(input);
          return configurationManager.applyChange(args.planId, {
            ...(args.persistPolicy === undefined
              ? {}
              : { persistPolicy: args.persistPolicy }),
          });
        }
      }
    } catch (error) {
      if (error instanceof z.ZodError) {
        throw new AppError("INVALID_ARGUMENT", "Tool arguments failed validation.", {
          issues: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        });
      }
      throw asAppError(error);
    }
  }

  return { host, callTool };
}

async function verifyConsoleMapping(
  labId: string,
  topology: ParsedTopology,
  observation: ProcessSnapshot,
  source: "elevated_helper" | "windows_process_observation",
  portIdentityProbe: ConsolePortIdentityProbe,
) {
  const declaredDevices = topology.devices.filter(
    (device): device is typeof device & { consolePort: number } =>
      device.consolePort !== null,
  );
  const declaredPorts = new Set(
    declaredDevices.map((device) => device.consolePort),
  );
  const observationComplete =
    observation.observerIntegrityLevel !== "low" &&
    observation.observerIntegrityLevel !== "unknown";
  const processIds = new Set(
    [...observation.enspProcesses, ...observation.deviceProcesses].map(
      (process) => process.id,
    ),
  );
  const listenersByPort = new Map<
    number,
    ProcessSnapshot["listeners"][number]
  >();
  for (const listener of observation.listeners) {
    const declared = declaredPorts.has(listener.localPort);
    const ownedLoopback =
      isLoopbackListenerAddress(listener.localAddress) &&
      processIds.has(listener.owningProcess);
    if (!declared && !ownedLoopback) {
      continue;
    }
    const existing = listenersByPort.get(listener.localPort);
    if (
      existing === undefined ||
      (!isLoopbackListenerAddress(existing.localAddress) &&
        isLoopbackListenerAddress(listener.localAddress))
    ) {
      listenersByPort.set(listener.localPort, listener);
    }
  }
  const listeners = [...listenersByPort.values()].sort(
    (left, right) => left.localPort - right.localPort,
  );

  const probes = new Map<
    number,
    {
      identity: ConsolePortIdentityObservation | null;
      error: { code: string; message: string } | null;
    }
  >();
  for (const listener of listeners) {
    try {
      probes.set(listener.localPort, {
        identity: await portIdentityProbe.observePortIdentity({
          port: listener.localPort,
        }),
        error: null,
      });
    } catch (error) {
      const appError = asAppError(error);
      probes.set(listener.localPort, {
        identity: null,
        error: { code: appError.code, message: appError.message },
      });
    }
  }

  const devicesByMac = new Map<string, TopologyDevice[]>();
  for (const device of topology.devices) {
    const mac = normalizeMacAddress(device.systemMac);
    if (mac === null) {
      continue;
    }
    const owners = devicesByMac.get(mac) ?? [];
    owners.push(device);
    devicesByMac.set(mac, owners);
  }

  const matched: Array<Record<string, unknown>> = [];
  const drifted: Array<Record<string, unknown>> = [];
  const offline: Array<Record<string, unknown>> = [];
  const unverified: Array<Record<string, unknown>> = [];
  const matchedDeviceIds = new Set<string>();
  const driftedDeviceIds = new Set<string>();
  const classifiedObservationPorts = new Set<number>();

  for (const [observedPort, probe] of probes) {
    const identity = probe.identity;
    if (identity === null) {
      continue;
    }
    const observedMac = normalizeMacAddress(identity.systemMac);
    const owners =
      observedMac === null ? undefined : devicesByMac.get(observedMac);
    if (owners?.length !== 1) {
      continue;
    }
    const owner = owners[0];
    if (owner === undefined || owner.consolePort === null) {
      continue;
    }
    const modelVerified = matchesDeviceModel(identity.versionText, owner.model);
    const modelComparison = modelVerified ? "matched" : "model_drift";
    if (owner.consolePort === observedPort && modelVerified) {
      matched.push({
        deviceId: owner.id,
        deviceName: owner.name,
        model: owner.model,
        topologyModel: owner.model,
        liveModel: identity.model,
        modelComparison,
        declaredPort: owner.consolePort,
        observedPort,
        observedModel: identity.model,
        modelVerified,
        sysname: identity.sysname,
        macComparison: "matched",
        declaredSystemMac: normalizeMacAddress(owner.systemMac),
        observedSystemMac: observedMac,
        identity: "fingerprint_verified",
        readiness: "ready",
        identityEvidence: {
          topologySha256: topology.revision,
          listenerPort: observedPort,
          liveSysname: identity.sysname,
          liveSystemMac: observedMac,
        },
      });
      matchedDeviceIds.add(owner.id);
    } else {
      drifted.push({
        deviceId: owner.id,
        deviceName: owner.name,
        model: owner.model,
        topologyModel: owner.model,
        liveModel: identity.model,
        modelComparison,
        declaredPort: owner.consolePort,
        observedPort,
        observedModel: identity.model,
        modelVerified,
        sysname: identity.sysname,
        macComparison: "matched",
        declaredSystemMac: normalizeMacAddress(owner.systemMac),
        observedSystemMac: observedMac,
        identity:
          modelVerified ? "fingerprint_verified" : "model_drift",
        reason:
          modelVerified ? "console_port_drift" : "model_drift",
        readiness: "not_ready",
        errorCode:
          modelVerified ? null : "DEVICE_IDENTITY_MISMATCH",
        identityEvidence: {
          topologySha256: topology.revision,
          listenerPort: observedPort,
          liveSysname: identity.sysname,
          liveSystemMac: observedMac,
        },
        guidance:
          modelVerified
            ? "The live MAC belongs to this topology device, but its console port differs. Verify the registered console port."
            : "The live MAC belongs to this topology device, but the live model differs. Review the .topo model manually.",
      });
      driftedDeviceIds.add(owner.id);
    }
    classifiedObservationPorts.add(observedPort);
  }

  for (const device of declaredDevices) {
    if (
      matchedDeviceIds.has(device.id) ||
      driftedDeviceIds.has(device.id)
    ) {
      continue;
    }
    const probe = probes.get(device.consolePort);
    if (probe === undefined) {
      if (observationComplete) {
        offline.push({
          deviceId: device.id,
          deviceName: device.name,
          model: device.model,
          topologyModel: device.model,
          liveModel: null,
          modelComparison: "unverified",
          declaredPort: device.consolePort,
          observedPort: null,
          reason: "not_listening",
          readiness: "offline",
        });
      } else {
        unverified.push({
          deviceId: device.id,
          deviceName: device.name,
          model: device.model,
          topologyModel: device.model,
          liveModel: null,
          modelComparison: "unverified",
          declaredPort: device.consolePort,
          observedPort: null,
          reason: "runtime_observation_incomplete",
          readiness: "unverified",
        });
      }
      continue;
    }
    if (probe.identity === null) {
      unverified.push({
        deviceId: device.id,
        deviceName: device.name,
        model: device.model,
        topologyModel: device.model,
        liveModel: null,
        modelComparison: "unverified",
        declaredPort: device.consolePort,
        observedPort: device.consolePort,
        reason: "identity_probe_failed",
        readiness: "unverified",
        error: probe.error,
      });
      continue;
    }
    const observedMac = normalizeMacAddress(probe.identity.systemMac);
    const modelVerified = matchesDeviceModel(
      probe.identity.versionText,
      device.model,
    );
    const modelComparison = modelVerified
      ? "matched"
      : "model_drift";
    if (
      observedMac === null &&
      modelVerified
    ) {
      matched.push({
        deviceId: device.id,
        deviceName: device.name,
        model: device.model,
        topologyModel: device.model,
        liveModel: probe.identity.model,
        modelComparison,
        declaredPort: device.consolePort,
        observedPort: device.consolePort,
        observedModel: probe.identity.model,
        modelVerified: true,
        sysname: probe.identity.sysname,
        macComparison: "unverified",
        declaredSystemMac: normalizeMacAddress(device.systemMac),
        observedSystemMac: null,
        identity: "model_verified",
        readiness: "ready",
        identityEvidence: {
          topologySha256: topology.revision,
          listenerPort: device.consolePort,
          liveSysname: probe.identity.sysname,
          liveSystemMac: null,
        },
      });
      matchedDeviceIds.add(device.id);
      classifiedObservationPorts.add(device.consolePort);
      continue;
    }
    const declaredMac = normalizeMacAddress(device.systemMac);
    if (
      modelComparison === "model_drift" ||
      (
        observedMac !== null &&
        declaredMac !== null &&
        observedMac !== declaredMac
      )
    ) {
      const macComparison =
        observedMac === null || declaredMac === null
          ? "unverified"
          : observedMac === declaredMac
            ? "matched"
            : "mismatch";
      const macMismatch = macComparison === "mismatch";
      drifted.push({
        deviceId: device.id,
        deviceName: device.name,
        model: device.model,
        topologyModel: device.model,
        liveModel: probe.identity.model,
        modelComparison,
        declaredPort: device.consolePort,
        observedPort: device.consolePort,
        observedModel: probe.identity.model,
        modelVerified,
        sysname: probe.identity.sysname,
        macComparison,
        declaredSystemMac: declaredMac,
        topologySystemMac: declaredMac,
        observedSystemMac: observedMac,
        liveSystemMac: observedMac,
        identity: "mismatch",
        reason: macMismatch
          ? "device_identity_mismatch"
          : "model_drift",
        readiness: "not_ready",
        errorCode: "DEVICE_IDENTITY_MISMATCH",
        identityEvidence: {
          topologySha256: topology.revision,
          listenerPort: device.consolePort,
          liveSysname: probe.identity.sysname,
          liveSystemMac: observedMac,
        },
        guidance: macMismatch
          ? "Compare the live model, system MAC, and sysname with the registered topology device. Review or resynchronize the .topo file manually; this tool never changes it."
          : "The live model differs from the registered topology model. Review or resynchronize the .topo file manually; this tool never changes it.",
      });
      driftedDeviceIds.add(device.id);
      classifiedObservationPorts.add(device.consolePort);
      continue;
    }
    unverified.push({
      deviceId: device.id,
      deviceName: device.name,
      model: device.model,
      topologyModel: device.model,
      liveModel: probe.identity.model,
      modelComparison,
      declaredPort: device.consolePort,
      observedPort: device.consolePort,
      reason:
        observedMac === null
          ? "system_mac_unavailable"
          : "system_mac_not_unique_or_matching",
      macComparison:
        observedMac === null || declaredMac === null
          ? "unverified"
          : "ambiguous",
      declaredSystemMac: declaredMac,
      observedSystemMac: observedMac,
      observedModel: probe.identity.model,
      sysname: probe.identity.sysname,
      readiness: "unverified",
      identityEvidence: {
        topologySha256: topology.revision,
        listenerPort: device.consolePort,
        liveSysname: probe.identity.sysname,
        liveSystemMac: observedMac,
      },
    });
  }

  for (const [observedPort, probe] of probes) {
    if (
      declaredPorts.has(observedPort) ||
      classifiedObservationPorts.has(observedPort)
    ) {
      continue;
    }
    unverified.push({
      deviceId: null,
      deviceName: null,
      model: null,
      topologyModel: null,
      liveModel: probe.identity?.model ?? null,
      modelComparison: "unverified",
      declaredPort: null,
      observedPort,
      reason:
        probe.identity === null
          ? "identity_probe_failed"
          : "system_mac_not_unique_or_matching",
      readiness: "unverified",
      error: probe.error,
      observedModel: probe.identity?.model ?? null,
      observedSystemMac: normalizeMacAddress(probe.identity?.systemMac),
      sysname: probe.identity?.sysname ?? null,
    });
  }

  const projectIdentity =
    drifted.length > 0
      ? ("mismatch" as const)
      : declaredDevices.length > 0 &&
          matchedDeviceIds.size === declaredDevices.length
        ? ("verified" as const)
        : matchedDeviceIds.size > 0
          ? ("partially_verified" as const)
          : ("unverified" as const);
  return {
    labId,
    source,
    observedAt: observation.observedAt,
    topologyRevision: topology.revision,
    topologySha256: topology.revision,
    projectIdentity,
    observationComplete,
    identitySummary: {
      declaredDevices: declaredDevices.length,
      matched: matched.length,
      drifted: drifted.length,
      offline: offline.length,
      unverified: unverified.length,
      modelComparisons: {
        matched: [...matched, ...drifted, ...unverified].filter(
          (entry) => entry.modelComparison === "matched",
        ).length,
        modelDrift: [...matched, ...drifted, ...unverified].filter(
          (entry) => entry.modelComparison === "model_drift",
        ).length,
        unverified: [...matched, ...drifted, ...unverified].filter(
          (entry) => entry.modelComparison === "unverified",
        ).length,
      },
    },
    candidates: listeners.map((listener) => ({
      port: listener.localPort,
      localAddress: listener.localAddress,
      owningProcess: listener.owningProcess,
      declared: declaredPorts.has(listener.localPort),
    })),
    matched,
    drifted,
    offline,
    unverified,
    limitations: observation.diagnostics,
  };
}

function ipv4AsInteger(value: string): number {
  return value
    .split(".")
    .reduce((total, octet) => (total << 8) + Number(octet), 0) >>> 0;
}

function isWlanApUnicastMac(value: string): boolean {
  const normalized = value.replace(/[^0-9A-Fa-f]/g, "").toUpperCase();
  if (normalized.length !== 12) {
    return false;
  }
  if (normalized === "000000000000" || normalized === "FFFFFFFFFFFF") {
    return false;
  }
  return (Number.parseInt(normalized.slice(0, 2), 16) & 1) === 0;
}

function isLoopbackListenerAddress(value: string): boolean {
  const normalized = value.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    normalized === "::1" ||
    normalized === "localhost" ||
    /^127(?:\.\d{1,3}){3}$/.test(normalized)
  );
}

function runtimeProjection(
  labId: string,
  topology: ParsedTopology,
  observation: ProcessSnapshot,
  source: "elevated_helper" | "windows_process_observation",
) {
  const declaredDevices = topology.devices.filter(
    (device): device is TopologyDevice & { consolePort: number } =>
      device.consolePort !== null,
  );
  const declaredPorts = new Set(
    declaredDevices.map((device) => device.consolePort),
  );
  const relevantListeners = observation.listeners.filter((listener) =>
    declaredPorts.has(listener.localPort),
  );
  const processIds = new Set(
    [...observation.enspProcesses, ...observation.deviceProcesses].map(
      (process) => process.id,
    ),
  );
  const mayMissHigherIntegrityProcesses =
    observation.observerIntegrityLevel === "low" ||
    observation.observerIntegrityLevel === "unknown";
  const running = observation.enspProcesses.length > 0
    ? true
    : mayMissHigherIntegrityProcesses
      ? null
      : false;
  const currentSessionDesktop = observation.explorerSessionIds.includes(
    observation.observerSessionId,
  );
  const deviceStates = declaredDevices.map((device) => {
    const listener = relevantListeners.find(
      (candidate) => candidate.localPort === device.consolePort,
    );
    const listenerOwned =
      listener !== undefined && processIds.has(listener.owningProcess);
    const consolePortReady = listener !== undefined && listenerOwned;
    const readiness =
      consolePortReady
        ? "listener_ready_identity_unverified"
        : listener !== undefined
          ? "listener_unowned"
          : mayMissHigherIntegrityProcesses
            ? "unverified"
            : "offline";
    return {
      deviceId: device.id,
      deviceName: device.name,
      topologyModel: device.model,
      liveModel: null,
      modelComparison: "unverified" as const,
      macComparison: "unverified" as const,
      topologySystemMac: normalizeMacAddress(device.systemMac),
      liveSystemMac: null,
      sysname: null,
      declaredPort: device.consolePort,
      observedPort: listener?.localPort ?? null,
      listenerOwningProcess: listener?.owningProcess ?? null,
      consolePortReady,
      identityReady: false,
      ready: false,
      readiness,
      identityEvidence: {
        topologySha256: topology.revision,
        source: "process_and_listener_only",
        consoleIdentityCommandRequired: true,
      },
    };
  });
  const readyConsolePorts = deviceStates.filter(
    (device) => device.consolePortReady,
  ).length;

  return {
    labId,
    source,
    observedAt: observation.observedAt,
    topologyRevision: topology.revision,
    application: {
      running,
      observationComplete: running !== null,
      processCount: observation.enspProcesses.length,
      processes: observation.enspProcesses,
      interactiveDesktopConfirmed: currentSessionDesktop,
      observerIntegrityLevel: observation.observerIntegrityLevel,
    },
    projectIdentity:
      running === null
        ? ("unknown" as const)
        : running
          ? ("unverified" as const)
          : ("not_running" as const),
    topologySha256: topology.revision,
    identityEvidence: {
      topologySha256: topology.revision,
      listenerPorts: [...declaredPorts].sort((left, right) => left - right),
      liveMacAndSysnameRequireVerifyConsoleMapping: true,
    },
    devices: {
      declaredConsolePorts: [...declaredPorts].sort((left, right) => left - right),
      processSignals: observation.deviceProcesses,
      listenerSignals: relevantListeners,
      readiness:
        declaredDevices.length > 0 &&
        readyConsolePorts === declaredDevices.length
          ? ("console_ports_ready_identity_unverified" as const)
          : readyConsolePorts > 0
            ? ("partially_ready_identity_unverified" as const)
            : ("unverified" as const),
      stateCounts: {
        declared: declaredDevices.length,
        consolePortsReady: readyConsolePorts,
        identityVerified: 0,
      },
      deviceStates,
    },
    limitations: observation.diagnostics,
  };
}

function isDevicePingProbe(
  value: ConsoleInspector,
): value is ConsoleInspector & DevicePingProbe {
  return (
    "pingDevice" in value &&
    typeof (value as Partial<DevicePingProbe>).pingDevice === "function"
  );
}

function isConsolePortIdentityProbe(
  value: unknown,
): value is ConsolePortIdentityProbe {
  return (
    typeof value === "object" &&
    value !== null &&
    "observePortIdentity" in value &&
    typeof (value as Partial<ConsolePortIdentityProbe>).observePortIdentity ===
      "function"
  );
}
