import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { z } from "zod";
import { encodePowerShellWorkerJson } from "./endpoint.js";
import { AppError } from "./errors.js";
import {
  endpointOpenWindowParamsSchema,
  type EndpointOpenWindowParams,
} from "./helper-protocol.js";

const MAX_WORKER_STDOUT_BYTES = 256 * 1024;
const MAX_WORKER_STDERR_BYTES = 64 * 1024;

const endpointOpenWindowDiagnosticsSchema = z
  .object({
    endpointWindowFound: z.boolean(),
    mainWindowFound: z.boolean(),
    mainWindowClassName: z.string().max(256).nullable(),
    canvasClassName: z.string().max(256).nullable(),
    dpi: z.number().int().positive().nullable(),
    dpiScale: z.number().positive().max(10).nullable(),
    coordinateInsideCanvas: z.boolean(),
    uiaInvokeAttempted: z.boolean(),
    backgroundMessageDelivered: z.boolean(),
    precisionDoubleClickAttempted: z.boolean(),
    foregroundConfirmed: z.boolean(),
    cursorRestored: z.boolean(),
    mismatchedWindowObserved: z.boolean(),
  })
  .strict();

export const endpointOpenWindowWorkerResultSchema = z
  .object({
    status: z.enum([
      "ok",
      "window_not_found",
      "coordinate_missing",
      "gui_unsupported",
      "timeout",
      "error",
    ]),
    action: z.literal("open_window"),
    deviceTitle: z.string().min(1).max(128),
    elapsedMs: z.number().int().nonnegative(),
    opened: z.boolean(),
    alreadyOpen: z.boolean(),
    method: z.enum([
      "existing_window",
      "uia_invoke",
      "background_message",
      "precision_double_click",
      "none",
    ]),
    message: z.string().max(2_000),
    diagnostics: endpointOpenWindowDiagnosticsSchema,
  })
  .strict();

export type EndpointOpenWindowWorkerResult = z.infer<
  typeof endpointOpenWindowWorkerResultSchema
>;

function openWindowFailure(
  message: string,
  details: Record<string, unknown> = {},
  cause?: unknown,
): AppError {
  return new AppError(
    "ENDPOINT_WINDOW_OPEN_FAILED",
    message,
    details,
    cause instanceof Error ? { cause } : undefined,
  );
}

export async function runEndpointOpenWindowWorker(
  serviceRoot: string,
  rawParams: EndpointOpenWindowParams,
): Promise<EndpointOpenWindowWorkerResult> {
  const params = endpointOpenWindowParamsSchema.parse(rawParams);
  const scriptPath = resolve(
    serviceRoot,
    "scripts",
    "endpoint-open-window.ps1",
  );
  return new Promise<EndpointOpenWindowWorkerResult>(
    (resolvePromise, reject) => {
      let settled = false;
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let killTimer: NodeJS.Timeout | undefined;
      const finish = (
        error?: Error,
        value?: EndpointOpenWindowWorkerResult,
      ): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(killTimer);
        if (error) {
          reject(error);
        } else if (value !== undefined) {
          resolvePromise(value);
        }
      };
      const child = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          scriptPath,
          "-Action",
          "endpoint_open_window",
        ],
        {
          cwd: serviceRoot,
          windowsHide: true,
        },
      );
      killTimer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, params.timeoutMs + 20_000);
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
        if (Buffer.byteLength(stdout, "utf8") > MAX_WORKER_STDOUT_BYTES) {
          child.kill();
          finish(
            openWindowFailure(
              "The endpoint window worker exceeded the output limit.",
            ),
          );
        }
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
        if (Buffer.byteLength(stderr, "utf8") > MAX_WORKER_STDERR_BYTES) {
          stderr = stderr.slice(0, MAX_WORKER_STDERR_BYTES);
        }
      });
      child.once("error", (error) => {
        finish(
          openWindowFailure(
            "Could not start the endpoint window worker.",
            { reason: "spawn_failed" },
            error,
          ),
        );
      });
      child.once("close", (code) => {
        if (timedOut) {
          finish(
            openWindowFailure(
              "The endpoint window worker did not finish within its deadline.",
              {
                deviceTitle: params.deviceTitle,
                outputExcerpt: stdout.slice(0, 4_000),
              },
            ),
          );
          return;
        }
        if (code !== 0) {
          finish(
            openWindowFailure("The endpoint window worker failed.", {
              exitCode: code,
              stderrExcerpt: stderr.slice(0, 4_000),
            }),
          );
          return;
        }
        const line = stdout
          .trim()
          .split(/\r?\n/)
          .filter((entry) => entry.trim() !== "")
          .at(-1);
        if (line === undefined) {
          finish(
            openWindowFailure(
              "The endpoint window worker returned no result.",
              { stderrExcerpt: stderr.slice(0, 4_000) },
            ),
          );
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(line) as unknown;
        } catch (error) {
          finish(
            openWindowFailure(
              "The endpoint window worker returned invalid JSON.",
              { stdoutExcerpt: line.slice(0, 4_000) },
              error,
            ),
          );
          return;
        }
        const result = endpointOpenWindowWorkerResultSchema.safeParse(parsed);
        if (!result.success) {
          finish(
            openWindowFailure(
              "The endpoint window worker returned an invalid result.",
              {
                issues: result.error.issues.map((issue) => ({
                  path: issue.path.join("."),
                  message: issue.message,
                })),
              },
            ),
          );
          return;
        }
        finish(undefined, result.data);
      });
      child.stdin.end(
        `${encodePowerShellWorkerJson({
          action: "endpoint_open_window",
          params,
        })}\n`,
      );
    },
  );
}
