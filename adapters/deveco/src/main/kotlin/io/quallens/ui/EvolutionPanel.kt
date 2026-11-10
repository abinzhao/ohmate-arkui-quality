package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Dimension
import javax.swing.*

/** 候选的正文与触发条件供用户审阅；来源及工具依赖由共享 Runtime 验证。 */
class EvolutionPanel(private val request: (JsonObject) -> Unit) : JPanel(BorderLayout(0, 8)) {
    val entries = JBList(DefaultListModel<JsonObject>()).apply {
        name = "quallens.evolution-entries"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        accessibleContext.accessibleName = WorkbenchText.text("改进候选及版本", "Improvement candidates and versions")
    }
    private val sources = JComboBox<String>().apply { name = "quallens.evolution-source"; minimumSize = Dimension(0, 28) }
    private var sourceReports = emptyList<JsonObject>()
    private val title = JBTextField().apply { name = "quallens.evolution-name" }
    private val trigger = JBTextField().apply { name = "quallens.evolution-trigger" }
    private val body = JBTextArea(5, 0).apply {
        name = "quallens.evolution-text"; lineWrap = true; wrapStyleWord = true
        accessibleContext.accessibleName = WorkbenchText.text("候选正文，留空使用原任务结论", "Candidate text, empty uses the source answer")
    }
    private val detail = WorkbenchStyles.note("").apply { name = "quallens.evolution-detail" }
    private val message = WorkbenchStyles.note("")
    private val loadingRow = WorkbenchLoading().apply { name = "quallens.evolution-loading" }
    private var enabled = false
    private var busy = false
    private val toggle = WorkbenchStyles.button("", "quallens.evolution-toggle") { preview(if (enabled) "disable" else "enable") }
    private val refresh = WorkbenchStyles.button(WorkbenchText.text("刷新", "Refresh"), "quallens.evolution-refresh") {
        request(JsonObject().apply { addProperty("operation", "evolution.list") })
    }
    private val extract = WorkbenchStyles.button(WorkbenchText.text("预览候选", "Preview candidate"), "quallens.evolution-extract") {
        sourceReports.getOrNull(sources.selectedIndex)?.getAsJsonObject("data")?.getAsJsonObject("identity")?.let { identity ->
            request(JsonObject().apply {
                addProperty("operation", "evolution.preview"); addProperty("action", "extract")
                addProperty("threadId", identity.get("threadId").asString); addProperty("turnId", identity.get("turnId").asString)
                addProperty("kind", "memory")
                addProperty("name", title.text.trim()); addProperty("trigger", trigger.text.trim())
                if (body.text.isNotBlank()) addProperty("text", body.text)
            })
        }
    }
    private val replay = WorkbenchStyles.button(WorkbenchText.text("回放检查", "Replay"), "quallens.evolution-replay") { selected("replay") }
    private val activate = WorkbenchStyles.button(WorkbenchText.text("启用版本", "Activate"), "quallens.evolution-activate") { selected("activate") }
    private val reject = WorkbenchStyles.button(WorkbenchText.text("拒绝建议", "Reject"), "quallens.evolution-reject") { selected("reject") }
    private val withdraw = WorkbenchStyles.button(WorkbenchText.text("撤回版本", "Withdraw"), "quallens.evolution-withdraw") { selected("withdraw") }
    init {
        name = "quallens.evolution"; isOpaque = false; border = JBUI.Borders.empty(16, 20, 12, 20)
        add(WorkbenchStyles.pageIntro(WorkbenchText.text("改进候选", "Improvement candidates"),
            WorkbenchText.text("从已完成的对话中提炼记忆；回放通过后才可启用。", "Distill memory from completed conversations. Activation requires a passing replay.")), BorderLayout.NORTH)
        val content = WorkbenchScrollPanel().apply {
            layout = BoxLayout(this, BoxLayout.Y_AXIS); isOpaque = false
            add(actions(toggle, refresh))
            add(WorkbenchStyles.note(WorkbenchText.text(
                "关闭后停止提取和使用候选，保留手写记忆。回放验证只读步骤能否复现；建议仍需人工判断。",
                "Disabling stops candidate extraction and use; authored memory remains. Replay checks read-only reproducibility; advice still needs review.")))
            add(Box.createVerticalStrut(JBUI.scale(16)))
            add(SettingsSection(WorkbenchText.text("提炼工程经验", "Distill project guidance"),
                WorkbenchText.text("明确适用问题，再预览候选内容与来源。", "Define the applicable question, then preview the candidate and its source.")))
            add(SettingsCard().apply {
                addRow(field(WorkbenchText.text("来源任务", "Source task"), sources))
                addRow(field(WorkbenchText.text("名称", "Name"), title))
                addRow(field(WorkbenchText.text("何时使用", "When to use"), trigger))
                addRow(field(WorkbenchText.text("建议正文 · 留空沿用结论", "Suggested text · Empty uses source answer"), JBScrollPane(body).apply {
                    preferredSize = Dimension(0, 100); horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
                }))
            })
            add(actions(extract))
            add(Box.createVerticalStrut(JBUI.scale(16)))
            add(SettingsSection(WorkbenchText.text("候选与版本", "Candidates and versions"),
                WorkbenchText.text("仅采用来源有效且匹配本轮问题的启用版本；不会改变工具授权。",
                    "Only active versions with valid sources matching the current question are used. Tool approvals stay unchanged.")))
            add(JBScrollPane(entries).apply {
                preferredSize = Dimension(0, 150); minimumSize = Dimension(0, 80)
                horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
            })
            add(SettingsCard().apply {
                addRow(object : JPanel(BorderLayout()) {
                    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
                }.apply { isOpaque = false; border = JBUI.Borders.empty(12); add(detail) })
            })
            add(actions(replay, activate, reject, withdraw))
            components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        }
        add(JBScrollPane(content).apply {
            border = JBUI.Borders.empty(); isOpaque = false; viewport.isOpaque = false
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        }, BorderLayout.CENTER)
        add(JPanel(BorderLayout(0, 4)).apply {
            isOpaque = false
            add(loadingRow, BorderLayout.NORTH); add(message, BorderLayout.CENTER)
        }, BorderLayout.SOUTH)
        val label = WorkbenchStyles.note("")
        entries.cellRenderer = ListCellRenderer { list, value, _, selected, _ -> label.apply {
            text = "${value.get("name").asString} · v${value.get("version").asInt}\n${value.get("effective")?.asString ?: value.get("status").asString}"
            foreground = if (selected) WorkbenchStyles.accent else WorkbenchStyles.text
            background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.canvas
            isOpaque = true; border = JBUI.Borders.compound(JBUI.Borders.customLine(WorkbenchStyles.line, 0, 0, 1, 0), JBUI.Borders.empty(10, 8))
            setSize(list.width.coerceAtLeast(1), 1)
        } }
        entries.addListSelectionListener {
            val c = entries.selectedValue
            detail.text = c?.let {
                "${it.get("trigger").asString}\n${it.get("text").asString}\n" +
                    WorkbenchText.text("工具：", "Tools: ") + it.getAsJsonArray("requiredTools").joinToString { tool -> tool.asString } +
                    "\n" + WorkbenchText.text("回放：", "Replay: ") + (it.getAsJsonObject("replay")?.get("status")?.asString ?: "—") +
                    "\n" + WorkbenchText.text("来源任务：", "Source run: ") + it.getAsJsonObject("source").get("runId").asString +
                    "\n" + WorkbenchText.text("工程身份：", "Project identity: ") + it.getAsJsonObject("environment")?.get("scope")?.asString.orEmpty()
            } ?: WorkbenchText.text("暂无候选；从已完成对话预览一条工程经验。", "No candidates yet. Preview guidance from a completed conversation.")
            updateButtons()
        }
        sources.addActionListener { updateButtons() }
        updateButtons()
    }
    private fun field(label: String, component: JComponent) = object : JPanel(BorderLayout(0, 4)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; border = JBUI.Borders.empty(10, 12)
        add(WorkbenchStyles.note(label), BorderLayout.NORTH); add(component, BorderLayout.CENTER)
        component.accessibleContext.accessibleName = label
    }
    private fun actions(vararg buttons: JButton) = object : JPanel(WrapLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }.apply { isOpaque = false; buttons.forEach(::add) }
    private fun preview(action: String, id: String? = null) = request(JsonObject().apply {
        addProperty("operation", "evolution.preview"); addProperty("action", action)
        id?.let { addProperty("id", it) }
    })
    private fun selected(action: String) { entries.selectedValue?.get("id")?.asString?.let { preview(action, it) } }
    fun sources(reports: List<JsonObject>) {
        sourceReports = reports.filter { it.getAsJsonObject("data")?.get("identity")?.isJsonObject == true }
        sources.removeAllItems()
        sourceReports.forEach { sources.addItem(it.getAsJsonObject("data").get("prompt")?.asString?.take(50) ?: it.get("runId").asString) }
        updateButtons()
    }
    fun loading(value: Boolean, text: String) {
        busy = value
        if (value) { message.text = ""; loadingRow.start(text) }
        else { message.text = text; loadingRow.stop() }
        updateButtons()
    }
    fun showCatalog(value: JsonObject) {
        enabled = value.get("enabled").asBoolean
        val selected = entries.selectedValue?.get("id")?.asString
        val model = entries.model as DefaultListModel<JsonObject>; model.clear()
        value.getAsJsonArray("candidates").forEach { model.addElement(it.asJsonObject) }
        entries.selectedIndex = (0 until model.size()).firstOrNull { model[it].get("id").asString == selected }
            ?: if (model.size() > 0) 0 else -1
        loading(false, WorkbenchText.text("${model.size()} 个候选 · 拒绝后相同建议不再提取", "${model.size()} candidates · Rejected suggestions remain suppressed"))
    }
    private fun updateButtons() {
        toggle.text = if (enabled) WorkbenchText.text("关闭改进", "Disable") else WorkbenchText.text("启用改进", "Enable")
        toggle.isEnabled = !busy; refresh.isEnabled = !busy
        extract.isEnabled = !busy && enabled && sources.selectedIndex >= 0
        val c = entries.selectedValue; val status = c?.get("status")?.asString
        replay.isEnabled = !busy && enabled && c != null && status != "rejected"
        activate.isEnabled = replay.isEnabled && status != "active" && c?.getAsJsonObject("replay")?.get("status")?.asString == "passed"
        reject.isEnabled = !busy && c != null && status != "rejected"
        withdraw.isEnabled = !busy && status == "active"
    }
}
