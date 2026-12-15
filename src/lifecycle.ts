import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import type { LabConfig, ServerConfig } from "./config.js";
import { findLab } from "./config.js";
import { AppError } from "./errors.js";
import { resolveRegisteredScriptPath } from "./lab-paths.js";
import type { ProcessSnapshot, RuntimeObserver } from "./runtime.js";
import { resolveLabTopologyPath } from "./topology.js";

const execFileAsync = promisify(execFile);

export type OperationStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "partially_ready"
  | "timed_out"
  | "failed";

export interface HelperOperation {
  id: string;
  kind: "open_lab" | "start_lab";
  labId: string;
  status: OperationStatus;
  createdAt: string;
  updatedAt: string;
  progress: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
}

interface ActiveLab {
  labId: string;
  revision: string;
  consolePorts: number[];
}

async function runPowerShell(scriptPath: string, args: string[], timeoutMs: number): Promise<string> {
  try {
    const result = await execFileAsync(
      "powershell.exe",
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        ...args,
      ],
      {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        encoding: "utf8",
      },
    );
    return result.stdout;
  } catch (error) {
    const stderr =
      error && typeof error === "object" && "stderr" in error
        ? String(error.stderr).slice(0, 4000)
        : "";
    const stdout =
      error && typeof error === "object" && "stdout" in error
        ? String(error.stdout).slice(0, 1000)
        : "";
    throw new AppError(
      "LIFECYCLE_NOT_SAFE",
      "The fixed eNSP lifecycle script failed.",
      {
        scriptPath,
        stderr,
        stdout,
        reason: error instanceof Error ? error.message : String(error),
      },
      { cause: error },
    );
  }
}

export class LifecycleManager {
  readonly #config: ServerConfig;
  readonly #serviceRoot: string;
  readonly #configDirectory: string;
  readonly #runtimeObserver: RuntimeObserver;
  readonly #operations = new Map<string, HelperOperation>();
  #activeOperationId: string | null = null;
  #activeLab: ActiveLab | null = null;

  constructor(
    config: ServerConfig,
    serviceRoot: string,
    runtimeObserver: RuntimeObserver,
    configDirectory: string = resolve(serviceRoot, "config"),
  ) {
    this.#config = config;
    this.#serviceRoot = serviceRoot;
    this.#configDirectory = configDirectory;
    this.#runtimeObserver = runtimeObserver;
  }

  async observeRuntime(): Promise<ProcessSnapshot> {
    return this.#runtimeObserver.observe();
  }

  getOperation(operationId: string): HelperOperation {
    const operation = this.#operations.get(operationId);
    if (!operation) {
      throw new AppError("OPERATION_NOT_FOUND", `Unknown operation: ${operationId}`, {
        operationId,
      });
    }
    return structuredClone(operation);
  }

  async beginOpen(labId: string): Promise<HelperOperation> {
    this.#assertOperationSlot();
    const lab = findLab(this.#config, labId);
    if (!lab.capabilities.lifecycle) {
      throw new AppError("LIFECYCLE_NOT_SAFE", `Lifecycle actions are disabled for ${lab.id}.`);
    }
    await this.#assertNoRunningClient();
    const topologyPath = await resolveLabTopologyPath(lab);
    const metadata = await this.#topologyMetadataFor(lab);
    const operation = this.#createOperation("open_lab", labId);
    void this.#runOpen(operation, lab, topologyPath, metadata);
    return structuredClone(operation);
  }

  async beginStart(labId: string): Promise<HelperOperation> {
    this.#assertOperationSlot();
    const lab = findLab(this.#config, labId);
    if (!lab.capabilities.lifecycle) {
      throw new AppError("LIFECYCLE_NOT_SAFE", `Lifecycle actions are disabled for ${lab.id}.`);
    }
    if (this.#activeLab?.labId !== lab.id) {
      throw new AppError(
        "LIFECYCLE_NOT_SAFE",
        "start_lab is only allowed for a lab opened by the current helper process.",
        { labId: lab.id, activeLab: this.#activeLab },
      );
    }
    const operation = this.#createOperation("start_lab", labId);
    void this.#runStart(operation, lab);
    return structuredClone(operation);
  }

  async shutdown(): Promise<void> {
    if (this.#activeOperationId) {
      throw new AppError("HELPER_BUSY", "A helper operation is still running.", {
        operationId: this.#activeOperationId,
      });
    }
  }

  #assertOperationSlot(): void {
    if (this.#activeOperationId) {
      throw new AppError("HELPER_BUSY", "Another lifecycle operation is already running.", {
        operationId: this.#activeOperationId,
      });
    }
  }

  async #assertNoRunningClient(): Promise<void> {
    const snapshot = await this.#runtimeObserver.observe();
    if (snapshot.enspProcesses.length > 0) {
      throw new AppError(
        "LIFECYCLE_NOT_SAFE",
        "eNSP is already running. The helper will not replace or open a second lab.",
      );
    }
  }

  #createOperation(kind: HelperOperation["kind"], labId: string): HelperOperation {
    const now = new Date().toISOString();
    const operation: HelperOperation = {
      id: randomUUID(),
      kind,
      labId,
      status: "queued",
      createdAt: now,
      updatedAt: now,
      progress: {},
    };
    this.#operations.set(operation.id, operation);
    this.#activeOperationId = operation.id;
    this.#pruneOperations();
    return operation;
  }

  #updateOperation(
    operation: HelperOperation,
    updates: Partial<Pick<HelperOperation, "status" | "progress" | "result" | "error">>,
  ): void {
    Object.assign(operation, updates, { updatedAt: new Date().toISOString() });
  }

  #finishOperation(operation: HelperOperation): void {
    this.#activeOperationId = null;
  }

  #pruneOperations(): void {
    while (this.#operations.size > 50) {
      const oldest = this.#operations.keys().next().value as string | undefined;
      if (!oldest) {
        return;
      }
      this.#operations.delete(oldest);
    }
  }

  async #topologyMetadataFor(
    lab: LabConfig,
  ): Promise<{ revision: string; consolePorts: number[] }> {
    const { loadTopology } = await import("./topology.js");
    const topology = await loadTopology(lab);
    return {
      revision: topology.revision,
      consolePorts: [
        ...new Set(
          topology.devices
            .map((device) => device.consolePort)
            .filter((port): port is number => port !== null),
        ),
      ].sort((left, right) => left - right),
    };
  }

  async #runOpen(
    operation: HelperOperation,
    lab: LabConfig,
    topologyPath: string,
    metadata: { revision: string; consolePorts: number[] },
  ): Promise<void> {
    const outputDirectory = resolve(this.#serviceRoot, "var", "helper", "operations");
    const outputPath = resolve(outputDirectory, `${operation.id}-open.json`);
    this.#updateOperation(operation, {
      status: "running",
      progress: { phase: "opening_registered_topology", topologyPath },
    });
    try {
      await mkdir(outputDirectory, { recursive: true });
      const openScript = await resolveRegisteredScriptPath(
        lab,
        {
          serviceRoot: this.#serviceRoot,
          configDirectory: this.#configDirectory,
        },
        lab.automation.openScript,
      );
      await runPowerShell(
        openScript,
        [
          "-TopologyPath",
          topologyPath,
          "-OutputPath",
          outputPath,
          "-SkipDeviceStart",
        ],
        60_000,
      );
      const scriptText = (await readFile(outputPath, "utf8")).replace(/^\uFEFF/, "");
      const scriptOutput = JSON.parse(scriptText) as Record<string, unknown>;
      const snapshot = await this.#runtimeObserver.observe();
      if (snapshot.enspProcesses.length !== 1 || !scriptOutput.OpenDialog) {
        throw new AppError(
          "LIFECYCLE_NOT_SAFE",
          "eNSP did not provide enough evidence that the registered topology was opened.",
          {
            processCount: snapshot.enspProcesses.length,
            openDialogObserved: Boolean(scriptOutput.OpenDialog),
          },
        );
      }
      this.#activeLab = {
        labId: lab.id,
        revision: metadata.revision,
        consolePorts: metadata.consolePorts,
      };
      this.#updateOperation(operation, {
        status: "succeeded",
        progress: { phase: "opened" },
        result: {
          labId: lab.id,
          projectIdentity: "requested_by_helper_unverified",
          topologyRevision: this.#activeLab.revision,
          revisionSource: "computed_before_open",
          clientPids: snapshot.enspProcesses.map((process) => process.id),
          topologyPath,
          openScriptPath: openScript,
          evidencePath: outputPath,
        },
      });
    } catch (error) {
      const appError = error instanceof AppError
        ? error
        : new AppError(
            "LIFECYCLE_NOT_SAFE",
            "Opening the lab failed.",
            {
              reason: error instanceof Error ? error.message : String(error),
            },
            { cause: error },
          );
      this.#updateOperation(operation, {
        status: "failed",
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      });
    } finally {
      this.#finishOperation(operation);
    }
  }

  async #runStart(
    operation: HelperOperation,
    lab: LabConfig,
  ): Promise<void> {
    this.#updateOperation(operation, {
      status: "running",
      progress: { phase: "sending_start_all" },
    });
    try {
      const initial = await this.#runtimeObserver.observe();
      const declaredPorts = this.#activeLab?.consolePorts ?? [];
      const initiallyListening = this.#listeningDeclaredPorts(initial, declaredPorts);
      if (declaredPorts.length > 0 && initiallyListening.length === declaredPorts.length) {
        this.#updateOperation(operation, {
          status: "succeeded",
          progress: { phase: "already_ready" },
          result: this.#readinessResult(lab.id, initial, declaredPorts),
        });
        return;
      }

      const outputDirectory = resolve(this.#serviceRoot, "var", "helper", "operations");
      const commandOutputPath = resolve(outputDirectory, `${operation.id}-start.json`);
      await mkdir(outputDirectory, { recursive: true });
      const startScript = await resolveRegisteredScriptPath(
        lab,
        {
          serviceRoot: this.#serviceRoot,
          configDirectory: this.#configDirectory,
        },
        lab.automation.startAllScript,
      );
      const startArgs =
        lab.automation.startMethod === "button"
          ? (() => {
              const button = lab.automation.startButton;
              if (!button) {
                throw new AppError(
                  "LIFECYCLE_NOT_SAFE",
                  "Button-based start automation requires a validated startButton configuration.",
                  { labId: lab.id },
                );
              }
              return [
                "-ExpectedWindowWidth",
                String(button.expectedWindowWidth),
                "-ExpectedWindowHeight",
                String(button.expectedWindowHeight),
                "-OffsetX",
                String(button.offsetX),
                "-OffsetY",
                String(button.offsetY),
                "-OutputPath",
                commandOutputPath,
              ];
            })()
          : [
              "-CommandId",
              "32801",
              "-OutputPath",
              commandOutputPath,
            ];
      await runPowerShell(
        startScript,
        startArgs,
        10_000,
      );

      this.#updateOperation(operation, {
        status: "running",
        progress: {
          phase: "waiting_for_readiness",
          consolePortsExpected: declaredPorts.length,
          startScriptPath: startScript,
          commandEvidencePath: commandOutputPath,
        },
      });
      const deadline = Date.now() + this.#config.helper.operationTimeoutMs;
      let snapshot = await this.#runtimeObserver.observe();
      let listening = this.#listeningDeclaredPorts(snapshot, declaredPorts);
      while (
        Date.now() < deadline &&
        (declaredPorts.length === 0 || listening.length < declaredPorts.length)
      ) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 1_500));
        snapshot = await this.#runtimeObserver.observe();
        listening = this.#listeningDeclaredPorts(snapshot, declaredPorts);
        this.#updateOperation(operation, {
          status: "running",
          progress: {
            phase: "waiting_for_readiness",
            consolePortsListening: listening.length,
            consolePortsExpected: declaredPorts.length,
            deviceProcesses: snapshot.deviceProcesses.length,
          },
        });
      }

      const result = this.#readinessResult(lab.id, snapshot, declaredPorts);
      Object.assign(result, { startScriptPath: startScript });
      if (declaredPorts.length > 0 && listening.length === declaredPorts.length) {
        this.#updateOperation(operation, {
          status: "succeeded",
          progress: { phase: "ready" },
          result,
        });
      } else if (listening.length > 0 || snapshot.deviceProcesses.length > 0) {
        this.#updateOperation(operation, {
          status: "partially_ready",
          progress: { phase: "readiness_timeout" },
          result,
        });
      } else {
        this.#updateOperation(operation, {
          status: "timed_out",
          progress: { phase: "readiness_timeout" },
          result,
        });
      }
    } catch (error) {
      const appError = error instanceof AppError
        ? error
        : new AppError("LIFECYCLE_NOT_SAFE", "Starting the lab failed.", {}, { cause: error });
      this.#updateOperation(operation, {
        status: "failed",
        error: {
          code: appError.code,
          message: appError.message,
          details: appError.details,
        },
      });
    } finally {
      this.#finishOperation(operation);
    }
  }

  #listeningDeclaredPorts(snapshot: ProcessSnapshot, declaredPorts: number[]): number[] {
    const listening = new Set(snapshot.listeners.map((listener) => listener.localPort));
    return declaredPorts.filter((port) => listening.has(port));
  }

  #readinessResult(
    labId: string,
    snapshot: ProcessSnapshot,
    declaredPorts: number[],
  ): Record<string, unknown> {
    const listening = this.#listeningDeclaredPorts(snapshot, declaredPorts);
    return {
      labId,
      projectIdentity: "requested_by_helper_unverified",
      consolePortsExpected: declaredPorts,
      consolePortsListening: listening,
      deviceProcessCount: snapshot.deviceProcesses.length,
      readiness:
        declaredPorts.length > 0 && listening.length === declaredPorts.length
          ? "console_ports_ready"
          : listening.length > 0
            ? "partially_ready"
            : "unverified",
    };
  }
}
