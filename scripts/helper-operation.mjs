import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, writeFile } from "node:fs/promises";
import { loadConfig, defaultConfigPath } from "../dist/src/config.js";
import { NamedPipeHelperClient } from "../dist/src/helper-client.js";

const operationId = process.argv[2];
if (!operationId) {
  throw new Error("Usage: node scripts/helper-operation.mjs <operation-id>");
}
const serviceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const loaded = await loadConfig(defaultConfigPath(serviceRoot));
const client = new NamedPipeHelperClient(serviceRoot, loaded.config.helper);
const operation = await client.call("get_operation", { operationId });
const output = `${JSON.stringify(operation, null, 2)}\n`;
const evidenceDirectory = resolve(serviceRoot, "var/runtime/operations");
await mkdir(evidenceDirectory, { recursive: true });
await writeFile(resolve(evidenceDirectory, `${operationId}.json`), output, "utf8");
process.stdout.write(output);
