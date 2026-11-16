package io.quallens.ui

import com.google.gson.GsonBuilder
import com.google.gson.JsonObject
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Dimension
import javax.swing.*

data class EvidenceEntry(val id: String, val label: String, val text: String, val referenceId: String? = null) {
    override fun toString() = label
}
/** 后台投影；来源分类只依赖已登记字段，不从正文推断事实身份。 */
object EvidenceIndex {
    fun entries(report: JsonObject): List<EvidenceEntry> {
        val json = GsonBuilder().setPrettyPrinting().create()
        fun bounded(text: String) = if (text.length > 64000) text.take(64000) +
            "\n[显示已截断；完整内容请导出 JSON / Display truncated; export JSON for full content]" else text
        return buildList {
            add(EvidenceEntry("input", WorkbenchText.text("输入与环境", "Input & environment"),
                json.toJson(JsonObject().apply {
                    add("runId", report.get("runId")); add("inputHash", report.get("inputHash")); add("environment", report.get("environment"))
                })))
            report.getAsJsonArray("evidence")?.forEach { item ->
                val value = item.asJsonObject; val id = value.get("id").asString; val source = value.get("source")?.asString.orEmpty()
                val label = when {
                    source.startsWith("knowledge.") || source.startsWith("localDocs.") -> WorkbenchText.text("资料引用", "Reference")
                    value.get("sourceVersion")?.asString == "user-selected-current-source" ->
                        WorkbenchText.text("用户关联的当前源码", "User-associated current source")
                    id.startsWith("fact:") -> WorkbenchText.text("日志事实（导入）", "Imported log fact")
                    else -> WorkbenchText.text("检查 / 工具观察", "Check / tool observation")
                }
                add(EvidenceEntry(id, "$label · $id", bounded(json.toJson(value)), id))
            }
            val data = report.getAsJsonObject("data")
            data?.get("redactedLog")?.takeIf { it.isJsonPrimitive }?.asString?.let {
                add(EvidenceEntry("log", WorkbenchText.text("导入日志原文（脱敏）", "Imported log (redacted)"), bounded(it)))
            }
            listOf("problemReferences", "articleReferences").forEach { key ->
                data?.getAsJsonArray(key)?.forEachIndexed { index, item ->
                    add(EvidenceEntry("$key-$index", WorkbenchText.text("资料引用", "Reference") + " · " +
                        (item.asJsonObject.get("heading")?.asString ?: "$key $index"), bounded(json.toJson(item))))
                }
            }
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
    init {
        isOpaque = false; name = "quallens.evidence-panel"
        add(JPanel(BorderLayout(0, 6)).apply { isOpaque = false; add(entries, BorderLayout.NORTH)
            add(JPanel(WrapLayout()).apply { isOpaque = false; add(use) }, BorderLayout.CENTER) }, BorderLayout.NORTH)
        add(body, BorderLayout.CENTER)
        entries.addActionListener { render() }
        entries.renderer = DefaultListCellRenderer().apply { putClientProperty("html.disable", true) }
        render()
    }
    fun showEntries(items: List<EvidenceEntry>, canReference: Boolean) {
        val selected = (entries.selectedItem as? EvidenceEntry)?.id
        entries.removeAllItems(); items.forEach(entries::addItem)
        entries.selectedIndex = items.indexOfFirst { it.id == selected }.takeIf { it >= 0 } ?: if (items.isEmpty()) -1 else 0
        eligibility(canReference)
    }
    fun eligibility(value: Boolean) { eligible = value; render() }
    /** Select one recorded evidence entry by id; no-op when the report no longer holds it. */
    fun select(id: String) {
        val index = (0 until entries.itemCount).firstOrNull { (entries.getItemAt(it) as? EvidenceEntry)?.id == id }
        if (index != null && index >= 0) { entries.selectedIndex = index; render() }
    }
    private fun render() {
        val entry = entries.selectedItem as? EvidenceEntry
        if (body.text != entry?.text.orEmpty()) { body.text = entry?.text.orEmpty(); body.caretPosition = 0 }
        entries.toolTipText = entry?.label; use.isEnabled = eligible && entry?.referenceId != null
    }
}
