<!-- 由 scripts/docs-errors.mjs 生成，请勿手工编辑；更新：pnpm docs:errors -->

# 错误码目录

`quallens explain <错误码>` 与本文档使用同一份目录（`packages/cli/src/errors.ts`）。
核心内部还会抛出更多细分码；未单列时按前缀归入下方「按前缀归类」。

## 常见错误码

| 错误码 | 含义 | 下一步 | 相关命令 |
|---|---|---|---|
| `PROJECT_PATH` | --project 路径不存在、不可读或不是目录 | 确认路径存在，并指向包含 build-profile.json5 / oh-package.json5 的工程根目录 | `doctor`、`project` |
| `PROJECT_NOT_FOUND` | 当前目录不是 HarmonyOS 工程 | 在工程根目录执行，或用 --project 指定 | `project`、`scan` |
| `PROJECT_INCOMPLETE` | 工程识别不完整（缺少模块或产品声明） | 按返回的 missing 补齐 build-profile.json5、oh-package.json5 与模块声明 | `project` |
| `CLI_ARGUMENT` | 命令或参数不合法 | 按提示修正；quallens <command> --help 查看该命令的取值与开关 | `help` |
| `CLI_INPUT` | 输入文件不可读或超出上限 | 确认路径在工程内、是普通文件且未超过日志 2 MiB / 文本 32 KiB 上限 | `analyze`、`report summary` |
| `CLI_INPUT_UTF8` | 输入不是合法 UTF-8 | 转成 UTF-8 文本后重试 | — |
| `CLI_INPUT_LIMIT` | 输入超过大小上限 | 截取相关时间段或改用更小的日志片段 | — |
| `CLI_OUTPUT_LIMIT` | 单次输出超过 8 MiB | 缩小范围（--file / --product）或分批执行 | — |
| `CLI_FAILED` | 命令执行失败且未归类 | 用 --format json 查看完整错误，并按缺陷模板报告 | — |
| `APPROVAL_TTY_REQUIRED` | 副作用操作需要真实终端批准 | 在真实 TTY 中加 --apply 执行并输入请求 ID；管道和重定向不能批准 | — |
| `APPROVAL_ID` | 批准的请求 ID 不匹配 | 复制终端显示的请求 ID 原样输入 | — |
| `CANCELLED` | 任务被取消 | 重新执行；已写入的产物不会回滚，必要时用 fix revert 撤销 | — |
| `MODEL_REQUIRED` | 未选择默认模型 | 在设置→模型中选择模型，或使用 model settings | `model settings`、`probe` |
| `MODEL_CREDENTIAL` | 模型 API Key 缺失或无效 | 在 IDE 模型设置录入，或在终端执行 model settings set --apply | `probe`、`model settings` |
| `MODEL_SETTINGS_UPGRADE` | 旧的模型凭据命令已停用 | 使用 model settings；更新后重新录入一次 API Key | — |
| `MODEL_SETTINGS_CONFLICT` | 模型设置已修改 | 重新读取 model settings status 后保存 | — |
| `MODEL_SETTINGS_CHANGED` | 本次使用的模型设置已变化 | 刷新模型设置后重试 | — |
| `MODEL_ENDPOINT` | 模型端点不可达或返回错误 | 检查网络、URL 与代理；本地模型确认服务已启动 | `probe` |
| `MODEL_TIMEOUT` | 模型请求超时 | 缩小上下文或重试；长任务可先 --no-model 取确定性结果 | — |
| `MODEL_OUTPUT_LIMIT` | 模型输出超出预算被截断 | 缩小问题范围，或使用 --compact 获取有界结果 | — |
| `MODEL_INCOMPLETE` | 模型回答不完整 | 重试或拆分问题；结论仍以确定性结果为准 | — |
| `CONFIG_CONFLICT` | 配置已被其他进程修改 | 重新读取 config show 的 revision 后再提交 | — |
| `FIX_SOURCE_CHANGED` | 源码在预览后发生变化 | 重新执行 fix preview 生成新计划 | — |
| `FIX_NOT_APPLICABLE` | 该位置没有可用的安全修复 | 先执行 fix preview 确认存在计划；跨文件修复不在范围内 | — |
| `BASELINE_MISSING` | --baseline 指定的基线文件不存在 | 先运行 quallens baseline write 生成基线，或去掉 --baseline | `baseline write`、`scan` |
| `BASELINE_PROJECT` | 基线与当前工程不匹配 | 基线绑定工程身份；切换或复制工程后重新执行 baseline write | `baseline write` |
| `BASELINE_FORMAT` | 基线文件内容不合法 | 支持 quallens.baseline/1 和 /2；使用 baseline write --dry-run 预览重建 | `baseline write` |
| `BASELINE_INCOMPLETE` | 扫描未完成，不能写成基线 | 先按 missing 补齐 SDK、解析器或工程声明，再执行 baseline write | — |
| `THREAD_LIMIT` | 会话线程数量达到上限 | 用 threads list 查看，threads prune 清理过期临时线程 | — |
| `RESOURCE_BUSY` | 同一资源正被其他任务占用 | 等待当前任务结束后重试 | — |
| `TOOL_BUSY` | 工具调用尚未结束 | 等待后重试 | — |
| `CLI_UNAVAILABLE` | 未找到 DevEco CLI | 执行 environment install --apply，或设置 QUALLENS_DEVECO_CLI | `environment check`、`doctor` |
| `DEVECO_CLI_INCOMPATIBLE` | 当前 DevEco CLI 版本不满足所需命令 | 升级 DevEco CLI，或指定兼容版本 | — |
| `DEVICE_CAPABILITY_UNAVAILABLE` | 设备或 hdc 不可用 | 确认设备已连接并授权，或启动模拟器 | `device list`、`emulator list` |
| `DEVICE_EMULATOR_NOT_READY` | 模拟器尚未完成启动 | 等待 UI 就绪后重试 | — |
| `CRASH_PATH` | 崩溃日志路径不在工程内或类型不支持 | 把 faultlog 或采样栈文件放入工程内再分析 | — |
| `CRASH_LOG_JSON` | 官方 log 输出不是可解析的崩溃 JSON | 升级 DevEco CLI，或改用 --mode stack 分析采样栈文本 | — |
| `TEST_ARGUMENT` | 测试执行参数不合法 | 确认 --module / --type / --scope 与工程模块一致 | `test run` |
| `GOVERNANCE_OPERATION` | 治理子命令不受支持 | 使用 govern 后列出的 14 个操作之一 | `help` |
| `APPGALLERY_OUTPUT_PATH` | 上架预检输出路径不可写 | 改用工程内可写目录，例如 .quallens/reports/review | — |
| `KNOWLEDGE_RANGE` | 知识库读取范围越界 | 先 docs catalog / docs search 取得有效 ID 与行范围 | `docs catalog`、`docs search` |
| `STORAGE_PERMISSION` | 本地存储无写权限 | 检查 ~/.quallens 与工程 .quallens 目录权限 | — |

## 按前缀归类

| 前缀 | 含义 | 下一步 |
|---|---|---|
| `SCAN_*` | 工程扫描输入或范围问题 | 确认 --file 在工程内、工程含 SDK 与模块声明，并查看 missing |
| `DEEP_*` | 深度分析输入问题 | 确认输入是工程内普通文件且格式与 --input 声明一致 |
| `HEAVY_*` | 重型分析工具不可用或输入不合法 | 执行 heavy status 检查本地工具链 |
| `GOVERN_*` | 治理分析输入不足 | 补齐报告、归档或变更清单后重试 |
| `BASELINE_*` | 问题基线读取或生成失败 | 检查基线路径与内容，必要时重新执行 baseline write |
| `APGALLERY_*` | 上架预检输入或材料问题 | 按 missing 补齐 metadata、隐私政策、截图或 HAP |
| `ASSET_*` | 发布素材参数或图片问题 | 用 assets validate 先校验截图与文案边界 |
| `DESIGN_*` | 设计审阅或 UI 设计输入问题 | 确认工程可解析，并补齐结构化 UI 文档 |
| `DOCS_*` | 文档检索或生成输入问题 | 确认文档 ID、source 与文件路径 |
| `MEMORY_*` | 记忆文件过期或格式不符 | 执行 memory show 查看状态，必要时 memory review |
| `EVOLUTION_*` | 改进候选状态不允许当前操作 | 用 evolution list 查看候选状态后再操作 |
| `RUNTIME_*` | 受管运行时安装或切换问题 | runtime check 查看状态；未完成事务用 runtime recover |
| `ENVIRONMENT_*` | 诊断环境安装或下载问题 | 检查网络与目标目录，必要时 --offline |
| `ZIP*` | 归档读写失败 | 确认文件完整、未被占用且格式受支持 |
| `ARCHIVE_LIMIT*` | 归档超出大小或条目上限 | 缩小输入范围 |
| `INPUT*` | 输入参数不满足契约 | 按提示修正字段与上限 |
| `LIMIT*` | 参数超出允许范围 | 按提示调整到允许区间 |
| `SIZE*` | 大小超出上限 | 缩小输入或分批处理 |
| `STALE*` | 数据已过期 | 重新读取或重新执行 |
| `CONFLICT*` | 并发修改冲突 | 重新读取最新状态后重试 |
| `CONFIG*` | 配置校验或版本问题 | 用 config show 检查当前配置后重新提交 |

## 退出码

| 退出码 | 含义 |
|---:|---|
| 0 | 完成 |
| 1 | 失败 |
| 2 | 不完整或待批准 |
| 130 | 取消 |
