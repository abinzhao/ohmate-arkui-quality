package io.quallens.ui

import com.google.gson.JsonObject
import io.quallens.service.QualityTask
import com.intellij.util.ui.JBUI
import java.awt.*
import java.time.Instant
import javax.swing.*

/** Bounded conversation history shares the result viewport; tool observations remain expandable. */
class ConversationPanel : JPanel(BorderLayout(0, JBUI.scale(24))) {
    private val history = JPanel().apply {
        name = "quallens.conversation-history"; isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
    }
    private val response = WorkbenchHtmlPane().apply { name = "quallens.conversation-answer"; isOpaque = false; isEditable = false }
    private val observations = WorkbenchHtmlPane().apply { name = "quallens.conversation-tools"; isOpaque = false; isEditable = false }
    private val context = WorkbenchHtmlPane().apply { name = "quallens.conversation-context"; isOpaque = false }
    private val answerSurface = JPanel(BorderLayout()).apply {
        name = "quallens.conversation-answer-surface"; layout = BorderLayout()
        isOpaque = false; border = JBUI.Borders.empty(16, 0, 20, 0); add(response, BorderLayout.CENTER)
    }
    // 分析过程：折叠的分析过程，默认收起；展开后列出工具观察。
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
    private var expanded = false
    private var current: QualityTask? = null
    private var report: JsonObject? = null
    private var eventCount = -1L
    private var streamCount = -1L
    private var renderedStream = 0
    private var currentStatus = ""
    private var toolText = ""
    private var stepCount = 0
    private var elapsed: Long? = null
    init {
        name = "quallens.conversation"; isOpaque = false
        add(history, BorderLayout.NORTH)
        add(JPanel(BorderLayout(0, JBUI.scale(10))).apply {
            isOpaque = false; add(toolBox, BorderLayout.NORTH); add(answerSurface, BorderLayout.CENTER)
        }, BorderLayout.CENTER)
    }
    fun update(task: QualityTask?, force: Boolean = false) {
        val interaction = task?.interaction
        val revision = interaction?.revision ?: 0L
        val streamRevision = interaction?.streamRevision ?: 0L
        if (!force && task === current && task?.result === report && revision == eventCount &&
            task?.status == currentStatus && streamRevision == streamCount) return
        // 只有流式增量变化时按长度合并刷新，避免每个分片重建整页 HTML。
        val streamOnly = !force && task === current && task?.result == null && revision == eventCount && task?.status == currentStatus
        val stream = interaction?.streamSnapshot().orEmpty()
        if (streamOnly && stream.length - renderedStream < 240) { streamCount = streamRevision; return }
        if (task !== current) expanded = false
        current = task; report = task?.result; eventCount = revision; streamCount = streamRevision; currentStatus = task?.status ?: ""
        val data = report?.getAsJsonObject("data") ?: task?.conversation
        val messages = data?.getAsJsonArray("history")
        if (!streamOnly) {
            history.removeAll()
            messages?.toList()?.takeLast(12)?.forEach { entry ->
                val message = entry.asJsonObject
                history.add(messageView(message.get("content")?.asString ?: "", message.get("role")?.asString == "user"))
                history.add(Box.createVerticalStrut(JBUI.scale(24)))
            }
            val prompt = data?.get("prompt")?.asString.orEmpty()
            if (prompt.isNotBlank()) history.add(messageView(prompt, true))
        }
        val details = buildString {
            val snapshot = task?.conversation
            if (snapshot != null) {
                val provider = snapshot.get("provider")?.takeIf { it.isJsonObject }?.asJsonObject
                val modelName = provider?.get("name")?.asString?.takeIf { it.isNotBlank() }
                    ?: provider?.get("model")?.asString?.takeIf { it.isNotBlank() }
                val kind = when {
                    provider == null -> WorkbenchText.text("未配置模型", "No model configured")
                    provider.get("type")?.asString == "deepseek" -> WorkbenchText.text("DeepSeek 官方", "DeepSeek official")
                    else -> WorkbenchText.text("OpenAI 兼容 · 本地", "OpenAI-compatible · local")
                }
                append("<p><small>${TaskCommand.escape(modelName ?: "QualLens")} · ")
                append(TaskCommand.escape(kind))
                append(" · ")
                append(WorkbenchText.text("配置版本 ", "Config revision "))
                append(snapshot.get("configRevision")?.asLong ?: 0); append("</small></p>")
                snapshot.getAsJsonArray("references")?.forEach { item ->
                    val source = item.asJsonObject
                    append("<p><code>${TaskCommand.escape(source.get("file").asString)} · ${source.get("contentHash").asString.take(12)}</code></p>")
                }
            }
            val memory = data?.get("memory")?.takeIf { it.isJsonObject }?.asJsonObject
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
        context.text = conversationHtml(details)
        val answer = data?.get("answer")?.asString?.takeIf { it.isNotEmpty() }
            ?: stream.takeIf { it.isNotEmpty() && currentStatus in setOf("queued", "running") }
            ?: if (currentStatus in setOf("queued", "running")) WorkbenchText.text("正在分析问题…", "Analyzing your question…")
            else task?.message?.takeIf { it.isNotBlank() } ?: WorkbenchText.text("本轮未形成回答。可补充证据或重新执行。", "No answer in this turn. Add evidence or retry.")
        response.text = conversationHtml(TaskCommand.markdown(answer.take(16000)))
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
        renderedStream = stream.length
        renderTools(); revalidate()
    }
    /** 用户消息气泡 右侧浅底气泡；回答为无底色正文，避免与用户输入混淆。 */
    private fun messageView(text: String, user: Boolean): JComponent {
        val content = WorkbenchHtmlPane().apply {
            name = if (user) "quallens.conversation-user-text" else "quallens.conversation-previous-answer"
            isOpaque = false
            this.text = conversationHtml(TaskCommand.markdown(text.take(16000)))
        }
        if (!user) return object : JPanel(BorderLayout()) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            isOpaque = false; add(content); alignmentX = 0f
        }
        val bubble = WorkbenchSurface(20, false).apply {
            name = "quallens.conversation-user-bubble"; layout = BorderLayout()
            background = WorkbenchStyles.selection; border = JBUI.Borders.empty(12, 16); add(content)
        }
        return object : JPanel(null) {
            init { isOpaque = false; add(bubble); alignmentX = 0f }
            fun span() = (this@ConversationPanel.width.takeIf { it > 0 }
                ?: WorkbenchStyles.viewportSpan(this@ConversationPanel) ?: JBUI.scale(460))
            fun bubbleWidth() = (span() * .70).toInt().coerceAtLeast(1)
            fun bubbleHeight(): Int {
                val root = (content.ui as javax.swing.plaf.TextUI).getRootView(content)
                root.setSize((bubbleWidth() - bubble.insets.left - bubble.insets.right).coerceAtLeast(1).toFloat(), Float.MAX_VALUE)
                return kotlin.math.ceil(root.getPreferredSpan(javax.swing.text.View.Y_AXIS).toDouble()).toInt() +
                    bubble.insets.top + bubble.insets.bottom + content.insets.top + content.insets.bottom
            }
            override fun getPreferredSize() = Dimension(span(), bubbleHeight())
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
            override fun doLayout() { bubble.setBounds((width - bubbleWidth()).coerceAtLeast(0), 0, bubbleWidth(), bubbleHeight()); bubble.doLayout() }
        }
    }
    private fun conversationHtml(body: String) = WorkbenchStyles.html("<html><body>${body.removePrefix("<html><body>").removeSuffix("</body></html>")}</body></html>",
        "body { margin: 0; font-size: ${WorkbenchStyles.font(13f).size}px; } " +
            "h1 { font-size: ${WorkbenchStyles.font(20f).size}px; margin: 6px 0 20px 0; } " +
            "h2 { font-size: ${WorkbenchStyles.font(17f).size}px; margin: 20px 0 16px 0; } " +
            "p { margin-bottom: 16px; } code { color: ${WorkbenchStyles.rgb(WorkbenchStyles.text)}; background: ${WorkbenchStyles.rgb(WorkbenchStyles.card)}; } " +
            "blockquote { background: transparent; color: ${WorkbenchStyles.rgb(WorkbenchStyles.text)}; border-left: 2px solid ${WorkbenchStyles.rgb(WorkbenchStyles.strongLine)}; margin: 16px 0; padding: 4px 14px; }")
    private fun renderTools() {
        toolBox.isVisible = current != null
        val status = when (currentStatus) {
            "queued", "running" -> WorkbenchText.text("正在处理", "Working")
            "completed" -> WorkbenchText.text("已完成", "Completed")
            "cancelled" -> WorkbenchText.text("已停止", "Stopped")
            "failed" -> WorkbenchText.text("未完成", "Failed")
            else -> WorkbenchText.text("结果不完整", "Incomplete")
        }
        toggle.text = status + (elapsed?.let { seconds ->
            WorkbenchText.text("，用时 ${seconds / 60} 分 ${seconds % 60} 秒", " · ${seconds / 60}m ${seconds % 60}s")
        } ?: "") + if (stepCount > 0) WorkbenchText.text(" · $stepCount 步", " · $stepCount steps") else ""
        toggle.icon = WorkbenchIcons.get(if (expanded) "chevron" else "chevron-right", 12, WorkbenchStyles.muted)
        toggle.iconTextGap = JBUI.scale(6)
        toggle.accessibleContext.accessibleName = toggle.text + WorkbenchText.text("，展开过程与上下文", ", expand steps and context")
        observations.isVisible = expanded
        context.isVisible = expanded
        if (expanded) observations.text = WorkbenchStyles.html(TaskCommand.markdown(toolText.take(64000)))
        revalidate(); repaint()
    }
}
