**English** | [简体中文](README_CN.md)

# eNSP Local MCP

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Node >= 24](https://img.shields.io/badge/Node.js-%3E%3D_24-5FA04E.svg)
![Tests: 365 passing](https://img.shields.io/badge/Tests-365_passing-brightgreen.svg)
![Tested on Huawei eNSP V1.2.00.510 / Windows](https://img.shields.io/badge/Tested%20on-Huawei%20eNSP%20V1.2.00.510%20%2F%20Windows-blue.svg)

![eNSP Local MCP v0.3.0 demo: batch plan/apply and verified endpoint ping](assets/demo-v0.3.0.gif)

`eNSP Local MCP` 是一个面向 Huawei eNSP 实验环境的 Windows MCP Server。它把
`.topo` 拓扑、设备只读诊断和固定 Schema 的受控配置变更暴露给 MCP 客户端，同时把
任意 CLI 透传、隐式模式切换和不可验证的“伪成功”排除在外。

## 中文简介与 3 步快速上手

面向国内网络工程师、教师和学生的本地 eNSP 实验助手：通过受控 MCP 工具读取拓扑与设备状态，并对隔离实验执行可验证的网络配置。当前提供 **22 个 MCP 工具、17 个只读设备视图和 20 类受控写入能力**，配置写入采用 **6 阶段事务 + 运行态/启动态双态回滚**，并拒绝任意 CLI 透传。

1. **安装与构建**

   ```powershell
   npm ci && npm run build
   ```

2. **登记本地实验**

   将 `config/labs.example.json` 复制为 `config/labs.json`，按样例登记本机 `.topo` 路径与实验能力开关：

   ```powershell
   Copy-Item config/labs.example.json config/labs.json
   ```

   `config/labs.json` 是本机私有配置，请勿提交。

3. **接入 MCP 客户端**

   在 Antigravity、Claude、Codex、Cursor 等支持 stdio 的 MCP 客户端中，将 Server 启动命令配置为：

   ```text
   node <path-to-repo>/dist/src/index.js
   ```

   新开对话后先调用 `get_server_info`，核对工具、只读视图和受控变更清单。更新源码或工具 Schema 后，请重连 MCP 客户端。

只操作交换机、路由器或 AC 时无需管理员提权；如需操作 PC、Server、Client 或 STA 的 eNSP 窗口，可在仓库根目录双击 `scripts/start-helper.cmd`，或运行一次 `npm run helper:install-autostart` 配置后续免 UAC 的登录自启（首次安装确认一次 UAC）。

## 非官方声明与商标 / Unofficial Notice and Trademarks

`eNSP Local MCP` 是独立的社区开源项目，与 Huawei Technologies Co., Ltd.（华为技术
有限公司）及其关联公司不存在隶属、合作、赞助、认证或任何形式的官方关联，也未获得
其背书。Huawei、eNSP、VRP 及其他产品或服务名称可能是华为技术有限公司或各自权利人
的商标或注册商标。本文档中对第三方名称的引用仅用于说明兼容性、互操作性或使用场景，
相关商标仍归各自权利人所有。

`eNSP Local MCP` is an independent community open-source project. It is not
affiliated with, associated with, sponsored by, endorsed by, or certified by
Huawei Technologies Co., Ltd. or its affiliates. Huawei, eNSP, VRP, and other
product or service names may be trademarks or registered trademarks of Huawei
Technologies Co., Ltd. or their respective owners. References to third-party
names are solely for compatibility, interoperability, or usage context; all
trademarks remain the property of their respective owners.

本项目仅面向本地网络仿真、教学、学习和隔离实验环境，不建议直接用于生产网络。
使用者应自行负责设备、软件、配置、数据与第三方权利的合规使用。

This project is intended solely for local network simulation, education,
learning, and isolated lab environments. It is not recommended for direct use
in production networks. Users are responsible for the compliant use of devices,
software, configurations, data, and third-party rights.

设计重点是三层边界：

- 拓扑与设备读取是只读的；
- 配置写入必须先规划、再消费一次性计划，并经过六阶段事务；
- 失败时按实际运行态与启动态回读报告回滚结果，不把“发出了反向命令”等同于“已经恢复”。

## 已实机验证设备

| 型号 | 角色 | 已验证能力 |
| --- | --- | --- |
| Huawei S5700 | 三层交换机 | 拓扑/控制台身份、只读诊断、VLAN、Access/Trunk、Vlanif IPv4、VRRP、STP、静态路由、OSPF network/区域认证、DHCP 地址池 |
| Huawei AR2220（VRP 5.130 / AR2200 V200R003C00） | 路由器 | 只读诊断、ping、静态路由、OSPF network/区域认证、DHCP 地址池、NAT outbound/server/static；ACL 规则、接口 traffic-filter 与脱敏配置分段已实现，实机待验收 |
| Huawei AC6005（VRP 5.160 / AC6005 V200R007C10SPC300） | 无线控制器 | VLAN、Vlanif IPv4、CAPWAP 源接口、V200R007+ WLAN 模板、WLAN 只读诊断 |

测试还覆盖 S5700、AR2220、AC6005 的型号准入差异。交换机专属、路由器专属和 AC
专属变更不会互相隐式兼容。

## 能力总览

当前公开 **22 个 MCP 工具**、**17 个只读设备视图**和 **20 类网络设备受控写入**。
其中包含 7 个通过高权限 helper 访问 PC/Server/Client/STA 窗口的端点工具；目标
窗口尚未打开时，这些工具默认使用拓扑中的 `cx` / `cy` 坐标，经高权限 helper
受控唤起并重新校验精确窗口标题。

### 22 个工具

| 工具 | 类型 | 说明 |
| --- | --- | --- |
| `get_server_info` | 只读 | 返回已加载版本、全部工具名、只读视图和受控 `change.kind` 清单 |
| `list_labs` | 只读 | 列出注册项目和能力开关 |
| `get_topology` | 只读 | 返回设备、链路、编码、告警和拓扑 SHA-256 |
| `get_device` | 只读 | 按设备 ID 或唯一名称读取设备及邻居 |
| `get_runtime` | 只读 | 观察 eNSP、设备进程、声明控制台端口和交互桌面 |
| `inspect_device` | 只读 | 执行固定白名单诊断视图 |
| `ping_device` | 只读 | 在声明控制台执行固定 ping 模板；单包等待与整体命令超时分别控制 |
| `ping_endpoint` | 只读 | 通过高权限 helper 对 eNSP PC/Server/Client 虚拟终端执行固定 ping；缺窗时默认受控唤起 |
| `inspect_endpoint` | 端点只读 | 读取 PC/Server/Client/STA 的结构化 IPv4、MAC、DHCP 与可验证 WLAN 状态；缺窗时默认受控唤起 |
| `configure_endpoint_ipv4` | 端点配置 | 对 PC/STA 受控切换 DHCP 或静态 IPv4，执行回读并在失败时尝试回滚；缺窗时默认受控唤起 |
| `connect_sta_wlan` | 端点配置 | 对 STA 选择精确 SSID 并连接；WPA2 口令全程不返回、不记录；缺窗时默认受控唤起 |
| `control_server_service` | 端点服务控制 | 对 Server 的 HTTP/FTP 服务执行受控启动或停止，并回读目标状态；缺窗时默认受控唤起 |
| `run_client_request` | 端点请求 | 对 Client 发起结构化 HTTP 或 FTP `login` / `list` / `get` 请求并回读输出；缺窗时默认受控唤起 |
| `read_endpoint_logs` | 端点只读 | 读取 Server 日志页签或 Client 输出区，限制行数并脱敏常见凭据字段；缺窗时默认受控唤起 |
| `save_device_config` | 配置持久化 | 对 S 系列、AR/Router 或 AC 执行带忙退避的受控保存，并返回前后 save-status 摘要 |
| `verify_console_mapping` | 只读 | 按声明端口和唯一 system MAC 核验控制台归属 |
| `open_lab` | 生命周期 | 通过高权限辅助进程打开注册拓扑 |
| `start_lab` | 生命周期 | 启动已打开的隔离测试实验 |
| `get_operation` | 生命周期 | 查询异步操作进度和结果 |
| `batch_plan_and_apply` | 配置批处理 | 对同一设备顺序规划并应用 1..25 条固定受控变更，默认整批保存一次并在失败时逆序补偿 |
| `plan_change` | 配置 | 生成一次性、可检查的固定 Schema 变更计划 |
| `apply_change` | 配置 | 消费计划并执行六阶段事务 |

### 17 个只读视图

`inspect_device` 的 `view` 只接受以下固定值：

`version`、`interfaces`、`vlans`、`routes`、`ospf_neighbors`、`vrrp`、`stp`、
`arp`、`dhcp_pool`、`wlan_ap`、`wlan_vap`、`wlan_station`、`nat`、`acl`、
`switchport`、`configuration`、`save_status`。

`ping_endpoint` 只接受拓扑中 `consolePort === null` 的 `PC`、`Server` 或
`Client` 终端。所有端点工具均支持可选 `autoOpenWindow`，默认 `true`；设为
`false` 可保持“仅操作已打开窗口”的旧行为。helper 只匹配
`eNSP_Client` / `eNSP_PCServer` / `eNSP_PCClient` 进程所属、标题与拓扑设备名完全相同的顶层窗口，
兼容 `RichEdit20A`、`RichEdit20W` 与 `RICHEDIT50W` 命令行控件，并通过逐字符
`WM_CHAR` 发送内部拼接的原生 `ping <targetIp>` 命令；不接受任意命令字符串或
Windows 风格的 `-n` 参数。`count` 字段保留用于兼容既有 Schema，设备实际发包数
以 eNSP 原生 `ping` 回显为准，结构化结果按实际 transmitted/received 统计。
未找到窗口或仅存在配置面板时分别返回 `ENDPOINT_WINDOW_NOT_FOUND` 和
`ENDPOINT_CONSOLE_UNSUPPORTED`。S/AR/AC/Router 等带 TCP 控制台的网络设备应使用
`ping_device`。

阶段 23 的 PC/STA GUI Bridge 遵守以下边界：

- 每次请求都重新枚举 `eNSP_Client` / `eNSP_PCServer` / `eNSP_PCClient` 进程与精确标题顶层窗口，
  不跨请求缓存 HWND；隐藏或最小化窗口只通过受控 `ShowWindow` 恢复。
- `inspect_endpoint` 直接读取 PC Simulator 的固定控件：
  `1004` IPv4、`1005` 子网掩码、`1006` 网关、`1007` MAC、`1087/1088` DNS、
  `1001/1086` 静态/DHCP 模式。STA 的 WLAN 状态只在 SSID 列表与连接控件可验证时返回。
- `configure_endpoint_ipv4` 只允许 `dhcp` 或结构化 `static`。静态地址必须是合法
  单播主机地址，掩码必须连续，网关必须位于同一子网。worker 在修改前验证全部控件，
  修改后必须读回精确值；读回失败时按修改前快照尝试回滚，无法证明恢复会明确报告。
- `connect_sta_wlan` 只在能通过 UIA 精确选择 SSID、识别 Connect 控件并验证
  `Connected` 状态时报告成功。若当前 eNSP STA 对话框没有稳定控件契约，返回
  `ENDPOINT_WLAN_UNSUPPORTED`，不通过坐标猜测或伪造成功。连接其他 SSID 前若 STA
  已连接不同网络，会拒绝自动切换。
- WPA2-PSK 口令只通过本地认证 helper/stdin 传递，结果和详情始终使用
  `[REDACTED]`；helper 日志只记录 action/requestId。新增脚本保持纯 ASCII，
  兼容 Windows PowerShell 5.1。
- helper 协议保持兼容版本 `1`，其中新增 `health` 动作与 `guiBridge.version: 1`；
  health 输出包含 integrity、interactive desktop、named-pipe/TCP 监听状态、
  observer session 和 GUI Bridge 能力。修改 helper 代码后必须重启管理员 helper，
  旧进程不会加载新动作。

阶段 26 的 Server/Client 受控应用桥接进一步遵守以下边界：

- `control_server_service` 只接受严格 `Server` 型号，并要求项目同时开启
  `liveRead`、`processObservation` 与 `configuration`。每次请求重新枚举
  `eNSP_Client` / `eNSP_PCServer` / `eNSP_PCClient` 中标题完全一致的顶层窗口；隐藏或最小化窗口仅用
  `ShowWindow` 恢复。worker 兼容“服务器信息 / Server Information”和“HttpServer /
  FtpServer”中英文页签，并优先使用真实 ControlId；无法走 UIA
  `SelectionItemPattern` 时，只向已确认的 `SysTabControl32` 或 `ListBox (163)`
  控件发送后台 `WM_LBUTTONDOWN` / `WM_LBUTTONUP` 切换，不向自绘画布或系统前台发送鼠标输入。
  若高权限 Server 窗口的 UIA 后代集合为空，服务页验证会回退到真实可见按钮
  ControlId：HTTP 为 `3010/3007/3012`，FTP 为 `1010/1006/1015`；选定协议后再由
  `ListBox (163)` 切换，避免把已显示的协议页误判为控件缺失。
  服务操作通过固定的启动/停止控件和 `InvokePattern` 或 `BM_CLICK` 执行，只有读到目标
  服务状态才报告成功；控件缺失或状态无法证实会返回
  `ENDPOINT_GUI_UNSUPPORTED` 或 `ENDPOINT_SERVICE_FAILED`。
  HTTP 正向启动还要求 Server1 已在界面中选择有效的 HTTP 文件根目录；当前工具不会
  猜测或自动设置该目录。缺根目录时 eNSP 会拒绝启动，验收必须先完成这项前置配置。
- `run_client_request` 只接受严格 `Client` 型号，并要求项目开启
  `liveRead`、`processObservation` 与 `configuration`。HTTP 只接受
  `http://` 绝对 URL，或由 `host` 与可选 `port` 搭配的绝对路径；FTP 只接受固定的
  `login`、`list`、`get` 动作，`get` 必须给出 `remotePath`。worker 优先适配
  `eNSP_PCClient` 的 HttpClient / FtpClient 真实控件（HTTP `4000/4001/4003`；
  FTP `7101`、`7001`–`7005`、`7011/7012`、`7031`），缺少真实 ControlId 时回退
  中英文 UIA 标签；通过 `ValuePattern` / `WM_SETTEXT` 写入已确认控件，通过
  `InvokePattern` / `BM_CLICK` 触发固定按钮，并按实际输出增量、列表变化或成功/失败标记判断
  结果；无法稳定识别控件或回显时明确失败。
- FTP 口令只出现在已完成本地认证的 helper 请求与 worker stdin 中。worker 结果中的
  `credentials.password` 固定为 `[REDACTED]`，JSON 序列化前还会对全部字符串递归替换
  实际口令。`read_endpoint_logs` 仅接受 `Server` 或 `Client`，不要求写能力，返回最近
  200 条非空行，并对 `password`、`passwd`、`pwd`、`secret`、`token`、
  `Authorization: Basic/Bearer` 与 FTP URL 用户信息进行脱敏。
- Node 向 PowerShell 5.1 worker 传入的控制 JSON 统一编码为纯 ASCII Base64-UTF8，
  worker 用显式 UTF-8 无 BOM 解码并校验 payload 的 action 与 `-Action` 参数完全一致。
  三个 worker 入口都用 `ValidateSet` 和独立 action 参数在解析前确定结果契约；未知、
  错配或解析失败不会回退到其他动作结构。`ping_endpoint` 继续用 Unicode 环境变量传递
  精确标题与目标参数，且不再写入未使用的 stdin JSON。
- 新增 `scripts/endpoint-services.ps1` 保持 100% ASCII、UTF-8 无 BOM 与 CRLF；
  不包含 `SetCursorPos`、`mouse_event`、`SendInput`、`Invoke-Expression`、
  `Start-Process`、任意 CLI 透传、跨进程控件指针或脆弱绝对屏幕坐标。操作只使用
  UIAutomation Pattern、`BM_CLICK`、`WM_SETTEXT`、针对已确认
  `SysTabControl32` / `ListBox` 的 `WM_LBUTTONDOWN` / `WM_LBUTTONUP` 和固定控件的
  `ShowWindow`。升级到包含阶段 28 的源码后必须重启管理员 helper，旧进程仍只注册
  先前动作。

阶段 27 的终端自动唤起与 helper 自启遵守以下边界：

- `get_topology` / `get_device` 的设备对象新增 `canvasPosition: { x, y } | null`，
  由 `.topo` 中成对的 `cx` / `cy` 严格解析；缺失时保持 `null`，只有一侧存在或数值
  非有限时返回 `TOPOLOGY_INVALID`。
- 7 个端点工具都提供 `autoOpenWindow: boolean`，默认 `true`。缺窗时先重新枚举
  精确标题窗口；已存在则只做受控恢复。若主窗口暴露同名且可调用的
  UIAutomation `InvokePattern` 控件，优先在无坐标路径打开。否则才会使用拓扑坐标
  和已验证的画布区域：先投递后台 `WM_LBUTTONDBLCLK`；仍无精确窗口时，只有确认
  eNSP 主窗口在前台、DPI 换算后的点位于主窗口与画布范围内，才执行短时精准双击并
  恢复原光标位置。
- 每种方式之后都重新枚举并轮询标题完全相等的目标窗口；只有成功命中后才重试原端点
  动作。未命中返回结构化 `ENDPOINT_WINDOW_OPEN_FAILED`，不会继续执行设备操作。
  若唤起后出现新的、标题不等于目标的可见 eNSP 窗口，立即停止后续兜底并返回失败，
  不会对错误标题窗口继续操作。
  `autoOpenWindow: false` 时不尝试打开窗口，继续返回 `ENDPOINT_WINDOW_NOT_FOUND`。
- 原有 `endpoint-control.ps1`、`endpoint-services.ps1` 与 `endpoint-ping.ps1`
  继续不包含鼠标坐标点击；坐标兜底仅隔离在 `endpoint_open_window` 对应的
  `scripts/endpoint-open-window.ps1`。该脚本保持纯 ASCII、PowerShell 5.1 兼容、
  无任意命令字符串和跨请求 HWND 缓存。
- `health.guiBridge` 新增 `automaticWindowOpen` 与
  `exactTitleWindowVerification`。新增 helper 动作后仍须重启管理员 helper。

helper 升级流程：

```powershell
npm run build
npm run helper:stop
npm run helper:start
npm run helper:ping
```

若希望当前用户登录 Windows 后免反复 UAC 自动常驻 helper，可执行一次：

```powershell
npm run helper:install-autostart
npm run helper:autostart-status
```

`helper:install-autostart` 会为当前用户注册登录触发的最高权限计划任务；仅首次安装
需要确认一次 UAC，主机路径在安装时从仓库目录与当前 Node 可执行文件动态解析，不写入
源码。`npm run helper:uninstall-autostart` 删除该计划任务，
`npm run helper:autostart-status` 是只读状态查询。若不需要开机自启，也可以直接双击
`scripts/start-helper.cmd` 启动管理员 helper。

其中：

- `stp` 明确返回阻塞端口 `discardingPorts`；
- `dhcp_pool` 兼容空池、`Info` 提示和 S5700 多列汇总；
- `save_status` 只返回运行态/启动态同步结论和两个 SHA-256，不返回配置正文；
- `wlan_ap` 分列返回 `state`、`staCount` 与 `uptime`；`wlan_vap` 分列返回
  `radio`、`wlanId`、`authType`、`staCount`、`ssid`，并提供 `bySsid` 与 `ssids`
  聚合；
- WLAN 视图只允许 AC 型号；交换机或路由器不支持命令时返回 `VIEW_UNSUPPORTED`。
- `nat` 合并 `display nat outbound` 与 `display nat server` 的结构化条目；
  `acl` 同时解析 `display acl all` 的 Basic/Advanced 块，返回 ACL 编号、类型、
  声明的规则数以及每条规则的协议、源/目的地址、ICMP 类型与 TCP/UDP 目的端口；
  两者都兼容空表与 `Info` 提示，真实 CLI 错误保持 `VIEW_UNSUPPORTED`。
- `switchport` 面向 S 系列和 AC 设备，合并 `display port vlan` 与接口配置块，
  返回 `linkType`、`pvid`、`allowVlans`、`tagged` 与 `untagged`，并与 Access/Trunk
  写前预检使用同一套接口状态语义。
- `configuration` 面向 S 系列、AR/Router 与 AC，可省略 `section` 只返回
  interface/ospf/wlan/vlan/nat/acl 分段摘要，或传 `section` 获取该分段的脱敏行。
  所有 `password`、`pass-phrase`、`pre-shared-key`、`authentication-mode`、
  `cipher`、`community`、`secret` 等敏感字段统一返回 `[REDACTED]`；配置原文不返回。

### 20 类受控写入

| `change.kind` | 适用范围 | 主要用途 |
| --- | --- | --- |
| `create_vlan` | S 系列、AC 系列 | 创建 VLAN 和受限 ASCII 描述 |
| `assign_access_vlan` | S 系列、AC 系列 | 已处于 Access 模式的物理口加入 VLAN |
| `allow_trunk_vlans` | S 系列、AC 系列 | 在既有 Trunk allow 集合中增删显式 VLAN |
| `configure_port_isolation` | S 系列、AC 系列 | 为物理口设置 `port-isolate enable group` |
| `configure_vlanif_ip` | S 系列、AC 系列 | 为现有 VLAN 配置首个 IPv4 地址 |
| `configure_interface_ip` | AR 系列、拓扑通用 `Router` | 为现有物理接口配置首个 IPv4 地址 |
| `configure_static_route` | S 系列、AR 系列 | 精确增删 IPv4 静态路由 |
| `configure_ospf_network` | S 系列、AR 系列 | 在既有或新建 OSPF 进程中宣告网络 |
| `configure_stp_priority` | S 系列 | 设置或恢复 STP 桥优先级 |
| `configure_dhcp_pool` | S 系列、AR 系列 | 创建/删除全局 DHCP 地址池，可带 Option 43 |
| `configure_capwap_source` | AC 系列 | 设置或删除 CAPWAP 源 Vlanif |
| `configure_wlan_service` | AC 系列 | 创建/删除 V200R007+ WLAN 模板与 AP-group 绑定 |
| `configure_wlan_ap` | AC 系列 | 注册/移除 WLAN AP，并接入 running/startup 双态校验 |
| `configure_vrrp_group` | S 系列 | 在已有 Vlanif IPv4 上创建/删除 VRRP 组 |
| `configure_ospf_area_auth` | S 系列、AR 系列 | 设置/删除 OSPF 区域认证 |
| `configure_nat_outbound` | AR 系列 | 配置 Easy IP 或 address-group NAT 出向绑定 |
| `configure_nat_server` | AR 系列 | 增删精确的 TCP/UDP NAT Server 映射 |
| `configure_nat_static` | AR 系列 | 在接口上增删静态一对一 NAT，支持默认主机映射或显式连续掩码 |
| `configure_acl_rule` | S 系列、AR 系列 | 配置固定的基本/高级 IPv4 ACL 规则；TCP/UDP 支持精确 `destinationPort` |
| `configure_interface_traffic_filter` | AR2220 | 在路由器接口绑定/解绑 inbound/outbound traffic-filter |

`batch_plan_and_apply` 只接受同一 `labId` 与精确 `deviceId`，复用全部固定
`change.kind` Schema，不接收命令字符串。`dryRun` 默认 `false`，仅预检和规划而不
写入；`saveAtEnd` 与 `rollbackOnFailure` 默认均为 `true`。中间变更使用
`apply_without_save`，整批最多保存一次；任一后续变更或最终保存失败时，已成功项按
逆序执行各自捕获的安全回滚，并在需要时尝试恢复启动态同步，报告不会把未确认的清理
伪报为成功。

`configure_nat_static` 使用固定 arity 的
`nat static global <globalIp> inside <insideIp>` 命令模板。省略 `netmask` 时按
`255.255.255.255` 归一化；显式掩码必须连续。规划阶段会核对接口存在、精确映射和
同一接口上的地址冲突，运行态与启动态解析支持省略 `/32` 掩码的 VRP 回显，删除与
保存失败恢复均使用精确 `undo` 模板。

`configure_acl_rule` 的高级 ACL 支持可选 `destinationPort`（1..65535，仅限 TCP/UDP）。
回读会把 AR2220 的常见知名端口名（如 `www`/`http`、`ftp`/`ftp-data`、`telnet`、
`dns` 等）归一化为数字，并把 `/32` 主机通配符 `0` 与 `0.0.0.0` 视为等价，用于
running/startup 回读与幂等匹配；计划、删除与回滚仍使用固定命令模板。

所有写入只接受固定字段和固定命令模板。工具不会接受任意 CLI 字符串，也不会把
Access、Hybrid、Trunk 模式静默互转。

`apply_change` 默认使用 `persistPolicy: "save_or_rollback"`。调用方可显式选择
`"apply_without_save"`：完成 precheck、快照、写入和运行态回读后跳过 save/final
verify，返回 `saved=false`、`inSync=false` 及 `suggestedSave`，保留快照和事务日志；
随后使用 `save_device_config` 单独完成持久化。`save_device_config` 只接受实验 ID
和拓扑设备 ID，拒绝 PC/Server，并对 AC `System is busy` 使用有上限的指数退避。

`ping_device` 的 `timeoutMs` 继续作为兼容别名，语义是华为设备单包等待时间
（500..3000 ms）；推荐显式使用 `perPacketTimeoutMs`。整体控制台等待使用
`commandTimeoutMs`（3000..60000 ms，默认 30000 ms）。两者同时提供时必须相等，
避免把整体超时误填入单包字段。

## 环境前提

- Windows 10/11；
- Node.js 24 或更高版本（持续集成与实机验证使用 Node.js 24.15）；
- eNSP `1.2.00.510`；
- 已安装 Huawei eNSP 客户端；
- 实机生命周期操作可能需要以相同或更高权限运行 MCP 和高权限辅助进程。

离线拓扑测试不要求 eNSP 正在运行。`open_lab`、`start_lab`、实机只读和配置写入要求
本机 eNSP 环境与隔离测试拓扑可用。

## 详细安装与配置

### 1. 创建本地配置

```powershell
Copy-Item config/labs.example.json config/labs.json
```

打开 `config/labs.json`，把以下占位符替换为本机绝对路径：

- `<LAB_ROOT>`：eNSP 实验根目录；
- `<LAB_NAME>`：只读实验目录名；
- `<ISOLATED_LAB_NAME>`：允许生命周期和配置写入的隔离实验目录名；
- `<TOPOLOGY_FILE>`：对应 `.topo` 文件主名；
- `<OPTIONAL_ORIGINAL_TOPOLOGY_FILE>`：可选的源拓扑绝对路径或相对
  `root` 的路径；不使用副本漂移检测时删除该字段；
- `<REPO_ROOT>`：本仓库绝对路径。

`config/labs.json` 已被 `.gitignore` 忽略，属于本机私有配置，不要提交。

### 2. 安装依赖并构建

```powershell
npm ci
npm run build
npm test
```

`npm test` 完全使用仓库内 `test/fixtures/`，不依赖仓库父目录、个人实验目录或本机
`config/labs.json`。当前离线测试套件全部自包含。

需要端点 GUI、生命周期或受控保存能力时，再执行 `npm run helper:start` 启动管理员
helper；需要登录后自动常驻时运行 `npm run helper:install-autostart`。不想开机自启
也可直接双击 `scripts/start-helper.cmd`。若 eNSP 主窗口已打开拓扑但目标终端窗口未
打开，端点工具默认会尝试受控唤起；可在单次调用中传 `autoOpenWindow: false` 禁用。

### 3. 接入 MCP 客户端

通用 JSON 客户端样例：

[examples/mcp.json](examples/mcp.json)

Codex TOML 样例：

[examples/codex-config.toml](examples/codex-config.toml)

样例中的 `<NODE_EXECUTABLE>` 和 `<REPO_ROOT>` 需要替换为本机路径。MCP Server 使用
stdio 通信，应启动 `dist/src/index.js`，不要在终端里手工输入协议 JSON。

更新或重新构建 MCP Server 后（尤其是 `dist/src/index.js`、工具 Schema、环境变量或
本地 helper 配置发生变化时），请重启或重连 MCP 客户端，并重新调用
`get_server_info` 核对工具与视图清单。部分客户端会缓存旧工具定义，直到完成重连。

## 配置模型

`config/labs.json` 中的每个实验包含：

- `id`：MCP 使用的稳定项目 ID；
- `root`：允许读取的项目根目录；相对路径明确按 `labs.json` 所在目录解析；
- `topologyPath`：相对已归一化 `root` 的 MCP 副本 `.topo` 路径；
- 可选 `sourceTopologyPath`：原始工程 `.topo` 的绝对路径，或相对 `root` 的路径；
  配置后每次读取副本都会比较 SHA-256，不一致或源文件缺失时返回
  `TOPOLOGY_COPY_STALE`，不会自动改写任一侧文件；
- `capabilities`：`offline`、`liveRead`、`processObservation`、`lifecycle`、
  `configuration`；
- 可选 `automation`：打开或启动实验所需的固定脚本和按钮坐标。相对脚本路径先按
  `root` 解析；若不存在，再按 MCP 服务根目录、其父工作区目录及 `labs.json`
  所在目录解析。
  实验自有脚本推荐放在 `root` 内。`list_labs` 会返回最终绝对路径、解析基准
  `base`、`exists` 和 `PATH_OUTSIDE_LAB` 状态，不依赖启动进程的当前工作目录。

推荐把生产或课堂实验设为只读，只为一个独立副本开启 `lifecycle` 和 `configuration`。
配置写入要求同一实验同时启用 `liveRead`、`lifecycle` 和 `configuration`。

服务目录内的默认运行文件：

- 日志：`var/logs`；
- 配置快照：`var/snapshots`；
- 事务日志：`var/transactions`；
- 高权限辅助令牌：`var/helper-token.txt`。

这些路径均由 `config.ts` 约束在服务目录内。

## 运行身份与漂移诊断

`get_runtime` 只组合拓扑 SHA-256、进程、声明控制台监听端口和交互桌面证据；
每台声明设备都会返回 `consolePortReady`、`ready`、`liveModel`、`topologyModel`、
`modelComparison` 和 `identityEvidence`。仅凭进程和监听端口不会把设备身份标成已验证。

`verify_console_mapping` 通过声明控制台读取实机型号、sysname 和 system MAC，并返回：

- `modelComparison: matched | model_drift | unverified`；
- `macComparison: matched | mismatch | ambiguous | unverified`；
- `readiness` 与联合证据 `topologySha256 + listenerPort + liveSystemMac + liveSysname`；
- 型号或 MAC 漂移时的 `DEVICE_IDENTITY_MISMATCH`、实机/拓扑值及人工核对指引。

只读诊断绝不自动修改 `.topo`。如配置了 `sourceTopologyPath`，源文件与服务副本的
SHA-256 不一致、源文件缺失或无法读取时，拓扑读取会失败并返回可操作的结构化错误。

## 变更事务

配置写入固定采用：

`precheck -> snapshot -> apply -> readback -> save -> final_verify`

每次 `plan_change` 返回一次性 `planId`、当前状态、标准化差异、前向/反向步骤和
持久化说明。计划默认 5 分钟过期，并绑定当前拓扑修订、设备身份和控制台可达性。

`apply_change` 的行为：

- 快照失败时返回 `not_committed`，不写设备；
- 每个阶段写入 `var/transactions/<planId>.json`；
- 保存失败或最终核验失败时执行运行态回滚和二次保存；
- 只有运行态、启动态都确认恢复时才报告 `rolled_back`；
- 无法证明恢复时报告 `rollback_failed` 或 `saved_not_rolled_back`。

运行配置快照写入 `var/snapshots`，结果包含路径、字节数和 SHA-256。

## 安全边界

- 工具参数只接受项目 ID、设备 ID/名称和固定 Schema；
- 候选拓扑路径会解析符号链接，真实路径必须留在声明的 `root` 内；
- 拒绝 DTD、实体声明、超限文件和读取期间发生变化的拓扑；
- 控制台写入前核对拓扑修订、设备型号、system MAC 和声明端口可达性；
- 设备级身份可升级为 `fingerprint_verified`，实验级身份仍保持 `unverified`；
- IPv4 输入拒绝网络地址、广播地址、回环、组播和保留地址；
- 不覆盖已有业务 IP、已有 DHCP 地址池、已有 OSPF 认证或已有 VRRP 组；
- 物理接口 IPv4 只允许 `AR` 或经运行态 VRP 版本复核的通用 `Router`，且不会覆盖
  已有地址；接口地址冲突与 running/startup 不一致会在写入前拒绝；
- WLAN/WPA2 口令、OSPF 密码在计划、结果、预览、日志和错误详情中统一为
  `[REDACTED]`；
- AR NAT 只修改本次声明的基础 ACL、address-group 与接口绑定；共享对象不会被
  静默覆盖或删除，移除时会核对 ACL、模式、address-group 与 `no-pat` 的精确字段；
- `save` 遇到 `Error: System is busy` 时默认最多重试 2 次、间隔 2500 ms；耗尽后
  返回带 `systemBusy: true` 的结构化失败，不伪造保存成功；
- 高权限辅助进程只接受固定 JSON 动作和随机令牌，不接受任意路径或 PowerShell。

## 已知限制

- 首版只支持单设备变更，不提供批量设备或跨设备事务；
- 不支持任意 CLI、命令脚本或未列入白名单的配置模板；
- 静态路由和 OSPF network 首版拒绝 `0.0.0.0/0` 默认路由；
- Access/Trunk 不会隐式修改接口模式；
- 设备与 eNSP CLI 不是数据库事务系统，最终状态以双态回读为准；
- 设备特定 `save` 提示可能随 VRP 版本变化，新版本需先做隔离实机验收；
- 控制台端口漂移、设备身份和实验身份不能由单一信号完全证明；
- 自动唤起终端窗口依赖 `.topo` 中存在有效的 `cx` / `cy` 坐标，并要求目标节点位于
  当前可见画布内；坐标缺失或不支持 UIAutomation/画布消息时，仍需人工打开精确标题
  终端窗口；
- 实机验收脚本会临时创建 RFC 2544 测试资源，并在 `finally` 中清理；生产项目应始终
  保持只读。

## 常用命令

```powershell
npm test
npm run smoke
npm run live-check
npm run configuration-check
npm run access-configuration-check
npm run trunk-configuration-check
npm run vlanif-configuration-check
npm run static-route-configuration-check
npm run ospf-and-ping-check
npm run diagnostics-check
npm run wlan-diagnostics-check
npm run wlan-configuration-check
npm run wlan-ap-configuration-check
npm run stp-priority-configuration-check
npm run dhcp-pool-configuration-check
npm run router-configuration-check
npm run nat-configuration-check
npm run endpoint-ping-check
npm run vrrp-and-ospf-auth-check
```

实机验收脚本默认读取本机 `config/labs.json`。Access 和 Trunk 脚本可分别通过
`ENSP_ACCESS_TEST_INTERFACE`、`ENSP_TRUNK_TEST_INTERFACE` 指定隔离测试接口。
`endpoint-ping-check` 通过 `ENSP_ENDPOINT_LAB`、`ENSP_ENDPOINT_DEVICE`、
`ENSP_ENDPOINT_TARGET_IP` 指定隔离实验、已打开终端和单播目标地址，并将证据写入
`var/runtime/endpoint-ping-check.json`。

## License

[MIT](LICENSE) © 2026 eNSP Local MCP contributors
