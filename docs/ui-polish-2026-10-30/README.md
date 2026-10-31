# OHMate 工作台优化

设置按模型、工具、记忆、规则和关于拆为五个 Tab；表单通过原生弹窗编辑，取消不改草稿，页面保存后生效。新会话、历史、文档和设置使用 IDE 原生标题栏，工程操作从扩展菜单或命令进入。

命令与文件在输入区显示为可移除标签。移除文件同时撤销异步加载与引用身份。输入区保留同一行的模型选择和发送，结果、文档与二级页按内容高度排版，使用标签和风险分布展示。

| 质量维度 | 静态检查范围 |
| --- | --- |
| 组件嵌套 | AST 嵌套与配置阈值 |
| 状态更新粒度 | UI 消费范围、渲染期写入与更新风险 |
| 通用属性 | 当前 SDK 声明、组件属性支持与版本 |
| 页面性能 | 动态列表、稳定键、构造数量和序列化风险 |
| 组件规范 | 状态装饰器、子组件约束与键生成 |
| 依赖质量 | 清单、锁记录与已读本地依赖图 |
| ohpm 体积 | 本地 HAR/HSP 字节和重复版本风险 |
| 多语言 | 已声明语言的字符串键与占位符 |
| 深浅色 | 已读 base/dark 固定颜色覆盖 |

原始源码、描述和 Evidence 保留原文；界面固定字段与生成文档标签跟随 IDE 中英文语言。磁盘输入保持原文 hash，已保存文档的 IDE 换行表示单独核验。

验证记录保存在本目录的原始结果和截图。静态检查不证明真机帧率、最终 HAP 体积、翻译语义、设备对比度或远端漏洞/许可证质量。

前台键盘、鼠标悬停和读屏复验受 macOS 锁屏限制；程序驱动的真实 Swing 面板操作与前台验证分别记录。

| 验证 | 结果 |
| --- | --- |
| pnpm check | 通过 |
| pnpm test:core | 60/60 |
| pnpm test:contracts / test:bridge / test:integration | 4/4、5/5、4/4 |
| pnpm test:ide | 48/48 |
| pnpm build:ide | ZIP 构建通过 |
| DevEco 原生面板、弹窗、主题与缩放 | 5 个场景通过 |
| 工程九维、未保存输入、定位与过期拒绝 | 4 个场景通过 |
| 英文设置、原生标题栏标签与 HTML | 1 个场景通过 |

[候选身份及验证摘要](./evidence/summary.json) · [面板原始记录](../evidence/cc28f76b6070255798be1d7bb804162f2ceab606f87609a27c914d019fd6685c.json.gz) · [工程质量原始记录](../evidence/728f4166c4249a1ef2b1f4fc30677b0bcd9452bd7e0ca7df86db61bf63da4080.json.gz) · [英文原始记录](../evidence/4156c4dd627a970e8b0031634bc9a1e40a332653fdb7091f13769e1a20dc0fcf.json.gz)

[窄面板](./evidence/home-narrow.png) · [设置页](./evidence/settings.png) · [文档详情](./evidence/document-detail.png) · [风险卡片](./evidence/quality-report.png) · [英文文档](./evidence/english-docs.png)
