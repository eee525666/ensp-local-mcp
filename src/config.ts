import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { z } from "zod";
import { AppError } from "./errors.js";

const capabilitiesSchema = z
  .object({
    offline: z.boolean().default(true),
    liveRead: z.boolean().default(false),
    processObservation: z.boolean().default(false),
    lifecycle: z.boolean().default(false),
    configuration: z.boolean().default(false),
  })
  .strict();

const limitsSchema = z
  .object({
    maxTopologyBytes: z.number().int().positive().max(64 * 1024 * 1024).default(8 * 1024 * 1024),
  })
  .strict();

const automationSchema = z
  .object({
    openScript: z.string().min(1).default("campus\\open-and-start.ps1"),
    startAllScript: z.string().min(1).default("send-command.ps1"),
    startMethod: z.enum(["wm_command", "button"]).default("wm_command"),
    startButton: z
      .object({
        expectedWindowWidth: z.number().int().positive(),
        expectedWindowHeight: z.number().int().positive(),
        offsetX: z.number().int().nonnegative(),
        offsetY: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
  })
  .strict();

const labSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9][a-z0-9_-]*$/, "Use lowercase letters, digits, hyphens, and underscores."),
    displayName: z.string().min(1).max(200),
    root: z.string().min(1),
    topologyPath: z.string().min(1),
    sourceTopologyPath: z.string().min(1).optional(),
    enspExecutable: z.string().min(1).optional(),
    automation: automationSchema.default({
      openScript: "campus\\open-and-start.ps1",
      startAllScript: "send-command.ps1",
      startMethod: "wm_command",
    }),
    limits: limitsSchema.default({ maxTopologyBytes: 8 * 1024 * 1024 }),
    capabilities: capabilitiesSchema.default({
      offline: true,
      liveRead: false,
      processObservation: false,
      lifecycle: false,
      configuration: false,
    }),
  })
  .strict();

const configSchema = z
  .object({
    labs: z.array(labSchema).min(1),
    logging: z
      .object({
        directory: z.string().min(1).default("var\\logs"),
      })
      .strict()
      .default({ directory: "var\\logs" }),
    snapshots: z
      .object({
        directory: z.string().min(1).default("var\\snapshots"),
      })
      .strict()
      .default({ directory: "var\\snapshots" }),
    transactions: z
      .object({
        directory: z.string().min(1).default("var\\transactions"),
      })
      .strict()
      .default({ directory: "var\\transactions" }),
    helper: z
      .object({
        pipeName: z.string().min(1).default("ensp-local-mcp-v1"),
        tcpPort: z.number().int().min(1024).max(65535).default(65521),
        tokenPath: z.string().min(1).default("var\\helper-token.txt"),
        operationTimeoutMs: z
          .number()
          .int()
          .positive()
          .max(10 * 60 * 1000)
          .default(120_000),
      })
      .strict()
      .default({
        pipeName: "ensp-local-mcp-v1",
        tcpPort: 65521,
        tokenPath: "var\\helper-token.txt",
        operationTimeoutMs: 120_000,
      }),
  })
  .strict()
  .superRefine((value, context) => {
    const ids = new Set<string>();
    for (const [index, lab] of value.labs.entries()) {
      if (ids.has(lab.id)) {
        context.addIssue({
          code: "custom",
          path: ["labs", index, "id"],
          message: `Duplicate lab id: ${lab.id}`,
        });
      }
      ids.add(lab.id);
      if (
        lab.capabilities.configuration &&
        (!lab.capabilities.liveRead || !lab.capabilities.lifecycle)
      ) {
        context.addIssue({
          code: "custom",
          path: ["labs", index, "capabilities", "configuration"],
          message:
            "Configuration writes require liveRead and lifecycle capabilities for the same lab.",
        });
      }
    }
  });

export type LabConfig = z.infer<typeof labSchema>;
export type ServerConfig = z.infer<typeof configSchema>;

export interface LoadedConfig {
  config: ServerConfig;
  configPath: string;
}

export function defaultConfigPath(serviceRoot: string): string {
  const configured = process.env.ENSP_MCP_CONFIG;
  return resolve(serviceRoot, configured && configured.length > 0 ? configured : "config/labs.json");
}

export async function loadConfig(configPath: string): Promise<LoadedConfig> {
  const resolvedConfigPath = resolve(configPath);
  let source: string;
  try {
    source = await readFile(resolvedConfigPath, "utf8");
  } catch (error) {
    throw new AppError(
      "CONFIG_INVALID",
      `Cannot read MCP configuration: ${resolvedConfigPath}`,
      { configPath: resolvedConfigPath },
      { cause: error },
    );
  }

  let raw: unknown;
  try {
    raw = JSON.parse(source) as unknown;
  } catch (error) {
    throw new AppError(
      "CONFIG_INVALID",
      "MCP configuration is not valid JSON.",
      { configPath: resolvedConfigPath },
      { cause: error },
    );
  }

  const parsed = configSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("CONFIG_INVALID", "MCP configuration failed validation.", {
      configPath: resolvedConfigPath,
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
  }

  const configDirectory = dirname(resolvedConfigPath);
  const serviceDirectory = resolve(configDirectory, "..");
  const snapshotDirectory = resolveServiceChildDirectory(
    serviceDirectory,
    parsed.data.snapshots.directory,
    "snapshot",
    resolvedConfigPath,
  );
  const transactionDirectory = resolveServiceChildDirectory(
    serviceDirectory,
    parsed.data.transactions.directory,
    "transaction",
    resolvedConfigPath,
  );
  const normalized: ServerConfig = {
    ...parsed.data,
    snapshots: {
      directory: snapshotDirectory,
    },
    transactions: {
      directory: transactionDirectory,
    },
    labs: parsed.data.labs.map((lab) => {
      const root = isAbsolute(lab.root)
        ? resolve(lab.root)
        : resolve(configDirectory, lab.root);
      return {
        ...lab,
        root,
        ...(lab.sourceTopologyPath === undefined
          ? {}
          : {
              sourceTopologyPath: isAbsolute(lab.sourceTopologyPath)
                ? resolve(lab.sourceTopologyPath)
                : resolve(root, lab.sourceTopologyPath),
            }),
      };
    }),
  };

  return { config: normalized, configPath: resolvedConfigPath };
}

function resolveServiceChildDirectory(
  serviceDirectory: string,
  configuredDirectory: string,
  label: string,
  configPath: string,
): string {
  const resolvedDirectory = isAbsolute(configuredDirectory)
    ? resolve(configuredDirectory)
    : resolve(serviceDirectory, configuredDirectory);
  const childPath = relative(serviceDirectory, resolvedDirectory);
  if (
    childPath.length === 0 ||
    isAbsolute(childPath) ||
    childPath === ".." ||
    childPath.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)
  ) {
    throw new AppError(
      "CONFIG_INVALID",
      `The ${label} directory must be a child of the MCP service directory.`,
      {
        configPath,
        serviceDirectory,
        directory: resolvedDirectory,
      },
    );
  }
  return resolvedDirectory;
}

export function findLab(config: ServerConfig, labId: string): LabConfig {
  const lab = config.labs.find((candidate) => candidate.id === labId);
  if (!lab) {
    throw new AppError("LAB_NOT_FOUND", `Unknown lab id: ${labId}`, {
      labId,
      availableLabIds: config.labs.map((candidate) => candidate.id),
    });
  }
  return lab;
}
