# 课题 4 验收标准与证据

产品：QualLens 质镜，HarmonyOS ArkUI 智能开发质量工具链。交付截止日期：2027-01-13。

本页给出五条标准的核对入口；当前源码和产物身份、已验证范围与缺口以 [STATUS.md](STATUS.md) 和 [capabilities.json](capabilities.json) 为准。历史通过记录不自动覆盖当前版本。

| 标准 | 核对内容 | 证据入口 |
|---|---|---|
| 1：质量问题发现率 ≥80% | 冻结样本真值全集、漏报与误报、逐例扫描报告；发现率为命中真值数/全部真值数 | [评测报告](../../packages/QualLensDebugKit/validation/acceptance/dataset/report.json)、[本版验收记录](0.8.9-rc.1.md)、[扫描实现](../../packages/core/src/scan.ts) |
| 2：组件/方法文档与示例无编译问题 | 当前公共组件示例全覆盖；唯一验证工程和真实用户工程示例的实际编译记录、负向编译控制、源码与工具链身份 | [文档使用说明](../user/ide-plugin.md)、[示例编译验证入口](../../packages/QualLensDebugKit/validation/docs.mjs)、[当前能力矩阵](STATUS.md) |
| 3：测试开关与 demo | Debug Kit 开关、环境、Mock、日志和问题包；实际设备业务用例与 demo 消费模块 | [Debug Kit](../user/debug-kit-har.md)、[本版验收记录](0.8.9-rc.1.md)、[唯一验证工程](../../packages/QualLensDebugKit/AGENTS.md) |
| 4：故障模式 ≥50 条、根因正确率 ≥80% | 构建态故障库计数；真实 JS/Native/Freeze 日志及 Top1 评估 | [故障规则命令](../user/cli.md#56-资料与规则)、[条数回归](../../packages/QualLensDebugKit/validation/rules.mjs)、[P4 当前源码证明](P4.json)、[评测报告](../../packages/QualLensDebugKit/validation/acceptance/dataset/report.json) |
| 5：HarmonyOS 6.0.0+ | compatible API20 配置及 API20 实际运行；API26 编译或解析矩阵不能替代 API20 运行 | [兼容性](../compatibility.md)、[本版设备验证](0.8.9-rc.1.md)、[设备验证入口](../../packages/QualLensDebugKit/validation/device.mjs)、[API20 解析边界](../../packages/QualLensDebugKit/validation/acceptance/api20/matrix.json) |

## 可复算命令

```sh
pnpm check
pnpm test
pnpm test:all
quallens rules catalog --format json
pnpm acceptance:check
pnpm acceptance:gate
```

课题规定故障模式 ≥50 条；项目另要求去重直接机制 ≥60 条。回执由构建态 CLI 逐页重算，记录目录哈希、总数、唯一 ID 数、直接机制、信号、故障分类、静态风险、人工定位及分类合计。总数、唯一 ID 数与分类合计必须相等。只报总数的历史回执不能证明当前目录；条数不能证明根因正确率。

## 准确率证据边界

独立复核与外部独立复核人已从发布流程移除，但课题 4 的双 80% 要求保留：ArkUI 性能问题发现率与崩溃故障 Top1 正确率均须达到 80% 以上（项目内控目标 90%）。双 80% 由当前自建验收评测报告证明，记录在能力矩阵的 `p3-topic-accuracy` 证据中；验收评测报告的 `gates.double80` 为真且两项比率均不低于 80% 时才计为已验证，不再要求外部复核人签署。

在 demo 中主动触发并由系统采集的 faultlog 是真实运行日志，但属于开发者自审来源。它可验证采集、解析、根因候选与定位链路，不能冒充外部真实业务故障或准确率达标证据。

开发者可在唯一工程上复跑[真实运行故障采集](../../packages/QualLensDebugKit/validation/runtime-faults.mjs)：仅接受一个模拟器、当前版本 HAP 和工程内空输出目录，覆盖 JSON、URI、未定义变量、Native abort 与主线程阻塞。保留每份系统原件 hash、当前源码/HAP/采集工具身份及无模型分析结果；缺失日志或分析失败明确返回不完整。

已安装的验证 HAP 如果在后续编译中被替换，可用 `--hap <已安装的候选HAP文件>` 绑定本次实际安装的文件；`--device` 可指定一台已连接模拟器，脚本拒绝物理设备。

`acceptance:gate` 的完整出口要求双 80% 评测证据、当前示例编译、Debug Kit/API20 运行及故障库证据齐备。缺证退出 2，一致性失效退出 1；不检查外部独立复核，也不能以删除断言、空分母或手工填写 passed 消除缺口。
