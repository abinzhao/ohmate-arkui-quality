package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.*
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

/** 组件/方法文档：目录、契约详情、示例预览、完整站点预览和导出共用一个页面。 */
class DocsPanel(
    private val generate: () -> Unit,
    private val export: (JsonObject) -> Unit,
    private val previewComponent: (JsonObject, String) -> Unit,
    private val previewSite: (JsonObject) -> Unit,
    private val copyExample: (String) -> Unit,
    private val onNavigate: () -> Unit = {}
) : WorkbenchPage("docs", "quallens.docs-scroll") {
    private val generated = WorkbenchKit.label("", 9f, false, WorkbenchStyles.tertiary).apply {
        name = "quallens.docs-generated"
    }
    private val stats = object : JPanel(GridLayout(1, 4, JBUI.scale(4), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }.apply { isOpaque = false }
    private val search = JBTextField().apply {
        name = "quallens.docs-search"
        emptyText.text = WorkbenchKit.text("搜索组件或方法", "Search components or methods")
        accessibleContext.accessibleName = emptyText.text
    }
    private val list = WorkbenchKit.vertical().apply { name = "quallens.docs-list" }
    private val filters = WorkbenchStyles.actions().apply { name = "quallens.docs-filters" }
    private val count = WorkbenchKit.label("", 9.5f).apply { name = "quallens.docs-count" }
    private val previewNotice = WorkbenchNotice().apply { name = "quallens.docs-preview-status" }
    private val failure = WorkbenchNotice().apply { name = "quallens.docs-failure" }
    private val generationLoading = WorkbenchLoading().apply { name = "quallens.docs-loading" }
    private val noMatches = WorkbenchKit.label(WorkbenchKit.text("没有匹配结果，请调整筛选。", "No matches. Adjust the filters."))
    private var kind = "all"
    private var sampleStatus = "all"
    private val empty = WorkbenchKit.vertical()
    private val emptyGenerate = WorkbenchKit.primary(WorkbenchKit.text("生成组件/方法文档", "Generate component/method docs"),
        "book", "quallens.docs-generate-empty", generate)
    private val generateButton = WorkbenchKit.smallGhost(WorkbenchKit.text("生成 / 重新生成", "Generate / regenerate"),
        "refresh", "quallens.docs-generate", generate)
    private val exportButton = WorkbenchKit.smallGhost(WorkbenchKit.text("导出站点 / JSON", "Export site / JSON"), "download",
        "quallens.docs-export") { run?.let(export) }
    private val siteButton = WorkbenchKit.smallGhost(WorkbenchKit.text("预览完整站点", "Preview full site"), "book",
        "quallens.docs-full") { run?.let(previewSite) }
    private val catalog = WorkbenchKit.vertical()
    private val detail = WorkbenchKit.vertical()
    private val detailCrumb = WorkbenchKit.label("", 9.5f, false, WorkbenchStyles.tertiary).apply {
        name = "quallens.docs-detail-breadcrumb"; foreground = WorkbenchStyles.tertiary
    }
    private val detailTitle = QualityText("", 16f, true).apply {
        name = "quallens.docs-detail-title"; foreground = WorkbenchStyles.text
    }
    private val detailTagHost = WorkbenchStyles.actions().apply { name = "quallens.docs-detail-tag" }
    private val detailReader = WorkbenchHtmlPane().apply {
        name = "quallens.docs-detail-reader"; isOpaque = false; background = WorkbenchStyles.canvas
    }
    private val detailPreview = WorkbenchKit.primary(WorkbenchKit.text("在 DevEco 中预览", "Preview in DevEco"),
        "eye", "quallens.docs-detail-preview") {
        selected?.let { symbol -> run?.let { previewComponent(it, symbol.get("id").asString) } }
    }
    private val detailCopy = WorkbenchKit.smallGhost(WorkbenchKit.text("复制示例", "Copy example"),
        "copy", "quallens.docs-detail-copy") {
        selected?.let { exampleOf(it)?.get("text")?.asString?.takeIf(String::isNotBlank)?.let(copyExample) }
    }
    private val detailSite = WorkbenchKit.smallGhost(WorkbenchKit.text("预览完整站点", "Preview full site"),
        "book", "quallens.docs-detail-site") { run?.let(previewSite) }
    private val cards = object : VisibleCardPanel() {
        override fun getPreferredSize(): Dimension {
            val visible = components.firstOrNull { it.isVisible }?.preferredSize ?: return super.getPreferredSize()
            return Dimension(visible.width + insets.left + insets.right, visible.height + insets.top + insets.bottom)
        }
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply { isOpaque = false }
    private var task: QualityTask? = null
    private var run: JsonObject? = null
    private var data: JsonObject? = null
    private var symbols: List<JsonObject> = emptyList()
    private var examples: Map<String, JsonObject> = emptyMap()
    private var selected: JsonObject? = null
    private var detailOpen = false
    private var previewBusy = false
    private var catalogPosition = Point()
    val detailName: String? get() = selected?.takeIf { detailOpen }?.get("name")?.asString

    init {
        val group = ButtonGroup()
        listOf("all" to WorkbenchKit.text("全部", "All"), "component" to WorkbenchKit.text("组件", "Components"),
            "function" to WorkbenchKit.text("方法", "Methods")).forEach { (key, label) ->
            filters.add(WorkbenchStyles.toggle(label, key == "all").apply {
                name = "quallens.docs-kind-$key"; accessibleContext.accessibleName = label; group.add(this)
                addActionListener { kind = key; filter() }
            })
        }
        val statuses = JComboBox(arrayOf("all", "passed", "unverified", "failed", "unsupported")).apply {
            name = "quallens.docs-status-filter"
            accessibleContext.accessibleName = WorkbenchKit.text("筛选示例状态", "Filter example status")
            renderer = ListCellRenderer { _, value, _, selected, _ ->
                JLabel(if (value == "all") WorkbenchKit.text("全部状态", "All statuses") else statusLabel(value)).apply {
                    font = WorkbenchStyles.font(10f); foreground = WorkbenchStyles.text
                    isOpaque = true; background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.card
                    border = JBUI.Borders.empty(4, 6)
                }
            }
            addActionListener { sampleStatus = selectedItem as String; filter() }
        }
        filters.add(statuses)
        search.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = filter()
            override fun removeUpdate(e: DocumentEvent) = filter()
            override fun changedUpdate(e: DocumentEvent) = filter()
        })
        empty.apply {
            add(WorkbenchKit.note("book", WorkbenchKit.text(
                "还没有组件/方法文档。生成会读取当前工程的 components / utils 源码；不需要模型。",
                "No component/method docs yet. Generation reads components / utils in this project; no model required."),
                null, "quallens.docs-empty"))
            add(WorkbenchKit.gap(7))
            add(emptyGenerate)
        }
        catalog.apply {
            add(WorkbenchKit.breadcrumb(WorkbenchKit.text("组件/方法文档", "Component/method docs")))
            add(WorkbenchKit.gap(4))
            add(generated)
            add(WorkbenchKit.title(WorkbenchKit.text("组件/方法文档", "Component/method docs")))
            add(WorkbenchKit.gap(3))
            add(WorkbenchKit.description(WorkbenchKit.text(
                "查组件和方法的参数、事件、示例与完整站点。编译状态逐项标注，预览、复制和导出可直接操作。",
                "Look up component and method contracts, events, examples and the full site. Compilation status is shown per example; preview, copy and export directly.")))
            add(WorkbenchKit.gap(9))
            add(stats)
            add(WorkbenchKit.gap(8))
            add(WorkbenchStyles.searchField(search))
            add(filters); add(count)
            add(previewNotice)
            add(failure)
            add(generationLoading)
            add(WorkbenchKit.gap(6))
            add(empty)
            add(noMatches); add(list)
            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.horizontal(generateButton, exportButton, siteButton))
            add(WorkbenchKit.gap(7))
            add(WorkbenchKit.note("info", WorkbenchKit.text(
                "示例只有编译通过才标记为可用；暂不支持的组件会说明原因。",
                "Examples are marked available only after compilation; unsupported components explain why."), WorkbenchStyles.accent))
        }
        detail.apply {
            add(detailCrumb)
            add(WorkbenchKit.gap(6))
            add(WorkbenchKit.horizontal(detailTagHost, detailTitle))
            add(WorkbenchKit.gap(7))
            add(detailReader)
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.horizontal(detailPreview, detailCopy, detailSite))
            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.note("info", WorkbenchKit.text(
                "详情来自当前 docs 报告；示例只有真实编译通过才标记为可用。",
                "Details come from the current docs report; examples are available only after a real compilation.")))
        }
        cards.add(catalog, "catalog"); cards.add(detail, "detail")
        fill(cards)
        updateStats()
        filter()
        empty.isVisible = true
        list.isVisible = false
        updateDocumentActions()
        updateTask(null)
        showCard("catalog")
    }

    fun setReport(task: QualityTask?, report: ReportView?) {
        val next = report?.report?.takeIf { it.get("taskType")?.asString == "docs" }
        if (next == null) {
            if (task?.type == "docs") updateTask(task)
            return
        }
        this.task = task
        val wasOpen = detailOpen
        run = next
        data = next?.getAsJsonObject("data")
        symbols = data?.getAsJsonArray("symbols")?.mapNotNull { it as? JsonObject }.orEmpty()
        examples = data?.getAsJsonArray("examples")?.mapNotNull { it as? JsonObject }
            ?.associateBy { it.get("symbolId")?.asString.orEmpty() }.orEmpty()
        generated.text = next?.get("finishedAt")?.asString?.let(WorkbenchKit::formatClock).orEmpty()
        selected = null; detailOpen = false; catalogPosition = Point()
        updateStats()
        filter()
        empty.isVisible = symbols.isEmpty()
        list.isVisible = symbols.isNotEmpty()
        updateDocumentActions()
        if (wasOpen) onNavigate()
        updateTask(task)
        showCard("catalog")
        revalidate(); repaint()
    }

    private fun updateStats() {
        val passed = examples.values.count { it.get("status")?.asString == "passed" }
        val unverified = examples.values.count { it.get("status")?.asString == "unverified" }
        val unsupported = examples.values.count { it.get("status")?.asString == "unsupported" }
        stats.removeAll()
        listOf(
            Triple("${symbols.size}", WorkbenchKit.text("组件与方法", "Contracts"), WorkbenchStyles.text),
            Triple("$passed", WorkbenchKit.text("示例可用", "Ready"), WorkbenchStyles.success),
            Triple("$unverified", WorkbenchKit.text("待确认", "Pending confirmation"), WorkbenchStyles.warning),
            Triple("$unsupported", WorkbenchKit.text("暂不支持", "Unsupported"), WorkbenchStyles.danger)
        ).forEach { (value, label, color) ->
            stats.add(object : JPanel(BorderLayout()) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
                override fun paintComponent(g: Graphics) {
                    val copy = g.create() as Graphics2D
                    copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                    copy.color = WorkbenchStyles.surface
                    copy.fillRoundRect(0, 0, width, height, JBUI.scale(12), JBUI.scale(12))
                    copy.color = WorkbenchStyles.line
                    copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(12), JBUI.scale(12))
                    copy.dispose(); super.paintComponent(g)
                }
            }.apply {
                isOpaque = false; border = JBUI.Borders.empty(7, 6)
                add(JLabel(value).apply {
                    font = WorkbenchStyles.font(14f, true); foreground = color; horizontalAlignment = SwingConstants.CENTER
                }, BorderLayout.CENTER)
                add(JLabel(label).apply {
                    font = WorkbenchStyles.font(8.5f); foreground = WorkbenchStyles.tertiary
                    horizontalAlignment = SwingConstants.CENTER
                }, BorderLayout.SOUTH)
            })
        }
    }

    fun updateTask(task: QualityTask?) {
        this.task = task
        val active = task?.status in setOf("queued", "running")
        if (active) generationLoading.start() else generationLoading.stop()
        emptyGenerate.isEnabled = !active; generateButton.isEnabled = !active
        emptyGenerate.text = if (active) WorkbenchKit.text("正在生成…", "Generating…") else WorkbenchKit.text("生成组件/方法文档", "Generate component/method docs")
        generateButton.text = if (active) WorkbenchKit.text("正在生成…", "Generating…") else WorkbenchKit.text("生成 / 重新生成", "Generate / regenerate")
        val (title, body, tone) = when (task?.status) {
            "queued", "running" -> Triple(WorkbenchKit.text("正在生成组件/方法文档", "Generating component/method docs"),
                WorkbenchKit.text("正在提取组件与方法；已有目录继续保留。", "Extracting components and methods. The existing catalog is preserved."), WorkbenchStyles.accent)
            "failed" -> Triple(WorkbenchKit.text("生成失败", "Generation failed"),
                WorkbenchText.localize(task.message).ifBlank { WorkbenchKit.text("可重新生成，已有目录保留。", "Regenerate to retry. The existing catalog is preserved.") }, WorkbenchStyles.danger)
            "cancelled" -> Triple(WorkbenchKit.text("生成已取消", "Generation cancelled"),
                WorkbenchKit.text("可重新生成。", "Regenerate to retry."), WorkbenchStyles.warning)
            "incomplete" -> Triple(WorkbenchKit.text("提取尚不完整", "Extraction is incomplete"),
                WorkbenchKit.text("请查看契约详情与报告中的缺失说明。", "Review missing information in contract details and the report."), WorkbenchStyles.warning)
            else -> Triple("", "", WorkbenchStyles.accent)
        }
        failure.update(title, body, tone)
    }

    fun showMessage(message: String, tone: Color = WorkbenchStyles.warning) {
        failure.update(WorkbenchText.localize(message), "", tone)
    }

    fun previewState(busy: Boolean, message: String) {
        previewBusy = busy
        updateDetailPreview()
        previewNotice.update(if (busy) WorkbenchKit.text("正在启动原生 Previewer", "Starting native Previewer") else "",
            WorkbenchText.localize(message), if (busy || message.isBlank()) WorkbenchStyles.accent else WorkbenchStyles.success)
        revalidate(); repaint()
    }

    fun openDetail(symbol: JsonObject) {
        catalogPosition = scrollPane()?.viewport?.viewPosition ?: Point()
        selected = symbol; detailOpen = true; renderDetail(); showCard("detail")
        SwingUtilities.invokeLater { if (detailOpen && selected === symbol) scrollPane()?.viewport?.viewPosition = Point() }
        onNavigate()
    }

    fun closeDetail(): Boolean {
        if (!detailOpen) return false
        detailOpen = false; selected = null
        showCard("catalog")
        SwingUtilities.invokeLater { if (!detailOpen) scrollPane()?.viewport?.viewPosition = catalogPosition }
        onNavigate(); return true
    }

    private fun renderDetail() {
        val symbol = selected ?: return
        val report = run ?: return
        val reportData = report.getAsJsonObject("data") ?: return
        val example = exampleOf(symbol)
        val status = example?.get("status")?.asString ?: "unsupported"
        val name = symbol.get("name")?.asString.orEmpty()
        detailCrumb.text = WorkbenchKit.text("组件/方法文档 / $name", "Component/method docs / $name")
        detailTitle.text = name
        detailTagHost.removeAll()
        detailTagHost.add(WorkbenchKit.tag(if (symbol.get("kind")?.asString == "component")
            WorkbenchKit.text("组件", "Component") else WorkbenchKit.text("方法", "Method"),
            if (symbol.get("kind")?.asString == "component") WorkbenchStyles.accent else WorkbenchStyles.info))
        detailTagHost.add(WorkbenchKit.tag(statusLabel(status), when (status) {
            "passed" -> WorkbenchStyles.success; "failed" -> WorkbenchStyles.danger
            "unverified" -> WorkbenchStyles.warning; else -> WorkbenchStyles.tertiary
        }))
        detailReader.accessibleContext.accessibleName = WorkbenchKit.text("契约详情：", "Contract details: ") + name
        detailReader.text = QualityPresentation.html(documentContractBody(symbol, reportData))
        detailReader.caretPosition = 0
        val text = example?.get("text")?.asString?.takeIf(String::isNotBlank)
        updateDetailPreview()
        detailCopy.isEnabled = text != null
        updateDocumentActions()
        detailTagHost.revalidate(); detailTagHost.repaint(); detail.revalidate(); detail.repaint()
    }

    private fun updateDetailPreview() {
        val sample = selected?.let(::exampleOf)
        val status = sample?.get("status")?.asString ?: "unsupported"
        val available = sample?.get("text")?.asString?.isNotBlank() == true && status in setOf("passed", "unverified")
        detailPreview.text = if (previewBusy) WorkbenchKit.text("取消预览", "Cancel preview")
        else WorkbenchKit.text("在 DevEco 中预览", "Preview in DevEco")
        detailPreview.accessibleContext.accessibleName = detailPreview.text
        detailPreview.isEnabled = previewBusy || available
        detailPreview.toolTipText = when {
            previewBusy -> WorkbenchKit.text("取消当前原生预览", "Cancel the current native preview")
            available -> WorkbenchKit.text("在 DevEco 中预览示例", "Preview the example in DevEco")
            else -> sample?.get("reason")?.asString ?: statusLabel(status)
        }
    }

    private fun updateDocumentActions() {
        val hasReport = run != null
        val hasSite = hasPreviewableSite()
        exportButton.isEnabled = hasReport
        siteButton.isEnabled = hasSite
        detailSite.isEnabled = hasSite
        val missing = WorkbenchKit.text("生成文档后可用", "Available after generating docs")
        exportButton.toolTipText = if (hasReport) WorkbenchKit.text("导出离线 HTML 站点、版本化 JSON 清单或 Markdown",
            "Export the offline HTML site, versioned JSON manifest or Markdown") else missing
        siteButton.toolTipText = if (hasSite) WorkbenchKit.text("在悬浮窗中预览完整多页站点", "Preview the full multi-page site in a floating window") else missing
        detailSite.toolTipText = siteButton.toolTipText
    }

    private fun hasPreviewableSite(): Boolean {
        val report = data ?: return false
        val site = report.get("site") as? JsonObject
        if (site != null && site.size() > 0) return true
        val html = report.get("html") ?: return false
        return html.isJsonPrimitive && html.asString.isNotBlank()
    }

    fun themeChanged() {
        val position = scrollPane()?.viewport?.viewPosition
        if (detailOpen) renderDetail()
        list.revalidate(); list.repaint()
        SwingUtilities.invokeLater { if (position != null) scrollPane()?.viewport?.viewPosition = position }
    }

    private fun filter() {
        val query = search.text.trim().lowercase()
        val shown = symbols.filter {
            (kind == "all" || it.get("kind")?.asString == kind) &&
                (sampleStatus == "all" || (exampleOf(it)?.get("status")?.asString ?: "unsupported") == sampleStatus) &&
                (query.isEmpty() || listOf(it.get("name")?.asString, it.get("file")?.asString,
                    it.get("description")?.asString, it.get("kind")?.asString)
                    .any { value -> value?.lowercase()?.contains(query) == true })
        }
        list.removeAll(); shown.forEach { list.add(docRow(it)) }
        count.text = WorkbenchKit.text("${shown.size} / ${symbols.size} 项", "${shown.size} / ${symbols.size} items")
        noMatches.isVisible = shown.isEmpty() && symbols.isNotEmpty()
        revalidate(); repaint()
    }

    private fun exampleOf(symbol: JsonObject): JsonObject? = examples[symbol.get("id")?.asString.orEmpty()]
    private fun statusLabel(status: String?) = when (status) {
        "passed" -> WorkbenchKit.text("编译通过", "Compiled")
        "unverified" -> WorkbenchKit.text("未编译", "Not compiled")
        "failed" -> WorkbenchKit.text("编译失败", "Compilation failed")
        else -> WorkbenchKit.text("暂不支持", "Unsupported")
    }

    private fun scrollPane(): JBScrollPane? {
        fun find(component: Component): JBScrollPane? {
            if (component is JBScrollPane && component.name == "quallens.docs-scroll") return component
            if (component is Container) for (child in component.components) find(child)?.let { return it }
            return null
        }
        return find(this)
    }

    private fun showCard(name: String) {
        (cards.layout as CardLayout).show(cards, name)
        cards.revalidate(); cards.repaint(); revalidate(); repaint()
    }

    private fun docRow(symbol: JsonObject) = object : JPanel(BorderLayout(0, JBUI.scale(6))) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        init {
            isOpaque = false; border = JBUI.Borders.empty(10, 7)
            val example = exampleOf(symbol)
            val status = example?.get("status")?.asString ?: "unsupported"
            val id = symbol.get("id")?.asString.orEmpty()
            val sample = example?.get("text")?.asString?.takeIf(String::isNotBlank)
            val component = symbol.get("kind")?.asString == "component"
            add(WorkbenchKit.vertical().apply {
                add(WorkbenchStyles.actions(
                    WorkbenchKit.link(symbol.get("name")?.asString.orEmpty(), "quallens.docs-open-$id") { openDetail(symbol) }.apply {
                        font = Font(Font.MONOSPACED, Font.BOLD, WorkbenchStyles.font(10.5f).size)
                    },
                    WorkbenchKit.tag(if (component) WorkbenchKit.text("组件", "Component") else WorkbenchKit.text("方法", "Method"),
                        if (component) WorkbenchStyles.accent else WorkbenchStyles.info),
                    WorkbenchKit.tag(statusLabel(status), when (status) {
                        "passed" -> WorkbenchStyles.success; "failed" -> WorkbenchStyles.danger
                        "unverified" -> WorkbenchStyles.warning; else -> WorkbenchStyles.tertiary
                    })))
                add(WorkbenchKit.gap(2))
                val params = symbol.getAsJsonArray("parameters")?.size() ?: 0
                add(WorkbenchKit.label(listOf(symbol.get("file")?.asString.orEmpty(), WorkbenchKit.text("$params 个参数", "$params params"))
                    .filter { it.isNotBlank() }.joinToString(" · "), 9f, false, WorkbenchStyles.tertiary))
            }, BorderLayout.CENTER)
            add(WorkbenchStyles.actions(
                WorkbenchKit.smallGhost(WorkbenchKit.text("预览", "Preview"), "eye", "quallens.docs-preview-$id") {
                    run?.let { previewComponent(it, id) }
                }.apply {
                    isEnabled = sample != null && status in setOf("passed", "unverified")
                    toolTipText = if (isEnabled) WorkbenchKit.text("在 DevEco 中预览示例", "Preview the example in DevEco")
                    else example?.get("reason")?.asString ?: statusLabel(status)
                },
                WorkbenchKit.smallGhost(WorkbenchKit.text("复制示例", "Copy example"), "copy", "quallens.docs-copy-$id") {
                    sample?.let(copyExample)
                }.apply { isEnabled = sample != null }
            ), BorderLayout.SOUTH)
        }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = WorkbenchStyles.line
            copy.fillRect(0, height - 1, width, 1)
            copy.dispose(); super.paintComponent(g)
        }
    }
}

/** 目录、详情和完整站点消费同一份契约与示例事实。 */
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
