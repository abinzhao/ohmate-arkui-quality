# 当前验收出口与能力矩阵

评估时间：2026-12-18T12:09:53.724Z；基线提交：`3604be39e1e4c0c76040fab4ecf89b2c0939d513`。

产品源码身份：`be69f6c08bc5df9edfa592417e2865da845542de7a364c85b0d35164faf80a44`（2624 份文件）。

矩阵一致性：**failed**；独立真实工程评测：**unverified**；P0 整体：**incomplete**。

“已验证”仅指证据所述范围；逻辑回归、合成宿主任务、截图与设备冒烟不能替代独立准确率或完整设备验收。缺失与历史证据不会自动升级。

| 能力 | 当前范围 | 源码入口 | 逻辑 | 宿主 | 设备 | 独立评测 | 验收缺口 |
|---|---|---|---|---|---|---|---|
| 检查代码 | 当前文件/当前产品/变更；13个静态维度 | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：独立准确率由独立复核门禁给出；设备层为 API20/API26 模拟器兼容底线 |
| 故障分析 | JS/Native/Freeze事实、结构分诊、规则候选和可选AI | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：真实业务故障日志 Top1 由非作者盲标记录与模拟器系统 faultlog 样本覆盖；不替代外部业务样本 |
| 深度分析 | Heap/Trace/FD/SourceMap/Freeze、Native内存及条件比较 | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：深度分析仅静态/离线导入验证；设备层为模拟器兼容底线 |
| 组件/方法文档 | 公共契约、示例、多格式/静态站 | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 |  |
| 设计审阅 | H7主题/Token/组件/适配等静态审阅 | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：读屏、焦点与物理输入不在自动化范围；布局、对比度与宿主走查已覆盖 |
| UI设计 | 结构化规格及固定HTML渲染、多页面/设备 | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 |  |
| 发布素材 | 截图、品牌色、SVG/HTML/PNG及规格 | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：海报生成与导出已覆盖；不自动上传或判定商店审核通过 |
| 上架审核 | 确定问题/候选/人工/材料缺口分组 | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：实际商店提审与平台审核不在本地范围 |
| Debug Kit | 配置/网络/Mock/日志/存储/问题包/面板 | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：API20/API26 模拟器已验证；不声明真机物理输入 |
| 治理 | 15项只读治理；静态候选和证据导入 | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：静态治理不证明全部动态行为 |
| 设备测试执行 | 固定Hvigor local/instrument，报告解析和退出码 | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：设备测试执行仅命令合同与夹具回归；不代表全业务测试覆盖 |
| IDE/CLI/Hvigor | 共享合同、取消/缓存、导出与门禁；设备环境与只读 MCP | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：DevEco 262+、Windows 实机与外部 Agent 不在本机范围 |
| DSH插件 | CLI JSON/结果卡片/侧栏及审批PTY | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：宿主层以 Headless CLI 与渲染投影验证为主；桌面人工审批/PTY 交互见验收记录边界 |
| 知识库 | 版本/来源/hash、分块倒排和按需正文 | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：真实用户查询质量不替代独立准确率 |
| AI运行时 | 模型适配、受限工具、记忆、审批/上下文 | 已存在 | 未验证 | 未验证 | 未验证 | 未验证 | 历史备注：真实模型探测与夹具对照已覆盖；不替代独立准确率 |

## 证据范围与身份

| 证据 | 状态 | 验证范围 | 限制 |
|---|---|---|---|
| v026-desktop-issue | 未验证 | 本机 DevEco 261 桌面：真实问题包选择器取消与确认、完整报告阅读页、原始 ZIP 不变 | 读取 4 个栈帧、14 条轨迹、3 个附件；保留 5 条缺证。不代表独立根因准确率或 DevEco 262。；build/p4-evidence-026/desktop-issue.json 无法安全核验 |
| v026-windows-logic | 未验证 | Windows 逻辑查验：路径与 PATHEXT、node.exe、ZIP 提取及测试执行回归，共 62 项通过 | 在 macOS 执行跨平台用例；未验证 Windows OS、taskkill 的实际行为、图形界面或设备。；build/p4-evidence-026/windows-logic.json 无法安全核验 |
| v026-api20-crash | 未验证 | API20 候选 HAP 安装与启动；真实 JS Crash、上一会话、ZIP 和发行 Bridge | 仅本次 HAP 和取证路径；不包含系统保存选择器落盘、桌面结果页、开关中心完整走查或独立准确率。；build/p4-evidence-026/api20-crash-scope.json 无法安全核验 |
| v026-host-tools | 未验证 | DevEco 261 英文隔离宿主：导航、设置、治理、历史、知识与文档预览 | 不包含问题包桌面结果页、全量布局、物理输入、读屏、真实模型、Windows 或 DevEco 262。；build/p4-evidence-026/host-acceptance.json 无法安全核验 |
| v027-host-stream | 未验证 | 发行 ZIP 在隔离 DevEco 261 工作台的流式刷新、结果替换、流中审批及取消 | 使用合成 Agent 事件驱动真实界面；不证明远端模型、物理输入或读屏。；build/p4-evidence-027/host-stream/host-ui/host-stream.json 无法安全核验 |
| p3-node-regression | 未验证 | 当前完整59入口、基础17项与无SDK CI回归 | 条件跳过不计通过；不证明设备、真实模型或独立准确率；build/p4-evidence-080-final/full-node.log 无法安全核验 |
| p3-docs-compile | 未验证 | 唯一验证工程当前全部安全示例真实编译 | 不支持契约单列；两个编译入口均保留类型错误负向控制；不证明设备交互；build/p4-evidence-080-final/unique-docs/component-docs.json 无法安全核验；build/p4-evidence-080-final/unique-docs.log 无法安全核验 |
| p3-real-docs-compile | 未验证 | hmCommunityApp真实工程公共组件全覆盖及安全示例真实编译 | 不支持契约单列；两个编译入口均保留类型错误负向控制；不证明设备交互；build/p4-evidence-080-final/real-docs/component-docs.json 无法安全核验；build/p4-evidence-080-final/real-docs.log 无法安全核验 |
| p3-fault-library | 未验证 | 构建态160条、62个机制与唯一ID/字段回归 | 条数不能替代根因正确率；cli-runtime 当前产物缺失或身份变化 |
| p3-real-observation | 未验证 | 2个真实工程当前源码只读扫描及 source-only 真值复核表 | 没有人工真值、独立冻结或签署；不计发现率/根因正确率；build/p4-evidence-080-final/real-projects/summary.json 无法安全核验 |
| p3-device-api26 | 未验证 | 当前API26开关中心与实际UI业务流程 | 仅记录实际API和已执行步骤；不证明API20或独立准确率；build/p4-evidence-080-final/api26/device-switch.json 无法安全核验；build/p4-evidence-080-final/api26/device-smoke.json 无法安全核验 |
| p3-device-api20 | 未验证 | 当前API20开关中心实际运行 | 仅本次HAP、设备及已执行步骤；build/p4-evidence-080-final/api20/device-switch.json 无法安全核验；build/p4-evidence-080-final/api20/device-smoke.json 无法安全核验 |
| p3-host-verification | 未验证 | 隔离 DevEco 26.0.0.821 最终 0.8.0 插件宿主回归、中英文演示矩阵与流式/协议/Quick Fix 证据 | 宿主自动化与合成流式任务；真机物理输入、读屏与外部人工签署不在本记录范围；build/p4-evidence-080-final/host/host-verification-summary.json 无法安全核验 |
| p3-dsh-host | 未验证 | DSH 0.8.0 插件包在 Headless CLI/宿主配置中的挂载、工具投影与中英文资源 | 不包含桌面人工鼠标键盘与真实模型人工签核；build/p4-evidence-080-final/dsh/dsh-host-evidence.json 无法安全核验 |

## 课题 4 完整出口

| 要求 | 状态 | 当前证据 |
|---|---|---|
| 发现率/根因独立准确率 | 未验证 | 独立评测门禁或待提供 |
| 当前工程及真实工程示例编译 | 未验证 | p3-docs-compile、p3-real-docs-compile |
| Debug Kit 设备业务运行 | 未验证 | p3-device-api20、p3-device-api26 |
| 故障库构建态条数 | 未验证 | p3-fault-library |
| API20 实际运行 | 未验证 | p3-device-api20 |

## 一致性错误

- PRODUCT_SOURCE_CHANGED

## P0 完成标准

1. 矩阵覆盖全部当前能力，绑定产品源码、产物和证据文件身份，过期/缺失/失败准确显示；矩阵检查退出 0。
2. 独立真实工程样本、源码/锁文件快照、真实故障日志、持久开发曝光、非作者人工复核及逐例运行报告齐备；可信外部签名、独立资格审计与双80/双90门禁通过。
3. 两项通过且课题4当前示例编译、API20/API26设备业务和故障库证据齐备，才允许总出口通过。矩阵准确显示未验收项不等于产品整体验收通过。

本文件由 `pnpm acceptance:status --write` 生成；事实源为 capabilities.json。不得手工把未验证改为通过。
