package io.ohmate.ui

import com.google.gson.JsonObject
import com.google.gson.JsonArray
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.DocumentAdapter
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Dimension
import java.nio.file.Path
import javax.swing.*
import javax.swing.event.DocumentEvent

private data class ToolField(val id: String, val label: String, val initial: String = "", val number: Boolean = false,
                             val choices: List<String> = emptyList(), val optional: Boolean = false,
                             val file: Boolean = false, val array: Boolean = false, val decimal: Boolean = false)
private data class ToolForm(val id: String, val label: String, val hint: String, val fields: List<ToolField> = emptyList()) {
    override fun toString() = label
}
/** 表单只映射已登记参数，不拼命令；副作用统一转任务页核对审批。 */
class RuntimeToolsPanel @JvmOverloads constructor(private val request: (JsonObject) -> Unit, private val projectRoot: String? = null) : JPanel(BorderLayout(0, 8)) {
    private fun t(zh: String, en: String) = WorkbenchText.text(zh, en)
    private fun input() = ToolField("input", t("诊断资料", "Diagnostic input"), file = true)
    private fun baseline() = ToolField("baseline", t("对照资料（可选）", "Baseline (optional)"), optional = true, file = true)
    private fun comparison() = ToolField("identity", t("采集条件清单（可选）", "Capture conditions (optional)"), optional = true, file = true)
    private val analysisHint = t("选择当前工程内的诊断资料。原始文件保持不变；无需模型即可分析。", "Select diagnostic files inside this project. Originals are preserved; no model is required.")
    private val governanceHint = t("只读检查当前工程。可选资料用于补充实测证据；缺少资料时会标明待核验项。", "Read-only project checks. Optional reports supply measurements; missing evidence remains explicit.")
    private val forms = listOf(
        ToolForm("deep.sourcemap", t("还原 JS 崩溃位置", "Restore JS crash locations"), analysisHint,
            listOf(input(), ToolField("map", "SourceMap", file = true),
                ToolField("identity", t("构建资料清单（可选）", "Build identity manifest (optional)"), optional = true, file = true),
                ToolField("nameCache", t("混淆名称缓存（可选）", "Name cache (optional)"), optional = true, file = true))),
        ToolForm("deep.freeze", t("分析卡死日志", "Analyze freeze logs"), analysisHint, listOf(input())),
        ToolForm("deep.fd", t("分析句柄增长", "Analyze file descriptors"), analysisHint, listOf(input(), baseline(), comparison())),
        ToolForm("deep.heap", t("查看内存持有链", "Inspect heap retaining paths"), analysisHint,
            listOf(input(), baseline(), comparison(), ToolField("nodeIds", t("对象 ID（逗号分隔，可选）", "Object IDs (comma separated, optional)"),
                number = true, optional = true, array = true))),
        ToolForm("deep.trace", t("分析帧耗时", "Analyze frame timing"), analysisHint,
            listOf(input(), baseline(), comparison(), ToolField("pid", t("应用进程 PID（可选）", "App PID (optional)"), number = true, optional = true),
                ToolField("frameBudgetMs", t("帧预算（毫秒，可选）", "Frame budget (ms, optional)"), number = true, optional = true, decimal = true)))
    ) + listOf(
        "impact" to t("变更影响与回归", "Change impact & regression"), "tests" to t("测试质量", "Test quality"),
        "privacy" to t("隐私与权限", "Privacy & permissions"), "size" to t("构建与包体", "Build & package size"),
        "dependencies" to t("依赖与 API", "Dependencies & APIs"), "accessibility" to t("无障碍与本地化", "Accessibility & localization"),
        "lifecycle" to t("资源生命周期", "Resource lifecycle"), "power" to t("功耗与后台", "Power & background")
    ).map { (id, label) ->
        ToolForm("govern.$id", label, governanceHint, buildList {
            add(ToolField("product", t("产品（可选，默认当前工程）", "Product (optional)"), optional = true))
            if (id in setOf("impact", "tests")) add(ToolField("changedFiles",
                t("变更文件（逗号分隔，可选）", "Changed files (comma separated, optional)"), optional = true, array = true))
            if (id in setOf("tests", "privacy", "size", "lifecycle", "power")) add(ToolField("report",
                t("检查报告（可选）", "Report (optional)"), optional = true, file = true))
            if (id in setOf("size", "power")) add(baseline())
            if (id == "size") {
                add(ToolField("archive", t("HAP / HSP（可选）", "HAP / HSP (optional)"), optional = true, file = true))
                add(ToolField("baselineArchive", t("对照 HAP / HSP（可选）", "Baseline HAP / HSP (optional)"), optional = true, file = true))
            }
            if (id == "accessibility") add(ToolField("requiredLocales",
                t("目标语言（如 zh_CN,en_US，可选）", "Target locales (e.g. zh_CN,en_US, optional)"), optional = true, array = true))
        })
    } + listOf(
        ToolForm("heavy.status", t("重型分析工具状态", "Heavy analyzer status"), t("检查随包脚本、Python 与当前平台支持。", "Check bundled scripts, Python and platform support.")),
        ToolForm("heavy.heap", t("Heap 快照聚类", "Heap clustering"), analysisHint,
            listOf(input(), ToolField("mode", t("分析方式", "Mode"), "single", choices = listOf("single", "batch", "multi")))),
        ToolForm("heavy.compare", t("Heap 版本对比", "Heap version comparison"), analysisHint,
            listOf(input(), ToolField("baseline", t("基线文件或目录", "Baseline file or directory")),
                ToolField("mode", t("对比方式", "Comparison mode"), "standard", choices = listOf("standard", "experimental")))),
        ToolForm("heavy.native", t("Native 崩溃提取", "Native crash extraction"), analysisHint, listOf(input())),
        ToolForm("heavy.hilog", t("提取故障日志中的 HiLog", "Extract faultlog HiLog"), analysisHint, listOf(input())),
        ToolForm("heavy.rawheap", t("Rawheap 转快照", "Convert rawheap"), analysisHint, listOf(input())),
        ToolForm("heavy.nativeStacks", t("Heap 对象关联 Native 栈", "Heap object native stacks"),
            analysisHint + t(" 需八字段 Ark 快照、已有 native hook DB 和文本地址映射；同名栈为候选，暂不转换 htrace。",
                " Requires an eight-field Ark snapshot, native hook DB and text address map. Same-name stacks are candidates; htrace conversion is unavailable."),
            listOf(input(), ToolField("database", t("Native hook DB 路径", "Native hook DB path")),
                ToolField("map", t("JS 地址映射路径", "JS address map path")), ToolField("nodeIds", t("对象 ID（逗号分隔）", "Node IDs (comma separated)")))),
        ToolForm("heavy.symbolize", t("Native 地址符号化", "Symbolize native address"),
            analysisHint + t(" 需要本机 DevEco LLVM 工具。", " Requires local DevEco LLVM tools."),
            listOf(input(), ToolField("offset", t("PC 偏移（十六进制）", "PC offset (hex)")))),
        ToolForm("heavy.matchSo", t("核对 SO Build ID", "Verify SO build ID"),
            analysisHint + t(" 需要本机 llvm-readelf。", " Requires local llvm-readelf."),
            listOf(input(), ToolField("buildId", t("日志 Build ID", "Build ID from log")))),
        ToolForm("device.list", t("已连接设备", "Connected devices"), t("只读取设备目录；复制目标 ID 后可采集日志。", "Read the device catalog. Use its device ID to capture logs.")),
        ToolForm("emulator.list", t("已有模拟器", "Existing emulators"), t("只列出现有实例，不下载镜像。", "List existing instances; no image download.")),
        ToolForm("emulator.start", t("启动模拟器", "Start emulator"), t("仅指定已停止的现有实例；下一步审批。", "An existing stopped instance only; approval follows."),
            listOf(ToolField("name", t("实例名称", "Instance name")))),
        ToolForm("emulator.stop", t("停止模拟器", "Stop emulator"), t("仅指定正在运行的实例；下一步审批，不清除数据。", "A running instance only; approval follows, without clearing data."),
            listOf(ToolField("name", t("实例名称", "Instance name")))),
        ToolForm("device.logs", t("采集应用日志", "Capture app logs"), t("按设备、应用、级别和时间采集；持续观察最多300秒。空结果不证明无故障。",
            "Filter by device, app, level and time. Follow for up to 300 seconds. Empty results do not prove absence of faults."),
            listOf(ToolField("device", t("设备 ID", "Device ID")), ToolField("bundleName", t("应用 bundleName", "App bundleName")),
                ToolField("level", t("级别", "Level"), "E", choices = listOf("D", "I", "W", "E", "F")),
                ToolField("fromSeconds", t("回看秒数", "Lookback seconds"), "300", true),
                ToolField("tail", t("最多条数", "Maximum entries"), "200", true),
                ToolField("followSeconds", t("持续秒数（0 为单次）", "Follow seconds (0 for one shot)"), "0", true))),
        ToolForm("localDocs.catalog", t("本机文档目录", "Local docs catalog"), t("读取已安装 DevEco 文档包；缺失不自动下载，与内置知识分开。", "Read installed DevEco docs; no automatic download. Separate from bundled knowledge.")),
        ToolForm("localDocs.search", t("搜索本机文档", "Search local docs"), t("仅搜索本机已安装包；保留工具版本、来源与输出hash。", "Search locally installed docs with version, source and output hash."),
            listOf(ToolField("query", t("关键词", "Query")))),
        ToolForm("localDocs.read", t("阅读本机文档", "Read local docs"), t("使用目录或搜索返回的文档 ID。", "Use a document ID returned by catalog or search."),
            listOf(ToolField("id", t("文档 ID", "Document ID")))),
        ToolForm("scaffold.preview", t("脚手架预览", "Scaffold preview"), t("校验空目标并展示官方创建参数；本入口不创建工程或安装依赖。", "Check an empty target and show official creation arguments. Does not create projects or install dependencies."),
            listOf(ToolField("target", t("目标绝对路径", "Absolute target path")), ToolField("name", t("ASCII 工程名", "ASCII project name")),
                ToolField("apiLevel", t("API 级别", "API level"), "26", true),
                ToolField("deviceType", t("设备类型", "Device type"), "phone", choices = listOf("phone", "tablet", "2in1", "car", "wearable", "tv"))))
    )
    private val group = JComboBox(arrayOf(t("深度诊断", "Deep diagnostics"), t("质量治理", "Quality governance"), t("辅助工具", "Supporting tools"))).apply {
        name = "ohmate.tool-group"; accessibleContext.accessibleName = t("任务分类", "Task category")
    }
    private val choice = JComboBox<ToolForm>().apply {
        name = "ohmate.tool-choice"; minimumSize = Dimension(0, 28); accessibleContext.accessibleName = t("操作", "Operation")
    }
    private val fields = linkedMapOf<ToolField, JComponent>()
    private val drafts = HashMap<String, Map<String, String>>()
    private var previous: ToolForm? = null
    private var busy = false
    private var switching = false
    private val form = WorkbenchScrollPanel().apply { isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS) }
    private val message = WorkbenchStyles.note("")
    private val run = WorkbenchStyles.primary(WorkbenchStyles.button(t("执行", "Run"), "ohmate.tool-run") { submit() })
    init {
        name = "ohmate.runtime-tools"; isOpaque = false; border = JBUI.Borders.empty(16, 20, 12, 20)
        add(JPanel(BorderLayout(0, 8)).apply {
            isOpaque = false; add(WorkbenchStyles.pageIntro(t("分析与工具", "Analysis & tools"),
                t("选择要解决的问题，再补充资料。结果会保留在任务历史中。", "Choose a task and supply its inputs. Results remain in task history.")), BorderLayout.NORTH)
            add(JPanel(java.awt.GridLayout(2, 1, 0, JBUI.scale(8))).apply { isOpaque = false; add(group); add(choice) }, BorderLayout.CENTER)
        }, BorderLayout.NORTH)
        add(JBScrollPane(form).apply { border = JBUI.Borders.empty(); viewport.background = WorkbenchStyles.canvas
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER }, BorderLayout.CENTER)
        add(JPanel(BorderLayout()).apply { isOpaque = false; add(message, BorderLayout.CENTER)
            add(JPanel(WrapLayout()).apply { isOpaque = false; add(run) }, BorderLayout.SOUTH) }, BorderLayout.SOUTH)
        choice.addActionListener { if (!switching && choice.selectedItem != null) render() }
        group.addActionListener { changeGroup() }; changeGroup()
    }
    fun select(id: String) {
        val selected = forms.firstOrNull { it.id == id } ?: return
        group.selectedIndex = category(id); choice.selectedItem = selected
    }
    fun category(index: Int) { group.selectedIndex = index }
    private fun category(id: String) = if (id.startsWith("deep.")) 0 else if (id.startsWith("govern.")) 1 else 2
    fun title(id: String): String = forms.firstOrNull { it.id == id }?.label ?: t("工具操作", "Tool action")
    fun loading(value: Boolean) { busy = value; updateRun() }
    private fun saveDraft() { previous?.let { drafts[it.id] = fields.map { (field, input) -> field.id to value(input) }.toMap() } }
    private fun changeGroup() {
        saveDraft(); previous = null; switching = true
        choice.model = DefaultComboBoxModel(forms.filter { category(it.id) == group.selectedIndex }.toTypedArray())
        switching = false; render()
    }
    private fun value(input: JComponent) = if (input is JTextField) input.text else (input as JComboBox<*>).selectedItem.toString()
    private fun render() {
        saveDraft()
        val selected = choice.selectedItem as ToolForm; previous = selected; fields.clear(); form.removeAll()
        choice.toolTipText = selected.label
        group.toolTipText = group.selectedItem.toString()
        form.add(QualityText(selected.label, 13f, true).apply { foreground = WorkbenchStyles.text })
        form.add(WorkbenchStyles.note(selected.hint))
        for (field in selected.fields) {
            val stored = drafts[selected.id]?.get(field.id) ?: field.initial
            val input: JComponent = if (field.choices.isEmpty()) JTextField(stored)
                else JComboBox(field.choices.toTypedArray()).apply { selectedItem = stored }
            input.name = "ohmate.tool-${field.id}"; input.accessibleContext.accessibleName = field.label
            input.minimumSize = Dimension(0, 28); fields[field] = input
            if (input is JTextField) input.document.addDocumentListener(object : DocumentAdapter() {
                override fun textChanged(event: DocumentEvent) { updateRun() }
            })
            form.add(Box.createVerticalStrut(JBUI.scale(10)))
            form.add(object : JPanel(BorderLayout(0, 4)) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false
                add(QualityText(field.label, 13f).apply { foreground = WorkbenchStyles.text }, BorderLayout.NORTH)
                add(JPanel(BorderLayout(JBUI.scale(4), 0)).apply {
                    isOpaque = false; add(input, BorderLayout.CENTER)
                    if (field.file) add(WorkbenchStyles.button(t("选择…", "Choose…"), "ohmate.tool-browse-${field.id}") {
                        val chooser = JFileChooser(projectRoot).apply { fileSelectionMode = JFileChooser.FILES_AND_DIRECTORIES }
                        if (chooser.showOpenDialog(this@RuntimeToolsPanel) == JFileChooser.APPROVE_OPTION) {
                            val selectedPath = chooser.selectedFile.toPath().toAbsolutePath().normalize()
                            val root = projectRoot?.let { Path.of(it).toAbsolutePath().normalize() }
                            if (root != null && selectedPath.startsWith(root)) (input as JTextField).text = root.relativize(selectedPath).toString()
                            else message.text = t("请选择当前工程内的资料。", "Choose a file inside this project.")
                        }
                    }, BorderLayout.EAST)
                }, BorderLayout.CENTER)
            })
        }
        form.add(Box.createVerticalGlue())
        run.text = if (selected.id == "scaffold.preview") t("预览", "Preview")
            else if (selected.id.startsWith("deep.") || selected.id.startsWith("govern.")) t("开始分析", "Run analysis")
            else t("执行", "Run")
        message.text = ""; updateRun(); revalidate(); repaint()
    }
    private fun updateRun() {
        val valid = fields.all { (field, input) -> field.optional || value(input).isNotBlank() }
        run.isEnabled = !busy && valid
        run.toolTipText = if (busy) t("已有工具任务运行中", "A tool task is running")
            else if (!valid) t("请填写必填资料", "Supply the required inputs") else run.text
    }
    private fun submit() {
        runCatching {
            val args = JsonObject()
            for ((field, input) in fields) {
                val text = value(input).trim()
                if (text.isEmpty() && field.optional) continue
                require(text.isNotEmpty() && '\u0000' !in text) { "${field.label}: ${t("请输入有效值", "Enter a value")}" }
                if (field.array) args.add(field.id, JsonArray().apply {
                    text.split(',').map(String::trim).filter(String::isNotEmpty).distinct().forEach { entry ->
                        if (field.number) add(entry.toLongOrNull() ?: error(t("对象 ID 必须为整数", "Object ID must be an integer"))) else add(entry)
                    }
                    require(size() > 0) { t("列表不能为空", "List cannot be empty") }
                })
                else if (field.decimal) args.addProperty(field.id, text.toDoubleOrNull()?.takeIf { it.isFinite() && it in 1.0..1000.0 }
                    ?: error(t("帧预算需在 1–1000 毫秒之间", "Frame budget must be 1–1000 ms")))
                else if (field.number) args.addProperty(field.id, text.toIntOrNull() ?: error("${field.label}: ${t("请输入整数", "Enter an integer")}"))
                else args.addProperty(field.id, text)
            }
            request(JsonObject().apply {
                addProperty("operation", "toolchain.execute"); addProperty("toolId", (choice.selectedItem as ToolForm).id); add("arguments", args)
            })
        }.onFailure { message.text = it.message.orEmpty() }
    }
}
