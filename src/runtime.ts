import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { AppError } from "./errors.js";
import {
  windowsPowerShellExecutable,
  withWindowsRuntimeEnvironment,
} from "./runtime-environment.js";

const execFileAsync = promisify(execFile);

const processRecordSchema = z.object({
  id: z.number().int().positive(),
  processName: z.string(),
  sessionId: z.number().int().nonnegative(),
  startTime: z.string().nullable(),
  mainWindowTitle: z.string(),
  responding: z.boolean().nullable(),
});

const listenerSchema = z.object({
  localAddress: z.string(),
  localPort: z.number().int().min(0).max(65535),
  owningProcess: z.number().int().positive(),
});

export const processSnapshotSchema = z
  .object({
    schemaVersion: z.literal(1),
    observedAt: z.string().datetime(),
    platform: z.literal("windows"),
    observerSessionId: z.number().int().nonnegative(),
    observerIntegrityLevel: z.enum(["low", "medium", "high", "system", "unknown"]),
    explorerSessionIds: z.array(z.number().int().nonnegative()),
    enspProcesses: z.array(processRecordSchema),
    deviceProcesses: z.array(processRecordSchema),
    listeners: z.array(listenerSchema),
    diagnostics: z.array(z.string()),
  })
  .strict();

export type ProcessSnapshot = z.infer<typeof processSnapshotSchema>;

export interface RuntimeObserver {
  observe(): Promise<ProcessSnapshot>;
}

export class WindowsRuntimeObserver implements RuntimeObserver {
  readonly #scriptPath: string;
  readonly #environment: NodeJS.ProcessEnv;

  constructor(
    scriptPath: string,
    environment: NodeJS.ProcessEnv = process.env,
  ) {
    this.#scriptPath = scriptPath;
    this.#environment = environment;
  }

  async observe(): Promise<ProcessSnapshot> {
    if (process.platform !== "win32") {
      throw new AppError(
        "INVALID_ARGUMENT",
        "Process observation is currently implemented only on Windows.",
      );
    }

    let stdout: string;
    try {
      const environment = withWindowsRuntimeEnvironment(this.#environment);
      const result = await execFileAsync(
        windowsPowerShellExecutable(environment),
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          this.#scriptPath,
        ],
        {
          windowsHide: true,
          timeout: 10_000,
          maxBuffer: 2 * 1024 * 1024,
          encoding: "utf8",
          env: environment,
        },
      );
      stdout = result.stdout;
    } catch (error) {
      throw new AppError(
        "INTERNAL_ERROR",
        "Could not read the local Windows process snapshot.",
        { scriptPath: this.#scriptPath },
        { cause: error },
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout) as unknown;
    } catch (error) {
      throw new AppError(
        "INTERNAL_ERROR",
        "Windows process observation returned invalid JSON.",
        {},
        { cause: error },
      );
    }

    const snapshot = processSnapshotSchema.safeParse(parsed);
    if (!snapshot.success) {
      throw new AppError("INTERNAL_ERROR", "Windows process observation was malformed.", {
        issues: snapshot.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      });
    }
    return snapshot.data;
  }
}
