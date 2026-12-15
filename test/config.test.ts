import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, test } from "node:test";
import { loadConfig } from "../src/config.js";
import { AppError } from "../src/errors.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

async function writeConfig(
  snapshots?: { directory: string },
  transactions?: { directory: string },
): Promise<string> {
  const serviceRoot = await mkdtemp(join(process.cwd(), ".test-config-"));
  temporaryDirectories.push(serviceRoot);
  const configDirectory = join(serviceRoot, "config");
  await mkdir(configDirectory, { recursive: true });
  const configPath = join(configDirectory, "labs.json");
  await writeFile(
    configPath,
    JSON.stringify({
      labs: [
        {
          id: "test",
          displayName: "Test",
          root: serviceRoot,
          topologyPath: "test.topo",
        },
      ],
      ...(snapshots ? { snapshots } : {}),
      ...(transactions ? { transactions } : {}),
    }),
    "utf8",
  );
  return configPath;
}

describe("server configuration", () => {
  test("resolves the default snapshot directory inside the service root", async () => {
    const configPath = await writeConfig();
    const loaded = await loadConfig(configPath);
    assert.equal(
      loaded.config.snapshots.directory,
      resolve(dirname(configPath), "..", "var", "snapshots"),
    );
    assert.equal(
      loaded.config.transactions.directory,
      resolve(dirname(configPath), "..", "var", "transactions"),
    );
  });

  test("resolves lab and source topology paths from the config directory", async () => {
    const serviceRoot = await mkdtemp(join(process.cwd(), ".test-config-"));
    temporaryDirectories.push(serviceRoot);
    const configDirectory = join(serviceRoot, "config");
    await mkdir(configDirectory, { recursive: true });
    const configPath = join(configDirectory, "labs.json");
    await writeFile(
      configPath,
      JSON.stringify({
        labs: [
          {
            id: "relative",
            displayName: "Relative paths",
            root: "..\\lab-root",
            topologyPath: "topology\\copy.topo",
            sourceTopologyPath: "..\\source\\original.topo",
          },
        ],
      }),
      "utf8",
    );

    const loaded = await loadConfig(configPath);
    const lab = loaded.config.labs[0];
    assert.ok(lab);
    assert.equal(loaded.configPath, resolve(configPath));
    assert.equal(lab.root, resolve(serviceRoot, "lab-root"));
    assert.equal(
      lab.sourceTopologyPath,
      resolve(serviceRoot, "source", "original.topo"),
    );
  });

  test("rejects a snapshot directory outside the service root", async () => {
    const configPath = await writeConfig({ directory: "..\\outside-snapshots" });
    await assert.rejects(
      () => loadConfig(configPath),
      (error: unknown) =>
        error instanceof AppError && error.code === "CONFIG_INVALID",
    );
  });

  test("rejects a transaction directory outside the service root", async () => {
    const configPath = await writeConfig(undefined, {
      directory: "..\\outside-transactions",
    });
    await assert.rejects(
      () => loadConfig(configPath),
      (error: unknown) =>
        error instanceof AppError && error.code === "CONFIG_INVALID",
    );
  });
});
