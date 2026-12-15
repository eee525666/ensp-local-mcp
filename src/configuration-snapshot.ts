import { createHash } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { RunningConfigurationSnapshot } from "./console.js";

export interface ConfigurationSnapshotInput {
  planId: string;
  labId: string;
  topologyRevision: string;
  deviceId: string;
  deviceName: string;
  deviceModel: string;
  consolePort: number;
  vlanId: number;
  createdAt: Date;
  snapshot: RunningConfigurationSnapshot;
}

export interface ConfigurationSnapshotResult {
  directory: string;
  configurationPath: string;
  metadataPath: string;
  sha256: string;
  bytes: number;
  createdAt: string;
}

export interface ConfigurationSnapshotWriter {
  write(input: ConfigurationSnapshotInput): Promise<ConfigurationSnapshotResult>;
}

export class FileConfigurationSnapshotWriter implements ConfigurationSnapshotWriter {
  readonly #rootDirectory: string;

  constructor(rootDirectory: string) {
    this.#rootDirectory = resolve(rootDirectory);
  }

  async write(input: ConfigurationSnapshotInput): Promise<ConfigurationSnapshotResult> {
    const directory = resolve(
      this.#rootDirectory,
      safeSegment(input.labId),
      safeSegment(input.deviceName),
    );
    await mkdir(directory, { recursive: true });

    const timestamp = input.createdAt.toISOString().replace(/[:.]/g, "-");
    const baseName = `${timestamp}-vlan-${input.vlanId}-${input.planId}`;
    const configurationPath = resolve(directory, `${baseName}.cfg`);
    const metadataPath = resolve(directory, `${baseName}.json`);
    const configurationBody = input.snapshot.output.endsWith("\n")
      ? input.snapshot.output
      : `${input.snapshot.output}\n`;
    const sha256 = createHash("sha256").update(configurationBody).digest("hex");
    const metadata = {
      schemaVersion: 1,
      planId: input.planId,
      labId: input.labId,
      topologyRevision: input.topologyRevision,
      device: {
        id: input.deviceId,
        name: input.deviceName,
        model: input.deviceModel,
        consolePort: input.consolePort,
      },
      target: {
        vlanId: input.vlanId,
      },
      snapshot: {
        createdAt: input.createdAt.toISOString(),
        command: input.snapshot.command,
        prompt: input.snapshot.prompt,
        sha256,
        bytes: Buffer.byteLength(configurationBody, "utf8"),
      },
    };

    const configurationTempPath = `${configurationPath}.tmp`;
    const metadataTempPath = `${metadataPath}.tmp`;
    try {
      await writeFile(configurationTempPath, configurationBody, "utf8");
      await writeFile(metadataTempPath, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
      await rename(configurationTempPath, configurationPath);
      await rename(metadataTempPath, metadataPath);
    } catch (error) {
      await Promise.all([
        rm(configurationTempPath, { force: true, recursive: true }),
        rm(metadataTempPath, { force: true, recursive: true }),
        rm(configurationPath, { force: true, recursive: true }),
        rm(metadataPath, { force: true, recursive: true }),
      ]);
      throw error;
    }

    return {
      directory,
      configurationPath,
      metadataPath,
      sha256,
      bytes: metadata.snapshot.bytes,
      createdAt: metadata.snapshot.createdAt,
    };
  }
}

function safeSegment(value: string): string {
  const safe = value.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+$/, "_");
  return safe || "_";
}
