package io.ohmate.ui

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
        name = "ohmate.knowledge-query"; minimumSize = Dimension(0, 28)
        accessibleContext.accessibleName = WorkbenchText.text("搜索内置资料", "Search built-in references")
        toolTipText = WorkbenchText.text("输入关键词后按 Enter 搜索", "Type a keyword and press Enter")
    }
    val entries = JBList(DefaultListModel<JsonObject>()).apply {
        name = "ohmate.knowledge-entries"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        accessibleContext.accessibleName = WorkbenchText.text("资料目录", "Reference catalog")
    }
    private val message = WorkbenchStyles.note("")
    private val source = WorkbenchStyles.note(WorkbenchText.text("内置资料 · 断网可用 · 引用不是现场事实", "Built-in references · Available offline · Not observed facts"))
    private val original = JTextArea().apply {
        name = "ohmate.knowledge-original"; isEditable = false; lineWrap = true; wrapStyleWord = true
        font = WorkbenchStyles.font(12f); accessibleContext.accessibleName = WorkbenchText.text("资料原文", "Reference text")
        background = WorkbenchStyles.card; foreground = WorkbenchStyles.text; border = JBUI.Borders.empty(12)
    }
    private var offset = 0
    private var total = 0
    private var doc: JsonObject? = null
    private var busy = false
    private var rulesMode = false
    private val search = WorkbenchStyles.primary(WorkbenchStyles.button(WorkbenchText.text("搜索", "Search"), "ohmate.knowledge-search") {
        if (query.text.isNotBlank()) request(JsonObject().apply {
            addProperty("operation", "knowledge.search"); addProperty("query", query.text)
        })
    })
    private val catalog = WorkbenchStyles.button(WorkbenchText.text("资料目录", "Catalog"), "ohmate.knowledge-catalog") { catalog(0) }
    private val rules = WorkbenchStyles.button(WorkbenchText.text("故障规则", "Fault rules"), "ohmate.knowledge-rules") { catalog(0, true) }
    private val read = WorkbenchStyles.button(WorkbenchText.text("阅读原文", "Read source"), "ohmate.knowledge-read") { readSelected() }
    private val previous = WorkbenchStyles.button(WorkbenchText.text("上一页", "Previous"), "ohmate.knowledge-previous") { catalog((offset - 40).coerceAtLeast(0), rulesMode) }
    private val next = WorkbenchStyles.button(WorkbenchText.text("下一页", "Next"), "ohmate.knowledge-next") { catalog(offset + 40, rulesMode) }
    private val more = WorkbenchStyles.button(WorkbenchText.text("后续原文", "Next lines"), "ohmate.knowledge-more") {
        doc?.let { read(it, it.get("endLine").asInt + 1) }
    }
    init {
        name = "ohmate.knowledge"; isOpaque = false; border = JBUI.Borders.empty(16, 20, 12, 20)
        add(JPanel(BorderLayout(0, 8)).apply {
            isOpaque = false
            add(WorkbenchStyles.pageIntro(WorkbenchText.text("本地知识", "Local knowledge"),
                WorkbenchText.text("随插件提供的鸿蒙资料，断网可读；引用不是现场事实。", "HarmonyOS references bundled with the plugin. Readable offline; not observed facts.")), BorderLayout.NORTH)
            add(WorkbenchStyles.searchField(query), BorderLayout.CENTER)
            add(JPanel(WrapLayout()).apply { isOpaque = false; listOf(search, catalog, rules, previous, next, read, more).forEach(::add) }, BorderLayout.SOUTH)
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
        entries.addListSelectionListener { updateButtons() }
        query.addActionListener { search.doClick() }
        val split = JSplitPane(JSplitPane.VERTICAL_SPLIT, scroll(entries), scroll(original)).apply {
            resizeWeight = .35; dividerLocation = 180; border = JBUI.Borders.empty()
        }
        add(split, BorderLayout.CENTER)
        add(JPanel(BorderLayout(0, 5)).apply { isOpaque = false; add(source, BorderLayout.CENTER); add(message, BorderLayout.SOUTH) }, BorderLayout.SOUTH)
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
    fun loading(value: Boolean, text: String) { busy = value; message.text = text; updateButtons() }
    fun failure(text: String) { loading(false, text); doc = null; more.isEnabled = false }
    fun showResult(result: JsonObject) {
        busy = false
        if (result.has("items")) {
            rulesMode = result.get("ruleCatalog")?.asBoolean == true
            val model = entries.model as DefaultListModel<JsonObject>
            model.clear(); result.getAsJsonArray("items").forEach { model.addElement(it.asJsonObject) }
            offset = result.get("offset")?.asInt ?: 0; total = result.get("total")?.asInt ?: 0
            message.text = WorkbenchText.text("找到 ${model.size()} 条 · 内置资料", "${model.size()} entries · Built-in references")
            doc = null; original.text = ""; source.text = WorkbenchText.text("请选择资料读取原文；检索结果不是现场结论。", "Select a source to read. Search results are not observed facts.")
        } else {
            doc = result.deepCopy(); original.text = result.get("text")?.asString ?: ""; original.caretPosition = 0
            source.text = "${result.get("source")?.asString}\nSHA-256 ${result.get("sourceHash")?.asString}\n" +
                "${result.get("startLine")}:${result.get("endLine")} / ${result.get("totalLines")} · ${result.get("versionScope")?.asString ?: WorkbenchText.text("版本范围未声明", "Version scope not declared")}"
            message.text = if (result.get("truncated")?.asBoolean == true) WorkbenchText.text("本段已截断，请缩小读取范围", "Text truncated; reduce the line range")
                else WorkbenchText.text("原文hash已核验", "Source hash verified")
        }
        updateButtons()
    }
    private fun updateButtons() {
        search.isEnabled = !busy; catalog.isEnabled = !busy; rules.isEnabled = !busy; read.isEnabled = !busy && entries.selectedValue != null
        previous.isEnabled = !busy && offset > 0; next.isEnabled = !busy && offset + 40 < total
        more.isEnabled = !busy && doc?.let { it.get("endLine").asInt < it.get("totalLines").asInt } == true
    }
}
