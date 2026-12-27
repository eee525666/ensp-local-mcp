import assert from "node:assert/strict";
import { createServer } from "node:net";
import { describe, test } from "node:test";
import {
  type AclRuleTarget,
  HuaweiConsoleClient,
  aclRuleCommand,
  cleanCommandOutput,
  consumeConfirmationPrompts,
  consumeMorePrompts,
  extractPrompt,
  isSavedConfigurationFileMissing,
  matchesDeviceModel,
  normalizeMacAddress,
  parseAccessVlanObservation,
  parseAclRuleConfiguration,
  parseArpTable,
  parseCapwapSourceConfiguration,
  parseConsoleFacts,
  parseConfigurationView,
  parseDeviceModel,
  parseDhcpPoolConfiguration,
  parseDhcpPoolUsage,
  parseDhcpPools,
  parseEsn,
  parseIpInterfaceAddresses,
  parseInterfaceIpConfiguration,
  parseAclTable,
  parseNatConfiguration,
  parseNatInspection,
  parsePingOutput,
  parsePortIsolationObservation,
  parseOspfConfiguration,
  parseSavedPortIsolationObservation,
  parseSavedAccessVlanObservation,
  parseSavedCapwapSourceConfiguration,
  parseSavedDhcpPoolConfiguration,
  parseSavedOspfConfiguration,
  parseSavedStpPriorityConfiguration,
  parseSavedStaticRouteTable,
  parseSavedVlanifIpObservation,
  parseSavedTrunkVlanObservation,
  parseSavedVlanObservation,
  parseSaveStatus,
  parseStpBrief,
  parseStpPriorityConfiguration,
  parseSysname,
  parseSystemMac,
  parseStaticRouteTable,
  parseSwitchportObservation,
  parseTrunkVlanObservation,
  parseTrafficFilterConfiguration,
  parseVlanifIpObservation,
  parseVlanObservation,
  parseVrrpBrief,
  parseVrrpGroupConfiguration,
  parseSavedVrrpGroupConfiguration,
  parseSavedWlanApGroups,
  parseSavedWlanApRegistrationConfiguration,
  parseSavedWlanApRegistryConfiguration,
  parseWlanApGroups,
  parseWlanApRegistrationConfiguration,
  parseWlanApRegistryConfiguration,
  parseWlanApTable,
  parseWlanServiceConfiguration,
  parseSavedWlanServiceConfiguration,
  parseWlanStationTable,
  parseWlanVapTable,
  stripAnsiControlSequences,
} from "../src/console.js";

function renderTextTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => row[index]?.length ?? 0)) + 2,
  );
  return [headers, ...rows]
    .map((row) =>
      row
        .map((cell, index) => cell.padEnd(widths[index] ?? 0))
        .join("")
        .trimEnd(),
    )
    .join("\r\n");
}

const ac6005Vlan996Output = [
  "* : management-vlan",
  "---------------------",
  "VLAN ID Type         Status   MAC Learning Broadcast/Multicast/Unicast Property",
  "--------------------------------------------------------------------------------",
  "996     common       enable   enable       forward   forward   forward default",
].join("\r\n");

const ac6005Vlan996CurrentConfiguration = [
  "#",
  "vlan batch 996",
  "#",
  "vlan 996",
  " description MCP-AC-996",
  "#",
  "return",
].join("\r\n");

interface ScriptedConsoleResponses {
  currentConfiguration?: string;
  runningConfigurations?: string[];
  brief?: string;
  savedConfigurations?: string[];
  staticRoutes?: string[];
  pingOutput?: string;
  ospfConfiguration?: string[];
  ospfBrief?: string;
  dhcpPoolUsage?: string;
  capwapConfigurations?: string[];
  vlanOutputs?: Record<string, string>;
  versionText?: string;
  saveConfirmationStyle?: "immediate" | "s5700" | "ar2220";
  saveOutput?: string;
  saveBusyAttempts?: number;
  portVlanOutput?: string;
  portIsolationCommands?: boolean;
  initialPrompt?: string;
  ospfRollbackConfirmationStyle?: "s5700" | "ar2220";
  dhcpUndoConfirmationStyle?: "s5700" | "ar2220";
  vrrpBrief?: string;
  natServerCommands?: boolean;
  natStaticCommands?: boolean;
  natAddressGroupCommands?: boolean;
  natOutboundOutput?: string;
  natServerOutput?: string;
  natStaticOutput?: string;
  aclCommands?: boolean;
  trafficFilterCommands?: boolean;
  physicalInterfaceCommands?: boolean;
}

async function withScriptedConsole(
  responses: ScriptedConsoleResponses,
  action: (context: {
    port: number;
    commands: string[];
    commandTerminators: string[];
  }) => Promise<void>,
): Promise<void> {
  const commands: string[] = [];
  const commandTerminators: string[] = [];
  const runningConfigurations = [...(responses.runningConfigurations ?? [])];
  const staticRoutes = [...(responses.staticRoutes ?? [])];
  const ospfConfiguration = [...(responses.ospfConfiguration ?? [])];
  const capwapConfigurations = [...(responses.capwapConfigurations ?? [])];
  const server = createServer((socket) => {
    let buffer = "";
    let sentInitialPrompt = false;
    let runningConfigurationIndex = 0;
    let savedConfigurationIndex = 0;
    let capwapConfigurationIndex = 0;
    let pendingUndoOspf: number | null = null;
    let awaitingSaveConfirmation: "s5700" | "ar2220" | null = null;
    let awaitingSaveFileName = false;
    let saveAttempts = 0;
    let awaitingDhcpUndoConfirmation = false;
    let awaitingWlanApConfirmation = false;
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let terminatorIndex = buffer.indexOf("\r\n");
      let terminatorLength = 2;
      const carriageReturnIndex = buffer.indexOf("\r");
      if (
        carriageReturnIndex >= 0 &&
        (terminatorIndex < 0 || carriageReturnIndex < terminatorIndex)
      ) {
        terminatorIndex = carriageReturnIndex;
        terminatorLength = 1;
      }
      while (terminatorIndex >= 0) {
        const currentTerminatorLength = terminatorLength;
        const line = buffer.slice(0, terminatorIndex);
        buffer = buffer.slice(terminatorIndex + currentTerminatorLength);
        terminatorIndex = buffer.indexOf("\r\n");
        terminatorLength = 2;
        const nextCarriageReturnIndex = buffer.indexOf("\r");
        if (
          nextCarriageReturnIndex >= 0 &&
          (terminatorIndex < 0 || nextCarriageReturnIndex < terminatorIndex)
        ) {
          terminatorIndex = nextCarriageReturnIndex;
          terminatorLength = 1;
        }
        if (line.length === 0 && awaitingSaveFileName) {
          awaitingSaveFileName = false;
          socket.write(
            `\r\n${responses.saveOutput ?? "Save the configuration successfully."}\r\n<Huawei>`,
          );
          continue;
        }
        if (line.length === 0) {
          if (!sentInitialPrompt) {
            sentInitialPrompt = true;
            socket.write(responses.initialPrompt ?? "<Huawei>");
          }
          continue;
        }
        commands.push(line);
        commandTerminators.push(
          currentTerminatorLength === 1 ? "CR" : "CRLF",
        );
        if (awaitingWlanApConfirmation && /^Y$/i.test(line.trim())) {
          awaitingWlanApConfirmation = false;
          socket.write("\r\n[Huawei]");
        } else if (awaitingSaveConfirmation !== null && /^Y$/i.test(line.trim())) {
          awaitingSaveConfirmation = null;
          awaitingSaveFileName = true;
          socket.write(
            "\r\nInfo: Please input the file name ( *.cfg, *.zip ) [vrpcfg.zip]:",
          );
        } else if (
          awaitingDhcpUndoConfirmation &&
          /^Y$/i.test(line.trim())
        ) {
          awaitingDhcpUndoConfirmation = false;
          socket.write("\r\n[Huawei]");
        } else if (pendingUndoOspf !== null && /^Y$/i.test(line.trim())) {
          const start = ospfConfiguration.findIndex(
            (entry) => entry.trim() === `ospf ${pendingUndoOspf}`,
          );
          if (start >= 0) {
            let end = start + 1;
            while (
              end < ospfConfiguration.length &&
              /^\s+/.test(ospfConfiguration[end] ?? "")
            ) {
              end += 1;
            }
            ospfConfiguration.splice(start, end - start);
          }
          pendingUndoOspf = null;
          socket.write("\r\n[Huawei]");
        } else if (line === "display version") {
          const versionText =
            responses.versionText ??
            "Huawei Versatile Routing Platform Software\r\nQuidway S5700-28C-HI";
          socket.write(
            `display version\r\n${versionText}\r\n<Huawei>`,
          );
        } else if (/^display vlan \d+$/.test(line)) {
          const vlanId = line.slice("display vlan ".length);
          socket.write(
            `${responses.vlanOutputs?.[vlanId] ?? "Error: The VLAN does not exist."}\r\n<Huawei>`,
          );
        } else if (line === "display port vlan" || /^display port vlan \S+$/.test(line)) {
          socket.write(
            `${responses.portVlanOutput ?? "Port                    Link Type    PVID  Trunk VLAN List\\r\\nGigabitEthernet0/0/24   access       10    -"}\r\n<Huawei>`,
          );
        } else if (
          /^display current-configuration interface Vlanif\d+$/.test(line)
        ) {
          socket.write(
            `${responses.currentConfiguration ?? "Error: Wrong parameter found at ^ position."}\r\n<Huawei>`,
          );
        } else if (/^display current-configuration interface \S+$/.test(line)) {
          socket.write(
            `${responses.currentConfiguration ?? ""}\r\n<Huawei>`,
          );
        } else if (line === "display ip interface brief") {
          socket.write(
            `${responses.brief ?? "Error: Unrecognized command found at '^' position."}\r\n<Huawei>`,
          );
        } else if (line === "display vrrp brief") {
          socket.write(`${responses.vrrpBrief ?? ""}\r\n<Huawei>`);
        } else if (line === "display current-configuration") {
          const runningConfiguration =
            runningConfigurations[
              Math.min(
                runningConfigurationIndex,
                runningConfigurations.length - 1,
              )
            ] ?? "";
          runningConfigurationIndex += 1;
          socket.write(`${runningConfiguration}\r\n<Huawei>`);
        } else if (line === "display nat outbound") {
          socket.write(
            `${responses.natOutboundOutput ?? "Info: No outbound NAT is configured."}\r\n<Huawei>`,
          );
        } else if (line === "display nat server") {
          socket.write(
            `${responses.natServerOutput ?? "Info: No NAT server is configured."}\r\n<Huawei>`,
          );
        } else if (line === "display nat static") {
          socket.write(
            `${responses.natStaticOutput ?? "Info: No static NAT is configured."}\r\n<Huawei>`,
          );
        } else if (line === "display saved-configuration") {
          const savedConfigurations = responses.savedConfigurations ?? [
            "Error: The saved-configuration file does not exist.",
          ];
          const savedConfiguration =
            savedConfigurations[
              Math.min(savedConfigurationIndex, savedConfigurations.length - 1)
            ] ?? "Error: The saved-configuration file does not exist.";
          savedConfigurationIndex += 1;
          socket.write(`${savedConfiguration}\r\n<Huawei>`);
        } else if (
          line === "display current-configuration | include ip route-static"
        ) {
          socket.write(`${staticRoutes.join("\r\n")}\r\n<Huawei>`);
        } else if (
          line ===
          "display current-configuration | include capwap source interface"
        ) {
          const capwapConfiguration =
            capwapConfigurations[
              Math.min(
                capwapConfigurationIndex,
                capwapConfigurations.length - 1,
              )
            ] ?? "";
          capwapConfigurationIndex += 1;
          socket.write(`${capwapConfiguration}\r\n<Huawei>`);
        } else if (
          /^ap-group (?!name\s)\S+$/.test(line) ||
          /^undo ap ap-id \d+$/.test(line)
        ) {
          awaitingWlanApConfirmation = true;
          socket.write(
            "\r\nWarning: This operation may affect online users. Whether to continue? [Y/N]:",
          );
        } else if (
          /^ap-id \d+ ap-mac \S+$/.test(line) ||
          /^ap-name \S+$/.test(line)
        ) {
          socket.write("[Huawei]");
        } else if (
          line === "wlan" ||
          line === "quit" ||
          /^(?:security-profile|ssid-profile|vap-profile|ap-group) name \S+$/.test(
            line,
          ) ||
          /^security (?:open|wpa2 psk pass-phrase \S+ aes)$/.test(line) ||
          /^ssid \S+$/.test(line) ||
          /^forward-mode (?:direct-forward|tunnel)$/.test(line) ||
          /^service-vlan vlan-id \d+$/.test(line) ||
          /^ssid-profile \S+$/.test(line) ||
          /^security-profile \S+$/.test(line) ||
          /^vap-profile \S+ wlan \d+ radio (?:0|1|all)$/.test(line) ||
          /^undo vap-profile \S+ wlan \d+ radio (?:0|1|all)$/.test(line) ||
          /^undo vap-profile name \S+$/.test(line) ||
          /^undo ssid-profile name \S+$/.test(line) ||
          /^undo security-profile name \S+$/.test(line) ||
          /^undo ap-group name \S+$/.test(line) ||
          /^(?:undo )?capwap source interface vlanif \d+$/.test(line)
        ) {
          socket.write("[Huawei]");
        } else if (
          responses.natServerCommands === true &&
          (/^interface \S+$/.test(line) ||
            /^(?:undo )?nat server protocol (?:tcp|udp) .+$/.test(line))
        ) {
          socket.write("[Huawei]");
        } else if (
          responses.natStaticCommands === true &&
          (/^interface \S+$/.test(line) ||
            /^(?:undo )?nat static global \S+ inside \S+(?: netmask \S+)?$/.test(
              line,
            ))
        ) {
          socket.write("[Huawei]");
        } else if (
          responses.natAddressGroupCommands === true &&
          (/^interface \S+$/.test(line) ||
            /^nat address-group \d+ \S+ \S+$/.test(line) ||
            /^nat outbound \d+ address-group \d+(?: no-pat)?$/.test(line) ||
            /^undo nat outbound \d+ address-group \d+(?: no-pat)?$/.test(line) ||
            /^undo nat address-group \d+$/.test(line))
        ) {
          socket.write("[Huawei]");
        } else if (
          responses.physicalInterfaceCommands === true &&
          (/^interface (?:GigabitEthernet|XGigabitEthernet|Ethernet)\d+(?:\/\d+){1,3}$/.test(
            line,
          ) ||
            /^ip address \S+ \S+$/.test(line) ||
            line === "undo ip address")
        ) {
          socket.write("[Huawei]");
        } else if (
          responses.portIsolationCommands === true &&
          (/^interface (?:GigabitEthernet|XGigabitEthernet|Ethernet|10GE|40GE|100GE)\d+(?:\/\d+){1,3}$/.test(
            line,
          ) ||
            /^(?:undo )?port-isolate enable group \d+$/.test(line))
        ) {
          socket.write("[Huawei]");
        } else if (
          responses.aclCommands === true &&
          (/^acl number \d+$/.test(line) ||
            /^rule \d+ (?:permit|deny)\b.+$/.test(line) ||
            /^undo rule \d+$/.test(line) ||
            /^undo acl number \d+$/.test(line))
        ) {
          socket.write("[Huawei]");
        } else if (
          responses.trafficFilterCommands === true &&
          (/^interface \S+$/.test(line) ||
            /^traffic-filter (?:inbound|outbound) acl \d+$/.test(line) ||
            /^undo traffic-filter (?:inbound|outbound)$/.test(line))
        ) {
          socket.write("[Huawei]");
        } else if (line === "system-view") {
          socket.write("[Huawei]");
        } else if (line === "return") {
          socket.write("<Huawei>");
        } else if (
          line === "display current-configuration configuration ospf"
        ) {
          socket.write(`${ospfConfiguration.join("\r\n")}\r\n<Huawei>`);
        } else if (line === "display ospf brief") {
          socket.write(`${responses.ospfBrief ?? ""}\r\n<Huawei>`);
        } else if (line === "display ip pool") {
          socket.write(
            `${responses.dhcpPoolUsage ?? "Info: No address pool has been configured."}\r\n<Huawei>`,
          );
        } else if (/^ospf \d+$/.test(line)) {
          if (!ospfConfiguration.includes(line)) {
            ospfConfiguration.push(line);
          }
          socket.write("[Huawei]");
        } else if (/^area \S+$/.test(line)) {
          const areaLine = ` ${line}`;
          if (!ospfConfiguration.includes(areaLine)) {
            ospfConfiguration.push(areaLine);
          }
          socket.write("[Huawei]");
        } else if (/^network \S+ \S+$/.test(line)) {
          ospfConfiguration.push(`  ${line}`);
          socket.write("[Huawei]");
        } else if (/^undo network \S+ \S+$/.test(line)) {
          const networkLine = `  ${line.slice("undo ".length)}`;
          const index = ospfConfiguration.indexOf(networkLine);
          if (index >= 0) {
            ospfConfiguration.splice(index, 1);
          }
          socket.write("[Huawei]");
        } else if (
          /^authentication-mode (?:md5|hmac-md5)\s+\d+\s+cipher\s+\S+$/.test(
            line,
          ) ||
          /^authentication-mode simple\s+cipher\s+\S+$/.test(line)
        ) {
          let areaIndex = -1;
          for (let index = ospfConfiguration.length - 1; index >= 0; index -= 1) {
            if (/^\s+area\s+\S+$/.test(ospfConfiguration[index] ?? "")) {
              areaIndex = index;
              break;
            }
          }
          if (areaIndex >= 0) {
            ospfConfiguration.splice(
              areaIndex + 1,
              0,
              `  ${line.replace(/\s+cipher\s+\S+$/, " cipher %$%$FAKE-CIPHER")}`,
            );
          }
          socket.write("[Huawei]");
        } else if (line === "undo authentication-mode") {
          const authIndex = ospfConfiguration.findIndex((entry) =>
            /^\s+authentication-mode\b/.test(entry),
          );
          if (authIndex >= 0) {
            ospfConfiguration.splice(authIndex, 1);
          }
          socket.write("[Huawei]");
        } else if (/^undo ospf \d+$/.test(line)) {
          pendingUndoOspf = Number(line.split(" ")[2]);
          socket.write(
            responses.ospfRollbackConfirmationStyle === "ar2220"
              ? "Are you sure to continue? (y/n)[n]:"
              : "Continue? [Y/N]",
          );
        } else if (line === "undo dhcp enable") {
          awaitingDhcpUndoConfirmation = true;
          socket.write(
            responses.dhcpUndoConfirmationStyle === "ar2220"
              ? "Are you sure to continue? (y/n)[n]:"
              : "Continue? [Y/N]",
          );
        } else if (line.startsWith("ip route-static ")) {
          staticRoutes.push(line);
          socket.write("[Huawei]");
        } else if (line.startsWith("undo ip route-static ")) {
          const route = line.slice("undo ".length);
          const index = staticRoutes.indexOf(route);
          if (index >= 0) {
            staticRoutes.splice(index, 1);
          }
          socket.write("[Huawei]");
        } else if (line === "save") {
          const busy = saveAttempts < (responses.saveBusyAttempts ?? 0);
          saveAttempts += 1;
          if (busy) {
            socket.write(
              "save\r\nError: System is busy, please execute this command after a while.\r\n<Huawei>",
            );
          } else if (responses.saveConfirmationStyle === "ar2220") {
            awaitingSaveConfirmation = "ar2220";
            socket.write(
              "save\r\nThe current configuration will be written to the device.\r\nAre you sure to continue? (y/n)[n]:",
            );
          } else if (responses.saveConfirmationStyle === "s5700") {
            awaitingSaveConfirmation = "s5700";
            socket.write(
              "save\r\nThe current configuration will be written to the device.\r\nAre you sure to continue?[Y/N]",
            );
          } else {
            socket.write(
              `save\r\nThe current configuration will be written to the device.\r\n${responses.saveOutput ?? "Save the configuration successfully."}\r\n<Huawei>`,
            );
          }
        } else if (line.startsWith("ping ")) {
          socket.write(
            `${responses.pingOutput ?? "Error: Unrecognized command found at '^' position."}\r\n<Huawei>`,
          );
        } else {
          socket.write(
            "Error: Unrecognized command found at '^' position.\r\n<Huawei>",
          );
        }
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("Scripted console server did not expose a TCP port.");
  }
  try {
    await action({ port: address.port, commands, commandTerminators });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("Huawei console parsing", () => {
  test("extracts the final Huawei prompt and removes prompt tails", () => {
    const text = "display version\r\nHuawei AR2220\r\n<Huawei>";
    assert.equal(extractPrompt(text), "<Huawei>");
    assert.equal(cleanCommandOutput(text, "display version"), "Huawei AR2220");
  });

  test("normalizes a console left in system view before reading version", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      { initialPrompt: "[Huawei]" },
      async ({ port, commands, commandTerminators }) => {
        await client.readIdentity({
          port,
          expectedModel: "S5700",
        });
        assert.deepEqual(commands.slice(0, 2), [
          "return",
          "display version",
        ]);
        assert.equal(commandTerminators[0], "CR");
      },
    );
  });

  test("matches exact model families case-insensitively", () => {
    assert.equal(
      matchesDeviceModel("Huawei AR2220 Router uptime is 0 week", "AR2220"),
      true,
    );
    assert.equal(
      matchesDeviceModel("Quidway S5700-28C-HI Routing Switch", "S5700"),
      true,
    );
    assert.equal(
      matchesDeviceModel(
        "Huawei Versatile Routing Platform Software VRP (R) Version 5.160 (AC6005 V200R005C10SPC700)",
        "AC6005",
      ),
      true,
    );
    assert.equal(
      matchesDeviceModel("Huawei AC6605 Wireless Access Controller", "AC6605"),
      true,
    );
    assert.equal(
      matchesDeviceModel("Huawei AR2220 Router uptime is 0 week", "Router"),
      true,
    );
    assert.equal(
      matchesDeviceModel(
        "Huawei Versatile Routing Platform Software VRP (R) Version 5.110 (AR2220 V200R003C00SPC200)",
        "Router",
      ),
      true,
    );
    assert.equal(
      matchesDeviceModel(
        "Huawei Versatile Routing Platform Software\r\nVRP (R) software, Version 5.110 (eNSP V100R001C00)\r\nCopyright (c) 2000-2011 HUAWEI TECH CO., LTD",
        "Router",
      ),
      true,
    );
    assert.equal(matchesDeviceModel("Quidway S3700", "S5700"), false);
    assert.equal(matchesDeviceModel("Huawei AC6605", "AC6005"), false);
    assert.equal(
      matchesDeviceModel("Quidway S5700-28C-HI Routing Switch", "Router"),
      false,
    );
    assert.equal(
      matchesDeviceModel(
        "Huawei Versatile Routing Platform Software VRP (R) Version 5.160 (AC6005 V200R005C10SPC700)",
        "Router",
      ),
      false,
    );
    assert.equal(matchesDeviceModel("Huawei PC", "Router"), false);
    assert.equal(matchesDeviceModel("Huawei Server", "Router"), false);
  });

  test("parses physical interface IPv4 state across indented delimiters and pager residue", () => {
    const command = "display current-configuration";
    const output = [
      command,
      "#",
      "interface GigabitEthernet0/0/1",
      " ip address 198.18.89.254 255.255.255.0",
      "---- More ----",
      "\u001B[42D                                          \u001B[42D",
      "  #",
      "  interface GigabitEthernet0/0/0",
      "   ip address 198.18.89.1 255.255.255.0",
      "  #",
      "  return",
      "<Huawei>",
    ].join("\r\n");

    const observation = parseInterfaceIpConfiguration(
      "GigabitEthernet0/0/0",
      cleanCommandOutput(output, command),
      "<Huawei>",
    );
    assert.equal(observation.exists, true);
    assert.equal(observation.ipAddress, "198.18.89.1");
    assert.equal(observation.prefixLength, 24);
    assert.equal(observation.subnetMask, "255.255.255.0");
  });

  test("treats a missing saved physical interface block as addressless", () => {
    const observation = parseInterfaceIpConfiguration(
      "GigabitEthernet0/0/0",
      [
        "#",
        "interface GigabitEthernet0/0/1",
        " ip address 198.18.89.254 255.255.255.0",
        "#",
        "return",
      ].join("\r\n"),
      "<Huawei>",
      true,
    );
    assert.equal(observation.exists, false);
    assert.equal(observation.ipAddress, null);
    assert.equal(observation.prefixLength, null);
  });

  test("applies a fixed physical-interface IPv4 command on a generic VRP Router", async () => {
    const before = [
      "#",
      "interface GigabitEthernet0/0/0",
      "#",
      "return",
    ].join("\r\n");
    const after = [
      "#",
      "interface GigabitEthernet0/0/0",
      " ip address 198.18.89.1 255.255.255.0",
      "#",
      "return",
    ].join("\r\n");
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nVRP (R) software, Version 5.110 (eNSP V100R001C00)",
        runningConfigurations: [before, after],
        physicalInterfaceCommands: true,
      },
      async ({ port, commands }) => {
        const result = await client.applyInterfaceIp({
          port,
          expectedModel: "Router",
          interfaceName: "GigabitEthernet0/0/0",
          ipAddress: "198.18.89.1",
          prefixLength: 24,
          subnetMask: "255.255.255.0",
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.ipAddress, "198.18.89.1");
        assert.equal(result.after?.prefixLength, 24);
        assert.equal(
          commands.includes("ip address 198.18.89.1 255.255.255.0"),
          true,
        );
      },
    );
  });

  test("rolls back a physical-interface IPv4 command to the addressless state", async () => {
    const configured = [
      "#",
      "interface GigabitEthernet0/0/0",
      " ip address 198.18.89.1 255.255.255.0",
      "#",
      "return",
    ].join("\r\n");
    const baseline = [
      "#",
      "interface GigabitEthernet0/0/0",
      "#",
      "return",
    ].join("\r\n");
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nVRP (R) software, Version 5.110 (eNSP V100R001C00)",
        runningConfigurations: [configured, baseline],
        physicalInterfaceCommands: true,
      },
      async ({ port, commands }) => {
        const result = await client.rollbackInterfaceIp({
          port,
          expectedModel: "Router",
          interfaceName: "GigabitEthernet0/0/0",
          restore: {
            exists: true,
            ipAddress: null,
            prefixLength: null,
            subnetMask: null,
          },
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.exists, true);
        assert.equal(result.after?.ipAddress, null);
        assert.equal(commands.includes("undo ip address"), true);
      },
    );
  });

  test("parses interface rows and summary counts", () => {
    const facts = parseConsoleFacts(
      "interfaces",
      [
        "Interface IP Address/Mask Physical Protocol",
        "GigabitEthernet0/0/0 unassigned up down",
        "Vlanif1 10.0.0.1/24 up up",
      ].join("\n"),
    ) as {
      interfaceCount: number;
      physicalUpCount: number;
      protocolUpCount: number;
    };
    assert.equal(facts.interfaceCount, 2);
    assert.equal(facts.physicalUpCount, 2);
    assert.equal(facts.protocolUpCount, 1);
  });

  test("parses VLAN totals and route rows", () => {
    const vlanFacts = parseConsoleFacts("vlans", "The total number of vlans is : 3") as {
      vlanCount: number | null;
    };
    assert.equal(vlanFacts.vlanCount, 3);

    const routeFacts = parseConsoleFacts(
      "routes",
      "0.0.0.0/0 Static 60 0 RD 10.0.0.1 Vlanif10",
    ) as {
      routeCount: number;
      routes: Array<{ destination: string }>;
    };
    assert.equal(routeFacts.routeCount, 1);
    assert.equal(routeFacts.routes[0]?.destination, "0.0.0.0/0");
  });

  test("parses STP roles and explicitly lists discarding ports", () => {
    const facts = parseStpBrief(
      [
        "MSTID Port                    Role STP State  Protection",
        "0     GigabitEthernet0/0/1     ROOT FORWARDING NONE",
        "0     GigabitEthernet0/0/24    ALTE DISCARDING NONE",
        "1     GigabitEthernet0/0/24    BACK DISCARDING ROOT",
      ].join("\r\n"),
    );
    assert.equal(facts.portCount, 3);
    assert.equal(facts.forwardingCount, 1);
    assert.equal(facts.discardingCount, 2);
    assert.deepEqual(facts.discardingPorts, ["GigabitEthernet0/0/24"]);
    assert.deepEqual(
      (facts.entries as unknown as Array<Record<string, unknown>>)[1],
      {
        msti: 0,
        port: "GigabitEthernet0/0/24",
        role: "ALTE",
        stpState: "DISCARDING",
        protection: "NONE",
      },
    );

    const disabled = parseStpBrief("Info: The STP process is disabled.");
    assert.equal(disabled.portCount, 0);
    assert.deepEqual(disabled.discardingPorts, []);
  });

  test("parses Huawei VRRP brief groups and empty tables", () => {
    const facts = parseVrrpBrief(
      [
        "Total: 2",
        "VRID State   Interface       Type    Virtual IP",
        "98   Master  Vlanif998       Normal  198.18.98.254",
        "99   Backup  Vlanif999       Normal  198.18.99.254",
      ].join("\r\n"),
    );
    assert.equal(facts.groupCount, 2);
    assert.deepEqual(facts.groups[0], {
      interfaceName: "Vlanif998",
      vrid: 98,
      state: "MASTER",
      type: "Normal",
      virtualIp: "198.18.98.254",
    });

    const empty = parseVrrpBrief("Info: No VRRP group is configured.");
    assert.equal(empty.groupCount, 0);
    assert.deepEqual(empty.groups, []);
  });

  test("parses Huawei WLAN AP tables and rejects non-AC CLI errors", () => {
    const facts = parseWlanApTable(
      renderTextTable(
        ["ID", "MAC", "Name", "Group", "IP", "Type", "State"],
        [
          [
            "0",
            "00E0-FC00-0001",
            "AP1",
            "default",
            "10.1.10.2",
            "AP2050",
            "nor",
          ],
          [
            "1",
            "00E0-FC00-0002",
            "AP2",
            "default",
            "10.1.10.3",
            "AP2050",
            "fault",
          ],
        ],
      ),
    );
    assert.equal(facts.apCount, 2);
    assert.equal(facts.onlineCount, 1);
    assert.deepEqual(facts.entries[0], {
      apId: 0,
      macAddress: "00E0-FC00-0001",
      name: "AP1",
      group: "default",
      ipAddress: "10.1.10.2",
      type: "AP2050",
      state: "nor",
      staCount: null,
      uptime: null,
    });
    assert.equal(facts.entries[1]?.state, "fault");

    const empty = parseConsoleFacts(
      "wlan_ap",
      "Info: No AP is configured.",
    ) as unknown as { apCount: number; entries: unknown[] };
    assert.equal(empty.apCount, 0);
    assert.deepEqual(empty.entries, []);
    assert.throws(
      () =>
        parseWlanApTable(
          "Error: Unrecognized command found at '^' position.",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "VIEW_UNSUPPORTED",
    );
  });

  test("parses AC6605 V200R007 AP tables with STA and uptime columns", () => {
    const facts = parseWlanApTable(
      renderTextTable(
        [
          "AP ID",
          "AP name",
          "AP MAC",
          "Group",
          "IP Address",
          "Type",
          "State",
          "STA",
          "Uptime",
        ],
        [
          [
            "0",
            "area-1",
            "0200-5E00-0001",
            "default",
            "198.18.96.2",
            "AP4050DN",
            "nor",
            "0",
            "13m:19s",
          ],
          [
            "1",
            "area-2",
            "0200-5E00-0002",
            "default",
            "198.18.96.3",
            "AP4050DN",
            "nor",
            "0",
            "8m:42s",
          ],
        ],
      ),
    );
    assert.equal(facts.apCount, 2);
    assert.equal(facts.onlineCount, 2);
    assert.deepEqual(
      facts.entries.map((entry) => ({
        name: entry.name,
        state: entry.state,
        staCount: entry.staCount,
        uptime: entry.uptime,
      })),
      [
        {
          name: "area-1",
          state: "nor",
          staCount: 0,
          uptime: "13m:19s",
        },
        {
          name: "area-2",
          state: "nor",
          staCount: 0,
          uptime: "8m:42s",
        },
      ],
    );
  });

  test("parses AC6005 AP registrations and normalizes Huawei MAC formats", () => {
    const configuration = [
      "wlan",
      " security-profile name mcp_wlan_test",
      "  security wpa2 psk pass-phrase %$%$CIPHER%$%$ aes",
      " ap-group name mcp_ap_group",
      "  radio 0",
      "   vap-profile mcp_wlan_test wlan 1",
      " ap-id 99 type-id 35 ap-mac 0200-5e00-0099",
      "  ap-name MCP-TEST-AP99",
      "  ap-group mcp_ap_group",
      " ap-id 100 type-id 35 ap-mac 02:00:5e:00:01:00",
      "  ap-name MCP-TEST-AP100",
      "  ap-group mcp_ap_group",
      "#",
      "interface Vlanif996",
      " description unrelated",
    ].join("\r\n");
    const observation = parseWlanApRegistrationConfiguration(
      99,
      configuration,
      "<Huawei>",
    );
    assert.deepEqual(
      {
        apId: observation.apId,
        exists: observation.exists,
        macAddress: observation.macAddress,
        name: observation.name,
        group: observation.group,
      },
      {
        apId: 99,
        exists: true,
        macAddress: "0200-5e00-0099",
        name: "MCP-TEST-AP99",
        group: "mcp_ap_group",
      },
    );

    const registry = parseWlanApRegistryConfiguration(
      configuration,
      "<Huawei>",
    );
    assert.equal(registry.length, 2);
    assert.equal(registry[1]?.macAddress, "0200-5e00-0100");
    assert.equal(
      parseWlanApGroups(configuration, "<Huawei>").groups.includes(
        "mcp_ap_group",
      ),
      true,
    );
  });

  test("distinguishes missing and rejected saved WLAN AP configurations", () => {
    for (const missingText of [
      "Error: The saved-configuration file does not exist.",
      "There is no correct configuration file in FLASH",
    ]) {
      const observation = parseSavedWlanApRegistrationConfiguration(
        99,
        missingText,
        "<Huawei>",
      );
      assert.equal(observation.exists, false);
      assert.equal(observation.macAddress, null);
      assert.equal(observation.name, null);
      assert.equal(observation.group, null);
      assert.deepEqual(
        parseSavedWlanApRegistryConfiguration(missingText, "<Huawei>"),
        [],
      );
      assert.deepEqual(
        parseSavedWlanApGroups(missingText, "<Huawei>").groups,
        [],
      );
    }

    for (const parser of [
      () =>
        parseWlanApRegistrationConfiguration(
          99,
          "Error: Wrong parameter found at '^' position.",
          "<Huawei>",
        ),
      () =>
        parseSavedWlanApRegistrationConfiguration(
          99,
          "Error: Wrong parameter found at '^' position.",
          "<Huawei>",
        ),
    ]) {
      assert.throws(
        parser,
        (error: unknown) =>
          error instanceof Error &&
          "code" in error &&
          (error.code === "CLI_COMMAND_REJECTED" ||
            error.code === "CONFIGURATION_SAVE_VERIFY_FAILED"),
      );
    }
  });

  test("parses Huawei WLAN VAP tables and empty Info responses", () => {
    const facts = parseWlanVapTable(
      renderTextTable(
        ["AP ID", "AP Name", "Radio", "WLAN ID", "SSID", "Status", "VLAN", "BSSID"],
        [
          [
            "0",
            "AP1",
            "0",
            "1",
            "CAMPUS-WLAN",
            "ON",
            "100",
            "00E0-FC00-0001",
          ],
          [
            "1",
            "AP2",
            "1",
            "2",
            "CAMPUS-GUEST",
            "OFF",
            "200",
            "00E0-FC00-0002",
          ],
        ],
      ),
    );
    assert.equal(facts.vapCount, 2);
    assert.deepEqual(facts.entries[0], {
      apId: 0,
      apName: "AP1",
      radio: 0,
      wlanId: 1,
      ssid: "CAMPUS-WLAN",
      status: "ON",
      authType: null,
      staCount: null,
      vlan: 100,
      bssid: "00E0-FC00-0001",
    });

    const empty = parseWlanVapTable("Info: No VAP is configured.");
    assert.equal(empty.vapCount, 0);
    assert.deepEqual(empty.entries, []);
    assert.throws(
      () =>
        parseWlanVapTable(
          "Error: Wrong parameter found at '^' position.",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "VIEW_UNSUPPORTED",
    );
  });

  test("parses AC6605 V200R007 VAP columns and aggregates SSIDs", () => {
    const facts = parseWlanVapTable(
      renderTextTable(
        [
          "AP ID",
          "AP name",
          "RfID",
          "WID",
          "BSSID",
          "Status",
          "Auth type",
          "STA",
          "SSID",
        ],
        [
          [
            "0",
            "area-1",
            "0",
            "1",
            "0200-5E00-0001",
            "ON",
            "WPA/WPA2-PSK",
            "0",
            "wlan-net",
          ],
          [
            "1",
            "area-2",
            "1",
            "1",
            "0200-5E00-0002",
            "ON",
            "WPA/WPA2-PSK",
            "2",
            "wlan-net",
          ],
        ],
      ),
    );
    assert.equal(facts.vapCount, 2);
    assert.deepEqual(facts.entries, [
      {
        apId: 0,
        apName: "area-1",
        radio: 0,
        wlanId: 1,
        ssid: "wlan-net",
        status: "ON",
        authType: "WPA/WPA2-PSK",
        staCount: 0,
        vlan: null,
        bssid: "0200-5E00-0001",
      },
      {
        apId: 1,
        apName: "area-2",
        radio: 1,
        wlanId: 1,
        ssid: "wlan-net",
        status: "ON",
        authType: "WPA/WPA2-PSK",
        staCount: 2,
        vlan: null,
        bssid: "0200-5E00-0002",
      },
    ]);
    assert.deepEqual(facts.bySsid, { "wlan-net": 2 });
    assert.deepEqual(facts.ssids, ["wlan-net"]);
  });

  test("parses Huawei WLAN station tables and empty Info responses", () => {
    const facts = parseWlanStationTable(
      renderTextTable(
        ["STA MAC", "AP Name", "Radio", "SSID", "VLAN", "IP Address"],
        [
          [
            "5489-98AA-BBCC",
            "AP1",
            "0",
            "CAMPUS-WLAN",
            "100",
            "10.1.10.20",
          ],
        ],
      ),
    );
    assert.equal(facts.stationCount, 1);
    assert.deepEqual(facts.entries[0], {
      macAddress: "5489-98AA-BBCC",
      apName: "AP1",
      radio: 0,
      ssid: "CAMPUS-WLAN",
      vlan: 100,
      ipAddress: "10.1.10.20",
    });

    const empty = parseWlanStationTable("Info: No station is online.");
    assert.equal(empty.stationCount, 0);
    assert.deepEqual(empty.entries, []);
    assert.throws(
      () =>
        parseWlanStationTable(
          "Error: Unrecognized command found at '^' position.",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "VIEW_UNSUPPORTED",
    );
  });

  test("parses CAPWAP source syntax variants and missing saved files", () => {
    assert.deepEqual(
      parseCapwapSourceConfiguration(
        "capwap source interface vlanif996",
        "<Huawei>",
      ),
      {
        exists: true,
        vlanId: 996,
        prompt: "<Huawei>",
        output: "capwap source interface vlanif996",
      },
    );
    assert.equal(
      parseCapwapSourceConfiguration(
        " capwap source interface vlanif 997 ",
        "<Huawei>",
      ).vlanId,
      997,
    );
    assert.equal(
      parseSavedCapwapSourceConfiguration(
        "Error: The saved-configuration file does not exist.",
        "<Huawei>",
      ).exists,
      false,
    );
    assert.throws(
      () =>
        parseSavedCapwapSourceConfiguration(
          "Error: Unrecognized command found at '^' position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CONFIGURATION_SAVE_VERIFY_FAILED",
    );
  });

  test("parses V200R007 WLAN template blocks and preserves cipher redaction", () => {
    const configuration = [
      "#",
      "wlan",
      " security-profile name mcp_wlan_test",
      "  security wpa2 psk pass-phrase %$%$SECRET-CIPHER%$%$ aes",
      " #",
      " ssid-profile name mcp_wlan_test",
      "  ssid MCP-TEST-WIFI",
      " #",
      " vap-profile name mcp_wlan_test",
      "  service-vlan vlan-id 997",
      "  ssid-profile mcp_wlan_test",
      "  security-profile mcp_wlan_test",
      " #",
      " ap-group name mcp_ap_group",
      "  vap-profile mcp_wlan_test wlan 1 radio 0",
      "  vap-profile mcp_wlan_test wlan 1 radio 1",
      "#",
      "interface Vlanif996",
      " description unrelated",
    ].join("\r\n");
    const observation = parseWlanServiceConfiguration(
      "mcp_wlan_test",
      "mcp_ap_group",
      1,
      "all",
      configuration,
      "<Huawei>",
    );
    assert.equal(observation.apGroupExists, true);
    assert.equal(observation.bindingExists, true);
    assert.equal(observation.exists, true);
    assert.equal(observation.ssid, "MCP-TEST-WIFI");
    assert.equal(observation.serviceVlanId, 997);
    assert.equal(observation.forwardMode, "direct-forward");
    assert.equal(observation.securityMode, "wpa2-psk-aes");
    assert.equal(observation.hasCipher, true);
    assert.equal(observation.cipher, "%$%$SECRET-CIPHER%$%$");

    const savedObservation = parseSavedWlanServiceConfiguration(
      "mcp_wlan_test",
      "mcp_ap_group",
      1,
      "all",
      configuration,
      "<Huawei>",
    );
    assert.equal(savedObservation.bindingExists, true);
    assert.equal(savedObservation.forwardMode, "direct-forward");

    const missing = parseSavedWlanServiceConfiguration(
      "mcp_wlan_test",
      "mcp_ap_group",
      1,
      "all",
      "There is no correct configuration file in FLASH",
      "<Huawei>",
    );
    assert.equal(missing.exists, false);
    assert.equal(missing.apGroupExists, false);
    assert.equal(missing.securityProfileExists, false);
    assert.equal(missing.serviceVlanId, null);

    assert.throws(
      () =>
        parseSavedWlanServiceConfiguration(
          "mcp_wlan_test",
          "mcp_ap_group",
          1,
          "all",
          "Error: Wrong parameter found at '^' position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CONFIGURATION_SAVE_VERIFY_FAILED",
    );
  });

  test("defaults an omitted AC6005 security-profile mode to open", () => {
    const configuration = [
      "#",
      "wlan",
      " security-profile name mcp_wlan_test",
      " #",
      " ssid-profile name mcp_wlan_test",
      "  ssid MCP-TEST-WIFI",
      " #",
      " vap-profile name mcp_wlan_test",
      "  service-vlan vlan-id 997",
      "  ssid-profile mcp_wlan_test",
      "  security-profile mcp_wlan_test",
      " #",
      " ap-group name mcp_ap_group",
      "  vap-profile mcp_wlan_test wlan 1 radio 0",
      "  vap-profile mcp_wlan_test wlan 1 radio 1",
      "#",
    ].join("\r\n");

    for (const parser of [
      parseWlanServiceConfiguration,
      parseSavedWlanServiceConfiguration,
    ]) {
      const observation = parser(
        "mcp_wlan_test",
        "mcp_ap_group",
        1,
        "all",
        configuration,
        "<Huawei>",
      );
      assert.equal(observation.securityProfileExists, true);
      assert.equal(observation.securityMode, "open");
      assert.equal(observation.hasCipher, false);
    }
  });

  test("parses nested AC6005 radio sub-blocks in ap-group WLAN bindings", () => {
    const configuration = [
      "#",
      "wlan",
      " security-profile name mcp_wlan_test",
      "  security wpa2 psk pass-phrase %$%$SECRET-CIPHER%$%$ aes",
      " #",
      " ssid-profile name mcp_wlan_test",
      "  ssid MCP-TEST-WIFI",
      " #",
      " vap-profile name mcp_wlan_test",
      "  service-vlan vlan-id 997",
      "  ssid-profile mcp_wlan_test",
      "  security-profile mcp_wlan_test",
      " #",
      " ap-group name mcp_ap_group",
      "  radio 0",
      "   vap-profile mcp_wlan_test wlan 1",
      "  radio 1",
      "   vap-profile mcp_wlan_test wlan 1",
      "#",
      "interface Vlanif996",
      " description unrelated",
    ].join("\r\n");

    for (const parser of [
      parseWlanServiceConfiguration,
      parseSavedWlanServiceConfiguration,
    ]) {
      const all = parser(
        "mcp_wlan_test",
        "mcp_ap_group",
        1,
        "all",
        configuration,
        "<Huawei>",
      );
      assert.equal(all.bindingExists, true);
      assert.equal(all.exists, true);

      for (const radio of [0, 1] as const) {
        const single = parser(
          "mcp_wlan_test",
          "mcp_ap_group",
          1,
          radio,
          configuration,
          "<Huawei>",
        );
        assert.equal(single.bindingExists, true);
        assert.equal(single.exists, true);
      }
    }
  });

  test("parses saved AC6005 WLAN blocks across pager residue and lost indentation", () => {
    const pagedSavedConfiguration = [
      "#",
      "wlan",
      " security-profile name mcp_ap_registration_test",
      "  security open",
      " ssid-profile name mcp_ap_registration_test",
      "---- More ----",
      "\b\b\b\b\b\b\b\b\b\b\b\b\b\b\b            ",
      "  ssid MCP-AP-REGISTRATION-TEST",
      "#",
      " vap-profile name mcp_ap_registration_test",
      "  service-vlan vlan-id 997",
      "  forward-mode direct-forward",
      "  ssid-profile mcp_ap_registration_test",
      "  security-profile mcp_ap_registration_test",
      "#",
      " ap-group name mcp_ap_group",
      "---- More ----",
      "\u001B[42D                                          \u001B[42D",
      "  radio 0",
      "   vap-profile mcp_ap_registration_test wlan 1",
      "  radio 1",
      "   vap-profile mcp_ap_registration_test wlan 1",
      "#",
      "interface Vlanif996",
      " description unrelated",
      "#",
      "return",
    ].join("\r\n");

    const lostIndentConfiguration = [
      "#",
      "wlan",
      " security-profile name mcp_ap_registration_test",
      "  security open",
      " ssid-profile name mcp_ap_registration_test",
      "\u001B[42D                                          \u001B[42Dssid MCP-AP-REGISTRATION-TEST",
      "#",
      " vap-profile name mcp_ap_registration_test",
      "  service-vlan vlan-id 997",
      "  forward-mode direct-forward",
      "  ssid-profile mcp_ap_registration_test",
      "  security-profile mcp_ap_registration_test",
      "#",
      " ap-group name mcp_ap_group",
      "radio 0",
      "vap-profile mcp_ap_registration_test wlan 1",
      "\u001B[2K\u001B[1G",
      "radio 1",
      "vap-profile mcp_ap_registration_test wlan 1",
      "#",
      "return",
    ].join("\r\n");

    for (const configuration of [
      pagedSavedConfiguration,
      lostIndentConfiguration,
    ]) {
      const observation = parseSavedWlanServiceConfiguration(
        "mcp_ap_registration_test",
        "mcp_ap_group",
        1,
        "all",
        configuration,
        "<Huawei>",
      );
      assert.equal(observation.apGroupExists, true);
      assert.equal(observation.ssidProfileExists, true);
      assert.equal(observation.vapProfileExists, true);
      assert.equal(observation.bindingExists, true);
      assert.equal(observation.ssid, "MCP-AP-REGISTRATION-TEST");
      assert.equal(observation.serviceVlanId, 997);
      assert.equal(observation.forwardMode, "direct-forward");
      assert.equal(observation.securityMode, "open");
      assert.equal(observation.exists, true);

      for (const radio of [0, 1] as const) {
        const single = parseSavedWlanServiceConfiguration(
          "mcp_ap_registration_test",
          "mcp_ap_group",
          1,
          radio,
          configuration,
          "<Huawei>",
        );
        assert.equal(single.bindingExists, true);
        assert.equal(single.exists, true);
      }
    }
  });

  test("uses fixed CAPWAP commands with CR-only removal confirmation", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AC6005 V200R007C10SPC300",
        capwapConfigurations: [
          "",
          "capwap source interface vlanif 996",
        ],
      },
      async ({ port, commands }) => {
        const result = await client.applyCapwapSource({
          port,
          expectedModel: "AC6005",
          operation: "set",
          vlanId: 996,
        });
        assert.equal(result.status, "verified", JSON.stringify(result));
        assert.equal(result.after?.exists, true);
        assert.equal(result.after?.vlanId, 996);
        assert.ok(commands.indexOf("system-view") < commands.indexOf("capwap source interface vlanif 996"));
      },
    );

    const rollbackClient = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AC6005 V200R007C10SPC300",
        capwapConfigurations: [
          "capwap source interface vlanif 996",
          "",
        ],
      },
      async ({ port, commands, commandTerminators }) => {
        const result = await rollbackClient.rollbackCapwapSource({
          port,
          expectedModel: "AC6005",
          restoreVlanId: null,
        });
        assert.equal(result.status, "verified", JSON.stringify(result));
        assert.equal(result.after?.exists, false);
        const undoIndex = commands.indexOf(
          "undo capwap source interface vlanif 996",
        );
        assert.notEqual(undoIndex, -1);
        assert.equal(commandTerminators[undoIndex], "CR");
      },
    );

    const removeClient = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AC6005 V200R007C10SPC300",
        capwapConfigurations: [
          "capwap source interface vlanif 996",
          "",
        ],
      },
      async ({ port, commands, commandTerminators }) => {
        const result = await removeClient.applyCapwapSource({
          port,
          expectedModel: "AC6005",
          operation: "remove",
        });
        assert.equal(result.status, "verified", JSON.stringify(result));
        assert.equal(result.after?.exists, false);
        const undoIndex = commands.indexOf(
          "undo capwap source interface vlanif 996",
        );
        assert.notEqual(undoIndex, -1);
        assert.equal(commandTerminators[undoIndex], "CR");
      },
    );
  });

  test("creates and rolls back V200R007 WLAN templates in safe order", async () => {
    const createdConfiguration = [
      "#",
      "wlan",
      " security-profile name mcp_wlan_test",
      "  security wpa2 psk pass-phrase %$%$SECRET-CIPHER%$%$ aes",
      " #",
      " ssid-profile name mcp_wlan_test",
      "  ssid MCP-TEST-WIFI",
      " #",
      " vap-profile name mcp_wlan_test",
      "  service-vlan vlan-id 997",
      "  ssid-profile mcp_wlan_test",
      "  security-profile mcp_wlan_test",
      " #",
      " ap-group name mcp_ap_group",
      "  vap-profile mcp_wlan_test wlan 1 radio 0",
      "  vap-profile mcp_wlan_test wlan 1 radio 1",
      "#",
    ].join("\r\n");
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AC6005 V200R007C10SPC300",
        runningConfigurations: ["", createdConfiguration],
      },
      async ({ port, commands }) => {
        const result = await client.applyWlanService({
          port,
          expectedModel: "AC6005",
          operation: "create",
          profileName: "mcp_wlan_test",
          apGroup: "mcp_ap_group",
          wlanId: 1,
          radio: "all",
          ssid: "MCP-TEST-WIFI",
          serviceVlanId: 997,
          forwardMode: "direct-forward",
          securityMode: "wpa2-psk-aes",
          passphrase: "Stage15B-Secret!",
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.bindingExists, true);
        assert.doesNotMatch(result.output, /Stage15B-Secret!/);
        const ordered = [
          "security-profile name mcp_wlan_test",
          "security wpa2 psk pass-phrase Stage15B-Secret! aes",
          "ssid-profile name mcp_wlan_test",
          "ssid MCP-TEST-WIFI",
          "vap-profile name mcp_wlan_test",
          "service-vlan vlan-id 997",
          "ap-group name mcp_ap_group",
          "vap-profile mcp_wlan_test wlan 1 radio all",
        ];
        const indexes = ordered.map((command) => commands.indexOf(command));
        assert.equal(indexes.every((index) => index >= 0), true);
        assert.deepEqual([...indexes].sort((left, right) => left - right), indexes);
      },
    );

    const changedConfiguration = createdConfiguration.replace(
      "ssid MCP-TEST-WIFI",
      "ssid CHANGED-WIFI",
    );
    const rollbackClient = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AC6005 V200R007C10SPC300",
        runningConfigurations: [
          changedConfiguration,
          "",
        ],
      },
      async ({ port, commands, commandTerminators }) => {
        const result = await rollbackClient.rollbackWlanService({
          port,
          expectedModel: "AC6005",
          profileName: "mcp_wlan_test",
          apGroup: "mcp_ap_group",
          wlanId: 1,
          radio: "all",
          restore: {
            apGroupExists: false,
            securityProfileExists: false,
            ssidProfileExists: false,
            vapProfileExists: false,
            bindingExists: false,
            ssid: null,
            serviceVlanId: null,
            forwardMode: null,
            securityMode: null,
            hasCipher: false,
            cipher: null,
          },
        });
        assert.equal(result.status, "verified", JSON.stringify(result));
        assert.equal(result.after?.exists, false);
        const ordered = [
          "undo vap-profile mcp_wlan_test wlan 1 radio all",
          "undo ap-group name mcp_ap_group",
          "undo vap-profile name mcp_wlan_test",
          "undo ssid-profile name mcp_wlan_test",
          "undo security-profile name mcp_wlan_test",
        ];
        const indexes = ordered.map((command) => commands.indexOf(command));
        assert.equal(indexes.every((index) => index >= 0), true);
        assert.deepEqual([...indexes].sort((left, right) => left - right), indexes);
        const bindingUndoIndex = commands.indexOf(
          "undo vap-profile mcp_wlan_test wlan 1 radio all",
        );
        const apGroupUndoIndex = commands.indexOf(
          "undo ap-group name mcp_ap_group",
        );
        assert.equal(commandTerminators[bindingUndoIndex], "CR");
        assert.equal(commandTerminators[apGroupUndoIndex], "CR");
      },
    );
  });

  test("rolls back open WLAN service when restore cipher is undefined", async () => {
    const openConfiguration = [
      "wlan",
      " security-profile name mcp_open_test",
      " #",
      " ssid-profile name mcp_open_test",
      "  ssid MCP-OPEN-WIFI",
      " #",
      " vap-profile name mcp_open_test",
      "  service-vlan vlan-id 997",
      "  ssid-profile mcp_open_test",
      "  security-profile mcp_open_test",
      " #",
      " ap-group name mcp_open_group",
      "  radio 0",
      "   vap-profile mcp_open_test wlan 1",
      "  radio 1",
      "   vap-profile mcp_open_test wlan 1",
      "#",
    ].join("\r\n");
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AC6005 V200R007C10SPC300",
        runningConfigurations: [openConfiguration, ""],
      },
      async ({ port }) => {
        const result = await client.rollbackWlanService({
          port,
          expectedModel: "AC6005",
          profileName: "mcp_open_test",
          apGroup: "mcp_open_group",
          wlanId: 1,
          radio: "all",
          restore: {
            apGroupExists: false,
            securityProfileExists: false,
            ssidProfileExists: false,
            vapProfileExists: false,
            bindingExists: false,
            ssid: null,
            serviceVlanId: null,
            forwardMode: null,
            securityMode: null,
            hasCipher: false,
            cipher: undefined as unknown as null,
          },
        });
        assert.equal(result.status, "verified", JSON.stringify(result));
        assert.equal(result.after?.exists, false);
      },
    );
  });

  test("registers and removes AC6005 WLAN APs with CR-only confirmations", async () => {
    const createdConfiguration = [
      "wlan",
      " ap-group name mcp_ap_group",
      "  radio 0",
      "   vap-profile mcp_wlan_test wlan 1",
      " ap-id 99 type-id 35 ap-mac 0200-5e00-0099",
      "  ap-name MCP-TEST-AP99",
      "  ap-group mcp_ap_group",
      "#",
    ].join("\r\n");
    const registerClient = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AC6005 V200R007C10SPC300",
        runningConfigurations: ["", createdConfiguration],
      },
      async ({ port, commands, commandTerminators }) => {
        const result = await registerClient.applyWlanAp({
          port,
          expectedModel: "AC6005",
          operation: "register",
          apId: 99,
          apMac: "0200-5e00-0099",
          apName: "MCP-TEST-AP99",
          apGroup: "mcp_ap_group",
        });
        assert.equal(result.status, "verified", JSON.stringify(result));
        assert.equal(result.after?.macAddress, "0200-5e00-0099");
        const groupIndex = commands.indexOf("ap-group mcp_ap_group");
        assert.notEqual(groupIndex, -1);
        assert.equal(commandTerminators[groupIndex], "CR");
        assert.equal(commandTerminators[groupIndex + 1], "CR");
        assert.equal(commands[groupIndex + 1], "Y");
        assert.equal(commands.includes("ap-id 99 ap-mac 0200-5e00-0099"), true);
        assert.equal(commands.includes("ap-name MCP-TEST-AP99"), true);
      },
    );

    const removeClient = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AC6005 V200R007C10SPC300",
        runningConfigurations: [createdConfiguration, ""],
      },
      async ({ port, commands, commandTerminators }) => {
        const result = await removeClient.applyWlanAp({
          port,
          expectedModel: "AC6005",
          operation: "remove",
          apId: 99,
        });
        assert.equal(result.status, "verified", JSON.stringify(result));
        assert.equal(result.after?.exists, false);
        const undoIndex = commands.indexOf("undo ap ap-id 99");
        assert.notEqual(undoIndex, -1);
        assert.equal(commands.includes("undo ap-id 99"), false);
        assert.equal(commandTerminators[undoIndex], "CR");
        assert.equal(commands[undoIndex + 1], "Y");
        assert.equal(commandTerminators[undoIndex + 1], "CR");
      },
    );
  });

  test("parses running and saved VRRP group configuration safely", () => {
    const configuration = [
      "#",
      "interface Vlanif998",
      " ip address 198.18.98.1 255.255.255.0",
      " vrrp vrid 98 virtual-ip 198.18.98.254",
      " vrrp vrid 98 priority 120",
      "#",
    ].join("\r\n");
    const brief = parseVrrpBrief(
      "VRID State Interface Type Virtual IP\r\n98 Master Vlanif998 Normal 198.18.98.254",
    );
    const running = parseVrrpGroupConfiguration(
      998,
      98,
      configuration,
      "<Huawei>",
      brief,
    );
    assert.equal(running.exists, true);
    assert.equal(running.state, "MASTER");
    assert.equal(running.virtualIp, "198.18.98.254");
    assert.equal(running.priority, 120);
    assert.equal(running.explicitPriority, true);

    const saved = parseSavedVrrpGroupConfiguration(
      998,
      98,
      configuration,
      "<Huawei>",
    );
    assert.equal(saved.exists, true);
    assert.equal(saved.priority, 120);

    const missing = parseSavedVrrpGroupConfiguration(
      998,
      98,
      "There is no correct configuration file in FLASH",
      "<Huawei>",
    );
    assert.equal(missing.exists, false);
    assert.equal(missing.state, "INITIALIZE");

    assert.throws(
      () =>
        parseSavedVrrpGroupConfiguration(
          998,
          98,
          "Error: Unrecognized command found at '^' position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CONFIGURATION_SAVE_VERIFY_FAILED",
    );
  });

  test("verifies forward and rollback VRRP saved-state persistence", async () => {
    const savedGroup = [
      "#",
      "interface Vlanif998",
      " ip address 198.18.98.1 255.255.255.0",
      " vrrp vrid 98 virtual-ip 198.18.98.254",
      " vrrp vrid 98 priority 120",
      "#",
    ].join("\r\n");

    const forward = new HuaweiConsoleClient();
    await withScriptedConsole(
      { savedConfigurations: ["", savedGroup] },
      async ({ port }) => {
        const result = await forward.persistVrrpGroup({
          port,
          expectedModel: "S5700",
          vlanId: 998,
          vrid: 98,
          expectedExists: true,
          expectedVirtualIp: "198.18.98.254",
          expectedPriority: 120,
          expectedExplicitPriority: true,
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.priority, 120);
      },
    );

    const mismatch = new HuaweiConsoleClient();
    await withScriptedConsole(
      { savedConfigurations: ["", savedGroup] },
      async ({ port }) => {
        const result = await mismatch.persistVrrpGroup({
          port,
          expectedModel: "S5700",
          vlanId: 998,
          vrid: 98,
          expectedExists: true,
          expectedVirtualIp: "198.18.98.254",
          expectedPriority: 100,
          expectedExplicitPriority: false,
        });
        assert.equal(result.status, "verification_failed");
        assert.equal(
          result.error?.code,
          "CONFIGURATION_SAVE_VERIFY_FAILED",
        );
      },
    );

    const rollback = new HuaweiConsoleClient();
    await withScriptedConsole(
      { savedConfigurations: [savedGroup, "#"] },
      async ({ port }) => {
        const result = await rollback.persistVrrpGroup({
          port,
          expectedModel: "S5700",
          vlanId: 998,
          vrid: 98,
          expectedExists: false,
          expectedVirtualIp: null,
          expectedPriority: 100,
          expectedExplicitPriority: false,
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.exists, false);
      },
    );
  });

  test("parses nested OSPF area authentication without exposing plaintext", () => {
    const observation = parseOspfConfiguration(
      [
        "#",
        "ospf 99",
        " area 0.0.0.0",
        "  network 198.18.99.0 0.0.0.255",
        "  authentication-mode md5 1 cipher %$%$ENCRYPTED-1",
        "#",
        "ospf 100",
        " area 0.0.0.1",
        "#",
      ].join("\r\n"),
      "<Huawei>",
    );
    assert.deepEqual(
      observation.areas.map((area) => ({
        processId: area.processId,
        areaId: area.areaId,
        mode: area.authMode,
        keyId: area.keyId,
        hasCipher: area.hasCipher,
      })),
      [
        {
          processId: 99,
          areaId: "0.0.0.0",
          mode: "md5",
          keyId: 1,
          hasCipher: true,
        },
        {
          processId: 100,
          areaId: "0.0.0.1",
          mode: null,
          keyId: null,
          hasCipher: false,
        },
      ],
    );
  });

  test("ignores authentication-mode outside the OSPF area context", () => {
    const observation = parseOspfConfiguration(
      [
        "#",
        "user-interface vty 0 4",
        " authentication-mode password cipher %$%$INTERFACE-PASSWORD",
        "#",
        "interface GigabitEthernet0/0/0",
        " authentication-mode md5 1 cipher %$%$INTERFACE-MD5",
        "#",
        "ospf 99",
        " area 0.0.0.0",
        "  network 198.18.99.0 0.0.0.255",
        "#",
      ].join("\r\n"),
      "<Huawei>",
    );
    assert.deepEqual(observation.processIds, [99]);
    assert.deepEqual(observation.networks, [
      {
        processId: 99,
        areaId: "0.0.0.0",
        network: "198.18.99.0",
        prefixLength: 24,
        wildcard: "0.0.0.255",
      },
    ]);
    assert.deepEqual(observation.areas, [
      {
        processId: 99,
        areaId: "0.0.0.0",
        authMode: null,
        keyId: null,
        hasCipher: false,
        cipher: null,
      },
    ]);
  });

  test("uses CR-only OSPF authentication removal and sanitizes plaintext", async () => {
    const client = new HuaweiConsoleClient();
    const password = "Secret!42";
    await withScriptedConsole(
      {
        ospfConfiguration: [
          "#",
          "ospf 99",
          " area 0.0.0.0",
          "#",
        ],
      },
      async ({ port, commands, commandTerminators }) => {
        const applied = await client.applyOspfAreaAuth({
          port,
          expectedModel: "S5700",
          operation: "set",
          processId: 99,
          areaId: "0.0.0.0",
          mode: "md5",
          keyId: 1,
          password,
        });
        assert.equal(applied.status, "verified");
        assert.equal(applied.after?.hasCipher, true);
        assert.doesNotMatch(
          JSON.stringify({ output: applied.output, error: applied.error }),
          new RegExp(password),
        );

        const removed = await client.applyOspfAreaAuth({
          port,
          expectedModel: "S5700",
          operation: "remove",
          processId: 99,
          areaId: "0.0.0.0",
        });
        assert.equal(removed.status, "verified");
        const undoIndex = commands.indexOf("undo authentication-mode");
        assert.notEqual(undoIndex, -1);
        assert.equal(commandTerminators[undoIndex], "CR");
      },
    );
  });

  test("verifies forward and rollback OSPF area authentication persistence", async () => {
    const baseConfiguration = [
      "#",
      "ospf 99",
      " area 0.0.0.0",
      "  network 198.18.99.0 0.0.0.255",
      "#",
    ].join("\r\n");
    const protectedConfiguration = [
      "#",
      "ospf 99",
      " area 0.0.0.0",
      "  network 198.18.99.0 0.0.0.255",
      "  authentication-mode md5 1 cipher %$%$ENCRYPTED-1",
      "#",
    ].join("\r\n");
    const expected = {
      processId: 99,
      areaId: "0.0.0.0",
      authMode: "md5" as const,
      keyId: 1,
      hasCipher: true,
      cipher: "%$%$EXPECTED",
    };

    const forward = new HuaweiConsoleClient();
    await withScriptedConsole(
      { savedConfigurations: ["", protectedConfiguration] },
      async ({ port }) => {
        const result = await forward.persistOspfAreaAuth({
          port,
          expectedModel: "S5700",
          processId: 99,
          areaId: "0.0.0.0",
          expectedAuth: expected,
          expectedProcessExists: true,
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.authMode, "md5");
        assert.equal(result.after?.hasCipher, true);
      },
    );

    const rollback = new HuaweiConsoleClient();
    await withScriptedConsole(
      { savedConfigurations: [protectedConfiguration, baseConfiguration] },
      async ({ port }) => {
        const result = await rollback.persistOspfAreaAuth({
          port,
          expectedModel: "S5700",
          processId: 99,
          areaId: "0.0.0.0",
          expectedAuth: null,
          expectedProcessExists: true,
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after, null);
      },
    );
  });

  test("parses default, global, and instance-zero STP bridge priority", () => {
    const defaultPriority = parseStpPriorityConfiguration("", "<Huawei>");
    assert.deepEqual(
      {
        priority: defaultPriority.priority,
        explicitPriority: defaultPriority.explicitPriority,
      },
      { priority: 32768, explicitPriority: false },
    );

    const globalPriority = parseStpPriorityConfiguration(
      "stp priority 4096",
      "<Huawei>",
    );
    assert.equal(globalPriority.priority, 4096);
    assert.equal(globalPriority.explicitPriority, true);

    const instancePriority = parseStpPriorityConfiguration(
      "stp instance 0 priority 8192",
      "<Huawei>",
    );
    assert.equal(instancePriority.priority, 8192);
    assert.equal(instancePriority.explicitPriority, true);

    assert.throws(
      () =>
        parseStpPriorityConfiguration(
          "Error: Wrong parameter found at ^ position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CLI_COMMAND_REJECTED",
    );
  });

  test("distinguishes saved STP default and missing file from CLI errors", () => {
    const missing = parseSavedStpPriorityConfiguration(
      "Error: The saved-configuration file does not exist.",
      "<Huawei>",
    );
    assert.equal(missing.priority, 32768);
    assert.equal(missing.explicitPriority, false);

    const explicit = parseSavedStpPriorityConfiguration(
      "stp priority 61440",
      "<Huawei>",
    );
    assert.equal(explicit.priority, 61440);
    assert.equal(explicit.explicitPriority, true);

    assert.throws(
      () =>
        parseSavedStpPriorityConfiguration(
          "Error: Unrecognized command found at '^' position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CONFIGURATION_SAVE_VERIFY_FAILED",
    );
  });

  test("parses Huawei ARP entries including interface VLAN", () => {
    const facts = parseArpTable(
      [
        "IP ADDRESS      MAC ADDRESS    EXPIRE(M) TYPE  INTERFACE   VLAN",
        "198.18.98.254   5489-98AA-BBCC 20        I -   Vlanif1",
        "198.18.99.10    00E0-FC00-0001 15        D     GE0/0/24    99",
      ].join("\r\n"),
    );
    assert.equal(facts.entryCount, 2);
    assert.deepEqual((facts.entries as Array<Record<string, unknown>>)[0], {
      ipAddress: "198.18.98.254",
      macAddress: "5489-98AA-BBCC",
      expire: 20,
      type: "I -",
      interfaceName: "Vlanif1",
      vlan: 1,
    });
    assert.equal(
      (facts.entries as Array<Record<string, unknown>>)[1]?.vlan,
      99,
    );
  });

  test("parses S5700 ARP interface rows and wrapped VLAN continuation lines", () => {
    const facts = parseArpTable(
      [
        "IP ADDRESS      MAC ADDRESS     EXPIRE(M) TYPE INTERFACE      VPN-INSTANCE",
        "                                          VLAN",
        "------------------------------------------------------------------------------",
        "10.1.2.126      4c1f-cc54-2676            I -  Vlanif10",
        "10.1.2.1        5489-98fd-55c9  13        D-0  GE0/0/4",
        "                                          10",
        "------------------------------------------------------------------------------",
        "Total:11        Dynamic:6       Static:0     Interface:5",
      ].join("\r\n"),
    );
    assert.equal(facts.entryCount, 2);
    assert.deepEqual((facts.entries as Array<Record<string, unknown>>)[0], {
      ipAddress: "10.1.2.126",
      macAddress: "4c1f-cc54-2676",
      expire: null,
      type: "I -",
      interfaceName: "Vlanif10",
      vlan: 10,
    });
    assert.deepEqual((facts.entries as Array<Record<string, unknown>>)[1], {
      ipAddress: "10.1.2.1",
      macAddress: "5489-98fd-55c9",
      expire: 13,
      type: "D-0",
      interfaceName: "GE0/0/4",
      vlan: 10,
    });
  });

  test("parses empty and populated Huawei DHCP pool views", () => {
    const empty = parseDhcpPools(
      "Info: No address pool has been configured.",
    );
    assert.equal(empty.poolCount, 0);
    assert.deepEqual(empty.pools, []);

    const facts = parseDhcpPools(
      [
        "Pool-name      : VLAN10",
        "Pool-No        : 0",
        "Gateway        : 10.1.10.1",
        "Mask           : 255.255.255.0",
        "Total          : 253",
        "Used           : 12",
        "Idle           : 241",
        "Expired        : 0",
        "Conflict       : 0",
        "Disable        : 0",
        "----------------------------------------------------",
        "Pool-name      : VLAN20",
        "Pool-No        : 1",
        "Total          : 253",
        "Used           : 0",
        "Idle           : 253",
        "Expired        : 0",
        "Conflict       : 0",
        "Disable        : 0",
      ].join("\r\n"),
    );
    assert.equal(facts.poolCount, 2);
    assert.deepEqual((facts.pools as Array<Record<string, unknown>>)[0], {
      name: "VLAN10",
      poolNo: 0,
      gateway: "10.1.10.1",
      mask: "255.255.255.0",
      total: 253,
      used: 12,
      idle: 241,
      expired: 0,
      conflict: 0,
      disable: 0,
    });
  });

  test("parses S5700 DHCP Gateway-0 and aggregate multi-column statistics", () => {
    const facts = parseDhcpPools(
      [
        "-----------------------------------------------------------------------",
        "  Pool-name      : shixun1",
        "  Pool-No        : 0",
        "  Position       : Local           Status           : Unlocked",
        "  Gateway-0      : 10.1.2.126",
        "  Mask           : 255.255.255.128",
        "  VPN instance   : --",
        "",
        "  -----------------------------------------------------------------------",
        "  Pool-name      : sushe",
        "  Pool-No        : 1",
        "  Position       : Local           Status           : Unlocked",
        "  Gateway-0      : 10.1.3.126",
        "  Mask           : 255.255.255.128",
        "  VPN instance   : --",
        "",
        "  IP address Statistic",
        "    Total       :250",
        "    Used        :4          Idle        :246",
        "    Expired     :0          Conflict    :0          Disable   :0",
      ].join("\r\n"),
    );
    assert.equal(facts.poolCount, 2);
    assert.deepEqual(
      (facts.pools as Array<Record<string, unknown>>).map((pool) => ({
        name: pool.name,
        poolNo: pool.poolNo,
        gateway: pool.gateway,
        mask: pool.mask,
      })),
      [
        {
          name: "shixun1",
          poolNo: 0,
          gateway: "10.1.2.126",
          mask: "255.255.255.128",
        },
        {
          name: "sushe",
          poolNo: 1,
          gateway: "10.1.3.126",
          mask: "255.255.255.128",
        },
      ],
    );
    assert.deepEqual(facts.totals, {
      total: 250,
      used: 4,
      idle: 246,
      expired: 0,
      conflict: 0,
      disable: 0,
    });
    assert.equal(facts.total, 250);
    assert.equal(facts.used, 4);
  });

  test("parses global DHCP enable and pool configuration blocks", () => {
    const observation = parseDhcpPoolConfiguration(
      "MCP_TEST_POOL",
      [
        "#",
        "dhcp enable",
        "#",
        "ip pool MCP_TEST_POOL",
        " gateway-list 198.18.97.1",
        " network 198.18.97.0 mask 255.255.255.0",
        " dns-list 198.18.97.53 198.18.97.54",
        " option 43 sub-option 2 ip-address 198.18.98.1 198.18.98.2",
        "#",
        "ip pool OTHER",
        " gateway-list 198.18.96.1",
        " network 198.18.96.0 mask 255.255.255.0",
        "#",
        "interface Vlanif1",
        " ip address 10.0.0.1 255.255.255.0",
      ].join("\r\n"),
      "<Huawei>",
    );
    assert.equal(observation.dhcpEnabled, true);
    assert.equal(observation.exists, true);
    assert.equal(observation.network, "198.18.97.0");
    assert.equal(observation.prefixLength, 24);
    assert.equal(observation.subnetMask, "255.255.255.0");
    assert.equal(observation.gateway, "198.18.97.1");
    assert.deepEqual(observation.dnsList, ["198.18.97.53", "198.18.97.54"]);
    assert.deepEqual(observation.option43IpList, [
      "198.18.98.1",
      "198.18.98.2",
    ]);
    assert.deepEqual(
      observation.pools.map((pool) => pool.poolName),
      ["MCP_TEST_POOL", "OTHER"],
    );
  });

  test("distinguishes missing saved DHCP configuration from CLI errors", () => {
    const missing = parseSavedDhcpPoolConfiguration(
      "MCP_TEST_POOL",
      "Error: The saved-configuration file does not exist.",
      "<Huawei>",
    );
    assert.equal(missing.dhcpEnabled, false);
    assert.equal(missing.exists, false);

    assert.throws(
      () =>
        parseSavedDhcpPoolConfiguration(
          "MCP_TEST_POOL",
          "Error: Unrecognized command found at '^' position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CONFIGURATION_SAVE_VERIFY_FAILED",
    );
  });

  test("parses per-pool DHCP lease usage including zero active leases", () => {
    const usage = parseDhcpPoolUsage(
      "MCP_TEST_POOL",
      [
        "  Pool-name      : MCP_TEST_POOL",
        "  Pool-No        : 0",
        "  Gateway-0      : 198.18.97.1",
        "  Mask           : 255.255.255.0",
        "",
        "  IP address Statistic",
        "    Total       :253",
        "    Used        :0          Idle        :253",
        "    Expired     :0          Conflict    :0          Disable   :0",
      ].join("\r\n"),
      "<Huawei>",
    );
    assert.equal(usage.exists, true);
    assert.equal(usage.used, 0);
    assert.equal(usage.total, 253);
  });

  test("compares normalized running and saved configuration digests", () => {
    const running = [
      "!Software Version VRP V200R",
      "!Last configuration was updated at 12:00:00",
      "sysname Aggregation01",
      "#",
      "interface Vlanif1",
      " ip address 198.18.98.1 255.255.255.0",
      "#",
    ].join("\r\n");
    const saved = [
      "!Software Version VRP V200R",
      "!Last configuration was updated at 13:00:00",
      "sysname Aggregation01",
      "#",
      "interface Vlanif1",
      " ip address 198.18.98.1 255.255.255.0",
      "#",
    ].join("\n");
    const inSync = parseSaveStatus(running, saved);
    assert.equal(inSync.savedFileExists, true);
    assert.equal(inSync.inSync, true);
    assert.match(String(inSync.currentSha256), /^[a-f0-9]{64}$/);
    assert.equal(inSync.currentSha256, inSync.savedSha256);

    const changed = parseSaveStatus(
      `${running}\r\nvlan 999`,
      saved,
    );
    assert.equal(changed.inSync, false);
    assert.notEqual(changed.currentSha256, changed.savedSha256);

    const missing = parseSaveStatus(
      running,
      "Error: The saved-configuration file does not exist.",
    );
    assert.equal(missing.savedFileExists, false);
    assert.equal(missing.savedSha256, null);
    assert.equal(missing.inSync, false);
  });

  test("inspects save status without returning configuration contents", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        runningConfigurations: [
          [
            "!Last configuration was updated at 12:00:00",
            "sysname Aggregation01",
            "#",
          ].join("\r\n"),
        ],
        savedConfigurations: [
          [
            "!Software Version VRP",
            "sysname Aggregation01",
            "#",
          ].join("\r\n"),
        ],
      },
      async ({ port, commands }) => {
        const inspection = await client.inspect({
          port,
          expectedModel: "S5700",
          view: "save_status",
        });
        assert.equal(inspection.facts?.savedFileExists, true);
        assert.equal(inspection.facts?.inSync, true);
        assert.doesNotMatch(inspection.output, /sysname|password|secret/i);
        assert.equal(
          commands.includes("display current-configuration"),
          true,
        );
        assert.equal(commands.includes("display saved-configuration"), true);
      },
    );
  });

  test("verifies forward and rollback STP priority persistence states", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        savedConfigurations: [
          "stp priority 4096",
          "stp priority 4096",
        ],
      },
      async ({ port }) => {
        const forward = await client.persistStpPriority({
          port,
          expectedModel: "S5700",
          expectedPriority: 4096,
          expectedExplicitPriority: true,
        });
        assert.equal(forward.status, "verified");
        assert.equal(forward.after?.priority, 4096);
      },
    );

    const rollbackClient = new HuaweiConsoleClient();
    await withScriptedConsole(
      { savedConfigurations: ["", ""] },
      async ({ port }) => {
        const rollback = await rollbackClient.persistStpPriority({
          port,
          expectedModel: "S5700",
          expectedPriority: 32768,
          expectedExplicitPriority: false,
        });
        assert.equal(rollback.status, "verified");
        assert.equal(rollback.after?.priority, 32768);
        assert.equal(rollback.after?.explicitPriority, false);
      },
    );

    const mismatchClient = new HuaweiConsoleClient();
    await withScriptedConsole(
      { savedConfigurations: ["", ""] },
      async ({ port }) => {
        const mismatch = await mismatchClient.persistStpPriority({
          port,
          expectedModel: "S5700",
          expectedPriority: 4096,
          expectedExplicitPriority: true,
        });
        assert.equal(mismatch.status, "verification_failed");
        assert.equal(
          mismatch.error?.code,
          "CONFIGURATION_SAVE_VERIFY_FAILED",
        );
      },
    );
  });

  test("verifies exact forward and rollback DHCP pool persistence states", async () => {
    const pool = {
      poolName: "MCP_TEST_POOL",
      network: "198.18.97.0",
      prefixLength: 24,
      subnetMask: "255.255.255.0",
      gateway: "198.18.97.1",
      dnsList: ["198.18.97.53"],
      option43IpList: ["198.18.98.1", "198.18.98.2"],
    };
    const savedPool = [
      "#",
      "dhcp enable",
      "#",
      "ip pool MCP_TEST_POOL",
      " gateway-list 198.18.97.1",
      " network 198.18.97.0 mask 255.255.255.0",
      " dns-list 198.18.97.53",
      " option 43 sub-option 2 ip-address 198.18.98.1 198.18.98.2",
      "#",
    ].join("\r\n");

    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      { savedConfigurations: ["", savedPool] },
      async ({ port }) => {
        const forward = await client.persistDhcpPool({
          port,
          expectedModel: "S5700",
          poolName: pool.poolName,
          expectedPool: pool,
          expectedDhcpEnabled: true,
        });
        assert.equal(forward.status, "verified");
        assert.equal(forward.after?.network, pool.network);
        assert.equal(forward.after?.gateway, pool.gateway);
        assert.deepEqual(forward.after?.option43IpList, pool.option43IpList);
      },
    );

    const rollbackClient = new HuaweiConsoleClient();
    await withScriptedConsole(
      { savedConfigurations: [savedPool, ""] },
      async ({ port }) => {
        const rollback = await rollbackClient.persistDhcpPool({
          port,
          expectedModel: "S5700",
          poolName: pool.poolName,
          expectedPool: null,
          expectedDhcpEnabled: false,
        });
        assert.equal(rollback.status, "verified");
        assert.equal(rollback.after?.exists, false);
        assert.equal(rollback.after?.dhcpEnabled, false);
      },
    );

    const mismatchClient = new HuaweiConsoleClient();
    await withScriptedConsole(
      { savedConfigurations: ["", savedPool] },
      async ({ port }) => {
        const mismatch = await mismatchClient.persistDhcpPool({
          port,
          expectedModel: "S5700",
          poolName: pool.poolName,
          expectedPool: { ...pool, gateway: "198.18.97.254" },
          expectedDhcpEnabled: true,
        });
        assert.equal(mismatch.status, "verification_failed");
        assert.equal(
          mismatch.error?.code,
          "CONFIGURATION_SAVE_VERIFY_FAILED",
        );
      },
    );

    const option43MismatchClient = new HuaweiConsoleClient();
    await withScriptedConsole(
      { savedConfigurations: ["", savedPool] },
      async ({ port }) => {
        const mismatch = await option43MismatchClient.persistDhcpPool({
          port,
          expectedModel: "S5700",
          poolName: pool.poolName,
          expectedPool: {
            ...pool,
            option43IpList: ["198.18.98.1", "198.18.98.254"],
          },
          expectedDhcpEnabled: true,
        });
        assert.equal(mismatch.status, "verification_failed");
        assert.equal(
          mismatch.error?.code,
          "CONFIGURATION_SAVE_VERIFY_FAILED",
        );
      },
    );
  });

  test("uses CR-only undo dhcp enable confirmations for S5700 and AR2220", async () => {
    const enabledConfiguration = [
      "#",
      "dhcp enable",
      "#",
    ].join("\r\n");
    const disabledConfiguration = "#";
    for (const style of ["s5700", "ar2220"] as const) {
      const client = new HuaweiConsoleClient();
      await withScriptedConsole(
        {
          ...(style === "ar2220"
            ? { versionText: "Huawei AR2220 Router VRP 5.130" }
            : {}),
          runningConfigurations: [
            enabledConfiguration,
            disabledConfiguration,
          ],
          dhcpUndoConfirmationStyle: style,
        },
        async ({ port, commands, commandTerminators }) => {
          const rollback = await client.rollbackDhcpPool({
            port,
            expectedModel: style === "ar2220" ? "AR2220" : "S5700",
            poolName: "MCP_ROUTER_TEST_POOL",
            restorePool: null,
            restoreDhcpEnabled: false,
          });
          assert.equal(
            rollback.status,
            "verified",
            `DHCP rollback failed: ${JSON.stringify(rollback)}`,
          );
          assert.equal(rollback.after?.dhcpEnabled, false);
          const undoIndex = commands.indexOf("undo dhcp enable");
          assert.notEqual(undoIndex, -1);
          const response = style === "ar2220" ? "y" : "Y";
          assert.equal(commands[undoIndex + 1], response);
          assert.equal(commandTerminators[undoIndex], "CR");
          assert.equal(commandTerminators[undoIndex + 1], "CR");
        },
      );
    }
  });

  test("extracts a Huawei device model from version output", () => {
    assert.equal(
      parseDeviceModel(
        "Huawei Versatile Routing Platform Software\r\nQuidway S5700-28C-HI",
      ),
      "S5700-28C-HI",
    );
    assert.equal(parseDeviceModel("Huawei AR2220 Router"), "AR2220");
    assert.equal(parseDeviceModel("unknown device"), null);
  });

  test("recognizes an absent VLAN and extracts a configured description", () => {
    const absent = parseVlanObservation(
      999,
      "Error: The VLAN does not exist.",
      "<Huawei>",
    );
    assert.equal(absent.exists, false);
    assert.equal(absent.description, null);

    const present = parseVlanObservation(
      999,
      [
        "VID  Status  Property      MAC-LRN Statistics Description",
        "999  enable  default       enable  disable    MCP-TEST",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(present.exists, true);
    assert.equal(present.description, "MCP-TEST");
  });

  test("parses an AC6005 V200R007 VLAN table without a Description column", () => {
    const observation = parseVlanObservation(
      996,
      ac6005Vlan996Output,
      "<Huawei>",
    );
    assert.equal(observation.exists, true);
    assert.equal(observation.description, null);
  });

  test("loads an AC6005 V200R007 VLAN description from current configuration", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AC6005 V200R007C10SPC300",
        vlanOutputs: { "996": ac6005Vlan996Output },
        runningConfigurations: [ac6005Vlan996CurrentConfiguration],
      },
      async ({ port, commands }) => {
        const observation = await client.readVlan({
          port,
          expectedModel: "AC6005",
          vlanId: 996,
        });
        assert.equal(observation.exists, true);
        assert.equal(observation.description, "MCP-AC-996");
        const vlanCommandIndex = commands.indexOf("display vlan 996");
        assert.notEqual(vlanCommandIndex, -1);
        assert.equal(
          commands[vlanCommandIndex + 1],
          "display current-configuration",
        );
      },
    );
  });

  test("continues across every paginated chunk instead of latching More state", () => {
    let continuationCount = 0;
    const first = consumeMorePrompts(
      "interface output\r\n---- More ----",
      () => {
        continuationCount += 1;
      },
    );
    assert.equal(first.includes("More"), false);
    assert.equal(continuationCount, 1);

    consumeMorePrompts("middle page", () => {
      continuationCount += 1;
    });
    assert.equal(continuationCount, 1);

    const last = consumeMorePrompts("last page\r\n---- More ----", () => {
      continuationCount += 1;
    });
    assert.equal(last.includes("More"), false);
    assert.equal(continuationCount, 2);
  });

  test("removes Huawei pagination CSI residue before parsing configuration", () => {
    const sample =
      "before\r\n  \u001B[42D                                          \u001B[42Dvlan 999\r\n" +
      " description MCP-TEST\r\n#\r\n";
    const cleaned = stripAnsiControlSequences(sample);
    assert.doesNotMatch(cleaned, /\u001B\[/);
    const observation = parseSavedVlanObservation(999, cleaned, "<Huawei>");
    assert.equal(observation.exists, true);
    assert.equal(observation.description, "MCP-TEST");
  });

  test("supports bounded repeated save confirmations", () => {
    const sample = [
      "save",
      "The current configuration will be written to the device.",
      "Are you sure to continue?[Y/N]",
      "Y",
      "Info: Please input the file name ( *.cfg, *.zip ) [vrpcfg.zip]:",
      "",
      "Now saving the current configuration to the slot 0.",
      "Save the configuration successfully.",
      "<Huawei>",
    ].join("\n");
    const confirmation = /Are you sure.*?\[Y\/N\]/i;
    const first = consumeConfirmationPrompts(sample, confirmation, 0, 4);
    assert.equal(first.count, 1);
    const repeated = consumeConfirmationPrompts(
      sample,
      confirmation,
      first.nextOffset,
      4,
    );
    assert.equal(repeated.count, 0);

    const fileName = consumeConfirmationPrompts(
      sample,
      /Please input the file name.*?\[[^\]]+\]:/i,
      0,
      2,
    );
    assert.equal(fileName.count, 1);
  });

  test("recognizes AR2220 missing saved configuration across diagnostics and saved parsers", () => {
    const missing =
      "There is no correct configuration file in FLASH";
    assert.equal(isSavedConfigurationFileMissing(missing), true);
    assert.equal(
      isSavedConfigurationFileMissing(
        "Error: The saved-configuration file does not exist.",
      ),
      true,
    );

    const saveStatus = parseSaveStatus("sysname AR2220\n#", missing);
    assert.equal(saveStatus.savedFileExists, false);
    assert.equal(saveStatus.inSync, false);
    assert.equal(saveStatus.savedSha256, null);

    assert.equal(
      parseSavedVlanObservation(998, missing, "<Huawei>").exists,
      false,
    );
    assert.equal(
      parseSavedAccessVlanObservation(
        "GigabitEthernet0/0/1",
        missing,
        "<Huawei>",
      ).exists,
      false,
    );
    assert.equal(
      parseSavedTrunkVlanObservation(
        "GigabitEthernet0/0/1",
        missing,
        "<Huawei>",
      ).exists,
      false,
    );
    assert.equal(
      parseSavedVlanifIpObservation(998, missing, "<Huawei>").exists,
      false,
    );
    assert.deepEqual(
      parseSavedStaticRouteTable(missing, "<Huawei>").routes,
      [],
    );
    assert.deepEqual(
      parseSavedOspfConfiguration(missing, "<Huawei>").processIds,
      [],
    );
    const stp = parseSavedStpPriorityConfiguration(missing, "<Huawei>");
    assert.equal(stp.priority, 32768);
    assert.equal(stp.explicitPriority, false);
    assert.equal(
      parseSavedDhcpPoolConfiguration(
        "MCP_ROUTER_TEST_POOL",
        missing,
        "<Huawei>",
      ).exists,
      false,
    );
  });

  test("supports the AR2220 save confirmation and default file prompt", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText: "Huawei AR2220 Router VRP 5.130",
        saveConfirmationStyle: "ar2220",
        savedConfigurations: [
          "There is no correct configuration file in FLASH",
          [
            "#",
            "vlan 998",
            " description MCP-AR2220-TEST",
            "#",
          ].join("\r\n"),
        ],
      },
      async ({ port, commands, commandTerminators }) => {
        const result = await client.persistVlan({
          port,
          expectedModel: "AR2220",
          vlanId: 998,
          expectedExists: true,
          expectedDescription: "MCP-AR2220-TEST",
        });
        assert.equal(result.status, "verified");
        assert.match(result.output, /\(y\/n\)\[n\]:/i);
        assert.match(result.output, /\[vrpcfg\.zip\]:/i);
        const saveIndex = commands.indexOf("save");
        assert.notEqual(saveIndex, -1);
        assert.equal(commands[saveIndex + 1], "y");
        assert.equal(commandTerminators[saveIndex], "CR");
        assert.equal(commandTerminators[saveIndex + 1], "CR");
        assert.equal(
          commands.filter((command) => command === "y").length,
          1,
        );
      },
    );
  });

  test("uses an uppercase Y response for the S5700 save prompt", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        saveConfirmationStyle: "s5700",
        savedConfigurations: [
          "Error: The saved-configuration file does not exist.",
          [
            "#",
            "vlan 998",
            " description MCP-S5700-TEST",
            "#",
          ].join("\r\n"),
        ],
      },
      async ({ port, commands, commandTerminators }) => {
        const result = await client.persistVlan({
          port,
          expectedModel: "S5700",
          vlanId: 998,
          expectedExists: true,
          expectedDescription: "MCP-S5700-TEST",
        });
        assert.equal(result.status, "verified");
        const saveIndex = commands.indexOf("save");
        assert.notEqual(saveIndex, -1);
        assert.equal(commands[saveIndex + 1], "Y");
        assert.equal(commandTerminators[saveIndex], "CR");
        assert.equal(commandTerminators[saveIndex + 1], "CR");
        assert.equal(
          commands.filter((command) => command === "Y").length,
          1,
        );
      },
    );
  });

  test("retries a save after the AC reports System is busy", async () => {
    const client = new HuaweiConsoleClient({
      saveRetryCount: 2,
      saveRetryDelayMs: 0,
    });
    await withScriptedConsole(
      {
        saveBusyAttempts: 1,
        savedConfigurations: [
          "Error: The saved-configuration file does not exist.",
          [
            "#",
            "vlan 998",
            " description MCP-AC-BUSY-RETRY",
            "#",
          ].join("\r\n"),
        ],
      },
      async ({ port, commands }) => {
        const result = await client.persistVlan({
          port,
          expectedModel: "S5700",
          vlanId: 998,
          expectedExists: true,
          expectedDescription: "MCP-AC-BUSY-RETRY",
        });
        assert.equal(result.status, "verified");
        assert.equal(
          commands.filter((command) => command === "save").length,
          2,
        );
      },
    );
  });

  test("reports structured system-busy details after save retries are exhausted", async () => {
    const client = new HuaweiConsoleClient({
      saveRetryCount: 2,
      saveRetryDelayMs: 0,
    });
    await withScriptedConsole(
      {
        saveBusyAttempts: 3,
        savedConfigurations: [
          "Error: The saved-configuration file does not exist.",
        ],
      },
      async ({ port, commands }) => {
        const result = await client.persistVlan({
          port,
          expectedModel: "S5700",
          vlanId: 998,
          expectedExists: true,
          expectedDescription: "MCP-AC-BUSY-RETRY",
        });
        assert.equal(result.status, "failed");
        assert.equal(result.error?.code, "CONFIGURATION_SAVE_FAILED");
        assert.equal(result.error?.details.systemBusy, true);
        assert.equal(result.error?.details.attempts, 3);
        assert.equal(
          commands.filter((command) => command === "save").length,
          3,
        );
      },
    );
  });

  test("rejects canceled or unconfirmed AR2220 saves with an output excerpt", async () => {
    for (const saveOutput of [
      "Configuration save was canceled.",
      "The current configuration will be written to the device.",
    ]) {
      const client = new HuaweiConsoleClient();
      await withScriptedConsole(
        {
          versionText: "Huawei AR2220 Router VRP 5.130",
          saveConfirmationStyle: "ar2220",
          saveOutput,
          savedConfigurations: [
            "There is no correct configuration file in FLASH",
          ],
        },
        async ({ port }) => {
          const result = await client.persistVlan({
            port,
            expectedModel: "AR2220",
            vlanId: 998,
            expectedExists: true,
            expectedDescription: "MCP-AR2220-TEST",
          });
          assert.equal(result.status, "failed");
          assert.equal(
            result.error?.code,
            "CONFIGURATION_SAVE_FAILED",
          );
          const details = result.error?.details as
            | Record<string, unknown>
            | undefined;
          assert.equal(
            String(details?.outputExcerpt ?? "").includes(saveOutput),
            true,
          );
        },
      );
    }
  });

  test("distinguishes an initial saved-configuration absence from CLI errors", () => {
    const absent = parseSavedVlanObservation(
      999,
      "Error: The saved-configuration file does not exist.",
      "<Huawei>",
    );
    assert.equal(absent.exists, false);

    assert.throws(
      () =>
        parseSavedVlanObservation(
          999,
          "Error: Unrecognized command found at '^' position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CONFIGURATION_SAVE_VERIFY_FAILED",
    );
  });

  test("parses saved VLAN batch ranges and stops at top-level commands", () => {
    const range = parseSavedVlanObservation(
      25,
      ["#", "vlan batch 10 20 to 30 40", "#"].join("\n"),
      "<Huawei>",
    );
    assert.equal(range.exists, true);
    assert.equal(range.description, null);

    const outsideRange = parseSavedVlanObservation(
      35,
      ["#", "vlan batch 10 20 to 30 40", "#"].join("\n"),
      "<Huawei>",
    );
    assert.equal(outsideRange.exists, false);

    const block = parseSavedVlanObservation(
      999,
      [
        "#",
        "vlan 999",
        " description MCP-TEST",
        "quit",
        " description WRONG-BLOCK",
        "#",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(block.exists, true);
    assert.equal(block.description, "MCP-TEST");
  });

  test("parses stable device identity fields from fixed read-only outputs", () => {
    assert.equal(parseSysname("sysname Huawei"), "Huawei");
    assert.equal(
      parseSystemMac("System bridge MAC address: 4c1f-cc9f-4eb1"),
      "4C1FCC9F4EB1",
    );
    assert.equal(
      parseEsn("ESN of slot 0 is 210235448310E968BD68"),
      "210235448310E968BD68",
    );
    assert.equal(normalizeMacAddress("4C-1F-CC-9F-4E-B1"), "4C1FCC9F4EB1");
    assert.equal(normalizeMacAddress("not-a-mac"), null);
  });

  test("parses current and saved access VLAN interface state", () => {
    const current = parseAccessVlanObservation(
      "GigabitEthernet0/0/24",
      [
        "Port                    Link Type    PVID  Trunk VLAN List",
        "GigabitEthernet0/0/24   access       10    -",
      ].join("\n"),
      [
        "interface GigabitEthernet0/0/24",
        " port link-type access",
        " port default vlan 10",
        "#",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(current.linkType, "access");
    assert.equal(current.accessVlan, 10);
    assert.equal(current.explicitDefaultVlan, true);

    const saved = parseSavedAccessVlanObservation(
      "GigabitEthernet0/0/24",
      [
        "#",
        "interface GigabitEthernet0/0/24",
        " port link-type access",
        " port default vlan 999",
        "#",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(saved.linkType, "access");
    assert.equal(saved.accessVlan, 999);
    assert.equal(saved.explicitDefaultVlan, true);
  });

  test("accepts VLAN 1 for access-port rollback and persistence", async () => {
    const client = new HuaweiConsoleClient();
    const reachesConsole = (error: unknown) =>
      error instanceof Error &&
      "code" in error &&
      error.code === "NETWORK_ERROR";

    await assert.rejects(
      () =>
        client.rollbackAccessVlan({
          port: 0,
          expectedModel: "S5700",
          interfaceName: "GigabitEthernet0/0/24",
          restore: {
            linkType: "access",
            accessVlan: 1,
            explicitDefaultVlan: false,
          },
        }),
      reachesConsole,
    );

    await assert.rejects(
      () =>
        client.persistAccessVlan({
          port: 0,
          expectedModel: "S5700",
          interfaceName: "GigabitEthernet0/0/24",
          expectedVlan: 1,
        }),
      reachesConsole,
    );
  });

  test("parses Huawei abbreviated interface names in port VLAN output", () => {
    for (const [interfaceName, abbreviatedName] of [
      ["GigabitEthernet0/0/24", "GE0/0/24"],
      ["XGigabitEthernet0/0/25", "XGE0/0/25"],
      ["Ethernet0/0/26", "Eth0/0/26"],
      ["10GE0/0/27", "10GE0/0/27"],
    ] as const) {
      const observation = parseAccessVlanObservation(
        interfaceName,
        [
          "Port                    Link Type    PVID  Trunk VLAN List",
          `${abbreviatedName.padEnd(24)}access       10    -`,
        ].join("\n"),
        [
          `interface ${interfaceName}`,
          " port link-type access",
          " port default vlan 10",
          "#",
        ].join("\n"),
        "<Huawei>",
      );
      assert.equal(observation.linkType, "access");
      assert.equal(observation.accessVlan, 10);
    }
  });

  test("does not infer access mode from a missing saved interface block", () => {
    const absent = parseSavedAccessVlanObservation(
      "GigabitEthernet0/0/24",
      ["#", "interface GigabitEthernet0/0/23", "#"].join("\n"),
      "<Huawei>",
    );
    assert.equal(absent.exists, false);
    assert.equal(absent.linkType, null);
    assert.equal(absent.accessVlan, null);

    const missingSavedFile = parseSavedAccessVlanObservation(
      "GigabitEthernet0/0/24",
      "Error: The saved-configuration file does not exist.",
      "<Huawei>",
    );
    assert.equal(missingSavedFile.exists, false);
    assert.equal(missingSavedFile.linkType, null);
    assert.equal(missingSavedFile.accessVlan, null);
  });

  test("uses hybrid for a saved interface without a link-type command", () => {
    const observation = parseSavedAccessVlanObservation(
      "GigabitEthernet0/0/24",
      ["#", "interface GigabitEthernet0/0/24", " shutdown", "#"].join("\n"),
      "<Huawei>",
    );
    assert.equal(observation.exists, true);
    assert.equal(observation.linkType, "hybrid");
    assert.equal(observation.accessVlan, 1);
    assert.equal(observation.explicitDefaultVlan, false);
  });

  test("rejects saved access VLAN CLI errors instead of treating them as absent", () => {
    assert.throws(
      () =>
        parseSavedAccessVlanObservation(
          "GigabitEthernet0/0/24",
          "Error: Unrecognized command found at '^' position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CONFIGURATION_SAVE_VERIFY_FAILED",
    );
  });

  test("parses current trunk allowed VLANs with aliases and ranges", () => {
    const observation = parseTrunkVlanObservation(
      "GigabitEthernet0/0/24",
      [
        "Port                    Link Type    PVID  Trunk VLAN List",
        "GE0/0/24                trunk        1     10-20,30",
      ].join("\n"),
      [
        "interface GigabitEthernet0/0/24",
        " port link-type trunk",
        " port trunk allow-pass vlan 10 to 20 30 40",
        "#",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(observation.exists, true);
    assert.equal(observation.linkType, "trunk");
    assert.deepEqual(observation.allowedVlans, [
      1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 30, 40,
    ]);
    assert.equal(observation.allowsAll, false);
  });

  test("parses saved trunk state and distinguishes absence from CLI errors", () => {
    const saved = parseSavedTrunkVlanObservation(
      "XGigabitEthernet0/0/25",
      [
        "#",
        "interface XGE0/0/25",
        " port link-type trunk",
        " port trunk allow-pass vlan 100 to 105 200",
        "#",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(saved.exists, true);
    assert.equal(saved.linkType, "trunk");
    assert.deepEqual(saved.allowedVlans, [1, 100, 101, 102, 103, 104, 105, 200]);

    const absent = parseSavedTrunkVlanObservation(
      "GigabitEthernet0/0/24",
      "Error: The saved-configuration file does not exist.",
      "<Huawei>",
    );
    assert.equal(absent.exists, false);
    assert.equal(absent.linkType, null);
    assert.equal(absent.allowedVlans.length, 0);

    const missingBlock = parseSavedTrunkVlanObservation(
      "GigabitEthernet0/0/24",
      [
        "#",
        "interface GigabitEthernet0/0/23",
        " port link-type trunk",
        "#",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(missingBlock.exists, false);
    assert.equal(missingBlock.linkType, null);
    assert.equal(missingBlock.allowedVlans.length, 0);

    assert.throws(
      () =>
        parseSavedTrunkVlanObservation(
          "GigabitEthernet0/0/24",
          "Error: Unrecognized command found at '^' position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CONFIGURATION_SAVE_VERIFY_FAILED",
    );
  });

  test("parses structured switchport state from port VLAN and interface configuration", () => {
    const result = parseSwitchportObservation(
      [
        "Port                    Link Type    PVID  Trunk VLAN List",
        "GE0/0/1                access       10    -",
        "GE0/0/2                trunk        1     10-12,20",
        "GE0/0/3                hybrid       30    -",
      ].join("\n"),
      [
        "interface GigabitEthernet0/0/1",
        " port link-type access",
        " port default vlan 10",
        "#",
        "interface GigabitEthernet0/0/2",
        " port link-type trunk",
        " port trunk allow-pass vlan 10 to 12 20",
        "#",
        "interface GigabitEthernet0/0/3",
        " port link-type hybrid",
        " port hybrid tagged vlan 30 to 31",
        " port hybrid untagged vlan 40",
        "#",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(result.interfaceCount, 3);
    assert.deepEqual(result.interfaces[0], {
      interfaceName: "GigabitEthernet0/0/1",
      linkType: "access",
      pvid: 10,
      allowVlans: [10],
      allowsAll: false,
      tagged: [],
      untagged: [10],
    });
    assert.equal(result.interfaces[1]?.interfaceName, "GigabitEthernet0/0/2");
    assert.deepEqual(result.interfaces[1]?.allowVlans, [1, 10, 11, 12, 20]);
    assert.deepEqual(result.interfaces[1]?.tagged, [10, 11, 12, 20]);
    assert.deepEqual(result.interfaces[1]?.untagged, [1]);
    assert.deepEqual(result.interfaces[2]?.tagged, [30, 31]);
    assert.deepEqual(result.interfaces[2]?.untagged, [40]);
  });

  test("parses running and saved port-isolation state", () => {
    const current = parsePortIsolationObservation(
      "GigabitEthernet0/0/24",
      "GigabitEthernet0/0/24   access       10    -",
      [
        "interface GigabitEthernet0/0/24",
        " port-isolate enable group 7",
        "#",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(current.exists, true);
    assert.equal(current.enabled, true);
    assert.equal(current.groupId, 7);

    const saved = parseSavedPortIsolationObservation(
      "GigabitEthernet0/0/24",
      [
        "#",
        "interface GigabitEthernet0/0/24",
        " port-isolate enable group 7",
        "#",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(saved.exists, true);
    assert.equal(saved.groupId, 7);
  });

  test("inspects the AC switchport view through fixed display commands", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei AC6005 Wireless Access Controller VRP 5.160",
        runningConfigurations: [
          [
            "interface GigabitEthernet0/0/1",
            " port link-type access",
            " port default vlan 10",
            "#",
          ].join("\r\n"),
        ],
        portVlanOutput: [
          "Port                    Link Type    PVID  Trunk VLAN List",
          "GigabitEthernet0/0/1   access       10    -",
        ].join("\r\n"),
      },
      async ({ port, commands }) => {
        const result = await client.inspect({
          port,
          expectedModel: "AC6005",
          view: "switchport",
        });
        const facts = result.facts as {
          kind: string;
          interfaceCount: number;
        };
        assert.equal(facts.kind, "switchport");
        assert.equal(facts.interfaceCount, 1);
        assert.equal(result.output, "Switchport configuration contents withheld; normalized entries only.");
        assert.deepEqual(commands.slice(-2), [
          "display port vlan",
          "display current-configuration",
        ]);
      },
    );
  });

  test("save_device_config skips save when save status is already in sync", async () => {
    const client = new HuaweiConsoleClient();
    const configuration = ["#", "vlan 1", "#"].join("\r\n");
    await withScriptedConsole(
      {
        runningConfigurations: [configuration],
        savedConfigurations: [configuration],
      },
      async ({ port, commands }) => {
        const result = await client.saveConfiguration({
          port,
          expectedModel: "S5700",
        });
        assert.equal(result.status, "verified");
        assert.equal(result.attempts, 0);
        assert.equal(result.saved, true);
        assert.equal(result.inSync, true);
        assert.equal(commands.includes("save"), false);
      },
    );
  });

  test("does not infer trunk mode from a saved interface without link-type", () => {
    const saved = parseSavedTrunkVlanObservation(
      "GigabitEthernet0/0/24",
      [
        "#",
        "interface GigabitEthernet0/0/24",
        " port trunk allow-pass vlan 20",
        "#",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(saved.exists, true);
    assert.equal(saved.linkType, "hybrid");
    assert.deepEqual(saved.allowedVlans, [1, 20]);
  });

  test("applies undo trunk allow-pass VLAN 1 before deriving the allowed set", () => {
    const saved = parseSavedTrunkVlanObservation(
      "GigabitEthernet0/0/24",
      [
        "#",
        "interface GigabitEthernet0/0/24",
        " port link-type trunk",
        " port trunk allow-pass vlan 10 to 12",
        " undo port trunk allow-pass vlan 1",
        "#",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(saved.exists, true);
    assert.equal(saved.linkType, "trunk");
    assert.deepEqual(saved.allowedVlans, [10, 11, 12]);
  });

  test("distinguishes absent, addressless, and configured Vlanif IP states", () => {
    const absent = parseVlanifIpObservation(
      998,
      ["#", "interface Vlanif997", "#"].join("\n"),
      "<Huawei>",
    );
    assert.equal(absent.exists, false);
    assert.equal(absent.ipAddress, null);

    const addressless = parseVlanifIpObservation(
      998,
      ["#", "interface Vlanif998", "#"].join("\n"),
      "<Huawei>",
    );
    assert.equal(addressless.exists, true);
    assert.equal(addressless.ipAddress, null);

    const configured = parseVlanifIpObservation(
      998,
      [
        "#",
        "interface Vlanif998",
        " ip address 198.18.98.1 255.255.255.0",
        "#",
      ].join("\n"),
      "<Huawei>",
    );
    assert.equal(configured.exists, true);
    assert.equal(configured.ipAddress, "198.18.98.1");
    assert.equal(configured.prefixLength, 24);
    assert.equal(configured.subnetMask, "255.255.255.0");
  });

  test("parses saved Vlanif state and distinguishes file absence from CLI errors", () => {
    const missingFile = parseSavedVlanifIpObservation(
      998,
      "Error: The saved-configuration file does not exist.",
      "<Huawei>",
    );
    assert.equal(missingFile.exists, false);

    const missingInterface = parseSavedVlanifIpObservation(
      998,
      ["#", "interface Vlanif1", " ip address 10.0.0.1 255.255.255.0", "#"].join(
        "\n",
      ),
      "<Huawei>",
    );
    assert.equal(missingInterface.exists, false);

    assert.throws(
      () =>
        parseSavedVlanifIpObservation(
          998,
          "Error: Unrecognized command found at '^' position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CONFIGURATION_SAVE_VERIFY_FAILED",
    );
  });

  test("parses assigned addresses from display ip interface brief", () => {
    const interfaces = parseIpInterfaceAddresses(
      [
        "Interface                   IP Address/Mask      Physical   Protocol",
        "Vlanif1                     unassigned           up         down",
        "Vlanif10                    10.10.10.1/24        up         up",
        "GigabitEthernet0/0/1        192.0.2.1/30         up         up",
      ].join("\n"),
      "<Huawei>",
    );
    assert.deepEqual(
      interfaces.map((entry) => ({
        interfaceName: entry.interfaceName,
        ipAddress: entry.ipAddress,
        prefixLength: entry.prefixLength,
      })),
      [
        {
          interfaceName: "Vlanif10",
          ipAddress: "10.10.10.1",
          prefixLength: 24,
        },
        {
          interfaceName: "GigabitEthernet0/0/1",
          ipAddress: "192.0.2.1",
          prefixLength: 30,
        },
      ],
    );
  });

  test("treats S5700 Wrong parameter as absent only when brief confirms no Vlanif", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        currentConfiguration:
          "^\r\nError: Wrong parameter found at ^ position.",
        brief: [
          "Interface                   IP Address/Mask      Physical   Protocol",
          "Vlanif1                     unassigned           up         down",
          "GigabitEthernet0/0/1         unassigned           up         down",
        ].join("\r\n"),
      },
      async ({ port, commands }) => {
        const observation = await client.readVlanifIp({
          port,
          expectedModel: "S5700",
          vlanId: 998,
        });
        assert.equal(observation.exists, false);
        assert.equal(observation.ipAddress, null);
        assert.deepEqual(commands, [
          "display version",
          "display current-configuration interface Vlanif998",
          "display ip interface brief",
        ]);
      },
    );
  });

  test("rejects S5700 Wrong parameter when brief still contains the Vlanif", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        currentConfiguration:
          "^\r\nError: Wrong parameter found at ^ position.",
        brief: [
          "Interface                   IP Address/Mask      Physical   Protocol",
          "Vlanif998                   unassigned           up         down",
        ].join("\r\n"),
      },
      async ({ port, commands }) => {
        await assert.rejects(
          () =>
            client.readVlanifIp({
              port,
              expectedModel: "S5700",
              vlanId: 998,
            }),
          (error: unknown) =>
            error instanceof Error &&
            "code" in error &&
            error.code === "CLI_COMMAND_REJECTED",
        );
        assert.equal(commands.includes("display ip interface brief"), true);
      },
    );
  });

  test("rejects other Vlanif CLI errors without guessing from brief", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        currentConfiguration:
          "^\r\nError: Unrecognized command found at '^' position.",
        brief: "Interface IP Address/Mask Physical Protocol",
      },
      async ({ port, commands }) => {
        await assert.rejects(
          () =>
            client.readVlanifIp({
              port,
              expectedModel: "S5700",
              vlanId: 998,
            }),
          (error: unknown) =>
            error instanceof Error &&
            "code" in error &&
            error.code === "CLI_COMMAND_REJECTED",
        );
        assert.equal(commands.includes("display ip interface brief"), false);
      },
    );
  });

  test("rejects the cross-check when display ip interface brief fails", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        currentConfiguration:
          "^\r\nError: Wrong parameter found at ^ position.",
        brief: "^\r\nError: Wrong parameter found at ^ position.",
      },
      async ({ port, commands }) => {
        await assert.rejects(
          () =>
            client.readVlanifIp({
              port,
              expectedModel: "S5700",
              vlanId: 998,
            }),
          (error: unknown) =>
            error instanceof Error &&
            "code" in error &&
            error.code === "CLI_COMMAND_REJECTED",
        );
        assert.equal(commands.includes("display ip interface brief"), true);
      },
    );
  });

  test("verifies the configured IPv4 address on a forward Vlanif save", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        savedConfigurations: [
          ["#", "interface Vlanif1", "#"].join("\r\n"),
          [
            "#",
            "interface Vlanif998",
            " ip address 198.18.98.1 255.255.255.0",
            "#",
          ].join("\r\n"),
        ],
      },
      async ({ port }) => {
        const result = await client.persistVlanifIp({
          port,
          expectedModel: "S5700",
          vlanId: 998,
          expectedExists: true,
          expectedIpAddress: "198.18.98.1",
          expectedPrefixLength: 24,
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.ipAddress, "198.18.98.1");
        assert.equal(result.after?.prefixLength, 24);
      },
    );
  });

  test("rejects a forward Vlanif save when the saved IP or prefix does not match", async () => {
    for (const savedAddress of [
      " ip address 198.18.98.2 255.255.255.0",
      " ip address 198.18.98.1 255.255.255.128",
    ]) {
      const client = new HuaweiConsoleClient();
      await withScriptedConsole(
        {
          savedConfigurations: [
            ["#", "interface Vlanif1", "#"].join("\r\n"),
            ["#", "interface Vlanif998", savedAddress, "#"].join("\r\n"),
          ],
        },
        async ({ port }) => {
          const result = await client.persistVlanifIp({
            port,
            expectedModel: "S5700",
            vlanId: 998,
            expectedExists: true,
            expectedIpAddress: "198.18.98.1",
            expectedPrefixLength: 24,
          });
          assert.equal(result.status, "verification_failed");
          assert.equal(
            result.error?.code,
            "CONFIGURATION_SAVE_VERIFY_FAILED",
          );
        },
      );
    }
  });

  test("verifies rollback Vlanif saves for absent and addressless interfaces", async () => {
    for (const savedConfiguration of [
      ["#", "interface Vlanif1", "#"].join("\r\n"),
      ["#", "interface Vlanif998", "#"].join("\r\n"),
    ]) {
      const client = new HuaweiConsoleClient();
      await withScriptedConsole(
        { savedConfigurations: [savedConfiguration, savedConfiguration] },
        async ({ port }) => {
          const result = await client.persistVlanifIp({
            port,
            expectedModel: "S5700",
            vlanId: 998,
            expectedExists: savedConfiguration.includes("interface Vlanif998"),
            expectedIpAddress: null,
            expectedPrefixLength: null,
          });
          assert.equal(result.status, "verified");
          assert.equal(result.after?.ipAddress, null);
        },
      );
    }
  });

  test("parses Huawei static routes with dotted masks and effective preference", () => {
    const table = parseStaticRouteTable(
      [
        "ip route-static 198.18.99.0 255.255.255.0 198.18.98.254",
        "ip route-static 198.18.100.0 255.255.255.0 198.18.98.253 preference 100",
      ].join("\r\n"),
      "<Huawei>",
    );
    assert.equal(table.routes.length, 2);
    assert.deepEqual(
      table.routes.map((route) => ({
        destination: route.destination,
        prefixLength: route.prefixLength,
        subnetMask: route.subnetMask,
        nextHop: route.nextHop,
        preference: route.preference,
        effectivePreference: route.effectivePreference,
      })),
      [
        {
          destination: "198.18.99.0",
          prefixLength: 24,
          subnetMask: "255.255.255.0",
          nextHop: "198.18.98.254",
          preference: null,
          effectivePreference: 60,
        },
        {
          destination: "198.18.100.0",
          prefixLength: 24,
          subnetMask: "255.255.255.0",
          nextHop: "198.18.98.253",
          preference: 100,
          effectivePreference: 100,
        },
      ],
    );
  });

  test("allows an empty running static-route table but rejects CLI errors", () => {
    const empty = parseStaticRouteTable("", "<Huawei>");
    assert.deepEqual(empty.routes, []);

    assert.throws(
      () =>
        parseStaticRouteTable(
          "Error: Unrecognized command found at '^' position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CLI_COMMAND_REJECTED",
    );
  });

  test("distinguishes missing saved configuration from saved static-route CLI errors", () => {
    const missingFile = parseSavedStaticRouteTable(
      "Error: The saved-configuration file does not exist.",
      "<Huawei>",
    );
    assert.deepEqual(missingFile.routes, []);

    assert.throws(
      () =>
        parseSavedStaticRouteTable(
          "Error: Unrecognized command found at '^' position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CONFIGURATION_SAVE_VERIFY_FAILED",
    );
  });

  test("verifies exact fields when persisting an added static route", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        savedConfigurations: [
          "",
          [
            "ip route-static 198.18.99.0 255.255.255.0 198.18.98.254 preference 100",
          ].join("\r\n"),
        ],
      },
      async ({ port }) => {
        const result = await client.persistStaticRoute({
          port,
          expectedModel: "S5700",
          expectedExists: true,
          route: {
            destination: "198.18.99.0",
            prefixLength: 24,
            nextHop: "198.18.98.254",
            preference: 100,
          },
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.nextHop, "198.18.98.254");
        assert.equal(result.after?.effectivePreference, 100);
      },
    );
  });

  test("rejects a forward static-route save when exact fields differ", async () => {
    for (const savedRoute of [
      "ip route-static 198.18.99.0 255.255.255.0 198.18.98.253 preference 100",
      "ip route-static 198.18.99.0 255.255.255.0 198.18.98.254 preference 101",
    ]) {
      const client = new HuaweiConsoleClient();
      await withScriptedConsole(
        { savedConfigurations: ["", savedRoute] },
        async ({ port }) => {
          const result = await client.persistStaticRoute({
            port,
            expectedModel: "S5700",
            expectedExists: true,
            route: {
              destination: "198.18.99.0",
              prefixLength: 24,
              nextHop: "198.18.98.254",
              preference: 100,
            },
          });
          assert.equal(result.status, "verification_failed");
          assert.equal(
            result.error?.code,
            "CONFIGURATION_SAVE_VERIFY_FAILED",
          );
        },
      );
    }
  });

  test("verifies an exact static route is absent when persisting a rollback", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        savedConfigurations: [
          "ip route-static 198.18.99.0 255.255.255.0 198.18.98.254 preference 100",
          "",
        ],
      },
      async ({ port }) => {
        const result = await client.persistStaticRoute({
          port,
          expectedModel: "S5700",
          expectedExists: false,
          route: {
            destination: "198.18.99.0",
            prefixLength: 24,
            nextHop: "198.18.98.254",
            preference: 100,
          },
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.exists, false);
      },
    );
  });

  test("applies add and remove commands with dotted masks and exact preference", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      { staticRoutes: [] },
      async ({ port, commands }) => {
        const added = await client.applyStaticRoute({
          port,
          expectedModel: "S5700",
          operation: "add",
          destination: "198.18.99.0",
          prefixLength: 24,
          nextHop: "198.18.98.254",
          preference: 100,
        });
        assert.equal(
          added.status,
          "verified",
          `static-route add failed: ${JSON.stringify(added)}`,
        );

        const removed = await client.applyStaticRoute({
          port,
          expectedModel: "S5700",
          operation: "remove",
          destination: "198.18.99.0",
          prefixLength: 24,
          nextHop: "198.18.98.254",
          preference: 100,
        });
        assert.equal(
          removed.status,
          "verified",
          `static-route remove failed: ${JSON.stringify(removed)}`,
        );
        assert.equal(
          commands.includes(
            "ip route-static 198.18.99.0 255.255.255.0 198.18.98.254 preference 100",
          ),
          true,
        );
        assert.equal(
          commands.includes(
            "undo ip route-static 198.18.99.0 255.255.255.0 198.18.98.254 preference 100",
          ),
          true,
        );
      },
    );
  });

  test("parses reachable and fully unreachable Huawei ping summaries", () => {
    const reachable = parsePingOutput(
      [
        "PING 198.18.98.254 (198.18.98.254): 56 data bytes, press CTRL_C to break",
        "--- 198.18.98.254 ping statistics ---",
        "3 packet(s) transmitted",
        "3 packet(s) received",
        "0.0% packet loss",
        "round-trip min/avg/max = 1/2/3 ms",
      ].join("\r\n"),
      "<Huawei>",
      "ping -c 3 -t 1000 198.18.98.254",
    );
    assert.equal(reachable.reachable, true);
    assert.equal(reachable.transmitted, 3);
    assert.equal(reachable.received, 3);
    assert.equal(reachable.lossPercent, 0);
    assert.deepEqual(reachable.rttMs, { min: 1, avg: 2, max: 3 });

    const unreachable = parsePingOutput(
      [
        "--- 198.18.98.254 ping statistics ---",
        "3 packet(s) transmitted",
        "0 packet(s) received",
        "100.0% packet loss",
      ].join("\r\n"),
      "<Huawei>",
      "ping -c 3 -t 1000 198.18.98.254",
    );
    assert.equal(unreachable.reachable, false);
    assert.equal(unreachable.lossPercent, 100);
    assert.equal(unreachable.rttMs, null);
  });

  test("rejects Huawei ping CLI errors", () => {
    assert.throws(
      () =>
        parsePingOutput(
          "Error: Wrong parameter found at ^ position.",
          "<Huawei>",
          "ping -c 3 -t 1000 198.18.98.254",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CLI_COMMAND_REJECTED",
    );
  });

  test("uses the fixed ping command template with optional source", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        pingOutput: [
          "3 packet(s) transmitted",
          "2 packet(s) received",
          "33.33% packet loss",
          "round-trip min/avg/max = 1/2/4 ms",
        ].join("\r\n"),
      },
      async ({ port, commands }) => {
        const ping = await client.pingDevice({
          port,
          expectedModel: "S5700",
          targetIp: "198.18.98.254",
          sourceIp: "198.18.98.1",
          count: 3,
          timeoutMs: 1000,
        });
        assert.equal(ping.reachable, true);
        assert.equal(ping.received, 2);
        assert.equal(
          commands.includes(
            "ping -c 3 -t 1000 -a 198.18.98.1 198.18.98.254",
          ),
          true,
        );
      },
    );
  });

  test("parses nested OSPF process, area, and network blocks without crossing scopes", () => {
    const configuration = parseOspfConfiguration(
      [
        "ospf 99",
        " area 0",
        "  network 198.18.99.0 0.0.0.255",
        "ospf 100",
        " area 0.0.0.1",
        "  network 198.18.100.0 0.0.0.255",
        "#",
        "interface Vlanif1",
        " ip address 10.0.0.1 255.255.255.0",
      ].join("\r\n"),
      "<Huawei>",
    );
    assert.deepEqual(configuration.processIds, [99, 100]);
    assert.deepEqual(configuration.networks, [
      {
        processId: 99,
        areaId: "0.0.0.0",
        network: "198.18.99.0",
        prefixLength: 24,
        wildcard: "0.0.0.255",
      },
      {
        processId: 100,
        areaId: "0.0.0.1",
        network: "198.18.100.0",
        prefixLength: 24,
        wildcard: "0.0.0.255",
      },
    ]);
  });

  test("treats an S5700 wrong-parameter OSPF read as empty only when brief is empty", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        ospfConfiguration: [
          "^",
          "Error: Wrong parameter found at ^ position.",
        ],
        ospfBrief: "",
      },
      async ({ port, commands }) => {
        const configuration = await client.readOspfConfiguration({
          port,
          expectedModel: "S5700",
        });
        assert.deepEqual(configuration.processIds, []);
        assert.deepEqual(configuration.networks, []);
        assert.equal(commands.includes("display ospf brief"), true);
      },
    );
  });

  test("rejects an S5700 wrong-parameter OSPF read when brief reports configuration", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        ospfConfiguration: [
          "^",
          "Error: Wrong parameter found at ^ position.",
        ],
        ospfBrief: "OSPF Process 99 with Router ID 198.18.98.1",
      },
      async ({ port, commands }) => {
        await assert.rejects(
          () =>
            client.readOspfConfiguration({
              port,
              expectedModel: "S5700",
            }),
          (error: unknown) =>
            error instanceof Error &&
            "code" in error &&
            error.code === "CLI_COMMAND_REJECTED",
        );
        assert.equal(commands.includes("display ospf brief"), true);
      },
    );
  });

  test("rejects non-wrong-parameter OSPF read errors without an absence cross-check", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        ospfConfiguration: [
          "Error: Unrecognized command found at '^' position.",
        ],
        ospfBrief: "",
      },
      async ({ port, commands }) => {
        await assert.rejects(
          () =>
            client.readOspfConfiguration({
              port,
              expectedModel: "S5700",
            }),
          (error: unknown) =>
            error instanceof Error &&
            "code" in error &&
            error.code === "CLI_COMMAND_REJECTED",
        );
        assert.equal(commands.includes("display ospf brief"), false);
      },
    );
  });

  test("distinguishes missing saved OSPF config from saved CLI errors", () => {
    const missing = parseSavedOspfConfiguration(
      "Error: The saved-configuration file does not exist.",
      "<Huawei>",
    );
    assert.deepEqual(missing.processIds, []);
    assert.deepEqual(missing.networks, []);
    assert.throws(
      () =>
        parseSavedOspfConfiguration(
          "Error: Unrecognized command found at '^' position.",
          "<Huawei>",
        ),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CONFIGURATION_SAVE_VERIFY_FAILED",
    );
  });

  test("confirms undo ospf with CR-only responses for S5700 and AR2220", async () => {
    for (const style of ["s5700", "ar2220"] as const) {
      const client = new HuaweiConsoleClient();
      await withScriptedConsole(
        {
          ...(style === "ar2220"
            ? { versionText: "Huawei AR2220 Router VRP 5.130" }
            : {}),
          ospfRollbackConfirmationStyle: style,
          ospfConfiguration: [
            "ospf 99",
            " area 0.0.0.0",
            "  network 198.18.99.0 0.0.0.255",
          ],
        },
        async ({ port, commands, commandTerminators }) => {
          const rollback = await client.rollbackOspfNetwork({
            port,
            expectedModel: style === "ar2220" ? "AR2220" : "S5700",
            target: {
              processId: 99,
              areaId: "0.0.0.0",
              network: "198.18.99.0",
              prefixLength: 24,
            },
            restoreNetworkExists: false,
            restoreProcessExists: false,
          });
          assert.equal(
            rollback.status,
            "verified",
            `OSPF rollback failed: ${JSON.stringify(rollback)}`,
          );
          assert.equal(rollback.after?.exists, false);
          assert.equal(rollback.after?.processExists, false);
          const undoIndex = commands.indexOf("undo ospf 99");
          assert.notEqual(undoIndex, -1);
          const response = style === "ar2220" ? "y" : "Y";
          assert.equal(commands[undoIndex + 1], response);
          assert.equal(commandTerminators[undoIndex], "CR");
          assert.equal(commandTerminators[undoIndex + 1], "CR");
        },
      );
    }
  });

  test("verifies positive and rollback OSPF persistence states independently", async () => {
    const target = {
      processId: 99,
      areaId: "0.0.0.0",
      network: "198.18.99.0",
      prefixLength: 24,
    };
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        savedConfigurations: [
          "",
          [
            "ospf 99",
            " area 0.0.0.0",
            "  network 198.18.99.0 0.0.0.255",
          ].join("\r\n"),
        ],
      },
      async ({ port }) => {
        const positive = await client.persistOspfNetwork({
          port,
          expectedModel: "S5700",
          target,
          expectedExists: true,
          expectedProcessExists: true,
        });
        assert.equal(positive.status, "verified");
        assert.equal(positive.after?.exists, true);
        assert.equal(positive.after?.processExists, true);
      },
    );

    const rollbackClient = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        savedConfigurations: [
          [
            "ospf 99",
            " area 0.0.0.0",
            "  network 198.18.99.0 0.0.0.255",
          ].join("\r\n"),
          "",
        ],
      },
      async ({ port }) => {
        const rollback = await rollbackClient.persistOspfNetwork({
          port,
          expectedModel: "S5700",
          target,
          expectedExists: false,
          expectedProcessExists: false,
        });
        assert.equal(rollback.status, "verified");
        assert.equal(rollback.after?.exists, false);
        assert.equal(rollback.after?.processExists, false);
      },
    );
  });

  test("rejects a positive OSPF save when the process is missing", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        savedConfigurations: [
          "",
          [
            "ospf 100",
            " area 0.0.0.0",
            "  network 198.18.99.0 0.0.0.255",
          ].join("\r\n"),
        ],
      },
      async ({ port }) => {
        const result = await client.persistOspfNetwork({
          port,
          expectedModel: "S5700",
          target: {
            processId: 99,
            areaId: "0.0.0.0",
            network: "198.18.99.0",
            prefixLength: 24,
          },
          expectedExists: true,
          expectedProcessExists: true,
        });
        assert.equal(result.status, "verification_failed");
        assert.equal(
          result.error?.code,
          "CONFIGURATION_SAVE_VERIFY_FAILED",
        );
      },
    );
  });

  test("parses AR NAT outbound, address-group, server, and ACL configuration", () => {
    const configuration = [
      "#",
      "acl number 2099",
      " rule 5 permit source 198.18.87.0 0.0.0.255",
      " rule 10 permit source 198.18.86.0 0.0.0.255",
      "#",
      "nat address-group 7",
      " address 198.18.88.10 198.18.88.20",
      "#",
      "interface GigabitEthernet0/0/1",
      " nat outbound 2099 address-group 7 no-pat",
      " nat server protocol tcp global current-interface 8080 inside 198.18.89.10 80",
      " nat server protocol udp global 198.18.98.1 5353 inside 198.18.89.11 53",
      "#",
      "return",
    ].join("\r\n");
    const parsed = parseNatConfiguration(configuration, "<Huawei>");
    assert.equal(parsed.outboundCount, 1);
    assert.equal(parsed.serverCount, 2);
    assert.deepEqual(parsed.outboundEntries[0], {
      interfaceName: "GigabitEthernet0/0/1",
      aclNumber: 2099,
      mode: "address_group",
      addressGroupId: 7,
      noPat: true,
    });
    assert.equal(parsed.serverEntries[0]?.protocol, "tcp");
    assert.equal(parsed.serverEntries[0]?.globalAddress, "current-interface");
    assert.equal(parsed.serverEntries[1]?.globalPort, 5353);
    assert.equal(parsed.aclEntries[0]?.ruleCount, 2);
    assert.equal(parsed.aclEntries[0]?.rules[0]?.sourceNetwork, "198.18.87.0");
    assert.deepEqual(parsed.addressGroupEntries[0], {
      groupId: 7,
      startIp: "198.18.88.10",
      endIp: "198.18.88.20",
    });
  });

  test("parses empty NAT inspection output and ACL table output", () => {
    const empty = parseNatInspection(
      "Info: No outbound NAT is configured.",
      "Info: No NAT server is configured.",
    );
    assert.equal(empty.kind, "nat");
    assert.equal(empty.outboundCount, 0);
    assert.equal(empty.serverCount, 0);
    assert.deepEqual(empty.outboundEntries, []);
    assert.deepEqual(empty.serverEntries, []);

    const acl = parseAclTable(
      [
        "Basic ACL 2099, 2 rules",
        " rule 5 permit source 198.18.87.0 0.0.0.255",
        " rule 10 deny source 198.18.86.0 0.0.0.255",
      ].join("\r\n"),
    );
    assert.equal(acl.kind, "acl");
    assert.equal(acl.aclCount, 1);
    assert.equal(acl.acls[0]?.aclNumber, 2099);
    assert.equal(acl.acls[0]?.ruleCount, 2);
    assert.equal(acl.acls[0]?.rules[1]?.action, "deny");
  });

  test("parses legacy single-line AR NAT address-group configuration", () => {
    const configuration = [
      "#",
      " nat address-group 7 198.18.88.10 198.18.88.20",
      "#",
      "interface GigabitEthernet0/0/1",
      " nat outbound 2099 address-group 7 no-pat",
      "#",
      "return",
    ].join("\r\n");
    const parsed = parseNatConfiguration(configuration, "<Huawei>");
    assert.deepEqual(parsed.addressGroupEntries, [
      {
        groupId: 7,
        startIp: "198.18.88.10",
        endIp: "198.18.88.20",
      },
    ]);
    assert.equal(parsed.outboundEntries[0]?.addressGroupId, 7);
  });

  test("parses AR display nat outbound and nat server table columns", () => {
    const parsed = parseNatInspection(
      [
        "NAT Outbound Information:",
        " Interface                     Acl     Address-group/IP/Interface      Type",
        "GigabitEthernet0/0/1 2099 address-group 7 no-pat",
        "GigabitEthernet0/0/2 2100 198.18.87.254 easyip",
        "GigabitEthernet0/0/0 2000 1 pat",
      ].join("\r\n"),
      [
        "NAT Server Information:",
        "GigabitEthernet0/0/1 tcp current-interface:8080 198.18.89.10:80",
        "GigabitEthernet0/0/1 udp 198.18.98.1:5353 198.18.89.11:53",
      ].join("\r\n"),
    );
    assert.equal(parsed.kind, "nat");
    assert.equal(parsed.outboundCount, 3);
    assert.deepEqual(parsed.outboundEntries[0], {
      interfaceName: "GigabitEthernet0/0/1",
      aclNumber: 2099,
      mode: "address_group",
      addressGroupId: 7,
      noPat: true,
    });
    assert.deepEqual(parsed.outboundEntries[1], {
      interfaceName: "GigabitEthernet0/0/2",
      aclNumber: 2100,
      mode: "easy_ip",
      addressGroupId: null,
      noPat: false,
    });
    assert.deepEqual(parsed.outboundEntries[2], {
      interfaceName: "GigabitEthernet0/0/0",
      aclNumber: 2000,
      mode: "address_group",
      addressGroupId: 1,
      noPat: false,
    });
    assert.equal(parsed.serverCount, 2);
    assert.deepEqual(parsed.serverEntries[0], {
      interfaceName: "GigabitEthernet0/0/1",
      protocol: "tcp",
      globalAddress: "current-interface",
      globalPort: 8080,
      insideIp: "198.18.89.10",
      insidePort: 80,
    });
    assert.deepEqual(parsed.serverEntries[1], {
      interfaceName: "GigabitEthernet0/0/1",
      protocol: "udp",
      globalAddress: "198.18.98.1",
      globalPort: 5353,
      insideIp: "198.18.89.11",
      insidePort: 53,
    });
  });

  test("parses AR2220 V200R003 multiline display nat server blocks", () => {
    const parsed = parseNatInspection(
      "Info: No outbound NAT is configured.",
      [
        "Nat Server Information:",
        "  Interface  : GigabitEthernet0/0/0",
        "    Global IP/Port     : 198.18.100.10/18080",
        "    Inside IP/Port     : 198.18.89.10/80(www)",
        "    Protocol : 6(tcp)",
        "    VPN instance-name  : ----",
        "    Acl number         : ----",
        "    Description : ----",
        "  Total :    1",
        "  Interface  : GigabitEthernet0/0/1",
        "    Global IP/Port     : current-interface/18081",
        "    Inside IP/Port     : 198.18.89.11/53(domain)",
        "    Protocol : 17(udp)",
        "    VPN instance-name  : ----",
        "    Acl number         : ----",
        "    Description : ----",
        "  Total :    2",
      ].join("\r\n"),
    );
    assert.equal(parsed.serverCount, 2);
    assert.deepEqual(parsed.serverEntries[0], {
      interfaceName: "GigabitEthernet0/0/0",
      protocol: "tcp",
      globalAddress: "198.18.100.10",
      globalPort: 18080,
      insideIp: "198.18.89.10",
      insidePort: 80,
    });
    assert.deepEqual(parsed.serverEntries[1], {
      interfaceName: "GigabitEthernet0/0/1",
      protocol: "udp",
      globalAddress: "current-interface",
      globalPort: 18081,
      insideIp: "198.18.89.11",
      insidePort: 53,
    });
  });

  test("normalizes AR2220 NAT server well-known port aliases in running, saved, and table views", async () => {
    const configuration = [
      "#",
      "interface GigabitEthernet0/0/0",
      " nat server protocol tcp global 198.18.100.10 18080 inside 198.18.89.10 www",
      "#",
      "return",
    ].join("\r\n");
    const parsed = parseNatConfiguration(configuration, "<Huawei>");
    assert.equal(parsed.serverCount, 1);
    assert.deepEqual(parsed.serverEntries[0], {
      interfaceName: "GigabitEthernet0/0/0",
      protocol: "tcp",
      globalAddress: "198.18.100.10",
      globalPort: 18080,
      insideIp: "198.18.89.10",
      insidePort: 80,
    });

    const table = parseNatInspection(
      "Info: No outbound NAT is configured.",
      [
        "NAT Server Information:",
        "GigabitEthernet0/0/0 tcp 198.18.100.10:18080 198.18.89.10:www",
        "GigabitEthernet0/0/0 tcp 198.18.100.10 18081 198.18.89.10 http",
        "GigabitEthernet0/0/0 udp 198.18.100.10:5353 198.18.89.10:53",
      ].join("\r\n"),
    );
    assert.equal(table.serverCount, 3);
    assert.equal(table.serverEntries[0]?.insidePort, 80);
    assert.equal(table.serverEntries[1]?.insidePort, 80);
    assert.equal(table.serverEntries[2]?.insidePort, 53);

    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AR2220",
        runningConfigurations: [configuration],
        savedConfigurations: [configuration],
      },
      async ({ port }) => {
        const target = {
          port,
          expectedModel: "AR2220",
          interfaceName: "GigabitEthernet0/0/0",
          protocol: "tcp" as const,
          globalAddress: "198.18.100.10",
          globalPort: 18080,
          insideIp: "198.18.89.10",
          insidePort: 80,
        };
        const running = await client.readNatServer(target);
        const saved = await client.readSavedNatServer(target);
        assert.equal(running.exists, true);
        assert.equal(saved.exists, true);
        assert.equal(running.insidePort, 80);
        assert.equal(saved.insidePort, 80);
      },
    );
  });

  test("parses AR static NAT configuration and display blocks without changing existing NAT counts", () => {
    const configuration = [
      "#",
      "interface GigabitEthernet0/0/0",
      " nat static global 198.18.100.20 inside 198.18.89.20",
      " nat static global 198.18.100.21 inside 198.18.89.21 netmask 255.255.255.255",
      " nat static global 198.18.100.32 inside 198.18.89.32 netmask 255.255.255.240",
      "#",
      "return",
    ].join("\r\n");
    const configured = parseNatConfiguration(configuration, "<Huawei>");
    assert.equal(configured.staticCount, 3);
    assert.equal(configured.outboundCount, 0);
    assert.equal(configured.serverCount, 0);
    assert.deepEqual(configured.staticEntries[0], {
      interfaceName: "GigabitEthernet0/0/0",
      globalIp: "198.18.100.20",
      insideIp: "198.18.89.20",
      netmask: "255.255.255.255",
    });
    assert.deepEqual(configured.staticEntries[1], {
      interfaceName: "GigabitEthernet0/0/0",
      globalIp: "198.18.100.21",
      insideIp: "198.18.89.21",
      netmask: "255.255.255.255",
    });
    assert.equal(configured.staticEntries[2]?.netmask, "255.255.255.240");

    const inspected = parseNatInspection(
      "Info: No outbound NAT is configured.",
      "Info: No NAT server is configured.",
      [
        "Static NAT Information:",
        "  Interface  : GigabitEthernet0/0/0",
        "    Global IP  : 198.18.100.30/----",
        "    Inside IP  : 198.18.89.30/----",
        "    Netmask    : 255.255.255.255",
        "  Total : 1",
      ].join("\r\n"),
    );
    assert.equal(inspected.staticCount, 1);
    assert.deepEqual(inspected.staticEntries[0], {
      interfaceName: "GigabitEthernet0/0/0",
      globalIp: "198.18.100.30",
      insideIp: "198.18.89.30",
      netmask: "255.255.255.255",
    });
  });

  test("reads, applies, rolls back, and persists an AR static NAT host mapping", async () => {
    const absent = [
      "#",
      "interface GigabitEthernet0/0/0",
      "#",
      "return",
    ].join("\r\n");
    const present = [
      "#",
      "interface GigabitEthernet0/0/0",
      " nat static global 198.18.100.20 inside 198.18.89.20",
      "#",
      "return",
    ].join("\r\n");
    const client = new HuaweiConsoleClient();

    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AR2220",
        runningConfigurations: [present],
      },
      async ({ port }) => {
        const observed = await client.readNatStatic({
          port,
          expectedModel: "AR2220",
          interfaceName: "GigabitEthernet0/0/0",
          globalIp: "198.18.100.20",
          insideIp: "198.18.89.20",
          netmask: "255.255.255.255",
        });
        assert.equal(observed.exists, true);
      },
    );

    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AR2220",
        runningConfigurations: [absent, present],
        natStaticCommands: true,
      },
      async ({ port, commands }) => {
        const applied = await client.applyNatStatic({
          port,
          expectedModel: "AR2220",
          interfaceName: "GigabitEthernet0/0/0",
          globalIp: "198.18.100.20",
          insideIp: "198.18.89.20",
          netmask: "255.255.255.255",
          operation: "add",
        });
        assert.equal(applied.status, "verified");
        assert.equal(applied.after?.exists, true);
        assert.ok(
          commands.includes(
            "nat static global 198.18.100.20 inside 198.18.89.20",
          ),
        );
      },
    );

    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AR2220",
        runningConfigurations: [present, absent],
        natStaticCommands: true,
      },
      async ({ port, commands }) => {
        const rolledBack = await client.rollbackNatStatic({
          port,
          expectedModel: "AR2220",
          interfaceName: "GigabitEthernet0/0/0",
          globalIp: "198.18.100.20",
          insideIp: "198.18.89.20",
          netmask: "255.255.255.255",
          restoreExists: false,
        });
        assert.equal(rolledBack.status, "verified");
        assert.equal(rolledBack.after?.exists, false);
        assert.ok(
          commands.includes(
            "undo nat static global 198.18.100.20 inside 198.18.89.20",
          ),
        );
      },
    );

    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AR2220",
        savedConfigurations: [absent, present],
      },
      async ({ port, commands }) => {
        const persisted = await client.persistNatStatic({
          port,
          expectedModel: "AR2220",
          interfaceName: "GigabitEthernet0/0/0",
          globalIp: "198.18.100.20",
          insideIp: "198.18.89.20",
          netmask: "255.255.255.255",
          expectedExists: true,
        });
        assert.equal(persisted.status, "verified");
        assert.equal(persisted.after?.netmask, "255.255.255.255");
        assert.ok(commands.includes("save"));
      },
    );
  });

  test("exposes static NAT summaries through the read-only nat inspection view", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AR2220",
        natOutboundOutput: "Info: No outbound NAT is configured.",
        natServerOutput: "Info: No NAT server is configured.",
        natStaticOutput: [
          "Static NAT Information:",
          "  Interface  : GigabitEthernet0/0/0",
          "    Global IP  : 198.18.100.30/----",
          "    Inside IP  : 198.18.89.30/----",
          "    Netmask    : 255.255.255.255",
          "  Total : 1",
        ].join("\r\n"),
      },
      async ({ port }) => {
        const result = await client.inspect({
          port,
          expectedModel: "AR2220",
          view: "nat",
        });
        const facts = result.facts as {
          staticCount?: number;
          staticEntries?: Array<{ insideIp?: string }>;
        };
        assert.equal(facts.staticCount, 1);
        assert.equal(facts.staticEntries?.[0]?.insideIp, "198.18.89.30");
      },
    );
  });

  test("parses structured basic and advanced ACL rules without crossing other scopes", () => {
    const advancedTarget = {
      aclNumber: 3000,
      ruleId: 5,
      action: "permit" as const,
      protocol: "icmp" as const,
      source: {
        type: "network" as const,
        network: "198.18.87.0",
        prefixLength: 24,
      },
      destination: {
        type: "network" as const,
        network: "198.18.89.0",
        prefixLength: 24,
      },
      icmpType: "echo",
    };
    const configuration = [
      "#",
      "acl number 3000",
      " rule 5 permit icmp source 198.18.87.0 0.0.0.255 destination 198.18.89.0 0.0.0.255 icmp-type echo",
      " rule 10 deny ip source any destination 198.18.90.0 0.0.0.255",
      " rule 15 permit ip fragment",
      "#",
      "interface GigabitEthernet0/0/0",
      " ip address 198.18.89.1 255.255.255.0",
      "#",
      "return",
    ].join("\r\n");
    const advanced = parseAclRuleConfiguration(
      configuration,
      "<Huawei>",
      advancedTarget,
    );
    assert.equal(advanced.aclExists, true);
    assert.equal(advanced.exists, true);
    assert.equal(advanced.ruleCount, 3);
    assert.equal(advanced.rule?.protocol, "icmp");
    assert.equal(advanced.rule?.icmpType, "echo");

    const basic = parseAclRuleConfiguration(
      [
        "acl number 2000",
        " rule 5 deny source 198.18.87.0 0.0.0.255",
      ].join("\r\n"),
      "<Huawei>",
      {
        aclNumber: 2000,
        ruleId: 5,
        action: "deny",
        protocol: "ip",
        source: {
          type: "network",
          network: "198.18.87.0",
          prefixLength: 24,
        },
        destination: null,
        icmpType: null,
      },
    );
    assert.equal(basic.exists, true);
    assert.equal(basic.rule?.advanced, false);

    const unsupportedSequence = parseAclRuleConfiguration(
      configuration,
      "<Huawei>",
      {
        ...advancedTarget,
        ruleId: 15,
        protocol: "ip",
        source: {
          type: "any",
          network: null,
          prefixLength: null,
        },
        destination: null,
        icmpType: null,
      },
    );
    assert.equal(unsupportedSequence.sequenceExists, true);
    assert.equal(unsupportedSequence.exists, false);
    assert.equal(unsupportedSequence.rule, null);
  });

  test("builds, parses, and matches destination-port ACL rules with /32 host wildcards", () => {
    const target: AclRuleTarget = {
      aclNumber: 3015,
      ruleId: 10,
      action: "permit",
      protocol: "tcp",
      source: {
        type: "network",
        network: "192.168.1.1",
        prefixLength: 32,
      },
      destination: {
        type: "network",
        network: "172.16.1.100",
        prefixLength: 32,
      },
      icmpType: null,
      destinationPort: 21,
    };

    assert.equal(
      aclRuleCommand("add", target),
      "rule 10 permit tcp source 192.168.1.1 0.0.0.0 destination 172.16.1.100 0.0.0.0 destination-port eq 21",
    );

    const parsed = parseAclRuleConfiguration(
      [
        "acl number 3015",
        " rule 10 permit tcp source 192.168.1.1 0 destination 172.16.1.100 0 destination-port eq ftp",
      ].join("\r\n"),
      "<Huawei>",
      target,
    );
    assert.equal(parsed.exists, true);
    assert.ok(parsed.rule);
    assert.equal(parsed.rule.destinationPort, 21);
    assert.equal(parsed.rule.destinationPortToken, "ftp");
    assert.equal(parsed.rule.sourceWildcard, "0");
    assert.equal(parsed.rule.destinationWildcard, "0");
    assert.equal(
      aclRuleCommand("restore", target, parsed.rule),
      "rule 10 permit tcp source 192.168.1.1 0 destination 172.16.1.100 0 destination-port eq ftp",
    );
    for (const destinationPort of [0, 65536]) {
      assert.throws(
        () => aclRuleCommand("add", { ...target, destinationPort }),
        (error: unknown) =>
          error instanceof Error &&
          "code" in error &&
          error.code === "INVALID_ARGUMENT",
      );
    }
    assert.throws(
      () => aclRuleCommand("add", { ...target, protocol: "ip" }),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "INVALID_ARGUMENT",
    );
    for (const protocol of ["ip", "icmp"] as const) {
      const invalid = parseAclRuleConfiguration(
        [
          "acl number 3015",
          ` rule 10 permit ${protocol} destination-port eq ftp`,
        ].join("\r\n"),
        "<Huawei>",
        { ...target, protocol, icmpType: null },
      );
      assert.equal(invalid.sequenceExists, true);
      assert.equal(invalid.rule, null);
      assert.equal(invalid.exists, false);
    }
  });

  test("normalizes Huawei VRP ACL destination-port aliases", () => {
    const aliases = [
      ["ftp-data", 20],
      ["ftp", 21],
      ["ssh", 22],
      ["telnet", 23],
      ["smtp", 25],
      ["domain", 53],
      ["dns", 53],
      ["tftp", 69],
      ["www", 80],
      ["http", 80],
      ["pop3", 110],
      ["ntp", 123],
      ["snmp", 161],
      ["snmptrap", 162],
      ["bgp", 179],
      ["https", 443],
      ["syslog", 514],
    ] as const;
    for (const [token, destinationPort] of aliases) {
      const target: AclRuleTarget = {
        aclNumber: 3015,
        ruleId: 10,
        action: "permit",
        protocol: "tcp",
        source: { type: "any", network: null, prefixLength: null },
        destination: null,
        icmpType: null,
        destinationPort,
      };
      const parsed = parseAclRuleConfiguration(
        [
          "acl number 3015",
          ` rule 10 permit tcp destination-port eq ${token}`,
        ].join("\r\n"),
        "<Huawei>",
        target,
      );
      assert.equal(parsed.exists, true, token);
      assert.equal(parsed.rule?.destinationPort, destinationPort, token);
      assert.equal(parsed.rule?.destinationPortToken, token, token);
    }
  });

  test("parses mixed Basic and Advanced ACL blocks from display acl all", () => {
    const output = [
      "Basic ACL 2000, 2 rules",
      "Acl's step is 5",
      " rule 5 permit source 192.168.1.0 0.0.0.255",
      " rule 10 deny",
      "Advanced ACL 3015, 7 rules",
      "Acl's step is 5",
      " rule 5 permit icmp source 192.168.1.1 0 destination 172.16.1.100 0 icmp-type echo",
      " rule 10 permit tcp source 192.168.1.1 0 destination 172.16.1.100 0 destination-port eq ftp",
      " rule 15 permit tcp source 192.168.1.2 0 destination 172.16.1.100 0 destination-port eq www",
      " rule 20 permit udp source 192.168.1.0 0.0.0.255 destination 172.16.1.0 0.0.0.255 destination-port eq dns",
      " rule 25 deny tcp source 192.168.1.3 0 destination 172.16.1.0 0.0.0.255 destination-port eq telnet",
      " rule 30 permit ip",
      " rule 35 deny ip source any destination any",
    ].join("\r\n");
    const parsed = parseAclTable(output);
    assert.equal(parsed.kind, "acl");
    assert.equal(parsed.aclCount, 2);
    assert.equal(parsed.acls[0]?.aclNumber, 2000);
    assert.equal(parsed.acls[0]?.type, "basic");
    assert.equal(parsed.acls[0]?.ruleCount, 2);
    assert.equal(parsed.acls[0]?.rules.length, 2);
    assert.equal(parsed.acls[0]?.rules[0]?.protocol, "ip");
    assert.equal(parsed.acls[0]?.rules[0]?.sourceNetwork, "192.168.1.0");

    const advanced = parsed.acls[1];
    assert.equal(advanced?.aclNumber, 3015);
    assert.equal(advanced?.type, "advanced");
    assert.equal(advanced?.ruleCount, 7);
    assert.equal(advanced?.rules.length, 7);
    assert.equal(advanced?.rules[0]?.protocol, "icmp");
    assert.equal(advanced?.rules[0]?.icmpType, "echo");
    assert.equal(advanced?.rules[0]?.sourceWildcard, "0");
    assert.equal(advanced?.rules[0]?.destinationWildcard, "0");
    assert.equal(advanced?.rules[1]?.destinationPort, 21);
    assert.equal(advanced?.rules[1]?.destinationPortToken, "ftp");
    assert.equal(advanced?.rules[2]?.destinationPort, 80);
    assert.equal(advanced?.rules[2]?.destinationPortToken, "www");
    assert.equal(advanced?.rules[3]?.protocol, "udp");
    assert.equal(advanced?.rules[3]?.destinationPort, 53);
    assert.equal(advanced?.rules[4]?.action, "deny");
    assert.equal(advanced?.rules[4]?.destinationPort, 23);
    assert.equal(advanced?.rules[5]?.protocol, "ip");
    assert.equal(advanced?.rules[6]?.action, "deny");
    assert.equal(advanced?.rules[6]?.sourceNetwork, null);

    const facts = parseConsoleFacts("acl", output) as unknown as {
      aclCount: number;
      acls: Array<{ ruleCount: number; type: string }>;
    };
    assert.equal(facts.aclCount, 2);
    assert.equal(facts.acls[1]?.ruleCount, 7);
    assert.equal(facts.acls[1]?.type, "advanced");
  });

  test("parses directional interface traffic-filter bindings", () => {
    const output = [
      "#",
      "interface GigabitEthernet0/0/0",
      " traffic-filter inbound acl 3000",
      " traffic-filter outbound acl 3001",
      "#",
      "return",
    ].join("\r\n");
    const inbound = parseTrafficFilterConfiguration(
      output,
      "<Huawei>",
      "GigabitEthernet0/0/0",
      "inbound",
    );
    const outbound = parseTrafficFilterConfiguration(
      output,
      "<Huawei>",
      "GigabitEthernet0/0/0",
      "outbound",
    );
    assert.equal(inbound.exists, true);
    assert.equal(inbound.aclNumber, 3000);
    assert.equal(outbound.aclNumber, 3001);
  });

  test("rejects generic VRP Router traffic-filter when the live model is not AR2220", async () => {
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText: [
          "Huawei Versatile Routing Platform Software",
          "VRP (R) software, Version 5.110",
          "Quidway Router",
        ].join("\r\n"),
      },
      async ({ port }) => {
        await assert.rejects(
          () =>
            client.readTrafficFilter({
              port,
              expectedModel: "Router",
              interfaceName: "GigabitEthernet0/0/0",
              direction: "inbound",
            }),
          (error: unknown) =>
            error instanceof Error &&
            "code" in error &&
            error.code === "DEVICE_IDENTITY_MISMATCH",
        );
      },
    );
  });

  test("returns redacted configuration sections without credentials", () => {
    const running = [
      "#",
      "interface GigabitEthernet0/0/0",
      " ip address 198.18.89.1 255.255.255.0",
      " nat server protocol tcp global 198.18.100.10 18080 inside 198.18.89.10 80",
      " traffic-filter inbound acl 3000",
      "#",
      "ospf 99",
      " area 0",
      "  authentication-mode hmac-md5 cipher %^%#CIPHER-SECRET%^%#",
      "#",
      "acl number 3000",
      " rule 5 permit icmp source 198.18.87.0 0.0.0.255 destination any",
      "#",
      "wlan",
      " security-profile name test",
      "  pass-phrase cipher %^%#WLAN-SECRET%^%#",
      "#",
      "vlan 998",
      " description MCP",
      "#",
      "return",
    ].join("\r\n");
    const saved = [
      "#",
      "interface GigabitEthernet0/0/0",
      " ip address 198.18.89.1 255.255.255.0",
      "#",
      "return",
    ].join("\r\n");
    const allSummary = parseConfigurationView(
      running,
      saved,
      "<Huawei>",
      undefined,
    );
    assert.equal(allSummary.kind, "configuration");
    assert.equal(allSummary.selected, null);
    assert.ok(allSummary.running.sections.nat.lineCount > 0);
    assert.ok(allSummary.running.sections.acl.lineCount > 0);

    const selected = parseConfigurationView(
      running,
      saved,
      "<Huawei>",
      "ospf",
    );
    assert.equal(selected.selected?.section, "ospf");
    const selectedText = (selected.selected?.runningLines ?? []).join("\n");
    assert.equal(selectedText.includes("[REDACTED]"), true);
    assert.equal(selectedText.includes("CIPHER-SECRET"), false);
    assert.equal(selectedText.includes("authentication-mode [REDACTED]"), true);
    for (const section of [
      "interface",
      "ospf",
      "wlan",
      "vlan",
      "nat",
      "acl",
    ] as const) {
      const view = parseConfigurationView(
        running,
        saved,
        "<Huawei>",
        section,
      );
      const text = (view.selected?.runningLines ?? []).join("\n");
      assert.equal(text.includes("CIPHER-SECRET"), false);
      assert.equal(text.includes("WLAN-SECRET"), false);
    }
  });

  test("applies a fixed advanced ACL rule and verifies the exact sequence", async () => {
    const before = ["#", "return"].join("\r\n");
    const after = [
      "#",
      "acl number 3000",
      " rule 5 permit icmp source 198.18.87.0 0.0.0.255 destination 198.18.89.0 0.0.0.255 icmp-type echo",
      "#",
      "return",
    ].join("\r\n");
    const target = {
      aclNumber: 3000,
      ruleId: 5,
      action: "permit" as const,
      protocol: "icmp" as const,
      source: {
        type: "network" as const,
        network: "198.18.87.0",
        prefixLength: 24,
      },
      destination: {
        type: "network" as const,
        network: "198.18.89.0",
        prefixLength: 24,
      },
      icmpType: "echo",
    };
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText: "Huawei AR2220 Router VRP 5.130",
        runningConfigurations: [before, after],
        aclCommands: true,
      },
      async ({ port, commands }) => {
        const result = await client.applyAclRule({
          port,
          expectedModel: "AR2220",
          operation: "add",
          target,
          beforeAclExists: false,
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.exists, true);
        assert.equal(commands.includes("acl number 3000"), true);
        assert.equal(
          commands.includes(
            "rule 5 permit icmp source 198.18.87.0 0.0.0.255 destination 198.18.89.0 0.0.0.255 icmp-type echo",
          ),
          true,
        );
      },
    );
  });

  test("binds an existing advanced ACL as an interface traffic-filter", async () => {
    const before = [
      "#",
      "acl number 3000",
      " rule 5 permit ip",
      "#",
      "interface GigabitEthernet0/0/0",
      " ip address 198.18.89.1 255.255.255.0",
      "#",
      "return",
    ].join("\r\n");
    const after = before.replace(
      " ip address 198.18.89.1 255.255.255.0",
      " traffic-filter inbound acl 3000\r\n ip address 198.18.89.1 255.255.255.0",
    );
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText: "Huawei AR2220 Router VRP 5.130",
        runningConfigurations: [before, before, after],
        trafficFilterCommands: true,
      },
      async ({ port, commands }) => {
        const result = await client.applyTrafficFilter({
          port,
          expectedModel: "AR2220",
          operation: "set",
          interfaceName: "GigabitEthernet0/0/0",
          direction: "inbound",
          aclNumber: 3000,
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.aclNumber, 3000);
        assert.equal(
          commands.includes("traffic-filter inbound acl 3000"),
          true,
        );
      },
    );
  });

  test("removes a NAT server entry printed with www using a numeric undo port", async () => {
    const withEntry = [
      "#",
      "interface GigabitEthernet0/0/0",
      " nat server protocol tcp global 198.18.100.10 18080 inside 198.18.89.10 www",
      "#",
      "return",
    ].join("\r\n");
    const withoutEntry = [
      "#",
      "interface GigabitEthernet0/0/0",
      "#",
      "return",
    ].join("\r\n");
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AR2220",
        runningConfigurations: [withEntry, withoutEntry],
        natServerCommands: true,
      },
      async ({ port, commands }) => {
        const result = await client.applyNatServer({
          port,
          expectedModel: "AR2220",
          operation: "remove",
          interfaceName: "GigabitEthernet0/0/0",
          protocol: "tcp",
          globalAddress: "198.18.100.10",
          globalPort: 18080,
          insideIp: "198.18.89.10",
          insidePort: 80,
        });
        assert.equal(result.status, "verified");
        assert.equal(result.before.exists, true);
        assert.equal(result.after?.exists, false);
        assert.equal(
          commands.includes(
            "undo nat server protocol tcp global 198.18.100.10 18080 inside 198.18.89.10 80",
          ),
          true,
        );
      },
    );
  });

  test("applies VRP 5.110 single-line NAT address-group and verifies readback", async () => {
    const before = [
      "#",
      "interface GigabitEthernet0/0/1",
      "#",
      "return",
    ].join("\r\n");
    const after = [
      "#",
      "nat address-group 7 198.18.88.10 198.18.88.20",
      "#",
      "interface GigabitEthernet0/0/1",
      " nat outbound 2099 address-group 7 no-pat",
      "#",
      "return",
    ].join("\r\n");
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AR2220",
        runningConfigurations: [before, before, after],
        natAddressGroupCommands: true,
      },
      async ({ port, commands }) => {
        const result = await client.applyNatOutbound({
          port,
          expectedModel: "AR2220",
          operation: "set",
          interfaceName: "GigabitEthernet0/0/1",
          aclNumber: 2099,
          mode: "address_group",
          addressGroupId: 7,
          startIp: "198.18.88.10",
          endIp: "198.18.88.20",
          noPat: true,
          sourceNetworks: [],
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.addressGroupId, 7);
        assert.equal(
          commands.includes(
            "nat address-group 7 198.18.88.10 198.18.88.20",
          ),
          true,
        );
        assert.equal(
          commands.includes("address 198.18.88.10 198.18.88.20"),
          false,
        );
      },
    );
  });

  test("rolls back a newly created VRP 5.110 NAT address-group safely", async () => {
    const bound = [
      "#",
      "nat address-group 7 198.18.88.10 198.18.88.20",
      "#",
      "interface GigabitEthernet0/0/1",
      " nat outbound 2099 address-group 7 no-pat",
      "#",
      "return",
    ].join("\r\n");
    const cleanup = [
      "#",
      "nat address-group 7 198.18.88.10 198.18.88.20",
      "#",
      "interface GigabitEthernet0/0/1",
      "#",
      "return",
    ].join("\r\n");
    const baseline = [
      "#",
      "interface GigabitEthernet0/0/1",
      "#",
      "return",
    ].join("\r\n");
    const client = new HuaweiConsoleClient();
    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AR2220",
        runningConfigurations: [bound, cleanup, baseline],
        natAddressGroupCommands: true,
      },
      async ({ port, commands }) => {
        const result = await client.rollbackNatOutbound({
          port,
          expectedModel: "AR2220",
          interfaceName: "GigabitEthernet0/0/1",
          aclNumber: 2099,
          mode: "address_group",
          addressGroupId: 7,
          startIp: "198.18.88.10",
          endIp: "198.18.88.20",
          noPat: true,
          sourceNetworks: [],
          restoreExists: false,
          beforeSourceNetworks: [],
          beforeAclExists: false,
          beforeAddressGroupExists: false,
        });
        assert.equal(result.status, "verified");
        assert.equal(result.after?.exists, false);
        assert.equal(commands.includes("undo nat address-group 7"), true);
      },
    );

    await withScriptedConsole(
      {
        versionText:
          "Huawei Versatile Routing Platform Software\r\nQuidway AR2220",
        runningConfigurations: [bound, cleanup, cleanup],
        natAddressGroupCommands: true,
      },
      async ({ port, commands }) => {
        const result = await client.rollbackNatOutbound({
          port,
          expectedModel: "AR2220",
          interfaceName: "GigabitEthernet0/0/1",
          aclNumber: 2099,
          mode: "address_group",
          addressGroupId: 7,
          startIp: "198.18.88.10",
          endIp: "198.18.88.20",
          noPat: true,
          sourceNetworks: [],
          restoreExists: false,
          beforeSourceNetworks: [],
          beforeAclExists: false,
          beforeAddressGroupExists: true,
        });
        assert.equal(result.status, "verified");
        assert.equal(
          commands.includes("undo nat address-group 7"),
          false,
        );
      },
    );
  });
});
