package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.*
import java.util.Locale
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
    private val verifyExample: (JsonObject, String) -> Unit,
    private val onNavigate: () -> Unit = {}
) : WorkbenchPage("docs", "quallens.docs-scroll") {
    private val search = DocsSearchInput(WorkbenchKit.text("搜索名称、别名或参数", "Search names, aliases or parameters")).apply {
        name = "quallens.docs-search"
        accessibleContext.accessibleName = WorkbenchKit.text("搜索名称、别名、参数或事件", "Search names, aliases, parameters or events")
    }
    private val kindFilter = DocsCombo(arrayOf("all", "component", "function"), ::kindLabel,
        WorkbenchKit.text("全部类型", "All types"), "quallens.docs-kind-filter", 84)
    private val statusFilter = DocsCombo(arrayOf("all", "missing-doc", "passed", "unverified", "failed", "unsupported", "not-generated", "stale"),
        ::statusFilterLabel, WorkbenchKit.text("全部状态", "All statuses"), "quallens.docs-status-filter", 96)
    private val moduleFilter = DocsCombo(arrayOf(""), { value: String ->
        value.ifBlank { WorkbenchKit.text("全部模块", "All modules") }
    }, WorkbenchKit.text("模块", "Module"), "quallens.docs-module-filter", 96)
    private val filterRow = JPanel(WrapLayout().apply {
        hgap = JBUI.scale(6); vgap = JBUI.scale(4); alignment = FlowLayout.RIGHT
    }).apply {
        isOpaque = false; name = "quallens.docs-filters"
        add(kindFilter); add(moduleFilter); add(statusFilter)
    }
    private val searchBar = DocsSearchBar(search)
    private val toolbar = DocsResponsiveToolbar(searchBar, filterRow)
    private val searchTimer = Timer(180) { filter() }.apply { isRepeats = false }
    private var kind = "all"
    private var sampleStatus = "all"
    private var modules = emptyList<Pair<String, String>>()
    private val generated = WorkbenchKit.label("", 9f, false, WorkbenchStyles.tertiary).apply {
        name = "quallens.docs-generated"
    }
    private val catalogCrumb = SingleLineLabel("", 9.5f, false, WorkbenchStyles.tertiary).apply {
        name = "quallens.docs-header-crumb"
    }
    private val catalogTitle = SingleLineLabel("", 18f, true, WorkbenchStyles.text).apply {
        name = "quallens.docs-header-title"
    }
    private val catalogTags = JPanel(FlowLayout(FlowLayout.LEFT, JBUI.scale(6), 0)).apply {
        isOpaque = false; name = "quallens.docs-header-tags"
    }
    private val catalogTitleRow = DocsTitleRow(catalogTitle, catalogTags)
    private val catalogDescription = QualityText("", 10.5f).apply {
        foreground = WorkbenchStyles.muted; name = "quallens.docs-header-description"
    }
    private val catalogBody = WorkbenchKit.vertical(catalogTitleRow, WorkbenchKit.gap(3), catalogDescription)
    private val generateButton = WorkbenchStyles.primary(
        WorkbenchKit.iconButton("refresh", WorkbenchKit.text("生成", "Generate"), "quallens.docs-generate", generate, 16)
            .apply { icon = WorkbenchIcons.get("refresh", 16, WorkbenchStyles.onAccent) })
    private val exportButton = WorkbenchKit.iconButton("download",
        WorkbenchKit.text("导出文档/站点/JSON", "Export docs/site/JSON"), "quallens.docs-export", { run?.let(export) }, 16)
    private val siteButton = WorkbenchKit.iconButton("book",
        WorkbenchKit.text("静态站点", "Static site"), "quallens.docs-site", { run?.let(previewSite) }, 16)
    private val headerActions = DocsActionRow().apply {
        isOpaque = false; name = "quallens.docs-header-actions"
        add(generateButton); add(exportButton); add(siteButton)
    }
    private val catalogHeader = WorkbenchKit.vertical(
        catalogCrumb, WorkbenchKit.gap(4), DocsResponsiveHeader(catalogBody, headerActions), WorkbenchKit.gap(3), generated)
    private val stats = object : JPanel(null) {
        override fun getPreferredSize(): Dimension {
            val width = WorkbenchStyles.viewportSpan(this) ?: parent?.width?.takeIf { it > 0 } ?: JBUI.scale(460)
            val columns = if (width < JBUI.scale(360)) 2 else 4
            val gap = JBUI.scale(4)
            val cardHeight = components.maxOfOrNull { it.preferredSize.height } ?: JBUI.scale(48)
            val rows = (componentCount + columns - 1) / columns
            return Dimension(width, rows * cardHeight + (rows - 1).coerceAtLeast(0) * gap)
        }
        override fun doLayout() {
            val columns = if (width < JBUI.scale(360)) 2 else 4
            val gap = JBUI.scale(4)
            val cardWidth = ((width - gap * (columns - 1)) / columns).coerceAtLeast(0)
            val cardHeight = components.maxOfOrNull { it.preferredSize.height } ?: JBUI.scale(48)
            components.forEachIndexed { index, component ->
                component.setBounds((index % columns) * (cardWidth + gap), (index / columns) * (cardHeight + gap),
                    cardWidth, cardHeight)
            }
        }
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        // The scroll viewport uses the preferred height. Minimum-size probes must
        // not lay out the document again while Swing validates its view hierarchy.
        override fun getMinimumSize() = Dimension(0, 0)
    }.apply { isOpaque = false }
    private val list = WorkbenchKit.vertical().apply { name = "quallens.docs-list" }
    private val count = WorkbenchKit.label("", 9.5f).apply { name = "quallens.docs-count" }
    private val previewNotice = WorkbenchNotice().apply { name = "quallens.docs-preview-status" }
    private val failure = WorkbenchNotice().apply { name = "quallens.docs-failure" }
    private val generationLoading = WorkbenchLoading().apply { name = "quallens.docs-loading" }
    private val noMatches = WorkbenchKit.horizontal(
        WorkbenchKit.label(WorkbenchKit.text("没有匹配结果。", "No matches.")),
        WorkbenchKit.link(WorkbenchKit.text("清除筛选", "Clear filters"), "quallens.docs-clear-filters") { clearFilters() })
            .apply { name = "quallens.docs-no-matches" }
    private val empty = WorkbenchKit.vertical()
    private val catalog = WorkbenchKit.vertical()
    private val detail = WorkbenchKit.vertical()
    private val detailCrumb = SingleLineLabel("", 9.5f, false, WorkbenchStyles.tertiary).apply {
        name = "quallens.docs-detail-breadcrumb"
    }
    private val detailTitle = SingleLineLabel("", 18f, true, WorkbenchStyles.text).apply {
        name = "quallens.docs-detail-title"
    }
    private val detailTags = JPanel(FlowLayout(FlowLayout.LEFT, JBUI.scale(6), 0)).apply {
        isOpaque = false; name = "quallens.docs-detail-tag"
    }
    private val detailTitleRow = DocsTitleRow(detailTitle, detailTags)
    private val detailDescription = QualityText("", 10.5f).apply {
        foreground = WorkbenchStyles.muted; name = "quallens.docs-detail-description"
    }
    private val detailReader = WorkbenchHtmlPane().apply {
        name = "quallens.docs-detail-reader"; isOpaque = false; background = WorkbenchStyles.canvas
    }
    private val detailPreview = WorkbenchStyles.primary(
        WorkbenchKit.iconButton("eye", WorkbenchKit.text("在 DevEco 中预览", "Preview in DevEco"),
            "quallens.docs-detail-preview", {
        selected?.let { symbol -> run?.let { previewComponent(it, symbol.get("id").asString) } }
    }, 16).apply { icon = WorkbenchIcons.get("eye", 16, WorkbenchStyles.onAccent) })
    private val detailCopy = WorkbenchKit.iconButton("copy", WorkbenchKit.text("复制示例", "Copy example"),
        "quallens.docs-detail-copy", {
        selected?.let { exampleOf(it)?.get("text")?.asString?.takeIf(String::isNotBlank)?.let(copyExample) }
    }, 16)
    private val compileNotice = WorkbenchNotice().apply { name = "quallens.docs-compile-receipt" }
    private var jumpToCompileError: (() -> Unit)? = null
    private val compileErrorLink = WorkbenchKit.link(WorkbenchKit.text("查看首个编译错误", "Open first compiler error"),
        "quallens.docs-example-error") { jumpToCompileError?.invoke() }.apply { isVisible = false }
    private val compileExample = WorkbenchKit.iconButton("refresh", WorkbenchKit.text("编译示例", "Compile example"),
        "quallens.docs-example-compile", {
        selected?.let { symbol -> run?.let { verifyExample(it, symbol.get("id").asString) } }
    }, 16)
    private val detailActions = DocsActionRow().apply {
        isOpaque = false; name = "quallens.docs-detail-actions"
        add(detailPreview); add(detailCopy); add(compileExample)
    }
    private val detailHeader = WorkbenchKit.vertical(
        WorkbenchKit.link(WorkbenchKit.text("返回目录", "Back to catalog"), "quallens.docs-back-to-catalog") { closeDetail() },
        detailCrumb, WorkbenchKit.gap(4),
        DocsResponsiveHeader(WorkbenchKit.vertical(detailTitleRow, WorkbenchKit.gap(3), detailDescription), detailActions))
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
    private var debt: Map<String, JsonObject> = emptyMap()
    var onOpenSource: (JsonObject, JsonObject) -> Unit = { _, _ -> }
    private var examples: Map<String, JsonObject> = emptyMap()
    private var selected: JsonObject? = null
    private var detailOpen = false
    private var previewBusy = false
    private var catalogPosition = Point()
    val detailName: String? get() = selected?.takeIf { detailOpen }?.get("name")?.asString

    init {
        kindFilter.addActionListener { kind = kindFilter.selectedItem as String; filterNow() }
        statusFilter.addActionListener { sampleStatus = statusFilter.selectedItem as String; filterNow() }
        moduleFilter.addActionListener { filterNow() }
        search.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = scheduleFilter()
            override fun removeUpdate(e: DocumentEvent) = scheduleFilter()
            override fun changedUpdate(e: DocumentEvent) = scheduleFilter()
        })
        empty.apply {
            add(WorkbenchKit.note("book", WorkbenchKit.text(
                "还没有组件/方法文档。点击右上角“生成”，会读取当前工程的 components / utils 源码；不需要模型。",
                "No component/method docs yet. Use Generate in the header to read components / utils in this project; no model required."),
                null, "quallens.docs-empty"))
        }
        catalog.apply {
            add(catalogHeader)
            add(WorkbenchKit.gap(8))
            add(stats)
            add(WorkbenchKit.gap(8))
            add(toolbar)
            add(count)
            add(previewNotice)
            add(failure)
            add(generationLoading)
            add(WorkbenchKit.gap(6))
            add(empty)
            add(noMatches); add(list)
            add(WorkbenchKit.gap(7))
            add(WorkbenchKit.note("info", WorkbenchKit.text(
                "示例只有编译通过才标记为可用；暂不支持的组件会说明原因。",
                "Examples are marked available only after compilation; unsupported components explain why."), WorkbenchStyles.accent))
        }
        detail.apply {
            add(detailHeader)
            add(compileNotice)
            add(compileErrorLink)
            add(WorkbenchKit.gap(8))
            add(detailReader)
            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.note("info", WorkbenchKit.text(
                "详情来自当前 docs 报告；示例只有真实编译通过才标记为可用。",
                "Details come from the current docs report; examples are available only after a real compilation.")))
        }
        cards.add(catalog, "catalog"); cards.add(detail, "detail")
        fill(cards)
        renderCatalogHeader()
        updateStats()
        filterNow()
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
        data = next.getAsJsonObject("data")
        symbols = data?.getAsJsonArray("symbols")?.mapNotNull { it as? JsonObject }.orEmpty()
        examples = data?.getAsJsonArray("examples")?.mapNotNull { it as? JsonObject }
            ?.associateBy { it.get("symbolId")?.asString.orEmpty() }.orEmpty()
        debt = data?.getAsJsonObject("debt")?.getAsJsonArray("rows")?.mapNotNull { it as? JsonObject }
            ?.associateBy { QualityPresentation.value(it, "id") }.orEmpty()
        modules = data?.getAsJsonObject("dependencies")?.getAsJsonArray("modules")?.mapNotNull {
            val item = it.asJsonObject
            val path = item.get("path")?.asString ?: return@mapNotNull null
            val name = item.get("name")?.asString ?: return@mapNotNull null
            path to name
        }?.sortedByDescending { it.first.length }.orEmpty()
        val selectedModule = moduleFilter.selectedItem
        val listedModules = symbols.map(::moduleOf).filter(String::isNotBlank).distinct().sorted()
        moduleFilter.model = DefaultComboBoxModel((listOf("") + listedModules).toTypedArray())
        if (selectedModule in listedModules) moduleFilter.selectedItem = selectedModule
        generated.text = next.get("finishedAt")?.asString?.let(WorkbenchKit::formatClock).orEmpty()
        selected = null; detailOpen = false; catalogPosition = Point()
        updateStats()
        filterNow()
        empty.isVisible = symbols.isEmpty()
        list.isVisible = symbols.isNotEmpty()
        updateDocumentActions()
        if (wasOpen) onNavigate()
        updateTask(task)
        renderCatalogHeader()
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
        updateGenerateButton(active)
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

    private fun updateGenerateButton(active: Boolean) {
        val label = when {
            active -> WorkbenchKit.text("正在生成…", "Generating…")
            run == null -> WorkbenchKit.text("生成", "Generate")
            else -> WorkbenchKit.text("重新生成", "Regenerate")
        }
        generateButton.isEnabled = !active
        generateButton.accessibleContext.accessibleName = label
        generateButton.toolTipText = if (active) WorkbenchKit.text("正在生成组件/方法文档", "Generating component/method docs")
        else label
        headerActions.revalidate(); headerActions.repaint()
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

    fun compilationState(report: JsonObject, symbolId: String, title: String, message: String, tone: Color,
                         openError: (() -> Unit)? = null) {
        if (run !== report || !detailOpen || selected?.get("id")?.asString != symbolId) return
        compileNotice.update(title, message, tone)
        jumpToCompileError = openError
        compileErrorLink.isVisible = openError != null
        detail.revalidate(); detail.repaint()
    }

    fun refreshCompilationValidity(isCurrent: (JsonObject) -> Boolean) {
        val report = run ?: return
        val symbolId = selected?.get("id")?.asString ?: return
        if (!detailOpen || !compileNotice.isVisible || !compileExample.isEnabled || isCurrent(report)) return
        compileExample.isEnabled = false
        compilationState(report, symbolId, WorkbenchKit.text("编译回执已过期", "Compilation result is stale"),
            WorkbenchKit.text("请保存工程并重新生成文档。", "Save the project and generate the docs again."), WorkbenchStyles.warning)
    }

    fun openDetail(symbol: JsonObject) {
        catalogPosition = scrollPane()?.viewport?.viewPosition ?: Point()
        selected = symbol; detailOpen = true; renderDetail(); renderDetailHeader(); showCard("detail")
        SwingUtilities.invokeLater { if (detailOpen && selected === symbol) scrollPane()?.viewport?.viewPosition = Point() }
        onNavigate()
    }

    fun closeDetail(): Boolean {
        if (!detailOpen) return false
        detailOpen = false; selected = null
        renderCatalogHeader()
        showCard("catalog")
        SwingUtilities.invokeLater { if (!detailOpen) scrollPane()?.viewport?.viewPosition = catalogPosition }
        onNavigate(); return true
    }

    private fun renderDetail() {
        val symbol = selected ?: return
        val report = run ?: return
        val reportData = report.getAsJsonObject("data") ?: return
        val example = exampleOf(symbol)
        val status = displayedStatus(symbol)
        val name = symbol.get("name")?.asString.orEmpty()
        detailReader.accessibleContext.accessibleName = WorkbenchKit.text("契约详情：", "Contract details: ") + name
        detailReader.text = QualityPresentation.html(documentContractBody(symbol, reportData))
        detailReader.caretPosition = 0
        val text = example?.get("text")?.asString?.takeIf(String::isNotBlank)
        compileNotice.update("", "", WorkbenchStyles.muted)
        jumpToCompileError = null
        compileErrorLink.isVisible = false
        compileExample.isEnabled = text != null && status !in setOf("unsupported", "stale")
        if (status == "stale") compilationState(report, QualityPresentation.value(symbol, "id"),
            WorkbenchKit.text("编译回执已过期", "Compilation result is stale"),
            WorkbenchKit.text("请重新生成文档，再编译该示例。", "Generate the docs again, then compile the example."), WorkbenchStyles.warning)
        updateDetailPreview()
        detailCopy.isEnabled = text != null
        updateDocumentActions()
        detail.revalidate(); detail.repaint()
    }

    private fun renderCatalogHeader() {
        catalogCrumb.fullText = "QualLens / " + WorkbenchKit.text("组件/方法文档", "Component/method docs")
        catalogTitle.fullText = WorkbenchKit.text("组件/方法文档", "Component/method docs")
        catalogDescription.text = WorkbenchKit.text(
            "查组件和方法的参数、事件、示例与静态站点。编译状态逐项标注，预览、复制和导出可直接操作。",
            "Look up component and method contracts, events, examples and the static site. Compilation status is shown per example; preview, copy and export directly.")
        catalogTags.removeAll()
        data?.getAsJsonObject("debt")?.getAsJsonObject("summary")?.let { counts ->
            val docs = QualityPresentation.value(counts, "documented") + "/" + QualityPresentation.value(counts, "publicSymbols")
            val examples = QualityPresentation.value(counts, "compiledExamples") + "/" + QualityPresentation.value(counts, "runnableExamples")
            catalogTags.add(WorkbenchKit.tag(WorkbenchKit.text("有效说明 $docs", "Documented $docs"), WorkbenchStyles.info))
            catalogTags.add(WorkbenchKit.tag(WorkbenchKit.text("已编译 $examples", "Compiled $examples"), WorkbenchStyles.info))
        }
        catalogTitle.foreground = WorkbenchStyles.text
        catalogDescription.foreground = WorkbenchStyles.muted
        generated.isVisible = generated.text.isNotBlank()
        catalogTags.revalidate(); catalogTags.repaint(); catalogHeader.revalidate(); catalogHeader.repaint()
    }

    private fun renderDetailHeader() {
        val symbol = selected ?: return
        val name = symbol.get("name")?.asString.orEmpty()
        val status = displayedStatus(symbol)
        val component = symbol.get("kind")?.asString == "component"
        detailCrumb.fullText = WorkbenchKit.text("组件/方法文档 / 详情", "Component/method docs / Detail")
        detailTitle.fullText = name
        detailDescription.text = descriptionOf(symbol)
        detailTags.removeAll()
        detailTags.add(WorkbenchKit.tag(if (component) WorkbenchKit.text("组件", "Component") else WorkbenchKit.text("方法", "Method"),
            if (component) WorkbenchStyles.accent else WorkbenchStyles.info))
        detailTags.add(WorkbenchKit.tag(statusLabel(status), statusTone(status)))
        detailTitle.foreground = WorkbenchStyles.text
        detailDescription.foreground = WorkbenchStyles.muted
        detailTags.revalidate(); detailTags.repaint(); detailHeader.revalidate(); detailHeader.repaint()
    }

    private fun updateDetailPreview() {
        val sample = selected?.let(::exampleOf)
        val status = selected?.let(::displayedStatus) ?: "unsupported"
        val available = sample?.get("text")?.asString?.isNotBlank() == true && status in setOf("passed", "unverified")
        val label = if (previewBusy) WorkbenchKit.text("取消预览", "Cancel preview")
        else WorkbenchKit.text("在 DevEco 中预览", "Preview in DevEco")
        detailPreview.accessibleContext.accessibleName = label
        detailPreview.toolTipText = label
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
        val missing = WorkbenchKit.text("生成文档后可用", "Available after generating docs")
        exportButton.toolTipText = if (hasReport) WorkbenchKit.text("导出离线 HTML 站点、版本化 JSON 清单或 Markdown",
            "Export the offline HTML site, versioned JSON manifest or Markdown") else missing
        siteButton.toolTipText = if (hasSite) WorkbenchKit.text("在悬浮窗中打开静态站点", "Open the static site in a floating window") else missing
        exportButton.accessibleContext.accessibleName = exportButton.toolTipText
        siteButton.accessibleContext.accessibleName = siteButton.toolTipText
        headerActions.revalidate(); headerActions.repaint()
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
        if (detailOpen) { renderDetail(); renderDetailHeader() } else renderCatalogHeader()
        searchBar.refreshTheme()
        list.revalidate(); list.repaint()
        SwingUtilities.invokeLater { if (position != null) scrollPane()?.viewport?.viewPosition = position }
    }

    private fun scheduleFilter() {
        searchBar.refreshClear()
        searchTimer.restart()
    }

    private fun filterNow() {
        searchTimer.stop()
        filter()
    }

    private fun filter() {
        val query = search.text.trim().lowercase(Locale.ROOT)
        val module = moduleFilter.selectedItem as? String ?: ""
        val shown = symbols.mapNotNull { symbol ->
            if ((kind != "all" && symbol.get("kind")?.asString != kind) ||
                (module.isNotEmpty() && moduleOf(symbol) != module) ||
                (sampleStatus == "missing-doc" && debtOf(symbol)?.get("documented")?.asBoolean != false) ||
                (sampleStatus !in setOf("all", "missing-doc") && displayedStatus(symbol) != sampleStatus))
                return@mapNotNull null
            val match = if (query.isEmpty()) null else searchMatch(symbol, query) ?: return@mapNotNull null
            symbol to match
        }
        list.removeAll(); shown.forEach { (symbol, match) -> list.add(docRow(symbol, match)) }
        count.text = WorkbenchKit.text("${shown.size} / ${symbols.size} 项", "${shown.size} / ${symbols.size} items")
        noMatches.isVisible = shown.isEmpty() && symbols.isNotEmpty()
        revalidate(); repaint()
    }

    private fun clearFilters() {
        search.text = ""
        kindFilter.selectedItem = "all"
        moduleFilter.selectedItem = ""
        statusFilter.selectedItem = "all"
        filterNow()
    }

    private fun moduleOf(symbol: JsonObject): String {
        val file = symbol.get("file")?.asString.orEmpty()
        return modules.firstOrNull { (path) -> file.startsWith("$path/") }?.second.orEmpty()
    }

    private fun searchMatch(symbol: JsonObject, query: String): String? {
        val name = symbol.get("name")?.asString
        val fields = mutableListOf<Pair<String, String?>>()
        fields.add(WorkbenchKit.text("名称", "Name") to name)
        listOf(symbol.get("exportName")?.asString, symbol.getAsJsonArray("memberPath")?.joinToString(".") { it.asString })
            .filter { it != name }.forEach { fields.add(WorkbenchKit.text("别名", "Alias") to it) }
        debtOf(symbol)?.getAsJsonArray("entries")?.forEach { entry ->
            (entry as? JsonObject)?.let { fields.add(WorkbenchKit.text("公开入口", "Public entry") to QualityPresentation.value(it, "name")) }
        }
        symbol.getAsJsonArray("parameters")?.forEach {
            val item = it.asJsonObject
            val role = when (item.get("role")?.asString) {
                "event" -> WorkbenchKit.text("事件", "Event")
                "slot" -> WorkbenchKit.text("插槽", "Slot")
                else -> WorkbenchKit.text("参数", "Parameter")
            }
            fields.add(role to item.get("name")?.asString)
        }
        fields.add(WorkbenchKit.text("来源", "Source") to symbol.get("file")?.asString)
        fields.add(WorkbenchKit.text("契约", "Contract") to symbol.get("description")?.asString?.take(256))
        return fields.firstOrNull { (_, value) -> value?.lowercase(Locale.ROOT)?.contains(query) == true }
            ?.let { (label, value) -> "$label: $value" }
    }

    private fun descriptionOf(symbol: JsonObject): String {
        val description = WorkbenchText.localize(symbol.get("description")?.asString.orEmpty())
            .lineSequence().map(String::trim).firstOrNull { it.isNotBlank() }
        return description ?: WorkbenchKit.text("源码未提供用途说明", "No description provided in source")
    }

    private fun kindLabel(value: String) = when (value) {
        "component" -> WorkbenchKit.text("组件", "Components")
        "function" -> WorkbenchKit.text("方法", "Methods")
        else -> WorkbenchKit.text("全部类型", "All types")
    }

    private fun statusFilterLabel(value: String) =
        when (value) {
            "all" -> WorkbenchKit.text("全部状态", "All statuses")
            "missing-doc" -> WorkbenchKit.text("缺说明", "Missing description")
            else -> statusLabel(value)
        }

    private fun statusTone(status: String) = when (status) {
        "passed" -> WorkbenchStyles.success
        "failed" -> WorkbenchStyles.danger
        "unverified", "stale" -> WorkbenchStyles.warning
        else -> WorkbenchStyles.tertiary
    }

    private fun exampleOf(symbol: JsonObject): JsonObject? = examples[symbol.get("id")?.asString.orEmpty()]
    private fun debtOf(symbol: JsonObject): JsonObject? = debt[QualityPresentation.value(symbol, "id")]
    private fun displayedStatus(symbol: JsonObject) = debtOf(symbol)?.get("exampleStatus")?.asString
        ?: exampleOf(symbol)?.get("status")?.asString ?: "unsupported"
    private fun statusLabel(status: String?) = when (status) {
        "passed" -> WorkbenchKit.text("编译通过", "Compiled")
        "unverified" -> WorkbenchKit.text("未编译", "Not compiled")
        "failed" -> WorkbenchKit.text("编译失败", "Compilation failed")
        "stale" -> WorkbenchKit.text("回执已过期", "Stale receipt")
        "not-generated" -> WorkbenchKit.text("未生成", "Not generated")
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

    private fun docRow(symbol: JsonObject, match: String?) = object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        init {
            isOpaque = false; border = JBUI.Borders.empty(8, 6)
            val example = exampleOf(symbol)
            val status = displayedStatus(symbol)
            val id = symbol.get("id")?.asString.orEmpty()
            val sample = example?.get("text")?.asString?.takeIf(String::isNotBlank)
            val component = symbol.get("kind")?.asString == "component"
            val description = descriptionOf(symbol)
            val file = symbol.get("file")?.asString.orEmpty()
            val params = symbol.getAsJsonArray("parameters")?.size() ?: 0
            val tags = JPanel(FlowLayout(FlowLayout.LEFT, JBUI.scale(6), 0)).apply {
                isOpaque = false
                add(WorkbenchKit.tag(if (component) WorkbenchKit.text("组件", "Component") else WorkbenchKit.text("方法", "Method"),
                    if (component) WorkbenchStyles.accent else WorkbenchStyles.info))
                add(WorkbenchKit.tag(statusLabel(status), statusTone(status)))
            }
            val titleLine = DocsTitleRow(
                WorkbenchKit.link(symbol.get("name")?.asString.orEmpty(), "quallens.docs-open-$id") { openDetail(symbol) }.apply {
                    font = Font(Font.MONOSPACED, Font.BOLD, WorkbenchStyles.font(10.5f).size)
                    horizontalAlignment = SwingConstants.LEFT
                    toolTipText = listOf(symbol.get("name")?.asString.orEmpty(), description, file,
                        WorkbenchKit.text("$params 个参数", "$params params")).filter(String::isNotBlank).joinToString("\n")
                }, tags)
            add(WorkbenchKit.vertical(
                titleLine,
                WorkbenchKit.gap(2),
                SingleLineLabel(description, 9f, false, WorkbenchStyles.tertiary).apply {
                    name = "quallens.docs-description-$id"
                    toolTipText = listOf(description, file).filter(String::isNotBlank).joinToString("\n")
                },
                WorkbenchKit.description(match.orEmpty()).apply {
                    isVisible = match != null
                    name = "quallens.docs-match-$id"
                }
            ), BorderLayout.CENTER)
            add(JPanel(FlowLayout(FlowLayout.RIGHT, JBUI.scale(4), 0)).apply {
                isOpaque = false; name = "quallens.docs-row-actions-$id"
                add(WorkbenchKit.iconButton("code", WorkbenchKit.text("打开声明源码", "Open source declaration"),
                    "quallens.docs-source-$id", { run?.let { onOpenSource(it, symbol) } }, 15))
                add(WorkbenchKit.iconButton("eye", WorkbenchKit.text("在 DevEco 中预览示例", "Preview the example in DevEco"),
                    "quallens.docs-preview-$id", {
                    run?.let { previewComponent(it, id) }
                }, 15).apply {
                    isEnabled = sample != null && status in setOf("passed", "unverified")
                    toolTipText = if (isEnabled) WorkbenchKit.text("在 DevEco 中预览示例", "Preview the example in DevEco")
                    else example?.get("reason")?.asString ?: statusLabel(status)
                    accessibleContext.accessibleName = toolTipText
                })
                add(WorkbenchKit.iconButton("copy", WorkbenchKit.text("复制示例", "Copy example"),
                    "quallens.docs-copy-$id", {
                    sample?.let(copyExample)
                }, 15).apply {
                    isEnabled = sample != null
                    toolTipText = if (isEnabled) WorkbenchKit.text("复制示例", "Copy example")
                    else WorkbenchKit.text("暂无可复制的示例", "No example to copy")
                    accessibleContext.accessibleName = toolTipText
                })
            }, BorderLayout.EAST)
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

/** 单行省略标签：名称、描述和头部标题在窄宽度下不换行，完整内容保留在 tooltip 与读屏名称中。 */
private class SingleLineLabel(initial: String, size: Float, bold: Boolean, color: Color) : JLabel() {
    var fullText: String = initial
        set(value) {
            field = value
            toolTipText = value
            getAccessibleContext().accessibleName = value
            revalidate(); repaint()
        }

    init {
        font = WorkbenchStyles.font(size, bold); foreground = color
        isOpaque = false; border = JBUI.Borders.empty()
        fullText = initial
    }

    override fun getPreferredSize(): Dimension {
        val metrics = getFontMetrics(font)
        return Dimension(metrics.stringWidth(fullText) + insets.left + insets.right,
            metrics.height + insets.top + insets.bottom)
    }

    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        copy.font = font; copy.color = foreground
        val metrics = copy.fontMetrics
        val available = (width - insets.left - insets.right).coerceAtLeast(0)
        if (available > 0) {
            val shown = if (metrics.stringWidth(fullText) <= available) fullText
            else ellipsize(fullText, metrics, available)
            copy.drawString(shown, insets.left, insets.top + metrics.ascent)
        }
        copy.dispose()
    }
}

/** 搜索输入保留宿主文本编辑能力，但由页面绘制左对齐占位和轻量焦点边框。 */
private class DocsSearchInput(private val placeholder: String) : JBTextField() {
    init {
        isOpaque = false; border = JBUI.Borders.empty(2, 0)
        font = WorkbenchStyles.font(11f); foreground = WorkbenchStyles.text
        caretColor = WorkbenchStyles.accent
        minimumSize = Dimension(0, JBUI.scale(22))
    }

    override fun paintComponent(g: Graphics) {
        super.paintComponent(g)
        if (text.isNullOrEmpty() && !hasFocus()) {
            val copy = g.create() as Graphics2D
            copy.font = font; copy.color = WorkbenchStyles.tertiary
            val metrics = copy.fontMetrics
            copy.drawString(placeholder, insets.left, insets.top + metrics.ascent)
            copy.dispose()
        }
    }
}

private class DocsSearchBar(val input: DocsSearchInput) : JPanel(BorderLayout(JBUI.scale(7), 0)) {
    private val clear = WorkbenchKit.iconButton("close", WorkbenchKit.text("清除搜索", "Clear search"),
        "quallens.docs-search-clear", {
            input.text = ""
            input.requestFocusInWindow()
        }, 13).apply { isVisible = false }

    init {
        name = "quallens.docs-search-bar"
        isOpaque = false; border = JBUI.Borders.empty(3, 8)
        add(JLabel(WorkbenchIcons.get("search", 14, WorkbenchStyles.tertiary)), BorderLayout.WEST)
        add(input, BorderLayout.CENTER)
        add(clear, BorderLayout.EAST)
        input.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = refreshClear()
            override fun removeUpdate(e: DocumentEvent) = refreshClear()
            override fun changedUpdate(e: DocumentEvent) = refreshClear()
        })
        input.addFocusListener(object : java.awt.event.FocusAdapter() {
            override fun focusGained(e: java.awt.event.FocusEvent) = repaint()
            override fun focusLost(e: java.awt.event.FocusEvent) = repaint()
        })
    }

    fun refreshClear() {
        clear.isVisible = input.text.isNotEmpty()
        revalidate(); repaint()
    }

    fun refreshTheme() {
        foreground = WorkbenchStyles.text
        repaint()
    }

    override fun getPreferredSize() = Dimension(JBUI.scale(220), JBUI.scale(30))
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        copy.color = WorkbenchStyles.card
        copy.fillRoundRect(0, 0, width, height, JBUI.scale(8), JBUI.scale(8))
        copy.color = if (input.hasFocus()) WorkbenchStyles.accent else WorkbenchStyles.line
        copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(8), JBUI.scale(8))
        copy.dispose()
        super.paintComponent(g)
    }
}

private class DocsCombo<T>(items: Array<T>, private val display: (T) -> String,
                           private val label: String, name: String, private val width: Int = 92) : JComboBox<T>(items) {
    init {
        this.name = name
        isOpaque = false; border = JBUI.Borders.empty(4, 7)
        font = WorkbenchStyles.font(10f); foreground = WorkbenchStyles.text
        preferredSize = Dimension(JBUI.scale(96), JBUI.scale(30))
        minimumSize = Dimension(JBUI.scale(62), preferredSize.height)
        renderer = ListCellRenderer { _, value, _, selected, _ -> JLabel(display(value)).apply {
            isOpaque = true; background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.surface
            foreground = WorkbenchStyles.text; font = WorkbenchStyles.font(10f); border = JBUI.Borders.empty(3, 5)
        } }
        getAccessibleContext().accessibleName = label
    }

    override fun getPreferredSize() = Dimension(JBUI.scale(width), JBUI.scale(30))
    override fun getMaximumSize() = Dimension(JBUI.scale(150), preferredSize.height)
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        copy.color = WorkbenchStyles.card
        copy.fillRoundRect(0, 0, width, height, JBUI.scale(8), JBUI.scale(8))
        copy.color = if (hasFocus()) WorkbenchStyles.accent else WorkbenchStyles.line
        copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(8), JBUI.scale(8))
        copy.dispose()
        super.paintComponent(g)
    }
}

private fun ellipsize(text: String, metrics: FontMetrics, width: Int): String {
    if (width <= 0) return ""
    val suffix = "…"
    if (metrics.stringWidth(suffix) > width) return ""
    var end = text.length
    while (end > 0 && metrics.stringWidth(text.substring(0, end) + suffix) > width) end--
    return if (end == 0) "" else text.substring(0, end) + suffix
}

/** 标题和 Tag 左对齐紧邻；空间不足时优先保留标题，隐藏 Tag。 */
private class DocsTitleRow(private val title: JComponent, private val tags: JComponent) : JPanel(null) {
    private val gap = JBUI.scale(6)
    init { isOpaque = false; add(title); add(tags) }

    override fun doLayout() {
        val available = width.coerceAtLeast(0)
        val titleSize = title.preferredSize
        val tagSize = tags.preferredSize
        val showTags = available >= tagSize.width + gap + JBUI.scale(60)
        tags.isVisible = showTags
        val titleWidth = minOf(titleSize.width, if (showTags) (available - tagSize.width - gap).coerceAtLeast(0) else available)
        val titleHeight = minOf(titleSize.height, height).coerceAtLeast(0)
        title.setBounds(0, ((height - titleHeight) / 2).coerceAtLeast(0), titleWidth, titleHeight)
        if (showTags) {
            val tagHeight = minOf(tagSize.height, height).coerceAtLeast(0)
            tags.setBounds(titleWidth + gap, ((height - tagHeight) / 2).coerceAtLeast(0), tagSize.width, tagHeight)
        }
    }

    override fun getPreferredSize(): Dimension {
        val titleSize = title.preferredSize
        val tagSize = tags.preferredSize
        return Dimension(titleSize.width + tagSize.width + gap,
            maxOf(titleSize.height, tagSize.height))
    }

    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
}

/** 标题与操作区优先保持左右两端对齐；窄宽度下操作区移到标题下方并右对齐。 */
private class DocsResponsiveHeader(private val left: JComponent, private val actions: JComponent) : JPanel(null) {
    init {
        name = "quallens.docs-header"; isOpaque = false; border = JBUI.Borders.empty(0, 0, 10, 0)
        add(left); add(actions)
    }

    private fun row(width: Int): Boolean {
        val actionWidth = actions.preferredSize.width
        return width >= JBUI.scale(420) && width - actionWidth - JBUI.scale(12) >= JBUI.scale(180)
    }

    override fun getPreferredSize(): Dimension {
        val width = WorkbenchStyles.viewportSpan(this) ?: parent?.width?.takeIf { it > 0 } ?: JBUI.scale(460)
        val leftSize = left.preferredSize; val actionSize = actions.preferredSize
        return if (row(width)) Dimension(width, maxOf(leftSize.height, actionSize.height) + insets.top + insets.bottom)
        else Dimension(width, leftSize.height + JBUI.scale(6) + actionSize.height + insets.top + insets.bottom)
    }

    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun doLayout() {
        val leftSize = left.preferredSize; val actionSize = actions.preferredSize
        if (row(width)) {
            val rowHeight = maxOf(leftSize.height, actionSize.height)
            left.setBounds(0, 0, (width - actionSize.width - JBUI.scale(12)).coerceAtLeast(0), rowHeight)
            actions.setBounds(width - actionSize.width, (rowHeight - actionSize.height) / 2, actionSize.width, actionSize.height)
        } else {
            left.setBounds(0, 0, width, leftSize.height)
            actions.setBounds(0, leftSize.height + JBUI.scale(6), width, actionSize.height)
        }
    }
}

/** 右侧操作行：宽时单行，窄时换行并保持右对齐；单个按钮超过可用宽度时收窄，避免溢出。 */
private class DocsActionRow : JPanel(null) {
    private val gap = JBUI.scale(8)
    private val rowGap = JBUI.scale(4)

    init { isOpaque = false }

    override fun getPreferredSize(): Dimension {
        val width = WorkbenchStyles.viewportSpan(this) ?: parent?.width?.takeIf { it > 0 } ?: JBUI.scale(460)
        val available = (width - insets.left - insets.right).coerceAtLeast(1)
        var rowWidth = 0; var rowHeight = 0; var height = 0; var maxWidth = 0
        components.forEach { component ->
            val size = component.preferredSize
            val itemWidth = minOf(size.width, available)
            if (rowWidth > 0 && rowWidth + gap + itemWidth > available) {
                maxWidth = maxOf(maxWidth, rowWidth); height += rowHeight + rowGap
                rowWidth = 0; rowHeight = 0
            }
            if (rowWidth > 0) rowWidth += gap
            rowWidth += itemWidth; rowHeight = maxOf(rowHeight, size.height)
        }
        height += rowHeight
        maxWidth = maxOf(maxWidth, rowWidth)
        return Dimension(maxWidth + insets.left + insets.right, height + insets.top + insets.bottom)
    }

    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun doLayout() {
        val available = (width - insets.left - insets.right).coerceAtLeast(1)
        var x = width - insets.right
        var y = insets.top
        var rowHeight = 0
        components.forEach { component ->
            val size = component.preferredSize
            val itemWidth = minOf(size.width, available)
            if (x - itemWidth < insets.left && x < width - insets.right) {
                y += rowHeight + rowGap; x = width - insets.right; rowHeight = 0
            }
            x -= itemWidth
            component.setBounds(x, y, itemWidth, size.height)
            rowHeight = maxOf(rowHeight, size.height)
            x -= gap
        }
    }
}

/** 搜索和筛选优先在同一行；极窄窗口才把筛选右对齐到下一行，避免控件被压到不可用。 */
private class DocsResponsiveToolbar(private val search: JComponent, private val filters: JComponent) : JPanel(null) {
    init { name = "quallens.docs-toolbar"; isOpaque = false; add(search); add(filters) }

    private fun row(width: Int): Boolean {
        val filterWidth = filters.preferredSize.width
        return width >= JBUI.scale(360) && width - filterWidth - JBUI.scale(8) >= JBUI.scale(80)
    }

    override fun getPreferredSize(): Dimension {
        val width = WorkbenchStyles.viewportSpan(this) ?: parent?.width?.takeIf { it > 0 } ?: JBUI.scale(460)
        val searchSize = search.preferredSize; val filterSize = filters.preferredSize
        return if (row(width)) Dimension(width, maxOf(searchSize.height, filterSize.height) + insets.top + insets.bottom)
        else Dimension(width, searchSize.height + JBUI.scale(6) + filterSize.height + insets.top + insets.bottom)
    }

    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun doLayout() {
        val searchSize = search.preferredSize; val filterSize = filters.preferredSize
        if (row(width)) {
            val rowHeight = maxOf(searchSize.height, filterSize.height)
            search.setBounds(0, (rowHeight - searchSize.height) / 2,
                (width - filterSize.width - JBUI.scale(8)).coerceAtLeast(0), searchSize.height)
            filters.setBounds(width - filterSize.width, (rowHeight - filterSize.height) / 2, filterSize.width, filterSize.height)
        } else {
            search.setBounds(0, 0, width, searchSize.height)
            filters.setBounds(0, searchSize.height + JBUI.scale(6), width, filterSize.height)
        }
    }
}

/** 目录、详情和完整站点消费同一份契约与示例事实。 */
internal fun documentContractBody(symbol: JsonObject, data: JsonObject): String {
    val sample = data.getAsJsonArray("examples")?.firstOrNull {
        it.asJsonObject.get("symbolId").asString == symbol.get("id").asString
    }?.asJsonObject
    val debt = data.getAsJsonObject("debt")?.getAsJsonArray("rows")?.firstOrNull {
        QualityPresentation.value(it as? JsonObject, "id") == QualityPresentation.value(symbol, "id")
    } as? JsonObject
    val sampleState = debt?.get("exampleStatus")?.asString ?: sample?.get("status")?.asString ?: "unsupported"
    val sampleStatus = when (sampleState) {
        "passed" -> WorkbenchText.text("编译通过", "Compilation passed")
        "failed" -> WorkbenchText.text("编译失败", "Compilation failed")
        "unverified" -> WorkbenchText.text("尚未编译", "Not compiled")
        "stale" -> WorkbenchText.text("回执已过期", "Stale receipt")
        "not-generated" -> WorkbenchText.text("未生成", "Not generated")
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
        row(WorkbenchText.text("来源", "Source"), "<code>${value("file").split('/').joinToString("/<br>") { escape(it) }}</code>") +
        (debt?.getAsJsonArray("entries")?.mapNotNull { it as? JsonObject }?.drop(1)?.takeIf { it.isNotEmpty() }?.let { entries ->
            row(WorkbenchText.text("公开入口", "Public entries"), entries.joinToString("<br>") {
                escape(QualityPresentation.value(it, "file") + " · " + QualityPresentation.value(it, "name"))
            })
        } ?: "") +
        (if (component) row(WorkbenchText.text("事件", "Events"), escape(
            events.joinToString("；") { QualityPresentation.value(it, "name") }.ifBlank { WorkbenchText.text("无", "None") }))
        else row(WorkbenchText.text("返回值", "Returns"), "<code>${escape(value("returnType"))}</code>")) +
        row(WorkbenchText.text("示例状态", "Example"), QualityPresentation.tag(sampleStatus, QualityPresentation.color(sampleState))) +
        value("version").takeIf { it.isNotBlank() }?.let { row(WorkbenchText.text("版本", "Since"), escape(it)) }.orEmpty() +
        "</table>"
    val usedBy = data.getAsJsonArray("pages")?.mapNotNull { it as? JsonObject }?.filter { page ->
        page.getAsJsonArray("components")?.any { it.asString == value("id") } == true
    }.orEmpty()
    val usedBySection = heading(WorkbenchText.text("使用页面", "Used by pages")) +
        (if (usedBy.isEmpty()) QualityPresentation.paragraph(WorkbenchText.text("当前工程未读取到引用此契约的页面",
            "No page referencing this contract was read in this project"))
        else usedBy.joinToString("") { page ->
            "<p><b>${escape(QualityPresentation.value(page, "route"))}</b> · <font color='$muted'>" +
                "${escape(QualityPresentation.value(page, "module"))}</font></p>"
        })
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
        usedBySection +
        heading(WorkbenchText.text("契约", "Contract")) + ArkTsHighlight.code(value("signature"), WorkbenchStyles::readingTokenColor) +
        heading(WorkbenchText.text("参数 / 属性 / 事件", "Parameters / properties / events")) + parameterTable +
        heading(WorkbenchText.text("使用示例", "Usage example")) +
        QualityPresentation.paragraph(QualityPresentation.tag(sampleStatus, QualityPresentation.color(sampleState)) +
            (sample?.get("reason")?.asString?.takeIf { it.isNotBlank() }?.let { " · ${escape(WorkbenchText.localize(it))}" } ?: "")) +
        (if (sampleText != null) ArkTsHighlight.code(sampleText, WorkbenchStyles::readingTokenColor) +
            QualityPresentation.paragraph(WorkbenchText.text(
                "示例文件 $sampleFile 自带 @Entry 与 @Preview：页面预览可点击交互，组件预览为静态渲染。" +
                    "编译状态以真实 Hvigor 构建（quallensVerifyExamples）记录为准。",
                "Example $sampleFile carries @Entry and @Preview: page preview is interactive, component preview is static. " +
                    "Compilation status comes from a real Hvigor build (quallensVerifyExamples)."))
        else QualityPresentation.paragraph(WorkbenchText.localize(sampleReason))) +
        value("unsupported").takeIf { it.isNotBlank() }?.let {
            heading(WorkbenchText.text("限制与缺失", "Limitations and missing information")) +
                QualityPresentation.paragraph(WorkbenchText.localize(it))
        }.orEmpty()
}
