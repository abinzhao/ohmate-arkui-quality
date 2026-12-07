## 0.6.0

- 可信收口：DSH 兼容窗口改为 `>=0.2.0 <0.7.0`；排除测试发现不再进入缺证；扫描置信度按规则分级；API26 编译期规则按高严重度阻断。
- 崩溃与上架：hstack 在日志、mapping 与构建声明哈希一致时认证 `caller-manifest`；SourceMap 还原率改用符号帧与事实帧较大值作分母；AppAnalyzer 官方 fail 与本地 compliant 冲突时新增 `:conflict` 候选。
- 设计审阅与工作台：无单位字号按 fp 处理；V1 状态规则降为中级；首页 4 列网格、最近报告含失败任务、双击打开、状态色、设置页脚反馈、删除确认、快捷键、深色对比度与无障碍名称修复。
- 验证：`pnpm check`、`pnpm test:all`（59 入口）、`pnpm performance:gate`、`pnpm build:node` 与插件 `compileKotlin` 通过；隔离 DevEco 英文/中文各 405 个展示组合、API20/API26 模拟器冒烟 20 项通过；独立评测与真机回归未执行，见 [0.6.0 验收记录](../acceptance/0.6.0.md)。

[完整发行说明](../releases/0.6.0.md) · [AtomGit Release](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases/tag/v0.6.0) · [npm CLI](https://www.npmjs.com/package/@quallens/cli) · [npm DSH 插件](https://www.npmjs.com/package/@quallens/dsh-plugin)

## 0.5.0

- HarmonyOS 7 / API26 适配：语义化 API 版本、API26 容器/装饰器与 `systemMaterial` 规则、发布态 hstack 还原、AppAnalyzer 导入、8 档断点与发布前体检。
- 四件套统一为 0.5.0，详见 [0.5.0 发行说明](../releases/0.5.0.md) 与 [0.5.0 验收记录](../acceptance/0.5.0.md)。

[AtomGit 下载](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases/tag/v0.5.0)

## 0.3.0

- 官方能力：新增 MCP 符号导航（定义/引用/调用链/工作区符号）、官方 lint/arkts 与本地扫描合并去重、API 兼容维度。
- 设计审阅与 UI 设计：新增 7 条几何规则、关系覆盖矩阵与置信度例外；预览采用嵌套圆角、发丝线、营造层级、`light-dark()`、可见焦点和减弱动效。
- Agent 与 DSH：能力注册表、工具守卫、大结果 spill、token 感知压缩、追加式事件回放、审批审计；审批卡与 CLI 批准窗口共享截止时间，超时不再悬挂。
- 工作台：设计 token 层落地，八个页面移除直接缩放调用；260/320/460/920 与 100/125/150% 视觉合同通过。
- 验证：API20/API26 模拟器各 20/20；DevEco 26.0.0 工作台与展示矩阵通过；真实工程独立复核 266/2/140 用例结构审计通过；5000 文件与 30 轮 soak 在历史基线 +10% 内。

[AtomGit 下载](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases/tag/v0.3.0) · [本版回归记录](../acceptance/0.3.0.md) · [发行回执](../acceptance/DISTRIBUTION.json)

## 0.2.8

- 故障报告新增静态规则复扫与设备复测两类复验回执；静态回执绑定候选文件和当前源码，设备回执保留触发输入、边界用例、观察窗口和新增故障。
- API20 真实 faultlog 支持独立 `Error code` 字段，`BusinessError` 错误码进入首屏；补充不可调用值和真实 `BusinessError` 设备复跑。
- Freeze 报告区分原日志、问题包和采集方构建标识；同事故多份栈全量比较，冲突、截断和解析超限明确不可比较。
- API26 覆盖安装签名不一致时停止采集并提示同签名 HAP，不卸载旧应用、不把旧画面作为本次证据。
- 文档示例可选构造参数、编译回执过期提示和 DSH/DevEco 复验状态展示同步修复。

[AtomGit 下载](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases/tag/v0.2.8) · [本版回归记录](../acceptance/0.2.8.md) · [发行回执](../acceptance/DISTRIBUTION.json)

## 0.2.7

- DevEco：优化窄窗对话、报告归档和文档预览，改进上架审核和素材输出。
- CLI：补齐设计复检、原生组件候选与任务输出。
- Debug Kit：优化大字号调试、Mock 和扩展交互。
- DSH：修复首次提示打开侧栏，改进任务派发反馈。

[AtomGit 下载](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases/tag/v0.2.7) · [本版回归记录](../acceptance/0.2.7.md) · [发行回执](../acceptance/DISTRIBUTION.json)

## 0.2.6

- 项目扫描识别工程内声明的 Native 类型包；声明缺失、解析失败或无法确认时，仍报告不完整。
- DevEco 261 实测真实问题包导入；API20 和 API26 手机模拟器分别完成开关中心走查，API20 另验证真实 JS Crash 取证。
- Windows 已运行逻辑回归；Windows 实机、DevEco 262、手机系统选择器完整保存和导入、真人试用及独立评测仍待验证。
- 发行物为 DevEco ZIP、CLI TGZ、Debug Kit HAR、DSH TGZ。详见 [0.2.6 回归记录](../acceptance/0.2.6.md)。

[AtomGit 下载](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases/tag/v0.2.6) · [当版发行校验回执](https://atomgit.com/qq_44924880/ohmate-arkui-quality/blob/v0.2.6/docs/acceptance/DISTRIBUTION.json)
