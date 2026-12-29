package io.quallens.ui

import com.google.gson.GsonBuilder
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Dimension
import javax.swing.*

class EvidenceEntry(val id: String, val label: String, val referenceId: String?, resolve: () -> String) {
    constructor(id: String, label: String, text: String, referenceId: String?) : this(id, label, referenceId, { text })
    val text: String by lazy(LazyThreadSafetyMode.NONE, resolve)
    override fun toString() = label
}
/** 证据目录保留原报告顺序，只给当前页生成展示项。 */
object EvidenceIndex {
    private class ReportEntries(
        private val input: EvidenceEntry,
        private val rows: JsonArray?,
        private val extra: List<EvidenceEntry>,
        private val makeEntry: (JsonObject) -> EvidenceEntry
    ) : AbstractList<EvidenceEntry>() {
        private val rowCount = rows?.size() ?: 0
        override val size = rowCount + extra.size + 1

        override fun get(index: Int): EvidenceEntry {
            if (index !in indices) throw IndexOutOfBoundsException(index)
            return when {
                index == 0 -> input
                index <= rowCount -> makeEntry(rows!![index - 1].asJsonObject)
                else -> extra[index - rowCount - 1]
            }
        }

        fun indexFor(id: String): Int {
            if (id == input.id) return 0
            for (index in 0 until rowCount) {
                if (rows!![index].asJsonObject.get("id").asString == id) return index + 1
            }
            val suffix = extra.indexOfFirst { it.id == id }
            return if (suffix >= 0) rowCount + suffix + 1 else -1
        }
    }

    fun indexFor(items: List<EvidenceEntry>, id: String): Int =
        if (items is ReportEntries) items.indexFor(id) else items.indexOfFirst { it.id == id }

    fun entries(report: JsonObject): List<EvidenceEntry> {
        val json = GsonBuilder().setPrettyPrinting().create()
        fun bounded(text: String) = if (text.length > 64000) text.take(64000) +
            "\n[显示已截断；完整内容请导出 JSON / Display truncated; export JSON for full content]" else text
        val input = EvidenceEntry("input", WorkbenchText.text("输入与环境", "Input & environment"), null) {
            bounded(json.toJson(JsonObject().apply {
                add("runId", report.get("runId")); add("inputHash", report.get("inputHash")); add("environment", report.get("environment"))
            }))
        }
        val extra = buildList {
            val data = report.getAsJsonObject("data")
            data?.get("redactedLog")?.takeIf { it.isJsonPrimitive }?.asString?.let {
                add(EvidenceEntry("log", WorkbenchText.text("导入日志原文（脱敏）", "Imported log (redacted)"), null) { bounded(it) })
            }
            listOf("problemReferences", "articleReferences").forEach { key ->
                data?.getAsJsonArray(key)?.forEachIndexed { index, item ->
                    add(EvidenceEntry("$key-$index", WorkbenchText.text("资料引用", "Reference") + " · " +
                        (item.asJsonObject.get("heading")?.asString ?: "$key $index"), null) { bounded(json.toJson(item)) })
                }
            }
        }
        return ReportEntries(input, report.getAsJsonArray("evidence"), extra) { value ->
            val id = value.get("id").asString
            val source = value.get("source")?.asString.orEmpty()
            val label = when {
                source.startsWith("knowledge.") || source.startsWith("localDocs.") -> WorkbenchText.text("资料引用", "Reference")
                value.get("sourceVersion")?.asString == "user-selected-current-source" ->
                    WorkbenchText.text("用户关联的当前源码", "User-associated current source")
                id.startsWith("fact:") -> WorkbenchText.text("日志事实（导入）", "Imported log fact")
                else -> WorkbenchText.text("检查 / 工具观察", "Check / tool observation")
            }
            EvidenceEntry(id, "$label · $id", id) { bounded(json.toJson(value)) }
        }
    }
}
class EvidencePanel(private val reference: (String) -> Unit) : JPanel(BorderLayout(0, 8)) {
    val entries = JComboBox<EvidenceEntry>().apply {
        name = "quallens.evidence-entries"; minimumSize = Dimension(0, 28)
        accessibleContext.accessibleName = WorkbenchText.text("证据目录", "Evidence catalog")
    }
    private val body = JTextArea().apply {
        name = "quallens.evidence-original"; isEditable = false; lineWrap = true; wrapStyleWord = true
        font = WorkbenchStyles.font(12f); isOpaque = false; border = JBUI.Borders.empty(8)
        accessibleContext.accessibleName = WorkbenchText.text("所选证据原文", "Selected Evidence text")
    }
    private val use = WorkbenchStyles.button(WorkbenchText.text("引用到当前输入", "Reference in composer"), "quallens.evidence-reference") {
        (entries.selectedItem as? EvidenceEntry)?.referenceId?.takeIf { eligible }?.let(reference)
    }
    private var eligible = false
    private var items: List<EvidenceEntry> = emptyList()
    private val pager = ReportPager("quallens.evidence-page") { showPage() }
    init {
        isOpaque = false; name = "quallens.evidence-panel"
        add(JPanel(BorderLayout(0, 6)).apply { isOpaque = false; add(pager, BorderLayout.NORTH); add(entries, BorderLayout.CENTER)
            add(JPanel(WrapLayout()).apply { isOpaque = false; add(use) }, BorderLayout.SOUTH) }, BorderLayout.NORTH)
        add(body, BorderLayout.CENTER)
        entries.addActionListener { render() }
        entries.renderer = DefaultListCellRenderer().apply { putClientProperty("html.disable", true) }
        render()
    }
    fun showEntries(items: List<EvidenceEntry>, canReference: Boolean) {
        eligible = canReference
        if (this.items !== items) {
            this.items = items
            pager.update(items.size, reset = true)
            showPage()
        } else render()
    }
    fun eligibility(value: Boolean) { eligible = value; render() }
    /** Select one recorded evidence entry by id; no-op when the report no longer holds it. */
    fun select(id: String) {
        val index = EvidenceIndex.indexFor(items, id)
        if (index >= 0) {
            pager.update(items.size, anchor = index)
            showPage(pager.localIndex(index))
        }
    }
    private fun showPage(index: Int = 0) {
        val page = pager.visible(items)
        val model = DefaultComboBoxModel(page.toTypedArray())
        model.selectedItem = page.getOrNull(index)
        entries.model = model
        render()
    }
    private fun render() {
        val entry = entries.selectedItem as? EvidenceEntry
        if (body.text != entry?.text.orEmpty()) { body.text = entry?.text.orEmpty(); body.caretPosition = 0 }
        entries.toolTipText = entry?.label; use.isEnabled = eligible && entry?.referenceId != null
    }
}
