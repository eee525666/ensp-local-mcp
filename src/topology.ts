import { createHash } from "node:crypto";
import {
  open,
  realpath,
  stat,
  type FileHandle,
} from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { DOMParser, type Document, type Element } from "@xmldom/xmldom";
import type { LabConfig } from "./config.js";
import { AppError } from "./errors.js";

export type SourceEncoding = "utf-8" | "utf-16le" | "utf-16be" | "gbk";

export interface PortGroup {
  slot: string | null;
  mainBoard: boolean;
  name: string;
  count: number;
}

export interface CanvasPosition {
  x: number;
  y: number;
}

export interface TopologyDevice {
  id: string;
  name: string;
  model: string;
  consolePort: number | null;
  canvasPosition: CanvasPosition | null;
  settings: string;
  systemMac: string | null;
  portGroups: PortGroup[];
}

export interface LinkEndpoint {
  deviceId: string;
  deviceName: string;
  portIndex: number;
}

export interface TopologyLink {
  lineIndex: number;
  source: LinkEndpoint;
  destination: LinkEndpoint;
  lineName: string;
}

export interface Neighbor {
  linkIndex: number;
  lineName: string;
  portIndex: number;
  remotePortIndex: number;
  device: Pick<TopologyDevice, "id" | "name" | "model">;
}

export interface ParsedTopology {
  labId: string;
  version: string;
  revision: string;
  encoding: SourceEncoding;
  byteLength: number;
  fileModifiedAt: string;
  devices: TopologyDevice[];
  links: TopologyLink[];
  warnings: string[];
  neighborsByDeviceId: Map<string, Neighbor[]>;
}

export interface TopologySnapshot {
  labId: string;
  version: string;
  revision: string;
  encoding: SourceEncoding;
  byteLength: number;
  fileModifiedAt: string;
  counts: {
    devices: number;
    links: number;
  };
  devices: TopologyDevice[];
  links: TopologyLink[];
  warnings: string[];
}

export interface TopologyCopyVerification {
  status: "not_configured" | "matched";
  sourceTopologyPath: string | null;
  resolvedSourceTopologyPath: string | null;
  copyTopologyPath: string;
  sourceSha256: string | null;
  copySha256: string;
  checkedAt: string;
}

interface ReadTopologyFile {
  bytes: Buffer;
  byteLength: number;
  fileModifiedAt: string;
}

interface DecodedTopology {
  text: string;
  encoding: SourceEncoding;
}

function decodeFatal(bytes: Uint8Array, encoding: string): string {
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

export function decodeTopology(bytes: Uint8Array): DecodedTopology {
  try {
    if (
      bytes.length >= 3 &&
      bytes[0] === 0xef &&
      bytes[1] === 0xbb &&
      bytes[2] === 0xbf
    ) {
      return { text: decodeFatal(bytes.subarray(3), "utf-8"), encoding: "utf-8" };
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return {
        text: decodeFatal(bytes.subarray(2), "utf-16le"),
        encoding: "utf-16le",
      };
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return {
        text: decodeFatal(bytes.subarray(2), "utf-16be"),
        encoding: "utf-16be",
      };
    }
    return { text: decodeFatal(bytes, "utf-8"), encoding: "utf-8" };
  } catch {
    try {
      return { text: decodeFatal(bytes, "gbk"), encoding: "gbk" };
    } catch (error) {
      throw new AppError(
        "TOPOLOGY_UNSUPPORTED_ENCODING",
        "Topology is neither valid UTF-8 nor GBK.",
        {},
        { cause: error },
      );
    }
  }
}

function directChildren(parent: Element, localName: string): Element[] {
  const result: Element[] = [];
  for (let index = 0; index < parent.childNodes.length; index += 1) {
    const child = parent.childNodes.item(index);
    if (child?.nodeType === 1) {
      const element = child as Element;
      if (element.tagName === localName) {
        result.push(element);
      }
    }
  }
  return result;
}

function firstDirectChild(parent: Element, localName: string): Element | null {
  return directChildren(parent, localName)[0] ?? null;
}

function requiredAttribute(element: Element, name: string, context: string): string {
  const value = element.getAttribute(name)?.trim();
  if (!value) {
    throw new AppError("TOPOLOGY_INVALID", `${context} is missing attribute ${name}.`);
  }
  return value;
}

function nonNegativeInteger(value: string | null | undefined, context: string): number {
  if (!value || !/^\d+$/.test(value)) {
    throw new AppError("TOPOLOGY_INVALID", `${context} must be a non-negative integer.`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new AppError("TOPOLOGY_INVALID", `${context} is outside the safe integer range.`);
  }
  return parsed;
}

function optionalFiniteNumber(
  value: string | null | undefined,
  context: string,
): number | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    return null;
  }
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) {
    throw new AppError(
      "TOPOLOGY_INVALID",
      `${context} must be a finite decimal number.`,
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    throw new AppError(
      "TOPOLOGY_INVALID",
      `${context} must be a finite decimal number.`,
    );
  }
  return parsed;
}

function parseCanvasPosition(
  element: Element,
  context: string,
): CanvasPosition | null {
  const x = optionalFiniteNumber(element.getAttribute("cx"), `${context}/cx`);
  const y = optionalFiniteNumber(element.getAttribute("cy"), `${context}/cy`);
  if (x === null && y === null) {
    return null;
  }
  if (x === null || y === null) {
    throw new AppError(
      "TOPOLOGY_INVALID",
      `${context} must provide both cx and cy canvas coordinates.`,
    );
  }
  return { x, y };
}

function parseDevice(element: Element, index: number): TopologyDevice {
  const context = `devices/dev[${index}]`;
  const id = requiredAttribute(element, "id", context);
  const name = requiredAttribute(element, "name", context);
  const model = requiredAttribute(element, "model", context);
  const rawConsolePort = element.getAttribute("com_port")?.trim() || "0";
  const consolePort = nonNegativeInteger(rawConsolePort, `${context}/com_port`);
  const portGroups: PortGroup[] = [];

  for (const slot of directChildren(element, "slot")) {
    const slotName = slot.getAttribute("number")?.trim() || null;
    const mainBoard = slot.getAttribute("isMainBoard")?.trim() === "1";
    for (const port of directChildren(slot, "interface")) {
      const groupName = requiredAttribute(port, "interfacename", `${context}/slot/interface`);
      const count = nonNegativeInteger(
        requiredAttribute(port, "count", `${context}/slot/interface`),
        `${context}/slot/interface/count`,
      );
      portGroups.push({ slot: slotName, mainBoard, name: groupName, count });
    }
  }

  return {
    id,
    name,
    model,
    consolePort: consolePort === 0 ? null : consolePort,
    canvasPosition: parseCanvasPosition(element, context),
    settings: element.getAttribute("settings") ?? "",
    systemMac: element.getAttribute("system_mac")?.trim() || null,
    portGroups,
  };
}

export function parseTopology(
  source: DecodedTopology,
  context: Omit<
    ParsedTopology,
    "version" | "devices" | "links" | "warnings" | "neighborsByDeviceId" | "encoding"
  >,
): ParsedTopology {
  const text = source.text.replace(/^\uFEFF/, "");
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) {
    throw new AppError(
      "TOPOLOGY_INVALID",
      "DOCTYPE and entity declarations are not allowed in topology XML.",
    );
  }

  let document: Document;
  try {
    document = new DOMParser({
      onError: (level, message) => {
        if (level === "error" || level === "fatalError") {
          throw new Error(message);
        }
      },
    }).parseFromString(text, "application/xml");
  } catch (error) {
    throw new AppError(
      "TOPOLOGY_INVALID",
      "Topology XML could not be parsed.",
      {},
      { cause: error },
    );
  }

  const root = document.documentElement;
  if (!root || root.tagName !== "topo") {
    throw new AppError("TOPOLOGY_INVALID", "Topology root element must be <topo>.");
  }
  const version = root.getAttribute("version")?.trim();
  if (!version) {
    throw new AppError("TOPOLOGY_INVALID", "Topology root is missing version.");
  }

  const devicesElement = firstDirectChild(root, "devices");
  const linesElement = firstDirectChild(root, "lines");
  if (!devicesElement || !linesElement) {
    throw new AppError("TOPOLOGY_INVALID", "Topology must contain <devices> and <lines>.");
  }

  const devices = directChildren(devicesElement, "dev").map(parseDevice);
  const devicesById = new Map<string, TopologyDevice>();
  const warnings: string[] = [];
  for (const device of devices) {
    if (devicesById.has(device.id)) {
      throw new AppError("TOPOLOGY_INVALID", `Duplicate device id: ${device.id}`, {
        deviceId: device.id,
      });
    }
    devicesById.set(device.id, device);
  }

  const nameCounts = new Map<string, number>();
  for (const device of devices) {
    const key = device.name.toLocaleLowerCase("zh-CN");
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }
  for (const [name, count] of nameCounts) {
    if (count > 1) {
      warnings.push(`Device name "${name}" is not unique; use a device id.`);
    }
  }

  const links: TopologyLink[] = [];
  const lineElements = directChildren(linesElement, "line");
  for (const [lineIndex, line] of lineElements.entries()) {
    const sourceId = requiredAttribute(line, "srcDeviceID", `lines/line[${lineIndex}]`);
    const destinationId = requiredAttribute(
      line,
      "destDeviceID",
      `lines/line[${lineIndex}]`,
    );
    const sourceDevice = devicesById.get(sourceId);
    const destinationDevice = devicesById.get(destinationId);
    if (!sourceDevice || !destinationDevice) {
      throw new AppError(
        "TOPOLOGY_INVALID",
        `Link ${lineIndex} references an unknown device.`,
        {
          lineIndex,
          sourceId,
          destinationId,
        },
      );
    }

    const pairs = directChildren(line, "interfacePair");
    if (pairs.length === 0) {
      warnings.push(`Link ${lineIndex} has no interfacePair and was ignored.`);
      continue;
    }
    for (const [pairIndex, pair] of pairs.entries()) {
      const pairContext = `lines/line[${lineIndex}]/interfacePair[${pairIndex}]`;
      const sourcePort = nonNegativeInteger(pair.getAttribute("srcIndex"), `${pairContext}/srcIndex`);
      const destinationPort = nonNegativeInteger(
        pair.getAttribute("tarIndex"),
        `${pairContext}/tarIndex`,
      );
      links.push({
        lineIndex,
        source: { deviceId: sourceId, deviceName: sourceDevice.name, portIndex: sourcePort },
        destination: {
          deviceId: destinationId,
          deviceName: destinationDevice.name,
          portIndex: destinationPort,
        },
        lineName: pair.getAttribute("lineName")?.trim() || "unknown",
      });
    }
  }

  const neighborsByDeviceId = new Map<string, Neighbor[]>();
  for (const [linkIndex, link] of links.entries()) {
    const sourceNeighbors = neighborsByDeviceId.get(link.source.deviceId) ?? [];
    sourceNeighbors.push({
      linkIndex,
      lineName: link.lineName,
      portIndex: link.source.portIndex,
      remotePortIndex: link.destination.portIndex,
      device: {
        id: link.destination.deviceId,
        name: link.destination.deviceName,
        model: devicesById.get(link.destination.deviceId)?.model ?? "unknown",
      },
    });
    neighborsByDeviceId.set(link.source.deviceId, sourceNeighbors);

    const destinationNeighbors = neighborsByDeviceId.get(link.destination.deviceId) ?? [];
    destinationNeighbors.push({
      linkIndex,
      lineName: link.lineName,
      portIndex: link.destination.portIndex,
      remotePortIndex: link.source.portIndex,
      device: {
        id: link.source.deviceId,
        name: link.source.deviceName,
        model: devicesById.get(link.source.deviceId)?.model ?? "unknown",
      },
    });
    neighborsByDeviceId.set(link.destination.deviceId, destinationNeighbors);
  }

  return {
    ...context,
    encoding: source.encoding,
    version,
    devices,
    links,
    warnings,
    neighborsByDeviceId,
  };
}

function isPathInside(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate);
  return (
    pathFromRoot.length > 0 &&
    pathFromRoot !== ".." &&
    !pathFromRoot.startsWith(`..${sep}`) &&
    !isAbsolute(pathFromRoot)
  );
}

async function verifySourceTopologyCopy(
  lab: LabConfig,
  copyTopologyPath: string,
  copySha256: string,
): Promise<TopologyCopyVerification> {
  const configuredSource = lab.sourceTopologyPath;
  const checkedAt = new Date().toISOString();
  if (!configuredSource) {
    return {
      status: "not_configured",
      sourceTopologyPath: null,
      resolvedSourceTopologyPath: null,
      copyTopologyPath,
      sourceSha256: null,
      copySha256,
      checkedAt,
    };
  }

  const sourceTopologyPath = isAbsolute(configuredSource)
    ? resolve(configuredSource)
    : resolve(lab.root, configuredSource);
  const stale = (
    reason: string,
    message: string,
    sourceSha256: string | null = null,
    extra: Record<string, unknown> = {},
  ): never => {
    throw new AppError(
      "TOPOLOGY_COPY_STALE",
      message,
      {
        reason,
        sourceTopologyPath,
        copyTopologyPath,
        sourceSha256,
        copySha256,
        checkedAt,
        guidance:
          "Manually synchronize the registered source topology into the MCP copy, then retry. No topology file was modified.",
        ...extra,
      },
    );
  };

  let handle: FileHandle;
  try {
    handle = await open(sourceTopologyPath, "r");
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "unknown";
    throw new AppError(
      "TOPOLOGY_COPY_STALE",
      code === "ENOENT"
        ? "The configured source topology does not exist."
        : "The configured source topology could not be read.",
      {
        reason: code === "ENOENT" ? "source_missing" : "source_unreadable",
        sourceTopologyPath,
        copyTopologyPath,
        sourceExists: code === "ENOENT" ? false : null,
        sourceSha256: null,
        copySha256,
        checkedAt,
        guidance:
          "Restore or correct sourceTopologyPath, then manually synchronize the source topology into the MCP copy. No topology file was modified.",
      },
      { cause: error },
    );
  }

  try {
    const before = await handle.stat();
    if (!before.isFile()) {
      stale(
        "source_not_regular_file",
        "The configured source topology is not a regular file.",
        null,
        { sourceExists: true },
      );
    }
    if (before.size > lab.limits.maxTopologyBytes) {
      stale(
        "source_too_large",
        "The configured source topology exceeds the registered size limit.",
        null,
        {
          sourceExists: true,
          byteLength: before.size,
          maxTopologyBytes: lab.limits.maxTopologyBytes,
        },
      );
    }
    const sourceBytes = await handle.readFile();
    const after = await handle.stat();
    if (
      sourceBytes.length !== before.size ||
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs
    ) {
      stale(
        "source_changed",
        "The configured source topology changed while it was being checked.",
        null,
        { sourceExists: true },
      );
    }
    const sourceSha256 = createHash("sha256")
      .update(sourceBytes)
      .digest("hex");
    if (sourceSha256 !== copySha256) {
      stale(
        "hash_mismatch",
        "The MCP topology copy is stale relative to its registered source topology.",
        sourceSha256,
        { sourceExists: true },
      );
    }
    return {
      status: "matched",
      sourceTopologyPath: configuredSource,
      resolvedSourceTopologyPath: sourceTopologyPath,
      copyTopologyPath,
      sourceSha256,
      copySha256,
      checkedAt,
    };
  } finally {
    await handle.close();
  }
}

export async function resolveLabTopologyPath(lab: LabConfig): Promise<string> {
  let rootReal: string;
  try {
    rootReal = await realpath(lab.root);
  } catch (error) {
    throw new AppError(
      "TOPOLOGY_NOT_FOUND",
      `Lab root does not exist: ${lab.root}`,
      { labId: lab.id, root: lab.root },
      { cause: error },
    );
  }

  let candidateReal: string;
  const candidate = resolve(rootReal, lab.topologyPath);
  try {
    candidateReal = await realpath(candidate);
  } catch (error) {
    throw new AppError(
      "TOPOLOGY_NOT_FOUND",
      `Topology file does not exist: ${candidate}`,
      { labId: lab.id, topologyPath: lab.topologyPath },
      { cause: error },
    );
  }
  if (!isPathInside(rootReal, candidateReal)) {
    throw new AppError("PATH_OUTSIDE_LAB", "Topology resolves outside the registered lab root.", {
      labId: lab.id,
      topologyPath: lab.topologyPath,
    });
  }
  return candidateReal;
}

async function readTopologyFile(lab: LabConfig): Promise<{
  file: ReadTopologyFile;
  resolvedPath: string;
  revision: string;
}> {
  const candidateReal = await resolveLabTopologyPath(lab);

  const handle = await open(candidateReal, "r");
  try {
    const before = await handle.stat();
    if (!before.isFile()) {
      throw new AppError("TOPOLOGY_NOT_FOUND", "Topology path is not a regular file.");
    }
    if (before.size > lab.limits.maxTopologyBytes) {
      throw new AppError(
        "TOPOLOGY_TOO_LARGE",
        "Topology file exceeds the configured size limit.",
        {
          byteLength: before.size,
          maxTopologyBytes: lab.limits.maxTopologyBytes,
        },
      );
    }

    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (
      bytes.length !== before.size ||
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs
    ) {
      throw new AppError(
        "TOPOLOGY_CHANGED",
        "Topology changed while it was being read; retry the request.",
      );
    }

    const revision = createHash("sha256").update(bytes).digest("hex");
    await verifySourceTopologyCopy(
      lab,
      candidateReal,
      revision,
    );
    return {
      file: {
        bytes,
        byteLength: bytes.length,
        fileModifiedAt: after.mtime.toISOString(),
      },
      resolvedPath: candidateReal,
      revision,
    };
  } finally {
    await handle.close();
  }
}

export async function loadTopology(lab: LabConfig): Promise<ParsedTopology> {
  const { file, revision } = await readTopologyFile(lab);
  const decoded = decodeTopology(file.bytes);
  return parseTopology(decoded, {
    labId: lab.id,
    revision,
    byteLength: file.byteLength,
    fileModifiedAt: file.fileModifiedAt,
  });
}

export class TopologyStore {
  readonly #cache = new Map<string, ParsedTopology>();

  async load(lab: LabConfig): Promise<ParsedTopology> {
    const { file, revision } = await readTopologyFile(lab);
    const cached = this.#cache.get(lab.id);
    if (cached?.revision === revision) {
      const refreshed = {
        ...cached,
        byteLength: file.byteLength,
        fileModifiedAt: file.fileModifiedAt,
      };
      this.#cache.set(lab.id, refreshed);
      return refreshed;
    }

    const parsed = parseTopology(decodeTopology(file.bytes), {
      labId: lab.id,
      revision,
      byteLength: file.byteLength,
      fileModifiedAt: file.fileModifiedAt,
    });
    this.#cache.set(lab.id, parsed);
    return parsed;
  }
}

export function snapshotTopology(topology: ParsedTopology): TopologySnapshot {
  return {
    labId: topology.labId,
    version: topology.version,
    revision: topology.revision,
    encoding: topology.encoding,
    byteLength: topology.byteLength,
    fileModifiedAt: topology.fileModifiedAt,
    counts: {
      devices: topology.devices.length,
      links: topology.links.length,
    },
    devices: topology.devices,
    links: topology.links,
    warnings: topology.warnings,
  };
}

export function findDevice(topology: ParsedTopology, selector: string): TopologyDevice {
  const byId = topology.devices.find((device) => device.id === selector);
  if (byId) {
    return byId;
  }

  const exact = topology.devices.filter((device) => device.name === selector);
  const normalized = exact.length > 0
    ? exact
    : topology.devices.filter(
        (device) => device.name.toLocaleLowerCase("zh-CN") === selector.toLocaleLowerCase("zh-CN"),
      );

  if (normalized.length === 1 && normalized[0]) {
    return normalized[0];
  }
  if (normalized.length > 1) {
    throw new AppError("DEVICE_AMBIGUOUS", `Device name is ambiguous: ${selector}`, {
      selector,
      candidates: normalized.map((device) => ({
        id: device.id,
        name: device.name,
        model: device.model,
      })),
    });
  }
  throw new AppError("DEVICE_NOT_FOUND", `Unknown device: ${selector}`, {
    selector,
    availableDeviceIds: topology.devices.map((device) => device.id),
  });
}

export function deviceDetail(topology: ParsedTopology, device: TopologyDevice) {
  return {
    revision: topology.revision,
    fileModifiedAt: topology.fileModifiedAt,
    source: "topology_file" as const,
    device,
    neighbors: topology.neighborsByDeviceId.get(device.id) ?? [],
  };
}
