package io.quallens.ui

import com.google.gson.JsonObject
import io.quallens.service.QualityTask
import com.intellij.util.ui.JBUI
import java.awt.*
import java.time.Instant
import javax.swing.*

/**
 * How long to wait before the next stream paint, from the previous paint's cost.
 * Doubling the cost keeps a heavy answer from queueing renders back to back; the
 * floor keeps cheap chunks responsive and the ceiling keeps a pause recoverable.
 */
object StreamPaintBudget {
    const val MIN_MS = 16L
    const val MAX_MS = 2_000L
    fun nextAllowed(renderMs: Long): Long = (renderMs * 2).coerceIn(MIN_MS, MAX_MS)
}

/** 当前轮状态指示：分析中为环形呼吸点，终态为小圆点。 */
private class StatusOrb : JComponent() {
    var running = false
    var tone: Color = WorkbenchStyles.accent
    init { isOpaque = false; name = "quallens.conversation-orb" }
    override fun getPreferredSize() = JBUI.size(16, 16)
    override fun getMinimumSize() = preferredSize
    override fun getMaximumSize() = preferredSize
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        if (running) {
            val size = WorkbenchMetrics.px(16)
            copy.color = Color(tone.red, tone.green, tone.blue, 64)
            copy.fillOval(0, 0, size, size)
            copy.color = tone
            copy.stroke = BasicStroke(WorkbenchMetrics.px(1.5f))
            copy.drawOval(1, 1, size - 3, size - 3)
            val dot = WorkbenchMetrics.px(6)
            copy.fillOval((width - dot) / 2, (height - dot) / 2, dot, dot)
        } else {
            val dot = WorkbenchMetrics.px(6)
            copy.color = tone
            copy.fillOval(WorkbenchMetrics.px(1), (height - dot) / 2, dot, dot)
        }
        copy.dispose()
    }
}


/** Bounded conversation history shares the result viewport; tool observations remain expandable. */
class ConversationPanel(private val retry: () -> Unit = {}, private val openModelSettings: () -> Unit = {},
                        private val previewDesign: (JsonObject) -> Unit = {},
                        private val continueDesign: (String, String, String) -> Unit = { _, _, _ -> },
                        private val exportDesign: (JsonObject) -> Unit = {},
                        private val openNativeComponent: (JsonObject, String, List<String>) -> Unit = { _, _, _ -> },
                        private val reviewDesignContract: (JsonObject) -> Unit = {}) :
    JPanel(BorderLayout(0, WorkbenchMetrics.px(12))) {
    private val history = JPanel().apply {
        name = "quallens.conversation-history"; isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
    }
    private val response = WorkbenchHtmlPane().apply {
        name = "quallens.conversation-answer"; isOpaque = false; isEditable = false
        border = WorkbenchMetrics.inset(0, 0, 8, 0)
    }
    private val designGallery = WorkbenchKit.vertical().apply { name = "quallens.conversation-designs"; isVisible = false }
    private val observations = WorkbenchHtmlPane().apply { name = "quallens.conversation-tools"; isOpaque = false; isEditable = false }
    private val context = WorkbenchHtmlPane().apply { name = "quallens.conversation-context"; isOpaque = false }
    private val status = JLabel("").apply {
        name = "quallens.conversation-status"; foreground = WorkbenchStyles.tertiary
        font = WorkbenchStyles.font(-1.5f)
    }
    private val statusOrb = StatusOrb().apply { isVisible = false }
    private val statusChip = WorkbenchBadge("", WorkbenchStyles.selection, WorkbenchStyles.line, WorkbenchStyles.accent, 6, 7, 2, true).apply {
        name = "quallens.conversation-status-chip"; isVisible = false
    }
    private val latest = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchText.text("回到最新", "Jump to latest"), "quallens.conversation-latest") {
        followLatest = true; scrollToLatest()
    }).apply { isVisible = false; font = WorkbenchStyles.font(10.5f) }
    private val statusLeft = JPanel(FlowLayout(FlowLayout.LEFT, WorkbenchMetrics.px(6), 0)).apply {
        isOpaque = false; add(statusOrb); add(status); add(statusChip)
    }
    private val statusRow = object : JPanel(BorderLayout(WorkbenchMetrics.px(8), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        name = "quallens.conversation-status-row"; isOpaque = false
        border = WorkbenchMetrics.inset(0, 0, 8, 0)
        add(statusLeft, BorderLayout.CENTER); add(latest, BorderLayout.EAST)
    }
    private val leadLabel = JLabel("").apply { foreground = WorkbenchStyles.text; font = WorkbenchStyles.font(0.5f) }
    private val typingDots = WorkbenchTypingDots()
    private val analysisLead = JPanel(FlowLayout(FlowLayout.LEFT, WorkbenchMetrics.px(6), 0)).apply {
        name = "quallens.conversation-lead"; isOpaque = false; isVisible = false
        border = WorkbenchMetrics.inset(0, 0, 8, 0)
        add(leadLabel); add(typingDots)
    }
    private val progressLine = WorkbenchProgressLine().apply {
        border = WorkbenchMetrics.inset(0, 0, 9, 0); isVisible = false
    }
    private val designStages = WorkbenchKit.vertical().apply {
        name = "quallens.design-execution-stages"; isVisible = false
    }
    private val errorNotice = WorkbenchStyles.notice("", "", WorkbenchStyles.danger).apply {
        name = "quallens.conversation-error"; isVisible = false
    }
    private var errorCallback: (() -> Unit)? = null
    private val errorAction = WorkbenchStyles.primary(WorkbenchStyles.button(
        "", "quallens.conversation-error-action") { errorCallback?.invoke() }).apply {
        isVisible = false; font = WorkbenchStyles.font(10.5f)
    }
    private val errorActions = JPanel(WrapLayout()).apply {
        isOpaque = false; (layout as FlowLayout).hgap = 0; add(errorAction)
    }
    private val errorBox = object : JPanel(BorderLayout(0, WorkbenchMetrics.px(6))) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; isVisible = false
        border = WorkbenchMetrics.inset(0, 0, 8, 0)
        add(errorNotice, BorderLayout.NORTH); add(errorActions, BorderLayout.SOUTH)
    }
    private val toggle = WorkbenchStyles.quiet(WorkbenchStyles.button("", "quallens.conversation-expand") {
        expanded = !expanded; renderTools()
    }).apply {
        foreground = WorkbenchStyles.muted; font = WorkbenchStyles.font(-1.5f)
        border = WorkbenchMetrics.inset(4, 6, 4, 6); iconTextGap = WorkbenchMetrics.px(5)
    }
    private val stepBadge = WorkbenchBadge("", WorkbenchStyles.card, WorkbenchStyles.line, WorkbenchStyles.tertiary, 5, 6, 1, false).apply {
        isVisible = false
    }
    private val toolFoot = object : JPanel(BorderLayout(WorkbenchMetrics.px(6), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            g.color = WorkbenchStyles.line
            g.fillRect(0, 0, width, WorkbenchMetrics.hairline)
            super.paintComponent(g)
        }
    }.apply {
        isOpaque = false; border = WorkbenchMetrics.inset(8, 0, 2, 0)
        add(JPanel(FlowLayout(FlowLayout.LEFT, WorkbenchMetrics.px(2), 0)).apply {
            isOpaque = false; add(toggle); add(stepBadge)
        }, BorderLayout.CENTER)
    }
    private val toolContent = JPanel(BorderLayout(0, WorkbenchMetrics.px(10))).apply {
        isOpaque = false; isVisible = false
        add(context, BorderLayout.NORTH); add(observations, BorderLayout.CENTER)
    }
    private val technical = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchText.text("技术明细", "Technical details"), "quallens.design-technical") {
        showTechnical = !showTechnical; renderTools()
    })
    private val designLog = WorkbenchHtmlPane().apply { isOpaque = false; isEditable = false }
    private val logHeader = WorkbenchKit.vertical().apply { add(designLog); add(technical) }
    private val toolBox = JPanel(BorderLayout(0, WorkbenchMetrics.px(6))).apply {
        name = "quallens.conversation-tools-box"; isOpaque = false; isVisible = false
        add(toolFoot, BorderLayout.NORTH); add(toolContent, BorderLayout.CENTER)
    }
    private var turnCardMode = false
    private val turnSurface = object : JPanel() {
        override fun paintComponent(g: Graphics) {
            if (turnCardMode) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                val arc = WorkbenchMetrics.radiusCard
                copy.color = WorkbenchStyles.card
                copy.fillRoundRect(0, 0, width, height, arc, arc)
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
                copy.dispose()
            }
            super.paintComponent(g)
        }
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        name = "quallens.conversation-turn"; isOpaque = false
        layout = BoxLayout(this, BoxLayout.Y_AXIS)
        add(statusRow); add(analysisLead); add(progressLine); add(designStages); add(errorBox)
        add(response); add(designGallery); add(toolBox)
        components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        isVisible = false
    }
    private val answerSurface = JPanel(BorderLayout()).apply {
        name = "quallens.conversation-answer-surface"; layout = BorderLayout()
        isOpaque = false; add(turnSurface, BorderLayout.CENTER)
    }
    private var expanded = false
    private var current: QualityTask? = null
    private var report: JsonObject? = null
    private var designRun = false
    private var showTechnical = false
    private var showDesignScope = false
    private var showDesignMore = false
    private var selectedDesignPage: String? = null
    private var eventCount = -1L
    private var streamCount = -1L
    private var renderedStream = 0
    /** Earliest millisecond at which the next stream paint may start. */
    private var nextStreamAt = 0L
    /** One pending stream paint; a newer chunk replaces its deadline instead of queueing. */
    private var streamTimer: Timer? = null
    private var currentStatus = ""
    private var toolText = ""
    private var stepCount = 0
    private var elapsed: Long? = null
    private var followLatest = true
    private var viewport: JViewport? = null

    init {
        name = "quallens.conversation"; isOpaque = false
        add(history, BorderLayout.NORTH)
        add(answerSurface, BorderLayout.CENTER)
    }

    fun update(task: QualityTask?, force: Boolean = false) {
        val interaction = task?.interaction
        val revision = interaction?.revision ?: 0L
        val streamRevision = interaction?.streamRevision ?: 0L
        if (task?.status !in setOf("queued", "running")) { streamTimer?.stop(); streamTimer = null }
        if (!force && task === current && task?.result === report && revision == eventCount &&
            task?.status == currentStatus && streamRevision == streamCount) return
        installViewportTracking()
        val shouldFollow = followLatest
        // 只有流式增量变化时按渲染成本合并刷新，避免每个分片重建整页 HTML。
        val streamOnly = !force && task === current && task?.result == null && revision == eventCount && task?.status == currentStatus
        val stream = interaction?.streamSnapshot().orEmpty()
        if (streamOnly && stream.length != renderedStream && System.nanoTime() / 1_000_000 < nextStreamAt) {
            // 上一次渲染越慢，下一次允许得越晚（耗时 × 2，16–2000ms）；
            // 定时器保证流暂停时也会补上最后一帧，而不是等下一个分片。
            scheduleStream(task)
            return
        }
        val renderStartedAt = System.nanoTime()
        if (task !== current) {
            expanded = false
            showTechnical = false
            showDesignScope = false
            showDesignMore = false
            selectedDesignPage = null
        }
        current = task; report = task?.result; eventCount = revision; streamCount = streamRevision; currentStatus = task?.status ?: ""
        val data = report?.getAsJsonObject("data") ?: task?.conversation
        designRun = data?.get("design")?.isJsonObject == true || data?.getAsJsonArray("designs")?.size()?.let { it > 0 } == true
        val messages = data?.getAsJsonArray("history")
        if (!streamOnly) renderHistory(messages, data)
        if (!streamOnly) renderDesigns(data)
        context.text = conversationHtml(contextDetails(data))
        val running = currentStatus in setOf("queued", "running")
        val rawAnswer = data?.get("answer")?.asString?.takeIf { it.isNotEmpty() }
            ?: stream.takeIf { it.isNotEmpty() && running }
        val fallback = when {
            running -> null
            currentStatus == "completed" -> WorkbenchText.text("本轮未形成回答。可补充证据或重新执行。", "No answer in this turn. Add evidence or retry.")
            else -> null
        }
        val answer = rawAnswer ?: fallback
        response.isVisible = answer != null && !designGallery.isVisible && !(designRun && running)
        if (response.isVisible && answer != null) response.text = conversationHtml(TaskCommand.markdown(clipped(answer)))
        leadLabel.text = if (currentStatus == "queued") WorkbenchText.text("等待分析问题…", "Waiting to analyze…")
            else WorkbenchText.text("正在分析你的问题…", "Analyzing your question…")
        analysisLead.isVisible = running && !designRun && rawAnswer == null
        typingDots.setActive(analysisLead.isVisible)
        progressLine.isVisible = running && !designRun
        progressLine.setActive(progressLine.isVisible)
        if (!streamOnly) renderDesignStages(if (running && designRun) task else null)
        val steps = report?.getAsJsonObject("data")?.getAsJsonArray("steps")
        toolText = steps?.joinToString("\n\n") {
            val step = it.asJsonObject
            "${step.get("id").asString} · ${step.get("tool").asString} · ${step.get("status").asString}\n${step.get("observation").asString}"
        } ?: task?.agentEvents?.joinToString("\n\n") { it.get("text")?.asString ?: "" } ?: ""
        stepCount = steps?.size() ?: task?.agentEvents?.size ?: 0
        elapsed = runCatching {
            val start = Instant.parse(report?.get("startedAt")?.asString)
            val end = Instant.parse(report?.get("finishedAt")?.asString)
            java.time.Duration.between(start, end).seconds.coerceAtLeast(0)
        }.getOrNull()
        renderStatus()
        renderError(task?.message)
        renderedStream = stream.length
        renderTools()
        revalidate()
        if (shouldFollow) SwingUtilities.invokeLater { scrollToLatest() }
        // 自适应节流：用本次真实渲染耗时决定下一次最早提交时间。
        val renderMs = (System.nanoTime() - renderStartedAt) / 1_000_000
        nextStreamAt = System.nanoTime() / 1_000_000 + StreamPaintBudget.nextAllowed(renderMs)
    }

    /** Paint the latest chunk once the measured budget allows it. */
    private fun scheduleStream(task: QualityTask?) {
        streamTimer?.stop()
        val delay = (nextStreamAt - System.nanoTime() / 1_000_000).coerceAtLeast(8).toInt()
        streamTimer = Timer(delay) { event ->
            (event.source as? Timer)?.stop()
            streamTimer = null
            if (current === task && task?.status in setOf("queued", "running")) update(task, false)
        }.apply { isRepeats = false; start() }
    }

    override fun removeNotify() {
        streamTimer?.stop()
        streamTimer = null
        progressLine.setActive(false)
        typingDots.setActive(false)
        super.removeNotify()
    }

    private fun renderHistory(messages: com.google.gson.JsonArray?, data: JsonObject?) {
        history.removeAll()
        val all = messages?.toList().orEmpty()
        if (all.size > 12) history.add(WorkbenchStyles.note(WorkbenchText.text(
            "已隐藏较早的 ${all.size - 12} 条消息", "${all.size - 12} earlier messages are hidden")))
        all.takeLast(12).forEach { entry ->
            val message = entry.asJsonObject
            history.add(messageView(message.get("content")?.asString ?: "", message.get("role")?.asString == "user"))
            history.add(Box.createVerticalStrut(WorkbenchMetrics.px(12)))
        }
        val prompt = data?.get("prompt")?.asString.orEmpty()
        if (prompt.isNotBlank()) history.add(messageView(prompt, true))
    }

    private fun renderDesignStages(task: QualityTask?) {
        designStages.removeAll()
        designStages.isVisible = task != null
        if (task == null) return
        val stages = listOf(
            "parse" to WorkbenchText.text("解析需求", "Understand the brief"),
            "design" to WorkbenchText.text("设计页面", "Design the pages"),
            "render" to WorkbenchText.text("渲染预览", "Render the preview"),
            "check" to WorkbenchText.text("检查产物", "Check the files")
        )
        val phase = task.agentEvents.lastOrNull { it.has("designPhase") }?.get("designPhase")?.asString
        val active = stages.indexOfFirst { it.first == phase }
        stages.forEachIndexed { index, (id, label) ->
            val note = when {
                index < active -> WorkbenchText.text("已完成", "Done")
                index == active -> WorkbenchText.text("进行中", "In progress")
                else -> WorkbenchText.text("等待", "Waiting")
            }
            designStages.add(WorkbenchKit.label("${index + 1}  $label · $note", 11f, index == active,
                if (index == active) WorkbenchStyles.accent else WorkbenchStyles.muted).apply { name = "quallens.design-stage-$id" })
        }
        designStages.add(WorkbenchKit.gap(10))
    }

    private fun designAction(text: String, icon: String? = null, id: String, primary: Boolean = false,
                             outline: Boolean = false, action: () -> Unit): JButton =
        WorkbenchStyles.button(text, id, action).apply {
            if (icon != null) this.icon = WorkbenchIcons.get(icon, 12,
                if (primary) WorkbenchStyles.onAccent else WorkbenchStyles.muted)
            iconTextGap = WorkbenchMetrics.px(4); font = WorkbenchStyles.font(-1.5f, primary)
            border = WorkbenchMetrics.inset(5, 8)
            if (primary) {
                putClientProperty("quallens.primary", true); putClientProperty("quallens.idle-primary", true)
                foreground = WorkbenchStyles.onAccent
            } else if (outline) {
                putClientProperty("quallens.outline", true); foreground = WorkbenchStyles.muted
            } else {
                putClientProperty("quallens.ghost", true); foreground = WorkbenchStyles.muted
            }
        }

    private fun renderDesigns(data: JsonObject?) {
        designGallery.removeAll()
        val design = data?.getAsJsonArray("designs")?.lastOrNull()?.asJsonObject
        designGallery.isVisible = design != null
        if (design == null) return
        val designId = design.get("designId")?.asString
        val version = design.get("version")?.asInt ?: 1
        val key = designId ?: version.toString()
        val title = design.get("title")?.asString ?: WorkbenchText.text("UI 设计", "UI design")
        val html = design.getAsJsonObject("htmlArtifact")
        val doc = design.getAsJsonObject("docArtifact")
        val previous = design.getAsJsonObject("previousPreview")
        val markdown = design.getAsJsonObject("markdownArtifact")
        val spec = design.getAsJsonObject("specArtifact")
        val contract = design.getAsJsonObject("contractArtifact")
        val pages = design.getAsJsonArray("pages")?.mapNotNull { entry ->
            val page = entry.asJsonObject
            val id = page.get("id")?.asString ?: return@mapNotNull null
            val label = page.get("title")?.asString ?: return@mapNotNull null
            DesignPageChoice(id, label, page.getAsJsonArray("componentHints")?.map { it.asString }.orEmpty())
        }.orEmpty()
        val pending = design.getAsJsonArray("compliance")?.count {
            it.asJsonObject.get("status")?.asString == "needs-device-verification"
        } ?: 0
        val gaps = design.getAsJsonArray("compliance")?.count { it.asJsonObject.get("status")?.asString == "gap" } ?: 0
        val state = when {
            currentStatus == "incomplete" || gaps > 0 -> WorkbenchText.text("设计稿已生成 · 有待修正项", "Design generated · changes needed")
            pending > 0 -> WorkbenchText.text("设计稿已生成 · 待设备验证", "Design generated · device verification pending")
            else -> WorkbenchText.text("设计稿已生成", "Design generated")
        }
        fun flow() = object : JPanel(WrapLayout().apply { hgap = WorkbenchMetrics.px(4); vgap = WorkbenchMetrics.px(5) }) {
            init { isOpaque = false; alignmentX = 0f }
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }
        val picker = JComboBox(pages.toTypedArray()).apply {
            name = "quallens.design-pages-$key"
            accessibleContext.accessibleName = WorkbenchText.text("选择要修改的页面", "Choose a page to revise")
            font = WorkbenchStyles.font(-1.5f)
            prototypeDisplayValue = DesignPageChoice("", WorkbenchText.text("选择页面", "Select page"), emptyList())
            pages.firstOrNull { it.id == selectedDesignPage }?.let { selectedItem = it }
            addActionListener { selectedDesignPage = (selectedItem as? DesignPageChoice)?.id }
        }
        val nativeChoice = contract != null && pages.size > 1 && pages.any { it.components.isNotEmpty() }
        val choice = flow().apply {
            name = "quallens.design-scope-$key"; isVisible = pages.size > 1 && (showDesignScope || showDesignMore && nativeChoice)
        }
        val more = flow().apply { name = "quallens.design-more-actions-$key"; isVisible = showDesignMore }
        fun revise() {
            val selected = picker.selectedItem as? DesignPageChoice ?: return
            if (designId != null) continueDesign(designId, selected.id, selected.title)
        }
        fun export(reference: JsonObject) {
            exportDesign(reference.deepCopy().apply { addProperty("designVersion", version) })
        }
        val actions = flow().apply {
            if (html != null) add(designAction(WorkbenchText.text("打开预览", "Open preview"), "eye",
                "quallens.design-preview-$key", primary = true) { previewDesign(html) })
            if (pages.isNotEmpty() && designId != null) add(designAction(WorkbenchText.text("修改设计", "Revise design"), "pen",
                "quallens.design-continue-$key", outline = true) {
                if (pages.size == 1) revise()
                else {
                    showDesignScope = !showDesignScope; choice.isVisible = showDesignScope || showDesignMore && nativeChoice
                    choice.parent.revalidate(); if (choice.isVisible) picker.requestFocusInWindow()
                }
            })
            add(designAction(WorkbenchText.text("更多", "More"), "chevron", "quallens.design-more-$key") {
                showDesignMore = !showDesignMore; more.isVisible = showDesignMore
                choice.isVisible = pages.size > 1 && (showDesignScope || showDesignMore && nativeChoice)
                more.parent.revalidate(); more.parent.repaint()
            })
        }
        if (pages.size > 1) {
            choice.add(picker)
            choice.add(designAction(WorkbenchText.text("修改此页", "Revise this page"), id = "quallens.design-revise-page-$key") { revise() })
        }
        if (doc != null) more.add(designAction(WorkbenchText.text("说明文档", "Spec doc"), "eye", "quallens.design-doc-$key") { previewDesign(doc) })
        if (previous != null) more.add(designAction(WorkbenchText.text("对照前版", "Compare previous"), "eye", "quallens.design-before-$key") { previewDesign(previous) })
        if (html != null) more.add(designAction(WorkbenchText.text("导出预览", "Export preview"), "download", "quallens.design-export-$key") { export(html) })
        if (markdown != null) more.add(designAction(WorkbenchText.text("导出说明", "Export Markdown"), "download", "quallens.design-export-md-$key") { export(markdown) })
        if (spec != null) more.add(designAction(WorkbenchText.text("导出规范", "Export spec"), "download", "quallens.design-export-spec-$key") { export(spec) })
        if (contract != null) {
            more.add(designAction(WorkbenchText.text("按此设计审阅", "Review this design"), "scan", "quallens.design-review-$key") {
                reviewDesignContract(contract)
            })
            if (pages.any { it.components.isNotEmpty() }) {
                val generate = designAction(WorkbenchText.text("生成原生组件", "Generate native component"),
                    "spark", "quallens.design-component-$key") {
                    (picker.selectedItem as? DesignPageChoice)?.takeIf { it.components.isNotEmpty() }
                        ?.let { openNativeComponent(contract, it.title, it.components) }
                }
                fun update() { generate.isEnabled = (picker.selectedItem as? DesignPageChoice)?.components?.isNotEmpty() == true }
                picker.addActionListener { update() }; update(); more.add(generate)
            }
        }
        val content = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.description(state))
            add(WorkbenchKit.gap(4))
            add(WorkbenchKit.label(title, 14f, true).apply { name = "quallens.design-title" })
            val devices = designDeviceSummary(design.getAsJsonObject("options"))
            add(WorkbenchKit.description(listOfNotNull(
                WorkbenchText.text("第 $version 版", "Version $version"), devices,
                WorkbenchText.text("${pages.size.coerceAtLeast(1)} 页", "${pages.size.coerceAtLeast(1)} page(s)")).joinToString(" · ")))
            pages.firstOrNull()?.let {
                val task = design.getAsJsonArray("pages").first().asJsonObject.get("primaryTask")?.asString.orEmpty()
                if (task.isNotBlank()) add(WorkbenchKit.description(task.take(160)))
            }
            add(WorkbenchKit.gap(4)); add(actions); add(choice); add(more)
        }
        val card = object : WorkbenchSurface(12, true) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            name = "quallens.design-card-$key"; layout = BorderLayout()
            background = WorkbenchStyles.card; border = WorkbenchMetrics.inset(12, 13)
            add(content, BorderLayout.CENTER)
        }
        designGallery.add(card); designGallery.add(WorkbenchKit.gap(8))
        designGallery.revalidate(); designGallery.repaint()
    }

    private data class DesignPageChoice(val id: String, val title: String, val components: List<String>) {
        override fun toString() = title
    }

    private fun designDeviceSummary(options: JsonObject?): String? {
        val values = options?.getAsJsonArray("devices")?.mapNotNull { element ->
            designOptionLabel(JsonObject().apply { addProperty("device", element.asString) }, "device")
        } ?: listOfNotNull(designOptionLabel(options, "device"))
        return values.takeIf { it.isNotEmpty() }?.joinToString(" + ")
    }

    private fun designOptionLabel(options: JsonObject?, key: String): String? {
        val value = options?.get(key)?.takeIf { it.isJsonPrimitive }?.asString ?: return null
        val labels = when (key) {
            "palette" -> mapOf("harmony" to ("鸿蒙蓝" to "Harmony blue"), "sea-blue" to ("海盐蓝" to "Sea blue"), "teal" to ("青黛" to "Teal"),
                "amber" to ("琥珀" to "Amber"), "coral" to ("珊瑚" to "Coral"), "jade" to ("翡翠" to "Jade"),
                "custom" to ("自定义" to "Custom"))
            "theme" -> mapOf("system" to ("跟随系统" to "System"), "light" to ("浅色" to "Light"),
                "dark" to ("深色" to "Dark"))
            "style" -> mapOf("native" to ("原生简洁" to "Native"), "spatial" to ("空间层次" to "Spatial"),
                "professional" to ("专业工具" to "Professional"), "immersive" to ("沉浸深色" to "Immersive"))
            "device" -> mapOf("phone" to ("手机" to "Phone"), "foldable" to ("折叠屏" to "Foldable"),
                "tablet" to ("平板" to "Tablet"), "pc" to ("电脑" to "PC"), "desktop" to ("桌面" to "PC"))
            "scope" -> mapOf("auto" to ("自动识别" to "Auto"), "single" to ("单页" to "Single"),
                "suite" to ("整套" to "Suite"))
            "pageType" -> mapOf("auto" to ("自动识别" to "Auto"), "home" to ("首页" to "Home"),
                "list" to ("列表" to "List"), "detail" to ("详情" to "Detail"), "form" to ("表单" to "Form"),
                "dashboard" to ("仪表盘" to "Dashboard"), "settings" to ("设置" to "Settings"),
                "onboarding" to ("引导" to "Onboarding"))
            else -> return null
        }
        val pair = labels[value] ?: return null
        return WorkbenchText.text(pair.first, pair.second)
    }

    private fun contextDetails(data: JsonObject?): String = buildString {
        val snapshot = current?.conversation
        if (snapshot != null) {
            val provider = snapshot.get("provider")?.takeIf { it.isJsonObject }?.asJsonObject
            val modelName = provider?.get("name")?.asString?.takeIf { it.isNotBlank() }
                ?: provider?.get("model")?.asString?.takeIf { it.isNotBlank() }
            append("<p><small>${TaskCommand.escape(modelName ?: "QualLens")} · ")
            append(TaskCommand.escape(providerLabel(provider)))
            append(" · ")
            append(WorkbenchText.text("配置版本 ", "Config revision "))
            append(snapshot.get("configRevision")?.asLong ?: 0); append("</small></p>")
            snapshot.getAsJsonArray("references")?.forEach { item ->
                val source = item.asJsonObject
                append("<p><code>${TaskCommand.escape(source.get("file").asString)} · ${source.get("contentHash").asString.take(12)}</code></p>")
            }
        }
        val memory = data?.get("memory")?.takeIf { it.isJsonObject }?.asJsonObject
        data?.get("design")?.takeIf { it.isJsonObject }?.asJsonObject?.getAsJsonObject("options")?.let { options ->
            append("<p><b>${WorkbenchText.text("UI 设计模式", "UI design mode")}</b> · ")
            append(TaskCommand.escape(listOf("palette" to WorkbenchText.text("配色", "Palette"),
                "theme" to WorkbenchText.text("主题", "Theme"), "style" to WorkbenchText.text("风格", "Style"),
                "device" to WorkbenchText.text("设备", "Device"), "pageType" to WorkbenchText.text("页面", "Page")).mapNotNull { (key, label) ->
                designOptionLabel(options, key)?.let { "$label $it" }
            }.joinToString(" · ")))
            append("</p>")
        }
        if (memory != null) {
            val budget = memory.getAsJsonObject("budget")
            append("<p>${WorkbenchText.text("本轮采用上下文", "Context used this turn")} · ${budget?.get("usedBytes")?.asInt ?: 0} / 16384 ")
            append(WorkbenchText.text("字节", "bytes"))
            append(" · ${WorkbenchText.text("版本", "Revision")} ${memory.get("configRevision")?.asLong ?: 0}</p>")
            val rules = memory.getAsJsonObject("rulesUsage")
            append("<p>${WorkbenchText.text("开发规则", "Development rules")} · ${rules?.get("usedBytes")?.asInt ?: 0} ")
            append(WorkbenchText.text("字节", "bytes")); append("</p>")
            memory.getAsJsonObject("projectFiles")?.getAsJsonArray("files")?.filter {
                it.asJsonObject.get("injected")?.asBoolean == true
            }?.take(8)?.forEach {
                append("<p><code>${TaskCommand.escape(it.asJsonObject.get("path")?.asString.orEmpty())}</code></p>")
            }
            memory.getAsJsonObject("learnings")?.getAsJsonObject("selection")?.getAsJsonArray("selected")?.take(6)?.forEach {
                append("<p>${WorkbenchText.text("经验来源", "Learning source")} · ${TaskCommand.escape(it.asJsonObject.get("runId")?.asString.orEmpty())}</p>")
            }
            memory.getAsJsonObject("evolution")?.getAsJsonArray("matches")?.take(16)?.forEach {
                val match = it.asJsonObject
                append("<p>${TaskCommand.escape(match.get("id")?.asString.orEmpty())} · ")
                append(if (match.get("selected")?.asBoolean == true) WorkbenchText.text("已采用", "Included")
                    else WorkbenchText.text("未采用", "Excluded"))
                append(" · ${TaskCommand.escape(match.get("reason")?.asString.orEmpty())}</p>")
            }
        }
        val gaps = listOf("missing", "errors").flatMap { key ->
            report?.getAsJsonArray(key)?.map { it.asString }.orEmpty()
        }.take(64)
        if (gaps.isNotEmpty()) {
            append("<h3>${WorkbenchText.text("仍需核对", "Still to verify")}</h3>")
            append(TaskCommand.markdown(gaps.joinToString("\n") { "- $it" })
                .removePrefix("<html><body>").removeSuffix("</body></html>"))
        }
        report?.get("inputHash")?.asString?.takeIf { it.isNotBlank() }?.let {
            append("<p>${WorkbenchText.text("输入身份", "Input identity")} · <code>${TaskCommand.escape(it.take(12))}</code></p>")
        }
    }

    private fun renderStatus() {
        statusRow.isVisible = !(designRun && designGallery.isVisible)
        if (current == null) {
            status.text = ""; latest.isVisible = false; statusOrb.isVisible = false
            statusChip.isVisible = false; turnSurface.isVisible = false
            setTurnCard(false)
            return
        }
        turnSurface.isVisible = true
        val provider = current?.conversation?.get("provider")?.takeIf { it.isJsonObject }?.asJsonObject
        val model = provider?.get("name")?.asString?.takeIf { it.isNotBlank() }
            ?: provider?.get("model")?.asString?.takeIf { it.isNotBlank() }
            ?: WorkbenchText.text("未配置模型", "No model configured")
        val state = when (currentStatus) {
            "queued" -> WorkbenchText.text("等待执行", "Queued")
            "running" -> if (designRun) WorkbenchText.text("生成设计中", "Design in progress") else WorkbenchText.text("正在分析", "Analyzing")
            "completed" -> if (designRun && !designGallery.isVisible) WorkbenchText.text("待补需求", "Needs details") else WorkbenchText.text("已完成", "Completed")
            "cancelled" -> if (designRun) WorkbenchText.text("设计已取消", "Design cancelled") else WorkbenchText.text("已停止", "Stopped")
            "failed" -> WorkbenchText.text("失败", "Failed")
            else -> WorkbenchText.text("结果不完整", "Incomplete")
        }
        val timing = elapsed?.let { seconds ->
            WorkbenchText.text("${seconds / 60} 分 ${seconds % 60} 秒", "${seconds / 60}m ${seconds % 60}s")
        }
        val full = listOfNotNull(model, state, timing).joinToString(" · ")
        val running = currentStatus in setOf("queued", "running")
        status.accessibleContext.accessibleName = full
        status.toolTipText = full
        statusOrb.isVisible = true
        if (running) {
            status.text = model
            status.font = WorkbenchStyles.font(-0.5f, true)
            status.foreground = WorkbenchStyles.text
            statusChip.update(state, WorkbenchStyles.selection, WorkbenchStyles.line, WorkbenchStyles.accent)
            statusChip.isVisible = true
            statusOrb.running = true; statusOrb.tone = WorkbenchStyles.accent; statusOrb.repaint()
        } else {
            status.text = full
            status.font = WorkbenchStyles.font(-1.5f)
            status.foreground = WorkbenchStyles.tertiary
            statusChip.isVisible = false
            statusOrb.running = false
            statusOrb.tone = when (currentStatus) {
                "completed" -> WorkbenchStyles.success
                "failed", "incomplete" -> WorkbenchStyles.danger
                else -> WorkbenchStyles.tertiary
            }
            statusOrb.repaint()
        }
        latest.isVisible = !followLatest && running
        setTurnCard(running)
    }

    private fun setTurnCard(card: Boolean) {
        if (turnCardMode == card) return
        turnCardMode = card
        turnSurface.border = if (card) WorkbenchMetrics.inset(12, 14, 8, 14) else WorkbenchMetrics.inset()
        turnSurface.revalidate(); turnSurface.repaint()
    }

    private fun renderError(message: String?) {
        val visible = currentStatus in setOf("failed", "incomplete") && (designRun && !designGallery.isVisible || !designRun && !message.isNullOrBlank())
        errorBox.isVisible = visible
        errorCallback = null
        if (!visible) return
        val detail = message.orEmpty()
        val modelIssue = listOf("模型", "MODEL", "model", "provider").any { detail.contains(it, true) }
        val designFailure = when {
            modelIssue -> WorkbenchText.text("未能连接所选模型，需求已保留。", "The selected model did not respond. Your brief is retained.")
            detail.contains("TOOL_ARGUMENTS") -> WorkbenchText.text("模型返回的页面参数未通过检查。可保留需求并重试生成。", "The generated page parameters did not pass validation. Retry with the same brief.")
            else -> WorkbenchText.text("未生成可打开的预览，需求已保留。", "No preview was available. Your brief is retained.")
        }
        errorNotice.update(
            if (designRun) WorkbenchText.text("设计生成未完成", "Design generation did not finish")
            else if (currentStatus == "incomplete") WorkbenchText.text("本轮结果不完整", "This turn is incomplete")
            else if (modelIssue) WorkbenchText.text("无法开始对话", "Conversation could not start")
            else WorkbenchText.text("本轮执行失败", "This turn failed"),
            if (designRun) designFailure else WorkbenchText.localize(detail), WorkbenchStyles.danger)
        errorAction.text = if (modelIssue) WorkbenchText.text("选择模型", "Select model")
            else WorkbenchText.text("重新执行", "Retry")
        errorCallback = if (modelIssue) openModelSettings else retry
        errorAction.isVisible = true
        errorAction.accessibleContext.accessibleName = errorAction.text
    }

    private fun renderTools() {
        val hasSteps = stepCount > 0
        toggle.isVisible = current != null
        toolBox.isVisible = current != null
        toggle.text = when {
            designRun -> WorkbenchText.text("验证与执行记录", "Verification and execution")
            expanded && hasSteps -> WorkbenchText.text("收起分析过程", "Hide process")
            expanded -> WorkbenchText.text("收起上下文", "Hide context")
            hasSteps -> WorkbenchText.text("分析过程", "Process")
            else -> WorkbenchText.text("上下文", "Context")
        }
        toggle.icon = WorkbenchIcons.get(if (expanded) "chevron" else "chevron-right", 10, WorkbenchStyles.muted)
        toggle.accessibleContext.accessibleName = toggle.text +
            if (hasSteps) WorkbenchText.text("，$stepCount 步", ", $stepCount steps") else "" +
            if (expanded) WorkbenchText.text("，收起过程与上下文", ", collapse steps and context")
            else WorkbenchText.text("，展开过程与上下文", ", expand steps and context")
        stepBadge.isVisible = hasSteps
        if (hasSteps) stepBadge.update(WorkbenchText.text("$stepCount 步", "$stepCount steps"))
        if (designRun && expanded) {
            if (logHeader.parent == null) toolContent.add(logHeader, BorderLayout.SOUTH)
            val attempts = report?.getAsJsonArray("attempts")?.map { it.asString }.orEmpty()
            val summary = when {
                attempts.any { it.contains("产物检查通过") } -> WorkbenchText.text(
                    "首次参数校验失败；同一设计目标修正后，产物已通过检查。", "Initial parameter validation failed; the corrected design passed file checks.")
                designGallery.isVisible -> WorkbenchText.text("预览和说明文件已通过完整性检查。设备验证以设计说明为准。", "Preview and documentation passed integrity checks. See the specification for device checks.")
                else -> WorkbenchText.text("当前没有已检查的设计产物。", "There are no verified design files for this turn.")
            }
            designLog.text = WorkbenchStyles.html(TaskCommand.markdown(summary))
            technical.text = if (showTechnical) WorkbenchText.text("收起技术明细", "Hide technical details")
                else WorkbenchText.text("技术明细", "Technical details")
        }
        logHeader.isVisible = designRun && expanded
        observations.isVisible = expanded && hasSteps && (!designRun || showTechnical)
        context.isVisible = expanded && (!designRun || showTechnical)
        toolContent.isVisible = expanded && (hasSteps || context.text.isNotBlank())
        if (observations.isVisible) observations.text = WorkbenchStyles.html(TaskCommand.markdown(toolText.take(64000)))
        revalidate(); repaint()
    }

    /** 用户消息气泡按内容收缩，最多占内容列的 72%；紧凑内边距与统一 14px 圆角。 */
    private fun messageView(text: String, user: Boolean): JComponent {
        val content = WorkbenchHtmlPane().apply {
            name = if (user) "quallens.conversation-user-text" else "quallens.conversation-previous-answer"
            isOpaque = false
            val body = TaskCommand.markdown(clipped(text))
            this.text = if (user) conversationHtml(body, compactParagraph = true, fontSize = 14f) else conversationHtml(body)
        }
        if (!user) return object : JPanel(BorderLayout()) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            isOpaque = false; add(content); alignmentX = 0f
        }
        val bubble = WorkbenchSurface(14, true).apply {
            name = "quallens.conversation-user-bubble"; layout = BorderLayout()
            background = WorkbenchStyles.selection; border = WorkbenchMetrics.inset(8, 14, 8, 14); add(content)
        }
        return object : JPanel(null) {
            init { isOpaque = false; add(bubble); alignmentX = 0f }
            private fun span() = (this@ConversationPanel.width.takeIf { it > 0 }
                ?: WorkbenchStyles.viewportSpan(this@ConversationPanel) ?: WorkbenchMetrics.px(460))
            private fun widthForBubble(): Int {
                val max = (span() * .72).toInt().coerceAtLeast(WorkbenchMetrics.px(60))
                val metrics = getFontMetrics(WorkbenchStyles.font(14f))
                val natural = text.lines().maxOfOrNull { metrics.stringWidth(it) } ?: 0
                return (natural + WorkbenchMetrics.px(40)).coerceIn(WorkbenchMetrics.px(60), max)
            }
            fun bubbleHeight(): Int {
                val root = (content.ui as javax.swing.plaf.TextUI).getRootView(content)
                root.setSize((widthForBubble() - bubble.insets.left - bubble.insets.right).coerceAtLeast(1).toFloat(), Float.MAX_VALUE)
                return kotlin.math.ceil(root.getPreferredSpan(javax.swing.text.View.Y_AXIS).toDouble()).toInt() +
                    bubble.insets.top + bubble.insets.bottom + content.insets.top + content.insets.bottom
            }
            override fun getPreferredSize() = Dimension(span(), bubbleHeight())
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
            override fun doLayout() {
                val width = widthForBubble()
                bubble.setBounds((this.width - width).coerceAtLeast(0), 0, width, bubbleHeight()); bubble.doLayout()
            }
        }
    }

    private fun clipped(value: String): String = if (value.length <= 16000) value else
        value.take(16000) + "\n\n" + WorkbenchText.text(
            "[内容已截断；完整内容请从报告导出]", "[Content truncated; export the report for the full text]")

    private fun providerLabel(provider: JsonObject?): String = when (provider?.get("type")?.asString) {
        "local" -> WorkbenchText.text("OpenAI 兼容 · 本地", "OpenAI-compatible · local")
        "deepseek" -> WorkbenchText.text("DeepSeek 官方", "DeepSeek official")
        "openai" -> WorkbenchText.text("OpenAI 远端", "OpenAI remote")
        "anthropic" -> "Anthropic"
        null, "" -> WorkbenchText.text("未配置模型", "No model configured")
        else -> WorkbenchText.localize(provider.get("type").asString)
    }

    private fun installViewportTracking() {
        val next = SwingUtilities.getAncestorOfClass(JViewport::class.java, this) as? JViewport ?: return
        if (next === viewport) return
        viewport = next
        next.addChangeListener {
            val view = next.view ?: return@addChangeListener
            followLatest = next.viewPosition.y + next.extentSize.height >= view.height - WorkbenchMetrics.px(48)
            latest.isVisible = !followLatest && currentStatus in setOf("queued", "running")
        }
    }

    private fun scrollToLatest() {
        val viewport = viewport ?: (SwingUtilities.getAncestorOfClass(JViewport::class.java, this) as? JViewport) ?: return
        val view = viewport.view ?: return
        viewport.viewPosition = Point(0, (view.height - viewport.extentSize.height).coerceAtLeast(0))
        followLatest = true; latest.isVisible = false
    }

    private fun conversationHtml(body: String, compactParagraph: Boolean = false, fontSize: Float = 13.5f) =
        WorkbenchStyles.html("<html><body>${body.removePrefix("<html><body>").removeSuffix("</body></html>")}</body></html>",
            "body { margin: 0; font-size: ${WorkbenchStyles.font(fontSize).size}px; line-height: 1.65; } " +
                "h1 { font-size: ${WorkbenchStyles.font(18f).size}px; margin-top: 4px; margin-bottom: 12px; } " +
                "h2 { font-size: ${WorkbenchStyles.font(15f).size}px; margin-top: 16px; margin-bottom: 8px; } " +
                "h3 { font-size: ${WorkbenchStyles.font(fontSize).size}px; margin-top: 12px; margin-bottom: 6px; } " +
                "p { margin: 0 0 ${if (compactParagraph) 4 else 10}px; } p:last-child { margin-bottom: 0; } " +
                "ul, ol { margin: 4px 0 10px 18px; } li { margin-bottom: 4px; } " +
                "pre { background: ${WorkbenchStyles.rgb(WorkbenchStyles.field)}; border: 1px solid ${WorkbenchStyles.rgb(WorkbenchStyles.line)}; padding: 10px; margin: 8px 0 12px; } " +
                "code { background: ${WorkbenchStyles.rgb(WorkbenchStyles.card)}; } " +
                "blockquote { background: ${WorkbenchStyles.rgb(WorkbenchStyles.card)}; border-left: 2px solid ${WorkbenchStyles.rgb(WorkbenchStyles.accent)}; padding: 8px 10px; margin: 8px 0 12px; } " +
                "table, pre { margin-bottom: 12px; }")
}
