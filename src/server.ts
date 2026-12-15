import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { LoadedConfig, ServerConfig } from "./config.js";
import { createApp, toolDefinitions } from "./app.js";
import type { AppError } from "./errors.js";
import { asAppError } from "./errors.js";
import type { Logger } from "./logger.js";

function asToolResult(value: unknown): CallToolResult {
  const structured = value as Record<string, unknown>;
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
    structuredContent: structured,
  };
}

function asToolError(error: AppError): CallToolResult {
  const value = {
    error: {
      code: error.code,
      message: error.message,
      details: error.details,
    },
  };
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
    structuredContent: value,
  };
}

export function createMcpServer(
  loaded: Pick<LoadedConfig, "config">,
  logger: Logger,
): McpServer {
  const { callTool } = createApp(loaded);
  const server = new McpServer(
    {
      name: "ensp-local-mcp",
      version: "0.1.0",
    },
    {
      capabilities: {
        tools: {},
      },
      instructions:
        "Use list_labs first. Topology results describe saved eNSP designs and do not prove " +
        "live device state. Configuration writes require plan_change immediately followed by " +
        "apply_change with the returned single-use planId; never invent or reuse a planId.",
    },
  );

  for (const definition of toolDefinitions) {
    server.registerTool(
      definition.name,
      {
        description: definition.description,
        inputSchema: definition.inputSchema,
      },
      async (input: unknown) => {
        const startedAt = Date.now();
        try {
          const result = await callTool(definition.name, input);
          logger.info("tool_call", {
            tool: definition.name,
            durationMs: Date.now() - startedAt,
            ok: true,
          });
          return asToolResult(result);
        } catch (error) {
          const appError = asAppError(error);
          logger.error("tool_error", {
            tool: definition.name,
            code: appError.code,
            durationMs: Date.now() - startedAt,
          });
          return asToolError(appError);
        }
      },
    );
  }

  return server;
}

export function summarizeConfig(config: ServerConfig): Record<string, unknown> {
  return {
    labs: config.labs.map((lab) => ({
      id: lab.id,
      offline: lab.capabilities.offline,
      liveRead: lab.capabilities.liveRead,
      processObservation: lab.capabilities.processObservation,
      lifecycle: lab.capabilities.lifecycle,
      configuration: lab.capabilities.configuration,
    })),
  };
}
