# 静态质量扫描协议

读者：Core、Bridge、DevEco 与 Hvigor 消费者。质量数据版本为 `1.0`，规则版本为 `0.2.0`。协议主版本和 Finding 的 `structure/state/attribute` categories 保持不变。

## 输入

- `scanScope?: "current-file" | "project"`：默认 `current-file`，即使提供多个源码快照也不隐式读取资源。IDE 工程扫描和 Hvigor 显式传 `project`。
- `files: TextSnapshot[]`：原始源码快照，仍包含未保存文本、UTF-16 范围、revision 和文本 SHA-256。
- `qualityFiles?: TextSnapshot[]`：仅 project 使用的未保存资源 JSON、清单和锁文件文本；同路径冲突、非法 hash 或越界路径拒绝。优先于磁盘文本。文件必须在已识别范围内，不创建目录或文件。
- `configurationFiles?: Record<string,string>`：共用任务入口既有配置快照。project 扫描同时作为质量输入；调用者 `configurationHash` 与实际 context 身份合并，不相互覆盖。
- `qualityOptions?`：`maxStateConsumers`（默认 8）、`maxArchiveBytes`（默认 10 MiB）、`requiredLocales`（默认已发现的语言目录）、`maxFiles`（默认/上限 5000）、`maxEntries`（默认/上限 20000）、`maxBytes`（默认/上限 32 MiB）。这些阈值是内部审查策略，不是官方性能指标。可在 `ohmate.config.json5` 的 `quality` 对象保存，显式输入覆盖对应字段。
- `sdkDeclarationsPath?`：实际 SDK `ets/component` 目录，未指定时从当前 SDK/Studio 获取；显式路径缺失不静默回退。读取实际声明与相邻 `oh-uni-package.json`，不分发 SDK。`signal?: AbortSignal` 仅供直接 Core 调用，stdio 取消仍终止 worker，不序列化 signal。

## 输出

所有扫描 Finding 提供可选兼容字段 `messageEn`、`suggestionEn`；中文仍在 `message`、`suggestion`。旧消费者可忽略英文，英文 UI 优先使用英文，不能把中文当英文展示。

`run.data` 的稳定结构：

```ts
interface ScanQualityData {
  qualitySchemaVersion: '1.0';
  scanScope: 'current-file' | 'project';
  qualityDimensions: {
    id: 'nesting' | 'state-granularity' | 'common-attributes' |
      'page-performance' | 'component-spec' | 'dependencies' |
      'ohpm-size' | 'localization' | 'color-modes';
    title: string;
    titleEn: string;
    mode: 'static';
    status: 'checked' | 'risk' | 'partial' | 'missing';
    findingIds: string[];
    checkedFiles: string[];
    missing: string[];
    missingEn: string[]; // 与 missing 顺序一一对应
    metrics: Record<string, number | string | boolean>;
  }[];
  qualityInputs: {
    files: {
      file: string; revision: string; contentHash: string; bytes: number;
      kind: 'text' | 'archive'; origin: 'snapshot' | 'disk';
    }[];
    missing: string[];
    missingEn: string[];
  };
}
```

`checked` 只表示该静态检查范围已检查；不是官方认证或运行时通过。`risk` 表示有 finding 且无缺失；`partial` 表示已读取一部分但有缺失，即使存在风险也保留 partial，可通过 `findingIds` 展示风险数；`missing` 表示无已读可分析内容。运行时局限保存在维度 missing。请求范围内读取失败、资源损坏、锁文件版本未知、缺少锁记录、symlink 或截断同时令 `run.status = incomplete`。非法源语法也是 incomplete。取消结果保持 cancelled。

稳定 metrics：

- `state-granularity.maxObservedConsumers`：直接 AST 组件构造消费位置数的最大值，不是实际刷新次数。
- `dependencies.lockedPackageRecords`：已读锁记录数。
- `ohpm-size.duplicatePackageNames/localArchiveBytes/localArchiveCount`：已读锁文件重复版本名数、显式本地 HAR/HSP 归档字节及数量。没有 `fps`、`finalPackageBytes` 或下载大小字段。
- `localization.comparedStringKeys/targetLocaleCount`：已比较语言与 base 字符串键数、目标语言数量。

## 身份与读取边界

inputHash 纳入所有源码/质量快照、完整配置身份、scope、策略、parser 路径与完整版本、SDK 声明内容及版本、实际质量输入 hash、读取缺失。`qualityInputs.files` 中 disk 文本 revision 为 `disk:mtimeMs:size`，hash 是 UTF-8 原文 SHA-256；archive hash 是原始字节 SHA-256。snapshot 保持调用者 revision/hash。归档只读取有界原始字节，不解压。仅按真实 `build-profile.json5.modules[].srcPath` 读取模块，不假设 entry 目录。

单文本文件上限 1 MiB，归档及累计字节受策略上限约束。最多输出 2000 条风险，达到上限即 incomplete。目录使用增量 opendir，显式统计遍历数量；项目根、路径各段及最终文件拒绝 symlink，文件以 `O_NOFOLLOW` 打开，读取前后重核文件及路径。current-file 只读取必要工程配置和 SDK 声明，不扫描工程资源或 oh_modules。安装依赖、执行 ohpm、网络访问、解压和源码修改均不发生。

DevEco 发布/缓存须在后台重核 `qualityInputs.files` 的路径、revision/hash 和配置世代；不可只核对源码 files。任何内容变化、未保存 Document 变化、取消或重试世代不符应失效。工程资源新增/删除也须使缓存失效。SDK 内容变更由 `environment.sdkDeclarationsHash` 标识，不能只看语言版本。Hvigor 每次重收集静态质量输入再比较 inputHash；缓存不承诺省去解析。

## 规则依据与局限

SDK 核对以本机 `ets/component/*.d.ts` 与 `oh-uni-package.json` 为准，当前独立验证 SDK 为 API 26、版本 `26.0.0.105`。`WithThemeAttribute` 无 `CommonMethod` 继承，@since 12；`TabContentAttribute` 继承 `CommonMethod`；`allowForceDark` 声明 @since 21。只使用已读取声明的支持/继承和 @since，参数重载与运行时生效不是类型检查结果。

本地来源：

- `harmonyos-ui-dev-debug-tuning/text/07-high-performance.md`：布局简化、状态精控与 Profiler/Trace 验证。
- 同目录 `17-rendering-list-performance.md`：全量动态列表、稳定键与高频序列化风险。
- 同目录 `18-startup-resource-performance.md`：包体积风险、项目根 overrides（ohpm 1.4.0+）。
- `harmonyos-ui-rendering-control/text/02-foreach.md`：唯一稳定 key、索引 key 风险。
- `harmonyos-localization-kit/text/14-localization-resources-and-translatability.md`：字符串资源与格式占位符。
- `harmonyos-arkui-theme/text/03-app-color-mode-and-theme-switching.md`：base/dark 同名颜色与系统资源。
- V1/V2 装饰器边界、模块依赖方向使用项目专项状态管理/工程范式知识库。

工程资源仅比较默认 `src/main/resources` 的 string 与固定色值。系统回退 base 不等于翻译完整；不变色无 dark 副本是审查风险而非编译错误。复数、媒体、别名、限定词/target 资源、翻译语义及真机对比度保持 missing。参数化版本、外部依赖、远端漏洞/许可证和未读传递依赖保持 missing。AST 仅覆盖传入源码，不能声称整个工程源码通过。动态帧率、首帧耗时、实际刷新次数和最终包体积需独立真机/构建证据。
