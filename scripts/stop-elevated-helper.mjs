import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, defaultConfigPath } from "../dist/src/config.js";
import { NamedPipeHelperClient } from "../dist/src/helper-client.js";

const serviceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const loaded = await loadConfig(defaultConfigPath(serviceRoot));
const client = new NamedPipeHelperClient(serviceRoot, loaded.config.helper);
const result = await client.call("shutdown");
process.stdout.write(`${JSON.stringify(result)}\n`);
