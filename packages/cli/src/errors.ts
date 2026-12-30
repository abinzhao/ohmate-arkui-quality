/**
 * 用户可见错误码目录。
 *
 * 核心抛出的错误码有数百个，逐一罗列没有意义；这里只收录用户需要采取动作的
 * 高频码，并为其余码提供按前缀归类的解释。`quallens explain` 与
 * `docs/errors.md` 都从这里生成，避免文档与 CLI 各写一套。
 */
export interface ErrorEntry { code: string; title: string; action: string; commands?: string[] }
export interface ErrorFamily { prefix: string; title: string; action: string }

export const errorCatalog: ErrorEntry[] = [
  { code: 'PROJECT_PATH', title: '--project 路径不存在、不可读或不是目录', action: '确认路径存在，并指向包含 build-profile.json5 / oh-package.json5 的工程根目录', commands: ['doctor', 'project'] },
  { code: 'PROJECT_NOT_FOUND', title: '当前目录不是 HarmonyOS 工程', action: '在工程根目录执行，或用 --project 指定', commands: ['project', 'scan'] },
  { code: 'PROJECT_INCOMPLETE', title: '工程识别不完整（缺少模块或产品声明）', action: '按返回的 missing 补齐 build-profile.json5、oh-package.json5 与模块声明', commands: ['project'] },
  { code: 'CLI_ARGUMENT', title: '命令或参数不合法', action: '按提示修正；quallens <command> --help 查看该命令的取值与开关', commands: ['help'] },
  { code: 'CLI_INPUT', title: '输入文件不可读或超出上限', action: '确认路径在工程内、是普通文件且未超过日志 2 MiB / 文本 32 KiB 上限', commands: ['analyze', 'report summary'] },
  { code: 'CLI_INPUT_UTF8', title: '输入不是合法 UTF-8', action: '转成 UTF-8 文本后重试' },
  { code: 'CLI_INPUT_LIMIT', title: '输入超过大小上限', action: '截取相关时间段或改用更小的日志片段' },
  { code: 'CLI_OUTPUT_LIMIT', title: '单次输出超过 8 MiB', action: '缩小范围（--file / --product）或分批执行' },
  { code: 'CLI_FAILED', title: '命令执行失败且未归类', action: '用 --format json 查看完整错误，并按缺陷模板报告' },
  { code: 'APPROVAL_TTY_REQUIRED', title: '副作用操作需要真实终端批准', action: '在真实 TTY 中加 --apply 执行并输入请求 ID；管道和重定向不能批准' },
  { code: 'APPROVAL_ID', title: '批准的请求 ID 不匹配', action: '复制终端显示的请求 ID 原样输入' },
  { code: 'CANCELLED', title: '任务被取消', action: '重新执行；已写入的产物不会回滚，必要时用 fix revert 撤销' },
  { code: 'MODEL_REQUIRED', title: '未选择默认模型', action: '在设置→模型中选择模型，或使用 model settings', commands: ['model settings', 'probe'] },
  { code: 'MODEL_CREDENTIAL', title: '模型 API Key 缺失或无效', action: '在 IDE 模型设置录入，或在终端执行 model settings set --apply', commands: ['probe', 'model settings'] },
  { code: 'MODEL_SETTINGS_UPGRADE', title: '旧的模型凭据命令已停用', action: '使用 model settings；更新后重新录入一次 API Key' },
  { code: 'MODEL_SETTINGS_CONFLICT', title: '模型设置已修改', action: '重新读取 model settings status 后保存' },
  { code: 'MODEL_SETTINGS_CHANGED', title: '本次使用的模型设置已变化', action: '刷新模型设置后重试' },
  { code: 'MODEL_ENDPOINT', title: '模型端点不可达或返回错误', action: '检查网络、URL 与代理；本地模型确认服务已启动', commands: ['probe'] },
  { code: 'MODEL_TIMEOUT', title: '模型请求超时', action: '缩小上下文或重试；长任务可先 --no-model 取确定性结果' },
  { code: 'MODEL_OUTPUT_LIMIT', title: '模型输出超出预算被截断', action: '缩小问题范围，或使用 --compact 获取有界结果' },
  { code: 'MODEL_INCOMPLETE', title: '模型回答不完整', action: '重试或拆分问题；结论仍以确定性结果为准' },
  { code: 'CONFIG_CONFLICT', title: '配置已被其他进程修改', action: '重新读取 config show 的 revision 后再提交' },
  { code: 'FIX_SOURCE_CHANGED', title: '源码在预览后发生变化', action: '重新执行 fix preview 生成新计划' },
  { code: 'FIX_NOT_APPLICABLE', title: '该位置没有可用的安全修复', action: '先执行 fix preview 确认存在计划；跨文件修复不在范围内' },
  { code: 'BASELINE_MISSING', title: '--baseline 指定的基线文件不存在', action: '先运行 quallens baseline write 生成基线，或去掉 --baseline', commands: ['baseline write', 'scan'] },
  { code: 'BASELINE_PROJECT', title: '基线与当前工程不匹配', action: '基线绑定工程身份；切换或复制工程后重新执行 baseline write', commands: ['baseline write'] },
  { code: 'BASELINE_FORMAT', title: '基线文件内容不合法', action: '支持 quallens.baseline/1 和 /2；使用 baseline write --dry-run 预览重建', commands: ['baseline write'] },
  { code: 'BASELINE_INCOMPLETE', title: '扫描未完成，不能写成基线', action: '先按 missing 补齐 SDK、解析器或工程声明，再执行 baseline write' },
  { code: 'THREAD_LIMIT', title: '会话线程数量达到上限', action: '用 threads list 查看，threads prune 清理过期临时线程' },
  { code: 'RESOURCE_BUSY', title: '同一资源正被其他任务占用', action: '等待当前任务结束后重试' },
  { code: 'TOOL_BUSY', title: '工具调用尚未结束', action: '等待后重试' },
  { code: 'CLI_UNAVAILABLE', title: '未找到 DevEco CLI', action: '执行 environment install --apply，或设置 QUALLENS_DEVECO_CLI', commands: ['environment check', 'doctor'] },
  { code: 'DEVECO_CLI_INCOMPATIBLE', title: '当前 DevEco CLI 版本不满足所需命令', action: '升级 DevEco CLI，或指定兼容版本' },
  { code: 'DEVICE_CAPABILITY_UNAVAILABLE', title: '设备或 hdc 不可用', action: '确认设备已连接并授权，或启动模拟器', commands: ['device list', 'emulator list'] },
  { code: 'DEVICE_EMULATOR_NOT_READY', title: '模拟器尚未完成启动', action: '等待 UI 就绪后重试' },
  { code: 'CRASH_PATH', title: '崩溃日志路径不在工程内或类型不支持', action: '把 faultlog 或采样栈文件放入工程内再分析' },
  { code: 'CRASH_LOG_JSON', title: '官方 log 输出不是可解析的崩溃 JSON', action: '升级 DevEco CLI，或改用 --mode stack 分析采样栈文本' },
  { code: 'TEST_ARGUMENT', title: '测试执行参数不合法', action: '确认 --module / --type / --scope 与工程模块一致', commands: ['test run'] },
  { code: 'GOVERNANCE_OPERATION', title: '治理子命令不受支持', action: '使用 govern 后列出的 14 个操作之一', commands: ['help'] },
  { code: 'APPGALLERY_OUTPUT_PATH', title: '上架预检输出路径不可写', action: '改用工程内可写目录，例如 .quallens/reports/review' },
  { code: 'KNOWLEDGE_RANGE', title: '知识库读取范围越界', action: '先 docs catalog / docs search 取得有效 ID 与行范围', commands: ['docs catalog', 'docs search'] },
  { code: 'STORAGE_PERMISSION', title: '本地存储无写权限', action: '检查 ~/.quallens 与工程 .quallens 目录权限' }
];

export const errorFamilies: ErrorFamily[] = [
  { prefix: 'SCAN_', title: '工程扫描输入或范围问题', action: '确认 --file 在工程内、工程含 SDK 与模块声明，并查看 missing' },
  { prefix: 'DEEP_', title: '深度分析输入问题', action: '确认输入是工程内普通文件且格式与 --input 声明一致' },
  { prefix: 'HEAVY_', title: '重型分析工具不可用或输入不合法', action: '执行 heavy status 检查本地工具链' },
  { prefix: 'GOVERN_', title: '治理分析输入不足', action: '补齐报告、归档或变更清单后重试' },
  { prefix: 'BASELINE_', title: '问题基线读取或生成失败', action: '检查基线路径与内容，必要时重新执行 baseline write' },
  { prefix: 'APGALLERY_', title: '上架预检输入或材料问题', action: '按 missing 补齐 metadata、隐私政策、截图或 HAP' },
  { prefix: 'ASSET_', title: '发布素材参数或图片问题', action: '用 assets validate 先校验截图与文案边界' },
  { prefix: 'DESIGN_', title: '设计审阅或 UI 设计输入问题', action: '确认工程可解析，并补齐结构化 UI 文档' },
  { prefix: 'DOCS_', title: '文档检索或生成输入问题', action: '确认文档 ID、source 与文件路径' },
  { prefix: 'MEMORY_', title: '记忆文件过期或格式不符', action: '执行 memory show 查看状态，必要时 memory review' },
  { prefix: 'EVOLUTION_', title: '改进候选状态不允许当前操作', action: '用 evolution list 查看候选状态后再操作' },
  { prefix: 'RUNTIME_', title: '受管运行时安装或切换问题', action: 'runtime check 查看状态；未完成事务用 runtime recover' },
  { prefix: 'ENVIRONMENT_', title: '诊断环境安装或下载问题', action: '检查网络与目标目录，必要时 --offline' },
  { prefix: 'ZIP', title: '归档读写失败', action: '确认文件完整、未被占用且格式受支持' },
  { prefix: 'ARCHIVE_LIMIT', title: '归档超出大小或条目上限', action: '缩小输入范围' },
  { prefix: 'INPUT', title: '输入参数不满足契约', action: '按提示修正字段与上限' },
  { prefix: 'LIMIT', title: '参数超出允许范围', action: '按提示调整到允许区间' },
  { prefix: 'SIZE', title: '大小超出上限', action: '缩小输入或分批处理' },
  { prefix: 'STALE', title: '数据已过期', action: '重新读取或重新执行' },
  { prefix: 'CONFLICT', title: '并发修改冲突', action: '重新读取最新状态后重试' },
  { prefix: 'CONFIG', title: '配置校验或版本问题', action: '用 config show 检查当前配置后重新提交' }
];

export interface ErrorExplanation { code: string; known: boolean; title: string; action: string; family?: string }

export function explainError(raw: string): ErrorExplanation {
  const code = raw.trim().toUpperCase();
  const entry = errorCatalog.find(item => item.code === code);
  if (entry) return { code, known: true, title: entry.title, action: entry.action };
  const family = errorFamilies.find(item => code.startsWith(item.prefix));
  if (family) return { code, known: true, family: family.prefix, title: family.title, action: family.action };
  return { code, known: false, title: '未收录的错误码', action: '用 --format json 查看完整错误；按缺陷模板报告并附命令、环境与脱敏输出' };
}
