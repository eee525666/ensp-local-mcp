import { win32 } from "node:path";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

const WINDOWS_SYSTEM_ROOT_FALLBACK = "C:\\Windows";

function resolveWindowsSystemRoot(environment: NodeJS.ProcessEnv): string {
  const configured =
    environment.SystemRoot ?? environment.SYSTEMROOT ?? environment.windir;
  const candidate = configured?.trim() || WINDOWS_SYSTEM_ROOT_FALLBACK;
  return win32.normalize(candidate);
}

function pathKey(environment: NodeJS.ProcessEnv): string | undefined {
  return Object.keys(environment).find((key) => key.toUpperCase() === "PATH");
}

function normalizePathEntry(value: string): string {
  return win32.normalize(value.trim()).replace(/[\\/]+$/, "").toUpperCase();
}

export function withWindowsRuntimeEnvironment(
  environment: NodeJS.ProcessEnv,
): Record<string, string> {
  const normalized = { ...environment };
  const systemRoot = resolveWindowsSystemRoot(normalized);

  for (const key of Object.keys(normalized)) {
    const upper = key.toUpperCase();
    if (upper === "SYSTEMROOT" || upper === "WINDIR" || upper === "PATH") {
      delete normalized[key];
    }
  }

  normalized.SystemRoot = systemRoot;
  normalized.windir = systemRoot;

  const inheritedPath = environment[pathKey(environment) ?? "PATH"] ?? "";
  const requiredEntries = [
    win32.join(systemRoot, "System32"),
    win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0"),
  ];
  const seen = new Set<string>();
  const entries = [...requiredEntries, ...inheritedPath.split(win32.delimiter)]
    .map((entry) => entry.trim())
    .filter((entry) => {
      if (!entry) {
        return false;
      }
      const identity = normalizePathEntry(entry);
      if (seen.has(identity)) {
        return false;
      }
      seen.add(identity);
      return true;
    });
  normalized.PATH = entries.join(win32.delimiter);
  return Object.fromEntries(
    Object.entries(normalized).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
}

export function createMcpServerEnvironment(
  overrides: NodeJS.ProcessEnv = {},
): Record<string, string> {
  return withWindowsRuntimeEnvironment({
    ...getDefaultEnvironment(),
    ...overrides,
  });
}

export function windowsPowerShellExecutable(
  environment: NodeJS.ProcessEnv,
): string {
  const systemRoot = resolveWindowsSystemRoot(environment);
  return win32.join(
    systemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
}
