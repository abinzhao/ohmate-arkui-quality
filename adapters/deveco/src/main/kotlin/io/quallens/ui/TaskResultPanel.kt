package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.*
import java.awt.event.*
import javax.swing.*
import javax.swing.text.DefaultCaret

data class FindingRow(val finding: JsonObject, val ordinal: Int, val location: String) {
    val id: String get() = finding.get("id").asString
    val category: String get() = finding.get("category").asString
}
data class ReportView(val report: JsonObject, val rows: List<FindingRow>, val markdown: String,
                      val evidenceEntries: List<EvidenceEntry> = emptyList())

class TaskResultPanel(private val navigate: (FindingRow) -> Unit, retry: () -> Unit,
                      export: () -> Unit, apply: () -> Unit, crashSource: () -> Unit,
                      decide: (io.quallens.service.QualityTask, String, Boolean) -> Unit = { _, _, _ -> },
                      referenceEvidence: (String) -> Unit = {}, associateCrashSource: () -> Unit = {},
                      private val eligible: (JsonObject) -> Boolean = { false },
                      private val openModelSettings: () -> Unit = {},
                      private val previewDesign: (JsonObject) -> Unit = {},
                      private val continueDesign: (String, String, String) -> Unit = { _, _, _ -> },
                      private val exportDesign: (JsonObject) -> Unit = {},
                      openNativeComponent: (JsonObject, String, List<String>) -> Unit = { _, _, _ -> },
                      reviewDesignContract: (JsonObject) -> Unit = {},
                      private val symbolLocate: (FindingRow, String) -> Unit = { _, _ -> }) : JPanel(BorderLayout(0, 8)) {
    private enum class ReportTab { READ, EVIDENCE }
    private data class PendingTab(val tab: ReportTab, val entryId: String? = null)
    private var scanInput: JsonObject? = null
    private var pendingTab: PendingTab? = null
    private val approval = ApprovalPanel(decide)
    // 检查报告首屏只挂载发现列表，打开其它页签时再创建其组件。
    private val evidenceContent = lazy { EvidencePanel(referenceEvidence).also { content.add(it, "evidence") } }
    private val evidenceBrowser by evidenceContent
    private var canReferenceEvidence = false
    private var runtimeReport: io.quallens.service.RuntimeReport? = null
    val title: JTextArea = QualityText(WorkbenchText.text("质量任务", "Quality task"), 17f, true).apply { foreground = WorkbenchStyles.text }
    val status: JTextArea = QualityText(WorkbenchText.text("尚未检查", "Not checked"), 10.5f).apply { name = "quallens.task-status"; foreground = WorkbenchStyles.muted }
    val summary: JTextArea = QualityText("", 12.5f).apply { name = "quallens.task-summary" }
    val progress = JProgressBar().apply { name = "quallens.progress"; isVisible = false }
    val findings = JBList(DefaultListModel<FindingRow>()).apply {
        name = "quallens.findings"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        accessibleContext.accessibleName = WorkbenchText.text("风险线索", "Findings"); background = WorkbenchStyles.canvas
        selectionBackground = WorkbenchStyles.selection; foreground = WorkbenchStyles.text
    }
    private val readerContent = lazy { WorkbenchHtmlPane().apply {
        name = "quallens.reader"; isEditable = false; background = WorkbenchStyles.canvas
    } }
    val reader: WorkbenchHtmlPane by readerContent
    private val detailHost = WorkbenchSurface(5, outlined = false).apply {
        background = WorkbenchStyles.card; layout = BorderLayout(); border = WorkbenchMetrics.inset(4, 6)
    }
    private val detailContent = lazy { WorkbenchHtmlPane().apply {
        name = "quallens.finding-detail"
    }.also { detailHost.add(it, BorderLayout.CENTER) } }
    private val findingsPager = ReportPager("quallens.report-findings-page") { filter(keepSelection = false) }
    private val readerPager = ReportPager("quallens.report-reader-page", 15) { renderReader() }
    private val readerCard = lazy { JPanel(BorderLayout(0, WorkbenchMetrics.px(6))).apply {
        isOpaque = false; add(readerPager, BorderLayout.NORTH); add(reader, BorderLayout.CENTER)
    } }
    private val scanPending = JPanel(BorderLayout()).apply {
        isOpaque = false
        add(QualityText(WorkbenchText.text("正在准备结果", "Preparing results"), 12f), BorderLayout.NORTH)
    }
    private val content = object : VisibleCardPanel() {
        override fun getPreferredSize(): Dimension {
            val visible = components.firstOrNull { it.isVisible }?.preferredSize ?: return super.getPreferredSize()
            return Dimension(visible.width + insets.left + insets.right, visible.height + insets.top + insets.bottom)
        }
    }.apply { isOpaque = false }
    private val resultCard = JPanel(BorderLayout(0, 10)).apply { isOpaque = false }
    private val request = object : QualityText("", 14f) {
        // 用户气泡贴合文字宽度，最长占内容列的 72%；用真实视口宽度而不是单行文本的初始首选宽度。
        override fun getPreferredSize(): Dimension {
            val metrics = getFontMetrics(font)
            val natural = text.lines().maxOfOrNull { metrics.stringWidth(it) } ?: 0
            val span = (WorkbenchStyles.viewportSpan(this) ?: parent?.width?.takeIf { it > 0 } ?: WorkbenchMetrics.px(460))
                .coerceAtLeast(WorkbenchMetrics.px(120))
            val max = (span * .72).toInt().coerceAtLeast(WorkbenchMetrics.px(48))
            val width = (natural + insets.left + insets.right + WorkbenchMetrics.px(2))
                .coerceIn(WorkbenchMetrics.px(24), max)
            val root = (ui as? javax.swing.plaf.TextUI)?.getRootView(this) ?: return super.getPreferredSize()
            root.setSize((width - insets.left - insets.right).coerceAtLeast(1).toFloat(), Float.MAX_VALUE)
            return Dimension(width, kotlin.math.ceil(root.getPreferredSpan(javax.swing.text.View.Y_AXIS).toDouble()).toInt() +
                insets.top + insets.bottom)
        }
    }.apply {
        name = "quallens.task-request"; foreground = WorkbenchStyles.text
    }
    private val badge = WorkbenchStyles.tag("")
    private val filters = JPanel(WrapLayout()).apply { isOpaque = false; name = "quallens.filters" }
    private val noMatches = WorkbenchKit.label(WorkbenchText.text(
        "当前筛选没有匹配项；切换到“全部”查看。", "No matches for this filter; switch to All."), 9.5f, false, WorkbenchStyles.tertiary)
        .apply { isVisible = false; name = "quallens.result-no-match" }
    private val actions = JPanel(WrapLayout()).apply { isOpaque = false }
    var onBuildSource: (io.quallens.service.QualityTask) -> Unit = {}
    var onBuildArtifacts: (io.quallens.service.QualityTask) -> Unit = {}
    private var buildTask: io.quallens.service.QualityTask? = null
    private var buildEnvelope: JsonObject? = null
    private var buildDetails: String? = null
    private val buildDiagnosticButton = WorkbenchStyles.primary(WorkbenchStyles.button(
        WorkbenchText.text("打开首错源码", "Open first diagnostic"), "quallens.build-first-diagnostic") {
        val task = buildTask ?: return@button
        val diagnostic = task.runtimeResult?.getAsJsonObject("data")?.getAsJsonObject("firstDiagnostic")
        if (task.status != "cancelled" && diagnostic?.has("sourceHash") == true) onBuildSource(task)
        else showEvidence()
    })
    private val buildArtifactsButton = WorkbenchStyles.button(
        WorkbenchText.text("选择工件分析", "Choose an artifact"), "quallens.build-artifact-select") {
        buildTask?.let(onBuildArtifacts)
    }.apply { isVisible = false }
    private val resultTab = WorkbenchStyles.toggle(WorkbenchText.text("结果", "Results"), true).apply {
        name = "quallens.show-result"; addActionListener { showReport() }
    }
    private val readTab = WorkbenchStyles.toggle(WorkbenchText.text("阅读", "Read")).apply {
        name = "quallens.show-reader"; addActionListener { showReading() }
    }
    private val evidenceTab = WorkbenchStyles.toggle(WorkbenchText.text("Evidence", "Evidence")).apply {
        name = "quallens.show-evidence"; addActionListener { showEvidence() }
    }
    private val overview = QualityCoveragePanel()
    private val timeline = ReportTimelinePanel { id -> showEvidenceEntry(id) }
    private val applyButton = WorkbenchStyles.primary(WorkbenchStyles.button(WorkbenchText.text("应用计划", "Apply plan"), "quallens.apply-plan", apply))
    private val crashButton = WorkbenchStyles.button(WorkbenchText.text("Crash 源码", "Crash source"), "quallens.crash-source", crashSource)
    private val associateButton = WorkbenchStyles.button(WorkbenchText.text("关联当前源码并重试", "Associate current source and retry"),
        "quallens.crash-associate", associateCrashSource)
    // 操作区：查看依据 / 重新执行 / 导出为低强调文字按钮。
    private val retryButton = WorkbenchStyles.quiet(WorkbenchStyles.button(WorkbenchText.text("重新执行", "Retry"), "quallens.retry-task", retry)).apply {
        icon = WorkbenchIcons.get("refresh", 14, WorkbenchStyles.muted); iconTextGap = WorkbenchMetrics.px(6); foreground = WorkbenchStyles.muted
    }
    private val exportButton = WorkbenchStyles.quiet(WorkbenchStyles.button(WorkbenchText.text("导出", "Export"), "quallens.export", export)).apply {
        icon = WorkbenchIcons.get("export", 14, WorkbenchStyles.muted); iconTextGap = WorkbenchMetrics.px(6); foreground = WorkbenchStyles.muted
    }
    private val navigateButton = WorkbenchStyles.primary(WorkbenchStyles.button(WorkbenchText.text("打开源码", "Open source"), "quallens.finding-navigate") {
        findings.selectedValue?.let(navigate)
    }).apply { isEnabled = false }
    // 符号导航由 DevEco MCP 返回定义/引用/调用方；未就绪时由控制器给出不完整提示。
    private val definitionButton = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchText.text("定义", "Definition"), "quallens.symbol-definition") {
        findings.selectedValue?.let { symbolLocate(it, "definition") }
    }).apply { isEnabled = false }
    private val referencesButton = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchText.text("引用", "References"), "quallens.symbol-references") {
        findings.selectedValue?.let { symbolLocate(it, "references") }
    }).apply { isEnabled = false }
    private val callersButton = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchText.text("调用方", "Callers"), "quallens.symbol-callers") {
        findings.selectedValue?.let { symbolLocate(it, "callHierarchy") }
    }).apply { isEnabled = false }
    private val integrity = QualityText().apply { name = "quallens.integrity" }
    private val evidenceInput = QualityText().apply { name = "quallens.input-context" }
    // 证据卡片：浅底圆角卡片，标题 + 说明。
    private fun infoCard(id: String, heading: String, body: JComponent) = WorkbenchSurface(6, outlined = false).apply {
        name = id; background = WorkbenchStyles.card; layout = BorderLayout(0, WorkbenchMetrics.px(5)); border = WorkbenchMetrics.inset(12, 14)
        add(QualityText(heading, 12f, true).apply { foreground = WorkbenchStyles.text }, BorderLayout.NORTH); add(body, BorderLayout.CENTER)
    }
    private val integrityCard = infoCard("quallens.integrity-card", WorkbenchText.text("完整性与下一步", "Integrity and next steps"), integrity)
    private val inputCard = infoCard("quallens.input-card", WorkbenchText.text("分析依据", "Analysis inputs"), evidenceInput)
    private var view: ReportView? = null
    private var category = "all"
    private var reading = "report"
    private var changing = false
    private var pendingText: String? = null
    private var scanReportSelected = false
    private val conversationContent = lazy {
        ConversationPanel(retry, openModelSettings, previewDesign, continueDesign, exportDesign,
            openNativeComponent, reviewDesignContract).also { content.add(it, "conversation") }
    }
    private val conversation by conversationContent
    private val preflight by lazy { PreflightPanel().also { content.add(it, "preflight") } }
    private var shownPreflight: JsonObject? = null
    private var conversationTask: io.quallens.service.QualityTask? = null
    private val meta = WorkbenchStyles.label("", -3).apply {
        name = "quallens.task-meta"; foreground = WorkbenchStyles.tertiary; horizontalAlignment = SwingConstants.RIGHT
    }
    private val tabBarHost = JPanel(BorderLayout()).apply {
        isOpaque = false; name = "quallens.task-tabs"
        add(JPanel(WrapLayout()).apply {
            isOpaque = false; (layout as FlowLayout).hgap = WorkbenchMetrics.px(6)
            val group = ButtonGroup()
            listOf(resultTab, readTab, evidenceTab).forEach {
                group.add(it); it.toolTipText = it.text; it.accessibleContext.accessibleName = it.text; add(it)
            }
        }, BorderLayout.NORTH)
        add(filters, BorderLayout.SOUTH)
    }
    private val actionBar = JPanel(BorderLayout()).apply {
        isOpaque = false; name = "quallens.task-actions"; border = JBUI.Borders.compound(
            JBUI.Borders.customLine(WorkbenchStyles.line, WorkbenchMetrics.hairline, 0, 0, 0), JBUI.Borders.emptyTop(8))
        add(actions)
    }
    private val taskHeader = JPanel(BorderLayout(0, 6)).apply {
        isOpaque = false; name = "quallens.task-header"
        add(JPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(JPanel(WrapLayout()).apply { isOpaque = false; (layout as FlowLayout).hgap = 0; add(badge) })
            add(Box.createVerticalStrut(WorkbenchMetrics.px(2))); add(title)
            add(Box.createVerticalStrut(WorkbenchMetrics.px(4))); add(status)
            add(Box.createVerticalStrut(WorkbenchMetrics.px(8))); add(summary)
            add(Box.createVerticalStrut(WorkbenchMetrics.px(10))); add(overview)
            add(Box.createVerticalStrut(WorkbenchMetrics.px(6))); add(timeline)
            add(Box.createVerticalStrut(WorkbenchMetrics.px(6))); add(progress)
            components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        }, BorderLayout.NORTH)
        add(tabBarHost, BorderLayout.CENTER)
    }
    private val requestBubble = object : JPanel(BorderLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }.apply {
        isOpaque = false
        add(object : JPanel(BorderLayout()) {
            // 用户消息气泡：与对话页统一为 14px 圆角、浅蓝底与细描边。
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                val arc = WorkbenchMetrics.radiusBubble
                copy.color = WorkbenchStyles.selection
                copy.fillRoundRect(0, 0, width, height, arc, arc)
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
                copy.dispose()
            }
        }.apply { isOpaque = false; border = WorkbenchMetrics.inset(8, 14, 8, 14); add(request) }, BorderLayout.EAST)
    }
    init {
        name = "quallens.result"; isOpaque = false; border = WorkbenchMetrics.inset()
        // 这些只读说明的文本刷新不应移动光标，否则延迟的光标定位会把视口从首条发现拉到页尾。
        listOf(request, title, status, summary, evidenceInput, integrity).forEach {
            (it.caret as? DefaultCaret)?.updatePolicy = DefaultCaret.NEVER_UPDATE
        }
        resultCard.add(taskHeader, BorderLayout.NORTH)
        actions.add(applyButton); actions.add(crashButton); actions.add(associateButton); actions.add(buildDiagnosticButton); actions.add(buildArtifactsButton)
        actions.add(retryButton); actions.add(exportButton)
        val group = ButtonGroup()
        listOf(WorkbenchText.text("全部", "All") to "all", QualityPresentation.type("structure") to "structure",
            QualityPresentation.type("state") to "state", QualityPresentation.type("attribute") to "attribute").forEach { (label, key) ->
            filters.add(WorkbenchStyles.toggle(label, key == "all").apply {
                name = "quallens.filter-$key"; group.add(this)
                toolTipText = label; accessibleContext.accessibleName = label
                addActionListener { category = key; filter(reset = true) }
            })
        }
        var selectedFinding = false
        val rowMessage = QualityText("", 11.5f, true)
        val rowSeverity = WorkbenchKit.label("", 10f)
        val rowCategory = WorkbenchKit.label("", 10f)
        val rowRule = WorkbenchKit.label("", 10f)
        val rowLocation = QualityText("", 10f)
        val rowMeta = JPanel(WrapLayout()).apply {
            isOpaque = false
            add(rowSeverity); add(rowCategory); add(rowRule)
        }
        val findingLabel = object : JPanel(BorderLayout()) {
            // 渲染器会被列表反复用于测量和绘制；用纯文本保留换行，避免每次重新解析 HTML。
            override fun getPreferredSize(): Dimension {
                val span = (width - insets.left - insets.right).coerceAtLeast(1)
                rowMeta.setSize(span, 0)
                val height = rowMessage.preferredHeightAt(span) + rowMeta.preferredSize.height +
                    rowLocation.preferredHeightAt(span) + insets.top + insets.bottom
                return Dimension(width, height)
            }
            override fun paintComponent(g: Graphics) {
                super.paintComponent(g)
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                if (selectedFinding) {
                    copy.color = WorkbenchStyles.selection; copy.fillRoundRect(0, 0, width, height - 1, WorkbenchMetrics.px(8), WorkbenchMetrics.px(8))
                    copy.color = WorkbenchStyles.accent; copy.fillRect(0, WorkbenchMetrics.px(4), WorkbenchMetrics.px(2), height - WorkbenchMetrics.px(9))
                }
                copy.color = WorkbenchStyles.line; copy.fillRect(0, height - 1, width, 1); copy.dispose()
            }
        }.apply {
            isOpaque = false
            add(rowMessage, BorderLayout.NORTH); add(rowMeta, BorderLayout.CENTER); add(rowLocation, BorderLayout.SOUTH)
        }
        val rowInset = WorkbenchMetrics.inset(5, 7)
        val rowFocus = BorderFactory.createCompoundBorder(
            JBUI.Borders.customLine(WorkbenchStyles.accent, 1), WorkbenchMetrics.inset(4, 6))
        findings.cellRenderer = ListCellRenderer { list, row, index, selected, focused ->
            val f = row.finding
            val severity = QualityPresentation.severity(f.get("severity").asString)
            val color = QualityPresentation.color(f.get("severity").asString)
            val message = WorkbenchText.finding(f, "message")
            val categoryText = QualityPresentation.type(row.category)
            val location = WorkbenchText.localize(row.location)
            rowMessage.text = "${row.ordinal.toString().padStart(2, '0')}  $message"; rowMessage.foreground = WorkbenchStyles.text
            rowSeverity.text = severity; rowSeverity.foreground = color
            rowCategory.text = categoryText; rowCategory.foreground = WorkbenchStyles.muted
            rowRule.text = f.get("ruleId").asString; rowRule.foreground = WorkbenchStyles.tertiary
            rowLocation.text = location; rowLocation.foreground = WorkbenchStyles.muted
            selectedFinding = selected
            findingLabel.apply {
                setSize(list.width.takeIf { it > 0 } ?: WorkbenchStyles.viewportSpan(list) ?: WorkbenchMetrics.px(240), height)
                border = if (focused) rowFocus else rowInset
                accessibleContext.accessibleName = "${row.ordinal} $message $severity $categoryText $location"
                toolTipText = if (index >= 0) WorkbenchText.text("双击或按 Enter 定位：", "Double-click or press Enter to locate: ") +
                    location else null
            }
        }
        findings.addComponentListener(object : ComponentAdapter() {
            override fun componentResized(e: ComponentEvent) { findings.fixedCellHeight = -1; findings.revalidate() }
        })
        findings.addListSelectionListener {
            if (!changing) renderDetail()
        }
        findings.inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, 0), "quallens.navigate")
        findings.actionMap.put("quallens.navigate", object : AbstractAction() {
            override fun actionPerformed(e: ActionEvent) { findings.selectedValue?.let(navigate) }
        })
        findings.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2 && findings.locationToIndex(e.point).let { it >= 0 && findings.getCellBounds(it, it).contains(e.point) })
                    findings.selectedValue?.let(navigate)
            }
        })
        val scan = WorkbenchScrollPanel().apply {
            name = "quallens.scan-content"; isOpaque = false; layout = BorderLayout(0, 10)
            add(JPanel(BorderLayout(0, WorkbenchMetrics.px(6))).apply {
                isOpaque = false; add(findingsPager, BorderLayout.NORTH)
                add(findings, BorderLayout.CENTER); add(noMatches, BorderLayout.SOUTH)
            }, BorderLayout.NORTH)
            add(JPanel(BorderLayout(0, 8)).apply {
                isOpaque = false
                add(detailHost, BorderLayout.CENTER)
                add(JPanel(WrapLayout()).apply { isOpaque = false; (layout as FlowLayout).hgap = 0
                    add(navigateButton); add(definitionButton); add(referencesButton); add(callersButton) }, BorderLayout.SOUTH)
            }, BorderLayout.CENTER)
        }
        content.add(scan, "scan"); content.add(scanPending, "scan-pending")
        resultCard.add(JPanel(BorderLayout(0, WorkbenchMetrics.px(12))).apply {
            isOpaque = false; add(approval, BorderLayout.NORTH); add(content, BorderLayout.CENTER)
        }, BorderLayout.CENTER)
        // 操作区：分隔线上方承载计划/Crash 操作与重试、导出。
        resultCard.add(actionBar, BorderLayout.SOUTH)
        val column = JPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(requestBubble); add(Box.createVerticalStrut(WorkbenchMetrics.px(8)))
            add(object : JPanel(BorderLayout()) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply { isOpaque = false; add(meta, BorderLayout.EAST) })
            add(Box.createVerticalStrut(WorkbenchMetrics.px(10)))
            add(resultCard)
            add(Box.createVerticalStrut(WorkbenchMetrics.px(16)))
            add(JPanel(BorderLayout(0, WorkbenchMetrics.px(10))).apply {
                isOpaque = false; add(inputCard, BorderLayout.NORTH); add(integrityCard, BorderLayout.SOUTH)
            })
            components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        }
        add(scroll(object : WorkbenchScrollPanel() {
            override fun getScrollableTracksViewportHeight() = false
        }.apply {
            isOpaque = false; layout = BorderLayout(); border = WorkbenchMetrics.inset(12, 12, 16, 12)
            add(WorkbenchColumn(column).apply { name = "quallens.result-column" }, BorderLayout.CENTER)
        }).apply { viewport.background = WorkbenchStyles.canvas }, BorderLayout.CENTER)
    }
    private fun scroll(component: JComponent) = JBScrollPane(component).apply {
        border = WorkbenchMetrics.inset(); viewport.background = WorkbenchStyles.canvas
        name = "quallens.result-scroll"
        horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
    }
    fun update(state: WorkbenchUiState, canRetry: Boolean, latest: JsonObject?) {
        val task = state.selectedTask
        val agent = task?.type == "agent"
        taskHeader.isVisible = !agent
        tabBarHost.isVisible = !agent
        actionBar.isVisible = !agent
        approval.update(task)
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
        // 对话任务由 ConversationPanel 渲染完整往返，这里不重复用户气泡。
        requestBubble.isVisible = task != null && task.type !in setOf("agent", "runtime")
        meta.isVisible = requestBubble.isVisible
        meta.text = listOf(QualityPresentation.type(task?.type, task?.label), QualityPresentation.status(task?.status))
            .filter { it.isNotBlank() }.joinToString(" · ")
        request.toolTipText = request.text
        badge.text = QualityPresentation.type(task?.type, task?.label)
        badge.accessibleContext.accessibleName = badge.text
        val run = state.report
        val scan = run?.takeIf { it.get("taskType")?.asString == "scan" }
        val staleView = view != null && view?.report !== run
        buildTask = task?.takeIf { it.type in setOf("build", "sync") }
        val build = buildTask?.runtimeResult?.getAsJsonObject("data")?.takeIf { it.has("steps") }
        val first = build?.getAsJsonObject("firstDiagnostic")
        val guidance = first?.getAsJsonObject("guidance")
        val advice = guidance?.let {
            listOfNotNull(WorkbenchText.finding(it, "explanation").takeIf(String::isNotBlank),
                WorkbenchText.finding(it, "verification").takeIf(String::isNotBlank)
                    ?.let { verification -> WorkbenchText.text("复验：", "Verify: ") + verification })
                .joinToString("\n")
        }
        val step = build?.getAsJsonArray("steps")?.lastOrNull()?.asJsonObject
        val location = first?.getAsJsonObject("location")
        val buildSummary = build?.let {
            listOfNotNull(
                first?.let { item -> listOfNotNull(item.get("step")?.asString, item.get("code")?.asString,
                    item.get("message")?.asString).joinToString(" · ") },
                location?.let { loc -> "${loc.get("file").asString}:${loc.get("line").asInt}:${loc.get("column").asInt}" }
                    ?: first?.get("reportedLocation")?.asString?.let { raw -> WorkbenchText.text("未核验位置：", "Unverified location: ") + raw },
                step?.get("status")?.asString?.takeIf { value -> value == "timedOut" }
                    ?.let { WorkbenchText.text("构建步骤超时", "Build step timed out") },
                it.get("diagnosticCoverage")?.asString?.takeIf { value -> value == "partial" }
                    ?.let { WorkbenchText.text("诊断输出不完整，已保留可用线索", "Output incomplete; available diagnostics retained") }
            ).joinToString("\n").ifBlank {
                WorkbenchText.text("本次未提取到结构化诊断，可查看构建输出。", "No structured diagnostics; see build output.")
            }
        }
        if (buildEnvelope !== build) {
            buildEnvelope = build
            reading = "report"
            pendingText = null
            buildDetails = if (build == null) null else listOfNotNull(buildSummary, advice,
                guidance?.get("appliesTo")?.asString?.let { value -> WorkbenchText.text("匹配范围：", "Matched scope: ") + value },
                guidance?.get("source")?.asString?.let { value -> WorkbenchText.text("依据：", "Source: ") + value },
                first?.get("outputLine")?.asInt?.let { line -> "${first.get("stream")?.asString.orEmpty()}:$line" },
                step?.get("stderr")?.asString?.takeLast(6000),
                step?.get("stdout")?.asString?.takeLast(6000)).joinToString("\n\n")
        }
        buildDiagnosticButton.isVisible = build != null && !state.active
        buildArtifactsButton.isVisible = !state.active &&
            (build?.getAsJsonObject("artifactReceipt")?.getAsJsonArray("artifacts")?.size() ?: 0) > 0
        buildDiagnosticButton.text = if (task?.status != "cancelled" && location != null && first?.has("sourceHash") == true)
            WorkbenchText.text("打开首错源码", "Open first diagnostic")
        else WorkbenchText.text("查看构建输出", "View build output")
        buildDiagnosticButton.accessibleContext.accessibleName = buildDiagnosticButton.text
        if (runtimeReport !== task?.runtimeReport) { pendingText = null; reading = "report" }
        runtimeReport = task?.runtimeReport
        readTab.isVisible = runtimeReport == null
        evidenceTab.text = if (runtimeReport != null) WorkbenchText.text("技术详情", "Technical details") else WorkbenchText.text("证据", "Evidence")
        canReferenceEvidence = task?.archived == false && run != null && eligible(run)
        if (evidenceContent.isInitialized()) evidenceBrowser.eligibility(canReferenceEvidence)
        overview.update(run)
        timeline.update(run)
        status.foreground = QualityPresentation.color(task?.status)
        val taskSummary = if (task == null) "" else if (buildSummary != null) buildSummary else if (task.runtimeResult != null) task.message
        else if (task.type == "preflight") (run?.getAsJsonObject("data")?.get("summary")?.asString
            ?.takeIf { it.isNotBlank() } ?: WorkbenchText.localize(task.message))
        else if (!WorkbenchText.isChinese)
            englishSummary(task.type, task.status, run)
        else WorkbenchText.localize(task.message)
        summary.text = if (scan == null) taskSummary else
            listOf(scanCountSummary(scan), taskSummary).filter { it.isNotBlank() }.joinToString("\n")
        inputCard.isVisible = task?.type != "agent" && run != null
        integrityCard.isVisible = build == null && task?.type != "agent" && (run != null || task?.status == "failed")
        evidenceInput.text = run?.let {
            WorkbenchText.text(
                "${it.getAsJsonArray("evidence").size()} 条 Evidence · 输入 ${it.get("inputHash").asString.take(12)}\n结果对应本次输入快照，输入变化后需重新检查。",
                "${it.getAsJsonArray("evidence").size()} Evidence entries · Input ${it.get("inputHash").asString.take(12)}\nThis result belongs to this input snapshot. Recheck after input changes.")
        } ?: ""
        val gaps = run?.let { (it.getAsJsonArray("missing") + it.getAsJsonArray("errors")).map { value -> value.asString } } ?: emptyList()
        integrity.text = if (gaps.isNotEmpty()) gaps.joinToString("\n") { WorkbenchText.localize(it) }
            else if (task?.status == "failed") WorkbenchText.text("服务错误 · 原文：\n", "Service error · Source Evidence:\n") + task.message
            else if (run?.get("taskType")?.asString == "docs") WorkbenchText.text(
                "文档已生成；示例状态单独记录，可进入组件/方法文档打开静态站点。",
                "Docs generated. Example verification is recorded separately. Open component/method docs to view the static site.")
            else WorkbenchText.text("查看报告与 Evidence，必要时重新检查当前输入。",
                "Review the report and Evidence; recheck the current input when needed.")
        progress.isVisible = state.active && !agent
        progress.accessibleContext.accessibleName = WorkbenchText.text("任务进度", "Task progress")
        progress.toolTipText = status.text
        progress.isIndeterminate = state.active && (task!!.progress <= 0 || task.progress >= 1)
        if (state.active && !progress.isIndeterminate) progress.value = (task!!.progress * 100).toInt()
        retryButton.isEnabled = canRetry && !state.active
        exportButton.isEnabled = run != null || task?.runtimeResult != null
        applyButton.isVisible = run?.get("taskType")?.asString == "integration"; applyButton.isEnabled = state.canApply(latest)
        crashButton.isVisible = run?.get("taskType")?.asString == "crash"
        crashButton.isEnabled = crashButton.isVisible && !state.active && task?.archived == false
        associateButton.isVisible = crashButton.isVisible
        associateButton.isEnabled = crashButton.isEnabled && task?.crashInput != null
        if (scanInput !== scan) {
            scanInput = scan
            pendingTab = null
        }
        scanReportSelected = scan != null
        filters.isVisible = scanReportSelected
        val preflightRun = run?.takeIf { it.get("taskType")?.asString == "preflight" }
        val newPreflight = preflightRun != null && preflightRun !== shownPreflight
        shownPreflight = preflightRun
        if (preflightRun != null) {
            preflight.update(preflightRun)
            // 运行中显示阅读页；收到新体检报告时首次切回结果，后续刷新尊重用户选择的页签。
            if (newPreflight) resultTab.isSelected = true
            if (resultTab.isSelected) (content.layout as CardLayout).show(content, "preflight")
        }
        if (run == null || staleView) {
            view = null; (findings.model as DefaultListModel).clear()
            readerPager.update(0, reset = true)
            if (buildDetails != null && reading == "evidence") { showEvidence(); return }
            if (scanReportSelected) {
                // 后台投影就绪后直接显示发现，无需先解析一个随即被替换的 HTML 文档。
                pendingText = null
                if (pendingTab == null) resultTab.isSelected = true
                showScanPending()
            } else {
                val text = if (run != null) WorkbenchText.text("正在准备结果", "Preparing results")
                    else if (task == null) WorkbenchText.text("等待任务结果", "Waiting for results")
                    else if (buildSummary != null) listOfNotNull(buildSummary, advice).joinToString("\n\n")
                    else if (!WorkbenchText.isChinese) englishSummary(task.type, task.status, null)
                    else WorkbenchText.localize(task.message)
                if (pendingText != text) {
                    pendingText = text
                    reader.text = if (runtimeReport != null) WorkbenchStyles.html(TaskCommand.markdown(runtimeReport!!.markdown))
                        else WorkbenchStyles.html(TaskCommand.markdown(text))
                    reader.caretPosition = 0
                }
                if (preflightRun == null) showReader()
            }
        }
        if (agent) {
            overview.isVisible = false
            conversation.update(task)
            if (run == null || resultTab.isSelected) (content.layout as CardLayout).show(content, "conversation")
        }
    }
    private fun scanCountSummary(run: JsonObject): String {
        val counts = run.get("data")?.takeIf { it.isJsonObject }?.asJsonObject?.get("actionSummary")
            ?.takeIf { it.isJsonObject }?.asJsonObject
        fun count(key: String) = counts?.get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }
            ?.let { runCatching { it.asBigDecimal.longValueExact() }.getOrNull() }?.takeIf { it in 0..9_007_199_254_740_991L }
        val unknown = WorkbenchText.text("未知", "Unknown")
        val actions = count("actionCount")?.toString() ?: unknown
        val raw = count("rawFindingCount")?.toString() ?: run.get("findings")?.takeIf { it.isJsonArray }?.asJsonArray?.size()
            ?.let { WorkbenchText.text("未知（已列 ${it} 条）", "Unknown ($it listed)") } ?: unknown
        return WorkbenchText.text("剩余行动：$actions · 原始发现：$raw", "Remaining actions: $actions · Raw findings: $raw")
    }
    private fun englishSummary(type: String, taskStatus: String, run: JsonObject?): String {
        val data = run?.getAsJsonObject("data")
        val counts = when (type) {
            "docs" -> data?.getAsJsonArray("symbols")?.let { WorkbenchText.text("${it.size()} 个契约", "${it.size()} contracts") }
            "crash" -> data?.getAsJsonArray("candidates")?.let { WorkbenchText.text("${it.size()} 条规则建议，需结合现场确认",
                "${it.size()} rule suggestions; on-site confirmation required") }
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
        if (view?.report === next.report) return
        pendingText = null; view = next
        filter(reset = true)
        readerPager.update(0, reset = true)
        // 只回放当前扫描的首击；任务切换、取消选择或主动返回结果都会丢弃等待中的请求。
        val requested = pendingTab.takeIf { scanInput === next.report }
        pendingTab = null
        reading = "report"
        when (requested?.tab) {
            ReportTab.READ -> showReading()
            ReportTab.EVIDENCE -> showEvidence(requested.entryId)
            null -> showReport()
        }
        SwingUtilities.invokeLater {
            if (view === next && resultTab.isSelected) {
                val viewport = reportViewport()
                viewport?.viewPosition = Point(0, 0)
                // 停靠窗口较矮时页头可能占满可视区，最小滚动量让首条发现可见。
                // 列表已经请求布局；只滚动当前报告，不重新校验整个 IDE 窗口。
                if (findingsPager.isShowing) findings.getCellBounds(0, 0)?.let(findings::scrollRectToVisible)
            }
        }
    }
    private fun reportViewport() = SwingUtilities.getAncestorOfClass(JViewport::class.java, content) as? JViewport
    private fun filter(reset: Boolean = false, keepSelection: Boolean = true) {
        val selected = findings.selectedValue?.id?.takeIf { !reset && keepSelection }
        val scroll = SwingUtilities.getAncestorOfClass(JViewport::class.java, findings) as? JViewport
        val position = scroll?.viewPosition?.takeIf { !reset }
        changing = true
        val model = findings.model as DefaultListModel<FindingRow>
        val rows = view?.rows.orEmpty().let { all -> if (category == "all") all else all.filter { it.category == category } }
        findingsPager.update(rows.size, reset)
        model.clear(); model.addAll(findingsPager.visible(rows))
        noMatches.isVisible = model.isEmpty() && !view?.rows.isNullOrEmpty()
        findings.selectedIndex = (0 until model.size).firstOrNull { model[it].id == selected } ?: -1
        changing = false
        renderDetail()
        if (position != null) scroll.viewPosition = position
    }
    private fun showReader() {
        if (reading == "evidence") evidenceTab.isSelected = true else readTab.isSelected = true
        showReaderCard()
    }
    private fun showReaderCard() {
        if (!readerCard.isInitialized()) content.add(readerCard.value, "reader")
        (content.layout as CardLayout).show(content, "reader"); revalidate()
    }
    private fun showScanPending() {
        (content.layout as CardLayout).show(content, "scan-pending"); revalidate()
    }
    private fun deferScanTab(tab: ReportTab, entryId: String? = null): Boolean {
        val scan = scanInput ?: return false
        if (view?.report === scan) return false
        pendingTab = PendingTab(tab, entryId)
        if (tab == ReportTab.READ) readTab.isSelected = true else evidenceTab.isSelected = true
        showScanPending()
        return true
    }
    private fun showReading() {
        if (deferScanTab(ReportTab.READ)) return
        reading = "report"; renderReader(); showReader()
    }
    fun showReport() {
        pendingTab = null
        resultTab.isSelected = true
        if (runtimeReport != null) { reading = "report"; renderReader(); showReader(); return }
        if (conversationTask != null) {
            conversation.update(conversationTask)
            (content.layout as CardLayout).show(content, "conversation"); revalidate(); return
        }
        val report = view?.report
        if (report?.get("taskType")?.asString == "preflight") {
            reading = "report"; preflight.update(report)
            (content.layout as CardLayout).show(content, "preflight"); revalidate(); return
        }
        if (view?.report?.get("taskType")?.asString != "scan" && view != null) {
            reading = "report"; renderReader()
        }
        when {
            view?.report?.get("taskType")?.asString == "scan" -> {
                (content.layout as CardLayout).show(content, "scan"); revalidate()
            }
            view == null && scanReportSelected -> showScanPending()
            else -> showReaderCard()
        }
    }
    fun showEvidence() = showEvidence(null)
    private fun showEvidence(entryId: String?) {
        if (deferScanTab(ReportTab.EVIDENCE, entryId)) return
        reading = "evidence"; evidenceTab.isSelected = true
        if (buildDetails != null) {
            val details = buildDetails.orEmpty()
            if (pendingText != details) {
                pendingText = details
                reader.text = WorkbenchStyles.html("<pre style='white-space:pre-wrap'>" +
                    com.intellij.openapi.util.text.StringUtil.escapeXmlEntities(details) + "</pre>")
                reader.caretPosition = 0
            }
            showReader()
            return
        }
        if (runtimeReport != null) { renderReader(); showReader(); return }
        evidenceBrowser.showEntries(view?.evidenceEntries.orEmpty(), canReferenceEvidence)
        if (entryId != null) evidenceBrowser.select(entryId)
        (content.layout as CardLayout).show(content, "evidence"); revalidate()
    }
    /** Open one evidence entry from a timeline badge, keeping the reader on the same report. */
    fun showEvidenceEntry(id: String) = showEvidence(id)
    private fun renderReader() {
        val run = view?.report
        readerPager.update(if (reading == "report" && run?.get("taskType")?.asString == "scan") (view?.rows?.size ?: 0) else 0)
        reader.accessibleContext.accessibleName = if (reading == "evidence")
            WorkbenchText.text("Evidence 原文", "Source Evidence") else WorkbenchText.text("任务报告", "Task report")
        reader.text = if (runtimeReport != null) {
            if (reading == "evidence") QualityPresentation.html(QualityPresentation.code(runtimeReport!!.details))
            else WorkbenchStyles.html(TaskCommand.markdown(runtimeReport!!.markdown))
        } else if (run == null) WorkbenchStyles.html(TaskCommand.markdown(WorkbenchText.text("报告准备中", "Preparing report")))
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
            "scan" -> view?.rows?.let(readerPager::visible)?.joinToString("") { row ->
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
                QualityPresentation.section(WorkbenchText.text("Debug Kit 适用范围", "Debug Kit compatibility"), items("debugKitSupport").joinToString("") { row ->
                    field(QualityPresentation.value(row, "range"), QualityPresentation.value(row, WorkbenchText.text("zh", "en")))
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
        val sanitizer = facts?.get("sanitizer")?.takeIf { it.isJsonObject }?.asJsonObject
        val sanitizerBody = sanitizer?.let {
            QualityPresentation.section(WorkbenchText.text("检测器证据", "Detector evidence"),
                QualityPresentation.paragraph(DetectorEvidencePresentation.headline(it)) +
                    QualityPresentation.paragraph(DetectorEvidencePresentation.termination(it)) +
                    DetectorEvidencePresentation.stacks(it).joinToString("") { (label, stack) ->
                        QualityPresentation.paragraph(label) + QualityPresentation.code(stack)
                    })
        }.orEmpty()
        val factsBody = facts?.let {
            listOf("family" to WorkbenchText.text("类型", "Type"), "errorName" to WorkbenchText.text("错误", "Error"),
                "signal" to WorkbenchText.text("信号", "Signal"), "message" to WorkbenchText.text("原始消息", "Original message"),
                "signalCode" to WorkbenchText.text("信号代码", "Signal code")).joinToString("") { (key, label) ->
                val value = QualityPresentation.value(it, key)
                if (value.isBlank()) "" else QualityPresentation.paragraph("$label: $value")
            } + (if (QualityPresentation.value(sanitizer, "association") == "standalone") "" else
                QualityPresentation.code(it.get("frames")?.takeIf { frames -> frames.isJsonArray }?.asJsonArray
                    ?.joinToString("\n") { frame -> if (frame.isJsonObject) QualityPresentation.value(frame.asJsonObject, "raw") else frame.toString() }.orEmpty()))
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
                            "verify" to WorkbenchText.text("确认", "Confirmation")).joinToString("") { (key, label) ->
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
        val freeze = facts?.get("freeze")?.takeIf { it.isJsonObject }?.asJsonObject
        val freezeBody = freeze?.let {
            QualityPresentation.section(WorkbenchText.text("Freeze 线程与现场观察", "Freeze threads and observations"),
                QualityPresentation.paragraph("${QualityPresentation.value(it, "event")} · TID ${QualityPresentation.value(it, "targetTid")} · ${QualityPresentation.value(it, "targetBasis")}") +
                    QualityPresentation.code(QualityPresentation.value(it, "stacks")) +
                    QualityPresentation.code(QualityPresentation.value(it, "observations")) +
                    QualityPresentation.paragraph(WorkbenchText.text("单份栈不能证明死锁或责任模块；需核对同时间资源与等待关系。",
                        "One stack does not prove a deadlock or responsible module. Correlate resource state and waits from the same time.")))
        }.orEmpty()
        val top = data.get("top1")?.takeIf { it.isJsonObject }?.asJsonObject?.getAsJsonObject("pattern")
        val topBody = top?.let {
            QualityPresentation.section(if (QualityPresentation.value(ai, "status") == "completed")
                WorkbenchText.text("模型建议 · 需现场确认", "Model suggestion · On-site confirmation required")
                else WorkbenchText.text("规则建议 · 未使用模型", "Rule suggestion · Model not used"),
                QualityPresentation.paragraph(WorkbenchText.localize(QualityPresentation.value(it, "name"))) +
                    QualityPresentation.paragraph("${WorkbenchText.text("判断范围", "Assessment scope")}: ${QualityPresentation.value(data, "diagnosisScope")}"))
        }.orEmpty()
        val association = data.get("association")?.takeIf { it.isJsonObject }?.asJsonObject
        val sourceBody = data.get("sourceContext")?.takeIf { it.isJsonArray }?.asJsonArray?.joinToString("") {
            val source = it.asJsonObject
            QualityPresentation.paragraph("#${QualityPresentation.value(source, "frameIndex")} → ${QualityPresentation.value(source, "file")}:${QualityPresentation.value(source, "line")}") +
                QualityPresentation.code("${QualityPresentation.value(source, "contentHash")}\n${QualityPresentation.value(source, "excerpt")}")
        }.orEmpty()
        return QualityPresentation.section(WorkbenchText.text("日志事实 · 原文", "Log facts · Original"), factsBody) +
            sanitizerBody + freezeBody + topBody +
            (if (sourceBody.isBlank()) "" else QualityPresentation.section(WorkbenchText.text(
                "用户关联的当前源码 · 故障构建对应关系待确认", "User-associated current source · Fault-build correspondence pending confirmation"), sourceBody)) +
            (if (issue == null) "" else QualityPresentation.section(WorkbenchText.text("Debug Kit 问题包", "Debug Kit issue archive"), issueBody)) +
            (if (timeline.isBlank()) "" else QualityPresentation.section(WorkbenchText.text("崩溃前时间线", "Pre-crash timeline"), QualityPresentation.code(timeline))) +
            QualityPresentation.section(WorkbenchText.text("相关知识", "Related knowledge"), candidates.ifBlank {
                QualityPresentation.paragraph(WorkbenchText.text("没有匹配的知识资料；请检查缺失说明。", "No matching knowledge. Review the missing evidence.")) }) +
            QualityPresentation.section(WorkbenchText.text("模型判断", "Model assessment"),
                QualityPresentation.paragraph(WorkbenchText.localize(QualityPresentation.value(ai, "status"))) +
                    QualityPresentation.paragraph(WorkbenchText.localize(QualityPresentation.value(output, "explanation").ifBlank {
                        QualityPresentation.value(ai, "reason") })) + suggestions) +
            QualityPresentation.section(WorkbenchText.text("上下文关联", "Context association"),
                QualityPresentation.paragraph(QualityPresentation.value(association, "status")) +
                    QualityPresentation.code(QualityPresentation.value(association, "missing"))) +
            QualityPresentation.paragraph(WorkbenchText.text(
                "规则建议与模型建议均需结合现场证据确认；Native 信号只确定故障类别，业务责任仍需现场证据。",
                "Rule and model suggestions require on-site confirmation. Native signals identify fault categories, not business responsibility."))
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
        definitionButton.isEnabled = row != null
        referencesButton.isEnabled = row != null
        callersButton.isEnabled = row != null
        if (row == null) {
            if (detailContent.isInitialized()) {
                val detail = detailContent.value
                if (detail.document.length > 0) detail.text = ""
            }
            return
        }
        val detail = detailContent.value
        detail.accessibleContext.accessibleName = WorkbenchText.text("风险详情", "Finding details")
        detail.text = run {
            val f = row.finding
            WorkbenchStyles.html(TaskCommand.markdown(
                "${WorkbenchText.finding(f, "message")}\n\n${WorkbenchText.text("建议", "Suggestion")}：${WorkbenchText.finding(f, "suggestion")}\n\n${WorkbenchText.localize(row.location)}\n\n" +
                    "${WorkbenchText.text("规则", "Rule")}：${f.get("ruleId").asString}\n${WorkbenchText.text("版本", "Versions")}：${f.get("applicableVersions")}\n${WorkbenchText.text("Evidence", "Evidence")}：${f.get("evidence")}"))
        }
        detail.caretPosition = 0
    }
    fun themeChanged() {
        if (conversationContent.isInitialized()) conversation.update(conversationTask, true)
        if (readerContent.isInitialized()) {
            val caret = reader.caretPosition; val viewport = SwingUtilities.getAncestorOfClass(JViewport::class.java, reader) as? JViewport
            val position = viewport?.viewPosition
            if (view == null && runtimeReport == null) reader.text = WorkbenchStyles.html(TaskCommand.markdown(pendingText ?: WorkbenchText.text("等待任务结果", "Waiting for results"))) else renderReader()
            reader.caretPosition = minOf(caret, reader.document.length)
            if (position != null) viewport.viewPosition = position
        }
        overview.themeChanged(); renderDetail(); findings.fixedCellHeight = -1; findings.revalidate(); findings.repaint()
    }
}
