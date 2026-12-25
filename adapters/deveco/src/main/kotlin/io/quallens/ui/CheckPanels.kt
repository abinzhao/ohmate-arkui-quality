package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.*
import java.awt.event.KeyEvent
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.awt.geom.Ellipse2D
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

private fun findingHeading(title: String, severity: String?, size: Float, bold: Boolean, gap: Int,
                           metadata: JComponent): JPanel {
    val text = QualityText(title, size, bold).apply { foreground = WorkbenchStyles.text }
    val dot = object : JComponent() {
        override fun getPreferredSize() = JBUI.size(6, 6)
        override fun paintComponent(g: Graphics) {
            // 标题可能换行，圆点始终以首行字框为准，不随标签或总高度移动。
            val diameter = WorkbenchMetrics.px(6).toFloat()
            val firstLineCenter = text.y + text.insets.top + text.getFontMetrics(text.font).height / 2f
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = WorkbenchKit.severityColor(severity)
            copy.fill(Ellipse2D.Float(0f, firstLineCenter - diameter / 2f, diameter, diameter))
            copy.dispose()
        }
    }
    return object : JPanel(BorderLayout(WorkbenchMetrics.px(8), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }.apply {
        isOpaque = false
        add(dot, BorderLayout.WEST)
        add(WorkbenchKit.vertical(text, WorkbenchKit.gap(gap), metadata), BorderLayout.CENTER)
    }
}

/** 检查代码：先选范围，再运行；未保存内容不会进入磁盘快照。 */
class CheckFormPanel(private val start: (String) -> Unit, private val back: () -> Unit) :
    WorkbenchPage("check-form", "quallens.check-form-scroll") {
    private var scope = "project"
    private val segment = WorkbenchSegment().apply {
        val group = ButtonGroup()
        listOf("file" to WorkbenchKit.text("当前文件", "File"),
            "project" to WorkbenchKit.text("当前产品", "Product"),
            "changed" to WorkbenchKit.text("本次修改", "Changes")).forEach { (key, label) ->
            val button = SegmentButton(label, key == scope).apply {
                name = "quallens.check-scope-$key"
                toolTipText = when (key) {
                    "file" -> WorkbenchKit.text("仅检查当前编辑器文件", "Check only the current editor file")
                    "project" -> WorkbenchKit.text("检查工程内全部 ArkTS / TS 文件", "Check all ArkTS / TS files in the project")
                    else -> WorkbenchKit.text("检查未提交变更", "Check uncommitted changes")
                }
                addActionListener { select(key) }
            }
            group.add(button); add(button)
        }
    }
    private val scopeLabel = JLabel("").apply {
        font = WorkbenchStyles.font(9.5f); foreground = WorkbenchStyles.tertiary
    }
    private val note = WorkbenchKit.note("alert", "", WorkbenchStyles.warning, "quallens.check-unsaved").apply { isVisible = false }

    init {
        val scopeSummary = object : JPanel(BorderLayout()) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false; border = WorkbenchMetrics.inset(9, 9)
            add(JLabel(WorkbenchKit.text("检查内容", "What to check")).apply {
                font = WorkbenchStyles.font(11f, true); foreground = WorkbenchStyles.text
            }, BorderLayout.WEST)
            scopeLabel.horizontalAlignment = JLabel.RIGHT
            add(scopeLabel, BorderLayout.CENTER)
        }
        val contents = object : JPanel(BorderLayout()) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                copy.color = WorkbenchStyles.surface
                copy.fillRoundRect(0, 0, width, height, WorkbenchMetrics.px(16), WorkbenchMetrics.px(16))
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(0, 0, width - 1, height - 1, WorkbenchMetrics.px(16), WorkbenchMetrics.px(16))
                copy.dispose(); super.paintComponent(g)
            }
        }.apply {
            isOpaque = false
            add(WorkbenchKit.vertical(
                scopeSummary,
                WorkbenchKit.infoRow(WorkbenchKit.text("常见问题", "Common problems"),
                    WorkbenchKit.text("结构、状态与性能规则", "Key ArkUI static rules"),
                    WorkbenchKit.text("始终包含", "Always")),
                WorkbenchKit.infoRow(WorkbenchKit.text("本次修改", "Changes"),
                    WorkbenchKit.text("只检查未提交的 ArkTS / TS 文件", "Only uncommitted ArkTS / TS files"),
                    WorkbenchKit.text("影响面另查", "Impact separately"))
            ), BorderLayout.CENTER)
        }
        val content = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.breadcrumb(WorkbenchKit.text("检查代码", "Check code")))
            add(WorkbenchKit.gap(6))
            add(WorkbenchKit.title(WorkbenchKit.text("选择检查范围", "Choose what to check")))
            add(WorkbenchKit.gap(3))
            add(WorkbenchKit.description(WorkbenchKit.text(
                "选择范围后开始。未保存的文件不会被检查。",
                "Choose a scope to start. Unsaved files are not checked.")))
            add(WorkbenchKit.gap(11))
            add(WorkbenchKit.horizontal(segment))
            add(WorkbenchKit.gap(11))
            add(contents)
            add(note)
            add(WorkbenchKit.gap(10))
            add(WorkbenchKit.primary(WorkbenchKit.text("开始检查", "Start check"), "scan", "quallens.check-start") { start(scope) })
            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.note("info", WorkbenchKit.text(
                "不需要配置模型。AI 辅助默认关闭，本地检查也能给出完整结果。",
                "No model is required. AI assistance is off by default; local checks still give complete results."), WorkbenchStyles.accent))
        }
        fill(content)
    }

    fun update(selected: String, unsavedCount: Int, changedCount: Int) {
        scope = selected
        segment.components.filterIsInstance<SegmentButton>().forEach {
            it.setSegmentSelected(it.name == "quallens.check-scope-$selected")
        }
        scopeLabel.text = when (selected) {
            "file" -> WorkbenchKit.text("当前文件", "Current file")
            "changed" -> WorkbenchKit.text("本次修改 · $changedCount 个文件", "Changes · $changedCount files")
            else -> WorkbenchKit.text("当前产品", "Current product")
        }
        (segment.getComponent(2) as? SegmentButton)?.text =
            if (changedCount > 0) WorkbenchKit.text("本次修改 $changedCount", "Changes $changedCount")
            else WorkbenchKit.text("本次修改", "Changes")
        note.isVisible = unsavedCount > 0
        (note.getComponent(1) as? QualityText)?.text = WorkbenchKit.text(
            "$unsavedCount 个文件还没保存，本次会跳过它们的改动。",
            "$unsavedCount files are unsaved; their changes are skipped.")
        note.revalidate(); revalidate(); repaint()
    }

    private fun select(key: String) {
        scope = key
        segment.components.filterIsInstance<SegmentButton>().forEach {
            it.setSegmentSelected(it.name == "quallens.check-scope-$key")
        }
        scopeLabel.text = when (key) {
            "file" -> WorkbenchKit.text("当前文件", "Current file")
            "changed" -> WorkbenchKit.text("本次修改", "Changes")
            else -> WorkbenchKit.text("当前产品", "Current product")
        }
    }

    /** 范围分段：选中项白底并加轻微投影，未选中项保持透明。 */
    private class SegmentButton(text: String, selected: Boolean) : JToggleButton(text, selected) {
        init {
            isOpaque = false; isContentAreaFilled = false; isBorderPainted = false; isFocusPainted = false
            font = WorkbenchStyles.font(10.5f, selected); border = WorkbenchMetrics.inset(6, 4)
            putClientProperty("quallens.segment", true)
        }
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(10.5f, isSelected) }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            if (isSelected) {
                copy.color = WorkbenchStyles.surface
                copy.fillRoundRect(0, 0, width, height, WorkbenchMetrics.px(12), WorkbenchMetrics.px(12))
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(0, 0, width - 1, height - 1, WorkbenchMetrics.px(12), WorkbenchMetrics.px(12))
            }
            if (isFocusOwner) {
                copy.color = WorkbenchStyles.accent; copy.stroke = BasicStroke(WorkbenchMetrics.px(1.4f))
                copy.drawRoundRect(1, 1, width - 3, height - 3, WorkbenchMetrics.px(12), WorkbenchMetrics.px(12))
            }
            foreground = if (isSelected) WorkbenchStyles.text else WorkbenchStyles.muted
            copy.dispose(); super.paintComponent(g)
        }
        fun setSegmentSelected(value: Boolean) {
            isSelected = value
            font = WorkbenchStyles.font(10.5f, value)
            repaint()
        }
    }
}

/** 检查 / 故障 / 文档共用的运行阶段页；百分比来自任务上报，不显示虚构耗时。 */
class RunProgressPanel(private val kind: String, private val stop: () -> Unit,
                       private val back: () -> Unit) : WorkbenchPage("$kind-running", "quallens.$kind-running-scroll") {
    private val heading = WorkbenchKit.title("")
    private val description = WorkbenchKit.description("")
    private val progressText = JLabel("").apply {
        font = WorkbenchStyles.font(10f); foreground = WorkbenchStyles.tertiary
    }
    private val bar = RunBar()
    private val stages = WorkbenchKit.vertical()
    private val stream = QualityText("", 9.5f).apply {
        foreground = WorkbenchStyles.muted; background = WorkbenchStyles.card; isOpaque = true
        border = WorkbenchMetrics.inset(8, 9); font = Font(Font.MONOSPACED, Font.PLAIN, WorkbenchStyles.font(9.5f).size)
        text = WorkbenchKit.text("等待任务上报阶段…", "Waiting for stage updates…")
    }
    private val stageRows = ArrayList<StageRow>()
    /** 默认阶段仅作兜底；任务上报 stageLabels 时按真实阶段渲染。 */
    private var labels = when (kind) {
        // 阶段说明只描述动作，不写死文件数、规则数或帧数；真实计数只能来自任务上报。
        "check" -> listOf(
            WorkbenchKit.text("读取文件", "Read files") to WorkbenchKit.text("工程内源码", "Project sources"),
            WorkbenchKit.text("检查代码", "Check code") to WorkbenchKit.text("常见问题规则", "Common-issue rules"),
            WorkbenchKit.text("整理结果", "Rank results") to WorkbenchKit.text("按优先级排序", "By priority"),
            WorkbenchKit.text("生成报告", "Build report") to WorkbenchKit.text("保存在本机", "Stored locally"))
        "fault" -> listOf(
            WorkbenchKit.text("识别日志类型", "Identify log type") to "faultlog",
            WorkbenchKit.text("读取关键调用", "Read key frames") to WorkbenchKit.text("日志调用栈", "Log stack frames"),
            WorkbenchKit.text("匹配已知原因", "Match known causes") to WorkbenchKit.text("本地知识库", "Local knowledge"),
            WorkbenchKit.text("生成排查报告", "Build report") to WorkbenchKit.text("保存在本机", "Stored locally"))
        "appgallery" -> listOf(
            "冻结工程与审核材料" to "本地输入",
            "执行审核子检查" to "配置、资源与源码事实",
            "整理风险与覆盖缺口" to "七个审核维度",
            "生成复核清单" to "保存在本机")
        "design-review" -> listOf(
            WorkbenchKit.text("读取页面与资源", "Read pages and resources") to WorkbenchKit.text("工程事实", "Project facts"),
            WorkbenchKit.text("检查设计规则", "Check design rules") to WorkbenchKit.text("HarmonyOS 7", "HarmonyOS 7"),
            WorkbenchKit.text("分析配色与主题", "Analyze palette and theme") to WorkbenchKit.text("Token 与深浅色", "Tokens and dark mode"),
            WorkbenchKit.text("整理审阅报告", "Build review report") to WorkbenchKit.text("本地报告", "Local report"))
        "assets" -> listOf(
            WorkbenchKit.text("读取截图", "Read screenshots") to WorkbenchKit.text("工程内素材", "Project assets"),
            WorkbenchKit.text("校验规格", "Validate specification") to WorkbenchKit.text("尺寸、格式与文案", "Size, format and copy"),
            WorkbenchKit.text("生成海报", "Generate posters") to WorkbenchKit.text("SVG / HTML / PNG", "SVG / HTML / PNG"),
            WorkbenchKit.text("写入 manifest", "Write manifest") to WorkbenchKit.text("本地导出", "Local export"))
        else -> listOf(
            WorkbenchKit.text("读取源码与 SDK 声明", "Read source and SDK declarations") to WorkbenchKit.text("本地", "Local"),
            WorkbenchKit.text("提取公开契约", "Extract public contracts") to WorkbenchKit.text("AST", "AST"),
            WorkbenchKit.text("编译检查示例", "Compile-check examples") to WorkbenchKit.text("Hvigor", "Hvigor"),
            WorkbenchKit.text("生成文档站点", "Generate the documentation site") to WorkbenchKit.text("同源", "Same source"))
    }

    init {
        heading.text = when (kind) {
            "check" -> WorkbenchKit.text("正在检查代码", "Checking code")
            "fault" -> WorkbenchKit.text("正在分析故障", "Analyzing the fault")
            "appgallery" -> "正在进行上架预检"
            "design-review" -> WorkbenchKit.text("正在生成设计审阅", "Generating design review")
            "assets" -> WorkbenchKit.text("正在生成发布素材", "Generating release assets")
            else -> WorkbenchKit.text("正在生成组件/方法文档", "Generating component/method docs")
        }
        description.text = when (kind) {
            "check" -> WorkbenchKit.text("检查在后台进行，你可以继续看代码。完成后会通知你。",
                "The check runs in the background. Keep reading code; you will be notified when it finishes.")
            "fault" -> WorkbenchKit.text("日志在本机读取，不会自动上传。", "Logs are read locally and are not uploaded automatically.")
            "appgallery" -> "默认仅执行本地检查；语义与实际行为需单独复核。"
            "design-review" -> WorkbenchKit.text("审阅报告来自真实工程与规则；预览不代表真机体验通过。",
                "The review report uses project facts and rules; it is not device acceptance.")
            "assets" -> WorkbenchKit.text("海报在本地生成；不会上传或发布。", "Posters are generated locally; nothing is uploaded or published.")
            else -> WorkbenchKit.text("契约与示例来自当前工程源码；编译状态单独记录。",
                "Contracts and examples come from the current project; compilation status is separate.")
        }
        buildStageRows()
        val card = object : JPanel(BorderLayout(0, WorkbenchMetrics.px(8))) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                copy.color = WorkbenchStyles.surface
                copy.fillRoundRect(0, 0, width, height, WorkbenchMetrics.px(18), WorkbenchMetrics.px(18))
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(0, 0, width - 1, height - 1, WorkbenchMetrics.px(18), WorkbenchMetrics.px(18))
                copy.dispose(); super.paintComponent(g)
            }
        }.apply {
            isOpaque = false; border = WorkbenchMetrics.inset(11)
            add(object : JPanel(BorderLayout()) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false
                add(WorkbenchKit.label(WorkbenchKit.text("阶段", "Stage"), 10f, true, WorkbenchStyles.text), BorderLayout.WEST)
                add(progressText, BorderLayout.EAST)
            }, BorderLayout.NORTH)
            add(object : JPanel(BorderLayout(0, WorkbenchMetrics.px(10))) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false
                add(bar, BorderLayout.NORTH); add(stages, BorderLayout.CENTER)
            }, BorderLayout.CENTER)
        }
        val content = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.breadcrumb(
                when (kind) {
                    "check" -> WorkbenchKit.text("检查代码", "Check code")
                    "fault" -> WorkbenchKit.text("分析故障", "Analyze a fault")
                    "appgallery" -> WorkbenchKit.text("上架审核", "AppGallery review")
                    "design-review" -> WorkbenchKit.text("设计审阅", "Design review")
                    "assets" -> WorkbenchKit.text("发布素材", "Release assets")
                    else -> WorkbenchKit.text("组件/方法文档", "Component/method docs")
                }, WorkbenchKit.text("进行中", "In progress")))
            add(WorkbenchKit.gap(6))
            add(heading)
            add(WorkbenchKit.gap(3))
            add(description)
            add(WorkbenchKit.gap(11))
            add(card)
            add(WorkbenchKit.gap(10))
            add(stream)
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.ghost(WorkbenchKit.text(
                when (kind) {
                    "check" -> "停止检查"
                    "fault" -> "停止分析"
                    else -> "停止生成"
                },
                when (kind) {
                    "check" -> "Stop check"
                    "fault" -> "Stop analysis"
                    else -> "Stop generating"
                }), "stop", "quallens.$kind-stop", stop))
            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.note("info", WorkbenchKit.text(
                "停止后不会给出完整结论，已经完成的部分会保留。",
                "Stopping skips the remaining steps; completed observations are kept.")))
        }
        fill(content)
    }

    private fun buildStageRows() {
        stages.removeAll(); stageRows.clear()
        labels.forEach { (label, detail) -> StageRow(label, detail).also { stageRows.add(it); stages.add(it) } }
        stages.revalidate(); stages.repaint()
    }

    fun update(task: QualityTask) {
        // 任务上报真实阶段时替换默认阶段；未上报时保持现有兜底，不伪造阶段数。
        if (task.stageLabels.isNotEmpty() && task.stageLabels != labels) {
            labels = task.stageLabels
            buildStageRows()
        }
        val progress = task.progress.coerceIn(0.0, 1.0)
        val stage = if (progress <= 0) 0 else minOf(labels.lastIndex, (progress * labels.size).toInt())
        stageRows.forEachIndexed { index, row ->
            row.state = when {
                index < stage -> "done"
                index == stage -> "active"
                else -> "pending"
            }
            row.repaint()
        }
        bar.value = if (progress <= 0) 0.04 else progress
        progressText.text = if (progress > 0) "${(progress * 100).toInt()}%" else WorkbenchKit.text("进行中", "Running")
        stream.text = buildString {
            append(WorkbenchKit.text("当前 · ", "Now · ")).append(stageRows.getOrNull(stage)?.label ?: heading.text)
            if (task.message.isNotBlank()) append("\n").append(WorkbenchText.localize(task.message))
            append("\n").append(WorkbenchKit.text("已经完成的部分会保留；结果以最终报告为准。",
                "Completed parts are kept; the final report is authoritative."))
        }
        stream.caretPosition = 0
    }

    private inner class StageRow(val label: String, val detail: String) : JPanel(BorderLayout(WorkbenchMetrics.px(7), 0)) {
        var state = "pending"
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        init {
            isOpaque = false; border = WorkbenchMetrics.inset(5, 2)
            add(object : JComponent() {
                override fun getPreferredSize() = JBUI.size(14, 14)
                override fun paintComponent(g: Graphics) {
                    val copy = g.create() as Graphics2D
                    copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                    val size = WorkbenchMetrics.px(14)
                    when (state) {
                        "done" -> {
                            copy.color = WorkbenchStyles.tint(WorkbenchStyles.success); copy.fillOval(0, 0, size, size)
                            copy.color = WorkbenchStyles.success; copy.stroke = BasicStroke(WorkbenchMetrics.px(1.4f))
                            copy.drawLine(WorkbenchMetrics.px(3), size / 2, size / 2, size - WorkbenchMetrics.px(4))
                            copy.drawLine(size / 2, size - WorkbenchMetrics.px(4), size - WorkbenchMetrics.px(3), WorkbenchMetrics.px(4))
                        }
                        "active" -> {
                            copy.color = WorkbenchStyles.accent; copy.stroke = BasicStroke(WorkbenchMetrics.px(1.4f))
                            copy.drawOval(1, 1, size - 2, size - 2)
                            copy.fillOval(size / 2 - WorkbenchMetrics.px(2), 0, WorkbenchMetrics.px(4), WorkbenchMetrics.px(4))
                        }
                        else -> {
                            copy.color = WorkbenchStyles.strongLine; copy.drawOval(1, 1, size - 2, size - 2)
                        }
                    }
                    copy.dispose()
                }
            }, BorderLayout.WEST)
            add(QualityText(label, 10.5f).apply { name = "quallens.stage-label" }, BorderLayout.CENTER)
            add(JLabel(detail).apply {
                font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
            }, BorderLayout.EAST)
        }
        override fun paintComponent(g: Graphics) {
            super.paintComponent(g)
            val text = getComponent(1) as? QualityText
            text?.foreground = when (state) {
                "done" -> WorkbenchStyles.muted
                "active" -> WorkbenchStyles.text
                else -> WorkbenchStyles.tertiary
            }
        }
    }
}

/** 4px 进度条；数值来自任务上报。 */
private class RunBar : JComponent() {
    var value = 0.0
        set(value) { field = value.coerceIn(0.0, 1.0); repaint() }
    override fun getPreferredSize() = Dimension(0, WorkbenchMetrics.px(4))
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, WorkbenchMetrics.px(4))
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        copy.color = WorkbenchStyles.card
        copy.fillRoundRect(0, 0, width, height, height, height)
        copy.color = WorkbenchStyles.accent
        copy.fillRoundRect(0, 0, (width * value).toInt().coerceAtLeast(WorkbenchMetrics.px(3)), height, height, height)
        copy.dispose()
    }
}

/** 检查结果：执行、覆盖、发现、复验四个事实分开显示，不压成单一绿灯。 */
class CheckResultPanel(private val openFinding: (FindingRow) -> Unit,
                       private val export: () -> Unit, private val recheck: () -> Unit,
                       private val back: () -> Unit, private val fullReport: () -> Unit = {},
                       private val impact: () -> Unit = {}, private val compare: (String) -> Unit = {}) :
    WorkbenchPage("check-result", "quallens.check-result-scroll") {
    private val heading = WorkbenchKit.title("")
    private val crumbs = WorkbenchKit.vertical()
    private val description = WorkbenchKit.description("")
    private val strip = WorkbenchKit.vertical()
    private val filters = WorkbenchKit.horizontal()
    private val ruleIdField = JBTextField().apply {
        name = "quallens.check-rule-id"
        val label = WorkbenchKit.text("按完整规则 ID 筛选当前结果", "Filter current results by full rule ID")
        emptyText.text = label
        toolTipText = label
        accessibleContext.accessibleName = label
    }
    private val comparisonStatus = WorkbenchKit.description("")
    private val comparisonControls = WorkbenchKit.horizontal()
    private var comparisonMode = "all"
    private var comparisonIds: Set<String>? = null
    private val pager = ReportPager("quallens.check-findings-page") { applyFilter() }
    private val list = JBList(DefaultListModel<FindingRow>()).apply {
        name = "quallens.check-findings"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        isOpaque = false; background = WorkbenchStyles.canvas; foreground = WorkbenchStyles.text
        selectionBackground = WorkbenchStyles.selection
        accessibleContext.accessibleName = WorkbenchKit.text("检查发现", "Findings")
    }
    private val empty = WorkbenchKit.note("info", "", null, "quallens.check-empty").apply { isVisible = false }
    /** 无报告时禁用，避免导出空文件。 */
    private val exportButton = WorkbenchKit.smallGhost(WorkbenchKit.text("导出报告", "Export report"),
        "download", "quallens.check-export", export).apply { isEnabled = false }
    private var view: ReportView? = null
    private var task: QualityTask? = null
    private var filter = "all"
    private var changing = false

    init {
        ruleIdField.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(event: DocumentEvent) = applyFilter(reset = true)
            override fun removeUpdate(event: DocumentEvent) = applyFilter(reset = true)
            override fun changedUpdate(event: DocumentEvent) = applyFilter(reset = true)
        })
        list.cellRenderer = ListCellRenderer { _, row, _, selected, _ -> findingRow(row, selected) }
        // 选中只更新高亮，不立即离开列表；键盘上下键可逐条浏览，Enter/双击才打开详情。
        list.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(event: MouseEvent) {
                if (event.clickCount == 2 && !changing) list.selectedValue?.let(openFinding)
            }
        })
        list.inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, 0), "quallens.finding-open")
        list.actionMap.put("quallens.finding-open", object : AbstractAction() {
            override fun actionPerformed(e: java.awt.event.ActionEvent) { list.selectedValue?.let(openFinding) }
        })
        val body = WorkbenchKit.vertical().apply {
            add(crumbs)
            add(WorkbenchKit.gap(6))
            add(heading)
            add(WorkbenchKit.gap(3))
            add(description)
            add(WorkbenchKit.gap(10))
            add(strip)
            add(WorkbenchKit.gap(9))
            add(comparisonControls)
            add(comparisonStatus)
            add(filters)
            add(ruleIdField)
            add(WorkbenchKit.gap(6))
            add(pager)
            add(empty)
            add(JBScrollPane(list).apply {
                name = "quallens.check-findings-scroll"; border = WorkbenchMetrics.inset()
                viewport.background = WorkbenchStyles.canvas
                horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
            })
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.horizontal(
                exportButton,
                WorkbenchKit.smallGhost(WorkbenchKit.text("重新检查", "Check again"), "refresh", "quallens.check-recheck", recheck),
                WorkbenchKit.smallGhost(WorkbenchKit.text("查看变更影响", "Change impact"), "git-branch",
                    "quallens.check-impact", impact),
                WorkbenchKit.smallGhost(WorkbenchKit.text("完整报告与证据", "Full report and evidence"), "file-code",
                    "quallens.check-full-report", fullReport)))
        }
        fill(body)
    }

    fun setReport(task: QualityTask?, report: ReportView?) {
        if (report != null && this.task === task && this.view === report) return
        if (this.view?.report !== report?.report) {
            comparisonMode = "all"; comparisonIds = null; comparisonStatus.text = ""
            ruleIdField.text = ""
            pager.update(0, reset = true)
        }
        this.task = task; this.view = report
        ruleIdField.isVisible = report?.report?.get("taskType")?.asString == "scan"
        comparisonControls.isVisible = report != null && task?.archived == false
        comparisonStatus.isVisible = comparisonControls.isVisible && comparisonMode != "all"
        if (comparisonControls.isVisible) renderComparisonControls()
        exportButton.isEnabled = report != null
        crumbs.removeAll()
        crumbs.add(WorkbenchKit.breadcrumb(WorkbenchKit.text("检查代码", "Check code"),
            WorkbenchKit.shortId(report?.report?.get("runId")?.asString)))
        if (report == null) {
            val status = task?.status
            heading.text = when (status) {
                "queued", "running" -> WorkbenchKit.text("正在准备结果", "Preparing results")
                "failed" -> WorkbenchKit.text("检查失败", "Check failed")
                "cancelled" -> WorkbenchKit.text("检查已停止", "Check stopped")
                else -> WorkbenchKit.text("等待检查结果", "Waiting for results")
            }
            description.text = task?.message?.let(WorkbenchText::localize).orEmpty()
            strip.removeAll(); filters.removeAll()
            (list.model as DefaultListModel<FindingRow>).clear()
            empty.isVisible = true
            (empty.getComponent(1) as? QualityText)?.text = when (status) {
                "queued", "running" -> WorkbenchKit.text("任务仍在执行；完成后会在这里显示结果。",
                    "The task is still running; results appear here when it finishes.")
                "failed" -> WorkbenchKit.text("任务失败；原始错误见任务摘要。", "The task failed; see the task summary for the original error.")
                "cancelled" -> WorkbenchKit.text("任务已停止；已产生的观察不构成完整报告。",
                    "The task was stopped; observations do not form a complete report.")
                else -> WorkbenchKit.text("没有可显示的报告。", "No report is available.")
            }
            crumbs.revalidate(); revalidate(); return
        }
        val findings = report.rows
        val counts = mapOf("all" to findings.size,
            "high" to findings.count { it.finding.get("severity")?.asString == "high" },
            "medium" to findings.count { it.finding.get("severity")?.asString == "medium" },
            "low" to findings.count { it.finding.get("severity")?.asString == "low" },
            "info" to findings.count { it.finding.get("severity")?.asString !in setOf("high", "medium", "low") })
        heading.text = if (findings.size == 1) WorkbenchKit.text("发现 1 个可改进点", "1 improvement found")
        else WorkbenchKit.text("发现 ${findings.size} 个可改进点", "${findings.size} improvements found")
        val run = report.report
        val total = run.getAsJsonArray("scope")?.size() ?: 0
        val missing = run.getAsJsonArray("missing")?.size() ?: 0
        val moduleNames = run.getAsJsonObject("data")?.getAsJsonObject("moduleScope")?.getAsJsonArray("selectedModules")
            ?.mapNotNull { it.asJsonObject.get("path")?.asString }.orEmpty()
        description.text = if (moduleNames.isEmpty()) WorkbenchKit.text(
            "检查了 $total 个文件，$missing 个未纳入。修复结果待确认。",
            "Checked $total files; $missing not covered. The fixes are pending confirmation.") else WorkbenchKit.text(
            "范围：${moduleNames.joinToString("、")}。检查了 $total 个文件，$missing 个未纳入。修复结果待确认。",
            "Scope: ${moduleNames.joinToString(", ")}. Checked $total files; $missing not covered. The fixes are pending confirmation.")
        strip.removeAll()
        strip.add(WorkbenchKit.runStrip(listOf(
            WorkbenchKit.RunCell(WorkbenchKit.text("检查状态", "Status"), "check-circle",
                QualityPresentation.status(run.get("status")?.asString),
                listOf(WorkbenchKit.formatDuration(run.get("startedAt")?.asString, run.get("finishedAt")?.asString),
                    WorkbenchKit.formatClock(run.get("finishedAt")?.asString)).filter { it.isNotBlank() }.joinToString(" · "),
                QualityPresentation.color(run.get("status")?.asString)),
            WorkbenchKit.RunCell(WorkbenchKit.text("检查范围", "Scope"), "layers",
                WorkbenchKit.text("$total 个文件", "$total files"),
                WorkbenchKit.text("$missing 个未纳入", "$missing not covered"), if (missing > 0) WorkbenchStyles.warning else null),
            WorkbenchKit.RunCell(WorkbenchKit.text("发现", "Findings"), "target",
                WorkbenchKit.text("${findings.size} 个可改进点", "${findings.size} improvements"),
                WorkbenchKit.text("优先 ${counts["high"]} · 建议 ${counts["medium"]}", "Priority ${counts["high"]} · Suggested ${counts["medium"]}"),
                if (counts["high"]!! > 0) WorkbenchStyles.warning else null),
            WorkbenchKit.RunCell(WorkbenchKit.text("修复确认", "Verification"), "refresh",
                WorkbenchKit.text("待确认", "Pending confirmation"), WorkbenchKit.text("改完后重新检查", "Recheck after fixing")))))
        filters.removeAll()
        listOf("all", "high", "medium", "low", "info").forEach { key ->
            if (key == "info" && counts[key] == 0) return@forEach
            val label = when (key) {
                "all" -> WorkbenchKit.text("全部 ${counts[key]}", "All ${counts[key]}")
                "high" -> WorkbenchKit.text("优先处理 ${counts[key]}", "Priority ${counts[key]}")
                "medium" -> WorkbenchKit.text("建议处理 ${counts[key]}", "Suggested ${counts[key]}")
                "low" -> WorkbenchKit.text("可稍后 ${counts[key]}", "Later ${counts[key]}")
                else -> WorkbenchKit.text("了解 ${counts[key]}", "Info ${counts[key]}")
            }
            filters.add(FilterChip(label, key == filter, "quallens.check-filter-$key") { filter = key; applyFilter(reset = true) })
        }
        applyFilter()
        revalidate(); repaint()
    }

    private fun renderComparisonControls() {
        comparisonControls.removeAll()
        for ((key, label) in listOf(
            "all" to WorkbenchKit.text("全部结果", "All results"),
            "previous" to WorkbenchKit.text("较上次新增", "New since last run"),
            "baseline" to WorkbenchKit.text("较基线新增", "New since baseline")
        )) {
            comparisonControls.add(FilterChip(label, key == comparisonMode, "quallens.compare-$key") {
                comparisonMode = key
                comparisonIds = null
                comparisonStatus.isVisible = key != "all"
                comparisonStatus.text = if (key == "all") "" else WorkbenchKit.text("正在读取对比…", "Loading comparison…")
                renderComparisonControls(); applyFilter(reset = true); compare(key)
            })
        }
        comparisonControls.revalidate(); comparisonControls.repaint()
    }

    fun comparison(mode: String, data: JsonObject?, error: String) {
        if (comparisonMode != mode) return
        comparisonIds = data?.getAsJsonArray("ids")?.map { it.asString }?.toSet()
        val fresh = data?.get("fresh")?.asInt ?: 0
        comparisonStatus.text = if (comparisonIds == null) {
            if (error.isNotBlank()) error else WorkbenchKit.text(
                (data?.get("reason")?.asString ?: "没有可用的对比") + "。显示全部结果。",
                "Comparison unavailable. Showing all results.")
        } else if (mode == "baseline") {
            val suppressed = data?.get("suppressed")?.asInt ?: 0
            val expired = data?.get("expired")?.asInt ?: 0
            WorkbenchKit.text("新增 $fresh · 基线抑制 $suppressed · 过期 $expired",
                "$fresh new · $suppressed suppressed · $expired expired")
        } else {
            val previous = WorkbenchKit.shortId(data?.get("previous")?.asString)
            val open = data?.get("open")?.asInt ?: 0
            val absent = data?.get("absent")?.asInt ?: 0
            WorkbenchKit.text("对照 $previous：新增 $fresh · 仍在 $open · 本次未检出 $absent",
                "Compared with $previous: $fresh new · $open remaining · $absent not observed")
        }
        applyFilter(reset = true)
    }

    private fun applyFilter(reset: Boolean = false) {
        val ids = comparisonIds
        val all = view?.rows.orEmpty()
        val ruleId = ruleIdField.text.trim().takeIf { ruleIdField.isVisible }.orEmpty()
        val rows = if (ids == null && filter == "all" && ruleId.isEmpty()) all else all.filter {
            (ids == null || it.id in ids) && (filter == "all" || it.finding.get("severity")?.asString == filter) &&
                (ruleId.isEmpty() || it.finding.get("ruleId")?.asString == ruleId)
        }
        pager.update(rows.size, reset)
        val model = list.model as DefaultListModel<FindingRow>
        changing = true
        model.clear(); model.addAll(pager.visible(rows)); list.clearSelection()
        changing = false
        empty.isVisible = rows.isEmpty()
        (empty.getComponent(1) as? QualityText)?.text = if (rows.isEmpty()) WorkbenchKit.text(
            "没有匹配的发现；请同时查看覆盖与缺失说明。", "No matching findings. Review coverage and missing information.") else ""
        filters.components.filterIsInstance<FilterChip>().forEach { chip ->
            chip.isSelected = chip.name == "quallens.check-filter-$filter"
            chip.repaint()
        }
        list.revalidate(); list.repaint(); revalidate()
    }

    private fun findingRow(row: FindingRow, selected: Boolean) = object : JPanel(BorderLayout(WorkbenchMetrics.px(8), 0)) {
        init {
            isOpaque = false; border = WorkbenchMetrics.inset(8, 7)
            val severity = row.finding.get("severity")?.asString
            add(findingHeading(WorkbenchText.finding(row.finding, "message"), severity, 11f, false, 3,
                WorkbenchKit.horizontal(
                    WorkbenchKit.tag(WorkbenchKit.severity(severity), WorkbenchKit.severityColor(severity)),
                    WorkbenchKit.tag(WorkbenchKit.category(row.category), WorkbenchStyles.muted),
                    WorkbenchKit.label("${row.location}", 9f, false, WorkbenchStyles.tertiary))), BorderLayout.CENTER)
            add(JLabel(WorkbenchIcons.get("chevron-right", 12, WorkbenchStyles.tertiary)), BorderLayout.EAST)
        }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            if (selected) {
                copy.color = WorkbenchStyles.selection
                copy.fillRoundRect(0, 1, width, height - 3, WorkbenchMetrics.px(14), WorkbenchMetrics.px(14))
            }
            copy.color = WorkbenchStyles.line
            copy.fillRect(0, height - 1, width, 1)
            copy.dispose(); super.paintComponent(g)
        }
    }

    private class FilterChip(text: String, selected: Boolean, name: String, action: () -> Unit) : JToggleButton(text, selected) {
        init {
            this.name = name
            isOpaque = false; isContentAreaFilled = false; isBorderPainted = false; isFocusPainted = false
            font = WorkbenchStyles.font(9.5f); border = WorkbenchMetrics.inset(4, 7)
            toolTipText = text; getAccessibleContext().accessibleName = text
            addActionListener { action() }
        }
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(9.5f) }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = if (isSelected) WorkbenchStyles.accent else WorkbenchStyles.card
            copy.fillRoundRect(0, 0, width, height, WorkbenchMetrics.px(10), WorkbenchMetrics.px(10))
            if (isFocusOwner) {
                copy.color = WorkbenchStyles.accent; copy.stroke = BasicStroke(WorkbenchMetrics.px(1.3f))
                copy.drawRoundRect(1, 1, width - 3, height - 3, WorkbenchMetrics.px(10), WorkbenchMetrics.px(10))
            }
            foreground = if (isSelected) WorkbenchStyles.onAccent else WorkbenchStyles.muted
            copy.dispose(); super.paintComponent(g)
        }
    }
}

/** 问题详情：位置、描述、证据、建议、修复预览与复验建议。 */
class FindingDetailPanel @JvmOverloads constructor(private val back: () -> Unit, private val jump: (FindingRow) -> Unit,
                         private val copy: (FindingRow) -> Unit, private val addContext: (FindingRow) -> Unit,
                         private val explain: (FindingRow) -> Unit = {}, private val source: (FindingRow) -> Unit = {},
                         private val applyFix: (FindingRow) -> Unit = {},
                         private val symbol: (FindingRow, String) -> Unit = { _, _ -> }) :
    WorkbenchPage("check-detail", "quallens.check-detail-scroll") {
    private var row: FindingRow? = null

    fun show(next: FindingRow, task: QualityTask?) {
        row = next
        val finding = next.finding
        val severity = finding.get("severity")?.asString
        val confidence = WorkbenchKit.percent(finding.get("confidence")?.asDouble ?: 0.0)
        val compliance = finding.getAsJsonObject("compliance")
        val runId = task?.result?.get("runId")?.asString
        val content = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.breadcrumb(if (compliance != null) WorkbenchKit.text("上架审核", "AppGallery review") else WorkbenchKit.text("检查代码", "Check code"),
                WorkbenchKit.shortId(runId), next.id))
            add(WorkbenchKit.gap(6))
            add(findingHeading(WorkbenchText.finding(finding, "message"), severity, 12.5f, true, 4,
                WorkbenchKit.horizontal(
                    WorkbenchKit.tag(WorkbenchKit.severity(severity), WorkbenchKit.severityColor(severity)),
                    WorkbenchKit.tag(WorkbenchKit.category(next.category), WorkbenchStyles.muted))))
            add(WorkbenchKit.gap(10))
            add(section(WorkbenchKit.text("位置", "Location"), code(next.location)))
            val details = task?.result?.getAsJsonObject("data")?.getAsJsonObject("ruleDetails")
                ?.getAsJsonObject(finding.get("ruleId")?.asString.orEmpty())
            add(section(WorkbenchKit.text("规则依据与适用", "Rule basis and applicability"), basis(finding, next, details)))
            add(section(WorkbenchKit.text("源码证据", "Source evidence"), evidence(finding)))
            compliance?.let { c ->
                add(section(WorkbenchKit.text("审核条款与来源", "Review source"), paragraph(
                    "${c.get("ruleId").asString} · ${c.get("clause").asString} · ${c.get("detector").asString}\n" +
                        "${c.get("sourceUrl").asString}\n${c.get("sourceSection").asString}\n${c.get("evidenceBoundary").asString}" +
                        if (c.get("detector").asString == "ai") "\nAI 辅助（需人工复核）" else "")))
            }
            add(section(WorkbenchKit.text("怎么改", "How to fix"), paragraph(WorkbenchText.finding(finding, "suggestion"))))
            fixPreview(finding)?.let { add(section(WorkbenchKit.text("安全修复差异", "Safe fix diff"), it)) }
            add(section(WorkbenchKit.text("改完怎么确认", "How to confirm"), paragraph(if (compliance != null) WorkbenchKit.text(
                "更新工程或材料后重新执行上架审核，再以真机和 AGC 实际信息完成对应人工检查点。",
                "Rerun the review after updating inputs, then verify manual checks on device and in AGC.")
                else WorkbenchKit.text(
                "修改后重新检查当前文件，确认规则不再命中；同时检查相关页面与列表交互。",
                "Recheck the current file and confirm the rule no longer matches; also check the related page and list interactions."))))
            add(WorkbenchKit.divider())
            add(WorkbenchKit.gap(9))
            val safeFix = finding.get("fixCapability")?.asString == "safe-local" && finding.getAsJsonObject("fixPlan") != null
            if (safeFix) {
                add(WorkbenchKit.primary(WorkbenchKit.text("预览安全修复", "Preview safe fix"), "check-circle",
                    "quallens.check-apply-fix") { applyFix(next) })
                add(WorkbenchKit.gap(6))
            }
            add(WorkbenchKit.horizontal(
                WorkbenchKit.primary(WorkbenchKit.text("在代码中打开", "Open in editor"), "file-code", "quallens.check-jump") { jump(next) },
                WorkbenchKit.ghost(WorkbenchKit.text("复制建议", "Copy suggestion"), "copy", "quallens.check-copy") { copy(next) },
                WorkbenchKit.soft(WorkbenchKit.text("加入输入区引用", "Add to input"), "paperclip", "quallens.check-add-context") { addContext(next) },
                WorkbenchKit.soft(WorkbenchKit.text("用 AI 解释", "Explain with AI"), "spark", "quallens.check-explain") { explain(next) }))
            add(WorkbenchKit.gap(4))
            // 符号导航：由 DevEco MCP 返回定义/引用/调用方；当前源码变化时由控制器拒绝。
            add(WorkbenchKit.horizontal(
                WorkbenchKit.soft(WorkbenchKit.text("定义", "Definition"), "file-code", "quallens.symbol-definition") { symbol(next, "definition") },
                WorkbenchKit.soft(WorkbenchKit.text("引用", "References"), "search", "quallens.symbol-references") { symbol(next, "references") },
                WorkbenchKit.soft(WorkbenchKit.text("调用方", "Callers"), "chevron", "quallens.symbol-callers") { symbol(next, "callHierarchy") }))
            add(WorkbenchKit.gap(6))
            add(WorkbenchKit.disclosure(WorkbenchKit.text("技术详情", "Technical details"),
                WorkbenchKit.text("规则与问题编号", "Rule and finding ID"), "quallens.check-technical",
                WorkbenchKit.vertical(
                    WorkbenchKit.label(WorkbenchKit.text("规则", "Rule") + " · " + finding.get("ruleId")?.asString.orEmpty(), 9f, false, WorkbenchStyles.tertiary),
                    WorkbenchKit.label(WorkbenchKit.text("判断把握", "Confidence") + " · $confidence%", 9f, false, WorkbenchStyles.tertiary),
                    WorkbenchKit.label(WorkbenchKit.text("问题编号", "Finding ID") + " · ${next.id}", 9f, false, WorkbenchStyles.tertiary))))
        }
        fill(content)
    }

    private fun section(title: String, body: JComponent) = WorkbenchKit.vertical().apply {
        add(WorkbenchKit.label(title, 10.5f, true, WorkbenchStyles.text))
        add(WorkbenchKit.gap(4))
        add(body)
        add(WorkbenchKit.gap(10))
    }

    /** 规则依据不重复问题文案：展示规则ID、技能章节、适用版本与处置方式，并可读取原文。 */
    private fun basis(finding: JsonObject, row: FindingRow, details: JsonObject?): JComponent {
        val ruleSource = finding.getAsJsonObject("ruleSource")
        val skill = ruleSource?.get("skill")?.asString
        val path = ruleSource?.get("path")?.asString
        val section = ruleSource?.get("section")?.asString
        val safe = finding.get("fixCapability")?.asString == "safe-local"
        return WorkbenchKit.vertical().apply {
            add(paragraph(WorkbenchKit.text("规则", "Rule") + " · " + finding.get("ruleId")?.asString.orEmpty()))
            if (!skill.isNullOrBlank()) add(paragraph(WorkbenchKit.text("来源", "Source") + " · " + skill +
                (if (section.isNullOrBlank()) "" else " · " + section)))
            add(paragraph(WorkbenchKit.text("适用版本", "Applies to") + " · " +
                finding.get("applicableVersions")?.asString.orEmpty()))
            if (details != null) {
                for ((name, label) in listOf(
                    "phase" to WorkbenchKit.text("求值阶段", "Evaluation phase"),
                    "example" to WorkbenchKit.text("命中示例", "Matching example"),
                    "nearMiss" to WorkbenchKit.text("不命中示例", "Non-matching example"),
                    "boundary" to WorkbenchKit.text("判定边界", "Detection boundary")
                )) {
                    val value = WorkbenchText.finding(details, name)
                    if (value.isNotBlank()) add(paragraph("$label · $value").apply { this.name = "quallens.rule-detail-$name" })
                }
            }
            add(paragraph(WorkbenchKit.text("处置方式", "Handling") + " · " + if (safe)
                WorkbenchKit.text("可安全修复（先预览再应用）", "Safe local fix (preview before applying)")
            else WorkbenchKit.text("人工处置", "Manual handling")))
            if (!skill.isNullOrBlank() && !path.isNullOrBlank()) {
                add(WorkbenchKit.gap(6))
                add(WorkbenchKit.smallGhost(WorkbenchKit.text("查看依据原文", "Open rule source"), "file-code",
                    "quallens.check-rule-source") { source(row) })
            }
        }
    }

    private fun paragraph(value: String) = QualityText(value, 10.5f).apply { foreground = WorkbenchStyles.muted }

    private fun code(value: String) = object : JPanel(BorderLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = WorkbenchStyles.card
            copy.fillRoundRect(0, 0, width, height, WorkbenchMetrics.px(12), WorkbenchMetrics.px(12))
            copy.dispose(); super.paintComponent(g)
        }
    }.apply {
        isOpaque = false; border = WorkbenchMetrics.inset(8, 9)
        add(QualityText(value, 9.5f).apply {
            font = Font(Font.MONOSPACED, Font.PLAIN, WorkbenchStyles.font(9.5f).size)
            foreground = WorkbenchStyles.muted
        }, BorderLayout.CENTER)
    }

    private fun evidence(finding: JsonObject): JComponent {
        val values = finding.getAsJsonArray("evidence")?.map { it.asString }.orEmpty()
        if (values.isEmpty()) return paragraph(WorkbenchKit.text("报告未提供单独证据行。", "No separate evidence rows."))
        return WorkbenchKit.vertical().apply {
            values.forEach { value ->
                val split = value.split(" · ", limit = 2)
                add(object : JPanel(BorderLayout(WorkbenchMetrics.px(6), 0)) {
                    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
                    override fun paintComponent(g: Graphics) {
                        val copy = g.create() as Graphics2D
                        copy.color = WorkbenchStyles.line; copy.fillRect(0, height - 1, width, 1); copy.dispose()
                        super.paintComponent(g)
                    }
                }.apply {
                    isOpaque = false; border = WorkbenchMetrics.inset(5, 0)
                    add(JLabel(WorkbenchIcons.get("file-code", 11, WorkbenchStyles.tertiary)), BorderLayout.WEST)
                    add(WorkbenchKit.label(split.first(), 9.5f, false, WorkbenchStyles.text), BorderLayout.CENTER)
                    if (split.size > 1) add(JLabel(split[1]).apply {
                        font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
                    }, BorderLayout.EAST)
                })
            }
        }
    }

    private fun fixPreview(finding: JsonObject): JComponent? {
        val plan = finding.getAsJsonObject("fixPlan") ?: return null
        val edits = plan.getAsJsonArray("edits") ?: return null
        if (edits.size() == 0) return null
        return object : JPanel(BorderLayout()) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                copy.color = WorkbenchStyles.surface
                copy.fillRoundRect(0, 0, width, height, WorkbenchMetrics.px(12), WorkbenchMetrics.px(12))
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(0, 0, width - 1, height - 1, WorkbenchMetrics.px(12), WorkbenchMetrics.px(12))
                copy.dispose(); super.paintComponent(g)
            }
        }.apply {
            isOpaque = false
            add(WorkbenchKit.vertical().apply {
                add(WorkbenchKit.description(WorkbenchKit.text(
                    "− 删除 · + 新增。点击「预览安全修复」可比较完整文件。",
                    "− Removed · + Added. Open the safe fix preview to compare the full file.")))
                edits.forEachIndexed { index, item ->
                    val edit = item.asJsonObject
                    if (index > 0) add(WorkbenchKit.gap(4))
                    diffLines(edit.get("expectedText")?.asString.orEmpty(), false, index).forEach { add(it) }
                    diffLines(edit.get("newText")?.asString.orEmpty(), true, index).forEach { add(it) }
                }
            }, BorderLayout.CENTER)
        }
    }

    private fun diffLines(value: String, added: Boolean, index: Int): List<JComponent> =
        if (value.isEmpty()) emptyList() else value.lines().mapIndexed { lineIndex, line ->
            val prefix = if (added) "+" else "-"
            val kind = if (added) "added" else "removed"
            object : JPanel(BorderLayout()) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
                override fun getMinimumSize() = Dimension(0, preferredSize.height)
            }.apply {
                isOpaque = true; border = WorkbenchMetrics.inset(3, 8)
                background = if (added) WorkbenchTokens.diffAdded else WorkbenchTokens.diffRemoved
                add(object : QualityText("$prefix $line", 11f) {
                    override fun updateUI() {
                        super.updateUI()
                        font = Font(Font.MONOSPACED, Font.PLAIN, WorkbenchStyles.font(11f).size)
                    }
                }.apply {
                    name = "quallens.check-diff-$kind-$index-$lineIndex"
                    isFocusable = true
                    foreground = if (added) WorkbenchStyles.success else WorkbenchStyles.danger
                    accessibleContext.accessibleName = if (added) WorkbenchKit.text("新增代码", "Added code")
                    else WorkbenchKit.text("删除代码", "Removed code")
                }, BorderLayout.CENTER)
            }
        }
}
