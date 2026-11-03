package io.ohmate.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.ohmate.service.QualityTask
import java.awt.*
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

/**
 * 文档目录与详情共用宿主标题栏的返回动作；详情打开时把契约名称交给标题栏。
 * 展示内容全部来自当前工程报告的真实契约。
 */
class DocumentPanel(generate: () -> Unit, private val preview: (JsonObject) -> Unit,
                    private val previewComponent: (JsonObject, String) -> Unit,
                    private val onNavigate: () -> Unit = {},
                    private val export: (JsonObject) -> Unit = {}) : JPanel(BorderLayout()) {
    private fun text(zh: String, en: String) = WorkbenchText.text(zh, en)
    private val cards = object : JPanel(CardLayout()) {
        override fun getPreferredSize(): Dimension {
            val visible = components.firstOrNull { it.isVisible }?.preferredSize ?: return super.getPreferredSize()
            return Dimension(visible.width + insets.left + insets.right, visible.height + insets.top + insets.bottom)
        }
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply { isOpaque = false; alignmentX = 0f }
    val reader = WorkbenchHtmlPane().apply {
        name = "ohmate.document-reader"; isOpaque = false; background = WorkbenchStyles.canvas
    }
    val search = JBTextField().apply {
        name = "ohmate.document-search"; emptyText.text = text("搜索名称、文件或说明", "Search names, files or descriptions")
        accessibleContext.accessibleName = text("搜索组件文档", "Search component docs")
        toolTipText = text("按名称、文件路径或说明搜索真实契约", "Search real contracts by name, file path or description")
    }
    private var kind = "all"
    private val kindTabs = WorkbenchStyles.actions().apply {
        name = "ohmate.document-kind"; (layout as FlowLayout).hgap = JBUI.scale(6)
        accessibleContext.accessibleName = text("按契约类型筛选", "Filter contract type")
    }
    val symbols = JBList(DefaultListModel<JsonObject>()).apply {
        name = "ohmate.document-symbols"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        isOpaque = false; background = WorkbenchStyles.canvas; foreground = WorkbenchStyles.text
        selectionBackground = WorkbenchStyles.selection; alignmentX = 0f
        accessibleContext.accessibleName = text("组件与方法目录", "Component and function catalog")
    }
    private val count = WorkbenchStyles.label("", -3).apply { foreground = WorkbenchStyles.tertiary }
    private val noMatches = WorkbenchStyles.emptyState("search", text("没有匹配结果", "No matches"),
        text("换一个关键词，或切换到全部类型。", "Try another keyword, or switch to all types."),
        WorkbenchStyles.button(text("清除筛选", "Clear filters"), "ohmate.document-clear-filter") {
            search.text = ""; selectKind("all")
        }).apply { name = "ohmate.document-no-matches"; isVisible = false }
    val status = WorkbenchNotice().apply { name = "ohmate.document-status" }
    private val previewNotice = WorkbenchNotice().apply { name = "ohmate.document-preview-status" }
    private val generateEmpty = WorkbenchStyles.primary(WorkbenchStyles.button(text("生成文档", "Generate docs"),
        "ohmate.document-generate-empty", generate))
    private val regenerate = WorkbenchStyles.button(text("重新生成", "Regenerate"), "ohmate.document-regenerate", generate)
    private val previewButton = WorkbenchStyles.button(text("预览 HTML 站点", "Preview HTML site"), "ohmate.document-preview") {
        report?.let(preview)
    }
    private val exportButton = WorkbenchStyles.button(text("导出站点 / JSON", "Export site / JSON"), "ohmate.document-export") {
        report?.let(export)
    }.apply { toolTipText = text("导出离线 HTML 站点、版本化 JSON 清单或 Markdown", "Export the offline HTML site, versioned JSON manifest or Markdown") }
    private val detailTitle = QualityText("", 16f, true).apply { foreground = WorkbenchStyles.text; name = "ohmate.document-detail-title" }
    private val componentPreview = WorkbenchStyles.primary(WorkbenchStyles.button(text("DevEco 预览", "Preview in DevEco"),
        "ohmate.component-preview") {
        selected?.let { symbol -> report?.let { previewComponent(it, symbol.get("id").asString) } }
    })
    private val footer = WorkbenchStyles.actions(regenerate, previewButton, exportButton).apply { isVisible = false }
    private var previewBusy = false
    private var report: JsonObject? = null
    private var selected: JsonObject? = null
    private var selecting = false
    private var taskMessage: String? = null
    var detailOpen = false
        private set
    /** 详情页名称写入宿主标题栏；目录页返回 null 使用页面名称。 */
    val detailName: String? get() = selected?.takeIf { detailOpen }?.get("name")?.asString
    private var catalogPosition = Point()
    private val documentScroll: JBScrollPane
    init {
        name = "ohmate.documents"; background = WorkbenchStyles.canvas
        val group = ButtonGroup()
        listOf("all" to text("全部", "All"), "component" to text("组件", "Components"), "function" to text("方法", "Methods"))
            .forEach { (key, label) ->
                kindTabs.add(WorkbenchStyles.toggle(label, key == "all").apply {
                    name = "ohmate.document-kind-$key"; group.add(this); toolTipText = label
                    accessibleContext.accessibleName = label
                    addActionListener { kind = key; filter() }
                })
            }
        cards.add(WorkbenchStyles.emptyState("book", text("还没有组件文档", "No component docs yet"),
            text("从当前工程 components / utils 源码生成目录与调用示例；不需要模型。",
                "Generate a catalog and examples from components / utils in this project. No model required."),
            generateEmpty).apply { name = "ohmate.document-empty" }, "empty")
        cards.add(stack(WorkbenchStyles.searchField(search), gap(14),
            object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply { isOpaque = false; add(kindTabs, BorderLayout.CENTER); add(count, BorderLayout.EAST) },
            gap(6), noMatches, symbols), "catalog")
        cards.add(stack(detailTitle, gap(4), reader, gap(6), WorkbenchStyles.actions(componentPreview), previewNotice), "detail")
        val page = stack(WorkbenchStyles.pageIntro(text("组件文档", "Component docs"),
            text("从源码理解公开契约与调用方式。示例可直接在 DevEco Previewer 中渲染。",
                "Understand public contracts and usage from source. Examples render directly in DevEco Previewer.")),
            status, gap(6), cards, gap(10), footer).apply { add(Box.createVerticalGlue()) }
        documentScroll = JBScrollPane(WorkbenchScrollPanel().apply {
            isOpaque = false; layout = BorderLayout(); border = JBUI.Borders.empty(16, 20, 12, 20)
            add(WorkbenchColumn(page), BorderLayout.CENTER)
        }).apply {
            name = "ohmate.document-scroll"; border = JBUI.Borders.empty()
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
            viewport.background = WorkbenchStyles.canvas
        }
        add(documentScroll, BorderLayout.CENTER)
        symbols.cellRenderer = SymbolRenderer()
        symbols.addListSelectionListener {
            if (!it.valueIsAdjusting && !selecting) symbols.selectedValue?.let(::openDetail)
        }
        search.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = filter()
            override fun removeUpdate(e: DocumentEvent) = filter()
            override fun changedUpdate(e: DocumentEvent) = filter()
        })
        previewButton.isEnabled = false; exportButton.isEnabled = false
        status.update("")
    }
    private fun gap(size: Int) = Box.createVerticalStrut(JBUI.scale(size)) as JComponent
    private fun stack(vararg items: JComponent) = JPanel().apply {
        isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS); alignmentX = 0f
        items.forEach { it.alignmentX = 0f; add(it) }
    }
    private fun show(card: String) {
        (cards.layout as CardLayout).show(cards, card)
        footer.isVisible = card != "empty"
        cards.revalidate(); revalidate(); repaint()
    }
    private fun selectKind(key: String) {
        kind = key
        kindTabs.components.filterIsInstance<JToggleButton>().forEach { it.isSelected = it.name == "ohmate.document-kind-$key" }
        filter()
    }
    private fun example(symbol: JsonObject) = report?.getAsJsonObject("data")?.getAsJsonArray("examples")?.firstOrNull {
        it.asJsonObject.get("symbolId") == symbol.get("id")
    }?.asJsonObject
    private fun openDetail(symbol: JsonObject) {
        if (!detailOpen) catalogPosition = documentScroll.viewport.viewPosition
        selected = symbol; detailOpen = true; renderDetail(); show("detail")
        SwingUtilities.invokeLater { if (detailOpen && selected === symbol) documentScroll.viewport.viewPosition = Point() }
        onNavigate()
    }
    /** 标题栏返回与 Esc 先退出详情；返回 false 表示已在目录。 */
    fun closeDetail(): Boolean {
        if (!detailOpen) return false
        detailOpen = false
        // 清除选择，使再次点击同一契约也能重新打开详情。
        selecting = true; try { symbols.clearSelection() } finally { selecting = false }
        show("catalog")
        SwingUtilities.invokeLater { if (!detailOpen) documentScroll.viewport.viewPosition = catalogPosition }
        onNavigate(); return true
    }
    fun updateTask(task: QualityTask?) {
        val active = task?.status in setOf("queued", "running")
        generateEmpty.isEnabled = !active; regenerate.isEnabled = !active
        generateEmpty.text = if (active) text("正在生成…", "Generating…") else text("生成文档", "Generate docs")
        regenerate.text = if (active) text("正在生成…", "Generating…") else text("重新生成", "Regenerate")
        listOf(generateEmpty, regenerate).forEach { it.toolTipText = it.text; it.accessibleContext.accessibleName = it.text }
        val (title, body) = when (task?.status) {
            "queued", "running" -> text("正在生成文档", "Generating docs") to
                text("正在提取组件与工具方法；已有目录继续保留。", "Extracting components and functions. The existing catalog is preserved.")
            "failed" -> text("生成失败", "Generation failed") to (WorkbenchText.localize(task.message) +
                text("\n可重新生成，已有目录保留。", "\nRegenerate to retry. The existing catalog is preserved."))
            "cancelled" -> text("生成已取消", "Generation cancelled") to text("可重新生成。", "Regenerate to retry.")
            "incomplete" -> text("提取尚不完整", "Extraction is incomplete") to
                text("请查看契约详情与报告中的缺失说明。", "Review missing information in contract details and the report.")
            "completed" -> if (task.result?.getAsJsonObject("data")?.getAsJsonArray("symbols")?.size() == 0)
                text("未发现组件或工具方法", "No components or functions found") to
                    text("请检查 components / utils 的源码与配置。", "Check source and configuration for components / utils.")
                else "" to ""
            else -> "" to ""
        }
        val message = "$title\n$body"
        if (message == taskMessage) return
        taskMessage = message
        status.update(title, body, if (task?.status in setOf("failed", "cancelled", "incomplete")) WorkbenchStyles.warning else WorkbenchStyles.accent)
    }
    fun showMessage(message: String, tone: Color = WorkbenchStyles.warning) {
        status.update(WorkbenchText.localize(message), "", tone)
    }
    fun setReport(view: ReportView?) {
        val next = view?.report?.takeIf { it.get("taskType").asString == "docs" } ?: return
        if (report === next) return
        val wasOpen = detailOpen
        report = next; selected = null; detailOpen = false; catalogPosition = Point()
        if (!previewBusy) previewNotice.update("")
        filter(); previewButton.isEnabled = next.getAsJsonObject("data")?.has("html") == true
        exportButton.isEnabled = previewButton.isEnabled
        show(if (next.getAsJsonObject("data")?.getAsJsonArray("symbols")?.size() == 0) "empty" else "catalog")
        documentScroll.viewport.viewPosition = Point()
        if (wasOpen) onNavigate()
    }
    private fun filter() {
        val list = report?.getAsJsonObject("data")?.getAsJsonArray("symbols")?.map { it.asJsonObject } ?: emptyList()
        val query = search.text.trim()
        val filtered = list.filter {
            val component = QualityPresentation.value(it, "kind") == "component"
            (kind == "all" || (kind == "component") == component) &&
                (query.isEmpty() || listOf("name", "file", "description").joinToString(" ") { key ->
                    QualityPresentation.value(it, key)
                }.contains(query, true))
        }
        selecting = true
        try { (symbols.model as DefaultListModel).apply { clear(); addAll(filtered) } } finally { selecting = false }
        noMatches.isVisible = filtered.isEmpty() && list.isNotEmpty(); symbols.isVisible = filtered.isNotEmpty()
        count.text = text("${filtered.size} / ${list.size} 个契约", "${filtered.size} / ${list.size} contracts") +
            if (report?.get("status")?.asString == "incomplete") text(" · 提取不完整", " · Incomplete") else ""
        symbols.fixedCellHeight = -1; revalidate(); repaint()
    }
    private fun renderDetail() {
        val symbol = selected ?: return
        val data = report?.getAsJsonObject("data") ?: return
        val sample = example(symbol)
        val component = symbol.get("kind")?.asString == "component"
        componentPreview.isEnabled = previewBusy || sample?.get("status")?.asString in setOf("unverified", "passed") &&
            sample?.get("text")?.asString?.isNotBlank() == true
        componentPreview.toolTipText = if (!componentPreview.isEnabled)
            sample?.get("reason")?.asString?.let(WorkbenchText::localize) ?: text("没有安全示例", "No safe example")
        else if (component) text("创建独立示例页（@Entry + @Preview）并在 Previewer 中渲染真实组件；文件创建可 Undo",
            "Create a standalone example page (@Entry + @Preview) and render the real component in Previewer; file creation supports Undo")
        else text("创建独立示例页（@Entry + @Preview）；在页面预览中点击“调用”执行真实方法并展示结果。系统能力可能需要工程 Mock；文件创建可 Undo",
            "Create a standalone example page (@Entry + @Preview); click Run in page preview to call the real method and show its result. System APIs may need mocks; file creation supports Undo")
        detailTitle.text = symbol.get("name").asString
        reader.accessibleContext.accessibleName = text("契约详情：", "Contract details: ") + symbol.get("name").asString
        reader.text = QualityPresentation.html(documentContractBody(symbol, data))
        reader.caretPosition = 0
    }
    fun previewState(busy: Boolean, message: String) {
        previewBusy = busy
        componentPreview.text = if (busy) text("取消预览", "Cancel preview") else text("DevEco 预览", "Preview in DevEco")
        componentPreview.accessibleContext.accessibleName = componentPreview.text
        previewNotice.update(if (busy) text("正在启动原生 Previewer", "Starting native Previewer") else "",
            WorkbenchText.localize(message), if (busy || message.isBlank()) WorkbenchStyles.accent else WorkbenchStyles.success)
        if (selected != null) renderDetail()
        revalidate(); repaint()
    }
    fun themeChanged() {
        val viewport = documentScroll.viewport
        val position = viewport.viewPosition
        if (detailOpen) renderDetail()
        symbols.fixedCellHeight = -1; symbols.revalidate(); symbols.repaint()
        SwingUtilities.invokeLater { viewport.viewPosition = position }
    }
    /** 原型 f-list-item：名称、类型与来源、首行说明；选中项浅蓝底并以强调色标题。 */
    private inner class SymbolRenderer : JPanel(), ListCellRenderer<JsonObject> {
        private val title = WorkbenchStyles.label("", 0, true)
        private val meta = WorkbenchStyles.label("", -2)
        private val description = WorkbenchStyles.label("", -2)
        private var selectedRow = false
        init {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(title); add(Box.createVerticalStrut(JBUI.scale(4))); add(meta); add(Box.createVerticalStrut(JBUI.scale(3))); add(description)
        }
        override fun getListCellRendererComponent(list: JList<out JsonObject>, value: JsonObject, index: Int,
                                                  isSelected: Boolean, cellHasFocus: Boolean): Component {
            val name = QualityPresentation.value(value, "name")
            val kindLabel = QualityPresentation.type(QualityPresentation.value(value, "kind"))
            val file = QualityPresentation.value(value, "file")
            val sample = QualityPresentation.status(example(value)?.get("status")?.asString)
            val summary = WorkbenchText.localize(QualityPresentation.value(value, "description")).lineSequence().firstOrNull().orEmpty()
            selectedRow = isSelected
            title.text = name; title.foreground = if (isSelected) WorkbenchStyles.accent else WorkbenchStyles.text
            meta.text = "$kindLabel · $file · $sample"; meta.foreground = WorkbenchStyles.muted
            description.text = summary; description.foreground = WorkbenchStyles.muted; description.isVisible = summary.isNotBlank()
            border = if (cellHasFocus) JBUI.Borders.compound(JBUI.Borders.customLine(WorkbenchStyles.accent, 1), JBUI.Borders.empty(11, 11))
                else JBUI.Borders.empty(12, 12)
            toolTipText = text("阅读契约：", "Read contract: ") + name
            getAccessibleContext().accessibleName = "$name $kindLabel $file $sample"
            return this
        }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            if (selectedRow) {
                copy.color = WorkbenchStyles.selection
                copy.fillRoundRect(0, 0, width, height - 1, JBUI.scale(8), JBUI.scale(8))
                copy.color = WorkbenchStyles.accent; copy.fillRect(0, JBUI.scale(4), JBUI.scale(2), height - JBUI.scale(9))
            }
            copy.color = WorkbenchStyles.line; copy.fillRect(0, height - 1, width, 1); copy.dispose()
        }
    }
}

/** 目录详情与任务报告展示同一份契约与示例事实。 */
internal fun documentContractBody(symbol: JsonObject, data: JsonObject): String {
    val sample = data.getAsJsonArray("examples")?.firstOrNull {
        it.asJsonObject.get("symbolId").asString == symbol.get("id").asString
    }?.asJsonObject
    val sampleState = sample?.get("status")?.asString ?: "unsupported"
    val sampleStatus = when (sampleState) {
        "passed" -> WorkbenchText.text("编译通过", "Compilation passed")
        "failed" -> WorkbenchText.text("编译失败", "Compilation failed")
        "unverified" -> WorkbenchText.text("尚未编译验证", "Not compiled yet")
        else -> WorkbenchText.text("暂无安全调用示例", "No safe invocation example")
    }
    val sampleText = sample?.get("text")?.asString?.takeIf { it.isNotBlank() }
    val sampleFile = sample?.get("file")?.asString.orEmpty()
    val sampleReason = sample?.get("reason")?.asString ?: WorkbenchText.text("暂不支持安全示例", "Safe examples are not supported yet")
    fun value(key: String) = QualityPresentation.value(symbol, key)
    val component = value("kind") == "component"
    val parameters = symbol.getAsJsonArray("parameters")?.map { it.asJsonObject }.orEmpty()
    val events = parameters.filter { QualityPresentation.value(it, "role") == "event" }
    val muted = WorkbenchStyles.rgb(WorkbenchStyles.muted)
    fun row(label: String, content: String) =
        "<tr><td width='96' style='color:$muted;border-bottom:0'>${QualityPresentation.escape(label)}</td>" +
            "<td style='border-bottom:0'>$content</td></tr>"
    val facts = "<table width='100%'>" +
        row(WorkbenchText.text("类型", "Type"), QualityPresentation.escape(QualityPresentation.type(value("kind")))) +
        row(WorkbenchText.text("来源", "Source"), "<code>${QualityPresentation.escape(value("file"))}</code>") +
        (if (component) row(WorkbenchText.text("事件", "Events"), QualityPresentation.escape(
            events.joinToString("；") { QualityPresentation.value(it, "name") }.ifBlank { WorkbenchText.text("无", "None") }))
        else row(WorkbenchText.text("返回值", "Returns"), "<code>${QualityPresentation.escape(value("returnType"))}</code>")) +
        row(WorkbenchText.text("示例状态", "Example"), QualityPresentation.tag(sampleStatus, QualityPresentation.color(sampleState))) +
        value("version").takeIf { it.isNotBlank() }?.let { row(WorkbenchText.text("版本", "Since"), QualityPresentation.escape(it)) }.orEmpty() +
        "</table>"
    return QualityPresentation.paragraph(WorkbenchText.localize(value("description")).ifBlank {
            WorkbenchText.text("源码未提供用途说明", "No description provided in source") }) +
        ArkTsHighlight.code(value("signature")) + facts +
        QualityPresentation.section(WorkbenchText.text("参数 / 属性 / 事件", "Parameters / properties / events"),
            if (parameters.isEmpty()) QualityPresentation.paragraph(WorkbenchText.text("无参数", "No parameters"))
            else parameters.joinToString("") { v ->
                val required = if (v.get("optional").asBoolean) WorkbenchText.text("可选", "Optional") else WorkbenchText.text("必填", "Required")
                "<p><b>${QualityPresentation.escape(QualityPresentation.value(v, "name"))}</b> · ${QualityPresentation.tag(required)}" +
                    " <code>${QualityPresentation.escape(QualityPresentation.value(v, "type"))}</code></p>" +
                    v.get("defaultValue")?.takeUnless { it.isJsonNull }?.let {
                        QualityPresentation.paragraph(WorkbenchText.text("默认值：", "Default: ") + it.asString)
                    }.orEmpty()
            }) +
        QualityPresentation.section(WorkbenchText.text("使用示例", "Usage example"),
            if (sampleText != null) ArkTsHighlight.code(sampleText) +
                QualityPresentation.paragraph(WorkbenchText.text(
                    "示例文件 $sampleFile 自带 @Entry 与 @Preview：页面预览可点击交互，组件预览为静态渲染。" +
                        "编译状态以真实 Hvigor 构建（ohmateVerifyExamples）记录为准。",
                    "Example $sampleFile carries @Entry and @Preview: page preview is interactive, component preview is static. " +
                        "Compilation status comes from a real Hvigor build (ohmateVerifyExamples)."))
            else QualityPresentation.paragraph(WorkbenchText.localize(sampleReason))) +
        value("unsupported").takeIf { it.isNotBlank() }?.let {
            QualityPresentation.section(WorkbenchText.text("限制与缺失", "Limitations and missing information"),
                QualityPresentation.paragraph(WorkbenchText.localize(it)))
        }.orEmpty()
}
