package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Dimension
import java.awt.FlowLayout
import java.awt.Graphics
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener
import javax.swing.plaf.basic.BasicSplitPaneDivider
import javax.swing.plaf.basic.BasicSplitPaneUI
import kotlin.math.max

/** 知识库以资料与故障规则两个页签共享同一全局检索；详情和目录使用同一来源 hash。 */
class KnowledgePanel(private val request: (JsonObject) -> Unit) : JPanel(BorderLayout(0, 8)) {
    val query = JTextField().apply {
        name = "quallens.knowledge-query"; minimumSize = Dimension(0, 28)
        accessibleContext.accessibleName = WorkbenchText.text("全局搜索资料和故障规则", "Search references and fault rules")
        toolTipText = WorkbenchText.text("输入关键词、规则 ID 或错误码后按 Enter 搜索", "Search by keyword, rule ID or error code, then press Enter")
    }
    val entries = JBList(DefaultListModel<JsonObject>()).apply {
        name = "quallens.knowledge-entries"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        accessibleContext.accessibleName = WorkbenchText.text("资料和故障规则结果", "Reference and fault-rule results")
    }
    private val message = WorkbenchStyles.note("")
    private val loadingRow = WorkbenchLoading().apply { name = "quallens.knowledge-loading" }
    private val source = WorkbenchStyles.note(WorkbenchText.text("内置资料与故障规则 · 断网可用 · 引用不是现场事实", "Built-in references and fault rules · Available offline · Not observed facts"))
    private val detailTitle = WorkbenchKit.label("", 14f, true, WorkbenchStyles.text).apply { name = "quallens.knowledge-detail-title" }
    private val detailMeta = WorkbenchKit.description("").apply { name = "quallens.knowledge-detail-meta" }
    private val original = WorkbenchHtmlPane().apply {
        name = "quallens.knowledge-original"; isOpaque = true; background = WorkbenchStyles.card
        border = JBUI.Borders.empty(12); accessibleContext.accessibleName = WorkbenchText.text("资料原文", "Reference text")
    }
    private val previous = WorkbenchStyles.button(WorkbenchText.text("上一段", "Previous"), "quallens.knowledge-previous") { readPage(max(1, currentStart - 120)) }
    private val next = WorkbenchStyles.button(WorkbenchText.text("下一段", "Next"), "quallens.knowledge-next") { readPage(currentEnd + 1) }
    private var sourceText = ""
    private var bodyText = ""
    private var displayMetadata = false
    private val metadata = WorkbenchStyles.quiet(WorkbenchStyles.button(WorkbenchText.text("查看元数据", "Show metadata"), "quallens.knowledge-metadata") {
        displayMetadata = !displayMetadata
        renderOriginal(preservePosition = true)
    })
    private val detailActions = WorkbenchKit.horizontal(previous, next, metadata).apply {
        isVisible = false
    }
    private val search = WorkbenchStyles.primary(WorkbenchStyles.icon(
        WorkbenchIcons.get("search", 14, WorkbenchStyles.onAccent), WorkbenchText.text("搜索", "Search"),
        "quallens.knowledge-search") { searchGlobal() }).apply {
        putClientProperty("quallens.round", true); putClientProperty("quallens.compact", Dimension(32, 32))
    }
    private val clearSearch = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchText.text("清除", "Clear"), "quallens.knowledge-clear") {
        query.text = ""
        catalog(0, rulesMode)
    })
    private val catalog = tabButton(WorkbenchText.text("资料库", "References"), "quallens.knowledge-catalog") { selectMode(false) }
    private val rules = tabButton(WorkbenchText.text("故障规则", "Fault rules"), "quallens.knowledge-rules") { selectMode(true) }
    private val tabBar = WorkbenchSurface(10).apply {
        name = "quallens.knowledge-tabs"; layout = FlowLayout(FlowLayout.LEFT, JBUI.scale(2), 0)
        background = WorkbenchStyles.card; border = JBUI.Borders.empty(2); add(catalog); add(rules)
    }
    private val entriesScroll = scroll(entries)
    private val detailScroll = scroll(original)
    private val detail = JPanel(BorderLayout(0, JBUI.scale(8))).apply {
        isOpaque = false; minimumSize = Dimension(JBUI.scale(310), 0)
        border = JBUI.Borders.empty(0, 10, 0, 0)
        add(WorkbenchKit.vertical(detailTitle, detailMeta, detailActions), BorderLayout.NORTH)
        add(detailScroll, BorderLayout.CENTER)
        add(source, BorderLayout.SOUTH)
    }
    private var offset = 0
    private var total = 0
    private var busy = false
    private var rulesMode = false
    private var populating = false
    private var searchActive = false
    private var lastSearch = ""
    private var globalItems: List<JsonObject> = emptyList()
    private var documentCount = 0
    private var ruleCount = 0
    private var currentStart = 1
    private var currentEnd = 0
    private var currentTotal = 0
    private var currentRule = false

    init {
        name = "quallens.knowledge"; isOpaque = true; background = WorkbenchStyles.canvas
        border = JBUI.Borders.empty(16, 20, 12, 20)
        val searchRow = JPanel(BorderLayout(JBUI.scale(6), 0)).apply {
            isOpaque = false
            add(WorkbenchStyles.searchField(query), BorderLayout.CENTER)
            add(JPanel(FlowLayout(FlowLayout.RIGHT, JBUI.scale(3), 0)).apply {
                isOpaque = false; add(clearSearch); add(search)
            }, BorderLayout.EAST)
        }
        val header = JPanel(BorderLayout(0, JBUI.scale(6))).apply {
            isOpaque = false; name = "quallens.knowledge-header"
            add(tabBar, BorderLayout.NORTH); add(searchRow, BorderLayout.CENTER)
        }
        val status = JPanel(BorderLayout(0, 4)).apply {
            isOpaque = false; add(loadingRow, BorderLayout.NORTH); add(message, BorderLayout.CENTER)
        }
        val list = JPanel(BorderLayout(0, JBUI.scale(6))).apply {
            isOpaque = false; minimumSize = Dimension(JBUI.scale(210), 0)
            add(header, BorderLayout.NORTH); add(entriesScroll, BorderLayout.CENTER); add(status, BorderLayout.SOUTH)
        }

        val renderer = WorkbenchStyles.note("")
        entries.cellRenderer = ListCellRenderer { list, value, _, selected, _ ->
            val sourcePath = value.get("source")?.asString.orEmpty()
            val explicitHeading = value.get("heading")?.asString?.takeIf { it.isNotBlank() }
            val heading = explicitHeading ?: sourceTitle(sourcePath)
            val snippet = value.get("snippet")?.asString?.takeIf { it.isNotBlank() }
                ?: value.get("excerpt")?.asString?.take(180)?.takeIf { it.isNotBlank() }
                ?: sourcePath.takeIf { it.isNotBlank() && it != heading && it != explicitHeading }
            val body = snippet.orEmpty().lineSequence().map { line ->
                line.trim().trimStart('#', '>', '`', '*', '-').trim()
            }.filter { line -> line.isNotBlank() && line.any(Char::isLetterOrDigit) }
                .joinToString(" ").take(180)
            renderer.apply {
                text = if (body.isBlank() || body == heading) heading else "$heading\n$body"
                toolTipText = sourcePath.ifBlank { explicitHeading }
                foreground = if (selected) WorkbenchStyles.accent else WorkbenchStyles.text
                background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.canvas
                isOpaque = true; rows = if (body.isBlank() || body == heading) 1 else 2; lineWrap = true; wrapStyleWord = true
                border = JBUI.Borders.compound(JBUI.Borders.customLine(WorkbenchStyles.line, 0, 0, 1, 0), JBUI.Borders.empty(8, 8))
                setSize(list.width.coerceAtLeast(1), 1)
            }
        }
        entries.addListSelectionListener { if (!it.valueIsAdjusting && !populating) readSelected() }
        entriesScroll.verticalScrollBar.addAdjustmentListener { maybeLoadMore() }
        query.addActionListener { search.doClick() }
        query.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = updateButtons()
            override fun removeUpdate(e: DocumentEvent) = updateButtons()
            override fun changedUpdate(e: DocumentEvent) = updateButtons()
        })
        add(JSplitPane(JSplitPane.HORIZONTAL_SPLIT, list, detail).apply {
            name = "quallens.knowledge-split"
            setUI(object : BasicSplitPaneUI() {
                override fun createDefaultDivider() = object : BasicSplitPaneDivider(this) {
                    override fun paint(graphics: Graphics) {
                        graphics.color = WorkbenchStyles.canvas
                        graphics.fillRect(0, 0, width, height)
                        graphics.color = WorkbenchStyles.line
                        graphics.drawLine(width / 2, 0, width / 2, height)
                    }
                }
            })
            resizeWeight = .28; isContinuousLayout = true
            dividerSize = JBUI.scale(8); dividerLocation = JBUI.scale(290); border = JBUI.Borders.empty()
        }, BorderLayout.CENTER)
        updateTabs()
        updateButtons()
    }

    private fun tabButton(text: String, id: String, action: () -> Unit) = SegmentChoice(text, false).apply {
        name = id; addActionListener { action() }
    }
    private fun sourceTitle(path: String): String {
        val name = path.substringAfterLast('/')
        return if (name.equals("SKILL.md", true) && '/' in path) path.substringBeforeLast('/').substringAfterLast('/') else name
    }
    private fun scroll(component: JComponent) = JBScrollPane(component).apply {
        minimumSize = Dimension(0, 80); horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        border = JBUI.Borders.customLine(WorkbenchStyles.line, 1, 0, 0, 0); viewport.background = WorkbenchStyles.canvas
    }
    private fun selectMode(value: Boolean) {
        if (rulesMode == value && total > 0) return
        rulesMode = value
        updateTabs()
        if (searchActive) renderGlobal() else catalog(0, value)
    }
    private fun updateTabs() {
        catalog.text = WorkbenchText.text("资料库", "References")
        rules.text = WorkbenchText.text("故障规则", "Fault rules")
        catalog.isSelected = !rulesMode; rules.isSelected = rulesMode
        catalog.font = WorkbenchStyles.font(10f, !rulesMode); rules.font = WorkbenchStyles.font(10f, rulesMode)
    }
    private fun searchGlobal() {
        if (query.text.isBlank()) return
        lastSearch = query.text.trim()
        request(JsonObject().apply {
            addProperty("operation", "knowledge.searchGlobal"); addProperty("query", lastSearch)
            addProperty("type", "all"); addProperty("offset", 0); addProperty("limit", 100)
        })
    }
    fun catalog(start: Int = 0, faultRules: Boolean = false) {
        searchActive = false; globalItems = emptyList(); updateTabs()
        request(JsonObject().apply {
            addProperty("operation", if (faultRules) "knowledge.rules" else "knowledge.catalog"); addProperty("offset", start); addProperty("limit", 40)
        })
    }
    private fun readSelected() {
        entries.selectedValue?.let { value ->
            detailTitle.text = value.get("heading")?.asString ?: sourceTitle(value.get("source")?.asString.orEmpty())
            read(value, value.get("startLine")?.asInt ?: 1)
        }
    }
    private fun readFirst() { if (entries.selectedIndex == 0) readSelected() }
    private fun read(value: JsonObject, start: Int) = request(JsonObject().apply {
        val faultRule = value.get("faultRule")?.asBoolean == true
        currentRule = faultRule
        addProperty("operation", if (faultRule) "knowledge.rules" else "knowledge.read")
        addProperty("id", (value.get("documentId") ?: value.get("id")).asString)
        addProperty("sourceHash", value.get("sourceHash").asString)
        if (!faultRule) { addProperty("startLine", start); addProperty("endLine", start + 119) }
    })
    private fun readPage(start: Int) {
        entries.selectedValue?.let { read(it, start) }
    }
    /** 目录触底续读下一页；搜索状态只使用服务端排序结果，不混入目录分页。 */
    private fun maybeLoadMore() {
        if (busy || populating || searchActive) return
        val range = entriesScroll.verticalScrollBar.model
        if (range.value + range.extent < range.maximum - JBUI.scale(8)) return
        if ((entries.model as DefaultListModel<JsonObject>).isEmpty() || offset + 40 >= total) return
        catalog(offset + 40, rulesMode)
    }
    fun loading(value: Boolean, text: String) {
        busy = value
        if (value) { message.text = text; loadingRow.start(text) } else { loadingRow.stop() }
        updateButtons()
    }
    fun failure(text: String) {
        val friendly = when {
            text.contains("KNOWLEDGE_STALE") -> WorkbenchText.text("资料版本已更新，请重新搜索", "References changed; search again")
            text.contains("KNOWLEDGE_RANGE") -> WorkbenchText.text("读取范围无效，请重新选择条目", "Invalid read range; select an item again")
            else -> text
        }
        loading(false, friendly)
        original.text = WorkbenchStyles.html("<h2>${WorkbenchText.text("暂时无法读取", "Unable to read")}</h2><p>${TaskCommand.escape(friendly)}</p>")
        source.text = WorkbenchText.text("请求失败，查询内容已保留，可重试。", "Request failed; the query is preserved and can be retried.")
    }
    fun showResult(result: JsonObject) {
        busy = false; loadingRow.stop()
        when {
            result.get("kind")?.asString == "global-search" -> showGlobal(result)
            result.has("items") -> showCatalog(result)
            else -> showRead(result)
        }
        updateButtons()
    }
    private fun showGlobal(result: JsonObject) {
        searchActive = true
        documentCount = result.getAsJsonObject("counts")?.get("documents")?.asInt ?: 0
        ruleCount = result.getAsJsonObject("counts")?.get("rules")?.asInt ?: 0
        globalItems = result.getAsJsonArray("items")?.map { it.asJsonObject } ?: emptyList()
        updateTabs()
        renderGlobal()
    }
    private fun renderGlobal() {
        fun literal(item: JsonObject) = lastSearch.isNotBlank() &&
            listOf("heading", "source", "snippet", "excerpt", "ruleId", "id").any { key ->
                item.get(key)?.takeIf { it.isJsonPrimitive }?.asString?.contains(lastSearch, ignoreCase = true) == true
            }
        val filtered = globalItems.filter { if (rulesMode) it.get("type")?.asString == "fault-rule" else it.get("type")?.asString != "fault-rule" }
            .sortedByDescending { literal(it) }
        val model = entries.model as DefaultListModel<JsonObject>
        populating = true
        try {
            model.clear(); filtered.forEach(model::addElement)
            offset = 0; total = filtered.size
            entries.selectedIndex = if (model.isEmpty) -1 else 0
        } finally { populating = false }
        if (filtered.isEmpty()) {
            detailTitle.text = ""; detailMeta.text = ""; detailActions.isVisible = false
            original.text = WorkbenchStyles.html("<h2>${WorkbenchText.text("没有匹配结果", "No matching results")}</h2><p>${WorkbenchText.text("当前页签没有命中项，可切换页签或清除搜索。", "No hits in this tab; switch tabs or clear the search.")}</p>")
            source.text = WorkbenchText.text("检索范围：内置资料与故障规则。", "Search scope: built-in references and fault rules.")
            message.text = WorkbenchText.text("资料 $documentCount · 故障规则 $ruleCount", "References $documentCount · Fault rules $ruleCount")
        } else {
            val direct = filtered.count { literal(it) }
            val related = filtered.size - direct
            message.text = WorkbenchText.text("当前页签：字面匹配 $direct · 相关建议 $related",
                "This tab: $direct literal matches · $related related suggestions")
            source.text = WorkbenchText.text("已打开当前页签首条；检索结果不是现场结论。", "First item opened; search results are not observed facts.")
            readFirst()
        }
    }
    private fun showCatalog(result: JsonObject) {
        searchActive = false
        val faultRules = result.get("ruleCatalog")?.asBoolean == true
        val start = result.get("offset")?.asInt ?: 0
        val model = entries.model as DefaultListModel<JsonObject>
        populating = true
        try {
            rulesMode = faultRules; updateTabs()
            if (start == 0) model.clear()
            result.getAsJsonArray("items")?.forEach { model.addElement(it.asJsonObject) }
            offset = start; total = result.get("total")?.asInt ?: 0
            if (start == 0) {
                detailTitle.text = ""; detailMeta.text = ""; detailActions.isVisible = false
                original.text = ""; entries.selectedIndex = if (model.isEmpty) -1 else 0
            }
        } finally { populating = false }
        message.text = if (model.isEmpty) WorkbenchText.text("暂无资料", "No references")
            else WorkbenchText.text("${model.size()} / $total 条 · ${if (rulesMode) "故障规则" else "资料目录"}", "${model.size()} / $total · ${if (rulesMode) "Fault rules" else "Catalog"}")
        if (start == 0) source.text = WorkbenchText.text("已自动打开首条；引用不是现场结论。", "First entry opened; references are not observed facts.")
        if (start == 0 && !model.isEmpty) readFirst()
    }
    private fun showRead(result: JsonObject) {
        currentStart = result.get("startLine")?.asInt ?: 1
        sourceText = result.get("text")?.asString.orEmpty()
        bodyText = if (currentStart == 1) sourceText.replaceFirst(
            Regex("""\A---[ \t]*\r?\n(?=[\w-]+[ \t]*:)[\s\S]*?\r?\n---[ \t]*\r?\n"""), "").trimStart('\r', '\n') else sourceText
        displayMetadata = false
        renderOriginal()
        currentEnd = result.get("endLine")?.asInt ?: currentStart
        currentTotal = result.get("totalLines")?.asInt ?: currentEnd
        val truncated = result.get("truncated")?.asBoolean == true || currentEnd < currentTotal
        val version = result.get("versionScope")?.asString?.takeIf { it.isNotBlank() }
            ?: WorkbenchText.text("版本范围未声明", "Version scope not declared")
        val sourcePath = result.get("source")?.asString.orEmpty()
        val sourceHash = result.get("sourceHash")?.asString.orEmpty()
        source.text = "SHA-256 ${sourceHash.take(12)} · " + WorkbenchText.text("原文 hash 已核验", "Source hash verified")
        source.toolTipText = "SHA-256 $sourceHash · $currentStart:$currentEnd / $currentTotal"
        detailMeta.text = listOf(sourcePath, version, "$currentStart:$currentEnd / $currentTotal")
            .filter { it.isNotBlank() }.joinToString(" · ")
        previous.isEnabled = !currentRule && currentStart > 1
        next.isEnabled = !currentRule && currentEnd < currentTotal
        previous.isVisible = !currentRule && previous.isEnabled
        next.isVisible = !currentRule && next.isEnabled
        detailActions.isVisible = metadata.isVisible || previous.isVisible || next.isVisible
        message.text = if (truncated) WorkbenchText.text("本段已截断，可继续读取后续内容", "Section truncated; continue to the next range") else ""
    }

    private fun renderOriginal(preservePosition: Boolean = false) {
        val position = detailScroll.viewport.viewPosition
        metadata.isVisible = bodyText != sourceText
        val actionLabel = if (displayMetadata) WorkbenchText.text("仅看正文", "Body only") else WorkbenchText.text("查看元数据", "Show metadata")
        metadata.text = actionLabel
        metadata.toolTipText = actionLabel
        metadata.accessibleContext.accessibleName = actionLabel
        val frontMatter = if (displayMetadata) sourceText.dropLast(bodyText.length) else ""
        val body = TaskCommand.markdown(bodyText)
        original.text = WorkbenchStyles.html(if (frontMatter.isBlank()) body else
            body.replaceFirst("<body>", "<body><pre>${TaskCommand.escape(frontMatter.trimEnd())}</pre>"))
        if (preservePosition) SwingUtilities.invokeLater { detailScroll.viewport.viewPosition = position }
        else original.caretPosition = 0
    }
    private fun updateButtons() {
        search.isEnabled = !busy && query.text.isNotBlank()
        clearSearch.isVisible = searchActive || query.text.isNotBlank()
        clearSearch.isEnabled = !busy
        catalog.isEnabled = !busy; rules.isEnabled = !busy
    }
}
