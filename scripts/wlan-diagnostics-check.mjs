import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createMcpServerEnvironment } from "../dist/src/runtime-environment.js";

const serviceRoot = resolve(import.meta.dirname, "..");
const labId = "campus-lifecycle-test";
const evidencePath = resolve(
  serviceRoot,
  "var",
  "runtime",
  "wlan-diagnostics-check.json",
);
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [resolve(serviceRoot, "dist/src/index.js")],
  cwd: serviceRoot,
  env: createMcpServerEnvironment({
    ENSP_MCP_CONFIG: resolve(serviceRoot, "config/labs.json"),
  }),
  stderr: "pipe",
});
const client = new Client(
  { name: "ensp-wlan-diagnostics-check", version: "1.0.0" },
  { capabilities: {} },
);

const evidence = {
  checkedAt: new Date().toISOString(),
  labId,
  readOnly: true,
  ac: null,
  toolResults: {},
  failure: null,
};
let connected = false;

function structured(result, label) {
  if (result.isError) {
    throw new Error(`${label} failed: ${JSON.stringify(result.structuredContent)}`);
  }
  return result.structuredContent;
}

function sanitize(value) {
  if (Array.isArray(value)) {
    return value.map(sanitize);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        /password|secret|cipher|token/i.test(key) ? "[REDACTED]" : sanitize(entry),
      ]),
    );
  }
  if (typeof value === "string") {
    return value.replace(
      /\b(password|secret|cipher)(\s*[:=]\s*)\S+/gi,
      "$1$2[REDACTED]",
    );
  }
  return value;
}

try {
  await client.connect(transport);
  connected = true;

  const topology = structured(
    await client.callTool({
      name: "get_topology",
      arguments: { labId },
    }),
    "get_topology",
  );
  const candidates = topology.devices.filter(
    (device) => /^AC\d+/i.test(device.model) && device.consolePort !== null,
  );
  assert.equal(
    candidates.length,
    1,
    `Expected one console-enabled AC device, found ${candidates.length}.`,
  );
  const ac = candidates[0];
  evidence.ac = {
    deviceId: ac.id,
    deviceName: ac.name,
    model: ac.model,
    consolePort: ac.consolePort,
    topologySystemMac: ac.systemMac,
  };

  for (const view of [
    "version",
    "interfaces",
    "vlans",
    "save_status",
    "wlan_ap",
    "wlan_vap",
    "wlan_station",
  ]) {
    const result = structured(
      await client.callTool({
        name: "inspect_device",
        arguments: {
          labId,
          device: ac.name,
          view,
        },
      }),
      `inspect_device:${view}`,
    );
    assert.equal(result.view, view);
    assert.equal(result.device.name, ac.name);
    assert.equal(result.device.model, ac.model);
    assert.equal(result.device.consolePort, ac.consolePort);
    assert.equal(result.facts?.kind, view);
    evidence.toolResults[view] = sanitize(result);
  }

  const versionText = String(evidence.toolResults.version.output ?? "");
  const releaseMatch = /\(([^)]*\bV\d{3}R\d{3}[^)]*)\)/i.exec(versionText);
  const softwareMatch = /\bVersion\s+(\d+\.\d+)\b/i.exec(versionText);
  evidence.ac.versionText = versionText;
  evidence.ac.softwareVersion = softwareMatch?.[1] ?? null;
  evidence.ac.productRelease = releaseMatch?.[1]?.trim() ?? null;

  assert.equal(
    evidence.toolResults.save_status.output,
    "Configuration contents withheld; normalized digests only.",
  );
  for (const view of ["wlan_ap", "wlan_vap", "wlan_station"]) {
    const facts = evidence.toolResults[view].facts;
    const countKey =
      view === "wlan_ap"
        ? "apCount"
        : view === "wlan_vap"
          ? "vapCount"
          : "stationCount";
    assert.equal(typeof facts[countKey], "number");
  }
} catch (error) {
  evidence.failure = error instanceof Error ? error.message : String(error);
} finally {
  if (connected) {
    await client.close();
  }
  await mkdir(resolve(serviceRoot, "var", "runtime"), { recursive: true });
  await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
}

if (evidence.failure !== null) {
  throw new Error(evidence.failure);
}

process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      readOnly: true,
      ac: evidence.ac,
      counters: {
        wlanAp: evidence.toolResults.wlan_ap.facts.apCount,
        wlanVap: evidence.toolResults.wlan_vap.facts.vapCount,
        wlanStation: evidence.toolResults.wlan_station.facts.stationCount,
      },
      evidencePath,
    },
    null,
    2,
  )}\n`,
);
