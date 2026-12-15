import { appendFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

export interface Logger {
  info(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
}

function serializeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return { name: error.name, message: error.message };
  }
  return { message: String(error) };
}

export function createLogger(serviceRoot: string, logDirectory: string): Logger {
  const directory = resolve(serviceRoot, logDirectory);
  const logPath = resolve(directory, "ensp-mcp.jsonl");
  let ready: Promise<unknown> | undefined;

  function write(level: "info" | "error", event: string, data: Record<string, unknown>): void {
    const record = {
      timestamp: new Date().toISOString(),
      level,
      event,
      ...data,
    };

    ready ??= mkdir(directory, { recursive: true });
    void ready
      .then(() => appendFile(logPath, `${JSON.stringify(record)}\n`, "utf8"))
      .catch((error: unknown) => {
        if (process.env.ENSP_MCP_DEBUG === "1") {
          process.stderr.write(
            `${JSON.stringify({ ...record, logWriteError: serializeError(error) })}\n`,
          );
        }
      });
  }

  return {
    info(event, data = {}) {
      write("info", event, data);
    },
    error(event, data = {}) {
      write("error", event, data);
    },
  };
}
