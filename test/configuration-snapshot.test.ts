import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, describe, test } from "node:test";
import { FileConfigurationSnapshotWriter } from "../src/configuration-snapshot.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

function snapshotInput() {
  return {
    planId: "11111111-1111-4111-8111-111111111111",
    labId: "campus-lifecycle-test",
    topologyRevision: "a".repeat(64),
    deviceId: "22222222-2222-4222-8222-222222222222",
    deviceName: "Aggregation01",
    deviceModel: "S5700",
    consolePort: 2000,
    vlanId: 999,
    createdAt: new Date("2026-12-04T00:00:00.000Z"),
    snapshot: {
      command: "display current-configuration",
      prompt: "<Huawei>",
      output: "#\nvlan 1\n#\n",
    },
  };
}

describe("configuration snapshot files", () => {
  test("writes a digest-addressed configuration without temporary files", async () => {
    const root = await mkdtemp(join(process.cwd(), ".test-snapshot-"));
    temporaryDirectories.push(root);
    const writer = new FileConfigurationSnapshotWriter(root);
    const result = await writer.write(snapshotInput());

    assert.match(result.configurationPath, /\.cfg$/);
    assert.equal(
      result.sha256,
      createHash("sha256").update("#\nvlan 1\n#\n").digest("hex"),
    );
    assert.equal(await readFile(result.configurationPath, "utf8"), "#\nvlan 1\n#\n");
    const entries = await readdir(root, { recursive: true });
    assert.equal(entries.some((entry) => entry.endsWith(".tmp")), false);
  });

  test("cleans temporary paths when publication fails", async () => {
    const root = await mkdtemp(join(process.cwd(), ".test-snapshot-"));
    temporaryDirectories.push(root);
    const writer = new FileConfigurationSnapshotWriter(root);
    const input = snapshotInput();
    const directory = resolve(
      root,
      input.labId,
      input.deviceName,
    );
    const timestamp = input.createdAt.toISOString().replace(/[:.]/g, "-");
    const baseName = `${timestamp}-vlan-${input.vlanId}-${input.planId}`;
    await mkdir(join(directory, `${baseName}.json.tmp`), { recursive: true });

    await assert.rejects(() => writer.write(input));
    const entries = await readdir(root, { recursive: true });
    assert.equal(entries.some((entry) => entry.endsWith(".tmp")), false);
    assert.equal(entries.some((entry) => entry.endsWith(".cfg")), false);
    assert.equal(entries.some((entry) => entry.endsWith(".json")), false);
  });
});
