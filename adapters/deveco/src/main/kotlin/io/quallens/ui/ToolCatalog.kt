package io.quallens.ui

/** 工具表单字段；仅映射已登记参数，不拼命令。 */
internal data class ToolField(val id: String, val label: String, val initial: String = "", val number: Boolean = false,
                             val choices: List<String> = emptyList(), val optional: Boolean = false,
                             val file: Boolean = false, val array: Boolean = false, val decimal: Boolean = false)

/** 工具表单描述；分组是显式字段，不再靠 id 前缀推断。 */
internal data class ToolForm(val id: String, val label: String, val hint: String, val group: ToolGroup,
                             val fields: List<ToolField> = emptyList()) {
    override fun toString() = label
}

internal enum class ToolGroup(val zh: String, val en: String) {
    DEEP("深度诊断", "Deep diagnostics"),
    GOVERN("质量治理", "Quality governance"),
    SUPPORT("辅助工具", "Supporting tools")
}

/**
 * 工具目录是新增工具的唯一改动点：增加一条 ToolForm 即可，
 * 面板分组、选择器、草稿与提交逻辑统一渲染。
 */
internal object ToolCatalog {
    private fun t(zh: String, en: String) = WorkbenchText.text(zh, en)
    private fun input() = ToolField("input", t("诊断资料", "Diagnostic input"), file = true)
    private fun baseline() = ToolField("baseline", t("对照资料（可选）", "Baseline (optional)"), optional = true, file = true)
    private fun comparison() = ToolField("identity", t("采集条件清单（可选）", "Capture conditions (optional)"), optional = true, file = true)
    private val analysisHint = t("选择当前工程内的诊断资料。原始文件保持不变；无需模型即可分析。",
        "Select diagnostic files inside this project. Originals are preserved; no model is required.")
    private val governanceHint = t("只读检查当前工程。可选资料用于补充实测证据；缺少资料时会标明待核验项。",
        "Read-only project checks. Optional reports supply measurements; missing evidence remains explicit.")

    fun forms(): List<ToolForm> = deepForms() + governForms() + supportForms()

    private fun deepForms() = listOf(
        ToolForm("deep.sourcemap", t("还原 JS 崩溃位置", "Restore JS crash locations"), analysisHint, ToolGroup.DEEP,
            listOf(input(), ToolField("map", "SourceMap", file = true),
                ToolField("identity", t("构建资料清单（可选）", "Build identity manifest (optional)"), optional = true, file = true),
                ToolField("nameCache", t("混淆名称缓存（可选）", "Name cache (optional)"), optional = true, file = true))),
        ToolForm("deep.freeze", t("分析卡死日志", "Analyze freeze logs"), analysisHint, ToolGroup.DEEP, listOf(input())),
        ToolForm("deep.fd", t("分析句柄增长", "Analyze file descriptors"), analysisHint, ToolGroup.DEEP,
            listOf(input(), baseline(), comparison())),
        ToolForm("deep.heap", t("查看内存持有链", "Inspect heap retaining paths"), analysisHint, ToolGroup.DEEP,
            listOf(input(), baseline(), comparison(), ToolField("nodeIds", t("对象 ID（逗号分隔，可选）", "Object IDs (comma separated, optional)"),
                number = true, optional = true, array = true))),
        ToolForm("deep.trace", t("分析帧耗时", "Analyze frame timing"), analysisHint, ToolGroup.DEEP,
            listOf(input(), baseline(), comparison(), ToolField("pid", t("应用进程 PID（可选）", "App PID (optional)"), number = true, optional = true),
                ToolField("frameBudgetMs", t("帧预算（毫秒，可选）", "Frame budget (ms, optional)"), number = true, optional = true, decimal = true)))
    )

    private fun governForms() = listOf(
        "impact" to t("变更影响与回归", "Change impact & regression"), "tests" to t("测试质量", "Test quality"),
        "privacy" to t("隐私与权限", "Privacy & permissions"), "size" to t("构建与包体", "Build & package size"),
        "dependencies" to t("依赖与 API", "Dependencies & APIs"), "accessibility" to t("无障碍与本地化", "Accessibility & localization"),
        "lifecycle" to t("资源生命周期", "Resource lifecycle"), "power" to t("功耗与后台", "Power & background"),
        "release-config" to t("发布混淆配置", "Release obfuscation config"),
        "multidevice" to t("多设备适配", "Multi-device adaptation"),
        "app-config" to t("应用配置", "App configuration"),
        "migration" to t("状态管理迁移", "State migration"),
        "architecture" to t("架构分层", "Architecture"),
        "web-security" to t("Web 安全", "Web security")
    ).map { (id, label) ->
        ToolForm("govern.$id", label, governanceHint, ToolGroup.GOVERN, buildList {
            add(ToolField("product", t("产品（可选，默认当前工程）", "Product (optional)"), optional = true))
            if (id in setOf("impact", "tests")) add(ToolField("changedFiles",
                t("变更文件（逗号分隔，可选）", "Changed files (comma separated, optional)"), optional = true, array = true))
            if (id in setOf("tests", "privacy", "size", "lifecycle", "power")) add(ToolField("report",
                t("检查报告（可选）", "Report (optional)"), optional = true, file = true))
            if (id in setOf("size", "power")) add(baseline())
            if (id == "size") {
                add(ToolField("archive", t("HAP / HAR / HSP（可选）", "HAP / HAR / HSP (optional)"), optional = true, file = true))
                add(ToolField("baselineArchive", t("对照 HAP / HAR / HSP（可选）", "Baseline HAP / HAR / HSP (optional)"), optional = true, file = true))
            }
            if (id == "accessibility") add(ToolField("requiredLocales",
                t("目标语言（如 zh_CN,en_US，可选）", "Target locales (e.g. zh_CN,en_US, optional)"), optional = true, array = true))
        })
    }

    private fun supportForms() = listOf(
        ToolForm("quality.devecoCheck", t("官方静态检查", "Official static checks"),
            t("运行 DevEco CLI Code Linter / ArkTS 检查，返回文件、行、列、规则和修复建议；不修改源码。",
                "Run DevEco CLI Code Linter / ArkTS checks and return file, line, column, rule and fix guidance without editing source."),
            ToolGroup.GOVERN,
            listOf(ToolField("path", t("文件或目录（可选，默认当前工程）", "File or directory (optional)"), optional = true, file = true),
                ToolField("mode", t("检查类型", "Check type"), "both", choices = listOf("both", "lint", "arkts")))),
        ToolForm("quality.devecoCompat", t("API 兼容性定位", "API compatibility locations"),
            t("对比较新 SDK 的 API 变更并定位代码。目标版本必须晚于源版本；用 devecocli check compat versions 查看版本。",
                "Locate API changes for a newer SDK. The target must be newer than the source. List versions with devecocli check compat versions."),
            ToolGroup.GOVERN,
            listOf(ToolField("sourceVersion", t("源 SDK 版本", "Source SDK version")),
                ToolField("targetVersion", t("目标 SDK 版本", "Target SDK version")))),
        ToolForm("heavy.status", t("重型分析工具状态", "Heavy analyzer status"), t("检查随包脚本、Python 与当前平台支持。", "Check bundled scripts, Python and platform support."), ToolGroup.SUPPORT),
        ToolForm("heavy.heap", t("Heap 快照聚类", "Heap clustering"), analysisHint, ToolGroup.SUPPORT,
            listOf(input(), ToolField("mode", t("分析方式", "Mode"), "single", choices = listOf("single", "batch", "multi")))),
        ToolForm("heavy.compare", t("Heap 版本对比", "Heap version comparison"), analysisHint, ToolGroup.SUPPORT,
            listOf(input(), ToolField("baseline", t("基线文件或目录", "Baseline file or directory")),
                ToolField("mode", t("对比方式", "Comparison mode"), "standard", choices = listOf("standard", "experimental")))),
        ToolForm("heavy.native", t("Native 崩溃提取", "Native crash extraction"), analysisHint, ToolGroup.SUPPORT, listOf(input())),
        ToolForm("heavy.hilog", t("提取故障日志中的 HiLog", "Extract faultlog HiLog"), analysisHint, ToolGroup.SUPPORT, listOf(input())),
        ToolForm("heavy.rawheap", t("Rawheap 转快照", "Convert rawheap"), analysisHint, ToolGroup.SUPPORT, listOf(input())),
        ToolForm("heavy.nativeStacks", t("Heap 对象关联 Native 栈", "Heap object native stacks"),
            analysisHint + t(" 需八字段 Ark 快照、已有 native hook DB 和文本地址映射；同名栈为候选，暂不转换 htrace。",
                " Requires an eight-field Ark snapshot, native hook DB and text address map. Same-name stacks are candidates; htrace conversion is unavailable."),
            ToolGroup.SUPPORT,
            listOf(input(), ToolField("database", t("Native hook DB 路径", "Native hook DB path")),
                ToolField("map", t("JS 地址映射路径", "JS address map path")), ToolField("nodeIds", t("对象 ID（逗号分隔）", "Node IDs (comma separated)")))),
        ToolForm("heavy.symbolize", t("Native 地址符号化", "Symbolize native address"),
            analysisHint + t(" 需要本机 DevEco LLVM 工具。", " Requires local DevEco LLVM tools."),
            ToolGroup.SUPPORT,
            listOf(input(), ToolField("offset", t("PC 偏移（十六进制）", "PC offset (hex)")))),
        ToolForm("heavy.matchSo", t("核对 SO Build ID", "Verify SO build ID"),
            analysisHint + t(" 需要本机 llvm-readelf。", " Requires local llvm-readelf."),
            ToolGroup.SUPPORT,
            listOf(input(), ToolField("buildId", t("日志 Build ID", "Build ID from log")))),
        ToolForm("device.list", t("已连接设备", "Connected devices"), t("只读取设备目录；复制目标 ID 后可采集日志。", "Read the device catalog. Use its device ID to capture logs."), ToolGroup.SUPPORT),
        ToolForm("crash.collect", t("采集故障证据", "Capture fault evidence"),
            t("先在「已连接设备」确认目标。填写应用包名和观察窗，审批后只读取故障日志。历史或空日志不能证明修复。",
                "Check Connected devices first. Enter the app bundle and observation window. Approval only reads fault logs; old or empty logs do not verify a fix."),
            ToolGroup.SUPPORT, listOf(ToolField("device", t("设备 ID", "Device ID")),
                ToolField("bundleName", t("应用包名（含同包子进程）", "App bundle (includes app subprocesses)")),
                ToolField("fromSeconds", t("观察窗起点（向前秒数）", "Window start (seconds ago)"), "600", true),
                ToolField("toSeconds", t("观察窗终点（向前秒数）", "Window end (seconds ago)"), "0", true))),
        ToolForm("emulator.list", t("已有模拟器", "Existing emulators"), t("只列出现有实例，不下载镜像。", "List existing instances; no image download."), ToolGroup.SUPPORT),
        ToolForm("emulator.start", t("启动模拟器", "Start emulator"), t("仅指定已停止的现有实例；下一步审批。", "An existing stopped instance only; approval follows."),
            ToolGroup.SUPPORT, listOf(ToolField("name", t("实例名称", "Instance name")))),
        ToolForm("emulator.stop", t("停止模拟器", "Stop emulator"), t("仅指定正在运行的实例；下一步审批，不清除数据。", "A running instance only; approval follows, without clearing data."),
            ToolGroup.SUPPORT, listOf(ToolField("name", t("实例名称", "Instance name")))),
        ToolForm("device.logs", t("采集应用日志", "Capture app logs"), t("按设备、应用、级别和时间采集；持续观察最多300秒。空结果不证明无故障。",
            "Filter by device, app, level and time. Follow for up to 300 seconds. Empty results do not prove absence of faults."),
            ToolGroup.SUPPORT,
            listOf(ToolField("device", t("设备 ID", "Device ID")), ToolField("bundleName", t("应用 bundleName", "App bundleName")),
                ToolField("level", t("级别", "Level"), "E", choices = listOf("D", "I", "W", "E", "F")),
                ToolField("fromSeconds", t("回看秒数", "Lookback seconds"), "300", true),
                ToolField("tail", t("最多条数", "Maximum entries"), "200", true),
                ToolField("followSeconds", t("持续秒数（0 为单次）", "Follow seconds (0 for one shot)"), "0", true))),
        ToolForm("localDocs.catalog", t("本机文档目录", "Local docs catalog"), t("读取已安装 DevEco 文档包；缺失不自动下载，与内置知识分开。", "Read installed DevEco docs; no automatic download. Separate from bundled knowledge."), ToolGroup.SUPPORT),
        ToolForm("localDocs.search", t("搜索本机文档", "Search local docs"), t("仅搜索本机已安装包；保留工具版本、来源与输出hash。", "Search locally installed docs with version, source and output hash."),
            ToolGroup.SUPPORT, listOf(ToolField("query", t("关键词", "Query")))),
        ToolForm("localDocs.read", t("阅读本机文档", "Read local docs"), t("使用目录或搜索返回的文档 ID。", "Use a document ID returned by catalog or search."),
            ToolGroup.SUPPORT, listOf(ToolField("id", t("文档 ID", "Document ID")))),
        ToolForm("scaffold.preview", t("脚手架预览", "Scaffold preview"), t("校验空目标并展示官方创建参数；本入口不创建工程或安装依赖。", "Check an empty target and show official creation arguments. Does not create projects or install dependencies."),
            ToolGroup.SUPPORT,
            listOf(ToolField("target", t("目标绝对路径", "Absolute target path")), ToolField("name", t("ASCII 工程名", "ASCII project name")),
                ToolField("apiLevel", t("API 级别", "API level"), "26", true),
                ToolField("deviceType", t("设备类型", "Device type"), "phone", choices = listOf("phone", "tablet", "2in1", "car", "wearable", "tv"))))
    )
}
