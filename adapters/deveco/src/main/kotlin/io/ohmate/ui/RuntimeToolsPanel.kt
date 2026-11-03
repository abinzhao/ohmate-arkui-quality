package io.ohmate.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Dimension
import javax.swing.*

private data class ToolField(val id: String, val label: String, val initial: String = "", val number: Boolean = false,
                             val choices: List<String> = emptyList())
private data class ToolForm(val id: String, val label: String, val hint: String, val fields: List<ToolField> = emptyList()) {
    override fun toString() = label
}
/** 表单只映射已登记参数，不拼命令；副作用统一转任务页核对审批。 */
class RuntimeToolsPanel(private val request: (JsonObject) -> Unit) : JPanel(BorderLayout(0, 8)) {
    private fun t(zh: String, en: String) = WorkbenchText.text(zh, en)
    private fun input() = ToolField("input", t("输入文件或目录（工程相对路径）", "Input file or directory (project relative)"))
    private val analysisHint = t("先把诊断文件放入当前工程。分析保留原件，在副本上运行；报告保存在 .ohmate/analysis。", "Place diagnostics in this project. Analysis runs on copies; reports are saved in .ohmate/analysis.")
    private val forms = listOf(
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
    private val choice = JComboBox(forms.toTypedArray()).apply {
        name = "ohmate.tool-choice"; minimumSize = Dimension(0, 28); accessibleContext.accessibleName = t("操作", "Operation")
    }
    private val fields = linkedMapOf<ToolField, JComponent>()
    private val drafts = HashMap<String, Map<String, String>>()
    private var previous: ToolForm? = null
    private val form = WorkbenchScrollPanel().apply { isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS) }
    private val message = WorkbenchStyles.note("")
    private val run = WorkbenchStyles.primary(WorkbenchStyles.button(t("执行", "Run"), "ohmate.tool-run") { submit() })
    init {
        name = "ohmate.runtime-tools"; isOpaque = false; border = JBUI.Borders.empty(16, 20, 12, 20)
        add(JPanel(BorderLayout(0, 8)).apply {
            isOpaque = false; add(WorkbenchStyles.pageIntro(t("工具操作", "Tool actions"),
                t("本地重型分析、设备、日志与文档操作；有副作用的步骤在任务页审批。", "Local analysis, device, log and documentation tools. Side effects are approved on the task page.")), BorderLayout.NORTH)
            add(choice, BorderLayout.CENTER)
        }, BorderLayout.NORTH)
        add(JBScrollPane(form).apply { border = JBUI.Borders.empty(); horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER }, BorderLayout.CENTER)
        add(JPanel(BorderLayout()).apply { isOpaque = false; add(message, BorderLayout.CENTER)
            add(JPanel(WrapLayout()).apply { isOpaque = false; add(run) }, BorderLayout.SOUTH) }, BorderLayout.SOUTH)
        choice.addActionListener { render() }; render()
    }
    fun select(id: String) { choice.selectedItem = forms.firstOrNull { it.id == id } ?: return }
    private fun value(input: JComponent) = if (input is JTextField) input.text else (input as JComboBox<*>).selectedItem.toString()
    private fun render() {
        previous?.let { drafts[it.id] = fields.map { (field, input) -> field.id to value(input) }.toMap() }
        val selected = choice.selectedItem as ToolForm; previous = selected; fields.clear(); form.removeAll()
        form.add(WorkbenchStyles.note(selected.hint))
        for (field in selected.fields) {
            val stored = drafts[selected.id]?.get(field.id) ?: field.initial
            val input: JComponent = if (field.choices.isEmpty()) JTextField(stored)
                else JComboBox(field.choices.toTypedArray()).apply { selectedItem = stored }
            input.name = "ohmate.tool-${field.id}"; input.accessibleContext.accessibleName = field.label
            input.minimumSize = Dimension(0, 28); fields[field] = input
            form.add(Box.createVerticalStrut(JBUI.scale(10)))
            form.add(object : JPanel(BorderLayout(0, 4)) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply { isOpaque = false; add(WorkbenchStyles.label(field.label), BorderLayout.NORTH); add(input, BorderLayout.CENTER) })
        }
        form.add(Box.createVerticalGlue())
        run.text = if (selected.id == "scaffold.preview") t("预览", "Preview") else t("执行", "Run")
        message.text = ""; revalidate(); repaint()
    }
    private fun submit() {
        runCatching {
            val args = JsonObject()
            for ((field, input) in fields) {
                val text = value(input).trim()
                require(text.isNotEmpty() && '\u0000' !in text) { "${field.label}: ${t("请输入有效值", "Enter a value")}" }
                if (field.number) args.addProperty(field.id, text.toIntOrNull() ?: error("${field.label}: ${t("请输入整数", "Enter an integer")}"))
                else args.addProperty(field.id, text)
            }
            request(JsonObject().apply {
                addProperty("operation", "toolchain.execute"); addProperty("toolId", (choice.selectedItem as ToolForm).id); add("arguments", args)
            })
        }.onFailure { message.text = it.message.orEmpty() }
    }
}
