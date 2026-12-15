import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, defaultConfigPath } from "../dist/src/config.js";
import { NamedPipeHelperClient } from "../dist/src/helper-client.js";

const serviceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const loaded = await loadConfig(defaultConfigPath(serviceRoot));
const client = new NamedPipeHelperClient(serviceRoot, loaded.config.helper);
const result = await client.call("start_lab", {
  labId: process.argv[2] ?? "campus-lifecycle-test",
});
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
