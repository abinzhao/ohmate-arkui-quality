# UI 与单 JAR Core 验证

候选版本：0.1.0。宿主：DevEco Studio 26.0.0.821，build DS-261.23567.138.36.2600821。本轮基于独立工程副本和插件目录验证；生产插件仅安装一个 JAR，无相邻 Core 目录。验收 Harness 单独安装，不进入发行包。

首页欢迎区在正文视口居中，保留六个任务入口与使用指引，移除质量任务/工程支持。原生扩展菜单不再添加工程操作和文件/Evidence。模型选择与发送右对齐，选择器最多160逻辑px。文档空态居中，二级页统一返回图标。

模型页顶部新增，每个模型独立卡片，支持使用、编辑和删除。工具页集中工具发现、自动检查和工程操作；记忆、规则提供本地内容预览及编辑；关于页显示 Core 状态、重新连接、能力和数据位置。弹窗保存后即时持久化，取消或校验失败保留原配置。

Core 原实现从 JAR 相邻目录查找入口，宿主直接安装单 JAR 时资源缺失。发行 JAR 现内置 manifest、Bridge、Hvigor、恢复脚本与许可证；启动前校验资源哈希，释放到宿主 system 缓存，缺失/损坏文件可修复，拒绝符号链接。扫描、文档、Crash 事实分析不要求配置模型；Node、SDK和可选模型由宿主与本机提供。

| 验证 | 结果 | 证据 |
| --- | --- | --- |
| 260/360/520/800/801/1200px、五Tab、六入口、即时保存/取消/删除 | 19组通过 | [UI结果](./ui-result.json) |
| 单JAR扫描、文档目录/详情、接入预览/导出、工程重开保留配置、150%/200%缩放、浅色 | 8组通过 | [Core与持久化结果](./core-result.json) |
| 正式Swing面板脚本：引用移除/迟到拒绝、表单、文档换行、深浅与缩放 | 5组通过 | [面板回归](../../evidence/748a6455c752f32a3c9cbbefbfd60c84b3251f37a8fa2f2b628e9d61faa9de6b.json.gz) |
| JAR内置Core与ZIP内容、manifest哈希、安装目录内容一致、旧JAR备份无重复ID | 通过 | [包与安装核验](./package-result.json) |
| Kotlin行为测试 | 54/54通过 | `pnpm test:ide`，JUnit原文见 `adapters/deveco/build/test-results/test` |
| TypeScript与依赖方向、Bridge真实stdio | 通过，Bridge 5/5 | `pnpm check`、`pnpm test:bridge` |
| 构建、安装 | 通过 | `pnpm build:ide`、`pnpm install:ide` |

截图：[260px首页](./screenshots/home-260-workbench.png)、[800px首页](./screenshots/home-800-workbench.png)、[模型卡片](./screenshots/models-added-workbench.png)、[工具](./screenshots/tools-520-workbench.png)、[记忆](./screenshots/memory-saved-workbench.png)、[规则](./screenshots/rules-saved-workbench.png)、[关于](./screenshots/about-reconnected-workbench.png)、[文档空态](./screenshots/documents-empty-final-workbench.png)、[文档目录](./screenshots/documents-catalog-workbench.png)、[200%模型页](./screenshots/models-scale-2-workbench.png)、[浅色首页](./screenshots/home-light-workbench.png)。

当前截图为宿主英文模式。中文排版、读屏器和最低宿主未在本轮复验。前台候选专项未通过：隔离宿主 `hostActive=false`、`commandFocused=false`，原生标题栏操作不可见，脚本在进入候选操作前超时；未绕过生产焦点守卫，见 [原始失败记录](../../evidence/8e3a068f94faabd8587fb419dd5aa19435c40abbe1ce5dcbccc0d3ee239efafa.json.gz)。程序操作Swing与真实桌面返回按钮已分别观察，不能据此宣称所有前台交互通过。

新版已安装到用户插件目录，旧单JAR备份位于同一DevEco配置目录的 `ohmate-backups`。正常用户实例需要重启加载更新；隔离实例已验证新JAR。历史全量验收记录保留原候选身份，33/36总任务状态和独立评测缺口不由本轮局部检查补齐。
