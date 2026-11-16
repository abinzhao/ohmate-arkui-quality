# 第三方许可与再分发清单

> 版本：0.2.0 · 日期：2026-11-13
> 依据：仓库 `LICENSE`、`NOTICE`、`pnpm-lock.yaml` 和实际依赖清单。
> 本清单不构成法律意见；公开发行前应由合规负责人复核。

## 1. QualLens 自有代码

| 组件 | 许可证 | 说明 |
|---|---|---|
| IDE 插件、Core、CLI、Hvigor 插件、Debug Kit、DSH 插件 | Apache-2.0 | 仓库根 [LICENSE](LICENSE) |

## 2. 运行时与构建依赖

| 组件 | 版本 | 许可证 | 引入方 | 分发方式 |
|---|---|---|---|---|
| `ajv` | 8.17.1 | MIT | `@quallens/contracts` | 随 CLI/插件资源打包 |
| `fast-deep-equal` | 3.1.3 | MIT | `ajv` | 传递依赖 |
| `fast-uri` | 3.1.9 | BSD-3-Clause | `ajv` | 传递依赖 |
| `json-schema-traverse` | 1.0.0 | MIT | `ajv` | 传递依赖 |
| `require-from-string` | 2.0.2 | MIT | `ajv` | 传递依赖 |
| `json5` | 2.2.3 | MIT | `@quallens/core`、`@quallens/toolchain` | 随构建产物打包 |
| `minimist` | 1.2.8 | MIT | `json5` | 传递依赖 |
| `@types/react` | 19.2.2 | MIT | 根开发依赖 | DSH 客户端编译期类型；宿主提供 React 运行时 |
| `csstype` | 3.2.3 | MIT | `@types/react` | 编译期 CSS 类型，不随运行时分发 |
| `@memlab/core` | 2.0.3 | MIT | 根开发依赖 | 开发/HAR 构建工具，不作为运行时依赖分发 |
| `@memlab/heap-analysis` | 2.0.3 | MIT | 根开发依赖 | 同上 |
| `esbuild` | 0.25.10 | MIT | 根开发依赖 | 构建工具，不随产物分发 |
| `typescript` | 5.9.3 | Apache-2.0 | 根开发依赖 | 构建工具，不随产物分发 |
| `@types/node` | 22.18.0 | MIT | 根开发依赖 | 类型声明，不随产物分发 |

构建流程会把 esbuild 实际打包的第三方 JS 依赖许可原文追加到发行目录的 NOTICE。DSH 插件把 DeepSeek Harness 包声明为 peer/dev 依赖，不随插件复制；插件内置的 `runtime/` 复用同一份 CLI NOTICE。开发依赖的完整传递树见 `pnpm-lock.yaml`。

## 3. 可选外部文档引擎

| 组件 | 版本 | 许可证 | 说明 |
|---|---|---|---|
| `@deveco/deveco-cli-knowledgebase` | 1.3.5 | MIT（安装包声明） | 可选；标准包调用用户已安装或受管安装的 CLI，不复制其代码 |

## 4. 捆绑参考语料

- `packages/core/resources/knowledge`：去重后的参考文本与示例快照，保留原始路径、内容 hash 和版权声明。
- `packages/core/resources/official`：官方文档抓取，保留 URL 与正文 hash。
- 第三方参考不以 QualLens Apache-2.0 重新许可；快照保留原始路径、内容 hash、来源和许可原文，按上游条款使用。
- `official/appgallery`：2026-11-09 获取的 6 篇华为开发者论坛审核文章正文，原始 URL、获取日期、逐篇 SHA-256 和版本快照保留；不包含登录信息、评论或远端图片。华为/作者的版权不转移，不以 QualLens Apache-2.0 重新许可。
- 再分发状态：2026-11-10 由项目负责人确认官方已同意上述论坛内容公开再分发，本项目据此保留全文快照，不再将书面授权列为阻断项。确认来源为项目负责人声明；保留原有来源、署名和内容身份。

## 5. 捆绑重型诊断工具

- `packages/toolchain/resources/heavy`：27 个 hash 校验文件，来源 `https://gitcode.com/HarmonyOS_Skills/harmonyos-agent-skills`，commit `6d88e37ccf2c7c546c5baff7c9c54c0aa88b8d20`。
- 上游 MIT 许可证与 Python Apache-2.0 声明保留；本地适配器不修改上游原件。
- 17 个非二进制文件从 Git LFS 恢复；另含 4 个 rawheap 转换器。

## 6. Debug Kit 前端资源

- vConsole 3.15.1，MIT，固定原件位于 `packages/QualLensDebugKit/debugkit/src/main/resources/rawfile/`，许可证和 SHA 清单保留。
- 不通过 CDN 加载，不在运行时替换版本。

## 7. 模型与数据

- 不随产品分发任何模型权重。
- 默认 DeepSeek 由用户自带凭据调用；模型许可与服务条款由用户与提供方确认，见 `docs/legal/MODEL-LICENSE.md`。
- 示例和测试使用明显假值，不含真实 Token、设备隐私数据或用户日志。

## 8. 待确认

| 项 | 状态 |
|---|---|
| `@deveco/deveco-cli-knowledgebase` 上游 LICENSE 文件与声明一致性 | 待确认 |
| `@memlab/*` 传递依赖的完整许可证清单 | 待生成（开发依赖，不随运行时分发） |
| 默认 DeepSeek 模型版本的许可链接与再分发条款 | 待确认 |
