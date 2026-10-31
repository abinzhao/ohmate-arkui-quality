package io.ohmate.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.*
import java.awt.event.*
import javax.swing.*

data class FindingRow(val finding: JsonObject, val ordinal: Int, val location: String) {
    val id: String get() = finding.get("id").asString
    val category: String get() = finding.get("category").asString
}
data class ReportView(val report: JsonObject, val rows: List<FindingRow>, val markdown: String, val evidence: String)

class TaskResultPanel(private val navigate: (FindingRow) -> Unit, retry: () -> Unit,
                      export: () -> Unit, apply: () -> Unit, crashSource: () -> Unit) : JPanel(BorderLayout(0, 8)) {
    val title: JTextArea = QualityText(WorkbenchText.text("质量任务", "Quality task"), 12f, true).apply { foreground = WorkbenchStyles.text }
    val status: JTextArea = QualityText(WorkbenchText.text("尚未检查", "Not checked")).apply { name = "ohmate.task-status"; foreground = WorkbenchStyles.muted }
    val summary: JTextArea = QualityText().apply { name = "ohmate.task-summary" }
    val progress = JProgressBar().apply { name = "ohmate.progress"; isVisible = false }
    val findings = JBList(DefaultListModel<FindingRow>()).apply {
        name = "ohmate.findings"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        accessibleContext.accessibleName = WorkbenchText.text("风险线索", "Findings"); background = WorkbenchStyles.card
        selectionBackground = WorkbenchStyles.elevated; foreground = WorkbenchStyles.text
    }
    val reader = WorkbenchHtmlPane().apply {
        name = "ohmate.reader"; isEditable = false; background = WorkbenchStyles.card
        putClientProperty(JEditorPane.HONOR_DISPLAY_PROPERTIES, true)
        putClientProperty(JEditorPane.W3C_LENGTH_UNITS, true)
    }
    private val detail = WorkbenchHtmlPane().apply {
        name = "ohmate.finding-detail"; isEditable = false; background = WorkbenchStyles.card
        putClientProperty(JEditorPane.HONOR_DISPLAY_PROPERTIES, true)
        putClientProperty(JEditorPane.W3C_LENGTH_UNITS, true)
    }
    private val content = object : JPanel(CardLayout()) {
        override fun getPreferredSize(): Dimension {
            val visible = components.firstOrNull { it.isVisible }?.preferredSize ?: return super.getPreferredSize()
            return Dimension(visible.width + insets.left + insets.right, visible.height + insets.top + insets.bottom)
        }
    }.apply { isOpaque = false }
    private val resultCard = WorkbenchSurface(10).apply { background = WorkbenchStyles.card; layout = BorderLayout(0, 8) }
    private val request = QualityText("", 12f).apply {
        name = "ohmate.task-request"; foreground = WorkbenchStyles.text
    }
    private val badge = WorkbenchStyles.tag("")
    private val filters = JPanel(WrapLayout()).apply { isOpaque = false; name = "ohmate.filters" }
    private val actions = JPanel(WrapLayout()).apply { isOpaque = false }
    private val resultTab = WorkbenchStyles.toggle(WorkbenchText.text("结果", "Results"), true).apply {
        name = "ohmate.show-result"; addActionListener { showReport() }
    }
    private val readTab = WorkbenchStyles.toggle(WorkbenchText.text("阅读", "Read")).apply {
        name = "ohmate.show-reader"; addActionListener { reading = "report"; renderReader(); readerBack.isVisible = true; showReader() }
    }
    private val evidenceTab = WorkbenchStyles.toggle(WorkbenchText.text("Evidence", "Evidence")).apply {
        name = "ohmate.show-evidence"; addActionListener { showEvidence() }
    }
    private val overview = QualityCoveragePanel()
    private val applyButton = WorkbenchStyles.button(WorkbenchText.text("应用计划", "Apply plan"), "ohmate.apply-plan", apply)
    private val crashButton = WorkbenchStyles.button(WorkbenchText.text("Crash 源码", "Crash source"), "ohmate.crash-source", crashSource)
    private val retryButton = WorkbenchStyles.button(WorkbenchText.text("重新执行", "Retry"), "ohmate.retry-task", retry)
    private val exportButton = WorkbenchStyles.button(WorkbenchText.text("导出", "Export"), "ohmate.export", export)
    private val navigateButton = WorkbenchStyles.button(WorkbenchText.text("定位所选问题", "Locate finding"), "ohmate.finding-navigate") {
        findings.selectedValue?.let(navigate)
    }.apply { isEnabled = false }
    private val readerBack = WorkbenchStyles.back("ohmate.reader-back", { reading = "report"; renderReader(); showReport() },
        WorkbenchText.text("返回结果", "Back to results")).apply { isVisible = false }
    private val integrity = QualityText().apply { name = "ohmate.integrity" }
    private val evidenceInput = QualityText().apply { name = "ohmate.input-context" }
    private val integrityCard = JPanel(BorderLayout(0, JBUI.scale(5))).apply {
        isOpaque = false; name = "ohmate.integrity-card"; border = JBUI.Borders.empty(8, 0)
        add(QualityText(WorkbenchText.text("完整性与下一步", "Integrity and next steps"), 12f, true), BorderLayout.NORTH); add(integrity, BorderLayout.CENTER)
    }
    private val inputCard = JPanel(BorderLayout(0, JBUI.scale(5))).apply {
        isOpaque = false; name = "ohmate.input-card"; border = JBUI.Borders.empty(8, 0)
        add(QualityText(WorkbenchText.text("分析依据", "Analysis inputs"), 12f, true), BorderLayout.NORTH); add(evidenceInput, BorderLayout.CENTER)
    }
    private var view: ReportView? = null
    private var category = "all"
    private var reading = "report"
    private var changing = false
    private var pendingText: String? = null
    private val conversation = ConversationPanel()
    private var conversationTask: io.ohmate.service.QualityTask? = null
    init {
        name = "ohmate.result"; isOpaque = false; border = JBUI.Borders.empty(10, 10, 6, 10)
        resultCard.add(JPanel(BorderLayout(0, 6)).apply {
            isOpaque = false
            add(JPanel().apply {
                isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
                add(JPanel(WrapLayout()).apply { isOpaque = false; add(badge) })
                add(title)
                add(Box.createVerticalStrut(JBUI.scale(4))); add(status)
                add(Box.createVerticalStrut(JBUI.scale(6))); add(summary)
                add(Box.createVerticalStrut(JBUI.scale(8))); add(overview)
                add(Box.createVerticalStrut(JBUI.scale(6))); add(progress)
                components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
            }, BorderLayout.NORTH)
            add(JPanel(BorderLayout()).apply {
                isOpaque = false
                add(JPanel(WrapLayout()).apply {
                    isOpaque = false
                    val group = ButtonGroup()
                    listOf(resultTab, readTab, evidenceTab).forEach {
                        group.add(it); it.toolTipText = it.text; it.accessibleContext.accessibleName = it.text; add(it)
                    }
                }, BorderLayout.NORTH)
                add(actions, BorderLayout.CENTER)
            }, BorderLayout.CENTER); add(filters, BorderLayout.SOUTH)
        }, BorderLayout.NORTH)
        actions.add(readerBack); actions.add(retryButton); actions.add(exportButton); actions.add(applyButton); actions.add(crashButton)
        val group = ButtonGroup()
        listOf(WorkbenchText.text("全部", "All") to "all", QualityPresentation.type("structure") to "structure",
            QualityPresentation.type("state") to "state", QualityPresentation.type("attribute") to "attribute").forEach { (label, key) ->
            filters.add(WorkbenchStyles.toggle(label, key == "all").apply {
                name = "ohmate.filter-$key"; group.add(this)
                toolTipText = label; accessibleContext.accessibleName = label
                addActionListener { category = key; filter() }
            })
        }
        val findingLabel = WorkbenchHtmlPane().apply { isOpaque = true }
        findings.cellRenderer = ListCellRenderer { list, row, index, selected, focused ->
            val f = row.finding
            val severity = QualityPresentation.severity(f.get("severity").asString)
            val color = QualityPresentation.color(f.get("severity").asString)
            val message = WorkbenchText.finding(f, "message")
            findingLabel.text = QualityPresentation.html(
                "<p>${QualityPresentation.tag(severity, color)} · ${QualityPresentation.tag(QualityPresentation.type(row.category))}</p>" +
                "<p><b>${TaskCommand.escape(message)}</b></p>" +
                QualityPresentation.paragraph(WorkbenchText.localize(row.location)) +
                "<p><code>${TaskCommand.escape(f.get("ruleId").asString)}</code></p>")
            findingLabel.apply {
                setSize(list.width.coerceAtLeast(1), height)
                border = if (focused) JBUI.Borders.customLine(WorkbenchStyles.accent, 1)
                    else JBUI.Borders.customLine(WorkbenchStyles.line, 0, 0, 1, 0)
                isOpaque = true
                background = if (selected) list.selectionBackground else WorkbenchStyles.card
                foreground = WorkbenchStyles.text
                accessibleContext.accessibleName = "${row.ordinal} $message $severity ${QualityPresentation.type(row.category)} ${WorkbenchText.localize(row.location)}"
                toolTipText = if (index >= 0) WorkbenchText.text("双击或按 Enter 定位：", "Double-click or press Enter to locate: ") +
                    WorkbenchText.localize(row.location) else null
            }
        }
        findings.addComponentListener(object : ComponentAdapter() {
            override fun componentResized(e: ComponentEvent) { findings.fixedCellHeight = -1; findings.revalidate() }
        })
        findings.addListSelectionListener {
            if (!changing) renderDetail()
        }
        findings.inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, 0), "ohmate.navigate")
        findings.actionMap.put("ohmate.navigate", object : AbstractAction() {
            override fun actionPerformed(e: ActionEvent) { findings.selectedValue?.let(navigate) }
        })
        findings.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2 && findings.locationToIndex(e.point).let { it >= 0 && findings.getCellBounds(it, it).contains(e.point) })
                    findings.selectedValue?.let(navigate)
            }
        })
        val scan = WorkbenchScrollPanel().apply {
            name = "ohmate.scan-content"; isOpaque = false; layout = BorderLayout(0, 8)
            add(findings, BorderLayout.NORTH)
            add(JPanel(BorderLayout(0, 6)).apply {
                isOpaque = false; add(detail, BorderLayout.CENTER)
                add(JPanel(WrapLayout()).apply { isOpaque = false; add(navigateButton) }, BorderLayout.SOUTH)
            }, BorderLayout.CENTER)
        }
        content.add(scan, "scan"); content.add(reader, "reader"); content.add(conversation, "conversation")
        resultCard.add(content, BorderLayout.CENTER)
        add(scroll(object : WorkbenchScrollPanel() {
            override fun getScrollableTracksViewportHeight() = false
        }.apply {
            isOpaque = false; layout = BorderLayout(0, JBUI.scale(14))
            add(JPanel(BorderLayout()).apply {
                isOpaque = false; border = JBUI.Borders.empty(0, 0, 0, 4)
                add(WorkbenchSurface(10).apply {
                    background = WorkbenchStyles.selection; border = JBUI.Borders.empty(7, 12)
                    layout = BorderLayout(); add(request)
                }, BorderLayout.CENTER)
            }, BorderLayout.NORTH)
            add(resultCard, BorderLayout.CENTER)
            add(JPanel(BorderLayout(0, JBUI.scale(10))).apply {
                isOpaque = false; add(inputCard, BorderLayout.NORTH); add(integrityCard, BorderLayout.SOUTH)
            }, BorderLayout.SOUTH)
        }).apply { viewport.background = WorkbenchStyles.canvas }, BorderLayout.CENTER)
    }
    private fun scroll(component: JComponent) = JBScrollPane(component).apply {
        border = JBUI.Borders.empty(); viewport.background = WorkbenchStyles.card
        name = "ohmate.result-scroll"
        horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
    }
    fun update(state: WorkbenchUiState, canRetry: Boolean, latest: JsonObject?) {
        val task = state.selectedTask
        conversationTask = task?.takeIf { it.type == "agent" }
        title.text = task?.label?.let(WorkbenchText::localize) ?: WorkbenchText.text("质量任务", "Quality task")
        status.text = buildString {
            append(QualityPresentation.status(task?.status))
            if (task?.status == "running" && task.progress > 0 && task.progress < 1)
                append(" · ${(task.progress * 100).toInt()}%")
            if (task?.archived == true) append(WorkbenchText.text(" · 历史归档，仅供阅读", " · Archived, read-only"))
        }
        status.accessibleContext.accessibleName = status.text
        request.text = task?.label?.let(WorkbenchText::localize) ?: ""
        request.parent.parent.isVisible = task?.type != "agent"
        request.toolTipText = request.text
        badge.text = QualityPresentation.type(task?.type)
        badge.accessibleContext.accessibleName = badge.text
        val run = state.report
        overview.update(run)
        status.foreground = QualityPresentation.color(task?.status)
        summary.text = if (task == null) "" else if (!WorkbenchText.isChinese)
            englishSummary(task.type, task.status, run)
        else buildString {
            if (run?.get("taskType")?.asString == "scan") append(WorkbenchText.text(
                "已整理 ${run.getAsJsonArray("findings").size()} 条风险线索\n",
                "${run.getAsJsonArray("findings").size()} findings collected\n"))
            append(WorkbenchText.localize(task.message))
        }
        inputCard.isVisible = run != null; integrityCard.isVisible = run != null || task?.status == "failed"
        evidenceInput.text = run?.let {
            WorkbenchText.text(
                "${it.getAsJsonArray("evidence").size()} 条 Evidence · 输入 ${it.get("inputHash").asString.take(12)}\n结果对应本次输入快照，输入变化后需重新检查。",
                "${it.getAsJsonArray("evidence").size()} Evidence entries · Input ${it.get("inputHash").asString.take(12)}\nThis result belongs to this input snapshot. Recheck after input changes.")
        } ?: ""
        val gaps = run?.let { (it.getAsJsonArray("missing") + it.getAsJsonArray("errors")).map { value -> value.asString } } ?: emptyList()
        integrity.text = if (gaps.isNotEmpty()) gaps.joinToString("\n") { WorkbenchText.localize(it) }
            else if (task?.status == "failed") WorkbenchText.text("服务错误 · 原文：\n", "Service error · Source Evidence:\n") + task.message
            else if (run?.get("taskType")?.asString == "docs") WorkbenchText.text(
                "文档已生成；示例状态单独记录，可进入组件文档预览 HTML。",
                "Docs generated. Example verification is recorded separately. Open component docs to preview HTML.")
            else WorkbenchText.text("查看报告与 Evidence，必要时重新检查当前输入。",
                "Review the report and Evidence; recheck the current input when needed.")
        progress.isVisible = state.active
        progress.accessibleContext.accessibleName = WorkbenchText.text("任务进度", "Task progress")
        progress.toolTipText = status.text
        progress.isIndeterminate = state.active && (task!!.progress <= 0 || task.progress >= 1)
        if (state.active && !progress.isIndeterminate) progress.value = (task!!.progress * 100).toInt()
        retryButton.isEnabled = canRetry && !state.active
        exportButton.isEnabled = run != null
        applyButton.isVisible = run?.get("taskType")?.asString == "integration"; applyButton.isEnabled = state.canApply(latest)
        crashButton.isVisible = run?.get("taskType")?.asString == "crash"
        filters.isVisible = run?.get("taskType")?.asString == "scan"
        if (run == null) {
            view = null; (findings.model as DefaultListModel).clear()
            val text = if (task == null) WorkbenchText.text("等待任务结果", "Waiting for results")
                else if (!WorkbenchText.isChinese) englishSummary(task.type, task.status, null)
                else WorkbenchText.localize(task.message)
            if (pendingText != text) {
                pendingText = text; reader.text = WorkbenchStyles.html(TaskCommand.markdown(text)); reader.caretPosition = 0
            }
            showReader()
        }
        if (task?.type == "agent") {
            overview.isVisible = false
            conversation.update(task)
            if (run == null || resultTab.isSelected) (content.layout as CardLayout).show(content, "conversation")
        }
    }
    private fun englishSummary(type: String, taskStatus: String, run: JsonObject?): String {
        val data = run?.getAsJsonObject("data")
        val counts = when (type) {
            "scan" -> run?.getAsJsonArray("findings")?.let { WorkbenchText.text("${it.size()} 条风险线索", "${it.size()} findings") }
            "docs" -> data?.getAsJsonArray("symbols")?.let { WorkbenchText.text("${it.size()} 个契约", "${it.size()} contracts") }
            "crash" -> data?.getAsJsonArray("candidates")?.let { WorkbenchText.text("${it.size()} 个规则候选，非已验证根因",
                "${it.size()} rule candidates, not verified root causes") }
            "context" -> data?.getAsJsonArray("modules")?.let { WorkbenchText.text("${it.size()} 个模块", "${it.size()} modules") }
            "integration" -> data?.getAsJsonArray("files")?.let { WorkbenchText.text("${it.size()} 个计划文件变更", "${it.size()} planned file changes") }
            else -> null
        }
        return listOf(QualityPresentation.type(type) + " · " + QualityPresentation.status(taskStatus), counts,
            when (taskStatus) {
                "queued" -> WorkbenchText.text("等待执行", "Waiting to start")
                "running" -> WorkbenchText.text("正在准备或分析本地输入", "Preparing or analyzing local inputs")
                "incomplete" -> WorkbenchText.text("请查看缺失与限制", "Review missing information and limitations")
                "failed" -> WorkbenchText.text("任务失败，可重新执行", "Task failed. Retry is available.")
                "cancelled" -> WorkbenchText.text("任务已取消", "Task cancelled")
                else -> null
            }).filterNotNull().joinToString("\n")
    }
    fun setReport(next: ReportView) {
        val changed = view?.report !== next.report
        pendingText = null; view = next; filter()
        if (changed) { reading = "report"; renderReader(); showReport() }
    }
    private fun filter() {
        val selected = findings.selectedValue?.id
        val scroll = SwingUtilities.getAncestorOfClass(JViewport::class.java, findings) as? JViewport
        val position = scroll?.viewPosition
        changing = true
        val model = findings.model as DefaultListModel<FindingRow>
        model.clear(); model.addAll(view?.rows?.filter { category == "all" || it.category == category } ?: emptyList())
        findings.selectedIndex = (0 until model.size).firstOrNull { model[it].id == selected } ?: -1
        changing = false
        renderDetail()
        if (position != null) scroll.viewPosition = position
    }
    private fun showReader() {
        if (reading == "evidence") evidenceTab.isSelected = true else readTab.isSelected = true
        (content.layout as CardLayout).show(content, "reader"); revalidate()
    }
    fun showReport() {
        resultTab.isSelected = true
        readerBack.isVisible = false
        if (conversationTask != null) {
            conversation.update(conversationTask)
            (content.layout as CardLayout).show(content, "conversation"); revalidate(); return
        }
        if (view?.report?.get("taskType")?.asString != "scan" && view != null) {
            reading = "report"; renderReader()
        }
        (content.layout as CardLayout).show(content, if (view?.report?.get("taskType")?.asString == "scan") "scan" else "reader")
        revalidate()
    }
    fun showEvidence() { reading = "evidence"; renderReader(); readerBack.isVisible = true; showReader() }
    private fun renderReader() {
        val run = view?.report
        reader.accessibleContext.accessibleName = if (reading == "evidence")
            WorkbenchText.text("Evidence 原文", "Source Evidence") else WorkbenchText.text("任务报告", "Task report")
        reader.text = if (run == null) WorkbenchStyles.html(TaskCommand.markdown(WorkbenchText.text("报告准备中", "Preparing report")))
            else if (reading == "evidence") QualityPresentation.html(
                QualityPresentation.section(WorkbenchText.text("输入与环境", "Input and environment"),
                    QualityPresentation.code(QualityPresentation.value(run, "inputHash")) +
                        QualityPresentation.code(QualityPresentation.value(run, "environment"))) +
                    QualityPresentation.section(WorkbenchText.text("Evidence 原文", "Source Evidence"),
                        run.getAsJsonArray("evidence").joinToString("") { QualityPresentation.code(it.toString()) }))
            else renderReport(run)
        reader.caretPosition = 0
    }
    private fun renderReport(run: JsonObject): String {
        val data = run.getAsJsonObject("data")
        fun items(key: String) = data?.get(key)?.takeIf { it.isJsonArray }?.asJsonArray
            ?.mapNotNull { it.takeIf { it.isJsonObject }?.asJsonObject }.orEmpty()
        fun field(label: String, value: String) = if (value.isBlank()) "" else
            QualityPresentation.paragraph("$label: $value")
        val body = when (run.get("taskType").asString) {
            "scan" -> view?.rows?.joinToString("") { row ->
                val finding = row.finding
                QualityPresentation.section("${row.ordinal}. ${WorkbenchText.finding(finding, "message")}",
                    "<p>${QualityPresentation.tag(QualityPresentation.severity(QualityPresentation.value(finding, "severity")),
                        QualityPresentation.color(QualityPresentation.value(finding, "severity")))} · " +
                        "${QualityPresentation.tag(QualityPresentation.type(row.category))}</p>" +
                        QualityPresentation.paragraph(WorkbenchText.localize(row.location)) +
                        QualityPresentation.paragraph(WorkbenchText.finding(finding, "suggestion")) +
                        QualityPresentation.paragraph("${WorkbenchText.text("规则", "Rule")}: ${row.id} / ${QualityPresentation.value(finding, "ruleId")}") +
                        QualityPresentation.code(QualityPresentation.value(finding, "evidence")))
            }?.ifBlank { QualityPresentation.paragraph(WorkbenchText.text("未发现风险线索；请同时查看范围与缺失说明。",
                "No findings. Also review scope and missing information.")) }.orEmpty()
            "docs" -> items("symbols").joinToString("") { symbol ->
                QualityPresentation.section(QualityPresentation.value(symbol, "name"),
                    documentContractBody(symbol, data!!))
            }
            "context" -> QualityPresentation.section(WorkbenchText.text("产品与 API", "Products and APIs"),
                items("products").joinToString("") { product ->
                    field(WorkbenchText.text("产品", "Product"), QualityPresentation.value(product, "name")) +
                        field(WorkbenchText.text("目标 API", "Target API"), QualityPresentation.value(product, "targetApi").ifBlank {
                            WorkbenchText.text("未确定", "Unknown") }) +
                        field(WorkbenchText.text("兼容 API", "Compatible API"), QualityPresentation.value(product, "compatibleApi").ifBlank {
                            WorkbenchText.text("未确定", "Unknown") })
                }) +
                QualityPresentation.section(WorkbenchText.text("模块", "Modules"), items("modules").joinToString("") { module ->
                    "<p><b>${QualityPresentation.escape(QualityPresentation.value(module, "name"))}</b> · " +
                        "${QualityPresentation.tag(QualityPresentation.value(module, "type"))}</p>" +
                        QualityPresentation.paragraph(QualityPresentation.value(module, "path"))
                }) +
                QualityPresentation.section(WorkbenchText.text("检查配置", "Check configuration"),
                    data?.get("configuration")?.takeIf { it.isJsonObject }?.asJsonObject?.let { config ->
                        listOf("maxDepth" to WorkbenchText.text("最大嵌套", "Maximum nesting"),
                            "maxBuildComponents" to WorkbenchText.text("最大组件数", "Maximum components"),
                            "docsRoots" to WorkbenchText.text("文档范围", "Documentation roots"),
                            "commitPolicy" to WorkbenchText.text("提交策略", "Commit policy"))
                            .joinToString("") { (key, label) -> field(label, QualityPresentation.value(config, key)) }
                    }.orEmpty())
"integration" -> return WorkbenchStyles.html(TaskCommand.markdown(localizeMarkdown(view?.markdown.orEmpty())))
            "crash" -> renderCrash(data)
            else -> ""
        }
        if (body.isBlank()) return WorkbenchStyles.html(TaskCommand.markdown(localizeMarkdown(view?.markdown.orEmpty())))
        return QualityPresentation.html("<p>${QualityPresentation.tag(QualityPresentation.type(run.get("taskType").asString))} · " +
            "${QualityPresentation.tag(QualityPresentation.status(run.get("status").asString), QualityPresentation.color(run.get("status").asString))}</p>" + body)
    }
    private fun renderCrash(data: JsonObject?): String {
        if (data == null) return ""
        val facts = data.get("facts")?.takeIf { it.isJsonObject }?.asJsonObject
        val factsBody = facts?.let {
            listOf("family" to WorkbenchText.text("类型", "Type"), "errorName" to WorkbenchText.text("错误", "Error"),
                "signal" to WorkbenchText.text("信号", "Signal"), "message" to WorkbenchText.text("原始消息", "Original message"),
                "signalCode" to WorkbenchText.text("信号代码", "Signal code")).joinToString("") { (key, label) ->
                val value = QualityPresentation.value(it, key)
                if (value.isBlank()) "" else QualityPresentation.paragraph("$label: $value")
            } + QualityPresentation.code(it.get("frames")?.takeIf { frames -> frames.isJsonArray }?.asJsonArray
                ?.joinToString("\n") { frame -> if (frame.isJsonObject) QualityPresentation.value(frame.asJsonObject, "raw") else frame.toString() }.orEmpty())
        }.orEmpty()
        val candidates = data.get("candidates")?.takeIf { it.isJsonArray }?.asJsonArray
            ?.joinToString("") { element ->
                val candidate = element.asJsonObject
                val pattern = candidate.get("pattern")?.takeIf { it.isJsonObject }?.asJsonObject
                QualityPresentation.section(WorkbenchText.localize(QualityPresentation.value(pattern, "name")),
                    QualityPresentation.paragraph(WorkbenchText.text(
                        "规则匹配置信度：${QualityPresentation.value(candidate, "confidence")}（未校准概率）",
                        "Rule-match confidence: ${QualityPresentation.value(candidate, "confidence")} (not a calibrated probability)")) +
                        listOf("cause" to WorkbenchText.text("原因", "Cause"), "fix" to WorkbenchText.text("建议", "Suggestion"),
                            "verify" to WorkbenchText.text("验证", "Verification")).joinToString("") { (key, label) ->
                            QualityPresentation.paragraph("$label: ${WorkbenchText.localize(QualityPresentation.value(pattern, key))}")
                        } +
                        QualityPresentation.paragraph("${WorkbenchText.text("Evidence 引用", "Evidence references")}: ${QualityPresentation.value(candidate, "evidenceIds")}") +
                        QualityPresentation.code(QualityPresentation.value(pattern, "source")))
            }.orEmpty()
        val ai = data.get("ai")?.takeIf { it.isJsonObject }?.asJsonObject
        val output = ai?.get("output")?.takeIf { it.isJsonObject }?.asJsonObject
        val suggestions = output?.get("suggestions")?.takeIf { it.isJsonArray }?.asJsonArray
            ?.joinToString("") { QualityPresentation.paragraph(WorkbenchText.localize(it.asString)) }.orEmpty()
        val issue = data.get("issue")?.takeIf { it.isJsonObject }?.asJsonObject
        val issueBody = issue?.let {
            listOf("session" to WorkbenchText.text("会话", "Session"),
                "bundle" to WorkbenchText.text("应用", "Bundle"), "module" to WorkbenchText.text("模块", "Module"),
                "build" to WorkbenchText.text("构建", "Build"), "flushedAt" to WorkbenchText.text("最后落盘", "Last flush"))
                .joinToString("") { (key, label) -> QualityPresentation.paragraph("$label: ${QualityPresentation.value(it, key)}") } +
                QualityPresentation.code(it.get("attachments")?.takeIf { items -> items.isJsonArray }?.asJsonArray
                    ?.joinToString("\n") { element ->
                        val attachment = element.asJsonObject
                        "${QualityPresentation.value(attachment, "name")} · ${QualityPresentation.value(attachment, "bytes")} bytes · ${QualityPresentation.value(attachment, "sha256")}"
                    }.orEmpty())
        }.orEmpty()
        val timeline = data.getAsJsonObject("facts")?.get("timeline")?.takeIf { it.isJsonArray }?.asJsonArray
            ?.joinToString("\n") { element ->
                val event = element.asJsonObject
                "${QualityPresentation.value(event, "at")} ${QualityPresentation.value(event, "event")}"
            }.orEmpty()
        return QualityPresentation.section(WorkbenchText.text("日志事实 · 原文", "Log facts · Original"), factsBody) +
            (if (issue == null) "" else QualityPresentation.section(WorkbenchText.text("Debug Kit 问题包", "Debug Kit issue archive"), issueBody)) +
            (if (timeline.isBlank()) "" else QualityPresentation.section(WorkbenchText.text("崩溃前时间线", "Pre-crash timeline"), QualityPresentation.code(timeline))) +
            QualityPresentation.section(WorkbenchText.text("知识候选", "Knowledge candidates"), candidates.ifBlank {
                QualityPresentation.paragraph(WorkbenchText.text("没有确定的知识候选；请检查缺失说明。", "No confirmed knowledge candidate. Review the missing evidence.")) }) +
            QualityPresentation.section(WorkbenchText.text("本地模型建议", "Local model suggestions"),
                QualityPresentation.paragraph(WorkbenchText.localize(QualityPresentation.value(ai, "status"))) +
                    QualityPresentation.paragraph(WorkbenchText.localize(QualityPresentation.value(output, "explanation").ifBlank {
                        QualityPresentation.value(ai, "reason") })) + suggestions) +
            QualityPresentation.paragraph(WorkbenchText.text(
                "规则候选与模型建议不是已验证根因；Native 信号只确定故障类别，业务责任仍需现场证据。",
                "Rule candidates and model suggestions are not verified root causes. Native signals identify fault categories, not business responsibility."))
    }
    private fun localizeMarkdown(text: String): String {
        var code = false
        return text.lines().joinToString("\n") { line ->
            if (line.startsWith("```")) { code = !code; line }
            else if (code || line.trimStart().startsWith("{") || line.trimStart().startsWith("[")) line
            else WorkbenchText.localize(line)
        }
    }
    private fun renderDetail() {
        val row = findings.selectedValue
        navigateButton.isEnabled = row != null
        detail.accessibleContext.accessibleName = WorkbenchText.text("风险详情", "Finding details")
        detail.text = if (row == null) "" else {
            val f = row.finding
            WorkbenchStyles.html(TaskCommand.markdown(
                "${WorkbenchText.finding(f, "message")}\n\n${WorkbenchText.text("建议", "Suggestion")}：${WorkbenchText.finding(f, "suggestion")}\n\n${WorkbenchText.localize(row.location)}\n\n" +
                    "${WorkbenchText.text("规则", "Rule")}：${f.get("ruleId").asString}\n${WorkbenchText.text("版本", "Versions")}：${f.get("applicableVersions")}\n${WorkbenchText.text("Evidence", "Evidence")}：${f.get("evidence")}"))
        }
        detail.caretPosition = 0
    }
    fun themeChanged() {
        conversation.update(conversationTask, true)
        val caret = reader.caretPosition; val viewport = SwingUtilities.getAncestorOfClass(JViewport::class.java, reader) as? JViewport
        val position = viewport?.viewPosition
        if (view == null) reader.text = WorkbenchStyles.html(TaskCommand.markdown(pendingText ?: WorkbenchText.text("等待任务结果", "Waiting for results"))) else renderReader()
        reader.caretPosition = minOf(caret, reader.document.length)
        if (position != null) viewport.viewPosition = position
        overview.themeChanged(); renderDetail(); findings.fixedCellHeight = -1; findings.revalidate(); findings.repaint()
    }
}
