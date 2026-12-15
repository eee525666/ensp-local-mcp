import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { defaultConfigPath, loadConfig } from "./config.js";
import { asAppError } from "./errors.js";
import { createLogger } from "./logger.js";
import { createMcpServer } from "./server.js";

const serviceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

async function main(): Promise<void> {
  const configPath = defaultConfigPath(serviceRoot);
  const loaded = await loadConfig(configPath);
  const logger = createLogger(serviceRoot, loaded.config.logging.directory);
  const server = createMcpServer(loaded, logger);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logger.info("server_started", {
    configPath,
    labCount: loaded.config.labs.length,
  });
}

main().catch((error: unknown) => {
  const appError = asAppError(error);
  process.stderr.write(
    `${JSON.stringify({
      level: "error",
      event: "server_start_failed",
      code: appError.code,
      message: appError.message,
      details: appError.details,
    })}\n`,
  );
  process.exitCode = 1;
});
