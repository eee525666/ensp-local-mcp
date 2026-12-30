[English](README.md) | **简体中文**

# eNSP Local MCP

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Node >= 24](https://img.shields.io/badge/Node.js-%3E%3D_24-5FA04E.svg)
![Tests: 365 passing](https://img.shields.io/badge/Tests-365_passing-brightgreen.svg)
![Tested on Huawei eNSP V1.2.00.510 / Windows](https://img.shields.io/badge/Tested%20on-Huawei%20eNSP%20V1.2.00.510%20%2F%20Windows-blue.svg)

![eNSP Local MCP v0.3.0 演示](assets/demo-v0.3.0.gif)

**让 AI 助手在本地 eNSP 里先看拓扑、再规划、经你确认后受控配置，并用运行态与启动态回读证明结果。** 当前版本为 **v0.3.0**，公开 **22 个 MCP 工具、17 个只读设备视图和 20 类受控变更**，面向 HCIA/HCIP 备考、高校数通实验、网络课程演示与隔离仿真，也适合需要在 Windows 本机搭建可控网络实验环境的网络工程师。

> 本项目是**独立社区开源项目，与华为无官方关联**，仅用于本地仿真与教学实验，不建议用于生产网络。生产设备、课堂真实业务和未经隔离的网络不应接入本项目。

## 为什么不用“AI 直接连 Telnet 敲命令”？

普通终端自动化通常会把自然语言变成一串不受约束的 CLI。模型只要看错一行提示符、接口名或上下文，就可能覆盖配置，且“命令发出去了”不代表设备状态真的改了。本项目把安全边界放在代码里，而不是只写在提示词里：

1. **固定 Schema，拒绝任意 CLI**：工具只接收 `labId`、设备 ID/名称和明确字段，所有命令都由固定模板生成；不存在“把任意命令字符串透传给设备”的入口。
2. **六阶段事务与双态回滚**：`precheck -> snapshot -> apply -> readback -> save -> final_verify` 依次执行。运行态或启动态没有读回一致时，不会把“发过反向命令”冒充为恢复成功，而是明确报告 `rolled_back`、`rollback_failed` 或 `saved_not_rolled_back`。
3. **批处理有明确边界**：`batch_plan_and_apply` 只能在同一实验、同一精确设备上顺序编排 **1–25 条**固定受控变更。它可以减少反复确认，但不是跨设备分布式事务。
4. **敏感口令自动脱敏**：WPA2 预共享密钥、OSPF 密码、FTP 凭据、配置分段、日志和错误详情中的常见敏感字段统一以 `[REDACTED]` 返回，不在结果或日志中回显明文。

## 5 分钟保姆级快速上手（Windows）

### 1. 环境准备

- Windows 10 或 Windows 11；
- **Node.js 24+**；
- **Huawei eNSP 1.2.00.510**；
- 已安装 Git，并准备好一个只用于实验的 eNSP 拓扑副本。

只操作交换机、路由器或 AC 无需管理员提权。需要操作 PC、Server、Client、STA 的 eNSP 图形窗口，或执行 `open_lab` / `start_lab` 生命周期操作时，才需要受控的高权限 helper。

### 2. 克隆与构建

打开 PowerShell，依次复制执行这 4 行：

```powershell
git clone https://github.com/eee525666/ensp-local-mcp.git
Set-Location .\ensp-local-mcp
npm ci
npm run build
```

构建完成后，MCP 入口是仓库内的 `dist\src\index.js`。日常使用不需要手工向这个入口输入协议 JSON，应由 MCP 客户端通过 stdio 启动它。

### 3. 配置本地拓扑清单

先复制样例：

```powershell
Copy-Item config/labs.example.json config/labs.json
```

完整样例见 [config/labs.example.json](config/labs.example.json)。在 `config/labs.json` 中，把占位符换成本机路径，只给**独立的实验副本**开启写入能力。关键字段如下：

| 字段 | 作用与建议 |
| --- | --- |
| `id` | MCP 调用的稳定项目 ID，例如 `demo-readonly` 或 `isolated-test` |
| `displayName` | 给人看的实验名称，不参与设备身份判断 |
| `root` | 实验根目录；相对路径按 `labs.json` 所在目录解析，所有候选文件最终必须留在该目录内 |
| `topologyPath` | 相对于归一化 `root` 的 `.topo` 副本路径 |
| `sourceTopologyPath` | 可选的原始工程 `.topo` 路径；配置后会比较副本与源文件 SHA-256，不一致时返回 `TOPOLOGY_COPY_STALE`，不会自动改写任一文件；不使用可删除该字段 |
| `enspExecutable` | 本机 eNSP 客户端可执行文件路径 |
| `automation` | 可选的固定打开/启动脚本及按钮坐标设置；只服务隔离实验生命周期 |
| `limits.maxTopologyBytes` | `.topo` 大小上限，样例为 `8388608` 字节 |
| `capabilities.offline` | 是否允许离线读取和分析拓扑 |
| `capabilities.liveRead` | 是否允许从运行中的设备只读查询 |
| `capabilities.processObservation` | 是否允许观察 eNSP、设备进程、监听端口和桌面 |
| `capabilities.lifecycle` | 是否允许通过 helper 打开和启动实验 |
| `capabilities.configuration` | 是否允许执行受控规划与写入 |

样例中的 `automation` 还可细分为 `openScript`、`startAllScript`、`startMethod`（样例使用 `wm_command` 或 `button`），以及按钮方式使用的 `startButton.expectedWindowWidth`、`expectedWindowHeight`、`offsetX`、`offsetY`。这些设置只供受控生命周期脚本使用，不接受工具调用方临时传路径或坐标。

样例顶层的 `logging.directory`、`snapshots.directory`、`transactions.directory` 分别指定日志、配置快照和事务日志目录；`helper.pipeName`、`helper.tcpPort`、`helper.tokenPath`、`helper.operationTimeoutMs` 指定本机高权限 helper 的命名管道、回环端口、随机令牌文件与操作超时。不要把真实令牌或本机生成的 `var/helper-token.txt` 提交到仓库。

推荐把课堂或原始拓扑设为只读；只给一个独立副本同时启用 `liveRead`、`processObservation`、`lifecycle` 和 `configuration`。配置写入还要求同一实验启用 `liveRead`、`lifecycle`、`configuration`。`config/labs.json` 是本机私有配置，已被 `.gitignore` 忽略，**不要提交到 Git**。

样例还包含 `logging`、`snapshots`、`transactions` 和 `helper` 等运行配置。默认日志、快照、事务日志与 helper 令牌位于服务目录的 `var\` 下；路径由服务端约束在仓库内。

### 4. 接入你的 AI 客户端

所有客户端都启动同一个 stdio Server。把下面的 `<NODE_EXECUTABLE>` 换成本机 `node.exe` 的绝对路径，把 `<REPO_ROOT>` 换成仓库根目录的绝对路径；不要保留尖括号。

**Cursor / Claude Desktop / Orca（标准 JSON）**

把 `mcpServers` 合并进对应客户端现有的 JSON 配置：

```json
{
  "mcpServers": {
    "ensp-local": {
      "command": "<NODE_EXECUTABLE>",
      "args": [
        "<REPO_ROOT>\\dist\\src\\index.js"
      ],
      "env": {
        "ENSP_MCP_CONFIG": "<REPO_ROOT>\\config\\labs.json"
      }
    }
  }
}
```

标准 JSON 版本与仓库中的 [examples/mcp.json](examples/mcp.json) 一致。

**Codex（TOML）**

把下面片段加入 Codex 的 TOML 配置：

```toml
[mcp_servers.ensp_local]
# 将 <NODE_EXECUTABLE> 和 <REPO_ROOT> 替换为本机绝对路径。
command = "<NODE_EXECUTABLE>"
args = ["<REPO_ROOT>\\dist\\src\\index.js"]
env = { ENSP_MCP_CONFIG = "<REPO_ROOT>\\config\\labs.json" }
```

TOML 版本与仓库中的 [examples/codex-config.toml](examples/codex-config.toml) 一致。

配置后新开对话，先调用 `get_server_info`，确认客户端实际加载的是 **22 个工具、17 个只读视图和 20 个 `change.kind`**。更新源码、工具 Schema、环境变量或 helper 后，请重启/重连客户端；部分客户端会一直缓存旧工具定义。

### 5. 第一句测试指令

先让 AI 只做只读检查，不要一上来就写配置。可以对新开对话说：

> 请先只读检查 `isolated-test`：调用 `get_topology` 和 `get_runtime`，再用 `verify_console_mapping` 核对设备身份。假设 `SW1` 当前没有 VLAN 100，请用 `batch_plan_and_apply` 对 `create_vlan(vlanId=100, description="LAB-VLAN100")` 执行 `dryRun=true` 预演，把结果给我；在我明确确认前不要下发，也不要写入设备。

推荐的确认链路是：

1. **看清单**：`get_topology({"labId":"isolated-test"})`，确认设备 ID、型号、控制台端口和拓扑 SHA-256；需要时用 `get_device` 查看单台设备与邻居。
2. **看运行态和身份**：`get_runtime({"labId":"isolated-test"})`，再执行 `verify_console_mapping({"labId":"isolated-test"})`。只有明确显示 `matched` / `ready` 的声明设备才适合继续。
3. **先预演**：  

   ```json
   {
     "labId": "isolated-test",
     "deviceId": "SW1",
     "changes": [
       {
         "kind": "create_vlan",
         "vlanId": 100,
         "description": "LAB-VLAN100"
       }
     ],
     "dryRun": true,
     "saveAtEnd": true,
     "rollbackOnFailure": true
   }
   ```

4. **人工确认后再下发**：检查预演中的目标设备、固定命令、前置条件、反向步骤和保存计划；确认无误后，用完全相同的参数再次调用 `batch_plan_and_apply`，但把 `dryRun` 改为 `false`。
5. **从端点验收**：若拓扑中有名为 `PC1` 的无控制台 PC，且目标地址在隔离网段，再调用：

   ```json
   {
     "labId": "isolated-test",
     "device": "PC1",
     "targetIp": "10.10.10.1",
     "autoOpenWindow": true
   }
   ```

   目标设备若自带 TCP 控制台（S/AR/AC/Router），应改用 `ping_device`。示例中的 `SW1`、`PC1`、VLAN 100 与 `10.10.10.1` 都只是占位值，执行前必须换成拓扑里真实且未冲突的对象。

## 已实机验证的范围

公开 `main` 记录了三类设备的隔离实机验证范围，型号码写错或超范围使用会被准入规则拒绝：

| 型号 | 角色 | 已验证能力 |
| --- | --- | --- |
| Huawei S5700（三层交换机） | 交换 | 身份/拓扑、只读诊断、VLAN、Access/Trunk、Vlanif IPv4、VRRP、STP、静态路由、OSPF network 与区域认证、DHCP 地址池 |
| Huawei AR2220（VRP 5.130 / AR2200 V200R003C00） | 路由 | 只读诊断、ping、静态路由、OSPF、DHCP、NAT outbound/server/static；ACL、接口 traffic-filter 与脱敏配置分段已实现，实机待验收 |
| Huawei AC6005（VRP 5.160 / AC6005 V200R007C10SPC300） | 无线 | VLAN、Vlanif IPv4、CAPWAP 源接口、V200R007+ WLAN 模板、WLAN 只读诊断 |

这些结果用于说明兼容边界，不代表所有 VRP 版本、所有设备型号或所有命令组合都已验证。

## 完整能力速查表

### 22 个 MCP 工具

| 分组 | 工具 | 能做什么 |
| --- | --- | --- |
| 发现与拓扑 | `get_server_info` | 返回服务版本、22 个工具名、17 个视图与 20 类变更，是重连后的第一项自检 |
| 发现与拓扑 | `list_labs` | 只读列出已注册实验、能力开关、解析后的路径与存在状态 |
| 发现与拓扑 | `get_topology` | 只读返回设备、链路、编码、告警、画布坐标与拓扑 SHA-256 |
| 发现与拓扑 | `get_device` | 按设备 ID 或唯一名称读取设备信息与邻居 |
| 运行态与诊断 | `get_runtime` | 只读观察 eNSP/设备进程、控制台监听、桌面、拓扑哈希与逐设备就绪状态 |
| 运行态与诊断 | `verify_console_mapping` | 按声明端口、型号、sysname 和 system MAC 核验设备身份与漂移 |
| 运行态与诊断 | `inspect_device` | 从 17 个固定只读视图中选择一个，运行白名单诊断查询 |
| 运行态与诊断 | `ping_device` | 在 S/AR/AC/Router 声明控制台执行固定 ping 模板，并返回收发与 RTT 统计 |
| 端点 GUI | `ping_endpoint` | 在 PC/Server/Client 虚拟终端执行固定 ping；目标窗口缺失时可受控唤起并重验标题 |
| 端点 GUI | `inspect_endpoint` | 读取 PC/Server/Client/STA 的结构化 IPv4、MAC、DHCP 与可验证 WLAN 状态 |
| 端点 GUI | `configure_endpoint_ipv4` | 对 PC/STA 在 DHCP 与合法静态 IPv4 间受控切换，修改后读回，失败时按快照尝试回滚 |
| 端点 GUI | `connect_sta_wlan` | 按精确 SSID 连接 STA；口令不回显、不写日志，无法稳定识别控件时明确失败 |
| 端点 GUI | `control_server_service` | 受控启动/停止 Server 的 HTTP 或 FTP 服务，并读回目标状态 |
| 端点 GUI | `run_client_request` | 在 Client 执行结构化 HTTP，或 FTP `login` / `list` / `get` 请求并回读输出 |
| 端点 GUI | `read_endpoint_logs` | 读取 Server 日志页签或 Client 输出区的最近 200 条非空行，并脱敏常见凭据字段 |
| 持久化与生命周期 | `save_device_config` | 对 S 系列、AR/Router 或 AC 执行带忙退避的受控保存，并返回前后 save-status 摘要 |
| 持久化与生命周期 | `open_lab` | 通过高权限 helper 异步打开已注册的隔离拓扑，用 `get_operation` 查询进度 |
| 持久化与生命周期 | `start_lab` | 通过高权限 helper 异步启动同一 helper 会话已打开的隔离实验 |
| 持久化与生命周期 | `get_operation` | 按 `operationId` 查询异步操作进度、结果或结构化错误 |
| 受控配置 | `batch_plan_and_apply` | 对同一实验的同一精确设备顺序规划并应用 1–25 条固定变更，默认整批保存一次、失败时逆序补偿 |
| 受控配置 | `plan_change` | 生成一次性、可检查的固定 Schema 计划；默认 5 分钟过期并绑定拓扑、身份与控制台状态 |
| 受控配置 | `apply_change` | 消费未过期的 `planId`，执行六阶段事务、双态核验和失败回滚 |

其中 7 个端点工具（`ping_endpoint`、`inspect_endpoint`、`configure_endpoint_ipv4`、`connect_sta_wlan`、`control_server_service`、`run_client_request`、`read_endpoint_logs`）都支持 `autoOpenWindow`，默认 `true`。helper 每次重新按进程家族和**完全一致的窗口标题**枚举句柄；只有凭据验证、精确控件、实际输出或状态回读都成立时才报告成功。

### 17 个只读视图

`inspect_device` 的 `view` 只接受以下固定值：

`version`、`interfaces`、`vlans`、`routes`、`ospf_neighbors`、`vrrp`、`stp`、`arp`、`dhcp_pool`、`wlan_ap`、`wlan_vap`、`wlan_station`、`nat`、`acl`、`switchport`、`configuration`、`save_status`。

其中 `configuration` 可省略 `section` 获取 interface/ospf/wlan/vlan/nat/acl 摘要，或用 `section` 读取某一分段的脱敏行；`save_status` 只返回运行态/启动态同步结论与两个 SHA-256，不返回配置正文。WLAN 视图只允许 AC 型号，型号或 VRP 不支持命令时返回 `VIEW_UNSUPPORTED`。

### 20 类受控变更

| `change.kind` | 适用范围 | 主要用途 |
| --- | --- | --- |
| `create_vlan` | S 系列、AC 系列 | 创建 VLAN 和受限 ASCII 描述 |
| `assign_access_vlan` | S 系列、AC 系列 | 把已在 Access 模式的物理口加入 VLAN |
| `allow_trunk_vlans` | S 系列、AC 系列 | 在既有 Trunk 有限 allow 集合中明确增删 VLAN |
| `configure_port_isolation` | S 系列、AC 系列 | 为物理口设置 `port-isolate enable group` |
| `configure_vlanif_ip` | S 系列、AC 系列 | 为现有 VLAN 配置首个 IPv4 地址 |
| `configure_interface_ip` | AR 系列、拓扑通用 `Router` | 为现有物理接口配置首个 IPv4 地址 |
| `configure_static_route` | S 系列、AR 系列 | 精确增删 IPv4 静态路由 |
| `configure_ospf_network` | S 系列、AR 系列 | 在既有或新建 OSPF 进程宣告网络 |
| `configure_ospf_area_auth` | S 系列、AR 系列 | 设置或删除 OSPF 区域认证，密钥结果统一脱敏 |
| `configure_stp_priority` | S 系列 | 设置或恢复 STP 桥优先级 |
| `configure_dhcp_pool` | S 系列、AR 系列 | 创建/删除全局 DHCP 地址池，可带 Option 43 |
| `configure_capwap_source` | AC 系列 | 设置或删除 CAPWAP 源 Vlanif |
| `configure_wlan_service` | AC 系列 | 创建/删除 V200R007+ WLAN 模板及 AP-group 绑定 |
| `configure_wlan_ap` | AC 系列 | 注册/移除 WLAN AP，并接入运行态与启动态校验 |
| `configure_vrrp_group` | S 系列 | 在已有 Vlanif IPv4 上创建/删除 VRRP 组 |
| `configure_nat_outbound` | AR 系列 | 配置 Easy IP 或 address-group NAT 出向绑定 |
| `configure_nat_server` | AR 系列 | 增删精确的 TCP/UDP NAT Server 映射 |
| `configure_nat_static` | AR 系列 | 在接口上增删静态一对一 NAT，支持默认主机映射或显式连续掩码 |
| `configure_acl_rule` | S 系列、AR 系列 | 配置固定的基本/高级 IPv4 ACL 规则，TCP/UDP 支持精确 `destinationPort` |
| `configure_interface_traffic_filter` | AR2220 | 在路由器接口绑定/解绑 inbound/outbound traffic-filter |

所有写入都只接受固定字段与固定命令模板，不会接受任意 CLI，也不会把 Access、Hybrid、Trunk 模式静默互转。写前会核对拓扑修订、设备身份、接口状态、地址冲突和既有配置；`apply_change` 默认持久化策略为 `save_or_rollback`，需要人工分步保存时可显式选择 `apply_without_save`，随后用 `save_device_config` 完成持久化。

`batch_plan_and_apply` 默认 `dryRun=false`、`saveAtEnd=true`、`rollbackOnFailure=true`。中间项使用 `apply_without_save`，整批最多保存一次；任一项或最终保存失败时，已成功项按逆序执行各自捕获的安全回滚，并在需要时尝试恢复启动态同步。**它不提供跨设备事务语义。**

### v0.3.0 新特性

- **新增 `configure_nat_static`**：第 20 类受控变更，支持 AR 系列接口静态一对一 NAT；固定 `nat static global ... inside ...` 模板，省略掩码按 `/32` 归一化，规划阶段核对接口和地址冲突，支持运行态/启动态解析与精确 `undo` 回滚。
- **新增 `batch_plan_and_apply`**：第 22 个 MCP 工具，把同一设备上的 1–25 条固定变更顺序规划并应用；可预演、整批最多保存一次，并在失败时做有证据的逆序补偿。
- **端点 ping 改用 UIAutomation 页签选择**：`endpoint-ping.ps1` 按 `TabItem + SelectionItemPattern` 选择中英文命令行页签，移除了坐标式点页签和强制窗口回退，仍保持纯 ASCII、PowerShell 5.1 兼容。
- **测试徽章更新为 `365 passing`**：公开 `main` 的版本、工具数、视图数、变更类型数与实现状态一致。

## 国内用户常见踩坑 FAQ

### 1. 卡巴斯基、360 等杀毒软件拦截 Node 派生 PowerShell 怎么办？

先确认下载来源和提交哈希，再检查被拦截的究竟是仓库里哪个 helper 脚本；本项目不应调用 `.ps1` 执行任意用户命令。若安全软件只是拦截“Node 启动 PowerShell 5.1”，请在杀毒软件中用**最小范围规则**允许 `node.exe` 启动仓库内固定 helper 脚本，并只为仓库、隔离实验目录和必要的 eNSP 路径设置例外；不要把整个 C 盘设为排除，也不要长期关闭实时防护。若规则无法细化，优先只使用只读拓扑/查询能力，待人工审查 helper 后再测试端点和生命周期工具。

### 2. `verify_console_mapping` 报端口映射不匹配怎么办？

先调用 `get_runtime` 和 `verify_console_mapping`，检查输出中的 `declaredPort`、`observedPort`、`liveModel`、`topologyModel`、`declaredSystemMac`、`observedSystemMac`。常见原因包括打开了另一份拓扑、同一设备重复启动、eNSP 重新分配了控制台端口、登记的是旧 `.topo` 副本，或副本与源拓扑哈希不一致。处理顺序是：关闭错误/重复实验，只保留隔离拓扑；确认 `root`、`topologyPath` 和 `sourceTopologyPath`；再运行映射核验。若出现 `DEVICE_IDENTITY_MISMATCH`，工具会拒绝继续，必须人工比对型号、sysname 和 system MAC，并人工修正或重新登记拓扑，不会自动改 `.topo`。

### 3. `ping_endpoint` 或端点 GUI 操作需要管理员权限 helper，怎么开？

交换机、路由器和 AC 的 TCP 控制台无需提权。只在需要操作 PC/Server/Client/STA 窗口、打开实验或启动实验时，在仓库根目录执行：

```powershell
npm run helper:start
npm run helper:ping
```

也可以在仓库根目录双击 `scripts/start-helper.cmd`，首次会走 Windows UAC。若希望当前用户登录后免反复 UAC 自动常驻，可执行一次 `npm run helper:install-autostart`，再用 `npm run helper:autostart-status` 查询。helper 升级后要执行 `npm run helper:stop`、`npm run helper:start` 和 `npm run helper:ping`；旧进程不会自动加载新动作。

### 4. `batch_plan_and_apply` 能一次跨多台路由器做原子事务吗？

**不能。** 它只接受同一 `labId` 和精确 `deviceId`，一次最多 25 条、最少 1 条固定 Schema 变更，严格顺序执行；不支持跨设备批处理，也不承诺数据库式原子事务。失败时会按已完成项捕获的安全回滚上下文逆序补偿，并以回读结果报告是否真正恢复；最终仍有无法确认的状态时，应停止后续操作并人工检查。

### 5. 能在生产网络设备上直接跑吗？

**严禁。** 本项目只面向本地 eNSP 仿真、教学、学习和隔离实验，不支持生产部署。即使某些命令模板在隔离 lab 中通过，也不应把自动规划、批量下发或自动唤起能力用于真实业务网络。

## MIT 协议与贡献

本项目采用 [MIT License](LICENSE)（© 2026 eNSP Local MCP contributors），允许按许可证使用、修改和分发。欢迎通过 Issue 贡献真实实验场景、eNSP/VRP 版本差异、可复现的型号准入问题和脱敏后的失败样本。反馈时请附上 Windows/eNSP 版本、设备型号、VRP 版本、期望结果、实际 `error.code` 和最小化复现步骤；**不要上传密码、真实生产配置、私有拓扑、访问令牌或其他敏感数据**。
