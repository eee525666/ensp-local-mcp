import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import {
  FileConfigurationTransactionJournal,
  type ConfigurationTransactionRecord,
} from "../src/configuration-journal.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    });
  }
});

function record(): ConfigurationTransactionRecord {
  return {
    schemaVersion: 1,
    planId: "11111111-1111-4111-8111-111111111111",
    kind: "create_vlan",
    labId: "campus-lifecycle-test",
    topologyRevision: "a".repeat(64),
    device: {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Aggregation01",
      model: "S5700",
      consolePort: 2000,
    },
    change: {
      kind: "create_vlan",
      vlanId: 999,
      description: "MCP-TEST",
    },
    status: "running",
    currentStage: "precheck",
    stages: [
      {
        stage: "precheck",
        status: "running",
        observedAt: "2026-12-05T00:00:00.000Z",
      },
    ],
    snapshot: null,
    error: null,
    startedAt: "2026-12-05T00:00:00.000Z",
    updatedAt: "2026-12-05T00:00:00.000Z",
    completedAt: null,
  };
}

describe("configuration transaction journal", () => {
  test("atomically records and replaces a plan journal", async () => {
    const root = await mkdtemp(join(process.cwd(), ".test-journal-"));
    temporaryDirectories.push(root);
    const writer = new FileConfigurationTransactionJournal(root);
    const running = record();
    const path = await writer.write(running);

    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), running);
    const committed: ConfigurationTransactionRecord = {
      ...running,
      status: "committed",
      currentStage: null,
      completedAt: "2026-12-05T00:01:00.000Z",
      updatedAt: "2026-12-05T00:01:00.000Z",
    };
    await writer.write(committed);
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), committed);
    const entries = await readdir(root, { recursive: true });
    assert.equal(entries.some((entry) => entry.endsWith(".tmp")), false);
  });

  test("cleans a failed journal write without touching the prior record", async () => {
    const root = await mkdtemp(join(process.cwd(), ".test-journal-"));
    temporaryDirectories.push(root);
    const writer = new FileConfigurationTransactionJournal(root);
    const running = record();
    await writer.write(running);
    await mkdir(join(root, `${running.planId}.json.tmp`), { recursive: true });

    await assert.rejects(() => writer.write(running));
    assert.deepEqual(JSON.parse(await readFile(join(root, `${running.planId}.json`), "utf8")), running);
    const entries = await readdir(root, { recursive: true });
    assert.equal(entries.some((entry) => entry.endsWith(".tmp")), false);
  });
});
