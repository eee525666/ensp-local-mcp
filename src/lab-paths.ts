import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { LabConfig } from "./config.js";
import { AppError } from "./errors.js";

export type RegisteredPathBase =
  | "absolute"
  | "lab_root"
  | "mcp_service_root"
  | "mcp_workspace_root"
  | "labs_config_directory";

export interface RegisteredPathStatus {
  configuredPath: string;
  resolvedPath: string;
  exists: boolean;
  isFile: boolean;
  base: RegisteredPathBase;
  withinAllowedRoot: boolean;
  error: {
    code: string;
    message: string;
  } | null;
}

export interface LabPathStatus {
  topology: RegisteredPathStatus;
  openScript: RegisteredPathStatus;
  startAllScript: RegisteredPathStatus;
  sourceTopology: RegisteredPathStatus | null;
}

export interface LabPathRoots {
  serviceRoot: string;
  configDirectory: string;
}

interface PathBase {
  kind: Exclude<RegisteredPathBase, "absolute">;
  root: string;
}

function pathInside(root: string, candidate: string): boolean {
  const child = relative(root, candidate);
  return (
    child.length > 0 &&
    child !== ".." &&
    !child.startsWith(`..${sep}`) &&
    !isAbsolute(child)
  );
}

async function canonicalPath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    return resolve(path);
  }
}

async function inspectFile(path: string): Promise<{
  exists: boolean;
  isFile: boolean;
}> {
  try {
    const metadata = await stat(path);
    return { exists: true, isFile: metadata.isFile() };
  } catch {
    return { exists: false, isFile: false };
  }
}

async function inspectCandidate(
  configuredPath: string,
  candidate: string,
  base: RegisteredPathBase,
  allowedRoot: string,
): Promise<RegisteredPathStatus> {
  const canonicalRoot = await canonicalPath(allowedRoot);
  const lexicalCandidate = resolve(candidate);
  const lexicalInside = pathInside(canonicalRoot, lexicalCandidate);
  const file = await inspectFile(lexicalCandidate);
  const resolvedPath = file.exists
    ? await canonicalPath(lexicalCandidate)
    : lexicalCandidate;
  const withinAllowedRoot =
    lexicalInside &&
    (!file.exists || pathInside(canonicalRoot, resolvedPath));
  return {
    configuredPath,
    resolvedPath,
    exists: file.exists,
    isFile: file.isFile,
    base,
    withinAllowedRoot,
    error: withinAllowedRoot
      ? null
      : {
          code: "PATH_OUTSIDE_LAB",
          message: "The configured path resolves outside its registered base.",
        },
  };
}

function uniqueBases(bases: PathBase[]): PathBase[] {
  const seen = new Set<string>();
  const result: PathBase[] = [];
  for (const base of bases) {
    const normalized = resolve(base.root).toLocaleLowerCase("en-US");
    if (seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push({ kind: base.kind, root: resolve(base.root) });
  }
  return result;
}

async function inspectRegisteredPath(
  configuredPath: string,
  bases: PathBase[],
): Promise<RegisteredPathStatus> {
  const orderedBases = uniqueBases(bases);
  const fallbackRoot = orderedBases[0]?.root ?? resolve(".");
  if (isAbsolute(configuredPath)) {
    const absolute = resolve(configuredPath);
    for (const base of orderedBases) {
      const inspected = await inspectCandidate(
        configuredPath,
        absolute,
        "absolute",
        base.root,
      );
      if (inspected.withinAllowedRoot) {
        return inspected;
      }
    }
    return inspectCandidate(
      configuredPath,
      absolute,
      "absolute",
      fallbackRoot,
    );
  }

  let firstMissing: RegisteredPathStatus | null = null;
  let firstUnsafe: RegisteredPathStatus | null = null;
  for (const base of orderedBases) {
    const candidate = resolve(base.root, configuredPath);
    const inspected = await inspectCandidate(
      configuredPath,
      candidate,
      base.kind,
      base.root,
    );
    if (inspected.withinAllowedRoot && inspected.exists) {
      return inspected;
    }
    if (inspected.withinAllowedRoot && firstMissing === null) {
      firstMissing = inspected;
    }
    if (!inspected.withinAllowedRoot && firstUnsafe === null) {
      firstUnsafe = inspected;
    }
  }
  return firstMissing ?? firstUnsafe ?? inspectCandidate(
    configuredPath,
    resolve(fallbackRoot, configuredPath),
    "lab_root",
    fallbackRoot,
  );
}

async function inspectSourcePath(
  configuredPath: string,
  labRoot: string,
): Promise<RegisteredPathStatus> {
  if (!isAbsolute(configuredPath)) {
    return inspectRegisteredPath(configuredPath, [
      { kind: "lab_root", root: labRoot },
    ]);
  }
  const absolute = resolve(configuredPath);
  const file = await inspectFile(absolute);
  return {
    configuredPath,
    resolvedPath: file.exists ? await canonicalPath(absolute) : absolute,
    exists: file.exists,
    isFile: file.isFile,
    base: "absolute",
    withinAllowedRoot: true,
    error: null,
  };
}

export async function inspectRegisteredScriptPath(
  lab: LabConfig,
  roots: LabPathRoots,
  configuredPath: string,
): Promise<RegisteredPathStatus> {
  return inspectRegisteredPath(configuredPath, [
    { kind: "lab_root", root: lab.root },
    { kind: "mcp_service_root", root: roots.serviceRoot },
    { kind: "mcp_workspace_root", root: resolve(roots.serviceRoot, "..") },
    { kind: "labs_config_directory", root: roots.configDirectory },
  ]);
}

export async function resolveRegisteredScriptPath(
  lab: LabConfig,
  roots: LabPathRoots,
  configuredPath: string,
): Promise<string> {
  const status = await inspectRegisteredScriptPath(
    lab,
    roots,
    configuredPath,
  );
  if (!status.withinAllowedRoot) {
    throw new AppError(
      "PATH_OUTSIDE_LAB",
      "The lifecycle script resolves outside the registered lab and MCP service roots.",
      { ...status },
    );
  }
  if (!status.exists || !status.isFile) {
    throw new AppError(
      "LIFECYCLE_NOT_SAFE",
      "The configured lifecycle script does not exist as a regular file.",
      {
        reason: "lifecycle_script_missing",
        ...status,
      },
    );
  }
  return status.resolvedPath;
}

export async function inspectLabPaths(
  lab: LabConfig,
  roots: LabPathRoots,
): Promise<LabPathStatus> {
  const topology = await inspectRegisteredPath(lab.topologyPath, [
    { kind: "lab_root", root: lab.root },
  ]);
  const sourceTopology = lab.sourceTopologyPath
    ? await inspectSourcePath(lab.sourceTopologyPath, lab.root)
    : null;
  return {
    topology,
    openScript: await inspectRegisteredScriptPath(
      lab,
      roots,
      lab.automation.openScript,
    ),
    startAllScript: await inspectRegisteredScriptPath(
      lab,
      roots,
      lab.automation.startAllScript,
    ),
    sourceTopology,
  };
}
