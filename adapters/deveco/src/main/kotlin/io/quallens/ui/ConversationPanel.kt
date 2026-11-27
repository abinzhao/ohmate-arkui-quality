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

/** Bounded conversation history shares the result viewport; tool observations remain expandable. */
class ConversationPanel(private val retry: () -> Unit = {}, private val openModelSettings: () -> Unit = {},
                        private val previewDesign: (JsonObject) -> Unit = {},
                        private val continueDesign: (String, String, String) -> Unit = { _, _, _ -> },
                        private val exportDesign: (JsonObject) -> Unit = {},
                        private val openNativeComponent: (JsonObject, String, List<String>) -> Unit = { _, _, _ -> },
                        private val reviewDesignContract: (JsonObject) -> Unit = {}) :
    JPanel(BorderLayout(0, JBUI.scale(16))) {
    private val history = JPanel().apply {
        name = "quallens.conversation-history"; isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
    }
    private val response = WorkbenchHtmlPane().apply { name = "quallens.conversation-answer"; isOpaque = false; isEditable = false }
    private val designGallery = WorkbenchKit.vertical().apply { name = "quallens.conversation-designs"; isVisible = false }
    private val observations = WorkbenchHtmlPane().apply { name = "quallens.conversation-tools"; isOpaque = false; isEditable = false }
    private val context = WorkbenchHtmlPane().apply { name = "quallens.conversation-context"; isOpaque = false }
    private val status = WorkbenchStyles.label("", -3).apply {
        name = "quallens.conversation-status"; foreground = WorkbenchStyles.tertiary
    }
    private val latest = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchText.text("回到最新", "Jump to latest"), "quallens.conversation-latest") {
        followLatest = true; scrollToLatest()
    }).apply { isVisible = false; font = WorkbenchStyles.font(10.5f) }
    private val statusRow = object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false
        add(status, BorderLayout.CENTER); add(latest, BorderLayout.EAST)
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
    private val errorBox = object : JPanel(BorderLayout(0, JBUI.scale(6))) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; isVisible = false
        add(errorNotice, BorderLayout.NORTH); add(errorActions, BorderLayout.SOUTH)
    }
    private val toggle = WorkbenchStyles.quiet(WorkbenchStyles.button("", "quallens.conversation-expand") {
        expanded = !expanded; renderTools()
    }).apply { foreground = WorkbenchStyles.muted; font = WorkbenchStyles.font(11f); border = JBUI.Borders.empty(4, 2) }
    private val toolBox = JPanel(BorderLayout(0, JBUI.scale(12))).apply {
        isOpaque = false
        add(JPanel(BorderLayout()).apply {
            isOpaque = false
            border = JBUI.Borders.compound(JBUI.Borders.customLine(WorkbenchStyles.line, 0, 0, 1, 0), JBUI.Borders.empty(0, 0, 12, 0))
            add(toggle, BorderLayout.WEST)
        }, BorderLayout.NORTH)
        add(JPanel(BorderLayout(0, JBUI.scale(10))).apply {
            isOpaque = false; add(context, BorderLayout.NORTH); add(observations, BorderLayout.CENTER)
        }, BorderLayout.CENTER)
    }
    private val currentTurn = object : JPanel() {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
        add(statusRow); add(Box.createVerticalStrut(JBUI.scale(8)))
        add(errorBox); add(Box.createVerticalStrut(JBUI.scale(8)))
        add(response); add(Box.createVerticalStrut(JBUI.scale(8)))
        add(designGallery); add(Box.createVerticalStrut(JBUI.scale(8)))
        add(toolBox)
        components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
    }
    private val answerSurface = JPanel(BorderLayout()).apply {
        name = "quallens.conversation-answer-surface"; layout = BorderLayout()
        isOpaque = false; border = JBUI.Borders.empty(12, 0, 8, 0); add(currentTurn, BorderLayout.CENTER)
    }
    private var expanded = false
    private var current: QualityTask? = null
    private var report: JsonObject? = null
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
        if (task !== current) expanded = false
        current = task; report = task?.result; eventCount = revision; streamCount = streamRevision; currentStatus = task?.status ?: ""
        val data = report?.getAsJsonObject("data") ?: task?.conversation
        val messages = data?.getAsJsonArray("history")
        if (!streamOnly) renderHistory(messages, data)
        if (!streamOnly) renderDesigns(data)
        context.text = conversationHtml(contextDetails(data))
        val answer = data?.get("answer")?.asString?.takeIf { it.isNotEmpty() }
            ?: stream.takeIf { it.isNotEmpty() && currentStatus in setOf("queued", "running") }
            ?: if (currentStatus in setOf("queued", "running")) WorkbenchText.text("正在分析问题…", "Analyzing your question…")
            else if (currentStatus == "completed") WorkbenchText.text("本轮未形成回答。可补充证据或重新执行。", "No answer in this turn. Add evidence or retry.")
            else null
        response.isVisible = answer != null
        if (answer != null) response.text = conversationHtml(TaskCommand.markdown(clipped(answer)))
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
            history.add(Box.createVerticalStrut(JBUI.scale(20)))
        }
        val prompt = data?.get("prompt")?.asString.orEmpty()
        if (prompt.isNotBlank()) history.add(messageView(prompt, true))
    }

    private fun renderDesigns(data: JsonObject?) {
        designGallery.removeAll()
        val values = data?.getAsJsonArray("designs")?.toList()?.takeLast(6).orEmpty()
        designGallery.isVisible = values.isNotEmpty()
        values.forEach { element ->
            val design = element.asJsonObject
            val options = design.getAsJsonObject("options")
            val assumptions = design.getAsJsonArray("assumptions")?.joinToString("；") { it.asString }.orEmpty()
            val html = design.getAsJsonObject("htmlArtifact")
            val previous = design.getAsJsonObject("previousPreview")
            val doc = design.getAsJsonObject("docArtifact")
            val markdown = design.getAsJsonObject("markdownArtifact")
            val contract = design.getAsJsonObject("contractArtifact")
            val title = design.get("title")?.asString ?: WorkbenchText.text("UI 设计", "UI design")
            val version = design.get("version")?.asInt ?: 1
            val pages = design.getAsJsonArray("pages")?.mapNotNull {
                val page = it.asJsonObject
                val id = page.get("id")?.takeUnless { value -> value.isJsonNull }?.asString
                val label = page.get("title")?.takeUnless { value -> value.isJsonNull }?.asString
                val components = page.getAsJsonArray("componentHints")?.map { value -> value.asString }.orEmpty()
                if (id.isNullOrBlank() || label.isNullOrBlank()) null else DesignPageChoice(id, label, components)
            }.orEmpty()
            val pageCount = pages.size.coerceAtLeast(1)
            val designId = design.get("designId")?.asString
            val picker = javax.swing.JComboBox(pages.toTypedArray()).apply {
                name = "quallens.design-pages-$designId"
                accessibleContext.accessibleName = WorkbenchText.text("选择要修订的页面", "Choose a page to revise")
            }
            val compliance = design.getAsJsonArray("compliance")
            val covered = compliance?.count { it.asJsonObject.get("status")?.asString == "covered" } ?: 0
            val gaps = compliance?.count { it.asJsonObject.get("status")?.asString == "gap" } ?: 0
            val pending = compliance?.count { it.asJsonObject.get("status")?.asString == "needs-device-verification" } ?: 0
            val actions = object : JPanel(WrapLayout().apply { hgap = JBUI.scale(6); vgap = JBUI.scale(4) }) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false
                add(WorkbenchKit.primary(WorkbenchKit.text("预览完整 UI", "Preview full UI"), "eye",
                    "quallens.design-preview-${design.get("designId")?.asString ?: version}") {
                    html?.let(previewDesign)
                }.apply { isEnabled = html != null })
                if (previous != null) add(WorkbenchKit.ghost(WorkbenchKit.text("查看修改前", "Preview before revision"),
                    "eye", "quallens.design-before-$designId") { previewDesign(previous) })
                add(WorkbenchKit.ghost(WorkbenchKit.text("导出 HTML", "Export HTML"), "download",
                    "quallens.design-export-${design.get("designId")?.asString ?: version}") {
                    html?.let(exportDesign)
                }.apply { isEnabled = html != null })
                add(WorkbenchKit.ghost(WorkbenchKit.text("说明文档", "Spec doc"), "eye",
                    "quallens.design-doc-${design.get("designId")?.asString ?: version}") {
                    doc?.let(previewDesign)
                }.apply { isEnabled = doc != null })
                add(WorkbenchKit.ghost(WorkbenchKit.text("导出 MD", "Export MD"), "download",
                    "quallens.design-export-md-${design.get("designId")?.asString ?: version}") {
                    markdown?.let(exportDesign)
                }.apply { isEnabled = markdown != null })
                if (contract != null) add(WorkbenchKit.ghost(WorkbenchKit.text("按此设计审阅", "Review this design"),
                    "scan", "quallens.design-review-$designId") { reviewDesignContract(contract) })
                if (pages.isNotEmpty() && designId != null) {
                    add(picker)
                    add(WorkbenchKit.ghost(WorkbenchKit.text("修改所选页", "Revise selected page"), "spark",
                        "quallens.design-continue-$designId") {
                        (picker.selectedItem as? DesignPageChoice)?.let { continueDesign(designId, it.id, it.title) }
                    })
                    if (contract != null && pages.any { it.components.isNotEmpty() }) {
                        val generate = WorkbenchKit.ghost(WorkbenchKit.text("生成原生组件", "Generate native component"),
                            "spark", "quallens.design-component-$designId") {
                            (picker.selectedItem as? DesignPageChoice)?.takeIf { it.components.isNotEmpty() }
                                ?.let { openNativeComponent(contract, it.title, it.components) }
                        }
                        fun update() { generate.isEnabled = (picker.selectedItem as? DesignPageChoice)?.components?.isNotEmpty() == true }
                        picker.addActionListener { update() }; update(); add(generate)
                    }
                }
            }
            val card = WorkbenchKit.card(WorkbenchKit.vertical(
                WorkbenchKit.horizontal(
                    WorkbenchKit.vertical(
                        WorkbenchKit.label("$title · ${WorkbenchText.text("第 $version 版", "Version $version")}", 12f, true, WorkbenchStyles.text),
                        WorkbenchKit.description(designOptionSummary(options, pageCount))
                    ),
                    WorkbenchKit.label(design.get("designId")?.asString?.take(8).orEmpty(), 9f, false, WorkbenchStyles.tertiary)
                ),
                WorkbenchKit.gap(5),
                if (assumptions.isBlank()) WorkbenchKit.gap(0) else WorkbenchKit.description(
                    WorkbenchText.text("设计假设：", "Assumptions: ") + assumptions),
                if (compliance == null || compliance.size() == 0) WorkbenchKit.gap(0) else WorkbenchKit.description(
                    WorkbenchText.text("规范：已覆盖 $covered · 待补齐 $gaps · 待真机 $pending",
                        "Checks: covered $covered · gaps $gaps · device pending $pending")),
                WorkbenchKit.gap(7), actions
            )).apply { name = "quallens.design-card-${design.get("designId")?.asString ?: version}" }
            designGallery.add(card); designGallery.add(WorkbenchKit.gap(8))
        }
        designGallery.revalidate(); designGallery.repaint()
    }

    private data class DesignPageChoice(val id: String, val title: String, val components: List<String>) {
        override fun toString() = title
    }

    private fun designOptionSummary(options: JsonObject?, pageCount: Int): String {
        return listOfNotNull(
            designOptionLabel(options, "palette")?.let {
                WorkbenchText.text("配色 ", "Palette ") + it },
            designOptionLabel(options, "theme")?.let { WorkbenchText.text("主题 ", "Theme ") + it },
            designOptionLabel(options, "style")?.let {
                WorkbenchText.text("风格 ", "Style ") + it },
            designDeviceSummary(options)?.let { WorkbenchText.text("设备 ", "Device ") + it },
            designOptionLabel(options, "scope")?.let { WorkbenchText.text("范围 ", "Scope ") + it },
            WorkbenchText.text("$pageCount 页", "$pageCount pages")
        ).joinToString(" · ")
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
        if (current == null) { status.text = ""; latest.isVisible = false; return }
        val provider = current?.conversation?.get("provider")?.takeIf { it.isJsonObject }?.asJsonObject
        val model = provider?.get("name")?.asString?.takeIf { it.isNotBlank() }
            ?: provider?.get("model")?.asString?.takeIf { it.isNotBlank() }
        val state = when (currentStatus) {
            "queued" -> WorkbenchText.text("等待执行", "Queued")
            "running" -> WorkbenchText.text("正在分析", "Analyzing")
            "completed" -> WorkbenchText.text("已完成", "Completed")
            "cancelled" -> WorkbenchText.text("已停止", "Stopped")
            "failed" -> WorkbenchText.text("失败", "Failed")
            else -> WorkbenchText.text("结果不完整", "Incomplete")
        }
        val timing = elapsed?.let { seconds ->
            WorkbenchText.text("${seconds / 60} 分 ${seconds % 60} 秒", "${seconds / 60}m ${seconds % 60}s")
        }
        status.text = listOfNotNull(model ?: WorkbenchText.text("未配置模型", "No model configured"), state, timing).joinToString(" · ")
        status.foreground = QualityPresentation.color(currentStatus)
        status.accessibleContext.accessibleName = status.text
        latest.isVisible = !followLatest && currentStatus in setOf("queued", "running")
    }

    private fun renderError(message: String?) {
        val visible = currentStatus in setOf("failed", "incomplete") && !message.isNullOrBlank()
        errorBox.isVisible = visible
        errorCallback = null
        if (!visible) return
        val modelIssue = listOf("模型", "MODEL", "model", "provider").any { message!!.contains(it, true) }
        errorNotice.update(
            if (currentStatus == "incomplete") WorkbenchText.text("本轮结果不完整", "This turn is incomplete")
            else if (modelIssue) WorkbenchText.text("无法开始对话", "Conversation could not start")
            else WorkbenchText.text("本轮执行失败", "This turn failed"),
            WorkbenchText.localize(message!!), WorkbenchStyles.danger)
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
            expanded && hasSteps -> WorkbenchText.text("收起分析过程", "Hide process")
            expanded -> WorkbenchText.text("收起上下文", "Hide context")
            hasSteps -> WorkbenchText.text("分析过程", "Process")
            else -> WorkbenchText.text("上下文", "Context")
        }
        toggle.text += if (hasSteps) WorkbenchText.text(" · $stepCount 步", " · $stepCount steps") else ""
        toggle.icon = WorkbenchIcons.get(if (expanded) "chevron" else "chevron-right", 12, WorkbenchStyles.muted)
        toggle.iconTextGap = JBUI.scale(6)
        toggle.accessibleContext.accessibleName = toggle.text +
            if (expanded) WorkbenchText.text("，收起过程与上下文", ", collapse steps and context")
            else WorkbenchText.text("，展开过程与上下文", ", expand steps and context")
        observations.isVisible = expanded && hasSteps
        context.isVisible = expanded
        if (expanded) observations.text = WorkbenchStyles.html(TaskCommand.markdown(toolText.take(64000)))
        revalidate(); repaint()
    }

    /** 用户消息气泡按内容收缩，最多占内容列的 72%。 */
    private fun messageView(text: String, user: Boolean): JComponent {
        val content = WorkbenchHtmlPane().apply {
            name = if (user) "quallens.conversation-user-text" else "quallens.conversation-previous-answer"
            isOpaque = false
            this.text = conversationHtml(TaskCommand.markdown(clipped(text)))
        }
        if (!user) return object : JPanel(BorderLayout()) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            isOpaque = false; add(content); alignmentX = 0f
        }
        val bubble = WorkbenchSurface(14, false).apply {
            name = "quallens.conversation-user-bubble"; layout = BorderLayout()
            background = WorkbenchStyles.selection; border = JBUI.Borders.empty(10, 14); add(content)
        }
        return object : JPanel(null) {
            init { isOpaque = false; add(bubble); alignmentX = 0f }
            private fun span() = (this@ConversationPanel.width.takeIf { it > 0 }
                ?: WorkbenchStyles.viewportSpan(this@ConversationPanel) ?: JBUI.scale(460))
            private fun widthForBubble(): Int {
                val max = (span() * .72).toInt().coerceAtLeast(JBUI.scale(80))
                val metrics = getFontMetrics(WorkbenchStyles.font(13.5f))
                val natural = text.lines().maxOfOrNull { metrics.stringWidth(it) } ?: 0
                return (natural + JBUI.scale(56)).coerceIn(JBUI.scale(80), max)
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
            followLatest = next.viewPosition.y + next.extentSize.height >= view.height - JBUI.scale(48)
            latest.isVisible = !followLatest && currentStatus in setOf("queued", "running")
        }
    }

    private fun scrollToLatest() {
        val viewport = viewport ?: (SwingUtilities.getAncestorOfClass(JViewport::class.java, this) as? JViewport) ?: return
        val view = viewport.view ?: return
        viewport.viewPosition = Point(0, (view.height - viewport.extentSize.height).coerceAtLeast(0))
        followLatest = true; latest.isVisible = false
    }

    private fun conversationHtml(body: String) = WorkbenchStyles.html("<html><body>${body.removePrefix("<html><body>").removeSuffix("</body></html>")}</body></html>",
        "body { margin: 0; font-size: ${WorkbenchStyles.font(13.5f).size}px; } " +
            "h1 { font-size: ${WorkbenchStyles.font(20f).size}px; margin-top: 6px; margin-bottom: 20px; } " +
            "h2 { font-size: ${WorkbenchStyles.font(17f).size}px; margin-top: 20px; margin-bottom: 10px; } " +
            "h3 { font-size: ${WorkbenchStyles.font(14f).size}px; margin-top: 16px; margin-bottom: 7px; } " +
            "p { margin-top: 0; margin-bottom: 12px; } " +
            "ul, ol { margin-top: 0; margin-bottom: 14px; margin-left: 20px; } li { margin-top: 4px; margin-bottom: 4px; } " +
            "code { color: ${WorkbenchStyles.rgb(WorkbenchStyles.text)}; background: ${WorkbenchStyles.rgb(WorkbenchStyles.card)}; } " +
            "pre { margin-top: 0; margin-bottom: 14px; padding: 10px 12px; background: ${WorkbenchStyles.rgb(WorkbenchStyles.card)}; } " +
            "table { margin-bottom: 14px; } " +
            "td, th { text-align: left; padding: 6px 8px; border-bottom: 1px solid ${WorkbenchStyles.rgb(WorkbenchStyles.line)}; } " +
            "th { font-weight: bold; background: ${WorkbenchStyles.rgb(WorkbenchStyles.card)}; } " +
            "blockquote { background: transparent; color: ${WorkbenchStyles.rgb(WorkbenchStyles.text)}; " +
            "border-left: 2px solid ${WorkbenchStyles.rgb(WorkbenchStyles.strongLine)}; margin: 16px 0; padding: 4px 14px; }")
}
