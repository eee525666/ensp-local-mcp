# eNSP MCP 实施状态

更新日期：2026-12-22

| 计划阶段 | 状态 | 已完成的证据或剩余工作 |
| --- | --- | --- |
| 1. 离线可用 | 完成 | 三个只读工具、真实拓扑解析、路径约束、编码兼容、摘要缓存、客户端样例和自动化测试。 |
| 2. 实机只读 | 完成 | 已确认 2000–2011 端口和 24 个设备相关进程；core01（AR2220）与 Aggregation01（S5700）的控制台提示符及型号已验证。`inspect_device` 已接入接口、VLAN、路由和 OSPF 邻居白名单查询。低权限上下文不会误报运行状态。 |
| 3. 实验启停 | 完成（测试项目） | 专用高权限辅助进程已实现并通过隔离项目验证：`open_lab` 成功；启动按钮在确认 eNSP 为前台且窗口尺寸匹配后执行；首次 `start_lab` 在 34 秒内完成；12 个控制台端口全部监听、24 个设备进程就绪；重复 `start_lab` 返回 `already_ready`。原 `campus` 项目仍保持只读。 |
| 4. 配置变更 | 完成（测试项目，单变更类型） | `plan_change` / `apply_change` 已实现。仅对 `campus-lifecycle-test` 的单台 S 系列交换机开放“创建 VLAN + 设置描述”；计划一次性、5 分钟过期，执行前复核拓扑、设备和控制台，写入后回读，失败时执行并验证反向操作。`campus` 仍关闭配置能力。 |
| 5. 持久化与事务加固 | 完成（测试项目） | 六阶段 `precheck -> snapshot -> apply -> readback -> save -> final_verify` 已接入；运行配置快照写入 `var\snapshots` 并返回路径与 SHA-256；支持实机 `save` 的 `Y` 确认及默认文件名回车流程；保存或最终验证失败时执行运行态回滚、二次保存和双状态验证。 |
| 6A. 地基加固 | 完成（测试项目） | `var\transactions\<planId>.json` 持续记录计划、设备、阶段、快照、SHA-256、错误和最终状态；system MAC、sysname、ESN 解析及唯一 system MAC 指纹校验已通过实机核验（`identity.device = "fingerprint_verified"`）；实验室整体身份仍为 `unverified`。 |
| 6B. Access VLAN 写入 | 完成（测试项目） | 新增 `assign_access_vlan` 固定 Schema；仅允许已存在且已经是 Access 模式的接口；要求目标 VLAN 已存在；复用六阶段事务、精确恢复原 PVID、运行态/启动态双验证和事务日志；已在隔离测试项目 `campus-lifecycle-test`（`Aggregation01` / `GigabitEthernet0/0/24`）完成实机闭环与完整还原。 |
| 7A. 轻量重构 | 完成 | `configuration.ts` 已缩减为 188 行协调层；六阶段事务、日志、快照和保存失败恢复集中到 `ConfigurationTransactionRunner`；`create_vlan` 与 `assign_access_vlan` 分别迁移到独立 handler，原有 MCP Schema、返回字段和错误码保持不变。 |
| 7B. Trunk allowed VLAN | 完成（测试项目） | 新增 `allow_trunk_vlans` 固定 Schema 和独立 handler；仅允许既有 Trunk 接口增删显式 VLAN 集合，严格拒绝模式切换与 `all`；运行态/启动态解析支持区间、缩写接口、缺块和 CLI 错误区分；复用六阶段事务与精确集合回滚；已在隔离测试项目 `campus-lifecycle-test`（`Aggregation01` / `GigabitEthernet0/0/24`）完成实机闭环与完整还原。 |
| 8. Vlanif IPv4 | 完成（测试项目） | 新增 `configure_vlanif_ip` 固定 Schema；仅允许 VLAN 2..4094、严格单播 IPv4 与 `/1..30`；目标 VLAN 必须存在，目标 Vlanif 在运行态/启动态均不得已有 IPv4，且新网段不得与现有接口重叠；复用六阶段事务、快照、事务日志和运行态/启动态双回滚；已在隔离测试项目 `campus-lifecycle-test`（`Aggregation01` / `Vlanif998`）完成实机闭环与完整清理。 |
| 9. IPv4 静态路由 | 完成（测试项目） | 新增 `configure_static_route` 固定 Schema 和独立 handler，支持华为 S 系列交换机与 AR 系列路由器；拒绝默认路由、主机位非零目的地址、非法下一跳、重复路由和同目的网段冲突；运行态/启动态使用点分掩码解析，正向与回滚保存均显式校验精确字段；复用六阶段事务、快照、日志和双回滚；已在隔离测试项目 `campus-lifecycle-test`（`Aggregation01` / `198.18.99.0/24`）完成实机闭环与完整清理。 |
| 10. Ping 与 OSPF | 完成（测试项目） | 10A 新增 `ping_device` 固定只读工具，解析 transmitted/received/loss/RTT，100% 丢包返回 `reachable:false`；10B 新增 `configure_ospf_network`，支持 S 系列和 AR 路由器，规范化 area、对齐网络、换算反掩码，严格解析嵌套 process/area/network 块，并在回滚删除新建进程时确认 `Continue? [Y/N]`。正向与回滚保存分别校验网络和进程存在性；已在隔离测试项目 `campus-lifecycle-test`（`Aggregation01` / OSPF 99）完成实机闭环与完整清理。 |
| 11. 只读诊断增强 | 完成（测试项目，纯只读） | `inspect_device` 新增 `stp`、`arp`、`dhcp_pool`、`save_status` 白名单视图；STP 明确输出 `discardingPorts`，ARP/DHCP 结构化解析并兼容空表，`save_status` 只返回规范化摘要和 SHA-256。新增 `verify_console_mapping`，只探测声明端口及 eNSP/设备进程拥有的回环监听端口，按唯一 system MAC 报告 matched/drifted/offline/unverified。已在隔离测试项目 `campus-lifecycle-test`（`Aggregation01` / 端口 2000）完成纯只读实机验收。 |
| 12. STP 桥优先级 | 完成（测试项目） | 新增 `configure_stp_priority` 固定 Schema 和独立 handler；仅允许 S 系列交换机，优先级必须为 `0..61440` 内的 4096 整数倍。运行态/启动态支持默认 32768 省略、`stp priority` 与 `stp instance 0 priority`；计划记录 `display stp brief` 摘要和 `discardingPorts`。复用六阶段事务、快照、日志及保存失败双回滚；默认值通过 `undo stp priority` 恢复；已在隔离测试项目 `campus-lifecycle-test`（`Aggregation01` / 端口 2000）完成实机闭环与完整还原。 |
| 13A. 全局 DHCP 地址池 | 完成（测试项目） | 新增 `configure_dhcp_pool` 固定 Schema 和独立 handler，支持 S 系列交换机与 AR 路由器；创建时校验池名、规范网络、网关和 DNS，拒绝同名与网段重叠；删除前要求 `display ip pool` 明确 `used = 0`。运行态直接解析 `display current-configuration` 的 `ip pool` 块，启动态区分文件不存在与 CLI 错误；记录并仅在安全条件下变更/恢复全局 `dhcp enable`。复用六阶段事务、事务日志、快照及保存失败双回滚；已在隔离测试项目 `campus-lifecycle-test`（`Aggregation01` / 端口 2000）完成实机闭环与完整还原。 |
| 13B. AR2220 跨型号覆盖 | 完成（测试项目） | 核对并覆盖 AR2220 的 `configure_static_route`、`configure_ospf_network`、`configure_dhcp_pool`、`ping_device` 与全部受支持只读视图；交换机专属变更继续严格拒绝。新增动态解析 `core01` 声明控制台端口的隔离验收脚本 `npm run router-configuration-check`，依次验证只读诊断、静态路由、OSPF 和 DHCP 地址池，并在 `finally` 中反向清理、保存及双态回读；已在隔离测试项目 `campus-lifecycle-test`（`core01` / 端口 `2004`）完成实机闭环与完整还原，并在 `Aggregation01`（S5700 / 端口 `2000`）完成回归验证。 |
| 14. VRRP 与 OSPF 区域认证 | 完成（测试项目） | `inspect_device(vrrp)` 已接入 `display vrrp brief`；新增 `configure_vrrp_group` 和 `configure_ospf_area_auth` 固定 Schema、独立 handler、六阶段事务、快照、事务日志及保存失败双回滚。VRRP 校验目标 Vlanif、同子网虚拟 IP、VRID 冲突并仅允许 S 系列交换机；OSPF 认证要求进程已存在、拒绝覆盖已有认证，密文回读只核对 mode/keyId/hasCipher，密码全链路替换为 `[REDACTED]`。已在隔离测试项目 `campus-lifecycle-test`（`Aggregation01` / 端口 `2000`）完成实机闭环、脱敏核验与完整还原。 |
| 15A. WLAN / AC 只读诊断 | 完成（测试项目，纯只读） | `inspect_device` 新增 `wlan_ap`、`wlan_vap`、`wlan_station` 固定白名单视图，解析 AP/VAP/STA 表格并兼容空表与 `Info` 提示，真实 CLI 错误保持 `VIEW_UNSUPPORTED`。`npm run wlan-diagnostics-check` 已在 `campus-lifecycle-test` / `AC1`（`AC6005`、端口 `2007`）纯只读实机通过，确认 VRP `5.160`、产品版本 `AC6005 V200R007C10SPC300`。 |
| 15B. AC WLAN 受控写与 DHCP Option 43 | 完成（测试项目） | AC 系列已开放 `create_vlan` 与 `configure_vlanif_ip`；新增 `configure_capwap_source` 和 V200R007+ `configure_wlan_service` 固定 Schema，复用六阶段事务、快照、事务日志和双回滚，WLAN 删除按 AP-group 解绑 -> VAP/SSID/security 逆序清理，口令全链路 `[REDACTED]`。`configure_dhcp_pool` 新增可选 `option43IpList` 并校验运行态/启动态。已在隔离测试项目 `campus-lifecycle-test` / `AC1`（`AC6005 V200R007C10SPC300`、端口 `2007`）完成实机闭环、脱敏核验与完整还原。 |
| 15C. AC6005 瘦 AP 注册 | 代码与单测完成，实机待验收 | 新增 AC 专属 `configure_wlan_ap` 固定 Schema，支持 `register` / `remove`；MAC 统一规范化为华为 `xxxx-xxxx-xxxx`，拒绝全零、广播和组播。注册前要求 AP-group 已存在并拒绝 AP ID、MAC、名称冲突；移除要求运行态与启动态一致。复用六阶段事务、快照、事务日志和双回滚，`ap-group` 与 `undo ap-id` 确认使用 CR-only 并兼容两类提示。新增 `npm run wlan-ap-configuration-check` 隔离验收脚本。 |
| 16. 公开开源发布前整理 | 本地完成，独立验收待执行 | 测试改用仓库内 GBK 无 BOM 的 22 设备/24 链路 fixture，删除测试对父目录和本机配置的依赖；新增 `config/labs.example.json`、MIT LICENSE、公开 README 与通用客户端占位示例；本机 `config/labs.json` 转为忽略文件，磁盘原文件保持不动。`npm test` **210/210** 全绿；最终是否存档以隔离归档测试和 mcp验收 的零问题结论为准。 |
| 17. AR 路由器 NAT | 代码与单测完成，实机待验收 | `inspect_device` 新增 `nat` 与 `acl` 只读视图；新增 AR 专属 `configure_nat_outbound` 与 `configure_nat_server` 固定 Schema、独立 handler、六阶段事务、快照、事务日志和保存失败双回滚。NAT outbound 支持 Easy IP 与 address-group，移除时精确核对 ACL、模式、address-group 与 `no-pat`；清理只撤销本次创建的未共享 ACL/address-group。NAT server 使用精确 add/remove 命令与 running/startup 双态回读。新增 `npm run nat-configuration-check` 隔离验收脚本；`npm test` **235/235** 全绿。 |
| 18. eNSP 虚拟终端 Ping | 完成（实机与开源验收） | 新增第 14 个固定只读工具 `ping_endpoint`，通过管理员 helper 对已打开的 PC/Server/Client 终端执行固定原生 `ping`；完成窗口精确匹配、安全标签页切换、RichEdit 变体识别、纯 ASCII PowerShell 5.1 兼容、逐字符 `WM_CHAR` 输入和结构化 RTT/丢包解析。PC1 实机与隔离克隆验收通过。 |
| 19. 工作区收口与物理接口 IPv4 | 代码与单测完成，实机待验收 | 彻底移除未达到安全要求的 WAN zone-filter 草稿；保留并补齐 AR/通用 `Router` 专属 `configure_interface_ip` 六阶段事务。同步修复物理接口配置分页解析、OSPF 认证上下文隔离、通用 Router VRP 识别和 eNSP 原生终端 Ping。`npm test` **273/273** 全绿；待 `mcp验收` 在隔离项目完成写入与恢复验证。 |
| 20. AC 保存治理与二层面增强 | 代码与单测完成，实机待验收 | 新增受控 `save_device_config`（15 个工具）和 `persistPolicy: apply_without_save`：默认仍为 save-or-rollback，显式跳过保存时保留运行态、快照和事务日志，返回 `saved=false`/`inSync=false` 及后续保存建议。AC 保存支持有上限的指数退避和结构化 `systemBusy` 证据。`assign_access_vlan`/`allow_trunk_vlans` 扩展到 AC6005/AC6605 物理口；新增 S/AC 物理口 `configure_port_isolation`（17 类写入）；新增 `switchport` 结构化只读视图（16 个视图），输出 linkType/PVID/allow/tagged/untagged。`npm test` **284/284** 全绿，待隔离项目实机验收。 |
| 21. 高级 ACL、traffic-filter 与脱敏配置视图 | 已验收封版 | 新增 `configure_acl_rule`（基本 ACL 2000..2999 / 高级 ACL 3000..3999）与 AR2220 专属 `configure_interface_traffic_filter`，均接入固定 Schema、六阶段事务、预检/幂等、running/startup 双态回读、保存失败双回滚、快照和事务日志。新增白名单 `configuration` 只读视图与可选 `section`，对 interface/ospf/wlan/vlan/nat/acl 分段返回统计与脱敏行，明文口令、共享密钥和 cipher 内容统一 `[REDACTED]`。`ping_device` 保留 `timeoutMs` 单包别名，新增 `perPacketTimeoutMs` 与整体 `commandTimeoutMs` 语义。能力矩阵为 **15 tools / 17 inspectViews / 19 supportedChangeKinds**；本地与隔离克隆 `npm test` **297/297** 全绿，并在 `campus-lifecycle-test` 完成实机闭环验收与封版。 |
| 22. 路径解析、拓扑副本漂移与设备身份增强 | 代码与单测完成，实机待验收 | 新增统一路径解析模块与 `sourceTopologyPath` 漂移检测；`list_labs` 返回绝对拓扑/lifecycle 脚本路径、解析基准和存在性；相对脚本路径不再依赖 MCP/CWD 或桌面目录。`get_runtime` 与 `verify_console_mapping` 新增 liveModel/topologyModel、MAC/sysname、监听端口和拓扑 SHA-256 联合证据，型号/MAC 漂移提供人工核对指引且不自动改写 `.topo`。`npm test` **309/309** 全绿（12 suites，0 失败，0 跳过）。 |
| 23. 提权 GUI Bridge 与 PC/STA 端点闭环 | 代码与单测完成，实机待验收 | helper 新增 `health` 固定动作及无缓存窗口重枚举；新增 `inspect_endpoint`、`configure_endpoint_ipv4`、`connect_sta_wlan`（18 tools）。PC 使用固定控件 ID 读取 IPv4/MAC/DHCP 并支持带读回/回滚的 DHCP/静态配置；STA WLAN 仅在 UIA SSID 选择、Connect 与密码对话框可验证时执行，否则返回 `ENDPOINT_WLAN_UNSUPPORTED`。WPA2 口令全程 `[REDACTED]`，新增 PowerShell 脚本纯 ASCII。 |
| 25. ACL 目的端口与高级 ACL 诊断 | 离线与隔离验收通过，待联合实机封版 | `configure_acl_rule` 新增仅限 TCP/UDP 的可选 `destinationPort`，贯通真实 MCP 二次校验、命令生成、运行态/启动态回读、幂等、删除与回滚；统一 VRP 知名端口别名与 `/32` 主机通配符 `0`/`0.0.0.0` 比较；`inspect_device(view="acl")` 同时解析 Basic、Advanced 与混合 `display acl all` 摘要。 |
| 26. Server/Client 受控应用桥接 | 已联合验收本地封版 | 新增 `control_server_service`、`run_client_request`、`read_endpoint_logs`（21 tools / 17 inspectViews / 19 supportedChangeKinds）。通过高权限 helper 与 UIAutomation/Win32 控件消息控制 Server HTTP/FTP 服务、发起 Client HTTP/FTP 请求并读取脱敏输出/日志；不缓存 HWND、不使用前台鼠标点击或屏幕坐标，FTP 口令与日志凭据字段全程 `[REDACTED]`。Node→PowerShell 5.1 控制 JSON 使用纯 ASCII Base64-UTF8，worker 以 `-Action` 白名单在解析前固定返回契约并拒绝错配，避免中文标题在 CP936 stdin 上乱码或回退错误结构。 |
| 27. 终端自动唤起与 helper 自启 | 代码与单测完成，实机待验收 | 拓扑设备新增 `canvasPosition`（由 `cx` / `cy` 严格解析）；7 个端点工具新增默认开启的 `autoOpenWindow`。缺窗时通过固定 `endpoint_open_window` helper 动作依次尝试精确窗口恢复、同名 UIAutomation `InvokePattern`、后台画布双击消息与带前台/边界/DPI 校验的精准双击，只有重新枚举到精确标题窗口后才重试原操作。新增纯 ASCII 的 `endpoint-open-window.ps1`、`manage-helper-autostart.ps1` 与 `start-helper.cmd`，提供首次 UAC 安装后登录免 UAC 常驻、状态查询、卸载及双击启动；不改写 `.topo`，不接受任意 CLI 或调用方坐标。 |
| 28. Client/Server GUI 与 FTP 修复 | 代码与单测完成，实机待验收 | 4 个端点 GUI worker 统一枚举 `eNSP_Client` / `eNSP_PCServer` / `eNSP_PCClient`；Server 中文页签、HTTP/FTP 子页与日志读取改为 UIA 或真实 ControlId + 后台控件消息；Client 接入 HttpClient/FtpClient 真实控件；FTP 异常路径保持请求 protocol/requestAction 并持续脱敏。`npm test` **354/354** 全绿，实机回归待 `mcp验收`。 |
| 实训1反馈第一批 | 代码与单测完成，等待主对话统一安排验收 | 新增无参只读 `get_server_info`，从 `package.json`、已注册工具、固定视图表和 change-kind 常量自省名称、版本、13 个工具、13 个只读视图与 13 类写能力；`plan_change` 描述明确列出全部 13 个 `change.kind`。AC6605 V200R007 的 `wlan_ap` 已分列解析 `State/STA/Uptime`，`wlan_vap` 已分列解析 `RfID/WID/BSSID/Status/Auth type/STA/SSID` 并提供 `bySsid/ssids` 聚合。`save` 遇 `System is busy` 默认最多重试 2 次、间隔 2500 ms，耗尽返回 `systemBusy:true`。`npm test` **223/223** 全绿；本批未做实机写入，实机验收保持待安排。 |

阶段 1 验收结果：

- 真实校园网拓扑：22 台设备、24 对接口连接。
- 中文设备名通过 GBK 后备解码正确读出。
- 同一设备对之间的多条连接分别保留。
- 未知项目、无效参数、重复名称、项目外路径、DTD、实体声明和超限文件均有自动化覆盖。
- 通过真实 stdio MCP 客户端完成握手、工具发现、成功调用和结构化错误调用。

阶段 3 验收证据：

- 完整测试副本包含 `.topo` 和全部设备 UUID 启动资源。
- 首次启动操作：`f09053b9-9b87-4624-b974-3020a9a48d6c`，结果为 `succeeded / ready`。
- 幂等启动操作：`457f67a4-0be8-4eb9-be11-5dcb6c7c140e`，结果为 `succeeded / already_ready`。
- 10.1.2.xxx 现场拓扑中 2000–2011 全部监听，观察到 6 个交换机进程和 18 个 `VBoxHeadless`。
- 操作证据保存在 `mcp-server\var\runtime\operations`。
- 当前隔离测试实验保持运行，便于在新 Codex 会话中复核；确认后可手动关闭，不影响原 `campus` 目录。

阶段 4 验收结果：

- `npm test`：29 项全部通过，覆盖参数约束、一次性计划、过期拒绝、状态漂移、回读验证、回退成功和回退失败报告。
- 真实隔离实验：对 `Aggregation01`（S5700，端口 2000）规划 `VLAN 999 / MCP-TEST`。
- 最近一次计划 ID：`ee2ef3ae-7c16-4675-9f2e-62c6e8f57dd1`，`apply_change` 返回 `verified`。
- 执行后 `inspect_device` 回读 VLAN 总数为 2，VLAN 999 描述为 `MCP-TEST`。
- 同一 `planId` 再次提交返回 `CHANGE_PLAN_NOT_FOUND`，证明一次性消费。
- 测试清理执行 `undo vlan 999` 并回读为不存在，最终 VLAN 总数恢复为 1。
- 证据文件：`mcp-server\var\runtime\configuration-check.json`。

阶段 5 验收结果：

- 阶段 5 收尾时 `npm test`：44 项全部通过，新增华为分页 ANSI CSI 清洗回归和实际 `save` 流程样本。
- 实机确认 `display current-configuration` 可读取；该 S5700 不识别 `save force`，实际流程为 `save`、`Y`、必要时默认文件名回车、返回 `<Huawei>`。
- `npm run configuration-check` 通过：计划 `98a98e2a-99ff-4e9e-b7a9-c4aae1f2e93b`，六阶段全部 `succeeded`，结果为 `verified`。
- 快照：`var\snapshots\campus-lifecycle-test\Aggregation01\2026-12-04T15-04-53-401Z-vlan-999-98a98e2a-99ff-4e9e-b7a9-c4aae1f2e93b.cfg`，SHA-256 `b4c6b5f3e99d61df24458817da06606a3b935139f07ad9768999bebbb475df91`。
- 清理同时验证运行态与启动态：VLAN 999 已不存在，最终 VLAN 总数为 1。
- 证据文件：`mcp-server\var\runtime\configuration-check.json`。

阶段 5 的边界：仍不支持任意 CLI、批量设备或跨设备事务。eNSP/CLI 不具备事务语义，因此恢复结果只按实际运行态与启动态回读报告。

阶段 6 验收结果：

- 基线与修复提交：`dd1fcfb fix: harden runtime observation environment`（在 `02ddf80` 基础上修复精简环境变量 `getDefaultEnvironment()` 下 `runtime-snapshot.ps1` 漏报 `observerIntegrityLevel` 与监听端口的问题）。
- `npm test`：62 项全部通过（含 `runtime-environment.test.js`）。
- 6A 身份指纹实机核验（端口 2000，`Aggregation01` / S5700）：
  - `display current-configuration | include sysname` 返回 `sysname Huawei`；
  - `display bridge mac-address` 返回 `4c1f-cc9f-4eb1`（归一化 `4C1FCC9F4EB1`，与拓扑 `4C-1F-CC-9F-4E-B1` 一致）；
  - `display esn` 返回未识别命令，容错为 `esn: null`；
  - 默认 `getDefaultEnvironment()` 下 `get_runtime` 正常采集 2000–2011 全部 12 个监听端口，`plan_change` 返回 `identity.device = "fingerprint_verified"`、`identity.lab = "unverified"`。
- 6B 实机闭环验收（`campus-lifecycle-test` / `Aggregation01` / `GigabitEthernet0/0/24`）：
  - 实机接口原均为默认 `hybrid`（PVID 1），验收前仅在空闲测试口 `GigabitEthernet0/0/24` 临时设为 `access`（PVID 1）并 `save`，随后设置 `ENSP_ACCESS_TEST_INTERFACE=GigabitEthernet0/0/24` 运行 `npm run access-configuration-check` 通过；
  - 计划 ID：`316f3f18-29ed-44f7-aa6f-40371357a66f`，`apply_change` 返回 `verified`，六阶段事务（`precheck -> snapshot -> apply -> readback -> save -> final_verify`）全部 `succeeded`，最终 `status: "committed"`；
  - 事务日志：`var\transactions\316f3f18-29ed-44f7-aa6f-40371357a66f.json`；
  - 快照文件：`var\snapshots\campus-lifecycle-test\Aggregation01\2026-12-05T09-15-26-026Z-vlan-998-316f3f18-29ed-44f7-aa6f-40371357a66f.cfg`，SHA-256 `ce7ff8e7c90fe9668b8b9c967fadb6a0d0bf2ff875cf197d4d2dce07495172a4`（1428 字节）；
  - 验收证据：`var\runtime\access-configuration-check.json`。
- 完整还原与双态核对：脚本自动恢复 `GigabitEthernet0/0/24` PVID 1 并删除 VLAN 998 后，已将 `GigabitEthernet0/0/24` 还原回默认 `hybrid`（`undo port default vlan` / `port link-type hybrid`）并 `save`；`display port vlan GigabitEthernet0/0/24`、`display vlan 998` 与 `display saved-configuration` 双重回读均确认接口已回到 `hybrid`（PVID 1）且 VLAN 998 已不存在。`campus` 实验全程保持只读未触碰。

阶段 7 当前结果：

- 阶段 6 封版：`b3c11ad docs: record stage 6A/6B live verification`。
- 7A 纯重构：`58d7a56 refactor: extract shared configuration transaction runner`。
- `src/configuration.ts` 从 2500+ 行缩减为 188 行协调层；共享事务引擎位于 `src/configuration-transaction-runner.ts`；变更 handler 位于 `src/changes/create-vlan.ts`、`src/changes/assign-access-vlan.ts`、`src/changes/allow-trunk-vlans.ts`。
- `npm test`：72 项全部通过，覆盖 Trunk 缩写接口、`A to B` 区间、缺接口块、非 Trunk/`all` 拒绝、无意义重复变更拒绝、快照中止、apply 回滚、save 失败双回滚、事务日志和运行态/启动态恢复。
- `npm run trunk-configuration-check` 已提供，仅接受 `ENSP_TRUNK_TEST_INTERFACE` 指定的既有 Trunk 接口；默认 `GigabitEthernet0/0/24`，不做模式切换。

阶段 7B 实机验收结果：

- 验收提交：`e772535 feat: add controlled trunk allowed vlan changes`；`npm test` 72 项全部通过。
- 实机环境与测试口准备（`campus-lifecycle-test` / `Aggregation01` / 端口 2000）：
  - 先只读确认 `GigabitEthernet0/0/24` 处于默认 `hybrid`（PVID 1）且 VLAN 998 不存在；
  - 仅在空闲测试口 `GigabitEthernet0/0/24` 临时执行 `port link-type trunk`（保持默认放行 VLAN 1，不配 `all`）并 `save`，运行态与启动态均确认 `trunk / allowedVlans: [1]`；
  - 设置 `ENSP_TRUNK_TEST_INTERFACE=GigabitEthernet0/0/24` 运行 `npm run trunk-configuration-check` 通过（`ok: true`，`applyStatus: "verified"`，`finalAllowedVlans: [1]`）。
- 事务与证据核对：
  - 计划 ID：`a06e02be-460c-43b3-8640-7e813f6ad48f`，六阶段事务（`precheck -> snapshot -> apply -> readback -> save -> final_verify`）全部 `succeeded`，最终 `status: "committed"`，`identity.device = "fingerprint_verified"`；
  - 事务日志：`var\transactions\a06e02be-460c-43b3-8640-7e813f6ad48f.json`；
  - 快照文件：`var\snapshots\campus-lifecycle-test\Aggregation01\2026-12-05T10-05-59-386Z-vlan-998-a06e02be-460c-43b3-8640-7e813f6ad48f.cfg`，SHA-256 `3b76b118132a08b04293aa40856eb880d912bc7948679116cd3a3ce6f800b0e0`（1426 字节）；
  - 验收证据：`var\runtime\trunk-configuration-check.json`。
- 完整还原与双态核对：脚本自动清理 VLAN 998 并恢复原 Trunk 放行列表 `[1]` 后，已将 `GigabitEthernet0/0/24` 还原回默认 `hybrid`（`port link-type hybrid`）并 `save`；`display port vlan GigabitEthernet0/0/24`、`display vlan 998` 与 `display saved-configuration` 双重回读均确认 `GigabitEthernet0/0/24` 已回到 `hybrid`（PVID 1）且 VLAN 998 在运行态与启动态均不存在。`campus` 实验全程保持只读未触碰。

阶段 8 当前结果：

- 7B 实机记录已封版为 `dd67ce7 docs: record stage 7B live verification`。
- Trunk allowed VLAN 解析已补 `undo port trunk allow-pass vlan 1` 的顺序处理；回滚集合不再强制加回 VLAN 1。
- 新增 `configure_vlanif_ip` 固定变更 handler：`precheck -> snapshot -> apply -> readback -> save -> final_verify` 全部复用共享事务引擎。
- 安全校验包括：目标 VLAN 存在；Vlanif 无 IPv4（运行态和启动态）；IPv4 为合法单播主机地址；网络/广播/回环/组播/保留段拒绝；新网段不与 `display ip interface brief` 中已有地址重叠。
- 回滚按原状态执行：原 Vlanif 不存在时 `undo interface Vlanif<N>`；原 Vlanif 存在但无地址时 `undo ip address`。保存或最终验证失败时执行运行态回滚、二次保存和运行态/启动态双回读。
- `npm test`：83 项全部通过。
- `npm run vlanif-configuration-check` 已提供，固定使用隔离项目 `campus-lifecycle-test` / `Aggregation01`，要求 VLAN 998 与 Vlanif998 初始不存在，使用 `198.18.98.1/24` 完成事务并在 `finally` 中清理。

阶段 8 实机验收结果：

- 验收提交：`7ee3a76 fix: verify configured ipv4 address on forward vlanif save`（在 `c25ba80` 与 `9c1c6b9` 基础上修复正向 `save` 校验，并补齐不存在 Vlanif 的 `brief` 交叉核验）；`npm test` 90 项全部通过。
- 实机执行（`campus-lifecycle-test` / `Aggregation01` / 端口 2000）：
  - 前置只读确认 `VLAN 998` 与 `Vlanif998` 在运行态和启动态均不存在；
  - 运行 `npm run vlanif-configuration-check` 通过（`ok: true`，`applyStatus: "verified"`，`finalVlanExists: false`，`finalVlanif.exists: false`）。
- 事务与证据核对：
  - 计划 ID：`3a47f482-c9bc-481e-89bb-dd94b499ea3f`，六阶段事务（`precheck -> snapshot -> apply -> readback -> save -> final_verify`）全部 `succeeded`，最终 `status: "committed"`，`identity.device = "fingerprint_verified"`；
  - 事务日志：`var\transactions\3a47f482-c9bc-481e-89bb-dd94b499ea3f.json`；
  - 快照文件：`var\snapshots\campus-lifecycle-test\Aggregation01\2026-12-05T11-02-35-043Z-vlan-998-3a47f482-c9bc-481e-89bb-dd94b499ea3f.cfg`，SHA-256 `8fd62fbbfbc3ac3a7f269ea0d9d4450047df8130c28f142b0a35954094c731d0`（1404 字节）；
  - 验收证据：`var\runtime\vlanif-configuration-check.json`。
- 完整清理与双态核对：脚本回滚并清理 `Vlanif998` 与 `VLAN 998` 后，运行态与启动态双重回读均确认 `VLAN 998` 与 `Vlanif998` 均已不存在。`campus` 实验全程保持只读未触碰。

阶段 9 当前结果：

- 8 实机验收记录已封版为 `7ea72f4 docs: record stage 8 live verification`。
- 新增 `configure_static_route` 固定变更 handler，运行态/启动态均解析 `ip route-static <dest> <dotted-mask> <nextHop> [preference <n>]`。
- `add` 拒绝已存在精确路由以及同 `(destination, prefixLength)` 的其他静态路由；`remove` 必须精确匹配目的、前缀、nextHop 和有效 preference（省略时默认 60）。
- 精确回滚：原路由不存在时执行 `undo ip route-static ...`；原路由存在时恢复原始 nextHop 与 preference。保存或最终验证失败时执行运行态回滚、二次保存和运行态/启动态双回读。
- 单测覆盖：默认路由拒绝、主机位非零拒绝、非法下一跳、重复/同目的冲突、add/remove 回滚、快照中止、保存失败双回滚、事务日志、运行态空结果、saved-file 缺失与 CLI 错误区分、正向/回滚保存字段校验。
- `npm run static-route-configuration-check` 已提供，固定使用隔离项目 `campus-lifecycle-test` / `Aggregation01`，以 `198.18.99.0/24` 经 `198.18.98.254`、preference 100 验证，并在 `finally` 中清理该静态路由及双态确认清除。

阶段 9 实机验收结果：

- 验收提交：`9a54442 feat: add controlled static route changes`；`npm test` 106 项全部通过。
- 实机执行（`campus-lifecycle-test` / `Aggregation01` S5700 / 端口 2000）：
  - 前置只读确认 `198.18.99.0/24` 在运行态和启动态均不存在；
  - 运行 `npm run static-route-configuration-check` 通过（`ok: true`，`applyStatus: "verified"`，`finalRouteCount: 0`）。
- 事务与证据核对：
  - 计划 ID：`f778686c-1cd4-4ed8-be1f-914ede2750d7`，六阶段事务（`precheck -> snapshot -> apply -> readback -> save -> final_verify`）全部 `succeeded`，最终 `status: "committed"`，`identity.device = "fingerprint_verified"`；
  - 事务日志：`var\transactions\f778686c-1cd4-4ed8-be1f-914ede2750d7.json`；
  - 快照文件：`var\snapshots\campus-lifecycle-test\Aggregation01\2026-12-05T11-36-25-478Z-vlan-1-f778686c-1cd4-4ed8-be1f-914ede2750d7.cfg`，SHA-256 `07cbc6c972dc6aff1671ff25b96f3d7e44d3938c009d11ad97d4a1ce746a175e`（1346 字节）；
  - 验收证据：`var\runtime\static-route-configuration-check.json`。
- 完整清理与双态核对：脚本回滚删除 `198.18.99.0/24` 静态路由并 `save` 后，运行态与启动态双重回读均确认 `198.18.99.0/24` 已完全清除。`campus` 实验全程保持只读未触碰。

阶段 10 当前结果：

- 9 实机验收记录已封版为 `0d0f9a1 docs: record stage 9 live verification`。
- 10A 新增只读 `ping_device`，固定 `ping -c <count> -t <timeoutMs> [-a <sourceIp>] <targetIp>` 模板；严格校验单播 IPv4，结构化返回 reachable、包数和 RTT，100% 丢包不抛异常。
- 10B 新增 `configure_ospf_network`，支持 S 系列交换机和 AR 路由器；process/area/network 嵌套块按作用域解析，area 统一为点分格式，wildcard 由前缀换算。
- OSPF 回滚区分原进程是否存在：新建进程清理使用 `exchangeWithResponses` 确认 `Continue? [Y/N]`；原本存在的进程只撤销本次 network 宣告。
- 正向与回滚保存分别校验 network 存在性和 OSPF process 存在性；六阶段事务、快照、日志、apply/save 双回滚均已接入。
- 单测覆盖 ping 可达/全丢包/CLI 错误、OSPF 默认路由拒绝、主机位非零拒绝、嵌套块解析、undo 确认、保存校验、快照中止、apply/save 回滚与事务日志。
- `npm run ospf-and-ping-check` 已提供，先只读 ping，再以 OSPF 99 / area 0 / `198.18.99.0/24` 验证并在 `finally` 中清理进程并双态回读。

阶段 10 实机验收结果：

- 验收提交：`e9b572e fix: detect absent ospf configuration on S5700 via brief cross-check`（在 `f66ce59` 基础上修复 S5700 无 OSPF 进程时 `configuration ospf` 返回 `Wrong parameter` 的只读交叉核验）；`npm test` 126 项全部通过。
- 10A `ping_device` 实机验证（`campus-lifecycle-test` / `Aggregation01` S5700 / 端口 2000）：
  - `ping -c 1 -t 500 198.18.98.254` 100% 丢包，结构化返回 `reachable: false`、`transmitted: 1`、`received: 0`、`lossPercent: 100`。
- 10B `configure_ospf_network` 实机闭环（OSPF 99 / area `0.0.0.0` / `198.18.99.0/24` / wildcard `0.0.0.255`）：
  - 运行 `npm run ospf-and-ping-check` 通过（`ok: true`，`applyStatus: "verified"`）；
  - 计划 ID：`123061d8-0cf7-45af-837c-5fc01a71e7bd`，六阶段事务（`precheck -> snapshot -> apply -> readback -> save -> final_verify`）全部 `succeeded`，最终 `status: "committed"`，`identity.device = "fingerprint_verified"`；
  - 事务日志：`var\transactions\123061d8-0cf7-45af-837c-5fc01a71e7bd.json`；
  - 快照文件：`var\snapshots\campus-lifecycle-test\Aggregation01\2026-12-05T12-15-49-584Z-vlan-1-123061d8-0cf7-45af-837c-5fc01a71e7bd.cfg`，SHA-256 `07cbc6c972dc6aff1671ff25b96f3d7e44d3938c009d11ad97d4a1ce746a175e`（1346 字节）；
  - 验收证据：`var\runtime\ospf-and-ping-check.json`。
- 完整清理与双态核对：脚本 `finally` 确认 `undo ospf 99` 的 `Continue? [Y/N]` 并 `save` 后，运行态与启动态双重回读均确认 OSPF 99 进程与 `198.18.99.0/24` 网段均已完全清除（`processExists: false, networkExists: false`）。`campus` 实验全程保持只读未触碰。

阶段 11 当前结果：

- `inspect_device` 新增固定只读视图：
  - `stp`：解析 MSTI、Port、Role、STP State、Protection，返回条目数、转发/阻塞计数和明确的 `discardingPorts`；
  - `arp`：解析 IP、MAC、Expire、Type、Interface、VLAN，兼容空表；
  - `dhcp_pool`：解析地址池及 Total/Used/Idle/Expired/Conflict/Disable，未配置地址池的 `Info` 回显返回空列表；
  - `save_status`：同一会话读取运行配置和启动配置，忽略 `!` 注释/时间头后计算 SHA-256，返回 `savedFileExists`、`inSync` 和两侧摘要，不返回完整配置或密码。
- 新增 `verify_console_mapping` 只读工具；要求 `liveRead` 与 `processObservation`，不拖慢 `get_runtime`。候选端口严格限制为拓扑声明端口或 eNSP/设备进程拥有的回环监听端口，不盲扫无关端口。
- 唯一归一化 system MAC 与拓扑设备匹配时标记 `fingerprint_verified`；system MAC 不可读取但声明端口型号匹配时仅在匹配条目中标记 `model_verified`。实机 MAC 对应另一台拓扑设备时输出 `drifted`，同时给出 `declaredPort` 与 `observedPort`；未监听和无法唯一匹配分别写入 `offline` / `unverified`。
- `npm test` 137 项全部通过，覆盖 STP 阻塞端口、ARP、DHCP 空池/非空池、运行/启动配置同步、未保存、无启动文件，以及控制台映射正常匹配、端口漂移、离线设备和低权限观察不误报。
- `npm run diagnostics-check` 已提供，使用 `createMcpServerEnvironment` 在 `campus-lifecycle-test` / `Aggregation01` 上纯只读执行四个诊断视图和 `verify_console_mapping`，证据写入 `var\runtime\diagnostics-check.json`。

阶段 11 实机验收结果：

- 验收提交：`1104603 fix: parse S5700 multi-column dhcp pool and wrapped arp output`（在 `aa12e34` 基础上补齐 S5700 多列 DHCP 统计与换行 ARP 解析）；`npm test` 139 项全部通过。
- 纯只读实机执行（`campus-lifecycle-test` / `Aggregation01` / 端口 2000，全程零写入、未执行 `save`、`campus` 保持只读）：
  - 运行 `npm run diagnostics-check` 通过（`ok: true`，`readOnly: true`）；
  - `stp`：`portCount: 6`、`forwardingCount: 5`、`discardingCount: 1`、`discardingPorts: ["GigabitEthernet0/0/6"]`；
  - `arp`：`entryCount: 0`、`entries: []`（并在 `1104603` 实机排查中已验证 11 条非空 ARP 与跨行 VLAN 解析）；
  - `dhcp_pool`：`poolCount: 0`、`totals` 全 0（并在 `1104603` 实机排查中已验证多池 `Gateway-0` 与 `total: 250 / used: 4 / idle: 246` 解析）；
  - `save_status`：`savedFileExists: true`、`inSync: true`、`currentSha256 = savedSha256 = "b732b3a155d6006b76305abf688e6e765fb52deeb3a90e4137545b1033b918bb"`（80 行，仅返回摘要与哈希，无配置正文泄露）；
  - `verify_console_mapping`：`matched: 10`（含 `Aggregation01` 端口 2000 唯一 system MAC `4C1FCC9F4EB1` 标记 `fingerprint_verified`）、`drifted: 0`、`offline: 0`、`unverified: 2`（`AP1` 端口 2010 与 `AP2` 端口 2011 为 `identity_probe_failed`）。
- 验收证据：`var\runtime\diagnostics-check.json`。

阶段 12 当前结果：

- 新增固定 `configure_stp_priority` 变更 Schema，只接受 `0..61440` 范围内且为 4096 整数倍的优先级，仅允许华为 S 系列交换机。
- 计划阶段拒绝当前优先级已等于目标值的无意义变更，同时记录 `display stp brief` 的 forwarding/discarding 摘要及 `discardingPorts`。
- 运行态读取使用 `display current-configuration | include stp`；空输出解析为默认优先级 32768、`explicitPriority: false`。同时兼容 `stp priority <n>` 和 `stp instance 0 priority <n>`。
- 启动态读取区分 saved-configuration 文件不存在与真实 CLI 错误；文件不存在同样表示默认 32768。
- 非默认优先级通过 `stp priority <n>` 下发；目标恢复为默认 32768 时使用 `undo stp priority`。回滚严格按原 `priority` 与 `explicitPriority` 恢复。
- 正向保存和回滚保存分别校验 priority 与 explicitPriority；完整接入六阶段事务、事务日志、快照以及 save/final_verify 失败双回滚。
- `npm test` 150 项全部通过，覆盖非法步长、无变更拒绝、全局/instance 0 解析、默认值省略、`undo` 回滚、正向/回滚保存校验、快照中止、apply/save 回滚和事务日志。
- `npm run stp-priority-configuration-check` 已提供，在 `campus-lifecycle-test` / `Aggregation01` 上将优先级改为 4096，并在 `finally` 中恢复原值、保存和双态回读。

阶段 12 实机验收结果：

- 验收提交：`f0c39ce feat: add controlled STP bridge priority changes`；`npm test` 150 项全部通过。
- 实机闭环执行（`campus-lifecycle-test` / `Aggregation01` S5700 / 端口 2000，`campus` 保持只读）：
  - 原优先级为 `32768`（`explicitPriority: false`），`plan.before` 正常记录 `display stp brief` 摘要（`portCount: 6, forwardingCount: 5, discardingCount: 1, discardingPorts: ["GigabitEthernet0/0/6"]`）；
  - 运行 `npm run stp-priority-configuration-check` 将桥优先级改为 `4096` 通过（`ok: true`，`applyStatus: "verified"`），运行态与启动态均读到 `priority: 4096, explicitPriority: true`；
  - 计划 ID：`ea5bf7ba-0e3b-49ad-981d-b3c1805ded88`，六阶段事务（`precheck -> snapshot -> apply -> readback -> save -> final_verify`）全部 `succeeded`，最终 `status: "committed"`，`identity.device = "fingerprint_verified"`；
  - 事务日志：`var\transactions\ea5bf7ba-0e3b-49ad-981d-b3c1805ded88.json`；
  - 快照文件：`var\snapshots\campus-lifecycle-test\Aggregation01\2026-12-05T15-04-37-650Z-vlan-1-ea5bf7ba-0e3b-49ad-981d-b3c1805ded88.cfg`，SHA-256 `07cbc6c972dc6aff1671ff25b96f3d7e44d3938c009d11ad97d4a1ce746a175e`（1346 字节）；
  - 验收证据：`var\runtime\stp-priority-configuration-check.json`。
- 完整还原与双态核对：`finally` 执行 `undo stp priority` 并二次 `save` 后，运行态与启动态双重回读均确认恢复为 `priority: 32768, explicitPriority: false`。

阶段 13A 当前结果：

- 新增固定 `configure_dhcp_pool` 变更 Schema；`create` 接受严格 ASCII 池名、`8..30` 位规范网络、网段内单播网关及最多两个 DNS，`remove` 只接受精确池名。
- 创建阶段拒绝同名地址池和与设备现有 DHCP 池重叠的网段；删除阶段通过 `display ip pool` 要求目标池存在且 `used = 0`，存在活跃租约时拒绝。
- 运行态直接解析 `display current-configuration` 中的 `ip pool <name>` 块及 `dhcp enable`；启动态使用 `display saved-configuration`，并区分启动配置文件不存在与真实 CLI 错误。
- 若创建前全局 DHCP 未开启，固定序列先执行 `dhcp enable`；回滚和清理仅在原本未开启且目标删除后没有其他地址池时执行 `undo dhcp enable`。
- 正向与回滚保存分别校验 `expectedPool`（存在时核对网络、掩码、网关、DNS）与 `expectedDhcpEnabled`；完整接入六阶段事务、事务日志、快照和保存失败双回滚。
- `npm test` 168 项全部通过，覆盖 Schema、网关越界、同名/网段重叠、活跃租约拒绝、create/remove 正向与回滚保存、快照中止、apply/save 回滚、事务日志及 AR 路由器支持。
- `npm run dhcp-pool-configuration-check` 已提供，在 `campus-lifecycle-test` / `Aggregation01` 上以 `MCP_TEST_POOL`、`198.18.97.0/24`、`198.18.97.1`、`198.18.97.53` 完成提交与 `inspect_device(dhcp_pool)` 回读，并在 `finally` 中删除池、恢复 `dhcp enable`、保存和双态确认。

阶段 13A 实机验收结果：

- 验收提交：`eaa5351 feat: add controlled DHCP pool changes`；`npm test` 168 项全部通过。
- 实机闭环执行（`campus-lifecycle-test` / `Aggregation01` S5700 / 端口 2000，`campus` 保持只读）：
  - 前置只读确认 `MCP_TEST_POOL` 在运行态与启动态均不存在，原 `dhcp enable` 为 `false`，现有地址池为空 `[]`；
  - 运行 `npm run dhcp-pool-configuration-check` 创建 `MCP_TEST_POOL`（`198.18.97.0/24`、gateway `198.18.97.1`、dnsList `["198.18.97.53"]`）并完成 `inspect_device(dhcp_pool)` 回读通过（`ok: true`，`applyStatus: "verified"`）；
  - 计划 ID：`e05547c1-9ebb-483c-b632-9ab8e3edd494`，六阶段事务（`precheck -> snapshot -> apply -> readback -> save -> final_verify`）全部 `succeeded`，最终 `status: "committed"`，`identity.device = "fingerprint_verified"`；
  - 事务日志：`var\transactions\e05547c1-9ebb-483c-b632-9ab8e3edd494.json`；
  - 快照文件：`var\snapshots\campus-lifecycle-test\Aggregation01\2026-12-06T07-44-36-814Z-vlan-1-e05547c1-9ebb-483c-b632-9ab8e3edd494.cfg`，SHA-256 `07cbc6c972dc6aff1671ff25b96f3d7e44d3938c009d11ad97d4a1ce746a175e`（1346 字节）；
  - 验收证据：`var\runtime\dhcp-pool-configuration-check.json`。
- 完整还原与双态核对：`finally` 删除 `MCP_TEST_POOL`、恢复 `dhcp enable` 并 `save` 后，运行态与启动态双重回读均确认 `MCP_TEST_POOL` 不存在、`dhcpEnabled: false`、地址池恢复为空 `[]`。

阶段 13B 当前结果：

- 代码核对确认 `configure_static_route`、`configure_ospf_network`、`configure_dhcp_pool` 在规划和 precheck 中均启用 AR 系列路由器准入；`ping_device` 与受支持的 `inspect_device` 视图按拓扑声明型号工作。
- `create_vlan`、`assign_access_vlan`、`allow_trunk_vlans`、`configure_vlanif_ip`、`configure_stp_priority` 保持仅限 S 系列交换机；新增 AR2220 统一拒绝回归用例。
- 新增 AR2220 只读视图覆盖，验证 `core01` 按拓扑解析为端口 2004 的 AR2220，并覆盖 interfaces/routes/ospf_neighbors/arp/dhcp_pool/save_status。
- 新增 `npm run router-configuration-check`：按拓扑读取 `campus-lifecycle-test` 的 `core01` 型号与控制台端口，先只读执行 routes/arp/dhcp_pool/save_status 和固定 `ping_device`，再依次完成静态路由 `198.18.99.0/24 via 198.18.98.254 preference 100`、OSPF 99 / area 0 / `198.18.99.0/24`、DHCP 池 `MCP_ROUTER_TEST_POOL` / `198.18.97.0/24` 的六阶段提交；任一步失败均在 `finally` 中按逆序清理已创建项、保存并双态回读，证据写入 `var\runtime\router-configuration-check.json`。
- 阶段 13B 实机验收（commit `a9ef199`，`npm test` **176/176** 全绿）已在隔离测试项目 `campus-lifecycle-test` 完成，全程保持 `campus` 只读未触碰，未执行任意 CLI 透传：
  - **AR2220 完整闭环**（`npm run router-configuration-check`，`core01` / 端口 `2004`）：`ok: true`，三项正向变更均完成六阶段事务（`precheck -> snapshot -> apply -> readback -> save -> final_verify` 全 `succeeded`、`status: "committed"`、`applyStatus: "verified"`）：
    - 静态路由（`198.18.99.0/24 via 198.18.98.254 preference 100`）：`planId` `9c65728a-3be9-4d6a-a0ff-9d67ce768bdb`，事务日志 `var\transactions\9c65728a-3be9-4d6a-a0ff-9d67ce768bdb.json`，快照 `var\snapshots\campus-lifecycle-test\core01\2026-12-06T13-12-10-667Z-vlan-1-9c65728a-3be9-4d6a-a0ff-9d67ce768bdb.cfg`（SHA-256 `8c9cea36fcb6ab1934853b49da63aac6b39c17ea26558e11b700f4f51a797549`，780 字节）。
    - OSPF（`processId 99` / `area 0.0.0.0` / `198.18.99.0/24`）：`planId` `a65e4b8f-4a47-49d6-b209-14e015ba674f`，事务日志 `var\transactions\a65e4b8f-4a47-49d6-b209-14e015ba674f.json`，快照 `var\snapshots\campus-lifecycle-test\core01\2026-12-06T13-12-25-068Z-vlan-1-a65e4b8f-4a47-49d6-b209-14e015ba674f.cfg`（SHA-256 `3dc07bae13447e3ed41410ed4a44c1266234b974ed2383aab20c40af37279342`，855 字节）。
    - DHCP 地址池（`MCP_ROUTER_TEST_POOL` / `198.18.97.0/24` / gateway `198.18.97.1` / dns `198.18.97.53`）：`planId` `b30a86f8-cdea-45e6-b834-5acf332fee58`，事务日志 `var\transactions\b30a86f8-cdea-45e6-b834-5acf332fee58.json`，快照 `var\snapshots\campus-lifecycle-test\core01\2026-12-06T13-12-41-274Z-vlan-1-b30a86f8-cdea-45e6-b834-5acf332fee58.cfg`（SHA-256 `3e37e68f97de0f8f79905090244016b6b7494ebd08e6bb3e77c65c551feabb3c`，918 字节）。
    - `finally` 清理与双态回读：`dhcpPool`、`ospf`、`staticRoute` 三项的 `rollback` 与 `persistence` 均为 `verified`（`cleanupErrors: []`），运行态与启动态均确认静态路由、OSPF 99、`MCP_ROUTER_TEST_POOL` 已清除，`dhcpEnabled` 恢复为 `false`，会话提示符归位为 `<Huawei>`；证据：`var\runtime\router-configuration-check.json`。
  - **S5700 快速回归**（`npm run static-route-configuration-check`，`Aggregation01` / 端口 `2000`）：`ok: true`，`applyStatus: "verified"`，`planId` `fa8c5523-e77d-4606-8232-b99a9fb785e6`，`finalRouteCount: 0`，事务日志 `var\transactions\fa8c5523-e77d-4606-8232-b99a9fb785e6.json`，证据 `var\runtime\static-route-configuration-check.json`。

阶段 14 当前结果：

- 14A 新增 `inspect_device` 的 `vrrp` 白名单视图，固定执行 `display vrrp brief`，结构化返回 interface、VRID、Master/Backup/Initialize 状态、类型和虚拟 IP；空输出或 Info 提示返回空组列表，真实 CLI 错误仍报 `VIEW_UNSUPPORTED`。
- 新增 `configure_vrrp_group` 固定 Schema 和独立 handler；支持 `create/remove`，`vlanId` 限定 `2..4094`、`vrid` 限定 `1..255`。目标 Vlanif 必须已存在且已有 IPv4；创建时拒绝同 VRID、跨子网 virtual IP 和地址边界，可选 priority 为 `1..254`。删除、apply/save 回滚均使用精确 `undo vrrp vrid`，并附带 `display vrrp brief` 回读摘要。
- 14B 新增 `configure_ospf_area_auth` 固定 Schema 和独立 handler，支持 S 系列交换机与 AR 路由器；要求目标 OSPF 进程已存在，拒绝覆盖已有区域认证，删除时要求认证已存在。支持 `md5`、`hmac-md5`、`simple` 及 MD5 系列 key ID。
- 运行态和启动态解析嵌套 OSPF process/area/auth 块，华为密文只核对 mode、keyId 与 `hasCipher: true`，不回读或持久化明文密码。正向与回滚保存显式区分 `expectedExists` 与 `expectedProcessExists`，避免混用校验逻辑。
- 明文密码在 `plan_change`、`apply_change`、forward/inverse 预览、事务日志、运行日志和错误详情中统一为 `[REDACTED]`；单测直接断言计划、应用结果与事务日志均不包含原始密码。
- 两项变更均完整接入六阶段事务、`var\transactions` 日志、`var\snapshots` 快照以及 apply/save 失败双回滚；单测覆盖 VRRP 同子网与重复 VRID 拒绝、VRRP 空表与配置解析、OSPF 区域认证密文解析与覆盖拒绝、快照中止、apply/save 回滚、事务日志和密码脱敏。
- `npm test` **190/190** 全绿。
- 新增 `npm run vrrp-and-ospf-auth-check`，固定使用隔离项目 `campus-lifecycle-test` / `Aggregation01`：临时创建 VLAN 998 与 Vlanif998（`198.18.98.1/24`），验证 VRRP vrid 98（`198.18.98.254`、priority 120）与 `inspect_device(vrrp)` 回读；再创建 OSPF 99 / area `0.0.0.0` / `198.18.99.0/24`，验证 MD5 认证、密文双态回读和全链路密码脱敏。`finally` 按逆序清理认证、OSPF、VRRP、Vlanif 和 VLAN，保存后双态回读；证据写入 `var\runtime\vrrp-and-ospf-auth-check.json`，其中不包含明文密码。
- 阶段 14 实机闭环验收（commit `de2471b`，`npm test` **190/190** 全绿）已在隔离测试项目 `campus-lifecycle-test` / `Aggregation01`（端口 `2000`）完成，全程保持 `campus` 只读未触碰，未执行任意 CLI 透传：
  - 运行 `npm run vrrp-and-ospf-auth-check` 退出码 `0`（`ok: true`）：
    - **14A VRRP**（`Vlanif998` / `vrid 98` / virtual IP `198.18.98.254` / priority `120`）：`planId` `53b5983f-848b-4c11-a88e-16172afc642a`，六阶段全 `succeeded`、`status: "committed"`、`applyStatus: "verified"`；`inspect_device(vrrp)` 回读 `groupCount: 1`（`Vlanif998`、`vrid: 98`、`state: "INITIALIZE"`、`type: "Normal"`、`virtualIp: "198.18.98.254"`）；事务日志 `var\transactions\53b5983f-848b-4c11-a88e-16172afc642a.json`，快照 `var\snapshots\campus-lifecycle-test\Aggregation01\2026-12-06T14-52-46-026Z-vlan-998-53b5983f-848b-4c11-a88e-16172afc642a.cfg`（SHA-256 `2ff89bcb826eb3eb3e064aea4ce513016bc92f046a633c5449ec7e12c7bf1ae5`，1472 字节）。
    - **14B OSPF MD5 区域认证**（OSPF `99` / area `0.0.0.0` / `198.18.99.0/24`）：`planId` `ff25b4c1-642b-43ba-9b74-50bd64f89476`，六阶段全 `succeeded`、`status: "committed"`、`applyStatus: "verified"`；运行态与启动态均读到 `authMode: "md5"`、`keyId: 1`、`hasCipher: true`；事务日志 `var\transactions\ff25b4c1-642b-43ba-9b74-50bd64f89476.json`，快照 `var\snapshots\campus-lifecycle-test\Aggregation01\2026-12-06T14-52-59-547Z-vlan-1-ff25b4c1-642b-43ba-9b74-50bd64f89476.cfg`（SHA-256 `96d4814166833549772da000d3ad958491b3c541f5d1b6a15d96a8e174c496af`，1600 字节）。
    - **脱敏与 `finally` 还原**：已核验 `var\runtime\vrrp-and-ospf-auth-check.json` 及两份事务日志均不含明文密码；`finally` 逆序清理 OSPF auth、OSPF 99、VRRP 98、Vlanif998、VLAN 998 全部 `verified`（`cleanupErrors: []`），运行态与启动态双回读均确认恢复原有状态且 `save_status.facts.inSync: true`（`currentSha256 === savedSha256 === b732b3a155d6006b76305abf688e6e765fb52deeb3a90e4137545b1033b918bb`）；证据：`var\runtime\vrrp-and-ospf-auth-check.json`。

阶段 15A 当前结果：

- `inspect_device` 新增固定只读视图 `wlan_ap`（`display ap all`）、`wlan_vap`（`display vap all`）和 `wlan_station`（`display station all`），不接受任意 CLI 字符串。
- AP 表格解析返回 AP ID、MAC、名称、组、IP、型号和 State，`onlineCount` 只统计 `nor`；VAP 解析返回 AP、Radio、WLAN/SSID、Status、VLAN 和 BSSID；STA 解析返回 STA MAC、AP Name、Radio、SSID、VLAN 和 IP。
- 三个解析器均兼容华为空表和 `Info` 提示；交换机或路由器不支持 WLAN 命令时由 `CLI_ERROR_PATTERN` 拒绝并返回 `VIEW_UNSUPPORTED`，不会伪报空表。
- AC 型号匹配已核验支持 `AC6005`、`AC6605`，并拒绝不同 AC 型号；隔离拓扑中的 `AC1` 按型号自动解析为 `AC6005`、控制台端口 `2007`。
- 新增 `npm run wlan-diagnostics-check`，使用 `createMcpServerEnvironment` 从 `campus-lifecycle-test` 拓扑自动定位唯一 `^AC\d+` 设备，纯只读执行 version/interfaces/vlans/save_status/wlan_ap/wlan_vap/wlan_station，并将完整脱敏结果和真实 VRP 版本字符串写入 `var\runtime\wlan-diagnostics-check.json`。
- `npm test` **194/194** 全绿；新增脚本通过 `node --check`。

阶段 15A 实机验收结果：

- 验收提交：`45806fc feat: add read-only WLAN diagnostics for Huawei AC`。
- 在 `campus-lifecycle-test` / `AC1`（端口 `2007`）完成纯只读实机验收，全程未执行配置写入或 `save`，`campus` 保持只读未触碰。
- AC 实机型号与版本：`AC6005 V200R007C10SPC300`，VRP `5.160`，属于 V200R007+ 现代模板架构。
- `npm run wlan-diagnostics-check` 成功采集 version/interfaces/vlans/save_status/wlan_ap/wlan_vap/wlan_station，证据已脱敏写入 `var\runtime\wlan-diagnostics-check.json`。

阶段 15B 当前结果：

- 允许 AC 系列使用既有 `create_vlan` 与 `configure_vlanif_ip`，并保持 Access、Trunk、VRRP、STP 等交换机专属变更对 AC 严格拒绝。
- 新增 `configure_capwap_source` 固定 Schema：目标 Vlanif 必须已存在且配置 IPv4，`set` 拒绝覆盖其他源接口，`remove` 要求目标源接口存在；使用 `capwap source interface vlanif <id>`，删除采用 CR-only `undo capwap source interface vlanif <id>` 并兼容两类确认提示。
- 新增 V200R007+ `configure_wlan_service` 固定 Schema：安全、SSID、VAP 与 AP-group 绑定在单个六阶段事务内完成；`radio` 省略时默认 `all`，保留组 `default` 禁止操作，业务 VLAN 必须已存在。
- WLAN 删除与回滚严格先解绑 AP-group 中的 VAP，再按 VAP、SSID、security 模板逆序删除；若变更前存在完整模板，则按原模板和密文精确恢复。
- WLAN WPA2 passphrase 在 `plan_change`、`apply_change`、命令预览、事务日志、运行日志、错误详情和验收证据中统一替换为 `[REDACTED]`。
- `configure_dhcp_pool` 新增可选 `option43IpList`（最多两个合法单播 IPv4），下发 `option 43 sub-option 2 ip-address <ip...>`，运行态与启动态均精确核对；未传该字段时保持原行为。
- 修正 V200R007 模板解析的服务 VLAN 缺失路径：VAP 块不存在时 `serviceVlanId` 现在保持 `null`，不再误解析为 VLAN `0`。
- 新增 `npm run wlan-configuration-check`：从隔离拓扑自动定位唯一 AC，预检 VLAN 996/997、Vlanif996、CAPWAP 源接口和 WLAN 模板均为空；随后通过 MCP 六阶段事务完成 VLAN 996/997、Vlanif996 `198.18.96.1/24`、CAPWAP 源接口和 `mcp_wlan_test`/`mcp_ap_group`/`MCP-TEST-WIFI` WPA2 模板创建；`finally` 按 WLAN -> CAPWAP -> Vlanif -> VLAN 逆序清理、保存并双态回读。证据写入 `var\runtime\wlan-configuration-check.json`，不得包含明文口令。
- `npm test` **206/206** 全绿，新增脚本通过 `node --check`。
- 阶段 15B 实机闭环验收（commit `cc6ec18`，`npm test` **210/210** 全绿）已在隔离测试项目 `campus-lifecycle-test` / `AC1`（`AC6005 V200R007C10SPC300`、端口 `2007`）完成，全程保持 `campus` 只读未触碰，未执行任意 CLI 透传：
  - 运行 `npm run wlan-configuration-check` 退出码 `0`（`ok: true`），前置 VLAN 996/997、Vlanif996、CAPWAP 与 WLAN 模板均完成六阶段事务（全 `succeeded`、`status: "committed"`、`applyStatus: "verified"`）：
    - `managementVlan`（VLAN 996）：`planId` `ab862d7e-77f7-4e13-bf3f-03594c97c2c6`，事务日志 `var\transactions\ab862d7e-77f7-4e13-bf3f-03594c97c2c6.json`。
    - `serviceVlan`（VLAN 997）：`planId` `aabaae1c-70d6-4c22-b3bd-6a9f7da1e6c3`，事务日志 `var\transactions\aabaae1c-70d6-4c22-b3bd-6a9f7da1e6c3.json`。
    - `vlanif`（`Vlanif996` / `198.18.96.1/24`）：`planId` `a96089d6-42c8-49e7-bd0a-7e717b5d04f2`，事务日志 `var\transactions\a96089d6-42c8-49e7-bd0a-7e717b5d04f2.json`。
    - `capwap`（`Vlanif996`）：`planId` `d638e9de-cbd0-408e-97f5-91348094a98c`，事务日志 `var\transactions\d638e9de-cbd0-408e-97f5-91348094a98c.json`。
    - `wlan`（`mcp_wlan_test` / `mcp_ap_group` / `MCP-TEST-WIFI`）：`planId` `03e81f24-5ae3-4e34-ab33-0ddd0658b0b8`，运行态与启动态双回读均确认 `bindingExists: true`（嵌套 `radio 0`/`radio 1` 子块）、`forwardMode: "direct-forward"`、`securityMode: "wpa2-psk-aes"`、`hasCipher: true`；事务日志 `var\transactions\03e81f24-5ae3-4e34-ab33-0ddd0658b0b8.json`，快照 `var\snapshots\campus-lifecycle-test\AC1\2026-12-07T01-18-11-165Z-vlan-997-03e81f24-5ae3-4e34-ab33-0ddd0658b0b8.cfg`（SHA-256 `259d4c649a0dd24ccf62a9b8684b65ed02e6034a685198209d44aa7dd136debd`，3102 字节）。
  - 口令脱敏与 `finally` 还原：已确认返回值、事务日志与 `var\runtime\wlan-configuration-check.json` 均不含明文 `passphrase`（`passphraseRedacted: true`）；`finally` 按 WLAN -> CAPWAP -> Vlanif996 -> VLAN 997 -> VLAN 996 逆序清理全部 `verified`（`cleanupErrors: []`），运行态与启动态双回读干净，`finalSaveStatus.facts.inSync: true` 且 `currentSha256 === savedSha256 === b45179e38d0526d49603ce96de6ab939f41134560bb1f45a0e3b0bd0a3a54bd1`（回到 114 行基线）；证据：`var\runtime\wlan-configuration-check.json`。

阶段 15C 当前结果：

- 新增 AC 专属 `configure_wlan_ap` 固定 Schema 和独立 handler，仅允许 `/^AC\d+/i` 型号，不接受任意 CLI 透传。
- `register` 固定字段为 `apId`、`apMac`、`apName`、`apGroup`；`apId` 限制 `0..8191`，AP 名称与 AP-group 限制为 1..32 位安全 ASCII，保留组 `default` 禁止作为注册目标。MAC 接受华为、冒号和短横线格式，下发前规范化为小写 `xxxx-xxxx-xxxx`，拒绝全零、广播和组播。
- 注册前要求目标 AP-group 已存在于 AC，并在运行态与启动态同时拒绝 AP ID、归一化 MAC 或 AP 名称冲突；移除要求目标 AP 在运行态与启动态均存在且一致，绝不覆盖已有 AP。
- 运行态和启动态均解析 `ap-id <id> type-id ... ap-mac <mac>` 多级缩进块，提取 `ap-name` 与 `ap-group`；缺少 AP-group 时按 `default` 记录。启动态复用 `isSavedConfigurationFileMissing`，区分无启动文件与真实 CLI 错误。
- V200R007 注册命令固定为 `wlan -> ap-id <id> ap-mac <mac> -> ap-name <name> -> ap-group <group> -> quit`；`ap-group` 和 `undo ap-id` 均使用 CR-only 命令并兼容 `[Y/N]` 与 `(y/n)[n]:` 确认。handler 完整接入六阶段事务、`var\transactions` 日志、`var\snapshots` 快照以及 apply/save 失败双回滚。
- 单测覆盖合法/非法 MAC、AP-group 缺失、AP ID/MAC/名称冲突、运行态/启动态不一致、`type-id` 头解析、CR-only 确认、正向与回滚保存、快照中止、apply/save 回滚和事务日志。
- 新增 `npm run wlan-ap-configuration-check`：在 `campus-lifecycle-test` / `AC1` 自动定位 AC，必要时通过受控事务临时创建 VLAN 997 与最小 WLAN/AP-group 前提；使用 AP ID 99、MAC `0200-5e00-0099`、名称 `MCP-TEST-AP99` 完成注册和 `inspect_device(wlan_ap)` 回读。`finally` 按 AP -> WLAN 服务 -> VLAN 逆序清理，保存后核对运行态、启动态与配置摘要；证据写入 `var\runtime\wlan-ap-configuration-check.json`。
- `npm test` **218/218** 全绿；新增验收脚本通过 `node --check`。
- 阶段 15C 实训 1 反馈与实机闭环修复（`61bd3a0`、`f33cf90`、`95c1252`、`f658cc2`）：
  - `61bd3a0`：AC6005 V200R007 `security-profile` 省略显式 `security` 行时，回读稳定归一化为 `securityMode: "open"`。
  - `f33cf90`：增加 `---- More ----`/ANSI CSI/退格清屏终端语义归一化，并按命名块/`#` 边界解析保存态 WLAN 配置。
  - `95c1252`：`sanitizeOspfAuthText`、`sanitizedConsoleError`、`sanitizeOspfAuthValue` 兼容 `undefined` 口令参数。
  - `f658cc2`：AC6005 AP 删除与回滚改用 `undo ap ap-id <id>`（CR-only 并兼容 `[Y/N]` 与 `(y/n)[n]:` 确认）。
- 阶段 15C 实机闭环验收（commit `f658cc2`，`npm test` **238/238** 全绿）已在 `campus-lifecycle-test` / `AC1`（`AC6005 V200R007C10SPC300`、端口 `2007`）完成，`campus` 全程保持只读：
  - 运行 `npm run wlan-ap-configuration-check` 退出码 `0`（`ok: true`），VLAN 997、`mcp_ap_registration_test` 与 `configure_wlan_ap`（`apId: 99`, `0200-5e00-0099`, `MCP-TEST-AP99`, `mcp_ap_group`，`planId` `c003c641-f386-422c-a2b7-e24f37e656c8`）六阶段均 `verified` / `committed`。
  - `finally` 逆序清理全部 `verified`（`errors: []`），`AC1` 恢复 114 行基线且 `inSync: true`（`currentSha256 === savedSha256 === b45179e38d0526d49603ce96de6ab939f41134560bb1f45a0e3b0bd0a3a54bd1`）；证据：`var\runtime\wlan-ap-configuration-check.json`。

阶段 17 当前结果：

- `inspect_device` 新增 `nat` 与 `acl` 固定只读视图。`nat` 合并 `display nat outbound` 与 `display nat server`，返回 outbound/server 条目和计数；`acl` 返回 ACL 编号、类型、规则数与规则列表。两者兼容空表和 `Info` 提示，真实 CLI 错误仍报 `VIEW_UNSUPPORTED`。
- 新增仅限 AR 路由器的 `configure_nat_outbound` 固定 Schema，支持 `set` / `remove`、Easy IP 与 address-group 模式；要求目标接口已存在于 `display ip interface brief`，拒绝覆盖既有接口绑定，移除时精确核对 ACL、模式、address-group 与 `no-pat`。
- NAT outbound 正向会按需补齐基础 ACL 规则或 address-group 地址范围；回滚使用原绑定字段，撤销本次追加到既有 ACL 的规则，且只在本次确实创建 ACL/address-group 时清理，绝不删除变更前已存在的共享对象。
- 新增仅限 AR 路由器的 `configure_nat_server` 固定 Schema，支持 `add` / `remove`、TCP/UDP、`current-interface` 或合法单播全局 IPv4、1..65535 端口；使用精确 `nat server protocol ... global ... inside ...` 与对应 `undo` 命令。
- 两类 NAT 变更均复用 `ConfigurationTransactionRunner` 六阶段事务、`var\transactions` 日志、`var\snapshots` 快照和保存失败双回滚；正向与回滚持久化显式区分 `expectedExists`，运行态/启动态均完成精确回读。
- `get_server_info` 在阶段 17 当时返回 13 个工具、15 个只读视图与 15 类受控写入（阶段 18 起增至 14 个工具）；`plan_change` 描述覆盖全部 15 个 `change.kind`。
- 新增 `npm run nat-configuration-check`：从 `campus-lifecycle-test` 动态定位 `core01` AR2220 的声明控制台端口和可用接口，先只读核验 `nat` / `acl`，再依次完成 NAT server 与 Easy IP NAT outbound 的六阶段事务；`finally` 逆序清理精确 NAT server 条目、接口绑定与本次创建的 ACL，保存并核对双态恢复。证据写入 `var\runtime\nat-configuration-check.json`。
- 阶段 17 实机对齐与通用 Router 修复（`ebd3ffd`、`0aa6f89`）：
  - `ebd3ffd`：在 NAT Server 配置解析与诊断表解析中归一化华为 VRP 知名端口别名（如 `www=80`），`undo` 仍下发数字端口。
  - `0aa6f89`：支持 AR2220 V200R003 多行键值块 `display nat server` 解析、VRP 5.110 单行 `nat address-group <id> <startIp> <endIp>`，并将通用 `Router` 型号严格限定为华为 AR 系列路由器。
- 阶段 17 实机闭环与开源联合验收（commit `0aa6f89`）：
  - 本地 `npm test` 与隔离副本 `<isolated-clone>`（`npm ci && npm run build && npm test`）均 **244/244** 全绿（10 suites，0 失败，0 跳过）。
  - 87 个已跟踪文件敏感信息扫描 0 命中（无个人用户名/路径、无密码/token/私钥、无未跟踪实训脚本）；本地 `config/labs.json` 未被 Git 跟踪，11 个既有未跟踪实训脚本完好。
  - 运行 `npm run nat-configuration-check` 在 `campus-lifecycle-test` / `core01`（`AR2220`，端口 `2004`，`GigabitEthernet0/0/0`）退出码 `0`（`ok: true`）：
    - `configure_nat_server`（`198.18.100.10:18080 -> 198.18.89.10:80`，`planId` `131e28b6-c84b-45a5-8e6c-cbb5b13ad18f`）六阶段全部 `verified` / `committed`，`inspect_device(view="nat")` 准确返回 `serverCount: 1` 与 `serverEntries`；事务日志 `var\transactions\131e28b6-c84b-45a5-8e6c-cbb5b13ad18f.json`，快照 `var\snapshots\campus-lifecycle-test\core01\2026-12-09T05-54-05-625Z-vlan-1-131e28b6-c84b-45a5-8e6c-cbb5b13ad18f.cfg`（SHA-256 `738980b44cc513b4007faca2a27058804064f892aeba3d4b35407c5995f257e3`，815 字节）。
    - `configure_nat_outbound`（Easy IP，`ACL 2999`，`planId` `54514e61-045a-43ff-88e6-b0fe15873288`）六阶段全部 `verified` / `committed`；事务日志 `var\transactions\54514e61-045a-43ff-88e6-b0fe15873288.json`。
    - `finally` 严格逆序清理全部 `verified`（`cleanupErrors: []`），`finalNat`（`outboundCount: 0`, `serverCount: 0`）与 `finalAcl`（`aclCount: 0`）均为空，`finalSaveStatus.inSync: true` 且 `currentSha256 === savedSha256 === 41257e355460fd32cdf7ae7b52d9b95cab7290f1465d6cf48bd94bec821ff0af`（回到 42 行同步基线）；证据：`var\runtime\nat-configuration-check.json`。`campus` 全程保持只读未触碰。

阶段 18 已完成实机只读验收与封版（`3e9abb3`、`a60b38d`、`9041a89`、`79257ca`）：

- 新增第 14 个固定只读 MCP 工具 `ping_endpoint`。Schema 仅接受 `labId`、`device`、单播 `targetIp`、`count`（1..5，默认 4）和 `timeoutMs`（3000..30000，默认 15000）；要求项目开启 `liveRead` 与 `processObservation`。
- `ping_endpoint` 只允许拓扑中 `consolePort === null` 的 `PC`、`Server` 或 `Client` 终端。S/AR/AC/Router 等带 TCP 控制台的网络设备返回 `ENDPOINT_DEVICE_UNSUPPORTED`，并明确提示改用 `ping_device`。
- 端点执行通过已运行的高权限 helper；helper 未运行时保持 `HELPER_UNAVAILABLE`。当前仓库的高权限 helper 实现为 `src/helper-server.ts`（由 `scripts/start-elevated-helper.ps1` 以管理员启动），helper 协议新增白名单 `endpoint_ping`，仅接收 `{ deviceTitle, targetIp, count, timeoutMs }`，不接受任意命令行字符串；固定命令 worker 为 `scripts/endpoint-ping.ps1`。
- helper 仅匹配 `eNSP_Client` / `eNSP_PCServer` / `eNSP_PCClient` 进程所属、标题与拓扑设备名完全相同的可见顶层窗口；窗口不存在返回 `ENDPOINT_WINDOW_NOT_FOUND`。存在窗口但无命令行控件（例如仅配置面板）返回 `ENDPOINT_CONSOLE_UNSUPPORTED`。
- helper 在存在 `SysTabControl32` 时安全使用 `GetClientRect` 切页（避免跨进程 `TCM_GETITEMRECT` 裸指针），枚举可见 `RichEdit20A` / `RichEdit20W` / `RICHEDIT50W` 并优先 `ControlId 1084`、回退面积最大控件；记录发送前快照，使用纯 `WM_CHAR` 逐字符（10ms 间隔）+ `WM_KEYDOWN/WM_CHAR/WM_KEYUP` 回车提交固定 `ping` 命令（避免 `EM_REPLACESEL` 绕过 eNSP 输入缓冲区），轮询增量直到统计信息与 `PC>` 提示符出现、典型错误出现或达到 `timeoutMs`。`scripts/endpoint-ping.ps1` 全文保持 100% ASCII（中文统计/错误正则采用 `.NET` Unicode 转义），兼容 Windows PowerShell 5.1 / CP936。
- 新增 `parseEndpointPingOutput`：结构化返回 `reachable`、`transmitted`、`received`、`lossPercent`、`minRttMs`、`avgRttMs`、`maxRttMs` 与 `rawExcerpt`；兼容 `4 packet(s) transmitted / received`、`Sent/Received/Lost` 和典型中文统计格式。100% 丢包返回 `reachable: false`，未配 IP/Invalid 等输出返回结构化 `ENDPOINT_PING_FAILED`。
- `get_server_info` 在阶段 18 当时返回 14 个工具、15 个只读视图与 15 类受控写入。
- 阶段 18 实机与开源验收（commit `79257ca`）：
  - 本地 `npm test` 与隔离副本 `<isolated-clone>`（`npm ci && npm run build && npm test`）均 **262/262** 全绿（12 suites，0 失败，0 跳过）。
  - 92 个已跟踪文件敏感信息扫描 0 命中；本地 `config/labs.json` 未被 Git 跟踪，11 个既有未跟踪实训脚本完好。
  - 在 `campus-lifecycle-test` / `PC1`（`targetIp: "198.18.88.1"`，经管理员 helper）执行 `npm run endpoint-ping-check` 退出码 `0`：`pingCompleted: true`、`window: { title: "PC1", controlId: 1084, tabSelected: false }`、`elapsedMs: 5067`、真实回显 `5 packet(s) transmitted / 0 packet(s) received / 100.00% packet loss`，结构化返回 `reachable: false`、`transmitted: 5`、`received: 0`、`lossPercent: 100`、`failure: null`；证据写入 `var\runtime\endpoint-ping-check.json`。`campus` 全程保持只读未触碰。

阶段 19 已完成实机闭环验收与封版：

- 彻底移除 WAN zone-filter 草稿：删除独立 handler，并清理 MCP Schema、配置协调层、事务契约、控制台接口、Fake 测试和公开能力清单。通用 Router 上该实现未证明能拦截 Ping，且回滚存在 zone 依赖顺序风险，因此不进入当前发布面。
- 新增 AR/通用 `Router` 专属 `configure_interface_ip` 固定 Schema。接口名仅接受完整的物理接口形式，IPv4 必须为 `/1..30` 单播主机地址；拓扑型号先按 AR 或通用 `Router` 准入，控制台再通过 VRP 版本复核为华为 AR，S 系列、AC、PC/Server 均被拒绝。
- `configure_interface_ip` 在规划时同时读取目标物理接口运行态、启动态和 `display ip interface brief` 地址集合；要求物理接口存在、运行态与启动态均无地址，拒绝重复地址及与现有接口网段重叠。完整接入六阶段事务、一次性计划、快照、事务日志、运行态/启动态回读以及 apply/save 失败双回滚。
- 物理接口配置解析统一处理缩进 `#`、`---- More ----`、ANSI 清屏残余和 `return`，避免已生效地址漏判；启动配置缺少无地址物理接口块时按 addressless 处理，不把正常缺块误判为运行态/启动态不一致。
- OSPF 配置解析严格限定 `ospf -> area` 上下文；`user-interface` 或普通接口块中的 `authentication-mode password/md5` 不再被误判为 OSPF 区域认证，也不会触发错误的 CLI 拒绝。
- 通用 `Router` 型号仅在 `display version` 证明为 Huawei VRP 时放行，并显式排除 S/AC 型号、Routing Switch 和 Wireless Access Controller；AR 明确型号继续按精确型号匹配。
- `endpoint-ping.ps1` 改用 eNSP 原生 `ping <targetIp>`，不传 Windows 风格 `-n`；进程查找兼容 `eNSP_Client`、`eNSP_PCServer` 与 `eNSP_PCClient`，优先命中 PC Simulator 控件 `1084`（避免误选串口控件 `1154`）、激活顶层窗口并容忍 `WM_CHAR` 未即时回显到 RichEdit 的场景，按设备实际回显统计 transmitted/received/loss/RTT，文件保持 100% ASCII。
- 阶段 19 当时能力矩阵为 14 个工具、15 个只读视图与 16 类受控写入（含 `configure_interface_ip`，不含 `configure_wan_zone_filter`）；README 已同步 `configure_interface_ip`、通用 Router 和 eNSP 终端 Ping 边界。
- 阶段 19 独立验收与实机闭环结论：
  - 本地 `npm test` 与隔离副本 `<isolated-clone>`（`npm ci && npm run build && npm test`）均 **276/276** 全绿（12 suites，0 失败、0 跳过）；93 个受控文件敏感信息扫描与 `configure_wan_zone_filter` 残留扫描均 0 命中，14 个拟提交文件全部为 CRLF、`endpoint-ping.ps1` 纯 ASCII，本地 `config/labs.json` 与 11 个既有未跟踪实训脚本完好且未暂存。
  - `configure_interface_ip` 实机闭环（`campus-lifecycle-test` / `core01` `AR2220`，`GigabitEthernet0/0/0` `198.18.99.1/24`，`planId` `63d003a5-3ca1-41fa-9ae4-ca1e9b94dfeb`）：六阶段事务全部 `succeeded` / `committed` / `verified`，运行态与启动态双回读一致（事务日志 `var\transactions\63d003a5-3ca1-41fa-9ae4-ca1e9b94dfeb.json`，快照 `var\snapshots\campus-lifecycle-test\core01\2026-12-14T06-58-16-030Z-vlan-1-63d003a5-3ca1-41fa-9ae4-ca1e9b94dfeb.cfg`，815 字节）；负向拒绝同接口重复、跨接口重叠网段（`CHANGE_PRECONDITION_FAILED`）及 `SwitchA`（S5700）、`AC1`（AC6005）、`PC1`（`CONFIGURATION_NOT_SAFE`）；随后通过 `rollbackInterfaceIp` + `persistInterfaceIp` 恢复洁净（`verified`），`finalSaveStatus.inSync: true` 且 `currentSha256 === savedSha256 === 41257e355460fd32cdf7ae7b52d9b95cab7290f1465d6cf48bd94bec821ff0af`（回到 42 行同步基线）。
  - `endpoint-ping` 实机复测（`campus-lifecycle-test` / `PC1 -> 198.18.88.1`，经管理员 helper）：`npm run endpoint-ping-check` 退出码 `0`，`window: { title: "PC1", controlId: 1084, tabSelected: false }`、`pingCompleted: true`、`elapsedMs: 5044`、`transmitted: 5`、`received: 0`、`lossPercent: 100`、`reachable: false`、`failure: null`；证据写入 `var\runtime\endpoint-ping-check.json`。`campus` 全程保持只读未触碰。

阶段 20 当前结果：

- 新增第 15 个 MCP 工具 `save_device_config`，仅接受 `labId` 与拓扑设备 ID，复用控制台身份/型号/运行态检查；支持 S5700、AR2220/通用 Router 和 AC6005/AC6605，拒绝 PC/Server。保存前读取 `save_status`，若已同步则 `attempts: 0`；否则执行固定 `save` 交互并返回前后摘要。
- `save` 对 `Error: System is busy` 使用默认最多 4 次重试、2 秒起步的指数退避（单次最大 8 秒、总重试窗口 45 秒），错误详情保留 `attempts`、`systemBusy`、退避参数和运行状态。
- `apply_change` 新增可选 `persistPolicy: "save_or_rollback" | "apply_without_save"`，默认严格保持 save-or-rollback；`apply_without_save` 完成运行态 readback 后跳过 save/final_verify，保留快照和事务日志，返回 `saved: false`、`inSync: false`、`suggestedSave`。
- AC6005/AC6605 物理接口已开放 `assign_access_vlan` 与 `allow_trunk_vlans`；新增 `configure_port_isolation`，固定下发 `port-isolate enable group <1..64>`，包含六阶段事务、快照、运行/启动双态回读、双态回滚及幂等拒绝。
- 新增 `switchport` 只读视图，允许 S/AC 设备，合并 `display port vlan` 和当前配置块，返回 `interfaceName`、`linkType`、`pvid`、`allowVlans`、`allowsAll`、`tagged`、`untagged`；配置正文不返回。
- `get_server_info` 同步为 **15 tools / 16 inspectViews / 17 supportedChangeKinds**；README 与功能矩阵已更新。
- 阶段 20 独立验收与实机闭环结论：
  - 本地 `npm test` 与隔离副本（`npm ci && npm run build && npm test`）均 **284/284** 全绿（12 suites，0 失败、0 跳过）；94 个受控文件敏感信息扫描 0 命中，14 个拟提交文件全部为 CRLF、`git diff --check` 通过，本地 `config/labs.json` 与 11 个既有未跟踪实训脚本完好且未暂存。
  - stdio `get_server_info` 实调确认 **15 tools / 16 inspectViews / 17 supportedChangeKinds**，包含 `save_device_config`、`switchport`、`configure_port_isolation`。
  - `inspect_device(view="switchport")` 在 `AC1`（8 个物理口，均为 `hybrid`、`pvid: 1`、`allowVlans: [1]`）与 `SwitchA`（24 个物理口，均为 `hybrid`、`pvid: 1`、`allowVlans: [1]`）读回与设备 `display port vlan` 一致。
  - `save_device_config` 实测：`SwitchA` 从 `inSync: false`（80/0 行）保存同步至 `inSync: true`（80/80 行，`status: "verified"`、`attempts: 1`）；`core01`（42 行）与 `AC1`（114 行）均返回 `status: "verified"`（`attempts: 0`）；`PC1` 返回结构化拒绝 `CONFIGURATION_NOT_SAFE`。
  - `apply_without_save` 实测（`AC1` VLAN 997，`planId` `0b80a286-ad04-434d-9ef5-6f1fdf245833`）：`status: "verified"`、`saved: false`、`midInSync: false`、快照与事务日志落盘并返回 `suggestedSave`；随后经 `save_device_config` 同步（`inSync: true`），再经 `rollbackVlan` + `persistVlan` 清理还原。
  - `AC1` 物理口 VLAN（`GigabitEthernet0/0/1`）：`AC1`（`AC6005`）通过型号准入与 `display port vlan` 回读（当前为 `hybrid` 模式，按前置条件返回 `CONFIGURATION_NOT_SAFE` 拒绝非 access/trunk 模式）；`core01`（`AR2220`）与 `PC1`（`PC`）均在型号层被拒绝（`CONFIGURATION_NOT_SAFE`）。
  - `configure_port_isolation` 实测（`SwitchA` `GigabitEthernet0/0/24` `groupId: 1`，`planId` `66a7b36a-15e1-461e-8628-7f831978f1d9`）：六阶段事务全部 `succeeded` / `committed` / `verified`，运行态与启动态双回读 `{ enabled: true, groupId: 1 }`（事务日志 `var\transactions\66a7b36a-15e1-461e-8628-7f831978f1d9.json`，快照 `var\snapshots\campus-lifecycle-test\SwitchA\2026-12-14T09-18-07-328Z-vlan-1-66a7b36a-15e1-461e-8628-7f831978f1d9.cfg`）；随后 `rollbackPortIsolation` + `persistPortIsolation` 均 `verified`。
  - 终态 `save_status`：`AC1`（`inSync: true`、114 行、`b45179e38d0526d49603ce96de6ab939f41134560bb1f45a0e3b0bd0a3a54bd1`）、`SwitchA`（`inSync: true`、80 行、`b732b3a155d6006b76305abf688e6e765fb52deeb3a90e4137545b1033b918bb`）、`core01`（`inSync: true`、42 行、`41257e355460fd32cdf7ae7b52d9b95cab7290f1465d6cf48bd94bec821ff0af`）。`campus` 全程保持只读未触碰。

阶段 21 当前结果：

- 新增 `configure_acl_rule`（基本 ACL 2000..2999 / 高级 ACL 3000..3999）与 AR2220 专属 `configure_interface_traffic_filter`（`supportedChangeKinds` 17 -> 19）；新增脱敏分段只读视图 `configuration`（`inspectViews` 16 -> 17）；`ping_device` 新增 `perPacketTimeoutMs` 与 `commandTimeoutMs` 并保留 `timeoutMs` 向后兼容；`aclAddressInput` 修复真实 MCP 二次 strict parse 幂等。
- 阶段 21 独立验收与实机闭环结论：
  - 本地 `npm test` 与隔离副本（`npm ci && npm run build && npm test`）均 **297/297** 全绿（12 suites，0 失败、0 跳过）；96 个受控文件敏感信息扫描 0 命中，14 个拟提交文件全 CRLF、`git diff --check` 通过，本地 `config/labs.json` 与 11 个既有未跟踪实训脚本完好未暂存。
  - stdio `get_server_info` 实调确认 **15 tools / 17 inspectViews / 19 supportedChangeKinds**（包含 `configuration`、`configure_acl_rule`、`configure_interface_traffic_filter`）。
  - `core01` `inspect_device(view="configuration")`（摘要及 `nat`/`acl`/`interface` 分节）均返回 `kind: "configuration"` 且无原文凭据。
  - `core01`（`AR2220`）ACL + `traffic-filter` 实机闭环：负向拒绝未建 ACL 3000 绑定及 `SwitchA`/`AC1`/`PC1` 绑定（`CONFIGURATION_NOT_SAFE`）；经真实 stdio MCP 正向创建 ACL 3000 规则 5（`any`，`planId` `f78a7f3a-504e-4379-ac6b-63676d5ad10c`）与规则 10（`198.18.88.0/24`，`planId` `aa3a9293-5786-470d-b5ad-2f5494c5e839`），再绑定 `GigabitEthernet0/0/0` `inbound` ACL 3000（`planId` `a2271263-721c-4ade-a815-d98f2fd580ef`），全部 `committed` / `verified`，`inspect_device(view="acl")` 与 `readTrafficFilter` / `readSavedTrafficFilter`（`aclNumber: 3000`）双态一致；逆序清理（`rollbackTrafficFilter` + `persistTrafficFilter` -> `rollbackAclRule` + `persistAclRule`）全部 `verified`。
  - `SwitchA`（`S5700`）基本 ACL 2000 规则 5 正向闭环（`planId` `68d9b4c5-f71d-474c-bc22-2fa12bffeac5`）`committed` / `verified`，随后 `rollbackAclRule` + `persistAclRule` 清理 `verified`。
  - `ping_device` 超时语义实测（`core01` `198.18.88.1`、`perPacketTimeoutMs: 500`、`commandTimeoutMs: 10000`）：实际下发 `ping -c 2 -t 500 198.18.88.1` 并返回对应超数字段。
  - 终态 `save_status`：`core01`（`inSync: true`、42 行、`41257e355460fd32cdf7ae7b52d9b95cab7290f1465d6cf48bd94bec821ff0af`）、`SwitchA`（`inSync: true`、80 行、`b732b3a155d6006b76305abf688e6e765fb52deeb3a90e4137545b1033b918bb`）、`AC1`（`inSync: true`、114 行、`b45179e38d0526d49603ce96de6ab939f41134560bb1f45a0e3b0bd0a3a54bd1`）。`campus` 全程保持只读未触碰。

阶段 22 当前结果（已验收封版）：

- 新增统一路径解析模块 `src/lab-paths.ts`。`root` 相对 `labs.json` 所在目录解析，`topologyPath` 相对归一化 `root` 解析；生命周期脚本相对路径依次按 `lab.root`、MCP 服务根目录、其父工作区目录和 `labs.json` 所在目录确定性查找，并拒绝所有基准之外的目标。解析结果不依赖 MCP 进程当前工作目录。
- `list_labs` 现在返回解析后的绝对 `topologyPath`、原始配置值、存在性，以及 `openScript` / `startAllScript` 的 `resolvedPath`、`base`、`exists`、`isFile`、`withinAllowedRoot` 和结构化错误状态；可选源拓扑路径也单独展示。
- 配置 schema 新增可选 `sourceTopologyPath`，相对 `root` 或绝对路径均可。每次读取 MCP 拓扑副本时计算源/副本 SHA-256；源文件缺失、不可读、超过限制、读取中变化或哈希不一致时返回 `TOPOLOGY_COPY_STALE`，包含两侧路径、哈希、原因和人工同步指引，绝不自动改写 `.topo`。
- `get_runtime` 新增拓扑 SHA-256、声明控制台监听状态、每设备 `consolePortReady`、`ready`、`liveModel` / `topologyModel` / `modelComparison`、MAC/sysname 待验证标记和聚合 readiness。仅凭进程/监听证据不会伪报设备身份已验证。
- `verify_console_mapping` 新增 `liveModel` vs `topologyModel` 的 `matched | model_drift | unverified`、`macComparison`、逐设备 readiness、拓扑哈希 + 监听端口 + 实机 MAC/sysname 联合证据和项目身份摘要。型号或 MAC 漂移返回 `DEVICE_IDENTITY_MISMATCH` 语义及两侧值、型号差异和人工核对指引。
- 配置写事务的身份评估同步输出拓扑/实机型号、`modelComparison`、`macComparison`、拓扑/实机 system MAC、sysname、ESN 与 `.topo` 人工核对指引；型号漂移和 MAC 漂移均在设备写入前拒绝。
- 高权限 helper 启动脚本修正相对 `-ConfigPath` 与 token 路径基准，统一相对 MCP 服务根目录解析，避免由启动终端 CWD 决定配置位置。
- README、`config/labs.example.json` 和能力描述已同步路径解析、副本漂移、身份联合校验及不自动修改拓扑的边界。阶段 22 不改变工具/视图/变更类型数量，仍为 **15 tools / 17 inspectViews / 19 supportedChangeKinds**。
- 本地最终验证：`npm run build` 通过；`npm test` **309/309** 全绿（12 suites，0 失败，0 跳过）。
- 阶段 22 独立验收结论：
  - 离线与隔离复核：本地 `npm test` 与隔离副本（`npm ci && npm run build && npm test`）均 **309/309** 全绿（12 suites，0 失败、0 跳过）；20 个拟提交文件全 UTF-8 无 BOM CRLF、`git diff --check` 通过，97 个受控文件敏感信息扫描 0 命中，本地 `config/labs.json` 与 11 个既有未跟踪实训脚本完好未暂存。
  - stdio `get_server_info`：**15 tools / 17 inspectViews / 19 supportedChangeKinds**。
  - 跨 CWD `list_labs`：从 `<MCP_SERVER_ROOT>` 与 `C:\Windows\Temp` 分别通过 stdio MCP 调用结果完全一致，返回绝对 `topologyPath`（`<LAB_ROOT>\lifecycle-test\campus-network-test.topo`）及 lifecycle 脚本路径信息，不受进程 CWD 影响。
  - `get_runtime`（`campus-lifecycle-test`）：返回 `topologySha256`（`d63edc4a585662700697dada961f303c5481e1b49fe4262121c8c9f271629fc5`）、`devices.declaredConsolePorts`（`2000`..`2011`）、`identityEvidence.liveMacAndSysnameRequireVerifyConsoleMapping: true`，且 `projectIdentity` 保持 `"unverified"`，不凭进程/监听伪报身份已验证。
  - `verify_console_mapping`（`campus-lifecycle-test`）：`core01`（`AR2220`）、`AC1`（`AC6005-8-PWR`）、`SwitchA`（`S5700-28C-HI`）均返回 `modelComparison: "matched"`、`macComparison: "matched"`、`identity: "fingerprint_verified"`、`readiness: "ready"` 与联合 `identityEvidence`；`AP1`/`AP2` 返回 `model_verified`；`drifted: []`、`offline: []`、`unverified: []`。
  - `sourceTopologyPath` 漂移检测（隔离临时目录）：哈希一致时正常返回拓扑，篡改源 `.topo` 或删除源 `.topo` 均只读返回 `TOPOLOGY_COPY_STALE`，且副本 `.topo` SHA-256 全程未发生任何修改。`campus` 全程保持只读未触碰。

阶段 23 当前结果（已验收封版）：

- helper 动作白名单新增 `health`、`endpoint_inspect`、`endpoint_configure_ipv4`、`endpoint_connect_wlan`；helper 响应现在校验协议版本、requestId、成功/错误结构。health 返回 integrity、interactive desktop、named-pipe/TCP 监听状态、observer session、GUI Bridge 版本与能力。
- 每次 PC/STA GUI 请求都按 `eNSP_Client` / `eNSP_PCServer` / `eNSP_PCClient` 进程 ID 和精确设备标题重新枚举顶层窗口，不使用跨请求 HWND 缓存。隐藏或最小化窗口通过固定 `ShowWindow` 恢复；不可见、交互桌面不一致或控件缺失均返回结构化错误。
- 新增第 16 个工具 `inspect_endpoint`：对已打开 PC/Server/Client/STA 读取固定 IPv4 控件。PC Simulator 已验证控件 `1004` IPv4、`1005` 掩码、`1006` 网关、`1007` MAC、`1087/1088` DNS、`1001/1086` 静态/DHCP、`1026` Apply；STA 额外返回仅在 SSID 列表与连接控件可验证时的 WLAN 状态。
- 新增第 17 个工具 `configure_endpoint_ipv4`：仅对开启 `configuration` 的项目开放；支持 DHCP 或结构化静态 IPv4/Mask/Gateway/DNS。所有 IPv4、连续掩码、同网段网关校验在 MCP Schema 和 worker 双重执行；修改前验证全套控件，修改后精确回读，失败时按 before 快照尝试回滚并报告 `verified` / `not_possible` / `failed`。
- 新增第 18 个工具 `connect_sta_wlan`：仅允许 STA。worker 必须通过 UIA 精确选择 SSID、识别 Connect/密码对话框并观察到 `Connected` 后才报告成功；若控件契约不完整返回 `ENDPOINT_WLAN_UNSUPPORTED`。已连接其他 SSID 时拒绝自动切换。WPA2-PSK 口令仅通过认证 helper 的 stdin 传递，结果、错误、日志和详情统一 `[REDACTED]`。
- 新增 `scripts/endpoint-control.ps1`，保持 100% ASCII、CRLF、无鼠标坐标：不使用 `SetCursorPos`、`mouse_event`、`Invoke-Expression`、`Start-Process` 或任意 CLI 透传。`scripts/helper-ping.mjs` 继续使用兼容的 `ping` 动作；新版 helper 会返回扩展 health 字段。
- 能力矩阵更新为 **18 tools / 17 inspectViews / 19 supportedChangeKinds**；`get_server_info` 额外返回 `helperProtocolVersion: 1` 与 `endpointKinds: ["PC", "Server", "Client", "STA"]`。
- 本地验证：`npm run build` 通过；`npm test` **318/318** 全绿（12 suites，0 失败，0 跳过）。新增脚本通过 Windows PowerShell 5.1 parser，所有新增/修改 PowerShell 脚本为纯 ASCII。
- 当前在线 `PC1` 的真实 worker 只读验证：状态 `ok`，窗口进程 `eNSP_Client`，自动从最小化恢复；读取 `mode: static`、IP `10.1.2.1`、Mask `255.255.255.128`、Gateway `10.1.2.126`、MAC `54-89-98-10-00-10`、DNS1 `8.8.8.8`。相同配置幂等调用返回 `changed: false`、`applyClicked: false`。
- 阶段 23 独立验收结论：
  - 离线与隔离复核：本地 `npm test` 与隔离副本（`npm ci && npm run build && npm test`）均 **318/318** 全绿（12 suites，0 失败、0 跳过）；15 个拟提交文件全 UTF-8 无 BOM CRLF、`git diff --check` 通过；`scripts/endpoint-control.ps1` / `endpoint-ping.ps1` / `start-elevated-helper.ps1` 均 100% 纯 ASCII 且通过 PS 5.1 AST 语法检查，无 `SetCursorPos`/`mouse_event`/`Invoke-Expression`/`Start-Process`；98 个受控文件敏感信息扫描 0 命中，本地 `config/labs.json` 与 11 个既有未跟踪实训脚本完好未暂存。
  - stdio `get_server_info`：**18 tools / 17 inspectViews / 19 supportedChangeKinds**，`helperProtocolVersion: 1`，`endpointKinds: ["PC", "Server", "Client", "STA"]`。
  - 新版管理员 helper（PID `34152`，`127.0.0.1:65521` LISTENING）：`npm run helper:ping` 返回 `protocolVersion: 1`、`listening: { namedPipe: true, tcpLoopback: true }`、`guiBridge: { supported: true, version: 1, perRequestWindowEnumeration: true, credentialRedaction: true }`。
  - `campus-lifecycle-test` / `PC1` 实机闭环：
    - `inspect_endpoint`：无跨请求句柄缓存，支持隐藏窗口恢复（`visibleBefore: false` -> `restored: true`、`visibleAfterRestore: true`），读取 `mode: "static"`、`ipAddress: "10.1.2.1"`、`subnetMask: "255.255.255.128"`、`gateway: "10.1.2.126"`、`macAddress: "54-89-98-10-00-10"`。
    - 同值 `configure_endpoint_ipv4` 幂等：`changed: false`、`applyClicked: false`。
    - 可逆静态 IPv4 切换：`10.1.2.1` -> `10.1.2.3`（`changed: true`、`applyClicked: true`、`after.ipAddress: "10.1.2.3"`）-> 立即切回 `10.1.2.1`（`changed: true`、`after.ipAddress: "10.1.2.1"`），随后再次 `inspect_endpoint` 确认完全还原至 `10.1.2.1` / `255.255.255.128` / `10.1.2.126`。
  - `STA1` 安全边界验证：`inspect_endpoint(STA1)` 成功；`connect_sta_wlan(STA1, "Stage23Test", "wpa2-psk", ...)` 返回结构化 `ENDPOINT_WLAN_UNSUPPORTED`（`passwordInput: false`），响应与错误中无任何口令泄露。`campus` 全程保持只读未触碰。

阶段 24 当前结果（已验收本地封版）：

- 事务状态机、WAL 补偿与并发规划修复：
  - `src/configuration.ts`：新增 `#planning` 互斥锁防止并发 `planChange` 的 TOCTOU 竞态。
  - `src/configuration-transaction-runner.ts`：收窄 `final_verify` `try/catch` 防止二次补偿；非 `running` 终态 journal 写入增加单次幂等文件重试与 `CONFIGURATION_JOURNAL_FAILED` 透传字段；外层 `catch` 增加终态保护与按 stage 精确补偿。
  - `test/configuration.test.ts`：新增 9 个并发规划与事务 WAL/补偿回归测试。
- 阶段 24 独立验收结论：
  - 本地 `npm test` 与隔离副本（`npm ci && npm run build && npm test`）均 **327/327** 全绿（12 suites，0 失败、0 跳过）。
  - 3 个修复文件全 UTF-8 无 BOM CRLF、`git diff --check` 通过；98 个受控文件敏感信息与本机/外部路径扫描 0 命中；本地 `config/labs.json` 与 11 个既有未跟踪实训脚本完好未暂存。`campus` 全程保持只读未触碰。

阶段 25 当前结果（已联合验收本地封版）：

- ACL 目的端口与主机通配符归一化：
  - `configure_acl_rule` 增加可选 `destinationPort`（1..65535，仅允许 `tcp`/`udp`）；MCP Schema、规划、命令生成、running/startup 双态回读、幂等匹配、删除与保存失败回滚均使用同一字段。
  - AR2220 回显中的常见 VRP 知名端口名复用既有端口归一化表，覆盖 `www`/`http`、`ftp`/`ftp-data`、`ssh`、`telnet`、`smtp`、`dns`/`domain`、`tftp`、`pop3`、`ntp`、`snmp`/`snmptrap`、`bgp`、`https`、`syslog`；数字端口与别名均按数值参与比较，恢复既有规则时保留原始回显文本。
  - ACL 源/目的地址比较将 `/32` 主机通配符 `0` 与 `0.0.0.0` 归一化为等价形式，避免 AR2220 运行态/启动态回读误判。
- `inspect_device(view="acl")` 的 `parseAclTable` 现在同时解析 Basic ACL 与 Advanced ACL 摘要块，兼容混合输出与 `Acl's step is 5` 行；返回声明规则数以及逐条规则的协议、源/目的地址、ICMP 类型和 TCP/UDP 目的端口。
- 回归覆盖：真实 stdio MCP 的 `destinationPort` 二次 strict parse、TCP/UDP 正反向、非法协议/范围拒绝、常见端口别名、`/32` 两种通配符形式、Basic+Advanced 混合 `display acl all`、删除与保存失败回滚。
- 本地验证：`npm run build` 通过；`npm test` **332/332** 全绿（12 suites，0 失败，0 跳过）。改动文件保持 UTF-8 无 BOM CRLF、`git diff --check` 通过，敏感信息与本机/外部路径扫描 0 命中；本地 `config/labs.json`、原有 11 个未跟踪实训脚本及实战临时文件均未触碰、未暂存。本阶段未触碰 `campus`，未 commit、未 push。

阶段 26 当前结果（已联合验收本地封版）：

- `helper-protocol.ts` 新增固定动作 `endpoint_server_service`、`endpoint_client_request` 与 `endpoint_read_logs`。Server 服务动作只接受 `server + http|ftp + start|stop`；Client 请求严格区分 HTTP URL/路径与 FTP `login|list|get`，拒绝混合字段和任意 `command`；日志动作仅接受 `server|client` 角色。`helper-client.ts` 为三类动作分别放宽等待预算，`helper-server.ts` 保留高权限与交互桌面校验并映射结构化错误。
- `control_server_service` 仅接受拓扑模型精确为 `Server` 的设备，要求项目开启 `configuration`；`run_client_request` 仅接受精确 `Client` 且同样受配置能力门禁；`read_endpoint_logs` 仅接受 `Server` / `Client`，属于只读能力，不要求 `configuration`。三者均保持 `consolePort === null`，S/AR/AC/Router 与 PC 支持范围外的目标返回 `ENDPOINT_DEVICE_UNSUPPORTED`。
- 新增 `scripts/endpoint-services.ps1`：每次请求都按 `eNSP_Client` / `eNSP_PCServer` / `eNSP_PCClient` 与精确标题重新枚举窗口，隐藏或最小化窗口仅通过 `ShowWindow` 恢复。中文版 Server 的“服务器信息 / 日志信息”和 Client 的“客户端信息”页先通过 UIA `SelectionItemPattern` 或真实 `SysTabControl32` 控件消息切换，再通过 `ListBox (163)` / 真实 ControlId 选择 `HttpServer` / `FtpServer` / `HttpClient` / `FtpClient`；不使用已失效的 `TCM_SETCURSEL`、前台鼠标 API、跨进程裸指针、任意 CLI 或绝对屏幕坐标。字段通过 UIA `ValuePattern` 或真实控件的 `WM_SETTEXT` 写入，固定按钮通过 `InvokePattern` 或 `BM_CLICK` 触发。
- Server 服务仅在读到目标 `running` / `stopped` 状态后返回成功，否则返回 `ENDPOINT_GUI_UNSUPPORTED` 或 `ENDPOINT_SERVICE_FAILED`。Client HTTP 支持 `http://` URL 或 `host` + 绝对路径，FTP 支持 `login` / `list` / `get`，执行后必须观察到实际输出增量或明确成功/失败标记；输出区或固定按钮无法验证时返回结构化失败，不伪造成功。
- FTP 口令只经已完成本地认证的 helper 请求和 worker stdin 传递。worker 返回 `credentials.password: "[REDACTED]"`，TypeScript 在结果解析前递归替换 stdout JSON 中所有字符串；错误与超时摘要同样替换。`read_endpoint_logs` 只返回最近 200 条非空行，并脱敏 `password`、`passwd`、`pwd`、`secret`、`token`、`Authorization` 与 FTP URL userinfo。
- 联合实机验收暴露中文设备名（如 `FTP服务器`）在 Windows PowerShell 5.1 的 CP936 stdin 上乱码，并因服务 worker 的默认结果对象是 `read_logs` 而产生契约错位。现 Node 将所有控制/服务 worker JSON 编码为纯 ASCII Base64-UTF8；PowerShell 显式设置 UTF-8 无 BOM 输入输出并用 `FromBase64String + UTF8.GetString` 解码。三个 worker 入口均通过 `ValidateSet` 与独立 `-Action` 参数在解析前确定返回结构，解码后 action 必须与参数精确一致，未知或错配动作不会 fallback；`endpoint-ping.ps1` 继续使用 Unicode 环境变量并关闭未使用的 stdin。真实 PowerShell 子进程回归覆盖中文标题及全部七个 worker 动作路径。
- 能力矩阵更新为 **21 tools / 17 inspectViews / 19 supportedChangeKinds**；`get_server_info` 自动返回新增工具名，并新增 `endpointCapabilities` 描述 Server 服务、Client 请求和日志读取边界。升级源码后必须重启管理员 helper，旧进程不会加载三个新动作。
- 本地验证：`npm run build` 通过；`npm test` **344/344** 全绿（12 suites，0 失败，0 跳过）。新增脚本保持 100% ASCII、UTF-8 无 BOM CRLF，并通过 Windows PowerShell 5.1 AST 语法检查；未触碰本地 `config/labs.json`、原有 11 个未跟踪实训脚本及实战临时文件，未触碰 `campus`，未 commit、未 push。
- 阶段 25 + 阶段 26 联合独立验收结论：
  - 离线与隔离复核：本地 `npm test` 与隔离副本（`npm ci && npm run build && npm test`）均 **344/344** 全绿（12 suites，0 失败、0 跳过）；22 个拟提交文件全 UTF-8 无 BOM CRLF、`git diff --check` 通过；`endpoint-control.ps1` / `endpoint-ping.ps1` / `endpoint-services.ps1` 均 100% 纯 ASCII 且通过 PS 5.1 AST 语法检查；100 个受控文件敏感信息扫描 0 命中；本地 `config/labs.json`、原有 11 个实训脚本及 3 个未跟踪临时文件完好未暂存。
  - stdio `get_server_info`：**21 tools / 17 inspectViews / 19 supportedChangeKinds**、`helperProtocolVersion: 1`、`endpointKinds: ["PC", "Server", "Client", "STA"]`、`endpointCapabilities` 完整暴露。
  - 阶段 25 实机闭环（`campus-lifecycle-test` / `core01` `AR2220`）：
    - 负向拒绝：basic ACL / `ip` / `icmp` 携带 `destinationPort` 以及端口 `0` / `65536` 均被拒绝；重复添加 rule 5 返回 `CHANGE_PRECONDITION_FAILED`。
    - 正向 ACL 3015 四条规则（TCP 21 `/32` `planId` `304f4ec6-6fd1-409a-969f-1391decd9235`、TCP 80 `63ccdf3a-4d0f-476a-b344-4f267e8c1423`、UDP 53 `1220790c-885a-41c4-aac5-67d47d47628ed11`、ICMP `echo` `f0d910f6-fabd-496e-9049-417afdc2793b`）全部 `committed` / `verified`，无 `CONFIGURATION_SAVE_VERIFY_FAILED`；`inspect_device(view="acl")` 准确返回 `aclCount: 1`、`type: "advanced"`、`ruleCount: 4` 与逐条规则（含 `ftp`/`www`/`dns`、`sourceWildcard: "0"`）。
    - 逆序 `rollbackAclRule` + `persistAclRule` 全部 `verified`，复测前核对 `core01` 仍保持 42 行同步基线（`inSync: true`，`41257e355460fd32cdf7ae7b52d9b95cab7290f1465d6cf48bd94bec821ff0af`）。
  - 阶段 26 实机与修复复测（新版管理员 helper PID `27692`，`127.0.0.1:65521` LISTENING，`helper:ping` 返回 `protocolVersion: 1`、`serverServiceControl: true`、`clientApplications: ["http", "ftp"]`、`endpointLogReads: true`）：
    - 角色边界：`control_server_service(PC1)`、`run_client_request(FTP服务器)`、`read_endpoint_logs(core01 / PC1)` 均返回 `ENDPOINT_DEVICE_UNSUPPORTED`。
    - 中文标题与动作契约复测（`FTP服务器`）：Base64-UTF8 ASCII stdin 传输与 `-Action` 契约修复后，`read_endpoint_logs(device="FTP服务器")` 与 `control_server_service(device="FTP服务器", service="http"/"ftp", action="start")` 均零乱码、零 schema 错位，按实际窗口可恢复状态如实返回结构化 `ENDPOINT_GUI_UNSUPPORTED`（`deviceTitle: "FTP服务器"`，`"The endpoint window could not be restored to a visible state."`）；`campus-lifecycle-test` 拓扑不含 `Client` 节点，`run_client_request` 以真实 worker 编码/契约回归测试与离线验收为准。`campus` 全程保持只读未触碰。

阶段 27 当前结果（已验收本地封版）：

- `topology.ts` 为设备新增 `canvasPosition: { x, y } | null`，直接解析 `.topo` 中成对的 `cx` / `cy`；缺省保持 `null`，只有一侧存在、格式非法或数值非有限时返回 `TOPOLOGY_INVALID`。`get_topology`、`get_device` 与 MCP 结构化拓扑结果会自动暴露该字段。
- `ping_endpoint`、`inspect_endpoint`、`configure_endpoint_ipv4`、`connect_sta_wlan`、`control_server_service`、`run_client_request`、`read_endpoint_logs` 均新增 `autoOpenWindow: boolean`，默认 `true`。首次 helper 调用只执行原固定动作；仅当精确窗口未找到且允许自动唤起时，应用层才调用固定 `endpoint_open_window` 动作，并在精确标题窗口校验成功之后重试原动作用于一次。失败立即返回 `ENDPOINT_WINDOW_OPEN_FAILED`，不继续设备操作；`autoOpenWindow: false` 保持旧行为。
- `helper-protocol.ts` / `helper-client.ts` / `helper-server.ts` 增加固定 `endpoint_open_window` 动作，参数只允许受控设备标题、有限画布坐标和超时预算，不接受任意命令或调用方屏幕坐标。`health.guiBridge` 新增 `automaticWindowOpen: true` 与 `exactTitleWindowVerification: true`；升级后需重启管理员 helper 才会加载新动作。
- 新增 `scripts/endpoint-open-window.ps1`，保持纯 ASCII、UTF-8 无 BOM CRLF 与 PowerShell 5.1 兼容。每次请求重新枚举 `eNSP_Client` / `eNSP_PCServer` / `eNSP_PCClient` 精确标题窗口：已存在则受控恢复；否则优先尝试主窗口同名、可调用的 UIAutomation `InvokePattern`。仍不命中时，按拓扑坐标计算 DPI 后画布位置，先发送后台 `WM_LBUTTONDBLCLK`；只有无法完成时才确认 eNSP 主窗口位于前台、计算点同时位于画布与主窗口边界内，执行短时精准双击并在 `finally` 中恢复原光标。所有路径都轮询重新枚举精确标题窗口作为唯一成功条件；若出现新的不同标题窗口，立即终止后续兜底，不操作错误窗口。
- 原有 `endpoint-control.ps1`、`endpoint-services.ps1`、`endpoint-ping.ps1` 继续保持零鼠标点击、零坐标触发与零任意 CLI；坐标兜底隔离在 `endpoint-open-window.ps1`，且不含跨请求 HWND 缓存。
- 新增 `scripts/manage-helper-autostart.ps1` 与 `scripts/start-helper.cmd`，并注册 `npm run helper:install-autostart` / `helper:uninstall-autostart` / `helper:autostart-status`。安装逻辑动态解析当前仓库、Node 与配置路径，以当前用户交互式最高权限（`RunLevel Highest`）注册登录触发计划任务；仅首次安装需要 UAC，之后由任务调用 `start-elevated-helper.ps1 -NoElevationRequest` 后台启动。状态查询只读返回任务安装、运行等级、最近执行结果、helper 监听与命名管道状态，不含令牌；`start-helper.cmd` 可直接双击完成一次 UAC 启动。
- `get_server_info` 能力矩阵保持 **21 tools / 17 inspectViews / 19 supportedChangeKinds**，并新增 `endpointCapabilities.windowAutoOpen`（默认开启、依赖拓扑坐标、精确标题校验）。
- 回归覆盖包括：真实 campus fixture 的 `cx` / `cy` 提取与异常坐标拒绝；默认自动唤起、精确窗口失败安全门禁、`autoOpenWindow: false`、7 个端点的默认字段与 stdio MCP Schema、固定 helper 动作校验、worker 真实 PowerShell 中文标题路径、原有无鼠标脚本门禁、新脚本静态安全门禁、autostart 安装/卸载/状态脚本 AST、纯 ASCII、动态路径与确定性状态解析。
- 本地验证：`npm run build` 通过；`npm test` **352/352** 全绿（12 suites，0 失败、0 跳过）。全部拟跟踪 PowerShell 脚本通过 Windows PowerShell 5.1 AST 检查；`endpoint-open-window.ps1`、`manage-helper-autostart.ps1`、`start-helper.cmd` 及相关 launcher 保持 100% 纯 ASCII。未触碰 `campus`、本地 `config/labs.json`、原有 11 个未跟踪实训脚本及 3 个 ee 临时文件；未 commit、未 push。
- 阶段 27 独立验收结论：
  - 离线与隔离复核：在用户明确授权临时暂停卡巴斯基保护期间，本地 `npm test` 与隔离副本（`npm ci && npm run build && npm test`）均 **352/352** 全绿（12 suites，0 失败、0 跳过）；21 个拟提交文件全 UTF-8 无 BOM CRLF、`git diff --check` 通过；`.ps1`/`.cmd` 均 100% 纯 ASCII 且通过 PS 5.1 AST 检查；105 个受控文件敏感信息扫描 0 命中；本地 `config/labs.json`、原有 11 个实训脚本及 3 个未跟踪临时文件完好未暂存。
  - stdio `get_server_info`：**21 tools / 17 inspectViews / 19 supportedChangeKinds**、`helperProtocolVersion: 1`、`endpointCapabilities.windowAutoOpen: { enabledByDefault: true, requiresTopologyCanvasCoordinates: true, verifiesExactTitleWindow: true }`。
  - 只读 `npm run helper:autostart-status`：返回 `installed: false`、`state: "not_installed"`、`configurationReadable: true`（未执行 install/uninstall，未泄露令牌）。
  - 新版管理员 helper（PID `22532`，`127.0.0.1:65521` LISTENING）：`npm run helper:ping` 返回 `protocolVersion: 1`、`guiBridge.automaticWindowOpen: true`、`guiBridge.exactTitleWindowVerification: true`。
  - 实机 `campus-lifecycle-test`（`PC1` `canvasPosition: { x: 464, y: 725 }`、`PC2` `canvasPosition: { x: 623.02002, y: 731.560059 }`）：`get_device` 准确返回拓扑画布坐标；`ping_endpoint(PC1/PC2, autoOpenWindow=false)` 与默认 `autoOpenWindow=true` 均精确命中窗口（`controlId: 1084`、`pingCompleted: true`、`transmitted: 5`、`received: 0`、`lossPercent: 100`）；当前运行中的 `campus-lifecycle-test` 已由 eNSP 预创建隐藏 PC/STA 窗口句柄并通过 `ShowWindow` 恢复，`autoOpenWindow=false` 拒绝 `ENDPOINT_WINDOW_NOT_FOUND` 及坐标唤起失败不重试语义由 `app.test.ts` 与 `endpoint.test.ts` 回归锁定。`campus` 全程保持只读未触碰。

阶段 28 当前结果（已验收本地封版）：

- Client 窗口识别：`scripts/endpoint-control.ps1`、`endpoint-open-window.ps1`、`endpoint-ping.ps1` 与 `endpoint-services.ps1` 统一按 `eNSP_Client`、`eNSP_PCServer`、`eNSP_PCClient` 重新枚举顶层窗口。隐藏或最小化窗口仅通过固定 `ShowWindow` 恢复；`endpoint-open-window.ps1` 仍只查找 `eNSP_Client` 主画布窗口，避免把 Client 子窗口误当主窗口。每次请求继续使用进程名 + 精确设备标题校验，不缓存句柄。
- Server 中文 GUI 契约：只读实测确认 `Server1` 属于 `eNSP_PCServer`，顶层 `SysTabControl32` 为 ControlId `2021`，HTTP 服务控件为 `3010/3007/3012`，FTP 服务控件为 `1010/1006/1015`，协议由 `ListBox (163)` 选择，日志区为 `RichEdit20W 3010`。`endpoint-services.ps1` 补齐“服务器信息 / Server Information”“日志信息 / Logs”等中英文标签，优先使用真实 ControlId；UIA `SelectionItemPattern` 不可用时，仅向已确认的 `SysTabControl32` / `ListBox (163)` 发送后台 `WM_LBUTTONDOWN` / `WM_LBUTTONUP`，不再依赖对 MFC 对话框无效的 `TCM_SETCURSEL`。实机 UIA 后代集合为空时，`Test-ServicePage` 会用可见 `Button` ControlId 验证当前协议页；该回退修复了 Server1 的 HTTP/FTP 页签误判，并由独立回归用例锁定。
- Client HTTP/FTP 契约：只读实测确认 `Client1` 属于 `eNSP_PCClient`；HTTP 使用 `Edit 4000`、Go `Button 4001`、输出 `Edit 4003`，FTP 使用 Host `SysIPAddress32 7101`、Port `7001`、Username `7002`、Password `7003`、Login `7004`、Logout `7005`、本地/服务器列表 `7011/7012`、下载 `7031` 与日志 `RichEdit20W 3010`。worker 优先走真实 ControlId，并保留中英文 UIA 标签回退；固定动作覆盖 HTTP 请求与 FTP `login/list/get`。
- FTP 失败路径契约：worker 在读取请求后、任何早退或异常之前即固定 `protocol` 与 `requestAction`，因此窗口未找到、控件缺失、执行失败等结果仍保持请求的 `ftp` 与动作。`src/endpoint.ts` 与 `src/helper-server.ts` 对 worker 结果执行严格一致性校验，递归脱敏后再检查 `action/protocol/requestAction`；不匹配返回结构化 `ENDPOINT_REQUEST_FAILED`，详情仅含请求值与返回值。FTP 口令继续只经认证 helper 与 stdin 传递，响应、错误和日志均为 `[REDACTED]`。
- 回归覆盖：新增 4 个 worker 的 `eNSP_PCClient` 枚举断言、Server/Client 真实 ControlId 与中英文文本契约、后台控件消息与无前台鼠标安全门禁、纯 ASCII 及 Windows PowerShell 5.1 AST 检查、FTP `window_not_found` 的 protocol/requestAction 保真、递归口令脱敏，以及 worker 返回错误协议时拒绝进入状态分支。
- 本地验证：`npm run build` 通过；`npm test` **354/354** 全绿（12 suites，0 失败，0 跳过）。拟跟踪修改文件保持 UTF-8 无 BOM CRLF，4 个端点 PowerShell worker 均保持 100% 纯 ASCII；未触碰 `campus`、本地 `config/labs.json`、原有 11 个未跟踪实训脚本及 3 个 ee 临时文件，未 commit、未 push。
- 本地实机复核（`ee-acl-lab` / `Server1`，新版高权限 helper）：精确标题窗口恢复成功；HTTP 幂等 `stop` 返回 `stopped→stopped`；FTP `stop → start → stop` 返回 `stopped→stopped`、`stopped→running`、`running→stopped`，三个阶段均 `status=ok` 并恢复初始状态。修正后的映射已使 HTTP 启动真正调用 `3007` 控件；当前 Server1 未配置 HTTP 文件根目录，eNSP 日志明确记录 `HttpServer:Please select a file directory as HTTP server root`，因此验收 HTTP 正向启动前需先人工设置有效根目录；无根目录时工具不得报告 `running`，该条件与页签/ControlId 修复无关。
- 阶段 28 独立验收结论：
  - 离线与隔离复核：本地 `npm test` 与隔离副本（`npm ci && npm run build && npm test`）均 **354/354** 全绿（12 suites，0 失败、0 跳过）；10 个拟提交文件全 UTF-8 无 BOM CRLF、`git diff --check` 通过；4 个 `.ps1` 均 100% 纯 ASCII 且通过 PS 5.1 AST 检查；105 个受控文件敏感信息扫描 0 命中；本地 `config/labs.json`、原有 11 个实训脚本及 3 个未跟踪临时文件完好未暂存。
  - 管理员 helper（PID `6744`，`127.0.0.1:65521` LISTENING）：`npm run helper:ping` 返回 `protocolVersion: 1`、`serverServiceControl: true`、`clientApplications: ["http", "ftp"]`、`endpointLogReads: true`。
  - `ee-acl-lab` 实机闭环：
    - `Client1` / `Client2` / `Client3` `inspect_endpoint`：均识别 `eNSP_PCClient`、精确标题命中、`ShowWindow` 恢复正常（`192.168.1.1` / `192.168.1.2` / `192.168.1.3`）。
    - `Server1` `control_server_service`：HTTP 幂等 `stop` 返回 `status: "ok"`、`beforeState: "stopped"`、`afterState: "stopped"`、`changed: false`、`invoked: false`、`tabSelected: true`，五项 `controls`（`httpTab/ftpTab/startButton/stopButton/statusRegion`）均为 `true`；FTP `stop -> start -> stop` 返回 `stopped -> stopped`、`stopped -> running`（`changed: true, invoked: true`）、`running -> stopped`（`changed: true, invoked: true`），三阶段均 `status: "ok"` 并恢复 `stopped`。
    - `Server1` `read_endpoint_logs`：返回 `status: "ok"`、`lineCount: 4`，含 `HttpServer:Please select a file directory as HTTP server root`（HTTP 正向 `start` 进入 `running` 需先在 `Server1` 界面人工设置有效 HTTP 根目录，无根目录时不伪报 `running`）。
    - `Client1` `run_client_request`：HTTP 返回 `status: "ok"`、`protocol: "http"`、`requestAction: "request"`、`actionInvoked: true`、`output: "Please wait..."`；FTP `login` / `list` / `get` 失败路径严格保留 `protocol: "ftp"`、对应 `requestAction` 及 `credentials.password: "[REDACTED]"`，零明文口令泄露。`campus` 全程保持只读未触碰。

阶段 29 当前结果（已验收本地封版）：

- `configure_nat_static`：新增第 20 类受控写入，支持 AR 系列接口静态一对一 NAT（固定 `nat static global/inside` 模板，默认 `/32` 或显式连续子网掩码，预检接口存在与地址冲突，支持 running/startup 双态解析与精确 undo 回滚，并接入只读 `nat` 视图）。
- `batch_plan_and_apply`：新增第 22 个 MCP 工具，限定同一 `labId` 与精确 `deviceId` 顺序规划并应用 1..25 条固定 Schema 变更（拒绝任意 CLI 与跨设备批处理）；支持 `dryRun`（默认 `false`）、`saveAtEnd`（默认 `true`）、`rollbackOnFailure`（默认 `true`），中间项使用 `apply_without_save` 整批最多保存一次，失败时通过 `CapturingConfigurationTransactionRunner` 逆序补偿并脱敏返回。
- `endpoint-ping.ps1` UIA 切页：移除基于坐标的 `GetTabClickPoints` / `WM_LBUTTONDOWN`/`UP` 点击与强制 `ShowWindow` 回退，改用 UIAutomation `ControlType::TabItem` + `SelectionItemPattern` 选择中英文命令行页签；保持 100% ASCII、UTF-8 无 BOM CRLF 与 PS 5.1 兼容。
- 阶段 29 独立验收结论：
  - 本地 `npm test` 与隔离副本（`npm ci && npm run build && npm test`）均 **365/365** 全绿（12 suites，0 失败、0 跳过）。
  - stdio `get_server_info` 实调确认 **22 tools / 17 inspectViews / 20 supportedChangeKinds**（包含 `batch_plan_and_apply` 与 `configure_nat_static`）；`README.md` 徽章同步为 `365 passing`。
  - 全部 15 个拟提交文件全 UTF-8 无 BOM CRLF、`git diff --check` 通过、`scripts/endpoint-ping.ps1` 100% 纯 ASCII 且通过 PS 5.1 AST 检查，106 个受控文件敏感信息扫描 0 命中；本地 `config/labs.json`、备份与未跟踪临时脚本完好未暂存。`campus` 全程保持只读未触碰。
