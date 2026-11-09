package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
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
    private val cards = object : VisibleCardPanel() {
        override fun getPreferredSize(): Dimension {
            val visible = components.firstOrNull { it.isVisible }?.preferredSize ?: return super.getPreferredSize()
            return Dimension(visible.width + insets.left + insets.right, visible.height + insets.top + insets.bottom)
        }
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply { isOpaque = false; alignmentX = 0f }
    val reader = WorkbenchHtmlPane().apply {
        name = "quallens.document-reader"; isOpaque = false; background = WorkbenchStyles.canvas
    }
    val search = JBTextField().apply {
        name = "quallens.document-search"; emptyText.text = text("搜索名称、文件或说明", "Search names, files or descriptions")
        accessibleContext.accessibleName = text("搜索组件文档", "Search component docs")
        toolTipText = text("按名称、文件路径或说明搜索真实契约", "Search real contracts by name, file path or description")
    }
    private var kind = "all"
    private val kindButtons = LinkedHashMap<String, JToggleButton>()
    /** 胶囊分段控件：浅底容器托住三个筛选项，选中项用强调色胶囊表示。 */
    private val kindTabs = object : WorkbenchSurface(20, false) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        name = "quallens.document-kind"; background = WorkbenchStyles.card
        layout = FlowLayout(FlowLayout.LEFT, JBUI.scale(2), 0); border = JBUI.Borders.empty(3)
        accessibleContext.accessibleName = text("按契约类型筛选", "Filter contract type")
    }
    val symbols = JBList(DefaultListModel<JsonObject>()).apply {
        name = "quallens.document-symbols"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        isOpaque = false; background = WorkbenchStyles.canvas; foreground = WorkbenchStyles.text
        selectionBackground = WorkbenchStyles.selection; alignmentX = 0f
        accessibleContext.accessibleName = text("组件与方法目录", "Component and function catalog")
    }
    private val count = WorkbenchStyles.label("", -3).apply { foreground = WorkbenchStyles.tertiary }
    private val noMatches = WorkbenchStyles.emptyState("search", text("没有匹配结果", "No matches"),
        text("换一个关键词，或切换到全部类型。", "Try another keyword, or switch to all types."),
        WorkbenchStyles.button(text("清除筛选", "Clear filters"), "quallens.document-clear-filter") {
            search.text = ""; selectKind("all")
        }).apply { name = "quallens.document-no-matches"; isVisible = false }
    val status = WorkbenchNotice().apply { name = "quallens.document-status" }
    private val previewNotice = WorkbenchNotice().apply { name = "quallens.document-preview-status" }
    private val generationLoading = WorkbenchLoading().apply { name = "quallens.document-loading" }
    private val previewLoading = WorkbenchLoading().apply { name = "quallens.document-preview-loading" }
    private val generateEmpty = WorkbenchStyles.primary(WorkbenchStyles.button(text("生成文档", "Generate docs"),
        "quallens.document-generate-empty", generate))
    private val regenerate = WorkbenchStyles.button(text("重新生成", "Regenerate"), "quallens.document-regenerate", generate)
    private val previewButton = WorkbenchStyles.button(text("预览 HTML 站点", "Preview HTML site"), "quallens.document-preview") {
        report?.let(preview)
    }
    private val exportButton = WorkbenchStyles.button(text("导出站点 / JSON", "Export site / JSON"), "quallens.document-export") {
        report?.let(export)
    }.apply { toolTipText = text("导出离线 HTML 站点、版本化 JSON 清单或 Markdown", "Export the offline HTML site, versioned JSON manifest or Markdown") }
    private val detailTitle = QualityText("", 16f, true).apply { foreground = WorkbenchStyles.text; name = "quallens.document-detail-title" }
    private val componentPreview = WorkbenchStyles.primary(WorkbenchStyles.button(text("DevEco 预览", "Preview in DevEco"),
        "quallens.component-preview") {
        selected?.let { symbol -> report?.let { previewComponent(it, symbol.get("id").asString) } }
    })
    private val detailSitePreview = WorkbenchStyles.button(text("预览站点", "Preview site"), "quallens.document-detail-preview") {
        report?.let(preview)
    }.apply { toolTipText = text("在独立悬浮窗中打开当前离线 HTML 站点", "Open the offline HTML site in a floating window") }
    private val detailKind = KindBadge()
    private val detailActions = WorkbenchStyles.actions(componentPreview, detailSitePreview).apply { name = "quallens.document-detail-actions" }
    private val topActions = WorkbenchStyles.actions(regenerate, previewButton, exportButton).apply { name = "quallens.document-actions" }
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
    private var hoverIndex = -1
    private val documentScroll: JBScrollPane
    init {
        name = "quallens.documents"; background = WorkbenchStyles.canvas
        val group = ButtonGroup()
        // At 260px + 150% font the full “Components” label exceeds the filter row;
        // keep the compact visible label and expose the full name in tooltip/accessibility.
        listOf(Triple("all", text("全部", "All"), text("全部", "All")),
            Triple("component", text("组件", "Comp."), text("组件", "Components")),
            Triple("function", text("方法", "Methods"), text("方法", "Methods")))
            .forEach { (key, label, full) ->
                val button = WorkbenchStyles.toggle(label, key == "all").apply {
                    name = "quallens.document-kind-$key"; group.add(this); toolTipText = full
                    accessibleContext.accessibleName = full
                    addActionListener { kind = key; filter() }
                }
                kindButtons[key] = button; kindTabs.add(button)
            }
        cards.add(WorkbenchStyles.emptyState("book", text("还没有组件文档", "No component docs yet"),
            text("从当前工程 components / utils 源码生成目录与调用示例；不需要模型。",
                "Generate a catalog and examples from components / utils in this project. No model required."),
            generateEmpty).apply { name = "quallens.document-empty" }, "empty")
        val catalogContent = stack(WorkbenchStyles.searchField(search), gap(10), WorkbenchStyles.actions(kindTabs, count),
            gap(4), noMatches, symbols)
        val catalogSurface = object : WorkbenchSurface(16) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            name = "quallens.document-catalog"; background = WorkbenchStyles.card
            border = JBUI.Borders.empty(12); layout = BorderLayout(); add(catalogContent, BorderLayout.CENTER)
        }
        cards.add(catalogSurface, "catalog")
        val detailKindBox = object : JPanel(FlowLayout(FlowLayout.LEFT, 0, 0)) {
            override fun getMaximumSize() = Dimension(preferredSize.width, preferredSize.height)
        }.apply { isOpaque = false; add(detailKind) }
        cards.add(stack(detailActions, gap(6), object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply { isOpaque = false; add(detailKindBox, BorderLayout.WEST); add(detailTitle, BorderLayout.CENTER) },
            gap(4), previewLoading, previewNotice, gap(8), reader), "detail")
        val page = stack(WorkbenchStyles.pageIntro(text("组件文档", "Component docs"),
            text("从源码理解公开契约与调用方式。示例可直接在 DevEco Previewer 中渲染。",
                "Understand public contracts and usage from source. Examples render directly in DevEco Previewer.")),
            topActions, gap(8), status, gap(4), generationLoading, gap(6), cards).apply { add(Box.createVerticalGlue()) }
        documentScroll = JBScrollPane(WorkbenchScrollPanel().apply {
            isOpaque = false; layout = BorderLayout(); border = JBUI.Borders.empty(16, 20, 12, 20)
            add(WorkbenchColumn(page), BorderLayout.CENTER)
        }).apply {
            name = "quallens.document-scroll"; border = JBUI.Borders.empty()
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
            viewport.background = WorkbenchStyles.canvas
        }
        add(documentScroll, BorderLayout.CENTER)
        symbols.cellRenderer = SymbolRenderer()
        symbols.addListSelectionListener {
            if (!it.valueIsAdjusting && !selecting) symbols.selectedValue?.let(::openDetail)
        }
        symbols.addMouseMotionListener(object : java.awt.event.MouseAdapter() {
            override fun mouseMoved(event: java.awt.event.MouseEvent) {
                val index = symbols.locationToIndex(event.point)
                trackHover(if (index >= 0 && symbols.getCellBounds(index, index)?.contains(event.point) == true) index else -1)
            }
        })
        symbols.addMouseListener(object : java.awt.event.MouseAdapter() {
            override fun mouseExited(event: java.awt.event.MouseEvent) = trackHover(-1)
        })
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
        cards.revalidate(); revalidate(); repaint()
    }
    private fun selectKind(key: String) {
        kind = key
        kindTabs.components.filterIsInstance<JToggleButton>().forEach { it.isSelected = it.name == "quallens.document-kind-$key" }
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
        if (active) generationLoading.start() else generationLoading.stop()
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
        filter()
        val available = next.getAsJsonObject("data")?.let { it.has("html") || it.has("site") } == true
        previewButton.isEnabled = available; exportButton.isEnabled = available
        detailSitePreview.isEnabled = available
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
        hoverIndex = -1
        try { (symbols.model as DefaultListModel).apply { clear(); addAll(filtered) } } finally { selecting = false }
        noMatches.isVisible = filtered.isEmpty() && list.isNotEmpty(); symbols.isVisible = filtered.isNotEmpty()
        count.text = text("${filtered.size} / ${list.size}", "${filtered.size} / ${list.size}") +
            if (report?.get("status")?.asString == "incomplete") text(" · 提取不完整", " · Incomplete") else ""
        count.foreground = WorkbenchStyles.tertiary
        updateKindLabels(list)
        symbols.fixedCellHeight = -1; revalidate(); repaint()
    }
    /** 分段控件显示每类真实数量，切换筛选后仍能看到全量分布。 */
    private fun updateKindLabels(list: List<JsonObject>) {
        // Counts lengthen the segment; use the compact visible label so 260px + 150% does not clip.
        fun apply(key: String, zh: String, en: String, zhCompact: String, enCompact: String, value: Int) =
            kindButtons[key]?.let { button ->
                val label = text(zh, en)
                button.text = "${text(zhCompact, enCompact)} $value"
                button.toolTipText = label
                button.accessibleContext.accessibleName = "$label $value"
            } ?: Unit
        apply("all", "全部", "All", "全部", "All", list.size)
        apply("component", "组件", "Components", "组件", "Comp.",
            list.count { QualityPresentation.value(it, "kind") == "component" })
        apply("function", "方法", "Methods", "方法", "Methods",
            list.count { QualityPresentation.value(it, "kind") != "component" })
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
        detailKind.set(if (component) text("组件", "Component") else text("方法", "Method"),
            if (component) WorkbenchStyles.accent else WorkbenchStyles.tertiary)
        detailSitePreview.isEnabled = report?.getAsJsonObject("data")?.let { it.has("html") || it.has("site") } == true
        detailTitle.text = symbol.get("name").asString
        reader.accessibleContext.accessibleName = text("契约详情：", "Contract details: ") + symbol.get("name").asString
        reader.text = QualityPresentation.html(documentContractBody(symbol, data))
        reader.caretPosition = 0
    }
    fun previewState(busy: Boolean, message: String) {
        previewBusy = busy
        if (busy) previewLoading.start() else previewLoading.stop()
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
    private fun trackHover(index: Int) {
        if (index == hoverIndex) return
        val previous = hoverIndex
        hoverIndex = index
        listOf(previous, index).forEach { target ->
            if (target >= 0) symbols.getCellBounds(target, target)?.let { area -> symbols.repaint(area) }
        }
    }
    /** 卡片式列表项：标题与类型徽标、来源与示例状态、首行说明；选中和悬停使用圆角底色。 */
    private inner class SymbolRenderer : JPanel(BorderLayout()), ListCellRenderer<JsonObject> {
        private val title = WorkbenchStyles.label("", 0, true)
        private val badge = KindBadge()
        private val badgeBox = object : JPanel(FlowLayout(FlowLayout.RIGHT, 0, 0)) {
            override fun getMaximumSize() = Dimension(preferredSize.width, preferredSize.height)
        }.apply { isOpaque = false; add(badge) }
        private val meta = WorkbenchStyles.label("", -2)
        private val description = WorkbenchStyles.label("", -2)
        private val heading = object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply { isOpaque = false; add(title, BorderLayout.CENTER); add(badgeBox, BorderLayout.EAST) }
        private val detail = object : JPanel() {
            init { isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS) }
        }.apply { add(meta); add(description) }
        private var selectedRow = false
        private var hoveredRow = false
        init {
            isOpaque = false; border = JBUI.Borders.empty(9, 12); add(heading, BorderLayout.NORTH); add(detail, BorderLayout.CENTER)
        }
        override fun getListCellRendererComponent(list: JList<out JsonObject>, value: JsonObject, index: Int,
                                                  isSelected: Boolean, cellHasFocus: Boolean): Component {
            val name = QualityPresentation.value(value, "name")
            val component = QualityPresentation.value(value, "kind") == "component"
            val kindLabel = if (component) text("组件", "Component") else text("方法", "Method")
            val file = QualityPresentation.value(value, "file")
            val sample = QualityPresentation.status(example(value)?.get("status")?.asString)
            val summary = WorkbenchText.localize(QualityPresentation.value(value, "description")).lineSequence().firstOrNull().orEmpty()
            selectedRow = isSelected; hoveredRow = !isSelected && index == hoverIndex
            title.text = name; title.foreground = if (isSelected) WorkbenchStyles.accent else WorkbenchStyles.text
            badge.set(kindLabel, if (component) WorkbenchStyles.accent else WorkbenchStyles.tertiary)
            meta.text = "${file.substringAfterLast('/')} · $sample"; meta.foreground = WorkbenchStyles.muted
            description.text = summary; description.foreground = WorkbenchStyles.muted; description.isVisible = summary.isNotBlank()
            border = if (cellHasFocus) JBUI.Borders.compound(JBUI.Borders.customLine(WorkbenchStyles.accent, 1), JBUI.Borders.empty(8, 11))
                else JBUI.Borders.empty(9, 12)
            toolTipText = "$file\n" + text("阅读契约：", "Read contract: ") + name
            getAccessibleContext().accessibleName = "$name $kindLabel $file $sample"
            return this
        }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            val inset = JBUI.scale(2)
            if (selectedRow || hoveredRow) {
                copy.color = if (selectedRow) WorkbenchStyles.selection else WorkbenchStyles.hover
                copy.fillRoundRect(inset, inset, width - inset * 2, height - inset * 2, JBUI.scale(12), JBUI.scale(12))
                if (selectedRow) {
                    copy.color = WorkbenchStyles.accent
                    copy.fillRoundRect(inset + JBUI.scale(4), inset + JBUI.scale(10),
                        JBUI.scale(3), height - inset * 2 - JBUI.scale(20), JBUI.scale(2), JBUI.scale(2))
                }
            }
            copy.dispose()
            super.paintComponent(g)
        }
    }
    /** 类型徽标在列表和详情共用，颜色随分类变化。 */
    private class KindBadge : JLabel() {
        private var tone: Color = WorkbenchStyles.accent
        init {
            isOpaque = false; font = WorkbenchStyles.font(10.5f)
            border = JBUI.Borders.empty(2, 7); alignmentY = Component.CENTER_ALIGNMENT
        }
        fun set(label: String, color: Color) {
            text = label; tone = color; foreground = color
        }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = WorkbenchStyles.tint(tone)
            copy.fillRoundRect(0, 0, width, height, height, height)
            copy.dispose()
            super.paintComponent(g)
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
        "unverified" -> WorkbenchText.text("尚未编译", "Not compiled")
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
    val accent = WorkbenchStyles.rgb(WorkbenchStyles.accent)
    val surface = WorkbenchStyles.rgb(WorkbenchStyles.card)
    fun escape(value: String) = QualityPresentation.escape(value)
    fun heading(title: String) = "<hr><h2 style='color:$accent;margin-top:4px'>${escape(title)}</h2>"
    fun row(label: String, content: String) =
        "<tr><td width='96' valign='top'><font color='$muted'>${escape(label)}</font></td><td valign='top'>$content</td></tr>"
    val facts = "<table width='100%' cellspacing='0' cellpadding='7' bgcolor='$surface' style='background-color:$surface'>" +
        row(WorkbenchText.text("类型", "Type"), QualityPresentation.tag(QualityPresentation.type(value("kind")), WorkbenchStyles.accent)) +
        row(WorkbenchText.text("来源", "Source"), "<code>${escape(value("file"))}</code>") +
        (if (component) row(WorkbenchText.text("事件", "Events"), escape(
            events.joinToString("；") { QualityPresentation.value(it, "name") }.ifBlank { WorkbenchText.text("无", "None") }))
        else row(WorkbenchText.text("返回值", "Returns"), "<code>${escape(value("returnType"))}</code>")) +
        row(WorkbenchText.text("示例状态", "Example"), QualityPresentation.tag(sampleStatus, QualityPresentation.color(sampleState))) +
        value("version").takeIf { it.isNotBlank() }?.let { row(WorkbenchText.text("版本", "Since"), escape(it)) }.orEmpty() +
        "</table>"
    val usedBy = data.getAsJsonArray("pages")?.mapNotNull { it as? JsonObject }?.filter { page ->
        page.getAsJsonArray("components")?.any { it.asString == value("id") } == true
    }.orEmpty()
    val parameterTable = if (parameters.isEmpty()) QualityPresentation.paragraph(WorkbenchText.text("无参数", "No parameters"))
    else "<table width='100%' cellspacing='0' cellpadding='6'><tr bgcolor='$surface'>" +
        "<th align='left'>${escape(WorkbenchText.text("名称", "Name"))}</th><th align='left'>${escape(WorkbenchText.text("类型", "Type"))}</th>" +
        "<th align='left'>${escape(WorkbenchText.text("角色", "Role"))}</th><th align='left'>${escape(WorkbenchText.text("默认 / 可选", "Default / Optional"))}</th></tr>" +
        parameters.joinToString("") { parameter ->
            val optional = parameter.get("optional")?.takeUnless { it.isJsonNull }?.asBoolean == true
            val required = if (optional) WorkbenchText.text("可选", "Optional") else WorkbenchText.text("必填", "Required")
            val role = when (QualityPresentation.value(parameter, "role")) {
                "event" -> WorkbenchText.text("事件", "Event")
                "slot" -> WorkbenchText.text("插槽", "Slot")
                else -> WorkbenchText.text("参数", "Parameter")
            }
            "<tr><td><b>${escape(QualityPresentation.value(parameter, "name"))}</b></td>" +
                "<td><code>${escape(QualityPresentation.value(parameter, "type"))}</code></td>" +
                "<td>${escape(role)}</td>" +
                "<td>${escape(parameter.get("defaultValue")?.takeUnless { it.isJsonNull }?.asString ?: required)}</td></tr>"
        } + "</table>"
    return "<h1 style='margin-top:0;margin-bottom:4px'>${escape(value("name"))}</h1>" +
        QualityPresentation.paragraph(WorkbenchText.localize(value("description")).ifBlank {
            WorkbenchText.text("源码未提供用途说明", "No description provided in source") }) +
        facts +
        heading(WorkbenchText.text("契约", "Contract")) + ArkTsHighlight.code(value("signature")) +
        heading(WorkbenchText.text("参数 / 属性 / 事件", "Parameters / properties / events")) + parameterTable +
        heading(WorkbenchText.text("使用示例", "Usage example")) +
        QualityPresentation.paragraph(QualityPresentation.tag(sampleStatus, QualityPresentation.color(sampleState)) +
            (sample?.get("reason")?.asString?.takeIf { it.isNotBlank() }?.let { " · ${escape(WorkbenchText.localize(it))}" } ?: "")) +
        (if (sampleText != null) ArkTsHighlight.code(sampleText) +
            QualityPresentation.paragraph(WorkbenchText.text(
                "示例文件 $sampleFile 自带 @Entry 与 @Preview：页面预览可点击交互，组件预览为静态渲染。" +
                    "编译状态以真实 Hvigor 构建（quallensVerifyExamples）记录为准。",
                "Example $sampleFile carries @Entry and @Preview: page preview is interactive, component preview is static. " +
                    "Compilation status comes from a real Hvigor build (quallensVerifyExamples)."))
        else QualityPresentation.paragraph(WorkbenchText.localize(sampleReason))) +
        heading(WorkbenchText.text("使用页面", "Used by pages")) +
        (if (usedBy.isEmpty()) QualityPresentation.paragraph(WorkbenchText.text("当前工程未读取到引用此契约的页面",
            "No page referencing this contract was read in this project"))
        else usedBy.joinToString("") { page ->
            "<p><b>${escape(QualityPresentation.value(page, "route"))}</b> · <font color='$muted'>" +
                "${escape(QualityPresentation.value(page, "module"))}</font></p>"
        }) +
        value("unsupported").takeIf { it.isNotBlank() }?.let {
            heading(WorkbenchText.text("限制与缺失", "Limitations and missing information")) +
                QualityPresentation.paragraph(WorkbenchText.localize(it))
        }.orEmpty()
}
