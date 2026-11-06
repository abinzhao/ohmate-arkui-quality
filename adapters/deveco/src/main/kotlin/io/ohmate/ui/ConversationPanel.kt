package io.ohmate.ui

import com.google.gson.JsonObject
import io.ohmate.service.QualityTask
import com.intellij.util.ui.JBUI
import java.awt.*
import javax.swing.*

/** Bounded conversation history shares the result viewport; tool observations remain expandable. */
class ConversationPanel : JPanel(BorderLayout(0, JBUI.scale(10))) {
    private val history = WorkbenchHtmlPane().apply { name = "ohmate.conversation-history"; isOpaque = false; isEditable = false }
    private val response = WorkbenchHtmlPane().apply { name = "ohmate.conversation-answer"; isOpaque = false; isEditable = false }
    private val observations = WorkbenchHtmlPane().apply { name = "ohmate.conversation-tools"; isOpaque = false; isEditable = false }
    // 原型 process：折叠的分析过程，默认收起；展开后列出工具观察。
    private val toggle = WorkbenchStyles.quiet(WorkbenchStyles.button("", "ohmate.conversation-expand") {
        expanded = !expanded; renderTools()
    }).apply { foreground = WorkbenchStyles.muted; font = WorkbenchStyles.font(11f); border = JBUI.Borders.empty(4, 2) }
    private val toolBox = JPanel(BorderLayout(0, JBUI.scale(6))).apply {
        isOpaque = false
        add(JPanel(WrapLayout()).apply { isOpaque = false; add(toggle) }, BorderLayout.NORTH)
        add(observations, BorderLayout.CENTER)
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
    init {
        name = "ohmate.conversation"; isOpaque = false
        add(history, BorderLayout.NORTH)
        add(JPanel(BorderLayout(0, JBUI.scale(10))).apply {
            isOpaque = false; add(toolBox, BorderLayout.NORTH); add(response, BorderLayout.CENTER)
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
        val html = buildString {
            val snapshot = task?.conversation
            if (snapshot != null) {
                val provider = snapshot.get("provider")?.takeIf { it.isJsonObject }?.asJsonObject
                val modelName = provider?.get("name")?.asString?.takeIf { it.isNotBlank() }
                    ?: provider?.get("model")?.asString?.takeIf { it.isNotBlank() }
                val kind = when {
                    provider == null -> WorkbenchText.text("未配置模型 · 规则分析", "No model · rule analysis")
                    provider.get("type")?.asString == "deepseek" -> WorkbenchText.text("DeepSeek 官方", "DeepSeek official")
                    else -> WorkbenchText.text("OpenAI 兼容 · 本地", "OpenAI-compatible · local")
                }
                append("<p><small>${TaskCommand.escape(modelName ?: WorkbenchText.text("OHMate 规则引擎", "OHMate rule engine"))} · ")
                append(TaskCommand.escape(kind))
                append(" · ")
                append(WorkbenchText.text("配置版本 ", "Config revision "))
                append(snapshot.get("configRevision")?.asLong ?: 0); append("</small></p>")
                snapshot.getAsJsonArray("references")?.forEach { item ->
                    val source = item.asJsonObject
                    append("<p><code>${TaskCommand.escape(source.get("file").asString)} · ${source.get("contentHash").asString.take(12)}</code></p>")
                }
                snapshot.getAsJsonArray("selectedSkills")?.forEach { append("<p>Skill · ${TaskCommand.escape(it.asString)}</p>") }
            }
            messages?.toList()?.takeLast(12)?.forEach { entry ->
                val message = entry.asJsonObject
                val label = if (message.get("role")?.asString == "user") WorkbenchText.text("你", "You") else "OHMate"
                append(bubble(label, message.get("content")?.asString ?: "", message.get("role")?.asString == "user"))
            }
            append(bubble(WorkbenchText.text("你", "You"), data?.get("prompt")?.asString ?: "", true))
        }
        history.text = QualityPresentation.html(html)
        val answer = data?.get("answer")?.asString?.takeIf { it.isNotEmpty() }
            ?: stream.takeIf { it.isNotEmpty() && currentStatus in setOf("queued", "running") }
            ?: if (currentStatus in setOf("queued", "running")) WorkbenchText.text("正在分析问题…", "Analyzing your question…")
            else task?.message?.takeIf { it.isNotBlank() } ?: WorkbenchText.text("本轮未形成回答。可补充证据或重新执行。", "No answer in this turn. Add evidence or retry.")
        val provider = task?.conversation?.get("provider")?.takeIf { it.isJsonObject }?.asJsonObject
        val modelLabel = provider?.get("name")?.asString?.takeIf { it.isNotBlank() }
            ?: provider?.get("model")?.asString?.takeIf { it.isNotBlank() }
        response.text = QualityPresentation.html(bubble(modelLabel?.let { "OHMate · $it" } ?: "OHMate", answer, false))
        val steps = report?.getAsJsonObject("data")?.getAsJsonArray("steps")
        toolText = steps?.joinToString("\n\n") {
            val step = it.asJsonObject
            "${step.get("id").asString} · ${step.get("tool").asString} · ${step.get("status").asString}\n${step.get("observation").asString}"
        } ?: task?.agentEvents?.joinToString("\n\n") { it.get("text")?.asString ?: "" } ?: ""
        stepCount = steps?.size() ?: task?.agentEvents?.size ?: 0
        renderedStream = stream.length
        renderTools(); revalidate()
    }
    /** 原型 message-user 右侧浅底气泡；回答为无底色正文，避免与用户输入混淆。 */
    private fun bubble(label: String, text: String, user: Boolean): String {
        val body = TaskCommand.markdown(text.take(16000)).removePrefix("<html><body>").removeSuffix("</body></html>")
        if (!user) return "<div style='margin-bottom:12px'><p style='color:${WorkbenchStyles.rgb(WorkbenchStyles.tertiary)}'>" +
            "${TaskCommand.escape(label)}</p>$body</div>"
        val color = WorkbenchStyles.rgb(WorkbenchStyles.card)
        return "<table width='100%' cellspacing='0' cellpadding='0'><tr><td width='8%'></td>" +
            "<td align='right'><div style='background-color:$color;padding:10px 14px;margin-bottom:12px'>$body</div></td></tr></table>"
    }
    private fun renderTools() {
        toolBox.isVisible = toolText.isNotEmpty()
        val count = if (stepCount > 0) WorkbenchText.text(" · $stepCount 步", " · $stepCount steps") else ""
        toggle.text = (if (expanded) WorkbenchText.text("收起分析过程", "Hide analysis steps") else WorkbenchText.text("查看分析过程", "Show analysis steps")) + count
        toggle.icon = WorkbenchIcons.get(if (expanded) "chevron" else "chevron-right", 12, WorkbenchStyles.muted)
        toggle.iconTextGap = JBUI.scale(6)
        toggle.accessibleContext.accessibleName = toggle.text
        observations.isVisible = expanded
        if (expanded) observations.text = WorkbenchStyles.html(TaskCommand.markdown(toolText.take(64000)))
        revalidate(); repaint()
    }
}
