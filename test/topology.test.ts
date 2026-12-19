import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, describe, test } from "node:test";
import type { LabConfig } from "../src/config.js";
import { AppError } from "../src/errors.js";
import {
  inspectLabPaths,
  resolveRegisteredScriptPath,
} from "../src/lab-paths.js";
import {
  decodeTopology,
  deviceDetail,
  findDevice,
  loadTopology,
  parseTopology,
  snapshotTopology,
} from "../src/topology.js";

const serviceRoot = resolve(process.cwd());
const workspaceRoot = resolve(serviceRoot);
const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

function campusLab(): LabConfig {
  return {
    id: "campus",
    displayName: "校园网实验",
    root: workspaceRoot,
    topologyPath: "test/fixtures/campus-network.topo",
    enspExecutable: "C:\\Program Files\\Huawei\\eNSP\\eNSP_Client.exe",
    automation: {
      openScript: "scripts/click-start-all.ps1",
      startAllScript: "scripts/click-start-all.ps1",
      startMethod: "wm_command",
    },
    limits: { maxTopologyBytes: 8 * 1024 * 1024 },
    capabilities: {
      offline: true,
      liveRead: false,
      processObservation: false,
      lifecycle: false,
      configuration: false,
    },
  };
}

async function temporaryLab(): Promise<LabConfig> {
  const root = await mkdtemp(join(serviceRoot, ".test-tmp-"));
  temporaryDirectories.push(root);
  return {
    ...campusLab(),
    root,
    topologyPath: "lab.topo",
  };
}

function minimalTopology(deviceName: string, links = 0): string {
  const ports = Array.from(
    { length: links },
    (_, index) =>
      `<line srcDeviceID="a" destDeviceID="b"><interfacePair lineName="Copper" srcIndex="${index}" tarIndex="${index}" /></line>`,
  ).join("");
  return `<?xml version="1.0" encoding="UTF-8" ?>
<topo version="1.2.00.510">
  <devices>
    <dev id="a" name="${deviceName}" model="AR2220" com_port="2001" settings=""><slot number="slot17" isMainBoard="1"><interface sztype="Ethernet" interfacename="GE" count="2" /></slot></dev>
    <dev id="b" name="switch" model="S5700" com_port="2002" settings=""><slot number="slot17" isMainBoard="1"><interface sztype="Ethernet" interfacename="GE" count="2" /></slot></dev>
  </devices>
  <lines>${ports}</lines>
</topo>`;
}

function expectAppError(code: AppError["code"]): (error: unknown) => boolean {
  return (error: unknown) =>
    error instanceof AppError && error.code === code;
}

describe("topology parsing", () => {
  test("parses the real campus topology and preserves parallel interface pairs", async () => {
    const topology = await loadTopology(campusLab());
    assert.equal(topology.version, "1.2.00.510");
    assert.equal(topology.encoding, "gbk");
    assert.equal(topology.devices.length, 22);
    assert.equal(topology.links.length, 24);
    assert.equal(new Set(topology.devices.map((device) => device.id)).size, 22);
    assert.ok(topology.devices.some((device) => device.name === "FTP服务器"));
    assert.deepEqual(
      findDevice(topology, "PC6").canvasPosition,
      { x: 449, y: 86 },
    );

    const aggregate01 = findDevice(topology, "Aggregation01");
    const neighbors = topology.neighborsByDeviceId.get(aggregate01.id) ?? [];
    assert.ok(neighbors.length >= 2);
    assert.deepEqual(
      new Set(neighbors.map((neighbor) => neighbor.linkIndex)).size,
      neighbors.length,
    );

    const snapshot = snapshotTopology(topology);
    assert.deepEqual(snapshot.counts, { devices: 22, links: 24 });
    assert.match(snapshot.revision, /^[a-f0-9]{64}$/);
  });

  test("returns device detail with links in both directions", async () => {
    const topology = await loadTopology(campusLab());
    const device = findDevice(topology, "core01");
    const detail = deviceDetail(topology, device);
    assert.equal(detail.source, "topology_file");
    assert.ok(detail.neighbors.length > 0);
    assert.ok(detail.neighbors.every((neighbor) => neighbor.device.id !== device.id));
  });

  test("decodes a topology without a BOM as GBK after strict UTF-8 fails", () => {
    const ascii = Buffer.from(
      '<?xml version="1.0" encoding="UNICODE" ?><topo version="1"><devices><dev id="a" name="FTP',
      "ascii",
    );
    const chinese = Buffer.from([0xb7, 0xfe, 0xce, 0xf1, 0xc6, 0xf7]);
    const suffix = Buffer.from(
      '" model="PC" com_port="0"/></devices><lines/></topo>',
      "ascii",
    );
    const decoded = decodeTopology(Buffer.concat([ascii, chinese, suffix]));
    assert.equal(decoded.encoding, "gbk");
    assert.match(decoded.text, /FTP服务器/);
  });

  test("allows multiple names but rejects ambiguous lookup", () => {
    const xml = `<?xml version="1.0"?><topo version="1"><devices>
      <dev id="a" name="same" model="PC" com_port="0"/>
      <dev id="b" name="same" model="PC" com_port="0"/>
      </devices><lines/></topo>`;
    const parsed = parseTopology(
      { text: xml, encoding: "utf-8" },
      { labId: "test", revision: "a".repeat(64), byteLength: xml.length, fileModifiedAt: new Date().toISOString() },
    );
    assert.ok(parsed.warnings.some((warning) => warning.includes("not unique")));
    assert.throws(() => findDevice(parsed, "same"), expectAppError("DEVICE_AMBIGUOUS"));
    assert.equal(findDevice(parsed, "a").id, "a");
    assert.equal(findDevice(parsed, "a").canvasPosition, null);
  });

  test("rejects partial or non-finite device canvas coordinates", () => {
    for (const attributes of [
      'cx="100"',
      'cy="200"',
      'cx="NaN" cy="200"',
      'cx="100" cy="Infinity"',
    ]) {
      const xml = `<?xml version="1.0"?><topo version="1"><devices>
        <dev id="a" name="PC1" model="PC" com_port="0" ${attributes}/>
        </devices><lines/></topo>`;
      assert.throws(
        () =>
          parseTopology(
            { text: xml, encoding: "utf-8" },
            {
              labId: "test",
              revision: "a".repeat(64),
              byteLength: xml.length,
              fileModifiedAt: new Date().toISOString(),
            },
          ),
        expectAppError("TOPOLOGY_INVALID"),
      );
    }
  });

  test("rejects DTD and entity declarations", () => {
    const xml = `<!DOCTYPE topo [<!ENTITY x "bad">]><topo version="1"><devices/><lines/></topo>`;
    assert.throws(
      () =>
        parseTopology(
          { text: xml, encoding: "utf-8" },
          { labId: "test", revision: "b".repeat(64), byteLength: xml.length, fileModifiedAt: new Date().toISOString() },
        ),
      expectAppError("TOPOLOGY_INVALID"),
    );
  });

  test("rejects topology paths resolving outside the registered root", async () => {
    const lab = await temporaryLab();
    lab.topologyPath = "../outside.topo";
    await writeFile(join(serviceRoot, "outside.topo"), minimalTopology("router"));
    try {
      await assert.rejects(() => loadTopology(lab), expectAppError("PATH_OUTSIDE_LAB"));
    } finally {
      await rm(join(serviceRoot, "outside.topo"), { force: true });
    }
  });

  test("rejects topology files over the configured limit", async () => {
    const lab = await temporaryLab();
    lab.limits.maxTopologyBytes = 32;
    await mkdir(lab.root, { recursive: true });
    await writeFile(join(lab.root, lab.topologyPath), minimalTopology("router"));
    await assert.rejects(() => loadTopology(lab), expectAppError("TOPOLOGY_TOO_LARGE"));
  });

  test("does not modify the source topology", async () => {
    const lab = await temporaryLab();
    const source = minimalTopology("router", 3);
    await writeFile(join(lab.root, lab.topologyPath), source, "utf8");
    const before = await readFile(join(lab.root, lab.topologyPath));
    const parsed = await loadTopology(lab);
    const after = await readFile(join(lab.root, lab.topologyPath));
    assert.equal(parsed.links.length, 3);
    assert.deepEqual(after, before);
  });

  test("accepts a matching registered source topology copy", async () => {
    const lab = await temporaryLab();
    const source = minimalTopology("router", 2);
    lab.sourceTopologyPath = join(lab.root, "source.topo");
    await writeFile(join(lab.root, lab.topologyPath), source, "utf8");
    await writeFile(lab.sourceTopologyPath, source, "utf8");

    const topology = await loadTopology(lab);
    assert.equal(topology.devices.length, 2);
    assert.equal(topology.links.length, 2);
  });

  test("rejects a stale topology copy with source and copy hashes", async () => {
    const lab = await temporaryLab();
    lab.sourceTopologyPath = join(lab.root, "source.topo");
    const copy = minimalTopology("router", 1);
    const source = minimalTopology("router", 3);
    await writeFile(join(lab.root, lab.topologyPath), copy, "utf8");
    await writeFile(lab.sourceTopologyPath, source, "utf8");

    await assert.rejects(
      () => loadTopology(lab),
      (error: unknown) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.code, "TOPOLOGY_COPY_STALE");
        assert.equal(error.details.reason, "hash_mismatch");
        assert.match(String(error.details.sourceSha256), /^[a-f0-9]{64}$/);
        assert.match(String(error.details.copySha256), /^[a-f0-9]{64}$/);
        assert.notEqual(
          error.details.sourceSha256,
          error.details.copySha256,
        );
        assert.match(String(error.details.guidance), /manually/i);
        return true;
      },
    );
    assert.deepEqual(await readFile(join(lab.root, lab.topologyPath)), Buffer.from(copy));
  });

  test("rejects a missing registered source topology without touching the copy", async () => {
    const lab = await temporaryLab();
    const copy = minimalTopology("router");
    lab.sourceTopologyPath = join(lab.root, "missing-source.topo");
    await writeFile(join(lab.root, lab.topologyPath), copy, "utf8");

    await assert.rejects(
      () => loadTopology(lab),
      (error: unknown) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.code, "TOPOLOGY_COPY_STALE");
        assert.equal(error.details.reason, "source_missing");
        assert.equal(error.details.sourceExists, false);
        assert.match(String(error.details.copySha256), /^[a-f0-9]{64}$/);
        return true;
      },
    );
    assert.deepEqual(await readFile(join(lab.root, lab.topologyPath)), Buffer.from(copy));
  });

  test("resolves relative lifecycle scripts against registered roots, not the caller cwd", async () => {
    const fixtureRoot = await mkdtemp(join(serviceRoot, ".test-paths-"));
    temporaryDirectories.push(fixtureRoot);
    const labRoot = join(fixtureRoot, "lab");
    const serviceDirectory = join(fixtureRoot, "service");
    const configDirectory = join(serviceDirectory, "config");
    const scriptPath = join(serviceDirectory, "scripts", "start.ps1");
    await mkdir(labRoot, { recursive: true });
    await mkdir(join(serviceDirectory, "scripts"), { recursive: true });
    await writeFile(scriptPath, "Write-Output started\n", "utf8");
    await writeFile(
      join(labRoot, "lab.topo"),
      minimalTopology("router"),
      "utf8",
    );
    const lab: LabConfig = {
      ...campusLab(),
      root: labRoot,
      topologyPath: "lab.topo",
      automation: {
        openScript: "scripts\\start.ps1",
        startAllScript: "scripts\\start.ps1",
        startMethod: "wm_command",
      },
    };
    const roots = { serviceRoot: serviceDirectory, configDirectory };

    assert.equal(
      await resolveRegisteredScriptPath(
        lab,
        roots,
        lab.automation.startAllScript,
      ),
      resolve(scriptPath),
    );
    assert.equal(
      await resolveRegisteredScriptPath(
        lab,
        roots,
        "service\\scripts\\start.ps1",
      ),
      resolve(scriptPath),
    );
    const paths = await inspectLabPaths(lab, roots);
    assert.equal(paths.topology.resolvedPath, resolve(labRoot, "lab.topo"));
    assert.equal(paths.topology.exists, true);
    assert.equal(paths.startAllScript.resolvedPath, resolve(scriptPath));
    assert.equal(paths.startAllScript.base, "mcp_service_root");
    assert.equal(paths.startAllScript.exists, true);
    assert.equal(
      (
        await inspectLabPaths(lab, roots)
      ).startAllScript.base,
      "mcp_service_root",
    );
    assert.equal(
      (
        await inspectLabPaths(
          {
            ...lab,
            automation: {
              ...lab.automation,
              startAllScript: "service\\scripts\\start.ps1",
            },
          },
          roots,
        )
      ).startAllScript.base,
      "mcp_workspace_root",
    );
  });

  test("rejects lifecycle scripts outside every registered path base", async () => {
    const fixtureRoot = await mkdtemp(join(serviceRoot, ".test-paths-"));
    temporaryDirectories.push(fixtureRoot);
    const labRoot = join(fixtureRoot, "lab");
    const serviceDirectory = join(fixtureRoot, "service");
    const outsideRoot = await mkdtemp(
      join(serviceRoot, ".test-paths-outside-"),
    );
    temporaryDirectories.push(outsideRoot);
    const outsideScript = join(outsideRoot, "start.ps1");
    await mkdir(labRoot, { recursive: true });
    await mkdir(serviceDirectory, { recursive: true });
    await writeFile(outsideScript, "Write-Output outside\n", "utf8");
    const lab: LabConfig = {
      ...campusLab(),
      root: labRoot,
      topologyPath: "lab.topo",
      automation: {
        openScript: outsideScript,
        startAllScript: outsideScript,
        startMethod: "wm_command",
      },
    };

    await assert.rejects(
      () =>
        resolveRegisteredScriptPath(
          lab,
          {
            serviceRoot: serviceDirectory,
            configDirectory: join(serviceDirectory, "config"),
          },
          lab.automation.openScript,
        ),
      expectAppError("PATH_OUTSIDE_LAB"),
    );
  });
});
