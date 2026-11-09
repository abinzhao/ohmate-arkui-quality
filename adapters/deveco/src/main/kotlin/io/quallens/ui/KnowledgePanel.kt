package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Dimension
import javax.swing.*

/** 资料来源始终独立显示；读取请求携带目录hash，不把检索片段升级为现场事实。 */
class KnowledgePanel(private val request: (JsonObject) -> Unit) : JPanel(BorderLayout(0, 8)) {
    val query = JTextField().apply {
        name = "quallens.knowledge-query"; minimumSize = Dimension(0, 28)
        accessibleContext.accessibleName = WorkbenchText.text("搜索内置资料", "Search built-in references")
        toolTipText = WorkbenchText.text("输入关键词后按 Enter 搜索", "Type a keyword and press Enter")
    }
    val entries = JBList(DefaultListModel<JsonObject>()).apply {
        name = "quallens.knowledge-entries"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        accessibleContext.accessibleName = WorkbenchText.text("资料目录", "Reference catalog")
    }
    private val message = WorkbenchStyles.note("")
    private val loadingRow = WorkbenchLoading().apply { name = "quallens.knowledge-loading" }
    private val source = WorkbenchStyles.note(WorkbenchText.text("内置资料 · 断网可用 · 引用不是现场事实", "Built-in references · Available offline · Not observed facts"))
    private val original = WorkbenchHtmlPane().apply {
        name = "quallens.knowledge-original"; isOpaque = true; background = WorkbenchStyles.card
        border = JBUI.Borders.empty(12); accessibleContext.accessibleName = WorkbenchText.text("资料原文", "Reference text")
    }
    private var offset = 0
    private var total = 0
    private var busy = false
    private var rulesMode = false
    private var populating = false
    private val search = WorkbenchStyles.primary(WorkbenchStyles.button(WorkbenchText.text("搜索", "Search"), "quallens.knowledge-search") {
        if (query.text.isNotBlank()) request(JsonObject().apply {
            addProperty("operation", "knowledge.search"); addProperty("query", query.text)
        })
    })
    private val catalog = WorkbenchStyles.button(WorkbenchText.text("资料目录", "Catalog"), "quallens.knowledge-catalog") { catalog(0) }
    private val rules = WorkbenchStyles.button(WorkbenchText.text("故障规则", "Fault rules"), "quallens.knowledge-rules") { catalog(0, true) }
    private val entriesScroll = scroll(entries)
    init {
        name = "quallens.knowledge"; isOpaque = false; border = JBUI.Borders.empty(16, 20, 12, 20)
        add(JPanel(BorderLayout(0, 8)).apply {
            isOpaque = false
            add(WorkbenchStyles.pageIntro(WorkbenchText.text("本地知识", "Local knowledge"),
                WorkbenchText.text("随插件提供的鸿蒙资料，断网可读；引用不是现场事实。", "HarmonyOS references bundled with the plugin. Readable offline; not observed facts.")), BorderLayout.NORTH)
            add(WorkbenchStyles.searchField(query), BorderLayout.CENTER)
            add(JPanel(WrapLayout()).apply { isOpaque = false; listOf(search, catalog, rules).forEach(::add) }, BorderLayout.SOUTH)
        }, BorderLayout.NORTH)
        val renderer = WorkbenchStyles.note("")
        entries.cellRenderer = ListCellRenderer { list, value, _, selected, _ ->
            renderer.apply {
                text = value.get("heading")?.asString ?: value.get("source")?.asString ?: ""
                toolTipText = value.get("source")?.asString
                foreground = if (selected) WorkbenchStyles.accent else WorkbenchStyles.text
                background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.canvas
                isOpaque = true; border = JBUI.Borders.compound(JBUI.Borders.customLine(WorkbenchStyles.line, 0, 0, 1, 0), JBUI.Borders.empty(10, 8))
                setSize(list.width.coerceAtLeast(1), 1)
            }
        }
        entries.addListSelectionListener { if (!it.valueIsAdjusting && !populating) readSelected() }
        entriesScroll.verticalScrollBar.addAdjustmentListener { maybeLoadMore() }
        query.addActionListener { search.doClick() }
        val split = JSplitPane(JSplitPane.VERTICAL_SPLIT, entriesScroll, scroll(original)).apply {
            resizeWeight = .35; dividerLocation = 180; border = JBUI.Borders.empty()
        }
        add(split, BorderLayout.CENTER)
        add(JPanel(BorderLayout(0, 5)).apply {
            isOpaque = false
            add(loadingRow, BorderLayout.NORTH); add(source, BorderLayout.CENTER); add(message, BorderLayout.SOUTH)
        }, BorderLayout.SOUTH)
        updateButtons()
    }
    private fun scroll(component: JComponent) = JBScrollPane(component).apply {
        minimumSize = Dimension(0, 60); horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        border = JBUI.Borders.customLine(WorkbenchStyles.line, 1, 0, 0, 0); viewport.background = WorkbenchStyles.canvas
    }
    fun catalog(start: Int = 0, faultRules: Boolean = false) = request(JsonObject().apply {
        addProperty("operation", if (faultRules) "knowledge.rules" else "knowledge.catalog"); addProperty("offset", start); addProperty("limit", 40)
    })
    private fun readSelected() { entries.selectedValue?.let { read(it, it.get("startLine")?.asInt ?: 1) } }
    private fun read(value: JsonObject, start: Int) = request(JsonObject().apply {
        val faultRule = value.get("faultRule")?.asBoolean == true
        addProperty("operation", if (faultRule) "knowledge.rules" else "knowledge.read"); addProperty("id", (value.get("documentId") ?: value.get("id")).asString)
        addProperty("sourceHash", value.get("sourceHash").asString)
        if (!faultRule) { addProperty("startLine", start); addProperty("endLine", start + 119) }
    })
    /** 目录触底续读下一页；滚动、规则目录与搜索共用同一分批加载。 */
    private fun maybeLoadMore() {
        if (busy || populating) return
        val range = entriesScroll.verticalScrollBar.model
        if (range.value + range.extent < range.maximum - JBUI.scale(8)) return
        if ((entries.model as DefaultListModel<JsonObject>).isEmpty() || offset + 40 >= total) return
        catalog(offset + 40, rulesMode)
    }
    fun loading(value: Boolean, text: String) {
        busy = value
        if (value) { message.text = ""; loadingRow.start(text) }
        else { message.text = text; loadingRow.stop() }
        updateButtons()
    }
    fun failure(text: String) { loading(false, text) }
    fun showResult(result: JsonObject) {
        busy = false
        loadingRow.stop()
        if (result.has("items")) {
            val faultRules = result.get("ruleCatalog")?.asBoolean == true
            val start = result.get("offset")?.asInt ?: 0
            val model = entries.model as DefaultListModel<JsonObject>
            populating = true
            try {
                rulesMode = faultRules
                if (start == 0) model.clear()
                result.getAsJsonArray("items").forEach { model.addElement(it.asJsonObject) }
                offset = start; total = result.get("total")?.asInt ?: 0
                if (start == 0) {
                    original.text = ""; entries.selectedIndex = if (model.isEmpty) -1 else 0
                }
            } finally { populating = false }
            message.text = if (model.isEmpty) WorkbenchText.text("没有匹配资料", "No matching references")
                else WorkbenchText.text("${model.size()} / $total 条 · 内置资料", "${model.size()} / $total · Built-in references")
            if (start == 0) source.text = WorkbenchText.text("已自动打开首条；检索结果不是现场结论。", "First entry opened automatically. Search results are not observed facts.")
            if (start == 0 && !model.isEmpty) readSelected()
        } else {
            val body = result.get("text")?.asString.orEmpty()
            original.text = WorkbenchStyles.html(TaskCommand.markdown(body)); original.caretPosition = 0
            source.text = "${result.get("source")?.asString}\nSHA-256 ${result.get("sourceHash")?.asString}\n" +
                "${result.get("startLine")}:${result.get("endLine")} / ${result.get("totalLines")} · ${result.get("versionScope")?.asString ?: WorkbenchText.text("版本范围未声明", "Version scope not declared")}"
            message.text = if (result.get("truncated")?.asBoolean == true) WorkbenchText.text("本段已截断，请缩小读取范围", "Text truncated; reduce the line range")
                else WorkbenchText.text("原文hash已核验", "Source hash verified")
        }
        updateButtons()
    }
    private fun updateButtons() {
        search.isEnabled = !busy; catalog.isEnabled = !busy; rules.isEnabled = !busy
    }
}
