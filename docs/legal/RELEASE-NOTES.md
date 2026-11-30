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
