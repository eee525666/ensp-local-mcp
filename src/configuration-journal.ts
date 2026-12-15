import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

export type JournalStageName =
  | "precheck"
  | "snapshot"
  | "apply"
  | "readback"
  | "save"
  | "final_verify";

export type JournalStageStatus =
  | "pending"
  | "running"
  | "succeeded"
  | "failed"
  | "skipped";

export interface ConfigurationTransactionStage {
  stage: JournalStageName;
  status: JournalStageStatus;
  observedAt: string;
  details?: Record<string, unknown>;
}

export interface ConfigurationTransactionRecord {
  schemaVersion: 1;
  planId: string;
  kind:
    | "create_vlan"
    | "assign_access_vlan"
    | "allow_trunk_vlans"
    | "configure_port_isolation"
    | "configure_vlanif_ip"
    | "configure_interface_ip"
    | "configure_static_route"
    | "configure_ospf_network"
    | "configure_ospf_area_auth"
    | "configure_stp_priority"
    | "configure_dhcp_pool"
    | "configure_vrrp_group"
    | "configure_capwap_source"
    | "configure_wlan_service"
    | "configure_wlan_ap"
    | "configure_nat_outbound"
    | "configure_nat_server"
    | "configure_acl_rule"
    | "configure_interface_traffic_filter";
  labId: string;
  topologyRevision: string;
  device: {
    id: string;
    name: string;
    model: string;
    consolePort: number;
  };
  change: Record<string, unknown>;
  status:
    | "running"
    | "committed"
    | "not_committed"
    | "rolled_back"
    | "rollback_failed"
    | "saved_not_rolled_back";
  currentStage: JournalStageName | null;
  stages: ConfigurationTransactionStage[];
  snapshot: {
    configurationPath: string;
    metadataPath: string;
    sha256: string;
    bytes: number;
  } | null;
  error: Record<string, unknown> | null;
  startedAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface ConfigurationTransactionJournal {
  write(record: ConfigurationTransactionRecord): Promise<string>;
}

export class FileConfigurationTransactionJournal
  implements ConfigurationTransactionJournal
{
  readonly #rootDirectory: string;

  constructor(rootDirectory: string) {
    this.#rootDirectory = resolve(rootDirectory);
  }

  async write(record: ConfigurationTransactionRecord): Promise<string> {
    await mkdir(this.#rootDirectory, { recursive: true });
    const targetPath = resolve(this.#rootDirectory, `${record.planId}.json`);
    const temporaryPath = `${targetPath}.tmp`;
    try {
      await writeFile(
        temporaryPath,
        `${JSON.stringify(record, null, 2)}\n`,
        "utf8",
      );
      await rename(temporaryPath, targetPath);
      return targetPath;
    } catch (error) {
      await rm(temporaryPath, { recursive: true, force: true });
      throw error;
    }
  }
}
