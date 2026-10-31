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
    private val toggle = WorkbenchStyles.button("", "ohmate.conversation-expand") {
        expanded = !expanded; renderTools()
    }
    private val toolBox = JPanel(BorderLayout(0, JBUI.scale(6))).apply {
        isOpaque = false
        add(JPanel(WrapLayout()).apply { isOpaque = false; add(toggle) }, BorderLayout.NORTH)
        add(observations, BorderLayout.CENTER)
    }
    private var expanded = false
    private var current: QualityTask? = null
    private var report: JsonObject? = null
    private var eventCount = -1
    private var currentStatus = ""
    private var toolText = ""
    init {
        name = "ohmate.conversation"; isOpaque = false
        add(history, BorderLayout.NORTH)
        add(JPanel(BorderLayout(0, JBUI.scale(10))).apply {
            isOpaque = false; add(toolBox, BorderLayout.NORTH); add(response, BorderLayout.CENTER)
        }, BorderLayout.CENTER)
    }
    fun update(task: QualityTask?, force: Boolean = false) {
        if (!force && task === current && task?.result === report && task?.agentEvents?.size == eventCount && task.status == currentStatus) return
        if (task !== current) expanded = false
        current = task; report = task?.result; eventCount = task?.agentEvents?.size ?: 0; currentStatus = task?.status ?: ""
        val data = report?.getAsJsonObject("data") ?: task?.conversation
        val messages = data?.getAsJsonArray("history")
        val html = buildString {
            messages?.toList()?.takeLast(12)?.forEach { entry ->
                val message = entry.asJsonObject
                val label = if (message.get("role")?.asString == "user") WorkbenchText.text("你", "You") else "OHMate"
                append(bubble(label, message.get("content")?.asString ?: "", message.get("role")?.asString == "user"))
            }
            append(bubble(WorkbenchText.text("你", "You"), data?.get("prompt")?.asString ?: "", true))
        }
        history.text = QualityPresentation.html(html)
        val answer = data?.get("answer")?.asString?.takeIf { it.isNotEmpty() }
            ?: if (currentStatus in setOf("queued", "running")) WorkbenchText.text("正在分析问题…", "Analyzing your question…")
            else task?.message?.takeIf { it.isNotBlank() } ?: WorkbenchText.text("本轮未形成回答。可补充证据或重新执行。", "No answer in this turn. Add evidence or retry.")
        response.text = QualityPresentation.html(bubble("OHMate", answer, false))
        val steps = report?.getAsJsonObject("data")?.getAsJsonArray("steps")
        toolText = steps?.joinToString("\n\n") {
            val step = it.asJsonObject
            "${step.get("id").asString} · ${step.get("tool").asString} · ${step.get("status").asString}\n${step.get("observation").asString}"
        } ?: task?.agentEvents?.joinToString("\n\n") { it.get("text")?.asString ?: "" } ?: ""
        renderTools(); revalidate()
    }
    private fun bubble(label: String, text: String, user: Boolean): String {
        val color = "#%06x".format((if (user) WorkbenchStyles.selection else WorkbenchStyles.card).rgb and 0xffffff)
        val body = TaskCommand.markdown(text.take(16000)).removePrefix("<html><body>").removeSuffix("</body></html>")
        return "<div style='background-color:$color;padding:10px;margin-bottom:12px'><p><b>${TaskCommand.escape(label)}</b></p>$body</div>"
    }
    private fun renderTools() {
        toolBox.isVisible = toolText.isNotEmpty()
        toggle.text = if (expanded) WorkbenchText.text("收起分析过程", "Hide analysis steps") else WorkbenchText.text("查看分析过程", "Show analysis steps")
        observations.isVisible = expanded
        if (expanded) observations.text = WorkbenchStyles.html(TaskCommand.markdown(toolText.take(64000)))
        revalidate(); repaint()
    }
}
